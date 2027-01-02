/** Takes a file of packets apart again, in a different way than it was built, and checks every sum and length on the way. */

export interface Frame {
  at: number;
  /** Kind of a frame that runs the network: 4 a question for names, 5 its answer, 11, 0, 1, 12, 13. */
  rule?: number;
  body?: Buffer;
  from: string;
  to: string;
  bssid: string;
  arp?: { answer: boolean; who: string; has: string };
  ip?: { from: string; to: string; proto: number };
  udp?: { from: number; to: number; data: Buffer };
  tcp?: { from: number; to: number; seq: number; ack: number; flags: string; data: Buffer };
}
const mac = (b: Buffer, i: number) => [...b.subarray(i, i + 6)].map((x) => x.toString(16).padStart(2, '0').toUpperCase()).join(':');
const ip4 = (b: Buffer, i: number) => [...b.subarray(i, i + 4)].join('.');
/** The sum over something that holds its own sum is 0. */
function adds(...parts: Buffer[]): boolean {
  const all = Buffer.concat(parts);
  const even = all.length % 2 ? Buffer.concat([all, Buffer.from([0])]) : all;
  let sum = 0;
  for (let i = 0; i < even.length; i += 2) sum += even.readUInt16BE(i);
  while (sum > 65535) sum = (sum % 65536) + Math.floor(sum / 65536);
  return sum === 65535;
}
const must = (ok: boolean, what: string) => {
  if (!ok) throw new Error(what);
};

export function readFile(bytes: Uint8Array): Frame[] {
  const b = Buffer.from(bytes);
  must(b.readUInt32LE(0) === 0xa1b2c3d4 && b.readUInt16LE(4) === 2 && b.readUInt16LE(6) === 4, 'head of the file');
  must(b.readUInt32LE(20) === 105, 'link type');
  const out: Frame[] = [];
  const pieces = new Map<string, Buffer[]>();
  for (let i = 24; i < b.length; ) {
    const at = b.readUInt32LE(i) + b.readUInt32LE(i + 4) / 1e6;
    const size = b.readUInt32LE(i + 8);
    must(size === b.readUInt32LE(i + 12) && i + 16 + size <= b.length, 'length of a frame');
    const f = b.subarray(i + 16, i + 16 + size);
    i += 16 + size;
    const kind = (f[0]! >> 2) & 3;
    if (kind === 0) {
      out.push({ at, rule: f[0]! >> 4, to: mac(f, 4), from: mac(f, 10), bssid: mac(f, 16), body: f.subarray(24) });
      continue;
    }
    must(kind === 2, 'kind of a frame');
    const up = f[1] === 1;
    const frame: Frame = { at, bssid: mac(f, up ? 4 : 10), from: mac(f, up ? 10 : 16), to: mac(f, up ? 16 : 4) };
    out.push(frame);
    must(f.subarray(24, 30).toString('hex') === 'aaaa03000000', 'LLC');
    const type = f.readUInt16BE(30);
    const p = f.subarray(32);
    if (type === 0x0806) {
      must(p.length === 28 && p.subarray(0, 6).toString('hex') === '000108000604', 'ARP');
      frame.arp = { answer: p.readUInt16BE(6) === 2, who: ip4(p, 24), has: ip4(p, 14) };
      must(mac(p, 8) === frame.from, 'ARP names its sender');
      continue;
    }
    must(type === 0x0800 && p[0] === 0x45, 'IP');
    must(p.readUInt16BE(2) === p.length, 'length of IP');
    must(adds(p.subarray(0, 20)), 'sum of IP');
    frame.ip = { from: ip4(p, 12), to: ip4(p, 16), proto: p[9]! };
    let body = p.subarray(20);
    const part = p.readUInt16BE(6);
    if (part) {
      const key = p.readUInt16BE(4).toString();
      const list = pieces.get(key) ?? [];
      pieces.set(key, list);
      must((part & 0x1fff) * 8 === list.reduce((n, x) => n + x.length, 0), 'place of a piece');
      list.push(body);
      if (part & 0x2000) continue;
      body = Buffer.concat(list);
    }
    const head = Buffer.alloc(12);
    p.copy(head, 0, 12, 20);
    head[9] = p[9]!;
    head.writeUInt16BE(body.length, 10);
    must(adds(head, body), `sum of protocol ${p[9]}`);
    if (p[9] === 17) {
      must(body.readUInt16BE(4) === body.length, 'length of UDP');
      frame.udp = { from: body.readUInt16BE(0), to: body.readUInt16BE(2), data: body.subarray(8) };
    } else {
      must(p[9] === 6, 'protocol');
      const flags = body[13]!;
      frame.tcp = { from: body.readUInt16BE(0), to: body.readUInt16BE(2), seq: body.readUInt32BE(4), ack: body.readUInt32BE(8), flags: [...'FSRPA'].filter((_, k) => flags & (1 << k)).join(''), data: body.subarray((body[12]! >> 4) * 4) };
    }
  }
  return out;
}

/** What one side said over a connection, with every number checked as a real receiver does it. */
export function follow(frames: readonly Frame[], port: number): { up: string; down: string; flags: string[] } {
  const only = frames.filter((f) => f.tcp && (f.tcp.to === port || f.tcp.from === port));
  const caller = only[0]!.tcp!.from;
  const mine = only.filter((f) => f.tcp!.from === caller || f.tcp!.to === caller);
  const next: Record<string, number> = {};
  const said: Record<string, string> = { up: '', down: '' };
  for (const { tcp } of mine) {
    const [side, other] = tcp!.to === port ? ['up', 'down'] : ['down', 'up'];
    if (tcp!.flags.includes('S')) next[side!] = tcp!.seq;
    must(tcp!.seq === next[side!], `the ${side} side goes on where it was`);
    if (tcp!.flags.includes('A')) must(tcp!.ack === next[other!], `the ${side} side says what it has got`);
    said[side!] += tcp!.data.toString('latin1');
    next[side!] = (tcp!.seq + tcp!.data.length + (/[SF]/.test(tcp!.flags) ? 1 : 0)) % 2 ** 32;
  }
  return { up: said['up']!, down: said['down']!, flags: mine.map((f) => `${f.tcp!.to === port ? '>' : '<'}${f.tcp!.flags}`) };
}

/** Names in a question or an answer of DNS. */
export function readDns(data: Buffer): { n: number; flags: number; name: string; ip?: string } {
  const word = (i: number): [string, number] => {
    const parts: string[] = [];
    while (data[i]) {
      parts.push(data.subarray(i + 1, i + 1 + data[i]!).toString('latin1'));
      i += data[i]! + 1;
    }
    return [parts.join('.'), i + 1];
  };
  const [questions, answers] = [data.readUInt16BE(4), data.readUInt16BE(6)];
  let [name, i] = word(12);
  i += 4;
  if (!answers) return must(i === data.length, 'end of DNS'), { n: data.readUInt16BE(0), flags: data.readUInt16BE(2), name };
  if (questions) {
    must(data.readUInt16BE(i) === 0xc00c, 'a name that points back');
    i += 2 + 4;
  }
  must(data.readUInt16BE(i + 4) === 4 && i + 10 === data.length, 'record of DNS');
  return { n: data.readUInt16BE(0), flags: data.readUInt16BE(2), name, ip: ip4(data, i + 6) };
}

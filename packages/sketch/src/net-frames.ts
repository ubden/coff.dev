/**
 * Packets byte by byte, for the file that other programs open. Letters stand for bytes, as everywhere in this folder.
 * IEEE 802.11 for the radio, RFC 826 (ARP), 791 (IP), 768 (UDP), 9293 (TCP), 2131 (DHCP), 1035 and 6762 (DNS), 5905 (NTP),
 * 8446 (the first words of TLS), and the ESP-NOW frame as the ESP-IDF describes it.
 */

const b1 = (...n: number[]): string => String.fromCharCode(...n.map((x) => x & 255));
const b2 = (n: number): string => b1(n >> 8, n);
const b4 = (n: number): string => b1(n >>> 24, n >>> 16, n >>> 8, n);
/** The radio writes the small half first. */
const l2 = (n: number): string => b1(n, n >> 8);
export const ipBytes = (ip: string): string => b1(...ip.split('.').map(Number));
export const macBytes = (mac: string): string => b1(...mac.split(':').map((x) => parseInt(x, 16)));
export const EVERYBODY = 'FF:FF:FF:FF:FF:FF';
export const NOBODY = '00:00:00:00:00:00';

/** The sum of RFC 1071 over pairs of bytes. */
export function checksum(bytes: string): number {
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 2) sum += (bytes.charCodeAt(i) << 8) + (i + 1 < bytes.length ? bytes.charCodeAt(i + 1) : 0);
  while (sum > 0xffff) sum = (sum & 0xffff) + Math.floor(sum / 0x10000);
  return ~sum & 0xffff;
}

// ---- The radio

/** Kinds of frames that run the network itself. */
export const RULE = { askJoin: 0x00, mayJoin: 0x10, askNames: 0x40, tellName: 0x50, prove: 0xb0, leave: 0xc0, action: 0xd0 } as const;
const head = (kind: number, flags: number, a: string, b: string, c: string, n: number): string => b1(kind, flags) + l2(0) + macBytes(a) + macBytes(b) + macBytes(c) + l2((n & 0xfff) << 4);
export const ruleFrame = (kind: number, to: string, from: string, bssid: string, n: number, body: string): string => head(kind, 0, to, from, bssid, n) + body;
/** A frame that carries a packet: from a device up to the access point, or down from it. */
export const dataFrame = (up: boolean, bssid: string, from: string, to: string, n: number, type: number, packet: string): string =>
  (up ? head(0x08, 1, bssid, from, to, n) : head(0x08, 2, to, bssid, from, n)) + '\xaa\xaa\x03\0\0\0' + b2(type) + packet;
const element = (id: number, body: string): string => b1(id, body.length) + body;
const RATES = element(1, '\x82\x84\x8b\x96\x24\x30\x48\x6c');
/** What a network says about itself. The lock is WPA2 with a password. */
const about = (name: string, channel: number): string => element(0, name) + RATES + element(3, b1(channel));
const LOCK = element(48, `${l2(1)}\x00\x0f\xac\x04${l2(1)}\x00\x0f\xac\x04${l2(1)}\x00\x0f\xac\x02${l2(0)}`);
const able = (locked: boolean): string => l2(locked ? 0x11 : 0x01);
export const rules = {
  askNames: (): string => element(0, '') + RATES,
  tellName: (name: string, channel: number, locked: boolean): string => '\0'.repeat(8) + l2(100) + able(locked) + about(name, channel) + (locked ? LOCK : ''),
  prove: (turn: 1 | 2, status = 0): string => l2(0) + l2(turn) + l2(status),
  askJoin: (name: string, locked: boolean): string => able(locked) + l2(10) + element(0, name) + RATES + (locked ? LOCK : ''),
  mayJoin: (locked: boolean, status: number): string => able(locked) + l2(status) + l2(0xc001) + RATES,
  leave: (reason: number): string => l2(reason),
  /** ESP-NOW hides its message in a frame for makers of devices. */
  espNow: (chance: number, body: string): string => `\x7f\x18\xfe\x34${b4(chance)}${element(221, `\x18\xfe\x34\x04\x01${body}`)}`,
};

// ---- Packets

export const arp = (answer: boolean, fromMac: string, fromIp: string, toMac: string, toIp: string): string => `\0\x01\x08\0\x06\x04${b2(answer ? 2 : 1)}${macBytes(fromMac)}${ipBytes(fromIp)}${macBytes(toMac)}${ipBytes(toIp)}`;
/** `part`: where this piece belongs in a message that was too long for one packet. */
export function ip(n: number, proto: 6 | 17, from: string, to: string, body: string, part: { at: number; more: boolean } = { at: 0, more: false }): string {
  const first = `\x45\0${b2(20 + body.length)}${b2(n)}${b2((part.more ? 0x2000 : 0) | (part.at >> 3))}\x40${b1(proto)}`;
  const rest = ipBytes(from) + ipBytes(to);
  return first + b2(checksum(`${first}\0\0${rest}`)) + rest + body;
}
const withSum = (proto: 6 | 17, from: string, to: string, before: string, after: string): string => {
  const sum = checksum(`${ipBytes(from)}${ipBytes(to)}\0${b1(proto)}${b2(before.length + 2 + after.length)}${before}\0\0${after}`);
  return before + b2(proto === 17 && !sum ? 0xffff : sum) + after;
};
export const udp = (from: string, fromPort: number, to: string, toPort: number, body: string): string => withSum(17, from, to, b2(fromPort) + b2(toPort) + b2(8 + body.length), body);
export const TCP = { fin: 1, syn: 2, rst: 4, push: 8, ack: 16 } as const;
/** So many bytes fit into one packet of TCP here. */
export const SEGMENT = 1436;
export const tcp = (from: string, fromPort: number, to: string, toPort: number, seq: number, ack: number, flags: number, body: string): string => {
  const options = flags & TCP.syn ? `\x02\x04${b2(SEGMENT)}` : '';
  return withSum(6, from, to, b2(fromPort) + b2(toPort) + b4(seq) + b4(ack) + b1((5 + options.length / 4) << 4, flags) + b2(5744), `\0\0${options}${body}`);
};

/** Asks for an address (1 and 3), and offers or gives one (2 and 5). */
export function dhcp(kind: 1 | 2 | 3 | 5, chance: number, mac: string, ip_: string, server: string, name: string): string {
  const up = kind === 1 || kind === 3;
  const option = (id: number, body: string) => b1(id, body.length) + body;
  const mine = up
    ? (kind === 3 ? option(50, ipBytes(ip_)) + option(54, ipBytes(server)) : '') + option(12, name.replace(/[^\x21-\x7e]/g, '-').slice(0, 32) || 'device') + option(55, '\x01\x03\x1c\x06')
    : option(54, ipBytes(server)) + option(51, b4(86400)) + option(1, ipBytes('255.255.255.0')) + option(3, ipBytes(server)) + option(6, ipBytes(server));
  return `${b1(up ? 1 : 2)}\x01\x06\0${b4(chance)}\0\0\0\0${'\0'.repeat(4)}${up ? '\0\0\0\0' : ipBytes(ip_)}${up ? '\0\0\0\0' : ipBytes(server)}\0\0\0\0${macBytes(mac)}${'\0'.repeat(10 + 64 + 128)}\x63\x82\x53\x63${option(53, b1(kind))}${mine}\xff`;
}

const label = (name: string): string => `${name.split('.').filter(Boolean).map((p) => b1(Math.min(63, p.length)) + p.slice(0, 63)).join('')}\0`;
/** A question for an address, or its answer. `group`: everybody in the network hears it, and the one with this name answers. */
export function dns(n: number, name: string, answer: string | 'none' | undefined, group: boolean): string {
  const flags = answer === undefined ? (group ? 0 : 0x0100) : group ? 0x8400 : answer === 'none' ? 0x8183 : 0x8180;
  const found = answer !== undefined && answer !== 'none';
  const question = group && found ? '' : `${label(name)}\0\x01\0\x01`;
  const record = found ? `${group ? label(name) : '\xc0\x0c'}\0\x01${b2(group ? 0x8001 : 1)}${b4(group ? 120 : 300)}\0\x04${ipBytes(answer)}` : '';
  return b2(group ? 0 : n) + b2(flags) + b2(question ? 1 : 0) + b2(record ? 1 : 0) + b2(0) + b2(0) + question + record;
}

/** Seconds from 1900 to 1970, where the clock of NTP and that of computers begin. */
const AGES = 2_208_988_800;
const stamp = (seconds: number | string): string => (typeof seconds === 'string' ? seconds : b4((Math.floor(seconds) + AGES) >>> 0) + b4(Math.floor((seconds % 1) * 2 ** 32) >>> 0));
/** `asked` may also be the eight bytes that stood in the question. */
export const ntp = (asked: number | string, answer?: number): string =>
  answer === undefined ? `\x23${'\0'.repeat(39)}${stamp(asked)}` : `\x24\x02\x06\xe9${b4(0x100)}${b4(0x100)}COFF${stamp(answer - 1)}${stamp(asked)}${stamp(answer)}${stamp(answer)}`;

/** The first words of both ends before everything else is locked. The name of the server can still be read there. */
export const tls = {
  hello: (name: string, chance: string): string => {
    const own = `\0${b2(name.length)}${name}`;
    const more = `\0\0${b2(own.length + 2)}${b2(own.length)}${own}`;
    return record(22, 1, `\x03\x03${chance.padEnd(32, '\x2a').slice(0, 32)}\0\0\x02\xc0\x2f\x01\0${b2(more.length)}${more}`);
  },
  answer: (chance: string): string => record(22, 2, `\x03\x03${chance.padEnd(32, '\x15').slice(0, 32)}\0\xc0\x2f\0`),
  /** As many bytes as the locked message has. What is in it nobody can read, so zeros stand there. */
  locked: (size: number): string => {
    let out = '';
    // 24 bytes of each piece are for the lock.
    for (let left = size; left > 0; left -= 16384) out += `\x17\x03\x03${b2(Math.min(left, 16384) + 24)}${'\0'.repeat(Math.min(left, 16384) + 24)}`;
    return out;
  },
};
const record = (kind: number, what: number, body: string): string => `${b1(kind)}\x03\x03${b2(body.length + 4)}${b1(what, body.length >> 16)}${b2(body.length)}${body}`;

/** A message of a WebSocket, RFC 6455. The one who called covers its bytes with a mask. */
export function webSocketFrame(data: string, binary: boolean, masked: boolean): string {
  const size = data.length;
  const first = b1(0x80 | (binary ? 2 : 1), (masked ? 0x80 : 0) | (size < 126 ? size : size < 65536 ? 126 : 127));
  const more = size < 126 ? '' : size < 65536 ? b2(size) : b4(0) + b4(size);
  if (!masked) return first + more + data;
  const mask = [0x37, 0xfa, 0x21, 0x3d];
  return first + more + b1(...mask) + Array.from(data, (c, i) => b1(c.charCodeAt(0) ^ mask[i % 4]!)).join('');
}

// ---- The file

/** A file in the first format of libpcap: whole frames of 802.11 (link type 105), with the microsecond at which each was seen. */
export function pcap(frames: readonly { at: number; bytes: string }[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(24 + frames.reduce((n, f) => n + 16 + f.bytes.length, 0));
  const view = new DataView(out.buffer);
  view.setUint32(0, 0xa1b2c3d4, true);
  view.setUint16(4, 2, true);
  view.setUint16(6, 4, true);
  view.setUint32(16, 65535, true);
  view.setUint32(20, 105, true);
  let i = 24;
  for (const { at, bytes } of frames) {
    const micro = Math.round(at * 1e6);
    view.setUint32(i, Math.floor(micro / 1e6), true);
    view.setUint32(i + 4, micro % 1e6, true);
    view.setUint32(i + 8, bytes.length, true);
    view.setUint32(i + 12, bytes.length, true);
    i += 16;
    for (let k = 0; k < bytes.length; k++) out[i + k] = bytes.charCodeAt(k);
    i += bytes.length;
  }
  return out;
}

import { putChars, takes } from '../core.ts';
import { chars, clock, explain, hasWifi, hostOf, Ip, noInternet } from '../libraries/net-base.ts';
import { bytesInto, bytesOf } from '../libraries/radio-bytes.ts';
import { charsText } from '../compile.ts';
import type { Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { ONE_WAY, Way, type Packet, type Server, type Socket } from '../net-way.ts';
import type { Type } from '../types.ts';
import { openOf, take, type Open } from './descriptors.ts';
import { refusing, whyNumber, type Why } from './errno.ts';
import { fields, put, wake } from './kit.ts';
import { forgotten, hold, lookUp, online, till } from './online.ts';

/** lwip/sockets.h: connections (TCP) and messages (UDP) as every program in C knows them. */

const [STREAM, MESSAGES] = [1, 2];
/** Numbers of sockets: FD_SETSIZE minus CONFIG_LWIP_MAX_SOCKETS, and how many there are. */
export const [FIRST, MOST] = [54, 10];
/** Seconds between two questions whether somebody is there, and when it stops after twelve of them. */
export const ASKS = 1.5;
const GIVES_UP = 12 * ASKS;
/** Somebody is there but says no. */
const NO = 2 * ONE_WAY;
const FREE_PORTS = 49152;
const PEEK = 1;
const ALL = 2;
const AT_ONCE = 8;
const ANYWHERE = '0.0.0.0';

/** Messages that wake the program up. */
class Ear extends Way<Packet> {
  private readonly m: Machine;
  constructor(m: Machine) {
    super();
    this.m = m;
  }
  override send(now: number, what: Packet, bytes: number, far?: number): void {
    super.send(now, what, bytes, far);
    wake(this.m);
  }
}

export class Sock implements Open {
  readonly type: number;
  /** Where it waits for others. */
  port = 0;
  line: Socket | undefined;
  server: Server | undefined;
  /** Those who have called and wait. */
  readonly callers: Socket[] = [];
  ear: Ear | undefined;
  /** Where messages go when nobody says so. */
  to: { ip: string; port: number } | undefined;
  /** A connection that is being made: when it is known how it went, and what was wrong. */
  calls: { at: number; line: Socket | undefined; why: Why | undefined; again?: { at: number; dial: () => Socket | 'lost' | 'refused' } | undefined } | undefined;
  /** Seconds that reading may take. */
  patience = Infinity;
  waits = true;
  /** What went wrong while nobody asked. */
  error = 0;
  private mute = false;
  private deaf = false;
  private broken = false;

  constructor(type: number) {
    this.type = type;
  }

  call(m: Machine, line: Socket): this {
    this.line = line;
    line.heard = () => wake(m);
    return this;
  }
  /** The connection is there, or it is known that it does not come. */
  settle(m: Machine): boolean {
    const { calls } = this;
    if (!calls) return true;
    const { again } = calls;
    // Nobody was there, and the chip asks once more: the other board may have joined by now.
    while (again && calls.again && again.at <= clock(m) && again.at < calls.at) {
      const found = again.dial();
      if (found === 'lost') again.at += ASKS;
      else Object.assign(calls, typeof found === 'string' ? { at: clock(m) + NO, why: 'ECONNRESET' } : { at: found.since, line: found }, { again: undefined });
    }
    if (clock(m) < calls.at) return false;
    this.calls = undefined;
    if (calls.line) this.call(m, calls.line);
    else this.error = whyNumber(calls.why!);
    return true;
  }
  /** Microseconds until something may have changed. */
  next(m: Machine): number {
    const now = clock(m);
    if (this.calls) return till(m, Math.min(this.calls.at, this.calls.again?.at ?? Infinity));
    if (this.server) return Math.min(...this.callers.map((c) => till(m, c.since)), 1e6);
    if (this.ear) return this.ear.end > now ? 500 : 1e6;
    const { line } = this;
    if (!line) return 1e6;
    if (line.stir) return 5000;
    return line.arrives > now ? till(m, line.arrives) : line.left ? 500 : 1e6;
  }
  /** Something is there to read, or it is clear that nothing will come. */
  readable(m: Machine): boolean {
    const now = clock(m);
    if (!this.settle(m)) return false;
    if (this.server) return this.callers.some((c) => c.since <= now);
    if (this.ear) return this.ear.here(now).length > 0;
    return !this.line || this.deaf || this.line.available(now) > 0 || this.line.over(now);
  }
  writable(m: Machine): boolean {
    if (!this.settle(m)) return false;
    return this.type === MESSAGES || !!this.line || !!this.error;
  }

  /** Waits, unless the program does not want to. */
  private within(m: Machine, flags: number, look: () => number | undefined, seconds = this.patience): number {
    const no = refusing(m);
    return hold(m, !this.waits || flags & AT_ONCE ? 0 : seconds, look, () => no('EAGAIN'), () => this.next(m));
  }
  read(m: Machine, count: number, into: (bytes: readonly number[]) => void, flags = 0, from?: (ip: string, port: number) => void): number {
    takes(m, 200, 20);
    const no = refusing(m);
    if (this.type === MESSAGES) {
      const look = (): number | undefined => {
        const now = clock(m);
        const packet = flags & PEEK ? this.ear?.here(now)[0] : this.ear?.take(now);
        if (!packet) return undefined;
        // What does not fit of a message is lost.
        const bytes = codes(packet.bytes.slice(0, count));
        into(bytes);
        from?.(packet.ip, packet.port);
        return bytes.length;
      };
      return this.within(m, flags, look);
    }
    if (!this.settle(m) || !this.line) return no('ENOTCONN');
    const { line } = this;
    const look = (): number | undefined => {
      const now = clock(m);
      const here = line.available(now);
      const over = line.over(now);
      if (here && (!(flags & ALL) || here >= count || over)) {
        const bytes = codes(flags & PEEK ? line.peek(now).slice(0, count) : line.read(now, count));
        into(bytes);
        from?.(line.other.ip, line.other.port);
        return bytes.length;
      }
      if (line.fate) return no(line.fate === 'refused' ? 'ECONNRESET' : 'ECONNABORTED');
      if (this.broken) return no('ECONNRESET');
      if (this.deaf || over) return 0;
      return !line.open(now) && forgotten(m) ? no('ECONNABORTED') : undefined;
    };
    return this.within(m, flags, look);
  }
  write(m: Machine, bytes: readonly number[]): number {
    takes(m, 400 + bytes.length, 40 + bytes.length * 0.1);
    const no = refusing(m);
    if (this.type === MESSAGES) return this.to ? this.send(m, bytes, this.to.ip, this.to.port) : no('EDESTADDRREQ');
    if (!this.settle(m) || !this.line) return no('ENOTCONN');
    if (this.mute) return no('ENOTCONN');
    const now = clock(m);
    const { line } = this;
    if (line.open(now)) return line.write(now, text(bytes));
    if (this.broken) return no('ECONNRESET');
    // The other end is gone. The first bytes still leave, and the answer to them is that nobody wants them.
    if (line.left) this.broken = true;
    else if (forgotten(m)) return no('ECONNABORTED');
    return bytes.length;
  }
  /** A single message. */
  send(m: Machine, bytes: readonly number[], ip: string, port: number): number {
    const { net } = m.world;
    const host = hostOf(m);
    if (!online(m)) return refusing(m)('EHOSTUNREACH');
    if (bytes.length > 65_507) return refusing(m)('EMSGSIZE');
    if (!this.ear) this.hear(m, freePort(m));
    if (net.beyond(host, ip) && port !== 123) noInternet(m, ip);
    net.send(host, this.port, ip, port, text(bytes), clock(m));
    return bytes.length;
  }
  hear(m: Machine, port: number): void {
    this.port = port;
    hostOf(m).ears.set(port, (this.ear = new Ear(m)));
  }
  shut(m: Machine, how: number): void {
    if (how !== 1) this.deaf = true;
    if (how !== 0) this.mute = true;
    if (how === 2) this.line?.close(clock(m));
    wake(m);
  }
  close(m: Machine): number {
    const now = clock(m);
    this.line?.close(now);
    this.calls?.line?.close(now);
    for (const c of this.callers) c.close(now);
    if (this.server) m.world.net.deaf(this.server, now);
    const { ears } = hostOf(m);
    if (this.ear && ears.get(this.port) === this.ear) ears.delete(this.port);
    this.deaf = this.mute = true;
    return 0;
  }
}
const codes = (bytes: string): number[] => Array.from(bytes, (c) => c.charCodeAt(0));
const text = (bytes: readonly number[]): string => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 4096) out += String.fromCharCode(...bytes.slice(i, i + 4096));
  return out;
};
const freePort = (m: Machine): number => {
  const { ears, servers } = hostOf(m);
  let free = FREE_PORTS;
  while (ears.has(free) || servers.has(free)) free++;
  return free;
};

// ---- Addresses: the bytes of sockaddr_in are length, family, port and address, the last two with the high byte first.

const SIZE = 16;
const asBytes = (ip: string, port: number): number[] => [SIZE, 2, port >> 8, port & 255, ...Ip.of(ip).parts, 0, 0, 0, 0, 0, 0, 0, 0];
const readAddress = (m: Machine, from: unknown, t: Type): { family: number; ip: string; port: number } | undefined => {
  if (!(from instanceof Ref)) return undefined;
  const [, family, high, low, ...ip] = bytesOf(m, from, t, 8) as [number, number, number, number, number, number, number, number];
  return { family, ip: new Ip(...ip).toText(), port: high * 256 + low };
};
const writeAddress = (m: Machine, to: unknown, t: Type, size: unknown, ip: string, port: number): void => {
  if (!(to instanceof Ref)) return;
  const room = size instanceof Ref ? (size.at[size.i] as number) : SIZE;
  bytesInto(m, to, t, asBytes(ip, port).slice(0, room));
  put(size, SIZE);
};
/** Of an address of any of these kinds: a number, or a struct with one in it. */
const numberIn = (v: unknown): number => {
  let x = v;
  while (Array.isArray(x)) x = x[0];
  return x instanceof Ref ? numberIn(x.at[x.i]) : (x as number) >>> 0;
};
const noSix = (m: Machine): void => m.world.note('ipv6', 'Bu laboratuvardaki ağda yalnız IPv4 var: AF_INET6 yerine AF_INET kullan.', 'The network of this lab has IPv4 only: use AF_INET in place of AF_INET6.');

const sock = (m: Machine, n: number): Sock | undefined => {
  const s = openOf(m).get(n);
  return s instanceof Sock ? s : undefined;
};
/** A function of a socket, with the refusal for a number that is none. */
const of = (run: (m: Machine, s: Sock, ...values: never[]) => number) => (m: Machine, n: number, ...values: never[]): number => {
  const s = sock(m, n);
  return s ? run(m, s, ...values) : refusing(m)('EBADF');
};

function make(m: Machine, family: number, type: number): number {
  takes(m, 300, 60);
  const no = refusing(m);
  if (!hasWifi(m)) return no('ENOBUFS');
  if (family === 10) return noSix(m), no('EAFNOSUPPORT');
  if (type !== STREAM && type !== MESSAGES) {
    m.world.note('raw socket', 'Burada yalnız SOCK_STREAM (TCP) ve SOCK_DGRAM (UDP) soketleri var. Ping için ping/ping_sock.h kullan.', 'Only the sockets SOCK_STREAM (TCP) and SOCK_DGRAM (UDP) are here. For a ping use ping/ping_sock.h.');
    return no('EPROTONOSUPPORT');
  }
  const n = take(m, FIRST, MOST, new Sock(type));
  if (n !== undefined) return n;
  m.world.note('too many sockets', `Aynı anda en çok ${MOST} soket açık olabilir. İşi biteni close(sock); ile kapat.`, `There is room for ${MOST} open sockets. Close the ones that are done with close(sock);.`);
  return no('ENFILE');
}
function bind(m: Machine, s: Sock, from: unknown, t: Type): number {
  const no = refusing(m);
  const address = readAddress(m, from, t);
  if (!address || s.server || s.ear) return no('EINVAL');
  if (address.family === 10) return noSix(m), no('EAFNOSUPPORT');
  if (address.family !== 2) {
    m.world.note('sin_family', 'Adresin türü yazılmamış: dest_addr.sin_family = AF_INET; ekle.', 'The kind of the address is missing: add dest_addr.sin_family = AF_INET;.');
    return no('EAFNOSUPPORT');
  }
  const port = address.port || freePort(m);
  const { ears, servers } = hostOf(m);
  if ((s.type === STREAM ? servers : ears).has(port)) {
    m.world.note(`port ${port}`, `${port} numaralı kapıyı bu programda başka biri kullanıyor. İkisine ayrı numara ver ya da öncekini close() ile kapat.`, `Something else in this program uses port ${port}. Give them two numbers, or close the first one with close().`);
    return no('EADDRINUSE');
  }
  if (s.type === STREAM) s.port = port;
  else s.hear(m, port);
  return 0;
}
function listen(m: Machine, s: Sock): number {
  const no = refusing(m);
  if (s.type !== STREAM) return no('EOPNOTSUPP');
  if (s.server) return 0;
  s.port ||= freePort(m);
  s.server = m.world.net.listen(hostOf(m), s.port, (line) => {
    s.callers.push(line);
    wake(m);
  });
  return 0;
}
function accept(m: Machine, s: Sock, to: unknown, t: Type, size: unknown): number {
  const no = refusing(m);
  if (!s.server) return no('EINVAL');
  const look = (): number | undefined => {
    const i = s.callers.findIndex((c) => c.since <= clock(m));
    if (i < 0) return undefined;
    const [line] = s.callers.splice(i, 1);
    const n = take(m, FIRST, MOST, new Sock(STREAM).call(m, line!));
    if (n === undefined) return line!.close(clock(m)), no('ENFILE');
    writeAddress(m, to, t, size, line!.other.ip, line!.other.port);
    return n;
  };
  return hold(m, s.waits ? s.patience : 0, look, () => no('EAGAIN'), () => s.next(m));
}
function connect(m: Machine, s: Sock, to: unknown, t: Type): number {
  takes(m, 500, 100);
  const no = refusing(m);
  const address = readAddress(m, to, t);
  if (!address) return no('EINVAL');
  if (address.family === 10) return noSix(m), no('EAFNOSUPPORT');
  if (address.family !== 2) return no('EAFNOSUPPORT');
  const { ip, port } = address;
  if (s.type === MESSAGES) return (s.to = { ip, port }), 0;
  if (!s.settle(m)) return no('EALREADY');
  if (s.line) return no('EISCONN');
  if (!online(m)) return no('EHOSTUNREACH');
  const { net } = m.world;
  const [host, now] = [hostOf(m), clock(m)];
  const found = net.beyond(host, ip) ? 'lost' : net.connect(host, ip, port, now);
  const outside = net.beyond(host, ip);
  const again = (): Socket | 'lost' | 'refused' => {
    const then = net.connect(host, ip, port, clock(m));
    if (typeof then === 'string') explain(m, then, ip, port);
    return then;
  };
  if (outside) noInternet(m, ip);
  else if (found === 'refused') explain(m, found, ip, port);
  s.error = 0;
  s.calls = typeof found === 'string' ? { at: now + (found === 'lost' ? GIVES_UP : NO), line: undefined, why: found === 'lost' ? 'ECONNABORTED' : 'ECONNRESET', again: found === 'lost' && !outside ? { at: now + ASKS, dial: again } : undefined } : { at: found.since, line: found, why: undefined };
  if (!s.waits) return no('EINPROGRESS');
  return hold(m, Infinity, () => (s.settle(m) ? (s.error ? no(s.error) : 0) : undefined), () => 0, () => s.next(m));
}

/** struct timeval as seconds. Nothing in it means: for ever. */
const seconds = (m: Machine, v: Ref, t: Type): number => {
  const [sec, us] = t.k === 'ptr' && t.to.k === 'struct' ? (fields(v) as [number, number]) : [new DataView(Uint8Array.from(bytesOf(m, v, t, 8)).buffer).getInt32(0, true), 0];
  return sec + us / 1e6 || Infinity;
};
const LEVEL = 0xfff;
function setOption(m: Machine, s: Sock, level: number, name: number, v: unknown, t: Type): number {
  const no = refusing(m);
  if (!(v instanceof Ref)) return no('EINVAL');
  if (level === LEVEL && name === 0x1006) s.patience = seconds(m, v, t);
  else if (level === 0 && (name === 3 || name === 4)) {
    const group = new Ip(...bytesOf(m, v, t, 4)).toText();
    const { groups } = hostOf(m);
    if (!/^2(?:2[4-9]|3\d)\./.test(group)) return no('EADDRNOTAVAIL');
    if (name === 3) groups.add(group);
    else groups.delete(group);
  } else if (level === 41) return noSix(m), no('ENOPROTOOPT');
  // All the others change nothing that could be seen here.
  return 0;
}
function getOption(m: Machine, s: Sock, level: number, name: number, to: unknown, _t: Type, size: unknown): number {
  const no = refusing(m);
  if (!(to instanceof Ref)) return no('EINVAL');
  s.settle(m);
  if (level === LEVEL && name === 0x1007) {
    put(to, s.error);
    s.error = 0;
  } else if (level === LEVEL && name === 0x1008) put(to, s.type);
  else if (level === LEVEL && name === 0x0002) put(to, Number(!!s.server));
  else return no('ENOPROTOOPT');
  put(size, 4);
  return 0;
}

/** fd_set: a bit for each number. */
const has = (set: unknown, n: number): boolean => set instanceof Ref && !!(((fields(set)[0] as number[])[n >> 5]! >>> (n & 31)) & 1);
const mark = (set: unknown, n: number, on: boolean): void => {
  if (!(set instanceof Ref)) return;
  const words = fields(set)[0] as number[];
  if (n < 0 || n >= 64) return;
  words[n >> 5] = (on ? words[n >> 5]! | (1 << (n & 31)) : words[n >> 5]! & ~(1 << (n & 31))) >>> 0;
};
function select(m: Machine, count: number, reads: unknown, writes: unknown, fails: unknown, time: unknown): number {
  takes(m, 300, 30);
  const no = refusing(m);
  const wanted = Array.from({ length: Math.min(64, count) }, (_, n) => ({ n, read: has(reads, n), write: has(writes, n) })).filter((w) => w.read || w.write);
  if (wanted.some((w) => !openOf(m).has(w.n))) return no('EBADF');
  const socks = wanted.map((w) => ({ ...w, s: sock(m, w.n) }));
  const show = (ready: { n: number; read: boolean; write: boolean }[]): number => {
    for (const w of wanted) {
      const r = ready.find((x) => x.n === w.n);
      mark(reads, w.n, !!r?.read);
      mark(writes, w.n, !!r?.write);
      mark(fails, w.n, false);
    }
    return ready.reduce((sum, r) => sum + Number(r.read) + Number(r.write), 0);
  };
  const look = (): number | undefined => {
    // Files are always ready.
    const ready = socks.map(({ n, read, write, s }) => ({ n, read: read && (s?.readable(m) ?? true), write: write && (s?.writable(m) ?? true) })).filter((r) => r.read || r.write);
    return ready.length ? show(ready) : undefined;
  };
  const [sec, us] = time instanceof Ref ? (fields(time) as [number, number]) : [Infinity, 0];
  return hold(m, sec + us / 1e6, look, () => show([]), () => Math.min(1e6, ...socks.map(({ s }) => s?.next(m) ?? 1e6)));
}

// ---- lwip/netdb.h

const [NO_NAME, NO_SERVICE, FAILED] = [200, 201, 202];
/** Seconds for a question about a name. */
const ASKING = 0.03;
/** Asks for the address of a name and goes on with what `then` gives. */
function named(m: Machine, name: string, then: (ip: string | undefined) => number): number {
  takes(m, 500, 100);
  const at = clock(m);
  if (!/^[\d.]+$/.test(name) && !online(m)) return then(undefined);
  const ip = lookUp(m, name);
  if (ip === undefined) {
    if (/\.local$/i.test(name)) m.world.note(`name ${name}`, `"${name}" adında bir kart bu ağda yok. O kartın programında mdns_hostname_set("${name.replace(/\.local$/i, '')}"); var mı?`, `No board in this network is called "${name}". Does its program have mdns_hostname_set("${name.replace(/\.local$/i, '')}");?`);
    else noInternet(m, name);
  }
  return hold(m, /^[\d.]+$/.test(name) ? 0 : ASKING, () => (clock(m) >= at + ASKING ? then(ip) : undefined), () => then(ip), () => till(m, at + ASKING));
}
function lookAll(m: Machine, host: unknown, service: unknown, hints: unknown, to: Ref): number {
  const [flags = 0, family = 0, type = 0, protocol = 0] = hints instanceof Ref ? (fields(hints) as number[]) : [];
  if (!(host instanceof Ref) && !(service instanceof Ref)) return NO_NAME;
  if (family !== 0 && family !== 2) return family === 10 ? (noSix(m), FAILED) : 204;
  const port = service instanceof Ref ? Number(charsText(m, service)) : 0;
  if (!(port >= 0 && port <= 0xffff)) return NO_SERVICE;
  const name = host instanceof Ref ? charsText(m, host) : flags & 1 ? ANYWHERE : '127.0.0.1';
  put(to, 0);
  return named(m, name, (ip) => {
    if (ip === undefined) return FAILED;
    const [size, kind, ...data] = asBytes(ip, port);
    const address = new Ref([[size, kind, data]], 0);
    put(to, new Ref([[flags, 2, type, protocol, SIZE, address, flags & 2 ? chars(name) : 0, 0]], 0));
    return 0;
  });
}

/** What inet_ntoa() gives lies in one place for all, so the next call writes over it. */
const last = new WeakMap<Machine, Ref>();
const shown = (m: Machine, address: string): Ref => {
  let r = last.get(m);
  if (!r) last.set(m, (r = new Ref(new Array<number>(16).fill(0), 0)));
  putChars(m, r, address, 16);
  return r;
};
const swap = (n: number): number => ((n & 255) << 24 | (n & 0xff00) << 8 | (n >>> 8) & 0xff00 | n >>> 24) >>> 0;
const swapHalf = (n: number): number => ((n & 255) << 8) | ((n >> 8) & 255);
/** As inet_aton reads them: four numbers, and nothing else here. */
const good = (address: string): boolean => /^\d{1,3}(?:\.\d{1,3}){3}$/.test(address) && address.split('.').every((p) => Number(p) < 256);
const toText = (_m: Machine, v: unknown): string => Ip.from(numberIn(v)).toText();
const into = (m: Machine, address: string, to: unknown, room: number): unknown => (address.length < room ? (putChars(m, to, address, room), to) : 0);

/** lwip/inet.h and arpa/inet.h. */
export const INET: Library = {
  functions: {
    'uint32_t htonl(uint32_t n)': (_m: Machine, n: number) => swap(n),
    'uint32_t ntohl(uint32_t n)': (_m: Machine, n: number) => swap(n),
    'uint16_t htons(uint16_t n)': (_m: Machine, n: number) => swapHalf(n),
    'uint16_t ntohs(uint16_t n)': (_m: Machine, n: number) => swapHalf(n),
    'uint32_t inet_addr(text address)': (_m: Machine, address: string) => (good(address) ? Ip.of(address).number : 0xffffffff),
    'int inet_aton(text address, any to)': (_m: Machine, address: string, to: Ref) => {
      if (good(address)) fields(to)[0] = Ip.of(address).number;
      return Number(good(address));
    },
    'char* inet_ntoa(any address)': (m: Machine, v: unknown) => shown(m, toText(m, v)),
    'char* inet_ntoa_r(any address, char* to, int room)': (m: Machine, v: unknown, _t: Type, to: unknown, room: number) => into(m, toText(m, v), to, room),
    // Only to let programs build that can do both: addresses of IPv6 never turn up in this network.
    'char* inet6_ntoa_r(any address, char* to, int room)': (m: Machine, _v: unknown, _t: Type, to: unknown, room: number) => into(m, '::', to, room),
    'const char* inet_ntop(int family, any address, char* to, uint32_t room)': (m: Machine, family: number, v: unknown, t: Type, to: unknown, room: number) => {
      if (family !== 2) return noSix(m), refusing(m)('EAFNOSUPPORT'), 0;
      const r = into(m, new Ip(...bytesOf(m, v, t, 4)).toText(), to, room);
      if (!r) refusing(m)('ENOSPC');
      return r;
    },
    'int inet_pton(int family, text address, any to)': (m: Machine, family: number, address: string, to: unknown, t: Type) => {
      if (family !== 2) return noSix(m), refusing(m)('EAFNOSUPPORT');
      if (good(address)) bytesInto(m, to, t, Ip.of(address).parts);
      return Number(good(address));
    },
    'char* ip4addr_ntoa(const ip4_addr_t* address)': (m: Machine, v: unknown) => shown(m, toText(m, v)),
    'char* ip4addr_ntoa_r(const ip4_addr_t* address, char* to, int room)': (m: Machine, v: unknown, to: unknown, room: number) => into(m, toText(m, v), to, room),
    'int ip4addr_aton(text address, ip4_addr_t* to)': (_m: Machine, address: string, to: Ref) => {
      if (good(address)) fields(to)[0] = Ip.of(address).number;
      return Number(good(address));
    },
    'char* ipaddr_ntoa(const ip_addr_t* address)': (m: Machine, v: unknown) => shown(m, Ip.from(four(v)[0]!).toText()),
    'char* ipaddr_ntoa_r(const ip_addr_t* address, char* to, int room)': (m: Machine, v: unknown, to: unknown, room: number) => into(m, Ip.from(four(v)[0]!).toText(), to, room),
    'int ipaddr_aton(text address, ip_addr_t* to)': (_m: Machine, address: string, to: Ref) => {
      if (good(address)) [four(to)[0], fields(to)[1]] = [Ip.of(address).number, 0];
      return Number(good(address));
    },
    'uint32_t ipaddr_addr(text address)': (_m: Machine, address: string) => (good(address) ? Ip.of(address).number : 0xffffffff),
  },
  constants: {
    IPADDR_TYPE_V4: 0,
    IPADDR_TYPE_V6: 6,
    IPADDR_TYPE_ANY: 46,
    ...Object.fromEntries(['INADDR', 'IPADDR'].flatMap((name) => [['ANY', 0], ['NONE', 0xffffffff], ['LOOPBACK', 0x7f000001], ['BROADCAST', 0xffffffff]].map(([what, n]) => [`${name}_${what}`, ['uint32_t', n] as [string, number]]))),
  },
  code: `typedef uint32_t in_addr_t;
typedef uint16_t in_port_t;
typedef uint8_t u8_t; typedef int8_t s8_t; typedef uint16_t u16_t; typedef int16_t s16_t; typedef uint32_t u32_t; typedef int32_t s32_t;
struct in_addr { in_addr_t s_addr; };
union __in6_addr_un_t { uint32_t u32_addr[4]; uint8_t u8_addr[16]; };
struct in6_addr { __in6_addr_un_t un; };
struct ip4_addr_t { uint32_t addr; };
struct ip6_addr_t { uint32_t addr[4]; uint8_t zone; };
union __ip_union_t { ip6_addr_t ip6; ip4_addr_t ip4; };
struct ip_addr_t { __ip_union_t u_addr; uint8_t type; };`,
};
/** The IPv4 address in an ip_addr_t. */
const four = (v: unknown): number[] => (fields(v)[0] as number[][])[1]!;

const own = (which: 'mine' | 'theirs') => of((m, s, to: unknown, t: Type, size: unknown) => {
  s.settle(m);
  const { line } = s;
  if (which === 'theirs') {
    const at = line ? { ip: line.other.ip, port: line.other.port } : s.to;
    return at ? (writeAddress(m, to, t, size, at.ip, at.port), 0) : refusing(m)('ENOTCONN');
  }
  writeAddress(m, to, t, size, line?.ip ?? ANYWHERE, line?.port ?? s.port);
  return 0;
});
const bytesFor = (m: Machine, to: unknown, t: Type) => (bytes: readonly number[]): void => bytesInto(m, to, t, bytes);

export const SOCKETS: Library = {
  // Only a program that uses one of these names is stopped.
  mine: /^(recvmsg|sendmsg|lwip_recvmsg|lwip_sendmsg|readv|writev|iovec|msghdr|cmsghdr|CMSG_\w+|in_pktinfo|ip_mreqn)$/,
  lacks: () => ({
    tr: 'Mesajı parçalı listeyle alıp veren recvmsg(…) ve sendmsg(…) burada yok. recvfrom(…) ve sendto(…) kullan: gönderenin adresini onlar da verir. sdkconfig dosyasında CONFIG_LWIP_NETBUF_RECVINFO satırı varsa sil.',
    en: 'recvmsg(…) and sendmsg(…), which work with lists of pieces, are not here. Use recvfrom(…) and sendto(…): they also tell the address of the sender. Take the line CONFIG_LWIP_NETBUF_RECVINFO out of sdkconfig if it is there.',
  }),
  functions: {
    'int socket(int family, int type, int protocol)': make,
    'int bind(int s, any address, uint32_t size)': of(bind),
    'int listen(int s, int most)': of(listen),
    'int accept(int s, any address, any size)': of(accept),
    'int connect(int s, any address, uint32_t size)': of(connect),
    'int send(int s, any data, size_t count, int flags)': of((m, s, v: unknown, t: Type, count: number) => s.write(m, bytesOf(m, v, t, count))),
    'int recv(int s, any to, size_t count, int flags)': of((m, s, to: unknown, t: Type, count: number, flags: number) => s.read(m, count, bytesFor(m, to, t), flags)),
    'int sendto(int s, any data, size_t count, int flags, any address, uint32_t size)': of((m, s, v: unknown, t: Type, count: number, _flags: number, to: unknown, tt: Type) => {
      const bytes = bytesOf(m, v, t, count);
      const address = readAddress(m, to, tt);
      if (s.type === STREAM || !address) return s.write(m, bytes);
      takes(m, 400 + bytes.length, 40 + bytes.length * 0.1);
      if (address.family !== 2) return refusing(m)('EAFNOSUPPORT');
      return s.send(m, bytes, address.ip, address.port);
    }),
    'int recvfrom(int s, any to, size_t count, int flags, any address, any size)': of((m, s, to: unknown, t: Type, count: number, flags: number, from: unknown, ft: Type, size: unknown) => s.read(m, count, bytesFor(m, to, t), flags, (ip, port) => writeAddress(m, from, ft, size, ip, port))),
    'int shutdown(int s, int how)': of((m, s, how: number) => (s.line ? (s.shut(m, how), 0) : refusing(m)('ENOTCONN'))),
    'int setsockopt(int s, int level, int name, any value, uint32_t size)': of(setOption),
    'int getsockopt(int s, int level, int name, any to, any size)': of(getOption),
    'int getpeername(int s, any address, any size)': own('theirs'),
    'int getsockname(int s, any address, any size)': own('mine'),
    'int fcntl(int s, int what, int value = 0)': (m: Machine, n: number, what: number, value: number) => {
      const s = sock(m, n);
      if (!s) return openOf(m).has(n) || n < 3 ? 0 : refusing(m)('EBADF');
      if (what === 3) return s.waits ? 2 : 2 | NONBLOCK;
      if (what === 4) s.waits = !(value & NONBLOCK);
      return 0;
    },
    'int ioctlsocket(int s, long what, any value)': of((m, s, what: number, v: Ref) => {
      if (what === WAITS) s.waits = !v.at[v.i];
      else if (what === HERE) put(v, s.line?.available(clock(m)) ?? 0);
      else return refusing(m)('ENOSYS');
      return 0;
    }),
    'int select(int count, fd_set* reads, fd_set* writes, fd_set* fails, timeval* time)': select,
    'void FD_ZERO(fd_set* set)': (_m: Machine, set: Ref) => void (fields(set)[0] as number[]).fill(0),
    'void FD_SET(int n, fd_set* set)': (_m: Machine, n: number, set: Ref) => mark(set, n, true),
    'void FD_CLR(int n, fd_set* set)': (_m: Machine, n: number, set: Ref) => mark(set, n, false),
    'int FD_ISSET(int n, fd_set* set)': (_m: Machine, n: number, set: Ref) => Number(has(set, n)),
  },
  constants: {
    SOCK_STREAM: STREAM,
    SOCK_DGRAM: MESSAGES,
    SOCK_RAW: 3,
    AF_UNSPEC: 0,
    AF_INET: 2,
    AF_INET6: 10,
    PF_UNSPEC: 0,
    PF_INET: 2,
    PF_INET6: 10,
    IPPROTO_IP: 0,
    IPPROTO_ICMP: 1,
    IPPROTO_TCP: 6,
    IPPROTO_UDP: 17,
    IPPROTO_IPV6: 41,
    IPPROTO_ICMPV6: 58,
    IPPROTO_RAW: 255,
    SOL_SOCKET: LEVEL,
    SO_REUSEADDR: 4,
    SO_KEEPALIVE: 8,
    SO_BROADCAST: 0x20,
    SO_ACCEPTCONN: 2,
    SO_LINGER: 0x80,
    SO_REUSEPORT: 0x200,
    SO_SNDBUF: 0x1001,
    SO_RCVBUF: 0x1002,
    SO_SNDTIMEO: 0x1005,
    SO_RCVTIMEO: 0x1006,
    SO_ERROR: 0x1007,
    SO_TYPE: 0x1008,
    SO_BINDTODEVICE: 0x100b,
    MSG_PEEK: PEEK,
    MSG_WAITALL: ALL,
    MSG_OOB: 4,
    MSG_DONTWAIT: AT_ONCE,
    MSG_MORE: 0x10,
    MSG_NOSIGNAL: 0x20,
    TCP_NODELAY: 1,
    TCP_KEEPALIVE: 2,
    TCP_KEEPIDLE: 3,
    TCP_KEEPINTVL: 4,
    TCP_KEEPCNT: 5,
    IP_TOS: 1,
    IP_TTL: 2,
    IP_ADD_MEMBERSHIP: 3,
    IP_DROP_MEMBERSHIP: 4,
    IP_MULTICAST_TTL: 5,
    IP_MULTICAST_IF: 6,
    IP_MULTICAST_LOOP: 7,
    IPV6_V6ONLY: 27,
    SHUT_RD: 0,
    SHUT_WR: 1,
    SHUT_RDWR: 2,
    FD_SETSIZE: 64,
  },
  code: `typedef uint32_t socklen_t;
typedef uint8_t sa_family_t;
struct sockaddr { uint8_t sa_len; sa_family_t sa_family; char sa_data[14]; };
struct sockaddr_in { uint8_t sin_len; sa_family_t sin_family; in_port_t sin_port; struct in_addr sin_addr; char sin_zero[8]; };
struct sockaddr_in6 { uint8_t sin6_len; sa_family_t sin6_family; in_port_t sin6_port; uint32_t sin6_flowinfo; struct in6_addr sin6_addr; uint32_t sin6_scope_id; };
struct sockaddr_storage { uint8_t s2_len; sa_family_t ss_family; char s2_data1[2]; uint32_t s2_data2[3]; uint32_t s2_data3[3]; };
struct ip_mreq { struct in_addr imr_multiaddr; struct in_addr imr_interface; };
struct linger { int l_onoff; int l_linger; };
struct fd_set { uint32_t fds_bits[2]; };`,
  needs: ['lwip/inet.h', 'unistd.h', 'fcntl.h', 'time.h'],
};
const NONBLOCK = 0x4000;
/** FIONBIO and FIONREAD: _IOW('f', 126, unsigned long) and _IOR('f', 127, unsigned long). */
const [WAITS, HERE] = [-2147195266, 1074030207];

/** lwip/netdb.h */
export const NETDB: Library = {
  functions: {
    'int getaddrinfo(const char* host, const char* service, const addrinfo* hints, addrinfo** to)': lookAll,
    'void freeaddrinfo(addrinfo* list)': () => 0,
    'int __by_name(text name, uint32_t* to)': (m: Machine, name: string, to: Ref) => named(m, name, (ip) => (ip === undefined ? 0 : (put(to, Ip.of(ip).number), 1))),
  },
  constants: { AI_PASSIVE: 1, AI_CANONNAME: 2, AI_NUMERICHOST: 4, AI_NUMERICSERV: 8, EAI_NONAME: NO_NAME, EAI_SERVICE: NO_SERVICE, EAI_FAIL: FAILED, EAI_MEMORY: 203, EAI_FAMILY: 204, HOST_NOT_FOUND: 210, NO_DATA: 211, NO_RECOVERY: 212, TRY_AGAIN: 213 },
  code: `struct addrinfo { int ai_flags; int ai_family; int ai_socktype; int ai_protocol; socklen_t ai_addrlen; struct sockaddr *ai_addr; char *ai_canonname; struct addrinfo *ai_next; };
struct hostent { const char *h_name; char **h_aliases; int h_addrtype; int h_length; char **h_addr_list; };
uint32_t __name_address[1];
char *__name_list[2] = { NULL, NULL };
struct hostent __name_entry;
struct hostent *gethostbyname(const char *name) {
  if (!__by_name(name, __name_address)) return NULL;
  __name_list[0] = (char *)__name_address;
  __name_entry.h_name = name; __name_entry.h_aliases = NULL; __name_entry.h_addrtype = 2; __name_entry.h_length = 4; __name_entry.h_addr_list = __name_list;
  return &__name_entry;
}`,
  needs: ['lwip/sockets.h'],
};

/** lwip/err.h */
export const LWIP_ERR: Library = {
  constants: Object.fromEntries('OK MEM BUF TIMEOUT RTE INPROGRESS VAL WOULDBLOCK USE ALREADY ISCONN CONN IF ABRT RST CLSD ARG'.split(' ').map((name, i) => [`ERR_${name}`, -i || 0])),
  functions: { 'const char* lwip_strerr(int8_t e)': (_m: Machine, e: number) => chars(WORDS[-e] ?? '') },
  code: 'typedef int8_t err_t;',
};
const WORDS = ['Ok.', 'Out of memory error.', 'Buffer error.', 'Timeout.', 'Routing problem.', 'Operation in progress.', 'Illegal value.', 'Operation would block.', 'Address in use.', 'Already connecting.', 'Already connected.', 'Not connected.', 'Low-level netif error.', 'Connection aborted.', 'Connection reset.', 'Connection closed.', 'Illegal argument.'];

/** lwip/sys.h */
export const LWIP_SYS: Library = {
  functions: {
    'uint32_t sys_now()': (m: Machine) => Math.floor(m.time / 1000) >>> 0,
    'void sys_msleep(uint32_t ms)': (m: Machine, ms: number) => void (m.wait = { until: m.time + ms * 1000, silent: true }),
  },
  needs: ['lwip/err.h'],
};

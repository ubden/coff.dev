import type { Packet, Server, Socket as Line, Way } from '../../net-way.ts';
import { data, float, int, kind, register, room, text } from '../native.ts';
import { wait, type Steps } from '../later.ts';
import type { Runner } from '../runner.ts';
import { Bytes, Class, hinted, Instance, OS_ERROR, Tuple, TYPE_ERROR, VALUE_ERROR, type Value } from '../value.ts';
import { at, host, lookup, needsRadio, netOf, online, PATIENCE, toBytes, toChars, unreachable } from './air.ts';
import { fail, failed, familyOf } from './board.ts';

/** socket: connections to other boards and to the phone. */

const STREAM = 1;

export class Sock extends Instance {
  readonly type: number;
  /** Seconds that it waits. Undefined: for ever. 0: not at all. */
  timeout: number | undefined;
  line: Line | undefined;
  server: Server | undefined;
  /** For messages without a connection. */
  ear: Way<Packet> | undefined;
  port = 0;
  shut = false;
  /** The other side has asked for a web page. */
  private asked = false;
  private first: boolean | undefined;
  /** Bytes that came and wait for the program. */
  private readonly box: number[] = [];
  constructor(cls: Class, type: number, line?: Line) {
    super(cls);
    this.type = type;
    this.line = line;
  }

  /** What has come. What the program reads it takes out of the list. */
  inbox(m: Runner): number[] {
    const chars = this.line?.read(at(m)) ?? '';
    this.asked ||= /^(?:GET|POST) \S+ HTTP\//.test(chars);
    for (let i = 0; i < chars.length; i++) this.box.push(chars.charCodeAt(i));
    return this.box;
  }
  /** Nothing more will come. */
  over(m: Runner): boolean {
    return !this.line || this.line.over(at(m));
  }
  ready(m: Runner): { read: boolean; write: boolean } {
    const now = at(m);
    if (this.server) return { read: this.server.any(now), write: false };
    if (this.ear) return { read: this.ear.here(now).length > 0, write: true };
    return { read: this.inbox(m).length > 0 || this.over(m), write: (this.line?.open(now) ?? false) && this.line!.since <= now };
  }
  /** Both ends are there, otherwise the exception that says what is wrong. */
  connected(m: Runner): Line {
    if (this.shut) fail(m, 'EBADF');
    return this.line ?? failed(m, 'ENOTCONN', 'Bu soketin karşısında kimse yok. Sunucuda s.accept() ile gelen bağlantı kullanılır: conn, addr = s.accept(), sonra conn.recv(1024)', 'There is nobody at the other end of this socket. A server uses the connection that s.accept() gives: conn, addr = s.accept(), then conn.recv(1024)');
  }
  write(m: Runner, bytes: Uint8Array): number {
    const line = this.connected(m);
    if (!line.open(at(m))) fail(m, 'ECONNRESET');
    this.first ??= this.isPage(m, bytes);
    // A small board gets about a million bytes a second out.
    m.took(100 + bytes.length);
    line.write(at(m), toChars(bytes));
    return bytes.length;
  }
  /** Looks at the first bytes that a web server answers with. */
  private isPage(m: Runner, bytes: Uint8Array): boolean {
    const page = this.asked && !toChars(bytes.subarray(0, 5)).startsWith('HTTP/');
    if (page) m.world.note('http line', 'Cevap HTTP satırıyla başlamıyor, bu yüzden bazı tarayıcılar ve programlar sayfayı göstermez. Sayfadan önce şunu gönder: conn.send("HTTP/1.0 200 OK\\r\\nContent-type: text/html\\r\\n\\r\\n")', 'The answer does not begin with a line of HTTP, so some browsers and programs do not show the page. Send this before the page: conn.send("HTTP/1.0 200 OK\\r\\nContent-type: text/html\\r\\n\\r\\n")');
    return page;
  }
  close(m: Runner): void {
    if (this.shut) return;
    this.shut = true;
    m.took(200);
    this.line?.close(at(m));
    if (this.server) netOf(m).deaf(this.server, at(m));
    if (this.ear && host(m).ears.get(this.port) === this.ear) host(m).ears.delete(this.port);
  }
  /** Lets the time go on until `test` gives something. Undefined: the time that the program allows is over. */
  *until<T extends Value>(m: Runner, test: () => T | undefined): Steps<T> {
    const now = test();
    if (now !== undefined) return now;
    if (this.timeout === 0) return fail(m, 'EAGAIN');
    const end = this.timeout === undefined ? Infinity : m.time + this.timeout * 1e6;
    const got = yield* wait(end, test, 1000);
    return got === null ? failed(m, 'ETIMEDOUT', 'settimeout ile verilen sürede bir şey gelmedi. Hatayı try ... except OSError ile yakala ya da daha uzun bir süre yaz.', 'Nothing came within the time from settimeout. Catch the exception with try ... except OSError, or allow more time.') : (got as T);
  }
  /** Bytes until there are `most`, a line or nothing more. `some`: whatever is there is enough. */
  *take(m: Runner, most: number, how: 'some' | 'all' | 'line'): Steps<number[]> {
    this.connected(m);
    m.took(50);
    const count = (): number | undefined => {
      const box = this.inbox(m);
      if (how === 'line' && box.includes(10)) return Math.min(most, box.indexOf(10) + 1);
      if (box.length >= most || (how === 'some' && box.length)) return Math.min(most, box.length);
      return this.over(m) ? box.length : undefined;
    };
    const n = yield* this.until(m, count);
    m.took(n * 0.2);
    m.take(n);
    return this.box.splice(0, n);
  }
}

/** Address and port out of ("192.168.1.20", 80). */
function place(m: Runner, v: Value): [ip: string, port: number] {
  const list = m.items(v);
  if (typeof v === 'string' || list?.length !== 2) return hinted(TYPE_ERROR, 'Adres ve kapı bir demet içinde yazılır: ("192.168.1.20", 80). İki ayraç gerekir: s.bind(("", 80))', 'Address and port stand in a tuple: ("192.168.1.20", 80). That takes two pairs of brackets: s.bind(("", 80))', 'address must be a tuple');
  const [name, port] = [text(list[0]), int(list[1])];
  if (name === '') return ['0.0.0.0', port];
  if (/^\d+\.\d+\.\d+\.\d+$/.test(name)) return [name, port];
  if (familyOf(m) !== 'esp32') hinted(VALUE_ERROR, `Burada ad değil sayılı adres gerekir. Önce adresi sor: socket.getaddrinfo("${name}", ${port})[0][-1]`, `This needs an address with numbers, not a name. Ask for it first: socket.getaddrinfo("${name}", ${port})[0][-1]`, 'invalid arguments');
  return [lookup(m, name), port];
}

function* connect(m: Runner, s: Sock, to: Value): Steps {
  const [ip, port] = place(m, to);
  if (s.type !== STREAM) {
    s.port ||= 49152;
    m.keep('udp to', () => new Map<Sock, [string, number]>()).set(s, [ip, port]);
    return null;
  }
  if (!online(m)) fail(m, 'EHOSTUNREACH');
  const net = netOf(m);
  const line = net.connect(host(m), ip, port, at(m));
  const waits = s.timeout ?? Infinity;
  if (typeof line === 'string') {
    yield* wait(m.time + Math.min(waits, line === 'lost' ? PATIENCE : 0.006) * 1e6);
    unreachable(m, line, ip, port);
  }
  s.line = line as Line;
  if (waits === 0) return fail(m, 'EINPROGRESS');
  yield* wait(m.time + Math.max(0, s.line.since - at(m)) * 1e6);
  return null;
}

/** Opens the port at which others can call. */
export function listen(m: Runner, s: Sock, port: number): void {
  const mine = host(m);
  if (mine.servers.has(port)) failed(m, 'EADDRINUSE', `${port} numaralı kapıda zaten bir sunucu dinliyor. Aynı programda iki sunucuya iki ayrı kapı numarası ver.`, `A server listens at port ${port} already. Give two servers in one program two different ports.`);
  if (!mine.networks.length && !mine.wish) online(m);
  s.port = port;
  s.server = netOf(m).listen(mine, port);
}
const bytes = (list: readonly number[]): Bytes => new Bytes(Uint8Array.from(list));
const address = (ip: string, port: number): Tuple => new Tuple([ip, port]);
const seconds = (v: Value): number | undefined => (v === null ? undefined : Math.max(0, float(v)));

export const SOCKET: Class = kind(
  'socket(af=2, type=1, proto=0, /, *more)',
  (m: Runner, cls: Class, _af: Value, type: Value) => {
    m.take(64);
    return new Sock(cls, int(type));
  },
  {
    'bind(address, /, *more)': (m: Runner, s: Sock, where: Value, more: Value[]) => {
      if (more.length) hinted(TYPE_ERROR, 'Adres ve kapı tek bir demettir, bu yüzden iki ayraç gerekir: s.bind(("", 80))', 'Address and port are one tuple, so two pairs of brackets are needed: s.bind(("", 80))', `function takes 2 positional arguments but ${more.length + 2} were given`);
      s.port = place(m, where)[1];
      if (s.type === STREAM) return;
      const { ears } = host(m);
      if (ears.has(s.port)) fail(m, 'EADDRINUSE');
      ears.set(s.port, (s.ear = netOf(m).ear()));
    },
    'listen(backlog=2, /)': (m: Runner, s: Sock) => {
      if (!s.server) listen(m, s, s.port);
    },
    *'accept()'(m: Runner, s: Sock): Steps {
      if (!s.server) hinted(OS_ERROR, 'accept() satırından önce s.bind(("", 80)) ve s.listen(1) yazılır.', 'Write s.bind(("", 80)) and s.listen(1) before accept().', 22);
      const { server } = s;
      yield* s.until(m, () => (server!.any(at(m)) ? true : undefined));
      const line = server!.accept(at(m))!;
      m.take(64);
      return new Tuple([new Sock(s.cls, STREAM, line), address(line.other.ip, line.other.port)]);
    },
    'connect(address, /)': connect,
    'send(bytes, /)': (m: Runner, s: Sock, v: Value) => s.write(m, data(v)),
    'sendall(bytes, /)': (m: Runner, s: Sock, v: Value) => void s.write(m, data(v)),
    'write(buf, /)': (m: Runner, s: Sock, v: Value) => s.write(m, data(v)),
    *'recv(bufsize, /)'(m: Runner, s: Sock, n: Value): Steps {
      if (s.type !== STREAM) return (yield* packet(m, s))[0];
      return bytes(yield* s.take(m, int(n), 'some'));
    },
    *'read(size=-1, /)'(m: Runner, s: Sock, n: Value): Steps {
      const most = n === null || int(n) < 0 ? Infinity : int(n);
      return bytes(yield* s.take(m, most, 'all'));
    },
    *'readline(size=-1, /)'(m: Runner, s: Sock): Steps {
      return bytes(yield* s.take(m, Infinity, 'line'));
    },
    *'readinto(buf, nbytes=-1, /)'(m: Runner, s: Sock, buf: Value, n: Value): Steps {
      const to = room(buf);
      const got = yield* s.take(m, int(n) < 0 ? to.length : Math.min(to.length, int(n)), 'all');
      to.set(got);
      return got.length;
    },
    *'recvfrom(bufsize, /)'(m: Runner, s: Sock, n: Value): Steps {
      if (s.type === STREAM) return new Tuple([bytes(yield* s.take(m, int(n), 'some')), address(s.line!.other.ip, s.line!.other.port)]);
      const [what, from] = yield* packet(m, s);
      return new Tuple([what, from]);
    },
    'sendto(bytes, address, /)': (m: Runner, s: Sock, v: Value, to: Value) => {
      const [ip, port] = place(m, to);
      const chars = toChars(data(v));
      if (s.type === STREAM) return s.write(m, data(v));
      return message(m, s, ip, port, chars);
    },
    'settimeout(value, /)': (_: Runner, s: Sock, v: Value) => void (s.timeout = seconds(v)),
    'setblocking(flag, /)': (m: Runner, s: Sock, v: Value) => void (s.timeout = m.truth(v) ? undefined : 0),
    'setsockopt(level, optname, value, /)': (m: Runner, _: Sock, _level: Value, name: Value, v: Value) => {
      // Joins a group: the first four bytes are its address.
      if (int(name) === GROUP[familyOf(m)]) host(m).groups.add([...data(v).subarray(0, 4)].join('.'));
    },
    'makefile(mode=None, *more)': (_: Runner, s: Sock) => s,
    'fileno()': () => 3,
    'close()': (m: Runner, s: Sock) => s.close(m),
    '__del__()': (m: Runner, s: Sock) => s.close(m),
  },
);

function message(m: Runner, s: Sock, ip: string, port: number, chars: string): number {
  if (!online(m)) fail(m, 'EHOSTUNREACH');
  if (!s.ear) {
    // Answers come back to the port from which it was sent.
    let free = 49152;
    while (host(m).ears.has(free)) free++;
    s.port = free;
    host(m).ears.set(free, (s.ear = netOf(m).ear()));
  }
  m.took(100 + chars.length);
  netOf(m).send(host(m), s.port, ip, port, chars, at(m));
  return chars.length;
}
function* packet(m: Runner, s: Sock): Steps<[Bytes, Tuple]> {
  if (!s.ear) hinted(OS_ERROR, 'Mesaj beklemeden önce kapı seçilir: s.bind(("", 5005))', 'Choose a port before waiting for messages: s.bind(("", 5005))', 22);
  yield* s.until(m, () => (s.ear!.here(at(m)).length ? true : undefined));
  const p = s.ear!.take(at(m))!;
  m.took(50);
  return [new Bytes(toBytes(p.bytes)), address(p.ip, p.port)];
}
const GROUP = { rp2040: 0x400, esp32: 3, esp8266: 0x400 };

register(
  'socket usocket',
  (m) => {
    needsRadio(m, 'socket');
    const esp32 = m && familyOf(m) === 'esp32';
    return {
      socket: SOCKET,
      AF_INET: 2,
      AF_INET6: 10,
      SOCK_STREAM: 1,
      SOCK_DGRAM: 2,
      SOCK_RAW: 3,
      IPPROTO_IP: 0,
      IPPROTO_TCP: 6,
      ...(esp32 && { IPPROTO_UDP: 17 }),
      SOL_SOCKET: esp32 ? 0xfff : 1,
      SO_REUSEADDR: 4,
      SO_BROADCAST: 32,
      TCP_NODELAY: esp32 ? 1 : 64,
      IP_ADD_MEMBERSHIP: esp32 ? 3 : 0x400,
      'getaddrinfo(host, port, af=0, type=0, proto=0, flags=0, /)': (r: Runner, name: Value, port: Value, _af: Value, type: Value) => {
        r.took(300);
        return [new Tuple([2, int(type) || 1, 0, '', address(lookup(r, text(name)), typeof port === 'string' ? Number(port) : int(port))])];
      },
    };
  },
  ['rp2040', 'esp32', 'esp8266'],
);

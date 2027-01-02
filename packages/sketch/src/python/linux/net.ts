import type { Item } from '@coff/catalog';
import { lostOne, noInternet, orAtHome } from '../../libraries/net-base.ts';
import type { World } from '../../machine.ts';
import type { Trouble } from '../../net-ask.ts';
import { rangeOf, rangeOfHost } from '../../net-range.ts';
import { ONE_WAY, type Socket as Line } from '../../net-way.ts';
import { wait, type Steps } from '../later.ts';
import { at, host, netOf, toBytes, toChars } from '../modules/air.ts';
import { core } from '../modules/board.ts';
import { Sock } from '../modules/socket.ts';
import { computer, data, float, int, kind, text, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { bare, Bytes, Class, hinted, OS_ERROR, OVERFLOW_ERROR, raise, Tuple, TYPE_ERROR, typeOf, type Value } from '../value.ts';
import { system } from './buses.ts';
import { TIMEOUT_ERROR } from './errors.ts';

/**
 * The network as programs for Python 3 use it: socket, requests and urllib. A Raspberry Pi joins its network by itself while it
 * starts, over WiFi or a cable. The program does not have to do that.
 */

const [EBADF, EAGAIN, EACCES, EPIPE, EADDRINUSE, EADDRNOTAVAIL, ENETUNREACH, ENOTCONN, ECONNREFUSED, EHOSTUNREACH] = [9, 11, 13, 32, 98, 99, 101, 107, 111, 113];
/** Seconds until Linux gives up on an address in its own network that nobody has. */
const NOBODY = 3.1;
const [STREAM, DGRAM] = [1, 2];
/** Programs without administrator rights open ports from here on. */
const FREE = 1024;
export const NAME = 'raspberrypi';

const connects = (world: World): boolean => ((world as { item?: Item }).item?.features ?? [{ what: 'wifi' }]).some((f) => f.what === 'wifi' || f.what === 'ethernet');
/** Puts the Raspberry Pi into the network at home. False when it has neither WiFi nor a socket for a cable. */
export function joined(m: Runner): boolean {
  const net = netOf(m);
  if (!connects(m.world)) {
    m.world.note('no wifi', "Bu Raspberry Pi'de WiFi de ağ kablosu girişi de yok. Adında W olan Zero'yu ya da bir Raspberry Pi 3, 4 veya 5 seç.", 'This Raspberry Pi has neither WiFi nor a socket for a network cable. Choose the Zero with a W in its name, or a Raspberry Pi 3, 4 or 5.');
    return false;
  }
  // All of them are in the network before the first program begins, in the order in which they stand on the desk.
  const all = (m.world as { rig?: { controllers: World[] } }).rig?.controllers.filter((c) => c.chip.family === 'linux') ?? [m.world];
  const hosts = all.map((world) => net.host(world));
  const h = host(m);
  if (!h.wish && !h.networks.length) {
    for (const [i, one] of hosts.entries()) {
      if (one.wish || !connects(all[i]!)) continue;
      // A second one with the same name gets a number, as avahi does it.
      one.name = one.local = i ? `${NAME}-${i + 1}` : NAME;
      // Somebody has set it up for the network that is there.
      net.joins(one, net.usual.name, net.usual.password, at(m), 0);
    }
    net.tend(at(m));
  }
  return h.networks.length > 0;
}
const own = (m: Runner): string | undefined => {
  const h = host(m);
  return h.networks.map((n) => h.at(n)).find((ip) => ip !== undefined);
};
const offline = (about?: string): never => system(ENETUNREACH, "Bu Raspberry Pi bir ağda değil. WiFi'si ya da ağ kablosu girişi olan bir Raspberry Pi seç.", 'This Raspberry Pi is in no network. Choose one with WiFi or a socket for a cable.', about);

const GAI = new Class('gaierror', [OS_ERROR], new Map([['__module__', 'socket']]));
function lookup(m: Runner, name: string): string {
  if (name === '' || name === '0.0.0.0') return '0.0.0.0';
  if (/^\d+\.\d+\.\d+\.\d+$/.test(name)) return name;
  if (name === 'localhost') return '127.0.0.1';
  if (name === NAME) return '127.0.1.1';
  const ip = joined(m) ? netOf(m).resolve(host(m), name, at(m)) : undefined;
  if (ip !== undefined) return ip;
  if (!/\.local$/i.test(name) && joined(m)) noInternet(core(m), name);
  return hinted(GAI, `"${name}" için bir adres bulunamadı.`, `No address was found for "${name}".`, -2, 'Name or service not known');
}
function place(m: Runner, v: Value, fn: string): [ip: string, port: number] {
  const list = m.items(v) as Value[] | undefined;
  if (typeof v === 'string' || !(bare(v) instanceof Tuple) || list?.length !== 2) hinted(TYPE_ERROR, 'Adres ve kapı bir demet içinde yazılır: ("", 8000). İki ayraç gerekir: s.bind(("", 8000))', 'Address and port stand in a tuple: ("", 8000). That takes two pairs of brackets: s.bind(("", 8000))', `${fn}(): AF_INET address must be tuple, not ${typeOf(v).name}`);
  const port = int(list![1]!);
  if (port < 0 || port > 65535) raise(OVERFLOW_ERROR, `${fn}(): port must be 0-65535.`);
  return [lookup(m, text(list![0]!)), port];
}

/** Servers that only the Raspberry Pi itself can reach. */
const inside = (m: Runner): Map<number, NonNullable<Sock['server']>> => m.keep('localhost', () => new Map());

class PiSock extends Sock {
  bound: [string, number] = ['0.0.0.0', 0];
  to: [string, number] | undefined;
  override *until<T extends Value>(m: Runner, test: () => T | undefined): Steps<T> {
    const now = test();
    if (now !== undefined) return now;
    if (this.timeout === 0) return system(EAGAIN, 'Bu anda gelen bir şey yok. setblocking(False) yazınca program beklemez, bu hatayı yakalamak gerekir.', 'Nothing is there at this moment. With setblocking(False) the program does not wait, so it has to catch this exception.');
    const got = yield* wait(this.timeout === undefined ? Infinity : m.time + this.timeout * 1e6, test, 1000);
    return got === null ? hinted(TIMEOUT_ERROR, 'settimeout ile verilen sürede bir şey gelmedi. Hatayı try ... except TimeoutError ile yakala ya da daha uzun bir süre yaz.', 'Nothing came within the time from settimeout. Catch the exception with try ... except TimeoutError, or allow more time.', 'timed out') : (got as T);
  }
  override connected(_m: Runner): Line {
    if (this.shut) system(EBADF, 'Bu soket kapatıldı, artık kullanılamaz.', 'This socket was closed and cannot be used any more.');
    return this.line ?? system(ENOTCONN, 'Bu soketin karşısında kimse yok. Sunucuda s.accept() ile gelen bağlantı kullanılır: conn, addr = s.accept(), sonra conn.recv(1024)', 'There is nobody at the other end of this socket. A server uses the connection that s.accept() gives: conn, addr = s.accept(), then conn.recv(1024)');
  }
  override write(m: Runner, bytes: Uint8Array): number {
    if (!this.connected(m).open(at(m))) system(EPIPE, 'Karşı taraf bağlantıyı kapattı.', 'The other side has closed the connection.');
    return super.write(m, bytes);
  }
  override close(m: Runner): void {
    if (this.server && inside(m).get(this.port) === this.server) inside(m).delete(this.port);
    super.close(m);
  }
}
const bytes = (list: ArrayLike<number>): Bytes => new Bytes(Uint8Array.from(list));
const address = (ip: string, port: number): Tuple => new Tuple([ip, port]);
const sent = (v: Value): Uint8Array => (typeof bare(v) === 'string' ? hinted(TYPE_ERROR, 'Ağa metin değil bytes gönderilir: s.sendall("merhaba".encode())', 'The network carries bytes, not text: s.sendall("hello".encode())', "a bytes-like object is required, not 'str'") : data(v));

/** Calls somebody. Gives the connection, or says as Linux does why there is none. */
function* dial(m: Runner, s: PiSock, ip: string, port: number): Steps<Line> {
  const local = ip.startsWith('127.') || ip === '0.0.0.0';
  if (!joined(m) && !local) offline();
  const [net, me] = [netOf(m), host(m)];
  const mine = local ? inside(m).get(port) : undefined;
  if (mine) me.servers.set(port, mine);
  const line = net.connect(me, local ? '127.0.0.1' : ip, port, at(m));
  if (mine) me.servers.delete(port);
  if (typeof line === 'string') {
    if (net.outside(me, ip) && !local) {
      noInternet(core(m), ip);
      return system(ENETUNREACH, `${net.far?.nameOf(ip) ?? ip} internette, oraya gidilemedi. Nedeni mesajlarda yazıyor.`, `${net.far?.nameOf(ip) ?? ip} is on the internet and was not reached. The messages say why.`);
    }
    const limit = s.timeout ?? Infinity;
    yield* wait(m.time + Math.min(limit, line === 'lost' ? NOBODY : 2 * ONE_WAY) * 1e6);
    if (line === 'refused') return system(ECONNREFUSED, `${ip} adresinde biri var, ama ${port} numaralı kapıda dinlemiyor. Orada çalışan program bu kapıyı açıyor mu?`, `There is somebody at ${ip}, but nobody listens at port ${port}. Does the program there open this port?`);
    const [tr, en] = orAtHome(core(m).world, ip);
    if (limit < NOBODY) return hinted(TIMEOUT_ERROR, `Bu ağda ${ip} adresinde kimse yok.${tr}`, `Nobody in this network has the address ${ip}.${en}`, 'timed out');
    return system(EHOSTUNREACH, `Bu ağda ${ip} adresinde kimse yok. Öteki kartın adresini o kartın programı yazdırır.${tr}`, `Nobody in this network has the address ${ip}. The program of the other board can print its address.${en}`);
  }
  yield* wait(m.time + Math.max(0, line.since - at(m)) * 1e6);
  return line;
}
/** Waits for a message of UDP. */
function* packet(m: Runner, s: PiSock): Steps<[Bytes, Tuple]> {
  yield* s.until(m, () => (s.ear?.here(at(m)).length ? true : undefined));
  const p = s.ear!.take(at(m))!;
  m.took(50);
  return [new Bytes(toBytes(p.bytes)), address(p.ip, p.port)];
}
function hear(m: Runner, s: PiSock, port: number): void {
  const { ears } = host(m);
  s.port = port;
  if (!port) for (s.port = 49152; ears.has(s.port); s.port++);
  if (ears.has(s.port)) system(EADDRINUSE, `${port} numaralı kapıyı başka bir soket kullanıyor.`, `Another socket uses port ${port}.`);
  ears.set(s.port, (s.ear = netOf(m).ear()));
}
function message(m: Runner, s: PiSock, [ip, port]: [string, number], v: Value): number {
  if (!joined(m)) offline();
  if (!s.ear) hear(m, s, 0);
  const chars = toChars(sent(v));
  m.took(100 + chars.length);
  netOf(m).send(host(m), s.port, ip, port, chars, at(m));
  return chars.length;
}
const SOCKET: Class = kind('socket(family=2, type=1, proto=0, fileno=None)', (_: Runner, cls: Class, _family: Value, type: Value) => new PiSock(cls, int(type) & 0xf), {
  __module__: 'socket',
  'bind(address, /)': (m: Runner, s: PiSock, where: Value) => {
    const [ip, port] = place(m, where, 'bind');
    joined(m);
    if (ip !== '0.0.0.0' && !ip.startsWith('127.') && ip !== own(m)) system(EADDRNOTAVAIL, `${ip} bu Raspberry Pi'nin adresi değil. Her yerden gelen bağlantılar için adresi boş bırak: s.bind(("", ${port}))`, `${ip} is no address of this Raspberry Pi. Leave the address empty to take connections from everywhere: s.bind(("", ${port}))`);
    if (port && port < FREE) system(EACCES, `${port} numaralı kapıyı yalnız yönetici açabilir (sudo). 1024 ya da daha büyük bir numara seç, örneğin 8000.`, `Only the administrator (sudo) can open port ${port}. Choose a number from 1024 on, for example 8000.`);
    if (s.type === DGRAM) hear(m, s, port);
    else {
      s.port = port || 40000;
      if (host(m).servers.has(s.port) || inside(m).has(s.port)) system(EADDRINUSE, `${port} numaralı kapıda zaten bir sunucu dinliyor. Aynı programda iki sunucuya iki ayrı kapı numarası ver.`, `A server listens at port ${port} already. Give two servers in one program two different ports.`);
    }
    s.bound = [ip, s.port];
  },
  'listen(backlog=128, /)': (m: Runner, s: PiSock) => {
    if (s.server) return;
    const [net, me] = [netOf(m), host(m)];
    s.server = net.listen(me, s.port);
    if (!s.bound[0].startsWith('127.')) return;
    // Nobody from outside finds this one.
    me.servers.delete(s.port);
    inside(m).set(s.port, s.server);
    m.world.note('only inside', `Sunucu yalnız ${s.bound[0]} adresinde dinliyor, sayfayı telefon ya da başka bir bilgisayar açamaz. Adres olarak "0.0.0.0" yaz.`, `The server listens only at ${s.bound[0]}, so no phone and no other computer can open the page. Write "0.0.0.0" as the address.`);
  },
  '_adopt(other)': (_: Runner, s: PiSock, other: Value) => void (s.line = (bare(other) as PiSock).line),
  *'_accept()'(m: Runner, s: PiSock): Steps {
    const { server } = s;
    if (!server) return system(22, 'accept() satırından önce s.bind(("", 8000)) ve s.listen() yazılır.', 'Write s.bind(("", 8000)) and s.listen() before accept().');
    yield* s.until(m, () => (server.any(at(m)) ? true : undefined));
    const line = server.accept(at(m))!;
    return new Tuple([new PiSock(s.cls, STREAM, line), address(line.other.ip, line.other.port)]);
  },
  *'connect(address, /)'(m: Runner, s: PiSock, to: Value): Steps {
    const [ip, port] = place(m, to, 'connect');
    if (s.type === DGRAM) s.to = [ip, port];
    else s.line = yield* dial(m, s, ip, port);
    return null;
  },
  'send(data, flags=0, /)': (m: Runner, s: PiSock, v: Value) => (s.to ? message(m, s, s.to, v) : s.write(m, sent(v))),
  'sendall(data, flags=0, /)': (m: Runner, s: PiSock, v: Value) => void (s.to ? message(m, s, s.to, v) : s.write(m, sent(v))),
  'sendto(data, address, /)': (m: Runner, s: PiSock, v: Value, to: Value) => message(m, s, place(m, to, 'sendto'), v),
  *'recv(bufsize, flags=0, /)'(m: Runner, s: PiSock, n: Value): Steps {
    return s.type === DGRAM ? (yield* packet(m, s))[0] : bytes(yield* s.take(m, int(n), 'some'));
  },
  *'recvfrom(bufsize, flags=0, /)'(m: Runner, s: PiSock, n: Value): Steps {
    return s.type === DGRAM ? new Tuple(yield* packet(m, s)) : new Tuple([bytes(yield* s.take(m, int(n), 'some')), null]);
  },
  *'_read(n, line)'(m: Runner, s: PiSock, n: Value, line: Value): Steps {
    return bytes(yield* s.take(m, n === null || int(n) < 0 ? Infinity : int(n), m.truth(line) ? 'line' : 'all'));
  },
  'settimeout(value, /)': (_: Runner, s: PiSock, v: Value) => void (s.timeout = v === null ? undefined : Math.max(0, float(v))),
  'gettimeout()': (m: Runner, s: PiSock) => (s.timeout === undefined ? null : m.float(s.timeout)),
  'setblocking(flag, /)': (m: Runner, s: PiSock, v: Value) => void (s.timeout = m.truth(v) ? undefined : 0),
  'setsockopt(level, optname, value, optlen=None, /)': (m: Runner, _: PiSock, level: Value, name: Value, v: Value) => {
    // Joins a group: the first four bytes are its address.
    if (int(level) === 0 && int(name) === 35) host(m).groups.add([...data(v).subarray(0, 4)].join('.'));
  },
  'getsockname()': (m: Runner, s: PiSock) => (s.line ? address(s.line.ip, s.line.port) : s.to ? address(joined(m) ? own(m)! : '0.0.0.0', s.port || 49152) : address(...s.bound)),
  'getpeername()': (m: Runner, s: PiSock) => address(s.connected(m).other.ip, s.connected(m).other.port),
  'fileno()': (_: Runner, s: PiSock) => (s.shut ? -1 : 3),
  'shutdown(how, /)': () => null,
  'close()': (m: Runner, s: PiSock) => s.close(m),
  '_ready()': (m: Runner, s: PiSock) => s.ready(m).read,
  '__enter__()': (_: Runner, s: PiSock) => s,
  '__exit__(*args)': (m: Runner, s: PiSock) => s.close(m),
});
const NUMBERS = { AF_UNIX: 1, AF_INET: 2, AF_INET6: 10, SOCK_STREAM: STREAM, SOCK_DGRAM: DGRAM, SOL_SOCKET: 1, SO_REUSEADDR: 2, SO_BROADCAST: 6, SO_KEEPALIVE: 9, SO_REUSEPORT: 15, IPPROTO_IP: 0, IPPROTO_TCP: 6, IPPROTO_UDP: 17, TCP_NODELAY: 1, IP_ADD_MEMBERSHIP: 35, IP_MULTICAST_TTL: 33, INADDR_ANY: 0, SHUT_RD: 0, SHUT_WR: 1, SHUT_RDWR: 2 };
const four = (v: Value): string => (/^\d+\.\d+\.\d+\.\d+$/.test(text(v)) ? text(v) : raise(OS_ERROR, 'illegal IP address string passed to inet_aton'));
computer('socket', (m) => {
  if (m) joined(m);
  return {
    ...NUMBERS,
    _Socket: SOCKET,
    timeout: TIMEOUT_ERROR,
    error: OS_ERROR,
    gaierror: GAI,
    'gethostname()': () => NAME,
    'getfqdn(name=None)': () => NAME,
    'gethostbyname(hostname)': (r: Runner, name: Value) => lookup(r, text(name)),
    'getaddrinfo(host, port, family=0, type=0, proto=0, flags=0)': (r: Runner, name: Value, port: Value, _f: Value, type: Value) => [new Tuple([2, int(type) || STREAM, int(type) === DGRAM ? 17 : 6, '', address(lookup(r, name === null ? '127.0.0.1' : text(name)), int(port))])],
    'inet_aton(ip_string, /)': (_: Runner, v: Value) => bytes(four(v).split('.').map(Number)),
    'inet_ntoa(packed_ip, /)': (_: Runner, v: Value) => Array.from(data(v)).join('.'),
    'htons(x, /)': (_: Runner, v: Value) => ((int(v) & 255) << 8) | ((int(v) >> 8) & 255),
    'ntohs(x, /)': (_: Runner, v: Value) => ((int(v) & 255) << 8) | ((int(v) >> 8) & 255),
  };
}, `
class _File:
    def __init__(self, sock, mode):
        self._sock, self.mode, self.closed = sock, mode, False
    def _give(self, data):
        return data if 'b' in self.mode else data.decode()
    def read(self, size=-1):
        return self._give(self._sock._read(size, False))
    def readline(self, size=-1):
        return self._give(self._sock._read(size, True))
    def readlines(self):
        return list(self)
    def __iter__(self):
        return iter(self.readline, self._give(b''))
    def write(self, data):
        self._sock.sendall(data if 'b' in self.mode else data.encode())
        return len(data)
    def flush(self):
        pass
    def close(self):
        self.closed = True
    def __enter__(self):
        return self
    def __exit__(self, *args):
        self.close()
class socket(_Socket):
    def accept(self):
        there, address = self._accept()
        s = socket()
        s._adopt(there)
        return s, address
    def makefile(self, mode='r', buffering=None, *, encoding=None, errors=None, newline=None):
        return _File(self, mode)
    def connect_ex(self, address):
        try:
            self.connect(address)
        except OSError as e:
            return e.errno
        return 0
def create_connection(address, timeout=None, source_address=None):
    s = socket()
    s.settimeout(timeout)
    s.connect(address)
    return s
def create_server(address, *, family=2, backlog=None, reuse_port=False):
    s = socket()
    s.bind(address)
    s.listen()
    return s
`);

// ---- asking for pages

/** What an exchange that failed is in Linux: the number of the error and its words. */
const WHY: Partial<Record<Trouble, [n: number, words: string]>> = { refused: [ECONNREFUSED, 'Connection refused'], lost: [EHOSTUNREACH, 'No route to host'], offline: [ENETUNREACH, 'Network is unreachable'], internet: [-3, 'Temporary failure in name resolution'], name: [-2, 'Name or service not known'] };
/** One question to a web server: status, reason, headers and bytes, or the reason why there is no answer. */
const ask: Table = {
  *'_ask(method, url, headers, body, timeout, verify=True)'(m: Runner, method: Value, url: Value, headers: Value, body: Value, timeout: Value, verify: Value): Steps {
    const address = text(url);
    m.took(5000);
    joined(m);
    const [net, me] = [netOf(m), host(m)];
    const patience = timeout === null ? Infinity : float(timeout);
    const pairs = (m.items(headers) as Value[]).map((p) => (m.items(p) as Value[]).map((x) => text(x)) as [string, string]);
    const { hostname, port } = new URL(address);
    // A server that only this Raspberry Pi reaches.
    const mine = /^(127\.|localhost)/.test(hostname) ? inside(m).get(Number(port) || 80) : undefined;
    if (mine) me.servers.set(mine.port, mine);
    const x = net.ask(me, { address, method: text(method), headers: pairs, body: toChars(data(body)), patience: Math.min(patience, 1e9), lock: /^https:/i.test(address) ? { trust: m.truth(verify) ? 'system' : 'any' } : undefined }, at(m));
    if (mine) me.servers.delete(mine.port);
    const start = at(m);
    yield* wait(Infinity, () => (x.look(at(m)).done || (x.trouble === undefined && !x.reader.first && at(m) - start > NOBODY && net.route(me, hostname) === undefined && /^[\d.]+$/.test(hostname)) ? true : undefined), 1000);
    const trouble = x.trouble ?? (x.done ? undefined : 'lost');
    const far = net.open(me) && (rangeOfHost(hostname) === 'public' || (rangeOf(hostname) === 'local' && !net.near(me, hostname)));
    if (trouble === 'internet') noInternet(core(m), hostname);
    else if (far) void 0;
    else if (trouble === 'refused') m.world.note(`refused ${hostname} ${port}`, `${hostname} adresinde biri var, ama ${port || 80} numaralı kapıda dinlemiyor. Orada çalışan program bu kapıyı açıyor mu?`, `There is somebody at ${hostname}, but nobody listens at port ${port || 80}. Does the program there open this port?`);
    else if (trouble === 'lost' || trouble === 'name') lostOne(core(m).world, me, hostname, `Bu ağda ${hostname} adresinde kimse yok.`, `Nobody in this network has the address ${hostname}.`);
    if (trouble) return new Tuple([trouble, ...(WHY[trouble] ?? [0, ''])]);
    const { reader } = x;
    const reason = /^HTTP\/\S+\s+\d+\s*(.*)$/.exec(reader.first ?? '')?.[1] ?? '';
    m.took(reader.body.length);
    return new Tuple([reader.status, reason, reader.headers.map(([k, v]) => new Tuple([k, v])), new Bytes(toBytes(reader.body))]);
  },
};
computer('requests.exceptions', {}, `
class RequestException(IOError):
    def __init__(self, *args, request=None, response=None):
        self.response = response
        self.request = request
        super().__init__(*args)
class HTTPError(RequestException): pass
class ConnectionError(RequestException): pass
class Timeout(RequestException): pass
class ConnectTimeout(ConnectionError, Timeout): pass
class ReadTimeout(Timeout): pass
class MissingSchema(RequestException, ValueError): pass
class InvalidSchema(RequestException, ValueError): pass
class TooManyRedirects(RequestException): pass
class JSONDecodeError(RequestException, ValueError): pass
`);
computer('requests', ask, String.raw`
import json as _json
from requests.exceptions import *
from urllib.parse import urlencode, urlsplit, urljoin
class Headers(dict):
    def __getitem__(self, name):
        return dict.__getitem__(self, self._name(name))
    def _name(self, name):
        return next((k for k in self.keys() if k.lower() == name.lower()), name)
    def __contains__(self, name):
        return any(k.lower() == name.lower() for k in self.keys())
    def get(self, name, default=None):
        return self[name] if name in self else default
class Response:
    def __init__(self, status, reason, headers, content, url):
        self.status_code, self.reason, self.headers, self.content, self.url = status, reason, Headers(headers), content, url
        self.encoding = 'utf-8'
        self.history = []
    @property
    def ok(self):
        return self.status_code < 400
    @property
    def text(self):
        return self.content.decode(self.encoding, 'replace')
    def json(self, **kwargs):
        try:
            return _json.loads(self.text)
        except ValueError as e:
            raise JSONDecodeError(str(e)) from None
    def iter_lines(self):
        return iter(self.text.splitlines())
    def raise_for_status(self):
        if self.status_code >= 400:
            who = 'Client' if self.status_code < 500 else 'Server'
            raise HTTPError(f'{self.status_code} {who} Error: {self.reason} for url: {self.url}', response=self)
    def close(self):
        pass
    def __enter__(self):
        return self
    def __exit__(self, *args):
        pass
    def __bool__(self):
        return self.ok
    def __repr__(self):
        return f'<Response [{self.status_code}]>'
def request(method, url, params=None, data=None, headers=None, cookies=None, files=None, auth=None, timeout=None, allow_redirects=True, proxies=None, stream=False, verify=True, json=None):
    if '://' not in url:
        raise MissingSchema(f'Invalid URL {url!r}: No scheme supplied. Perhaps you meant https://{url}?')
    if not url.lower().startswith('http'):
        raise InvalidSchema(f'No connection adapters were found for {url!r}')
    if params:
        url += ('&' if '?' in url else '?') + (params if isinstance(params, str) else urlencode(params))
    all = {'User-Agent': 'python-requests/2.32.3', 'Accept-Encoding': 'identity', 'Accept': '*/*', 'Connection': 'close', **(headers or {})}
    body = b''
    if json is not None:
        body = _json.dumps(json).encode()
        all.setdefault('Content-Type', 'application/json')
    elif isinstance(data, (dict, list)):
        body = urlencode(data).encode()
        all.setdefault('Content-Type', 'application/x-www-form-urlencoded')
    elif data is not None:
        body = data.encode() if isinstance(data, str) else data
    if auth:
        import base64
        all['Authorization'] = 'Basic ' + base64.b64encode(':'.join(auth).encode()).decode()
    limit = timeout[1] if isinstance(timeout, tuple) else timeout
    past = []
    for turn in range(31):
        got = _ask(method.upper(), url, [(k, str(v)) for k, v in all.items()], body, limit, verify)
        if len(got) == 3:
            _fail(url, *got, limit)
        r = Response(*got, url)
        if not allow_redirects or r.status_code not in (301, 302, 303, 307, 308) or 'location' not in r.headers:
            r.history = past
            return r
        past.append(r)
        url = urljoin(url, r.headers['location'])
        if r.status_code < 307 and method.upper() != 'HEAD':
            method, body = 'GET', b''
    raise TooManyRedirects('Exceeded 30 redirects.')
def _fail(url, why, number, words, limit):
    at = urlsplit(url)
    secure = 'S' if at.scheme == 'https' else ''
    pool = f"HTTP{secure}ConnectionPool(host={at.hostname!r}, port={at.port or (443 if secure else 80)})"
    if why == 'late':
        raise ReadTimeout(f'{pool}: Read timed out. (read timeout={limit})')
    if why in ('empty', 'broken'):
        raise ConnectionError("('Connection aborted.', RemoteDisconnected('Remote end closed connection without response'))")
    what = f'Failed to resolve {at.hostname!r}' if number < 0 else 'Failed to establish a new connection'
    raise ConnectionError(f"{pool}: Max retries exceeded with url: {at.path or '/'} (Caused by {'NameResolutionError' if number < 0 else 'NewConnectionError'}(\"<HTTP{secure}Connection object at 0x7f8a2c10>: {what}: [Errno {number}] {words}\"))")
def get(url, params=None, **kwargs):
    return request('get', url, params=params, **kwargs)
def post(url, data=None, json=None, **kwargs):
    return request('post', url, data=data, json=json, **kwargs)
def put(url, data=None, **kwargs):
    return request('put', url, data=data, **kwargs)
def patch(url, data=None, **kwargs):
    return request('patch', url, data=data, **kwargs)
def delete(url, **kwargs):
    return request('delete', url, **kwargs)
def head(url, **kwargs):
    return request('head', url, **{'allow_redirects': False, **kwargs})
class Session:
    def __init__(self):
        self.headers = {}
        self.auth = None
    def request(self, method, url, headers=None, **kwargs):
        return request(method, url, headers={**self.headers, **(headers or {})}, **{'auth': self.auth, **kwargs})
    def get(self, url, **kwargs):
        return self.request('get', url, **kwargs)
    def post(self, url, data=None, json=None, **kwargs):
        return self.request('post', url, data=data, json=json, **kwargs)
    def put(self, url, data=None, **kwargs):
        return self.request('put', url, data=data, **kwargs)
    def delete(self, url, **kwargs):
        return self.request('delete', url, **kwargs)
    def close(self):
        pass
    def __enter__(self):
        return self
    def __exit__(self, *args):
        pass
`);

computer('urllib', {});
computer('urllib.error', {}, `
class URLError(OSError):
    def __init__(self, reason, filename=None):
        self.args = (reason,)
        self.reason = reason
    def __str__(self):
        return f'<urlopen error {self.reason}>'
class HTTPError(URLError):
    def __init__(self, url, code, msg, hdrs, fp):
        super().__init__(msg)
        self.url, self.code, self.msg, self.headers, self.fp = url, code, msg, hdrs, fp
    def read(self):
        return self.fp.read()
    def __str__(self):
        return f'HTTP Error {self.code}: {self.msg}'
`);
computer('urllib.request', {}, `
import io
import requests as _requests
from urllib.error import URLError, HTTPError
class Request:
    def __init__(self, url, data=None, headers={}, origin_req_host=None, unverifiable=False, method=None):
        self.full_url, self.data, self.headers, self.method = url, data, dict(headers), method
    def add_header(self, key, val):
        self.headers[key] = val
class _Answer(io.BytesIO):
    def __init__(self, r):
        super().__init__(r.content)
        self.status = self.code = r.status_code
        self.reason = self.msg = r.reason
        self.headers = r.headers
        self.url = r.url
    def getcode(self):
        return self.status
    def geturl(self):
        return self.url
    def info(self):
        return self.headers
def urlopen(url, data=None, timeout=None, *, context=None):
    r = url if isinstance(url, Request) else Request(url)
    body = data if data is not None else r.data
    if isinstance(body, str):
        raise TypeError('POST data should be bytes, an iterable of bytes, or a file object. It cannot be of type str.')
    if '://' not in r.full_url:
        raise ValueError(f'unknown url type: {r.full_url!r}')
    try:
        got = _requests.request(r.method or ('GET' if body is None else 'POST'), r.full_url, data=body, headers={'User-Agent': 'Python-urllib/3.13', **r.headers}, timeout=timeout)
    except _requests.ReadTimeout:
        raise TimeoutError('timed out') from None
    except _requests.ConnectionError as e:
        words = str(e)
        raise URLError(words[words.rfind('[Errno'):].rstrip('")') if '[Errno' in words else words) from None
    if got.status_code >= 400:
        raise HTTPError(r.full_url, got.status_code, got.reason, got.headers, io.BytesIO(got.content))
    return _Answer(got)
`);
/** The signs that stay as they are in an address (RFC 3986). */
const quoted = (v: Value, safe: string): string => Array.from(typeof bare(v) === 'string' ? new TextEncoder().encode(text(v)) : data(v), (b) => (/[\w.~-]/.test(String.fromCharCode(b)) || safe.includes(String.fromCharCode(b)) ? String.fromCharCode(b) : `%${b.toString(16).toUpperCase().padStart(2, '0')}`)).join('');
const unquoted = (words: string): string => new TextDecoder().decode(Uint8Array.from(Array.from(new TextEncoder().encode(words)).reduce<number[]>((out, b, i, all) => {
  const [p, q] = [out.at(-2), out.at(-1)];
  out.push(b);
  if (p === 37 && /^[0-9a-f]{2}$/i.test(String.fromCharCode(q!, b)) && i <= all.length) out.splice(-3, 3, parseInt(String.fromCharCode(q!, b), 16));
  return out;
}, [])));
computer('urllib.parse', {
  "quote(string, safe='/', encoding=None, errors=None)": (_: Runner, v: Value, safe: Value) => quoted(v, text(safe)),
  "quote_plus(string, safe='', encoding=None, errors=None)": (_: Runner, v: Value, safe: Value) => quoted(v, `${text(safe)} `).replaceAll(' ', '+'),
  "unquote(string, encoding='utf-8', errors='replace')": (_: Runner, v: Value) => unquoted(text(v)),
  "unquote_plus(string, encoding='utf-8', errors='replace')": (_: Runner, v: Value) => unquoted(text(v).replaceAll('+', ' ')),
}, `
from collections import namedtuple
def _where(self):
    at = self.netloc.rpartition('@')[2]
    name, colon, port = at.partition(':')
    return (name.lower() or None, int(port) if port else None)
class _More:
    @property
    def hostname(self):
        return _where(self)[0]
    @property
    def port(self):
        return _where(self)[1]
    def geturl(self):
        return urlunparse(self)
class ParseResult(namedtuple('ParseResult', 'scheme netloc path params query fragment'), _More): pass
class SplitResult(namedtuple('SplitResult', 'scheme netloc path query fragment'), _More): pass
def urlsplit(url, scheme='', allow_fragments=True):
    url, _, fragment = url.partition('#')
    url, _, query = url.partition('?')
    head, colon, rest = url.partition(':')
    if colon and head.isalpha():
        scheme, url = head.lower(), rest
    netloc = ''
    if url.startswith('//'):
        netloc, slash, path = url[2:].partition('/')
        url = slash + path
    return SplitResult(scheme, netloc, url, query, fragment)
def urlparse(url, scheme='', allow_fragments=True):
    s = urlsplit(url, scheme)
    return ParseResult(s.scheme, s.netloc, s.path, '', s.query, s.fragment)
def urlunparse(parts):
    p = tuple(parts)
    scheme, netloc, path, query, fragment = p[0], p[1], p[2], p[-2], p[-1]
    return (scheme + ':' if scheme else '') + ('//' + netloc if netloc else '') + path + ('?' + query if query else '') + ('#' + fragment if fragment else '')
urlunsplit = urlunparse
def urljoin(base, url, allow_fragments=True):
    if '://' in url or not url:
        return url or base
    b = urlsplit(base)
    if url.startswith('//'):
        return f'{b.scheme}:{url}'
    if url.startswith('?'):
        return urlunparse((b.scheme, b.netloc, b.path, url[1:], ''))
    path, _, query = url.partition('?')
    parts = path.split('/') if path.startswith('/') else b.path.split('/')[:-1] + path.split('/')
    out = []
    for p in parts:
        if p == '..':
            if len(out) > 1:
                out.pop()
        elif p != '.':
            out.append(p)
    return urlunparse((b.scheme, b.netloc, '/' + '/'.join(out).lstrip('/'), query, ''))
def urlencode(query, doseq=False, safe='', encoding=None, errors=None):
    pairs = query.items() if hasattr(query, 'items') else query
    return '&'.join(f'{quote_plus(str(k), safe)}={quote_plus(str(x), safe)}' for k, v in pairs for x in (v if doseq and isinstance(v, (list, tuple)) else [v]))
def parse_qsl(qs, keep_blank_values=False, strict_parsing=False):
    pairs = [p.partition('=') for p in qs.split('&') if p]
    return [(unquote_plus(k), unquote_plus(v)) for k, _, v in pairs if v or keep_blank_values]
def parse_qs(qs, keep_blank_values=False, strict_parsing=False):
    out = {}
    for k, v in parse_qsl(qs, keep_blank_values):
        out.setdefault(k, []).append(v)
    return out
`);

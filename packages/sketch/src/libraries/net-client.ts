import { charsText } from '../compile.ts';
import { listed, SERIAL_METHODS, takes } from '../core.ts';
import type { Functions, LibClass, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import type { Lock } from '../net.ts';
import { ONE_WAY, type Server, type Socket } from '../net-way.ts';
import { clock, explain, hostOf, inNetwork, Ip, noInternet, until } from './net-base.ts';

/** Seconds after which a board gives up when nobody has the address. */
const PATIENCE = { esp32: 3, esp8266: 5, avr: 10, rp2040: 5, linux: 10, microbit: 10, other: 10 };

/** One end of a connection, as programs hold it. Everything that reads a serial line reads this too. */
export class Client {
  socket: Socket | undefined;
  timeout = 1000;
  /** How it makes sure who the server is, when it talks behind a lock. */
  lock: Lock | undefined;
  /** Bytes that came and wait for the program. */
  readonly box: number[] = [];

  constructor(socket?: Socket) {
    this.socket = socket;
  }

  inbox(m: Machine): number[] {
    const bytes = this.socket?.read(clock(m)) ?? '';
    for (let i = 0; i < bytes.length; i++) this.box.push(bytes.charCodeAt(i));
    return this.box;
  }

  write(m: Machine, bytes: string): number {
    if (!this.socket) return 0;
    takes(m, 20 + bytes.length, 5 + bytes.length * 0.05);
    return this.socket.write(clock(m), bytes);
  }

  flush(): void {}

  /** It is open, or something is left to read. */
  alive(m: Machine): boolean {
    return this.inbox(m).length > 0 || (this.socket?.open(clock(m)) ?? false);
  }

  stop(m: Machine): void {
    this.socket?.close(clock(m));
    this.socket = undefined;
    this.box.length = 0;
  }

  /** The program goes on with 1 when somebody answered, otherwise with 0. */
  connect(m: Machine, name: string, port: number): number {
    this.stop(m);
    if (!inNetwork(m)) return 0;
    const { net } = m.world;
    const [host, now] = [hostOf(m), clock(m)];
    const ip = net.resolve(host, name, now);
    if (ip === undefined || net.beyond(host, ip)) {
      if (/\.local$/i.test(name)) m.world.note(`name ${name}`, `"${name}" adında bir kart bu ağda yok. O kartın programında MDNS.begin("${name.replace(/\.local$/i, '')}"); var mı?`, `No board in this network is called "${name}". Does its program have MDNS.begin("${name.replace(/\.local$/i, '')}");?`);
      else noInternet(m, name);
      return until(m, now + 2 * ONE_WAY);
    }
    const found = net.connect(host, ip, port, now, this.lock);
    if (typeof found === 'string') {
      explain(m, found, name, port);
      return until(m, now + (found === 'lost' ? PATIENCE[m.world.chip.family] : 2 * ONE_WAY));
    }
    this.socket = found;
    return until(m, found.since, () => 1);
  }
}

const METHODS: Functions = {
  ...SERIAL_METHODS,
  'bool truth()': (m: Machine, c: Client) => c.alive(m),
  'uint8_t connected()': (m: Machine, c: Client) => (takes(m, 10, 1), c.alive(m)),
  'int connect(text host, uint16_t port)': (m: Machine, c: Client, host: string, port: number) => c.connect(m, host, port),
  'int connect(IPAddress ip, uint16_t port)': (m: Machine, c: Client, ip: Ip, port: number) => c.connect(m, ip.toText(), port),
  'int connect(text host, uint16_t port, int timeout)': (m: Machine, c: Client, host: string, port: number) => c.connect(m, host, port),
  'int connect(IPAddress ip, uint16_t port, int timeout)': (m: Machine, c: Client, ip: Ip, port: number) => c.connect(m, ip.toText(), port),
  'void stop()': (m: Machine, c: Client) => c.stop(m),
  'int read(uint8_t* to, size_t count)': (m: Machine, c: Client, to: Ref, n: number) => {
    const bytes = c.inbox(m).splice(0, n);
    bytes.forEach((b, i) => (to.at[to.i + i] = b));
    return bytes.length || -1;
  },
  'IPAddress remoteIP()': (_m: Machine, c: Client) => (c.socket ? Ip.of(c.socket.other.ip) : new Ip()),
  'uint16_t remotePort()': (_m: Machine, c: Client) => c.socket?.other.port ?? 0,
  'IPAddress localIP()': (_m: Machine, c: Client) => (c.socket ? Ip.of(c.socket.ip) : new Ip()),
  'uint16_t localPort()': (_m: Machine, c: Client) => c.socket?.port ?? 0,
  'void setNoDelay(bool on)': () => 0,
};

const CLIENT: LibClass = { make: { '()': () => new Client() }, methods: METHODS };
/** With a lock on the line. Only servers on the internet ask for that. */
const locked = (trust: Lock['trust']) => (): Client => {
  const c = new Client();
  c.lock = { trust };
  return c;
};
const given = (m: Machine, c: Client, text: unknown): number => {
  c.lock = text instanceof Ref ? { trust: 'given', text: charsText(m, text) } : { trust: 'none' };
  return 0;
};
const SECURE: LibClass = {
  make: { '()': locked('none') },
  methods: {
    ...METHODS,
    'WiFiClient as_WiFiClient()': (_m: Machine, c: Client) => c,
    'void setInsecure()': (_m: Machine, c: Client) => void (c.lock = { trust: 'any' }),
    'void setCACert(const char* text)': given,
    // A list of the roots that browsers know comes with the core.
    'void setCACertBundle(const uint8_t* bundle)': (_m: Machine, c: Client) => void (c.lock = { trust: 'system' }),
    'void setCACertBundle(const uint8_t* bundle, size_t size)': (_m: Machine, c: Client) => void (c.lock = { trust: 'system' }),
    'void setTrustAnchors(const X509List* list)': (m: Machine, c: Client, list: Ref) => void (c.lock = { trust: 'given', text: (list.at[list.i] as Roots).text || m.stop('Sertifika listesi boş.', 'The list of certificates is empty.') }),
    'bool setFingerprint(const char* text)': (_m: Machine, c: Client) => ((c.lock = { trust: 'any' }), 1),
    'bool setFingerprint(const uint8_t* bytes)': (_m: Machine, c: Client) => ((c.lock = { trust: 'any' }), 1),
    'void setX509Time(time_t now)': () => 0,
    'void setCertificate(const char* text)': () => 0,
    'void setPrivateKey(const char* text)': () => 0,
    'void setHandshakeTimeout(unsigned long seconds)': () => 0,
    'void setBufferSizes(int in, int out)': () => 0,
  },
};

/** The one of the boards of Arduino: the radio brings the roots that browsers know. */
const SSL: LibClass = { make: { '()': locked('system') }, methods: { ...METHODS, 'WiFiClient as_WiFiClient()': (_m: Machine, c: Client) => c, 'void setCACert()': (_m: Machine, c: Client) => void (c.lock = { trust: 'system' }), 'void setCACert(const char* text)': given } };
/** Certificates as the ESP8266 and the Pico keep them. */
class Roots {
  text = '';
}
const roots = (m: Machine, text: unknown): Roots => Object.assign(new Roots(), { text: text instanceof Ref ? charsText(m, text) : '' });
const ROOTS: LibClass = { make: { '()': () => new Roots(), '(const char* text)': roots }, methods: { 'bool append(const char* text)': (m: Machine, r: Roots, text: unknown) => ((r.text += charsText(m, text)), 1), 'size_t getCount()': (_m: Machine, r: Roots) => r.text.split('-----BEGIN CERTIFICATE-----').length - 1 } };

/** What a program that waits for others holds. */
class Listener {
  port: number;
  server: Server | undefined;
  constructor(port: number) {
    this.port = port;
  }
  begin(m: Machine, port = this.port): void {
    this.port = port;
    this.stop(m);
    this.server = m.world.net.listen(hostOf(m), port);
  }
  stop(m: Machine): void {
    if (this.server) m.world.net.deaf(this.server, clock(m));
    this.server = undefined;
  }
  next(m: Machine): Client {
    takes(m, 20, 3);
    if (!this.server) m.world.note(`server ${this.port}`, 'server.begin(); yazılmadığı için sunucu kimseyi duymuyor.', 'The server hears nobody because server.begin(); is missing.');
    return new Client(this.server?.accept(clock(m)));
  }
}
const SERVER: LibClass = {
  make: { '()': () => new Listener(80), '(uint16_t port)': (_m: Machine, port: number) => new Listener(port), '(uint16_t port, uint8_t most)': (_m: Machine, port: number) => new Listener(port), '(IPAddress ip, uint16_t port)': (_m: Machine, _ip: Ip, port: number) => new Listener(port) },
  methods: {
    'bool truth()': (_m: Machine, s: Listener) => s.server !== undefined,
    'void begin()': (m: Machine, s: Listener) => s.begin(m),
    'void begin(uint16_t port)': (m: Machine, s: Listener, port: number) => s.begin(m, port),
    'WiFiClient available()': (m: Machine, s: Listener) => s.next(m),
    'WiFiClient accept()': (m: Machine, s: Listener) => s.next(m),
    'bool hasClient()': (m: Machine, s: Listener) => (takes(m, 10, 1), s.server?.any(clock(m)) ?? false),
    'void setNoDelay(bool on)': () => 0,
    'void stop()': (m: Machine, s: Listener) => s.stop(m),
    'void end()': (m: Machine, s: Listener) => s.stop(m),
    'void close()': (m: Machine, s: Listener) => s.stop(m),
  },
};

/** Messages without a connection: each one goes out alone, and nobody says whether it arrived. */
class Udp {
  port = 0;
  timeout = 1000;
  /** What is left of the message that is being read. */
  private box: number[] = [];
  from = { ip: '', port: 0 };
  private out: { ip: string; port: number; bytes: string } | undefined;
  group: string | undefined;

  begin(m: Machine, port: number, group?: string): number {
    const host = hostOf(m);
    this.stop(m);
    this.port = port;
    host.ears.set(port, m.world.net.ear());
    if (group) host.groups.add((this.group = group));
    return 1;
  }
  stop(m: Machine): void {
    const host = hostOf(m);
    if (this.port) host.ears.delete(this.port);
    if (this.group) host.groups.delete(this.group);
    this.port = 0;
    this.box = [];
  }
  /** Takes the next message. What was left of the last one is gone. */
  next(m: Machine): number {
    takes(m, 30, 5);
    const p = hostOf(m).ears.get(this.port)?.take(clock(m));
    this.box = p ? Array.from(p.bytes, (c) => c.charCodeAt(0)) : [];
    if (p) this.from = { ip: p.ip, port: p.port };
    return this.box.length;
  }
  inbox(): number[] {
    return this.box;
  }
  start(m: Machine, name: string, port: number): number {
    const ip = m.world.net.resolve(hostOf(m), name, clock(m));
    if (ip === undefined) noInternet(m, name);
    this.out = { ip: ip ?? '', port, bytes: '' };
    return Number(ip !== undefined);
  }
  write(m: Machine, bytes: string): number {
    if (!this.out) m.world.note('udp begin', 'udp.beginPacket(adres, kapı); yazılmadan gönderilecek bir şey yazıldı.', 'Something was written before udp.beginPacket(address, port);');
    else this.out.bytes += bytes;
    return bytes.length;
  }
  end(m: Machine): number {
    const { out } = this;
    this.out = undefined;
    takes(m, 200, 40);
    if (!out?.ip || !inNetwork(m)) return 0;
    if (out.bytes.length > 1460) {
      m.world.note('udp long', 'Bir UDP mesajına en çok 1460 bayt sığar.', 'A message of UDP holds 1460 bytes at most.');
      return 0;
    }
    const { net } = m.world;
    if (net.outside(hostOf(m), out.ip) && !/^2(2[4-9]|3\d|55)\./.test(out.ip)) noInternet(m, out.ip);
    return Number(net.send(hostOf(m), this.port || 49152, out.ip, out.port, out.bytes, clock(m)));
  }
  flush(): void {}
}
const UDP: LibClass = {
  make: { '()': () => new Udp() },
  methods: {
    ...SERIAL_METHODS,
    'uint8_t begin(uint16_t port)': (m: Machine, u: Udp, port: number) => u.begin(m, port),
    'uint8_t beginMulticast(IPAddress group, uint16_t port)': (m: Machine, u: Udp, group: Ip, port: number) => u.begin(m, port, group.toText()),
    'uint8_t beginMulticast(IPAddress mine, IPAddress group, uint16_t port)': (m: Machine, u: Udp, _mine: Ip, group: Ip, port: number) => u.begin(m, port, group.toText()),
    'void stop()': (m: Machine, u: Udp) => u.stop(m),
    'int beginPacket(text host, uint16_t port)': (m: Machine, u: Udp, host: string, port: number) => u.start(m, host, port),
    'int beginPacket(IPAddress ip, uint16_t port)': (m: Machine, u: Udp, ip: Ip, port: number) => u.start(m, ip.toText(), port),
    'int endPacket()': (m: Machine, u: Udp) => u.end(m),
    'int parsePacket()': (m: Machine, u: Udp) => u.next(m),
    'int read(uint8_t* to, size_t count)': (_m: Machine, u: Udp, to: Ref, n: number) => {
      const bytes = u.inbox().splice(0, n);
      bytes.forEach((b, i) => (to.at[to.i + i] = b));
      return bytes.length || -1;
    },
    'int read(char* to, size_t count)': (_m: Machine, u: Udp, to: Ref, n: number) => {
      const bytes = u.inbox().splice(0, n);
      bytes.forEach((b, i) => (to.at[to.i + i] = b));
      return bytes.length || -1;
    },
    'IPAddress remoteIP()': (_m: Machine, u: Udp) => Ip.of(u.from.ip),
    'uint16_t remotePort()': (_m: Machine, u: Udp) => u.from.port,
  },
};

/** The bytes of a list as a text. */
export const bytesOf = (r: unknown, n: number): string => (r instanceof Ref ? listed(r, n).map((c) => String.fromCharCode(c)).join('') : '');

export const WIFI_CLIENT: Library = { needs: ['IPAddress.h'], classes: { WiFiClient: CLIENT, WiFiServer: SERVER, WiFiSSLClient: SSL } };
export const WIFI_SECURE: Library = { needs: ['WiFiClient.h'], classes: { X509List: ROOTS, WiFiClientSecure: SECURE }, code: 'typedef WiFiClientSecure NetworkClientSecure;' };
/** Comes along with WiFiS3.h and WiFiNINA.h as well. */
export const WIFI_SSL: Library = { needs: ['WiFiClient.h'], instead: { avr: '', esp32: 'WiFiClientSecure.h', esp8266: 'WiFiClientSecure.h', rp2040: 'WiFiClientSecure.h' } };
export const WIFI_UDP: Library = { needs: ['IPAddress.h'], classes: { WiFiUDP: UDP } };

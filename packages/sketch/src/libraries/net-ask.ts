import { charsText } from '../compile.ts';
import type { LibClass, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import type { Exchange, Lock, Trouble } from '../net.ts';
import { clock, explain, hostOf, inNetwork, noInternet, poll } from './net-base.ts';
import { bytesOf, Client } from './net-client.ts';
import { basic } from './net-web.ts';

/** The numbers and words of the library for everything that can go wrong. */
const ERRORS: Record<number, string> = { [-1]: 'connection refused', [-2]: 'send header failed', [-3]: 'send payload failed', [-4]: 'not connected', [-5]: 'connection lost', [-6]: 'no stream', [-7]: 'no HTTP server', [-8]: 'too less ram', [-9]: 'Transfer-Encoding not supported', [-10]: 'Stream write error', [-11]: 'read Timeout' };
const NAMES = ['CONNECTION_REFUSED', 'SEND_HEADER_FAILED', 'SEND_PAYLOAD_FAILED', 'NOT_CONNECTED', 'CONNECTION_LOST', 'NO_STREAM', 'NO_HTTP_SERVER', 'TOO_LESS_RAM', 'ENCODING', 'STREAM_WRITE', 'READ_TIMEOUT'];
const NUMBER: Record<Trouble, number> = { address: -1, offline: -1, internet: -1, name: -1, lost: -1, refused: -1, empty: -5, broken: -7, late: -11 };

const isOld = (m: Machine): boolean => m.world.chip.family === 'esp8266';

/** Asks web servers, one question at a time. */
class Asker {
  private address = '';
  private headers: [string, string][] = [];
  private patience = 5;
  /** HTTPC_DISABLE, STRICT or FORCE. */
  private follow = 0;
  /** What it calls itself to the server, instead of the name of the library. */
  agent: string | undefined;
  most = 10;
  /** Whether the line may stay open for the next question, and whether it talks HTTP 1.0. */
  reuse = true;
  old = false;
  /** The lines of the answer that the library keeps. All others it throws away, as the real one does. */
  kept: string[] | 'all' = [];
  private got: Exchange | undefined;
  /** The answer as something to read from. */
  private readonly stream = new Client();
  /** The one that the program brought along. */
  private client: Client | undefined;
  private lock: Lock | undefined;
  private taken = false;

  begin(m: Machine, address: string, client?: unknown, lock?: Lock): number {
    this.address = address;
    this.client = client instanceof Client ? client : undefined;
    this.lock = lock ?? this.always;
    this.headers = [];
    this.got = undefined;
    if (/^https?:\/\//i.test(address)) return 1;
    m.world.note(`scheme ${address}`, `Adres http:// ile başlamalı: "http://${address}"`, `The address has to start with http://: "http://${address}"`);
    this.address = '';
    return 0;
  }
  /** Set once for all questions. */
  always: Lock | undefined;
  wait(ms: number): void {
    this.patience = ms / 1000;
  }
  header(name: string, value: string, first = false, replace = true): void {
    if (replace) this.headers = this.headers.filter(([n]) => n.toLowerCase() !== name.toLowerCase());
    this.headers[first ? 'unshift' : 'push']([name, value]);
  }
  setFollow(how: number): void {
    this.follow = how;
  }
  /** Whether it goes on to the other address by itself, and how it asks there. */
  private next(m: Machine, status: number, method: string): string | undefined {
    if (!this.follow) return undefined;
    if (status === 302 || status === 303) return method === 'HEAD' ? method : 'GET';
    // The same question again, so only one that changes nothing is repeated without HTTPC_FORCE_FOLLOW_REDIRECTS.
    return (status === 301 || status === 307 || (status === 308 && !isOld(m))) && (this.follow === 2 || /^(GET|HEAD)$/.test(method)) ? method : undefined;
  }

  /** How this question makes sure who the server is. */
  private lockFor(m: Machine, address: string): Lock | undefined {
    if (this.client && address === this.address) return this.client.lock;
    if (!/^https:/i.test(address)) return undefined;
    if (this.client?.lock) return this.client.lock;
    if (this.lock) return this.lock;
    // Without a word about certificates the ESP32 looks at none. The Pico does not connect then.
    return { trust: m.world.chip.family === 'rp2040' ? 'none' : 'any' };
  }

  /** The program goes on with the number of the answer, or with one below zero. */
  ask(m: Machine, method: string, body = ''): number {
    if (!this.address) {
      m.world.note('http begin', 'İstekten önce http.begin("http://..."); yaz.', 'Write http.begin("http://..."); before the request.');
      return -1;
    }
    if (!inNetwork(m)) return -1;
    const { net } = m.world;
    const agent = this.agent ?? (isOld(m) ? 'ESP8266HTTPClient' : 'ESP32HTTPClient');
    // These lines the library writes itself. addHeader cannot change them.
    const [stays, packs] = [['Connection', this.reuse ? 'keep-alive' : 'close'], ['Accept-Encoding', 'identity;q=1,chunked;q=0.1,*;q=0']] as const;
    const first = this.old ? [stays] : isOld(m) ? [packs, stays] : [stays, packs];
    const own = this.headers.filter(([name]) => !/^(user-agent|host|connection|accept-encoding)$/i.test(name));
    const start = (address: string, how: string, text: string) => net.ask(hostOf(m), { address, method: how, body: text, patience: this.patience, lock: this.lockFor(m, address), headers: [['User-Agent', agent], ...first, ...own] }, clock(m));
    let x = start(this.address, method, body);
    let turns = 0;
    this.taken = false;
    return poll(m, () => {
      x.look(clock(m));
      if (!x.done) return undefined;
      const to = x.reader.header('Location');
      const how = !x.trouble && to && turns < this.most ? this.next(m, x.reader.status, method) : undefined;
      if (how) {
        turns++;
        if (how !== method) [method, body] = [how, ''];
        x = start(/^https?:/i.test(to!) ? to! : `${x.to!.scheme}://${x.to!.host}:${x.to!.port}${to!.startsWith('/') ? '' : '/'}${to!}`, method, body);
        return undefined;
      }
      this.got = x;
      this.stream.box.splice(0, Infinity, ...Array.from(x.reader.body, (c) => c.charCodeAt(0)));
      if (!x.trouble) return x.reader.status || -7;
      this.explain(m, x);
      return NUMBER[x.trouble];
    });
  }
  private explain(m: Machine, x: Exchange): void {
    const { host, port } = x.to ?? { host: this.address, port: 80 };
    const near = m.world.net.resolve(hostOf(m), host, clock(m));
    if (x.trouble === 'internet') noInternet(m, host);
    // A board that is still looking for the network may be the one with this name.
    else if (x.trouble === 'name' && m.world.net.boards.some((h) => h !== hostOf(m) && !h.link && !h.local)) return;
    else if (x.trouble === 'name') m.world.note(`name ${host}`, `"${host}" adında bir kart bu ağda yok. O kartın programında MDNS.begin var mı?`, `No board in this network is called "${host}". Does its program have MDNS.begin?`);
    else if (x.trouble === 'lost' || x.trouble === 'refused') explain(m, x.trouble, host, port);
    else if (near && hostOf(m).networks.some((n) => hostOf(m).at(n) === near)) m.world.note('self', 'Kart kendi kendine soru sordu. Soruyu sorarken cevap veremez, bu yüzden cevap hiç gelmedi.', 'The board asked itself. It cannot answer while it asks, so no answer came.');
    else if (x.trouble === 'late') m.world.note(`late ${host}`, `${host} bağlantıyı kabul etti ama cevap vermedi. O kartın loop() içinde server.handleClient(); var mı, uzun delay mi bekliyor?`, `${host} took the connection but gave no answer. Does its loop() have server.handleClient();, or does it wait in a long delay?`);
  }

  text(m: Machine): string {
    if (!this.got) return '';
    if (this.taken && !isOld(m)) {
      m.world.note('getString twice', 'http.getString() cevabı bir kez verir, ikinci kez boş gelir. İlkinde bir değişkene koy: String cevap = http.getString();', 'http.getString() gives the answer once and nothing the second time. Keep it in a variable: String answer = http.getString();');
      return '';
    }
    this.taken = true;
    this.stream.box.length = 0;
    return this.got.reader.body;
  }
  reader(): Client {
    return this.stream;
  }
  size(): number {
    const { got } = this;
    return got && !got.trouble ? Number(got.reader.header('Content-Length') ?? -1) : -1;
  }
  value(name: string): string {
    return this.got?.reader.header(name) ?? '';
  }
  /** One line of the answer. Only those are there that the program wanted before it asked. */
  line(m: Machine, name: string): string {
    const text = this.value(name);
    if (this.kept === 'all' || this.kept.some((k) => k.toLowerCase() === name.toLowerCase())) return text;
    if (text) m.world.note(`collect ${name}`, `Cevapta "${name}" satırı var ama HTTPClient onu saklamadı. İstekten önce şunu yaz: const char* satirlar[] = {"${name}"}; http.collectHeaders(satirlar, 1);`, `The answer has a line "${name}", but HTTPClient did not keep it. Write this before the request: const char* lines[] = {"${name}"}; http.collectHeaders(lines, 1);`);
    return '';
  }
  /** The names and values that it kept, in their order. */
  lines(): (readonly [string, string])[] {
    return this.kept === 'all' ? (this.got?.reader.headers ?? []) : this.kept.map((name) => [name, this.value(name)] as const);
  }
  has(): boolean {
    return this.got !== undefined && !this.got.trouble;
  }
  end(): void {
    this.headers = [];
    this.got = undefined;
  }
}

const old = (m: Machine): void => {
  if (isOld(m)) m.stop('ESP8266 kartında http.begin önce bir WiFiClient ister: WiFiClient client; sonra http.begin(client, adres);', 'On the ESP8266 http.begin needs a WiFiClient first: WiFiClient client; and then http.begin(client, address);');
};
const words = (_m: Machine, _a: unknown, n: number): string => ERRORS[n] ?? '';
const CLASS: LibClass = {
  make: { '()': () => new Asker() },
  methods: {
    'bool begin(text address)': (m: Machine, a: Asker, address: string) => (old(m), a.begin(m, address)),
    'bool begin(text address, const char* certificate)': (m: Machine, a: Asker, address: string, text: unknown) => (old(m), a.begin(m, address, undefined, text instanceof Ref ? { trust: 'given', text: charsText(m, text) } : undefined)),
    'bool begin(text host, uint16_t port, text path = "/")': (m: Machine, a: Asker, host: string, port: number, path: string) => (old(m), a.begin(m, `http://${host}:${port}${path}`)),
    'bool begin(WiFiClient client, text address)': (m: Machine, a: Asker, c: unknown, address: string) => a.begin(m, address, c),
    'bool begin(WiFiClient client, text host, uint16_t port, text path = "/")': (m: Machine, a: Asker, c: unknown, host: string, port: number, path: string) => a.begin(m, `http${c instanceof Client && c.lock ? 's' : ''}://${host}:${port}${path}`, c),
    'void setInsecure()': (m: Machine, a: Asker) => {
      if (m.world.chip.family !== 'rp2040') m.stop('HTTPClient içinde setInsecure yalnız Pico kartlarında var. WiFiClientSecure client; client.setInsecure(); yaz, sonra http.begin(client, adres);', 'Only on the Pico boards HTTPClient has setInsecure. Write WiFiClientSecure client; client.setInsecure(); and then http.begin(client, address);');
      a.always = { trust: 'any' };
    },
    'void end()': (_m: Machine, a: Asker) => a.end(),
    // This lab closes the line after every answer, so it is open as long as something is left to read.
    'bool connected()': (_m: Machine, a: Asker) => a.reader().box.length > 0,
    'void addHeader(text name, text value, bool first = false, bool replace = true)': (_m: Machine, a: Asker, name: string, value: string, first: number, replace: number) => a.header(name, value, first > 0, replace > 0),
    'void setAuthorization(text user, text password)': (_m: Machine, a: Asker, user: string, password: string) => a.header('Authorization', basic(user, password)),
    'void setTimeout(uint16_t ms)': (_m: Machine, a: Asker, ms: number) => a.wait(ms),
    // A server here answers at once or not at all, and every question gets a line of its own.
    'void setConnectTimeout(int ms)': () => 0,
    'void setReuse(bool on)': (_m: Machine, a: Asker, on: number) => void (a.reuse = on > 0),
    'void setUserAgent(text name)': (_m: Machine, a: Asker, name: string) => void (a.agent = name),
    'void useHTTP10(bool on = true)': (_m: Machine, a: Asker, on: number) => void ((a.old = on > 0), (a.reuse = !a.old)),
    'void setFollowRedirects(int how)': (_m: Machine, a: Asker, how: number) => a.setFollow(how),
    'void setRedirectLimit(uint16_t most)': (_m: Machine, a: Asker, most: number) => void (a.most = most),
    'void collectHeaders(const char** names, size_t count)': (m: Machine, a: Asker, names: Ref, n: number) => void (a.kept = Array.from({ length: Math.min(n, 100) }, (_, i) => charsText(m, names.at[names.i + i]))),
    'void collectAllHeaders(bool all = true)': (_m: Machine, a: Asker, all: number) => void (a.kept = all ? 'all' : []),
    'int headers()': (_m: Machine, a: Asker) => a.lines().length,
    'String headerName(size_t i)': (_m: Machine, a: Asker, i: number) => a.lines()[i]?.[0] ?? '',
    'int GET()': (m: Machine, a: Asker) => a.ask(m, 'GET'),
    'int DELETE()': (m: Machine, a: Asker) => a.ask(m, 'DELETE'),
    'int POST(text body)': (m: Machine, a: Asker, body: string) => a.ask(m, 'POST', body),
    'int POST(const uint8_t* body, size_t length)': (m: Machine, a: Asker, body: unknown, n: number) => a.ask(m, 'POST', bytesOf(body, n)),
    'int PUT(text body)': (m: Machine, a: Asker, body: string) => a.ask(m, 'PUT', body),
    'int PATCH(text body)': (m: Machine, a: Asker, body: string) => a.ask(m, 'PATCH', body),
    'int sendRequest(const char* method, text body = "")': (m: Machine, a: Asker, method: unknown, body: string) => a.ask(m, charsText(m, method), body),
    'String getString()': (m: Machine, a: Asker) => a.text(m),
    'int getSize()': (_m: Machine, a: Asker) => a.size(),
    'WiFiClient getStream()': (_m: Machine, a: Asker) => a.reader(),
    'WiFiClient* getStreamPtr()': (_m: Machine, a: Asker) => new Ref([a.reader()], 0),
    'int writeToStream(Print to)': (m: Machine, a: Asker, to: { write(m: Machine, bytes: string): number }) => to.write(m, a.text(m)),
    'String header(size_t i)': (_m: Machine, a: Asker, i: number) => a.lines()[i]?.[1] ?? '',
    'String header(text name)': (m: Machine, a: Asker, name: string) => a.line(m, name),
    'bool hasHeader(text name)': (m: Machine, a: Asker, name: string) => a.line(m, name) !== '',
    'String getLocation()': (_m: Machine, a: Asker) => a.value('Location'),
    'String errorToString(int number)': words,
  },
};

const constants: Record<string, number> = {
  ...Object.fromEntries(NAMES.map((name, i) => [`HTTPC_ERROR_${name}`, -1 - i])),
  HTTPC_ERROR_CONNECTION_FAILED: -1,
  HTTPC_DISABLE_FOLLOW_REDIRECTS: 0,
  HTTPC_STRICT_FOLLOW_REDIRECTS: 1,
  HTTPC_FORCE_FOLLOW_REDIRECTS: 2,
  HTTP_CODE_OK: 200,
  HTTP_CODE_CREATED: 201,
  HTTP_CODE_NO_CONTENT: 204,
  HTTP_CODE_MOVED_PERMANENTLY: 301,
  HTTP_CODE_FOUND: 302,
  HTTP_CODE_SEE_OTHER: 303,
  HTTP_CODE_NOT_MODIFIED: 304,
  HTTP_CODE_BAD_REQUEST: 400,
  HTTP_CODE_UNAUTHORIZED: 401,
  HTTP_CODE_FORBIDDEN: 403,
  HTTP_CODE_NOT_FOUND: 404,
  HTTP_CODE_INTERNAL_SERVER_ERROR: 500,
  HTTP_CODE_SERVICE_UNAVAILABLE: 503,
};
const functions = { 'String HTTPClient::errorToString(int number)': (_m: Machine, n: number) => ERRORS[n] ?? '' };
export const HTTP_CLIENT: Library = { needs: ['WiFi.h', 'WiFiClientSecure.h'], classes: { HTTPClient: CLASS }, constants, functions, instead: { avr: '', esp8266: 'ESP8266HTTPClient.h', other: 'WiFiS3.h' } };
export const ESP8266_HTTP_CLIENT: Library = { needs: ['ESP8266WiFi.h', 'WiFiClientSecure.h'], classes: { HTTPClient: CLASS }, constants, functions, instead: { avr: '', esp32: 'HTTPClient.h', rp2040: 'HTTPClient.h', other: 'WiFiS3.h' } };

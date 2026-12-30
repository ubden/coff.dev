import { charsText } from '../compile.ts';
import type { LibClass, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import type { Exchange, Trouble } from '../net.ts';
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
  private follow = false;
  private got: Exchange | undefined;
  /** The answer as something to read from. */
  private readonly stream = new Client();
  private taken = false;

  begin(m: Machine, address: string): number {
    this.address = address;
    this.headers = [];
    this.got = undefined;
    if (/^https?:\/\//i.test(address)) return 1;
    m.world.note(`scheme ${address}`, `Adres http:// ile başlamalı: "http://${address}"`, `The address has to start with http://: "http://${address}"`);
    this.address = '';
    return 0;
  }
  wait(ms: number): void {
    this.patience = ms / 1000;
  }
  header(name: string, value: string): void {
    this.headers.push([name, value]);
  }
  setFollow(on: number): void {
    this.follow = on > 0;
  }

  /** The program goes on with the number of the answer, or with one below zero. */
  ask(m: Machine, method: string, body = ''): number {
    if (!this.address) {
      m.world.note('http begin', 'İstekten önce http.begin("http://..."); yaz.', 'Write http.begin("http://..."); before the request.');
      return -1;
    }
    if (!inNetwork(m)) return -1;
    if (/^https:/i.test(this.address)) {
      noInternet(m, /^https:\/\/([^/:?]+)/i.exec(this.address)?.[1] ?? this.address);
      return -1;
    }
    const { net } = m.world;
    const agent = isOld(m) ? 'ESP8266HTTPClient' : 'ESP32HTTPClient';
    const start = (address: string, how: string, text: string) => net.ask(hostOf(m), { address, method: how, body: text, patience: this.patience, headers: [['User-Agent', agent], ...this.headers] }, clock(m));
    let x = start(this.address, method, body);
    let turns = 0;
    this.taken = false;
    return poll(m, () => {
      x.look(clock(m));
      if (!x.done) return undefined;
      const to = x.reader.header('Location');
      if (!x.trouble && this.follow && to && x.reader.status >= 301 && x.reader.status <= 308 && turns++ < 10) {
        x = start(/^http/i.test(to) ? to : `http://${x.to!.host}:${x.to!.port}${to}`, 'GET', '');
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
    'bool begin(text address, const char* certificate)': (m: Machine, a: Asker, address: string) => (old(m), a.begin(m, address)),
    'bool begin(text host, uint16_t port, text path = "/")': (m: Machine, a: Asker, host: string, port: number, path: string) => (old(m), a.begin(m, `http://${host}:${port}${path}`)),
    'bool begin(WiFiClient client, text address)': (m: Machine, a: Asker, _c: unknown, address: string) => a.begin(m, address),
    'bool begin(WiFiClient client, text host, uint16_t port, text path = "/")': (m: Machine, a: Asker, _c: unknown, host: string, port: number, path: string) => a.begin(m, `http://${host}:${port}${path}`),
    'void end()': (_m: Machine, a: Asker) => a.end(),
    'bool connected()': () => 0,
    'void addHeader(text name, text value, bool first = false, bool replace = true)': (_m: Machine, a: Asker, name: string, value: string) => a.header(name, value),
    'void setAuthorization(text user, text password)': (_m: Machine, a: Asker, user: string, password: string) => a.header('Authorization', basic(user, password)),
    'void setTimeout(uint16_t ms)': (_m: Machine, a: Asker, ms: number) => a.wait(ms),
    'void setConnectTimeout(int ms)': () => 0,
    'void setReuse(bool on)': () => 0,
    'void setUserAgent(text name)': () => 0,
    'void useHTTP10(bool on = true)': () => 0,
    'void setFollowRedirects(int how)': (_m: Machine, a: Asker, how: number) => a.setFollow(how),
    'void collectHeaders(const char** names, size_t count)': () => 0,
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
    'String header(text name)': (_m: Machine, a: Asker, name: string) => a.value(name),
    'bool hasHeader(text name)': (_m: Machine, a: Asker, name: string) => a.value(name) !== '',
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

import { charsText } from '../compile.ts';
import { takes } from '../core.ts';
import type { LibClass, Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { readPairs, Reader, REASONS, unescape_, writeMessage } from '../net-http.ts';
import type { Server, Socket } from '../net-way.ts';
import { clock, during, hostOf, type Turn } from './net-base.ts';
import { bytesOf, Client } from './net-client.ts';
import type { FileSystem, OpenFile } from './store-fs.ts';

/** What a request brought, taken apart. */
export interface Asked {
  method: string;
  /** Without the question mark and what follows. */
  path: string;
  /** From the address and from a form. `post`: it stood in the body. */
  args: { name: string; value: string; post: boolean }[];
  headers: [string, string][];
  body: string;
}
export function readRequest(reader: Reader): Asked {
  const [method = 'GET', address = '/'] = (reader.first ?? '').split(' ');
  const i = address.indexOf('?');
  const args = i < 0 ? [] : readPairs(address.slice(i + 1)).map(([name, value]) => ({ name, value, post: false }));
  const type = reader.header('Content-Type') ?? '';
  if (/x-www-form-urlencoded/i.test(type)) args.push(...readPairs(reader.body).map(([name, value]) => ({ name, value, post: true })));
  else if (/multipart\/form-data/i.test(type)) args.push(...readParts(reader.body, /boundary="?([^";]+)/i.exec(type)?.[1] ?? ''));
  // Anything else, such as JSON, comes as one value with this name.
  else if (reader.body) args.push({ name: 'plain', value: reader.body, post: true });
  return { method: method.toUpperCase(), path: unescape_((i < 0 ? address : address.slice(0, i)).replace(/\+/g, '%2B')), args, headers: reader.headers, body: reader.body };
}
/** The fields of a form that comes in parts. Files are left out. */
const readParts = (body: string, line: string): Asked['args'] =>
  body
    .split(`--${line}`)
    .map((part) => /name="([^"]*)"(?![^\r\n]*filename=)[\s\S]*?\r\n\r\n([\s\S]*)\r\n$/.exec(part))
    .flatMap((p) => (p ? [{ name: p[1]!, value: p[2]!, post: true }] : []));

/** What the end of a file name says about it. */
const TYPES: Record<string, string> = { html: 'text/html', htm: 'text/html', css: 'text/css', txt: 'text/plain', js: 'application/javascript', json: 'application/json', png: 'image/png', gif: 'image/gif', jpg: 'image/jpeg', jpeg: 'image/jpeg', ico: 'image/x-icon', svg: 'image/svg+xml', xml: 'text/xml', csv: 'text/csv', pdf: 'application/pdf' };
export const typeOfFile = (path: string): string => TYPES[/\.(\w+)$/.exec(path)?.[1]?.toLowerCase() ?? ''] ?? 'application/octet-stream';
/** Everything in a file as bytes, or undefined when there is none. */
export function readFile(m: Machine, fs: FileSystem, path: string): string | undefined {
  // Whether it is there is asked first: the file system has a word for a wrong name only when a program opens it.
  if (!fs.exists(m, path)) return undefined;
  const file = fs.open(m, path, 1);
  return file.entry && !file.folder ? fileText(m, file) : undefined;
}
export function fileText(m: Machine, file: OpenFile): string {
  let text = '';
  const bytes = file.read(m, file.left);
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return text;
}
/** The name and password of a person, as a browser writes them. */
export const basic = (user: string, password: string): string => `Basic ${btoa(`${user}:${password}`)}`;

const METHODS_ESP32: Record<string, number> = { DELETE: 0, GET: 1, HEAD: 2, POST: 3, PUT: 4, OPTIONS: 6, PATCH: 28 };
const METHODS_ESP8266: Record<string, number> = { GET: 1, HEAD: 2, POST: 3, PUT: 4, PATCH: 5, DELETE: 6, OPTIONS: 7 };
const isOld = (m: Machine): boolean => m.world.chip.family === 'esp8266';
const anyOf = (m: Machine): number => (isOld(m) ? 0 : 255);

interface Route {
  path: string;
  /** Set for addresses with gaps such as /led/{}. */
  gaps?: RegExp;
  method: number;
  run?: unknown;
  files?: { fs: FileSystem; from: string; cache: string };
}

const [UNKNOWN, NOT_SET] = [4294967295, 4294967294];
/** Seconds that a server waits for a request that does not end. */
const PATIENCE = 5;

/** Answers requests one after the other, whenever the program asks it to. */
export class Web implements Turn {
  port: number;
  server: Server | undefined;
  readonly routes: Route[] = [];
  missing: unknown;
  /** The one that is being served. */
  private now: { socket: Socket; reader: Reader; since: number } | undefined;
  asked: Asked | undefined;
  gaps: string[] = [];
  /** Headers that the program wants to read later. The others are thrown away. */
  collected: Set<string> | undefined;
  private headers: [string, string][] = [];
  private length = NOT_SET;
  private pieces = false;
  /** What has gone out for this request. */
  private sent = 0;
  /** The reason for "not found" has been said already. */
  private told = false;
  /** The program talks to the other side by itself. */
  private byHand = false;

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

  /** Looks once whether somebody has asked something. */
  handle(m: Machine): void {
    if (this.asked) return;
    if (!this.server) return void m.world.note(`web begin ${this.port}`, 'server.begin(); yazılmadığı için sunucu kimseye cevap vermiyor.', 'The server answers nobody because server.begin(); is missing.');
    const at = clock(m);
    if (!this.now) {
      const socket = this.server.accept(at);
      if (!socket) {
        // The library of the ESP32 rests for a millisecond when there is nothing to do.
        if (m.world.chip.family === 'esp32') m.wait = { until: m.time + 1000 };
        else takes(m, 100, 15);
        return;
      }
      this.now = { socket, reader: new Reader(false), since: at };
    }
    const { socket, reader, since } = this.now;
    reader.add(socket.read(at));
    if (!reader.done) {
      if (socket.over(at) || at - since > PATIENCE) this.close(m);
      m.wait = { until: m.time + 200 };
      return;
    }
    takes(m, 5000, 1200);
    this.asked = readRequest(reader);
    this.answer(m, this.asked);
  }

  private answer(m: Machine, asked: Asked): void {
    const number = (isOld(m) ? METHODS_ESP8266 : METHODS_ESP32)[asked.method];
    for (const r of this.routes) {
      if (r.method !== anyOf(m) && r.method !== number) continue;
      if (r.files) {
        if (this.file(m, asked, r)) return this.end(m);
        continue;
      }
      const found = r.gaps ? r.gaps.exec(asked.path) : r.path === asked.path ? [] : undefined;
      if (!found) continue;
      this.gaps = found.slice(1);
      return during(m, this, 'net_turn_', r.run);
    }
    if (this.missing instanceof FnRef) return during(m, this, 'net_turn_', this.missing);
    this.send(m, 404, isOld(m) ? 'text/plain' : 'text/html', `Not found: ${asked.path}`);
    // Browsers ask for a small picture on their own. Nobody has to know about that.
    if (asked.path !== '/favicon.ico' && !this.told) m.world.note(`404 ${asked.path}`, `${asked.path} sayfası istendi, ama programda server.on("${asked.path}", ...); yok.`, `Somebody asked for ${asked.path}, but the program has no server.on("${asked.path}", ...);`);
    this.end(m);
  }

  private file(m: Machine, asked: Asked, { path, files }: Route): boolean {
    if (asked.method !== 'GET' && asked.method !== 'HEAD') return false;
    const { fs, from, cache } = files!;
    if (!asked.path.startsWith(path)) return false;
    // One file for one address, or a whole folder.
    let name = path === asked.path && !from.endsWith('/') ? from : `${from.replace(/\/$/, '')}/${asked.path.slice(path.length).replace(/^\//, '')}`;
    if (name.endsWith('/')) name += 'index.htm';
    let text = readFile(m, fs, name);
    if (text === undefined && name.endsWith('index.htm') && fs.exists(m, `${name}l`)) {
      if (isOld(m)) text = readFile(m, fs, (name += 'l'));
      else {
        this.told = true;
        m.world.note('index.htm', `serveStatic "/" için ${name} dosyasını arar, sende ise ${name}l var. Dosyanın adını index.htm yap ya da server.serveStatic("/", LittleFS, "${name}l"); yaz.`, `For "/" serveStatic looks for ${name}, but you have ${name}l. Rename the file to index.htm or write server.serveStatic("/", LittleFS, "${name}l");`);
      }
    }
    if (text === undefined) return false;
    if (cache) this.headers.push(['Cache-Control', cache]);
    this.send(m, 200, typeOfFile(name), text);
    return true;
  }

  /** After the function of the program. */
  end(m: Machine): void {
    if (this.pieces) this.piece(m, '');
    if (!this.sent && !this.byHand && this.asked) m.world.note(`silent ${this.asked.path}`, `${this.asked.path} için çalışan fonksiyon cevap göndermedi, bu yüzden sayfa açılmaz. Sonuna server.send(200, "text/plain", "tamam"); yaz.`, `The function for ${this.asked.path} sent no answer, so the page does not open. Write server.send(200, "text/plain", "ok"); at its end.`);
    this.close(m);
  }
  private close(m: Machine): void {
    this.now?.socket.close(clock(m));
    this.now = this.asked = undefined;
    this.headers = [];
    this.gaps = [];
    this.length = NOT_SET;
    this.sent = 0;
    this.pieces = this.byHand = this.told = false;
  }

  private out(m: Machine, bytes: string): void {
    takes(m, 500 + bytes.length, 150 + bytes.length * 0.1);
    this.now!.socket.write(clock(m), bytes);
  }

  send(m: Machine, code: number, type = '', body = ''): void {
    if (!this.now || !this.asked) return void m.world.note('send alone', 'server.send yalnız telefonun bir isteğine cevap verirken çalışır: server.on ile verilen fonksiyonun içine yaz.', 'server.send only works as the answer to a request: write it into the function that you give to server.on.');
    if (this.sent++) m.world.note(`send twice ${this.asked.path}`, `${this.asked.path} için server.send birden çok çalıştı. Bir isteğe tek cevap verilir, yalnız ilki görünür.`, `server.send ran more than once for ${this.asked.path}. A request gets one answer, and only the first one is seen.`);
    const headers: [string, string][] = [['Content-Type', type || 'text/html'], ...this.headers];
    this.headers = [];
    if (this.length === UNKNOWN) {
      this.pieces = true;
      headers.push(['Transfer-Encoding', 'chunked']);
    } else headers.push(['Content-Length', String(this.length === NOT_SET ? body.length : this.length)]);
    headers.push(['Connection', 'close']);
    this.length = NOT_SET;
    this.out(m, writeMessage(`HTTP/1.1 ${code} ${REASONS[code] ?? ''}`, headers));
    if (body) this.piece(m, body);
  }
  /** A piece of a page that goes out bit by bit. An empty one is the last. */
  piece(m: Machine, body: string): void {
    if (!this.now || !this.asked) return;
    if (this.pieces) this.out(m, `${body.length.toString(16)}\r\n${body}\r\n`);
    else if (body) this.out(m, body);
    if (this.pieces && !body) this.pieces = false;
  }
  header(name: string, value: string, first: number): void {
    if (first) this.headers.unshift([name, value]);
    else this.headers.push([name, value]);
  }
  setLength(n: number): void {
    this.length = n >>> 0;
  }
  client(): Client {
    this.byHand = true;
    return new Client(this.now?.socket);
  }

  read(name: string): string | undefined {
    const low = name.toLowerCase();
    return this.asked?.headers.find(([k]) => k.toLowerCase() === low)?.[1];
  }
}

const add = (m: Machine, w: Web, path: string, method: number, run: unknown): void => {
  if (!path.startsWith('/') && path) m.world.note(`slash ${path}`, `Sayfa adresi "/" ile başlar: server.on("/${path}", ...); yaz.`, `The address of a page starts with "/": write server.on("/${path}", ...);`);
  w.routes.push({ path, method, run });
};
/** `/led/{}/{}`: each gap takes anything up to the next slash. */
const withGaps = (path: string): RegExp => new RegExp(`^${path.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\}/g, '([^/]+)')}$`);

const send = (m: Machine, w: Web, code: number, type: unknown, body: string) => w.send(m, code, type ? charsText(m, type) : '', body);
const SERVER: LibClass = {
  make: { '(int port = 80)': (_m: Machine, port: number) => new Web(port) },
  methods: {
    'void begin()': (m: Machine, w: Web) => w.begin(m),
    'void begin(uint16_t port)': (m: Machine, w: Web, port: number) => w.begin(m, port),
    'void handleClient()': (m: Machine, w: Web) => w.handle(m),
    'void stop()': (m: Machine, w: Web) => w.stop(m),
    'void close()': (m: Machine, w: Web) => w.stop(m),
    'void on(text path, function run)': (m: Machine, w: Web, path: string, run: unknown) => add(m, w, path, anyOf(m), run),
    'void on(text path, int method, function run)': add,
    'void on(text path, int method, function run, function upload)': (m: Machine, w: Web, path: string, method: number, run: unknown) => {
      m.world.note('upload', 'Telefondan karta dosya gönderme burada yok. Sayfanın kalanı çalışır.', 'Sending files from the phone to the board does not work here. The rest of the page does.');
      add(m, w, path, method, run);
    },
    'void on(UriBraces path, function run)': (m: Machine, w: Web, path: string, run: unknown) => void w.routes.push({ path, gaps: withGaps(path), method: anyOf(m), run }),
    'void on(UriBraces path, int method, function run)': (_m: Machine, w: Web, path: string, method: number, run: unknown) => void w.routes.push({ path, gaps: withGaps(path), method, run }),
    'void onNotFound(function run)': (_m: Machine, w: Web, run: unknown) => void (w.missing = run),
    'void serveStatic(text path, FS& fs, text from, text cache = "")': (m: Machine, w: Web, path: string, fs: Ref, from: string, cache: string) => void w.routes.push({ path, method: anyOf(m), files: { fs: fs.at[fs.i] as FileSystem, from, cache } }),
    'String uri()': (_m: Machine, w: Web) => w.asked?.path ?? '',
    'int method()': (m: Machine, w: Web) => (isOld(m) ? METHODS_ESP8266 : METHODS_ESP32)[w.asked?.method ?? ''] ?? anyOf(m),
    'String pathArg(int number)': (_m: Machine, w: Web, i: number) => w.gaps[i] ?? '',
    'String arg(text name)': (_m: Machine, w: Web, name: string) => w.asked?.args.find((a) => a.name === name)?.value ?? '',
    'String arg(int number)': (_m: Machine, w: Web, i: number) => w.asked?.args[i]?.value ?? '',
    'String argName(int number)': (_m: Machine, w: Web, i: number) => w.asked?.args[i]?.name ?? '',
    'int args()': (_m: Machine, w: Web) => w.asked?.args.length ?? 0,
    'bool hasArg(text name)': (_m: Machine, w: Web, name: string) => w.asked?.args.some((a) => a.name === name) ?? false,
    'void collectHeaders(const char** names, size_t count)': (m: Machine, w: Web, names: Ref, n: number) => {
      w.collected = new Set(names.at.slice(names.i, names.i + n).map((x) => charsText(m, x).toLowerCase()));
    },
    'String header(text name)': (m: Machine, w: Web, name: string) => {
      if (!w.collected?.has(name.toLowerCase()) && !/^authorization$/i.test(name)) {
        m.world.note(`header ${name}`, `Sunucu "${name}" başlığını saklamadı. setup içinde server.collectHeaders ile hangi başlıkları istediğini söyle.`, `The server did not keep the header "${name}". Say in setup with server.collectHeaders which ones you want.`);
        return '';
      }
      return w.read(name) ?? '';
    },
    'bool hasHeader(text name)': (_m: Machine, w: Web, name: string) => (w.collected?.has(name.toLowerCase()) || /^authorization$/i.test(name)) && w.read(name) !== undefined,
    'String hostHeader()': (_m: Machine, w: Web) => w.read('Host') ?? '',
    'bool authenticate(text user, text password)': (m: Machine, w: Web, user: string, password: string) => (takes(m, 1000, 60), w.read('Authorization') === basic(user, password)),
    'void requestAuthentication()': (m: Machine, w: Web) => {
      w.header('WWW-Authenticate', 'Basic realm="Login Required"', 0);
      w.send(m, 401, 'text/html', '');
    },
    'void sendHeader(text name, text value, bool first = false)': (_m: Machine, w: Web, name: string, value: string, first: number) => w.header(name, value, first),
    'void setContentLength(size_t length)': (_m: Machine, w: Web, n: number) => w.setLength(n),
    'void send(int code)': (m: Machine, w: Web, code: number) => w.send(m, code),
    'void send(int code, const char* type, text body = "")': send,
    'void send(int code, String type, text body = "")': (m: Machine, w: Web, code: number, type: string, body: string) => w.send(m, code, type, body),
    'void send(int code, const char* type, const uint8_t* body, size_t length)': (m: Machine, w: Web, code: number, type: unknown, body: unknown, n: number) => send(m, w, code, type, bytesOf(body, n)),
    'void send_P(int code, const char* type, const char* body)': (m: Machine, w: Web, code: number, type: unknown, body: unknown) => send(m, w, code, type, charsText(m, body)),
    'void send_P(int code, const char* type, const char* body, size_t length)': (m: Machine, w: Web, code: number, type: unknown, body: unknown, n: number) => send(m, w, code, type, bytesOf(body, n)),
    'void send_P(int code, const char* type, const uint8_t* body, size_t length)': (m: Machine, w: Web, code: number, type: unknown, body: unknown, n: number) => send(m, w, code, type, bytesOf(body, n)),
    'void sendContent(text body)': (m: Machine, w: Web, body: string) => w.piece(m, body),
    'void sendContent(const char* body, size_t length)': (m: Machine, w: Web, body: unknown, n: number) => w.piece(m, bytesOf(body, n)),
    'void sendContent_P(const char* body)': (m: Machine, w: Web, body: unknown) => w.piece(m, charsText(m, body)),
    'size_t streamFile(File file, text type)': (m: Machine, w: Web, file: OpenFile, type: string) => {
      const text = fileText(m, file);
      w.send(m, 200, type, text);
      return text.length;
    },
    'void redirect(text to)': (m: Machine, w: Web, to: string) => {
      w.header('Location', to, 0);
      w.send(m, 302, 'text/plain', '');
    },
    'void enableCORS(bool on = true)': () => 0,
    'void enableCrossOrigin(bool on = true)': () => 0,
    'void enableDelay(bool on)': () => 0,
    'void keepAlive(bool on)': () => 0,
    'WiFiClient client()': (_m: Machine, w: Web) => w.client(),
  },
};

const BOTH = { CONTENT_LENGTH_UNKNOWN: ['size_t', UNKNOWN] as [string, number], CONTENT_LENGTH_NOT_SET: ['size_t', NOT_SET] as [string, number] };
/** Addresses with gaps. */
export const URI_BRACES: Library = { classes: { UriBraces: { make: { '(text path)': (_m: Machine, path: string) => path }, methods: {} } } };
const names = (list: Record<string, number>, any: number): Record<string, number> => ({ HTTP_ANY: any, ...Object.fromEntries(Object.entries(list).map(([name, n]) => [`HTTP_${name}`, n])) });

/** For the ESP32 and the Pico W. */
export const WEB_SERVER: Library = {
  needs: ['WiFi.h', 'FS.h', 'uri/UriBraces.h'],
  classes: { WebServer: SERVER },
  constants: { ...BOTH, ...names(METHODS_ESP32, 255) },
  code: 'typedef int HTTPMethod;',
  instead: { avr: '', esp8266: 'ESP8266WebServer.h', other: 'WiFiS3.h' },
};
export const ESP8266_WEB_SERVER: Library = {
  needs: ['ESP8266WiFi.h', 'FS.h', 'uri/UriBraces.h'],
  classes: { ESP8266WebServer: SERVER },
  constants: { ...BOTH, ...names(METHODS_ESP8266, 0) },
  code: 'typedef int HTTPMethod;',
  instead: { avr: '', esp32: 'WebServer.h', rp2040: 'WebServer.h', other: 'WiFiS3.h' },
};

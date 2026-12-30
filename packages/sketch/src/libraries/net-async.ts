import { charsText, paramsOf } from '../compile.ts';
import { format, takes } from '../core.ts';
import type { LibClass, Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import type { Hub, Line } from '../net.ts';
import { Reader, REASONS, writeMessage } from '../net-http.ts';
import type { Server, Socket } from '../net-way.ts';
import { chars, clock, helperOf, hostOf, Ip, tell } from './net-base.ts';
import { bytesOf } from './net-client.ts';
import { basic, readFile, readRequest, typeOfFile, type Asked } from './net-web.ts';
import type { FileSystem } from './store-fs.ts';

const NUMBERS: Record<string, number> = { DELETE: 0, GET: 1, HEAD: 2, POST: 3, PUT: 4, OPTIONS: 6, PATCH: 28 };
const ANY = 127;

/** An answer that is put together before it goes out. */
class Reply {
  readonly code: number;
  readonly type: string;
  body: string;
  readonly headers: [string, string][] = [];
  readonly fill: unknown;
  constructor(code: number, type: string, body: string, fill?: unknown) {
    this.code = code;
    this.type = type;
    this.body = body;
    this.fill = fill;
  }
  write(_m: Machine, bytes: string): number {
    this.body += bytes;
    return bytes.length;
  }
}

/** A question of a browser, which stays there until it is answered. */
class Request {
  readonly asked: Asked;
  readonly socket: Socket;
  /** Moment at which it was complete. The function of the program starts a little earlier than that. */
  readonly at: number;
  private answered = false;

  constructor(asked: Asked, socket: Socket, at: number) {
    this.asked = asked;
    this.socket = socket;
    this.at = at;
  }

  reply(m: Machine, r: Reply): void {
    if (this.answered) return void m.world.note(`async twice ${this.asked.path}`, `${this.asked.path} için request->send birden çok çalıştı. Bir isteğe tek cevap verilir.`, `request->send ran more than once for ${this.asked.path}. A request gets one answer.`);
    this.answered = true;
    if (r.fill instanceof FnRef) return fillIn(m, r, () => this.out(m, r));
    this.out(m, r);
  }
  private out(m: Machine, r: Reply): void {
    takes(m, 1000, 200 + r.body.length * 0.1);
    const headers: [string, string][] = [['Content-Type', r.type || 'text/plain'], ['Content-Length', String(r.body.length)], ...r.headers, ['Connection', 'close']];
    const at = Math.max(clock(m), this.at);
    this.socket.write(at, writeMessage(`HTTP/1.1 ${r.code} ${REASONS[r.code] ?? ''}`, headers, this.asked.method === 'HEAD' ? '' : r.body));
    this.socket.close(at);
  }
  file(m: Machine, fs: FileSystem, path: string, type: string, save: boolean, fill?: unknown): void {
    const text = readFile(m, fs, path);
    if (text === undefined) {
      m.world.note(`async file ${path}`, `${path} dosyası yok, bu yüzden cevap 404 oldu. Program dosyayı önce yazmalı. Ya da karta tıkla ve "Dosya koy" ile bilgisayarından koy.`, `There is no file ${path}, so the answer was 404. The program has to write it first. Or click the board and take it from your computer with "Add a file".`);
      return this.reply(m, new Reply(404, 'text/plain', 'Not found'));
    }
    const r = new Reply(200, type || typeOfFile(path), text, fill);
    if (save) r.headers.push(['Content-Disposition', `attachment; filename="${path.slice(path.lastIndexOf('/') + 1)}"`]);
    this.reply(m, r);
  }
  /** Values from the address, or those from a form. */
  value(name: string, post: number): Asked['args'][number] | undefined {
    return this.asked.args.find((a) => a.name === name && a.post === post > 0);
  }
  header(name: string): string | undefined {
    const low = name.toLowerCase();
    return this.asked.headers.find(([k]) => k.toLowerCase() === low)?.[1];
  }
}

/** Has the program fill in the gaps of a page: each %NAME% becomes what its function gives. */
interface Filling {
  pieces: string[];
  at: number;
  done(): void;
}
function fillIn(m: Machine, r: Reply, done: () => void): void {
  // As in the library: whatever stands between two percent signs is a name, up to 32 letters long.
  const pieces: string[] = [];
  let rest = r.body;
  for (;;) {
    const found = /%([^%]{0,32})%/.exec(rest);
    if (!found) break;
    if (!found[1]) pieces.push(`${rest.slice(0, found.index)}%`, '\0');
    else pieces.push(rest.slice(0, found.index), found[1]);
    if (/[^\w-]/.test(found[1]!)) m.world.note('percent', `Sayfadaki "%${found[1]!.replace(/\s+/g, ' ').slice(0, 20)}..." parçası da bir ad sanıldı ve silindi. processor kullanırken CSS içindeki % işaretini iki kez yaz: width: 50%%`, `The piece "%${found[1]!.replace(/\s+/g, ' ').slice(0, 20)}..." of the page was taken for a name and is gone. With a processor write each % in the CSS twice: width: 50%%`);
    rest = rest.slice(found.index + found[0].length);
  }
  pieces.push(rest);
  const job: Filling = {
    pieces,
    at: -1,
    done: () => {
      r.body = pieces.join('');
      done();
    },
  };
  const run = r.fill as FnRef;
  const byRef = paramsOf.get(m.code.functions[run.fn]!)?.[0]?.k === 'ref';
  m.call(helperOf(m, byRef ? 'net_fill_' : 'net_fill_copy_'), new Ref([job], 0), run);
}

/** One browser that listens to a stream of events. */
class Listener {
  readonly socket: Socket;
  readonly last: number;
  constructor(socket: Socket, last: number) {
    this.socket = socket;
    this.last = last;
  }
}
const eventText = (message: string, name: string, id: number, again: number): string => `${again ? `retry: ${again}\r\n` : ''}${id ? `id: ${id}\r\n` : ''}${name ? `event: ${name}\r\n` : ''}${message.split(/\r\n|\n/).map((line) => `data: ${line}\r\n`).join('')}\r\n`;
/** Sends news to all browsers that have the page open. */
class Events {
  readonly path: string;
  readonly list = new Set<Listener>();
  run: unknown;
  constructor(path: string) {
    this.path = path;
  }
  alive(m: Machine): Listener[] {
    for (const one of this.list) if (!one.socket.open(clock(m))) this.list.delete(one);
    return [...this.list];
  }
  take(m: Machine, r: Request): void {
    const at = Math.max(clock(m), r.at);
    r.socket.write(at, writeMessage('HTTP/1.1 200 OK', [['Content-Type', 'text/event-stream'], ['Cache-Control', 'no-cache'], ['Connection', 'keep-alive']]));
    const one = new Listener(r.socket, Number(r.header('Last-Event-ID') ?? 0));
    this.list.add(one);
    tell(m, this.run, new Ref([one], 0));
  }
  send(m: Machine, message: string, name: string, id: number, again: number): void {
    for (const one of this.alive(m)) one.socket.write(clock(m), eventText(message, name, id, again));
  }
}

/** One browser at the other end of a WebSocket. */
class Peer {
  readonly id: number;
  readonly line: Line;
  constructor(id: number, line: Line) {
    this.id = id;
    this.line = line;
  }
}
const [CONNECT, DISCONNECT, , , , DATA] = [0, 1, 2, 3, 4, 5];
/** Talks to browsers in both directions. */
class Sockets {
  readonly path: string;
  readonly peers = new Map<Line, Peer>();
  run: unknown;
  hub: Hub | undefined;
  private count = 0;
  constructor(path: string) {
    this.path = path;
  }
  alive(m: Machine): Peer[] {
    for (const line of this.peers.keys()) if (!line.open(clock(m))) this.peers.delete(line);
    return [...this.peers.values()];
  }
  start(m: Machine, port: number): void {
    const happens = (peer: Peer, kind: number, info: unknown = 0, data = '') => tell(m, this.run, new Ref([this], 0), new Ref([peer], 0), kind, info, chars(data, 1), data.length);
    m.world.net.hub(
      hostOf(m),
      port,
      (this.hub = {
        path: this.path,
        open: (line) => {
          const peer = new Peer(++this.count, line);
          this.peers.set(line, peer);
          happens(peer, CONNECT);
        },
        // final, index, length, kind of message
        hear: (line, data, binary) => happens(this.peers.get(line)!, DATA, new Ref([[binary ? 2 : 1, 0, 1, 1, binary ? 2 : 1, data.length, 0]], 0), data),
        shut: (line) => {
          const peer = this.peers.get(line);
          this.peers.delete(line);
          if (peer) happens(peer, DISCONNECT);
        },
      }),
    );
  }
  tell(m: Machine, to: Peer | undefined, words: string, binary = false): void {
    takes(m, 200, 40);
    to?.line.tell(words, binary, clock(m));
  }
  all(m: Machine, words: string, binary = false): void {
    for (const p of this.alive(m)) this.tell(m, p, words, binary);
  }
}

interface Page {
  path: string;
  method: number;
  run?: unknown;
  /** Gets what came with the request when that is no form, for example JSON. */
  body?: unknown;
  files?: { fs: FileSystem; from: string; first: string; cache: string };
}

/** Answers on its own as soon as somebody asks, whatever the program does at that moment. */
class Web {
  readonly port: number;
  server: Server | undefined;
  readonly pages: Page[] = [];
  readonly others: (Events | Sockets)[] = [];
  missing: unknown;
  /** Gets the body of requests that no page wants. */
  body: unknown;

  constructor(port: number) {
    this.port = port;
  }

  begin(m: Machine): void {
    this.end(m);
    this.server = m.world.net.listen(hostOf(m), this.port, (socket) => {
      const reader = new Reader(false);
      socket.heard = () => {
        // Everything that is on its way is known here already; the answer waits until it would have arrived.
        const at = socket.arrives;
        reader.add(socket.read(Infinity));
        if (!reader.done) return;
        socket.heard = undefined;
        this.answer(m, new Request(readRequest(reader), socket, Math.max(at, clock(m))));
      };
    });
    for (const o of this.others) if (o instanceof Sockets) o.start(m, this.port);
  }
  end(m: Machine): void {
    if (this.server) m.world.net.deaf(this.server, clock(m));
    this.server = undefined;
  }

  /** What came with the request, before the function for the page runs. */
  private hand(m: Machine, r: Request, run: unknown): void {
    const { body } = r.asked;
    if (body && run instanceof FnRef && !/form/i.test(r.header('Content-Type') ?? '')) tell(m, run, new Ref([r], 0), chars(body, 1), body.length, 0, body.length);
  }

  private answer(m: Machine, r: Request): void {
    const { path, method } = r.asked;
    const events = this.others.find((o): o is Events => o instanceof Events && o.path === path);
    if (events) return events.take(m, r);
    for (const p of this.pages) {
      if (p.method !== ANY && p.method !== NUMBERS[method]) continue;
      if (p.files) {
        const { fs, from, first, cache } = p.files;
        if (!path.startsWith(p.path)) continue;
        let name = p.path === path && !from.endsWith('/') ? from : `${from.replace(/\/$/, '')}/${path.slice(p.path.length).replace(/^\//, '')}`;
        if (name.endsWith('/')) name += first;
        const text = readFile(m, fs, name);
        if (text === undefined) continue;
        const reply = new Reply(200, typeOfFile(name), text);
        if (cache) reply.headers.push(['Cache-Control', cache]);
        return r.reply(m, reply);
      }
      // `/led` also takes /led/3, as in the library.
      if (path === p.path || path.startsWith(`${p.path}/`) && p.path !== '/') {
        this.hand(m, r, p.body);
        return tell(m, p.run, new Ref([r], 0));
      }
    }
    this.hand(m, r, this.body);
    if (this.missing instanceof FnRef) return tell(m, this.missing, new Ref([r], 0));
    r.reply(m, new Reply(404, 'text/plain', ''));
    if (path !== '/favicon.ico') m.world.note(`404 ${path}`, `${path} sayfası istendi, ama programda server.on("${path}", ...); yok.`, `Somebody asked for ${path}, but the program has no server.on("${path}", ...);`);
  }
}

const typeText = (m: Machine, r: unknown): string => (r ? charsText(m, r) : '');
const param = (a: Asked['args'][number] | undefined) => (a ? new Ref([a], 0) : 0);
const REQUEST: LibClass = {
  make: {},
  methods: {
    'void send(int code)': (m: Machine, r: Request, code: number) => r.reply(m, new Reply(code, '', '')),
    'void send(int code, const char* type, text body = "")': (m: Machine, r: Request, code: number, type: unknown, body: string) => r.reply(m, new Reply(code, typeText(m, type), body)),
    'void send(int code, String type, text body = "")': (m: Machine, r: Request, code: number, type: string, body: string) => r.reply(m, new Reply(code, type, body)),
    'void send(int code, text type, text body, function fill)': (m: Machine, r: Request, code: number, type: string, body: string, fill: unknown) => r.reply(m, new Reply(code, type, body, fill)),
    'void send(int code, text type, const uint8_t* body, size_t length)': (m: Machine, r: Request, code: number, type: string, body: unknown, n: number) => r.reply(m, new Reply(code, type, bytesOf(body, n))),
    'void send(FS& fs, text path, text type = "", bool save = false)': (m: Machine, r: Request, fs: Ref, path: string, type: string, save: number) => r.file(m, fs.at[fs.i] as FileSystem, path, type, save > 0),
    'void send(FS& fs, text path, text type, bool save, function fill)': (m: Machine, r: Request, fs: Ref, path: string, type: string, save: number, fill: unknown) => r.file(m, fs.at[fs.i] as FileSystem, path, type, save > 0, fill),
    'void send(AsyncWebServerResponse* answer)': (m: Machine, r: Request, reply: Ref) => r.reply(m, reply.at[reply.i] as Reply),
    'void send(AsyncResponseStream* answer)': (m: Machine, r: Request, reply: Ref) => r.reply(m, reply.at[reply.i] as Reply),
    'void send_P(int code, text type, text body)': (m: Machine, r: Request, code: number, type: string, body: string) => r.reply(m, new Reply(code, type, body)),
    'void send_P(int code, text type, text body, function fill)': (m: Machine, r: Request, code: number, type: string, body: string, fill: unknown) => r.reply(m, new Reply(code, type, body, fill)),
    'void send_P(int code, text type, const uint8_t* body, size_t length)': (m: Machine, r: Request, code: number, type: string, body: unknown, n: number) => r.reply(m, new Reply(code, type, bytesOf(body, n))),
    'AsyncWebServerResponse* beginResponse(int code, text type = "", text body = "")': (_m: Machine, _r: Request, code: number, type: string, body: string) => new Ref([new Reply(code, type, body)], 0),
    'AsyncWebServerResponse* beginResponse(int code, text type, const uint8_t* body, size_t length)': (_m: Machine, _r: Request, code: number, type: string, body: unknown, n: number) => new Ref([new Reply(code, type, bytesOf(body, n))], 0),
    'AsyncWebServerResponse* beginResponse_P(int code, text type, text body)': (_m: Machine, _r: Request, code: number, type: string, body: string) => new Ref([new Reply(code, type, body)], 0),
    'AsyncResponseStream* beginResponseStream(text type)': (_m: Machine, _r: Request, type: string) => new Ref([new Reply(200, type, '')], 0),
    'void redirect(text to)': (m: Machine, r: Request, to: string) => {
      const reply = new Reply(302, 'text/plain', '');
      reply.headers.push(['Location', to]);
      r.reply(m, reply);
    },
    'bool hasParam(text name, bool post = false, bool file = false)': (_m: Machine, r: Request, name: string, post: number) => r.value(name, post) !== undefined,
    'AsyncWebParameter* getParam(text name, bool post = false, bool file = false)': (m: Machine, r: Request, name: string, post: number) => {
      const found = r.value(name, post);
      if (!found) m.world.note(`param ${name}`, `İstekte "${name}" adlı değer yok. Kullanmadan önce sor: if (request->hasParam("${name}"${post ? ', true' : ''})) { ... }`, `The request has no value called "${name}". Ask before you use it: if (request->hasParam("${name}"${post ? ', true' : ''})) { ... }`);
      return param(found);
    },
    'AsyncWebParameter* getParam(int number)': (_m: Machine, r: Request, i: number) => param(r.asked.args[i]),
    'size_t params()': (_m: Machine, r: Request) => r.asked.args.length,
    'size_t args()': (_m: Machine, r: Request) => r.asked.args.length,
    'bool hasArg(text name)': (_m: Machine, r: Request, name: string) => r.asked.args.some((a) => a.name === name),
    'String arg(text name)': (_m: Machine, r: Request, name: string) => r.asked.args.find((a) => a.name === name)?.value ?? '',
    'String arg(int number)': (_m: Machine, r: Request, i: number) => r.asked.args[i]?.value ?? '',
    'String argName(int number)': (_m: Machine, r: Request, i: number) => r.asked.args[i]?.name ?? '',
    'bool hasHeader(text name)': (_m: Machine, r: Request, name: string) => r.header(name) !== undefined,
    'String header(text name)': (_m: Machine, r: Request, name: string) => r.header(name) ?? '',
    'String url()': (_m: Machine, r: Request) => r.asked.path,
    'String host()': (_m: Machine, r: Request) => r.header('Host') ?? '',
    'String contentType()': (_m: Machine, r: Request) => r.header('Content-Type') ?? '',
    'size_t contentLength()': (_m: Machine, r: Request) => r.asked.body.length,
    'int method()': (_m: Machine, r: Request) => NUMBERS[r.asked.method] ?? ANY,
    'String methodToString()': (_m: Machine, r: Request) => r.asked.method,
    'bool authenticate(text user, text password)': (_m: Machine, r: Request, user: string, password: string) => r.header('Authorization') === basic(user, password),
    'void requestAuthentication()': (m: Machine, r: Request) => {
      const reply = new Reply(401, 'text/html', '');
      reply.headers.push(['WWW-Authenticate', 'Basic realm="Login Required"']);
      r.reply(m, reply);
    },
  },
};
const PARAMETER: LibClass = {
  make: {},
  methods: {
    'String name()': (_m: Machine, a: Asked['args'][number]) => a.name,
    'String value()': (_m: Machine, a: Asked['args'][number]) => a.value,
    'bool isPost()': (_m: Machine, a: Asked['args'][number]) => a.post,
    'bool isFile()': () => 0,
    'size_t size()': (_m: Machine, a: Asked['args'][number]) => a.value.length,
  },
};
const text = (m: Machine, r: Reply, bytes: string) => r.write(m, bytes);
const RESPONSE: LibClass = {
  make: {},
  methods: {
    'void addHeader(text name, text value)': (_m: Machine, r: Reply, name: string, value: string) => void r.headers.push([name, value]),
    'void setCode(int code)': () => 0,
  },
};
const STREAM: LibClass = {
  make: {},
  methods: {
    ...RESPONSE.methods,
    'size_t print(text words)': text,
    'size_t println(text words)': (m: Machine, r: Reply, bytes: string) => text(m, r, `${bytes}\r\n`),
    'size_t printf(text pattern, ...)': (m: Machine, r: Reply, pattern: string, ...values: unknown[]) => text(m, r, format(m, pattern, values)),
  },
};

const page = (m: Machine, w: Web, path: string, method: number, run: unknown, _upload?: unknown, body?: unknown): void => {
  if (!path.startsWith('/')) m.world.note(`slash ${path}`, `Sayfa adresi "/" ile başlar: server.on("/${path}", ...); yaz.`, `The address of a page starts with "/": write server.on("/${path}", ...);`);
  w.pages.push({ path, method, run, body });
};
const statics = (w: Web, path: string, fs: Ref, from: string, cache: string): Ref => {
  const files = { fs: fs.at[fs.i] as FileSystem, from, first: 'index.htm', cache };
  w.pages.push({ path, method: NUMBERS['GET']!, files });
  return new Ref([files], 0);
};
const SERVER: LibClass = {
  make: { '(uint16_t port)': (_m: Machine, port: number) => new Web(port) },
  methods: {
    'void begin()': (m: Machine, w: Web) => w.begin(m),
    'void end()': (m: Machine, w: Web) => w.end(m),
    'void reset()': (_m: Machine, w: Web) => void w.pages.splice(0),
    'void on(text path, function run)': (m: Machine, w: Web, path: string, run: unknown) => page(m, w, path, ANY, run),
    'void on(text path, int method, function run)': page,
    'void on(text path, int method, function run, function upload)': page,
    'void on(text path, int method, function run, function upload, function body)': page,
    'void onNotFound(function run)': (_m: Machine, w: Web, run: unknown) => void (w.missing = run),
    'void onRequestBody(function run)': (_m: Machine, w: Web, run: unknown) => void (w.body = run),
    'AsyncStaticWebHandler& serveStatic(text path, FS& fs, text from, text cache = "")': (_m: Machine, w: Web, path: string, fs: Ref, from: string, cache: string) => statics(w, path, fs, from, cache),
    'void addHandler(AsyncWebSocket* sockets)': (m: Machine, w: Web, r: Ref) => {
      const s = r.at[r.i] as Sockets;
      w.others.push(s);
      if (w.server) s.start(m, w.port);
    },
    'void addHandler(AsyncEventSource* events)': (_m: Machine, w: Web, r: Ref) => void w.others.push(r.at[r.i] as Events),
  },
};
const FILES: LibClass = {
  make: {},
  methods: {
    'AsyncStaticWebHandler& setDefaultFile(text name)': (_m: Machine, f: { first: string }, name: string) => ((f.first = name), new Ref([f], 0)),
    'AsyncStaticWebHandler& setCacheControl(text cache)': (_m: Machine, f: { cache: string }, cache: string) => ((f.cache = cache), new Ref([f], 0)),
  },
};

const chosen = (m: Machine, s: Sockets, id: number) => s.alive(m).find((p) => p.id === id);
const SOCKETS: LibClass = {
  make: { '(text path)': (_m: Machine, path: string) => new Sockets(path) },
  methods: {
    'void onEvent(function run)': (_m: Machine, s: Sockets, run: unknown) => void (s.run = run),
    'void textAll(text words)': (m: Machine, s: Sockets, words: string) => s.all(m, words),
    'void textAll(const char* words, size_t length)': (m: Machine, s: Sockets, words: unknown, n: number) => s.all(m, bytesOf(words, n)),
    'void binaryAll(const uint8_t* bytes, size_t length)': (m: Machine, s: Sockets, bytes: unknown, n: number) => s.all(m, bytesOf(bytes, n), true),
    'void printfAll(text pattern, ...)': (m: Machine, s: Sockets, pattern: string, ...values: unknown[]) => s.all(m, format(m, pattern, values)),
    'void text(uint32_t id, text words)': (m: Machine, s: Sockets, id: number, words: string) => s.tell(m, chosen(m, s, id), words),
    'size_t count()': (m: Machine, s: Sockets) => s.alive(m).length,
    'bool hasClient(uint32_t id)': (m: Machine, s: Sockets, id: number) => chosen(m, s, id) !== undefined,
    'void cleanupClients(int most = 8)': (m: Machine, s: Sockets, most: number) => {
      // The oldest one has to go when there are too many.
      for (const p of s.alive(m).slice(0, -most || Infinity).slice(0, Math.max(0, s.peers.size - most))) p.line.end(clock(m));
    },
    'void closeAll()': (m: Machine, s: Sockets) => {
      for (const p of s.alive(m)) p.line.end(clock(m));
    },
    'bool availableForWriteAll()': () => 1,
  },
};
const PEER: LibClass = {
  make: {},
  methods: {
    'uint32_t id()': (_m: Machine, p: Peer) => p.id,
    'void text(text words)': (m: Machine, p: Peer, words: string) => p.line.tell(words, false, clock(m)),
    'void binary(const uint8_t* bytes, size_t length)': (m: Machine, p: Peer, bytes: unknown, n: number) => p.line.tell(bytesOf(bytes, n), true, clock(m)),
    'void printf(text pattern, ...)': (m: Machine, p: Peer, pattern: string, ...values: unknown[]) => p.line.tell(format(m, pattern, values), false, clock(m)),
    'void ping()': () => 0,
    'void close()': (m: Machine, p: Peer) => p.line.end(clock(m)),
    'IPAddress remoteIP()': (_m: Machine, p: Peer) => Ip.of(p.line.ip),
    'int status()': (m: Machine, p: Peer) => Number(p.line.open(clock(m))),
    'bool canSend()': () => 1,
  },
};
const EVENTS: LibClass = {
  make: { '(text path)': (_m: Machine, path: string) => new Events(path) },
  methods: {
    'void onConnect(function run)': (_m: Machine, e: Events, run: unknown) => void (e.run = run),
    'void send(text words, const char* name = 0, uint32_t id = 0, uint32_t again = 0)': (m: Machine, e: Events, words: string, name: unknown, id: number, again: number) => e.send(m, words, typeText(m, name), id, again),
    'void send(text words, String name, uint32_t id = 0, uint32_t again = 0)': (m: Machine, e: Events, words: string, name: string, id: number, again: number) => e.send(m, words, name, id, again),
    'size_t count()': (m: Machine, e: Events) => e.alive(m).length,
    'void close()': (m: Machine, e: Events) => {
      for (const one of e.alive(m)) one.socket.close(clock(m));
    },
  },
};
const EVENT_CLIENT: LibClass = {
  make: {},
  methods: {
    'uint32_t lastId()': (_m: Machine, one: Listener) => one.last,
    'void send(text words, const char* name = 0, uint32_t id = 0, uint32_t again = 0)': (m: Machine, one: Listener, words: string, name: unknown, id: number, again: number) => void one.socket.write(clock(m), eventText(words, typeText(m, name), id, again)),
    'void close()': (m: Machine, one: Listener) => one.socket.close(clock(m)),
  },
};
/** Fills in a page name by name. */
const FILLING: LibClass = {
  make: {},
  methods: {
    'bool next_()': (_m: Machine, f: Filling) => {
      f.at += 2;
      // Two percent signs stand for one, there is nobody to ask.
      while (f.pieces[f.at] === '\0') {
        f.pieces[f.at] = '';
        f.at += 2;
      }
      if (f.at < f.pieces.length) return 1;
      f.done();
      return 0;
    },
    'String name_()': (_m: Machine, f: Filling) => f.pieces[f.at]!,
    'void put_(String words)': (_m: Machine, f: Filling, words: string) => void (f.pieces[f.at] = words),
  },
};

export const ASYNC_WEB_SERVER: Library = {
  needs: ['IPAddress.h', 'FS.h'],
  classes: {
    AsyncWebServerResponse: RESPONSE,
    AsyncResponseStream: STREAM,
    AsyncWebParameter: PARAMETER,
    AsyncWebServerRequest: REQUEST,
    AsyncStaticWebHandler: FILES,
    AsyncWebSocketClient: PEER,
    AsyncWebSocket: SOCKETS,
    AsyncEventSourceClient: EVENT_CLIENT,
    AsyncEventSource: EVENTS,
    AsyncWebServer: SERVER,
    NetFilling_: FILLING,
  },
  constants: { ...Object.fromEntries(Object.entries(NUMBERS).map(([name, n]) => [`HTTP_${name}`, n])), HTTP_ANY: ANY, WS_CONTINUATION: 0, WS_TEXT: 1, WS_BINARY: 2, WS_DISCONNECT: 8, WS_PING: 9, WS_PONG: 10, WS_DISCONNECTED: 0, WS_CONNECTED: 1 },
  code: `enum AwsEventType { WS_EVT_CONNECT, WS_EVT_DISCONNECT, WS_EVT_PING, WS_EVT_PONG, WS_EVT_ERROR, WS_EVT_DATA };
struct AwsFrameInfo { uint8_t message_opcode; uint32_t num; uint8_t final; uint8_t masked; uint8_t opcode; uint64_t len; uint64_t index; };
typedef int WebRequestMethodComposite;
void net_fill_(NetFilling_* f, String (*fill)(const String&)) { while (f->next_()) { String name = f->name_(); f->put_(fill(name)); } }
void net_fill_copy_(NetFilling_* f, String (*fill)(String)) { while (f->next_()) f->put_(fill(f->name_())); }`,
  instead: { avr: '', other: 'WiFiS3.h' },
};

/** What came for a program that asks for it itself, in the order in which it came. */
interface News {
  who: number;
  kind: number;
  data: string;
}
const KIND = { disconnected: 1, connected: 2, text: 3, bytes: 4 };
/** WebSockets on a port of their own. The program looks for news with loop(). */
class Talkers {
  readonly port: number;
  run: unknown;
  private readonly lines: (Line | undefined)[] = [];
  private readonly news: { at: number; what: News }[] = [];
  private begun = false;
  constructor(port: number) {
    this.port = port;
  }
  begin(m: Machine): void {
    this.begun = true;
    const add = (at: number, line: Line, kind: number, data: string) => {
      const who = this.lines.indexOf(line);
      if (who >= 0) this.news.push({ at: at + 0.003, what: { who, kind, data } });
    };
    m.world.net.hub(hostOf(m), this.port, {
      open: (line, now) => {
        let place = this.lines.findIndex((l) => !l);
        if (place < 0) place = this.lines.length;
        this.lines[place] = line;
        add(now, line, KIND.connected, line.path);
      },
      hear: (line, data, binary, now) => add(now, line, binary ? KIND.bytes : KIND.text, data),
      shut: (line, now) => add(now, line, KIND.disconnected, ''),
    });
  }
  loop(m: Machine): void {
    takes(m, 100, 15);
    if (!this.begun) return void m.world.note('ws begin', 'webSocket.begin(); yazılmadığı için kimse bağlanamaz.', 'Nobody can connect because webSocket.begin(); is missing.');
    if (!this.news.length || this.news[0]!.at > clock(m)) return;
    const { who, kind, data } = this.news.shift()!.what;
    if (kind === KIND.disconnected) this.lines[who] = undefined;
    tell(m, this.run, who, kind, chars(data, 1), data.length);
  }
  line(m: Machine, who: number): Line | undefined {
    const line = this.lines[who];
    return line?.open(clock(m)) ? line : undefined;
  }
  count(m: Machine): number {
    return this.lines.filter((_, i) => this.line(m, i)).length;
  }
  tell(m: Machine, who: number, data: string, binary = false): number {
    takes(m, 200, 40);
    const line = this.line(m, who);
    line?.tell(data, binary, clock(m));
    return Number(line !== undefined);
  }
  all(m: Machine, data: string, binary = false): number {
    this.lines.forEach((_, i) => this.tell(m, i, data, binary));
    return 1;
  }
}
export const WEB_SOCKETS_SERVER: Library = {
  needs: ['IPAddress.h'],
  classes: {
    WebSocketsServer: {
      make: { '(uint16_t port)': (_m: Machine, port: number) => new Talkers(port), '(uint16_t port, text origin, text protocol = "arduino")': (_m: Machine, port: number) => new Talkers(port) },
      methods: {
        'void begin()': (m: Machine, t: Talkers) => t.begin(m),
        'void loop()': (m: Machine, t: Talkers) => t.loop(m),
        'void onEvent(function run)': (_m: Machine, t: Talkers, run: unknown) => void (t.run = run),
        'bool sendTXT(uint8_t who, text words)': (m: Machine, t: Talkers, who: number, words: string) => t.tell(m, who, words),
        'bool sendTXT(uint8_t who, const char* words, size_t length)': (m: Machine, t: Talkers, who: number, words: unknown, n: number) => t.tell(m, who, bytesOf(words, n)),
        'bool sendTXT(uint8_t who, const uint8_t* words, size_t length)': (m: Machine, t: Talkers, who: number, words: unknown, n: number) => t.tell(m, who, bytesOf(words, n)),
        'bool broadcastTXT(text words)': (m: Machine, t: Talkers, words: string) => t.all(m, words),
        'bool broadcastTXT(const char* words, size_t length)': (m: Machine, t: Talkers, words: unknown, n: number) => t.all(m, bytesOf(words, n)),
        'bool broadcastTXT(const uint8_t* words, size_t length)': (m: Machine, t: Talkers, words: unknown, n: number) => t.all(m, bytesOf(words, n)),
        'bool sendBIN(uint8_t who, const uint8_t* bytes, size_t length)': (m: Machine, t: Talkers, who: number, bytes: unknown, n: number) => t.tell(m, who, bytesOf(bytes, n), true),
        'bool broadcastBIN(const uint8_t* bytes, size_t length)': (m: Machine, t: Talkers, bytes: unknown, n: number) => t.all(m, bytesOf(bytes, n), true),
        'int connectedClients(bool ping = false)': (m: Machine, t: Talkers) => t.count(m),
        'void disconnect(uint8_t who)': (m: Machine, t: Talkers, who: number) => t.line(m, who)?.end(clock(m)),
        'void disconnect()': (m: Machine, t: Talkers) => {
          for (let i = 0; t.count(m) && i < 32; i++) t.line(m, i)?.end(clock(m));
        },
        'IPAddress remoteIP(uint8_t who)': (m: Machine, t: Talkers, who: number) => Ip.of(t.line(m, who)?.ip ?? ''),
      },
    },
  },
  code: 'enum WStype_t { WStype_ERROR, WStype_DISCONNECTED, WStype_CONNECTED, WStype_TEXT, WStype_BIN, WStype_FRAGMENT_TEXT_START, WStype_FRAGMENT_BIN_START, WStype_FRAGMENT, WStype_FRAGMENT_FIN, WStype_PING, WStype_PONG };',
  instead: { avr: '', other: 'WiFiS3.h' },
};
/** What the web server stands on. Programs only include it. */
export const ASYNC_TCP: Library = {};

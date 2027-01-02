import { charsText } from '../compile.ts';
import { putChars, takes } from '../core.ts';
import { log } from '../idf/kit.ts';
import { appOf } from '../idf/mode.ts';
import type { Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { readPairs, Reader, writeMessage } from '../net-http.ts';
import type { Line } from '../net.ts';
import { ONE_WAY, type Server, type Socket } from '../net-way.ts';
import { chars, clock, hostOf, poll, until } from './net-base.ts';
import { bytesOf } from './net-client.ts';

const [OK, FAIL, INVALID_ARG, INVALID_SIZE, NOT_FOUND] = [0, -1, 0x102, 0x104, 0x105];
const BASE = 0xb000;
const [FULL, EXISTS, INVALID_REQ, TRUNC, RESP_HDR, RESP_SEND] = [BASE + 1, BASE + 2, BASE + 3, BASE + 4, BASE + 5, BASE + 6];
/** What one port can send before it has to wait for the other side. */
const AT_ONCE = 5744;
/** Seconds that another visitor waits before the program hears about it. */
const LONG = 3;

const METHODS: Record<string, number> = { DELETE: 0, GET: 1, HEAD: 2, POST: 3, PUT: 4, CONNECT: 5, OPTIONS: 6, TRACE: 7, COPY: 8, LOCK: 9, MKCOL: 10, MOVE: 11, PROPFIND: 12, PROPPATCH: 13, SEARCH: 14, UNLOCK: 15, PATCH: 28 };
const ANY = 0x7fffffff;
/** The fields of httpd_config_t and how HTTPD_DEFAULT_CONFIG() fills them. */
const CONFIG = [
  ['unsigned int task_priority', '5'],
  ['size_t stack_size', '4096'],
  ['int core_id', 'tskNO_AFFINITY'],
  ['uint32_t task_caps', '0'],
  ['size_t max_req_hdr_len', '1024'],
  ['size_t max_uri_len', '512'],
  ['uint16_t server_port', '80'],
  ['uint16_t ctrl_port', '32768'],
  ['uint16_t max_open_sockets', '7'],
  ['uint16_t max_uri_handlers', '8'],
  ['uint16_t max_resp_headers', '8'],
  ['uint16_t backlog_conn', '5'],
  ['bool lru_purge_enable', 'false'],
  ['uint16_t recv_wait_timeout', '5'],
  ['uint16_t send_wait_timeout', '5'],
  ['void *global_user_ctx', 'NULL'],
  ['httpd_free_ctx_fn_t global_user_ctx_free_fn', 'NULL'],
  ['void *global_transport_ctx', 'NULL'],
  ['httpd_free_ctx_fn_t global_transport_ctx_free_fn', 'NULL'],
  ['bool enable_so_linger', 'false'],
  ['int linger_timeout', '0'],
  ['bool keep_alive_enable', 'false'],
  ['int keep_alive_idle', '0'],
  ['int keep_alive_interval', '0'],
  ['int keep_alive_count', '0'],
  ['httpd_open_func_t open_fn', 'NULL'],
  ['httpd_close_func_t close_fn', 'NULL'],
  ['httpd_uri_match_func_t uri_match_fn', 'NULL'],
] as const;
const placeOf = (name: string): number => CONFIG.findIndex(([f]) => f.replace(/^.*\W/, '') === name);

/** What the server says when something is wrong with a question, in the order of httpd_err_code_t. */
const TROUBLES = [
  ['500 Internal Server Error', 'Server has encountered an unexpected error'],
  ['501 Method Not Implemented', 'Server does not support this method'],
  ['505 Version Not Supported', 'HTTP version not supported by server'],
  ['400 Bad Request', 'Bad request syntax'],
  ['401 Unauthorized', 'No permission -- see authorization schemes'],
  ['403 Forbidden', 'Request forbidden -- authorization will not help'],
  ['404 Not Found', 'Nothing matches the given URI'],
  ['405 Method Not Allowed', 'Specified method is invalid for this resource'],
  ['408 Request Timeout', 'Server closed this connection'],
  ['411 Length Required', 'Client must specify Content-Length'],
  ['413 Content Too Large', 'Content is too large'],
  ['414 URI Too Long', 'URI is too long'],
  ['431 Request Header Fields Too Large', 'Header fields are too long'],
] as const;
const ERROR_NAMES = ['500_INTERNAL_SERVER_ERROR', '501_METHOD_NOT_IMPLEMENTED', '505_VERSION_NOT_SUPPORTED', '400_BAD_REQUEST', '401_UNAUTHORIZED', '403_FORBIDDEN', '404_NOT_FOUND', '405_METHOD_NOT_ALLOWED', '408_REQ_TIMEOUT', '411_LENGTH_REQUIRED', '413_CONTENT_TOO_LARGE', '414_URI_TOO_LONG', '431_REQ_HDR_FIELDS_TOO_LARGE'];
const [E_URI, E_HEADERS] = [11, 12];

/** One visitor. It may ask for several things, one after the other. */
class Visit {
  readonly fd: number;
  readonly socket: Socket | undefined;
  readonly line: Line | undefined;
  reader = new Reader(false);
  /** Bytes of the body that the program has read. */
  taken = 0;
  /** Messages over the WebSocket. */
  readonly said: { data: string; kind: number }[] = [];
  /** Second in which it came or asked last. */
  since: number;
  status: unknown = 0;
  type: unknown = 0;
  headers: [name: unknown, value: unknown][] = [];
  /** The answer goes out in pieces, and the first one has left. */
  pieces = false;
  sent = false;
  /** The program answers later, from another task. */
  later = false;
  context: [value: unknown, free: unknown] = [0, 0];

  constructor(fd: number, since: number, socket?: Socket, line?: Line) {
    this.fd = fd;
    this.since = since;
    this.socket = socket;
    this.line = line;
  }
  /** Ready for the next question over the same connection. */
  next(): void {
    this.reader = new Reader(false);
    this.taken = 0;
    this.status = this.type = 0;
    this.headers = [];
    this.pieces = this.sent = this.later = false;
  }
  open(now: number): boolean {
    return this.line ? this.line.open(now) : !!this.socket?.open(now);
  }
}

/** The program is asked to do one of these things next. */
const [STOPPED, ASKED, TOOK, MESSAGE, WORK, CAME, LEFT] = [0, 1, 2, 3, 4, 5, 6];
type Next = [what: number, visit?: Visit | undefined, run?: unknown, value?: unknown];

/** A server as the ESP32 has it in its system: it runs in a task of its own and answers one question after the other. */
class Httpd {
  readonly config: unknown[];
  readonly server: Server;
  /** Each one is an httpd_uri_t. */
  routes: unknown[][] = [];
  readonly failed = new Map<number, unknown>();
  visits: Visit[] = [];
  /** What is to do before the next question. */
  readonly jobs: Next[] = [];
  /** What other tasks gave it to do. */
  readonly works: [work: unknown, arg: unknown][] = [];
  over = false;

  constructor(m: Machine, config: unknown[]) {
    this.config = [...config];
    this.server = m.world.net.listen(hostOf(m), this.of('server_port'));
  }
  of(name: string): number {
    return this.config[placeOf(name)] as number;
  }
  /** The lowest number that is free. The numbers of connections start at 51 here, as they do on the chip. */
  seat(now: number, socket?: Socket, line?: Line): Visit {
    let fd = 51;
    while (this.visits.some((v) => v.fd === fd)) fd++;
    const visit = new Visit(fd, now, socket, line);
    this.visits.push(visit);
    if (this.config[placeOf('open_fn')]) this.jobs.push([CAME, visit]);
    return visit;
  }
  leave(visit: Visit, now: number): void {
    visit.socket?.close(now);
    visit.line?.end(now);
    if (!this.visits.includes(visit)) return;
    this.visits = this.visits.filter((v) => v !== visit);
    if (this.config[placeOf('close_fn')]) this.jobs.push([LEFT, visit]);
  }
  stop(m: Machine): void {
    const now = clock(m);
    this.over = true;
    for (const v of this.visits) this.leave(v, now);
    m.world.net.deaf(this.server, now);
    for (const r of this.routes) this.unhub(m, r);
  }
  /** The place at which WebSockets for this address arrive. */
  private readonly hubs = new Map<unknown[], Parameters<Machine['world']['net']['noHub']>[1]>();
  unhub(m: Machine, route: unknown[]): void {
    const hub = this.hubs.get(route);
    if (hub) m.world.net.noHub(hostOf(m), hub);
    this.hubs.delete(route);
  }
  hub(m: Machine, route: unknown[]): void {
    const seats = new Map<Line, Visit>();
    const hub = {
      path: charsText(m, route[0]),
      open: (line: Line, now: number) => {
        const visit = this.seat(now, undefined, line);
        seats.set(line, visit);
        this.jobs.push([TOOK, visit, route]);
      },
      hear: (line: Line, data: string, binary: boolean) => {
        const visit = seats.get(line);
        visit?.said.push({ data, kind: binary ? 2 : 1 });
        if (visit) this.jobs.push([MESSAGE, visit, route]);
      },
      shut: (line: Line, now: number) => {
        const visit = seats.get(line);
        if (!visit) return;
        // Programs that look at the signals themselves hear of it.
        if (route[5]) {
          visit.said.push({ data: '\x03\xe8', kind: 8 });
          this.jobs.push([MESSAGE, visit, route]);
        }
        this.leave(visit, now);
      },
    };
    this.hubs.set(route, hub);
    m.world.net.hub(hostOf(m), this.server.port, hub);
  }

  /** What is to do now. Undefined: nothing. */
  look(now: number): Next | undefined {
    if (this.over) return [STOPPED];
    const job = this.jobs.shift();
    if (job) return job;
    for (;;) {
      const full = this.visits.length >= this.of('max_open_sockets');
      if (!this.server.any(now) || (full && !this.of('lru_purge_enable'))) break;
      if (full) this.leave([...this.visits].sort((a, b) => a.since - b.since)[0]!, now);
      this.seat(now, this.server.accept(now));
    }
    for (const visit of this.visits) {
      const { socket, reader } = visit;
      if (!socket || visit.later) continue;
      reader.add(socket.read(now));
      if (reader.first !== undefined) {
        visit.since = now;
        return [ASKED, visit];
      }
      if (socket.over(now)) this.leave(visit, now);
    }
    return this.jobs.shift();
  }
}

const textOf = (m: Machine, v: unknown): string => (v ? charsText(m, v) : '');
const serverOf = (v: unknown): Httpd | undefined => (v instanceof Ref && v.at[v.i] instanceof Httpd ? (v.at[v.i] as Httpd) : undefined);
/** The fields of httpd_req_t: handle, method, uri, content_len, aux, user_ctx, sess_ctx, free_ctx. */
const fieldsOf = (r: unknown): unknown[] => (r as Ref).at[(r as Ref).i] as unknown[];
const visitOf = (r: unknown): Visit | undefined => {
  const aux = r instanceof Ref ? fieldsOf(r)[4] : undefined;
  return aux instanceof Ref ? (aux.at[0] as Visit) : undefined;
};
const set = (r: unknown, change: (v: Visit) => number | void): number => {
  const v = visitOf(r);
  return v ? (change(v) ?? OK) : INVALID_ARG;
};
const query = (v: Visit): string | undefined => /^\S+ [^\s?]*\?([^\s#]*)/.exec(v.reader.first ?? '')?.[1];

function start(m: Machine, to: Ref, config: Ref): number {
  takes(m, 2000, 900);
  const list = config.at[config.i] as unknown[];
  const port = list[placeOf('server_port')] as number;
  if (hostOf(m).servers.has(port)) {
    m.world.note(
      `httpd port ${port}`,
      `${port} numaralı kapıda zaten bir sunucu var, bu yüzden httpd_start hata verdi. İkinci sunucuya başka bir kapı ver: config.server_port = ${port + 1}; config.ctrl_port += 1;`,
      `There is a server at port ${port} already, so httpd_start gave an error. Give the second server another port: config.server_port = ${port + 1}; config.ctrl_port += 1;`,
    );
    return FAIL;
  }
  to.at[to.i] = new Ref([new Httpd(m, list)], 0);
  return OK;
}

function register(m: Machine, handle: unknown, uri: Ref): number {
  takes(m, 100, 20);
  const s = serverOf(handle);
  if (!s || !uri) return INVALID_ARG;
  const route = [...(uri.at[uri.i] as unknown[])];
  const path = textOf(m, route[0]);
  if (s.routes.some((r) => textOf(m, r[0]) === path && r[1] === route[1])) return log(m, 2, 'httpd_uri', `httpd_register_uri_handler: handler ${path} with method ${route[1]} already registered`), EXISTS;
  const most = s.of('max_uri_handlers');
  if (s.routes.length >= most) {
    m.world.note(
      'httpd full',
      `Sunucu en çok ${most} adres alır, "${path}" bu yüzden eklenmedi. httpd_start satırından önce config.max_uri_handlers = 16; yaz.`,
      `The server takes at most ${most} addresses, so "${path}" was not added. Write config.max_uri_handlers = 16; before httpd_start.`,
    );
    log(m, 2, 'httpd_uri', 'httpd_register_uri_handler: no slots left for registering handler');
    return FULL;
  }
  const set = appOf(m)?.set;
  if (route[4] && set && !set['CONFIG_HTTPD_WS_SUPPORT']) m.world.note('httpd ws', 'Gerçek ESP-IDF projesinde WebSocket kapalı gelir ve .is_websocket satırı derlenmez. sdkconfig.defaults dosyasına CONFIG_HTTPD_WS_SUPPORT=y yaz.', 'In a real project of ESP-IDF WebSocket is off, and the line with .is_websocket does not compile. Write CONFIG_HTTPD_WS_SUPPORT=y into sdkconfig.defaults.');
  s.routes.push(route);
  if (route[4]) s.hub(m, route);
  return OK;
}
const unregister = (m: Machine, handle: unknown, uri: unknown, method?: number): number => {
  const s = serverOf(handle);
  if (!s) return INVALID_ARG;
  const path = textOf(m, uri);
  const gone = s.routes.filter((r) => textOf(m, r[0]) === path && (method === undefined || r[1] === method));
  for (const r of gone) s.unhub(m, r);
  s.routes = s.routes.filter((r) => !gone.includes(r));
  if (!gone.length) log(m, 2, 'httpd_uri', method === undefined ? `httpd_unregister_uri: no handler found for URI ${path}` : `httpd_unregister_uri_handler: handler ${path} with method ${method} not found`);
  return gone.length ? OK : NOT_FOUND;
};

/** Waits for the next thing to do and writes it into the request. */
function next(m: Machine, handle: unknown, r: Ref, u: Ref): number {
  const s = serverOf(handle)!;
  return poll(m, () => {
    const now = clock(m);
    const job = s.look(now);
    if (!job) return undefined;
    const [what, visit, run] = job;
    if (what === WORK || !visit) return what;
    const f = fieldsOf(r);
    const letters = f[2] as number[];
    letters.fill(0);
    Object.assign(f, { 0: handle, 1: what === TOOK ? METHODS.GET! : 0, 3: 0, 4: new Ref([visit], 0), 5: 0, 6: visit.context[0], 7: visit.context[1], 8: 0 });
    if (what === ASKED) {
      const [method = '', address = ''] = visit.reader.first!.split(' ');
      f[1] = METHODS[method.toUpperCase()] ?? METHODS.GET!;
      f[3] = Number(visit.reader.header('Content-Length') ?? 0) || 0;
      for (let i = 0; i < Math.min(address.length, letters.length - 1); i++) letters[i] = address.charCodeAt(i);
      m.time += 900;
      if (address.length > letters.length - 1) return 100 + E_URI;
      if (visit.reader.headers.reduce((n, [k, v]) => n + k.length + v.length + 4, 0) > s.of('max_req_hdr_len')) return 100 + E_HEADERS;
    } else if (run) {
      const route = run as unknown[];
      f[5] = route[3];
      (u.at[u.i] as unknown[]).splice(0, route.length, ...route);
    }
    return what;
  });
}

/** After the function of the program. */
function done(m: Machine, handle: unknown, r: Ref, error: number): void {
  const [s, visit] = [serverOf(handle)!, visitOf(r)];
  if (!visit) return;
  const f = fieldsOf(r);
  visit.context = [f[6], f[7]];
  const now = clock(m);
  if (visit.later) return;
  if (error !== OK) return s.leave(visit, now);
  if (!visit.socket) return;
  if (!visit.sent) {
    const path = String.fromCharCode(...(f[2] as number[]).filter(Boolean));
    m.world.note(
      `httpd silent ${path}`,
      `"${path}" için çalışan fonksiyon cevap göndermedi, bu yüzden sayfa açılmaz. Sonuna httpd_resp_send(req, ...); ekle.`,
      `The function for "${path}" sent no answer, so the page does not open. Add httpd_resp_send(req, ...); at its end.`,
    );
  } else if (visit.pieces) {
    m.world.note('httpd pieces', 'Parça parça gönderilen cevabın sonu söylenmedi, bu yüzden sayfa bitmiş sayılmaz. En sona httpd_resp_send_chunk(req, NULL, 0); ekle.', 'The end of an answer in pieces was not told, so the page does not count as complete. Add httpd_resp_send_chunk(req, NULL, 0); at the very end.');
  }
  // A body that the program did not want is thrown away.
  if (visit.reader.done) visit.next();
  else s.leave(visit, now);
}

/** Sends bytes, and waits as long as the radio is still busy with those before them. */
function out(m: Machine, r: unknown, bytes: string, good: number = OK): number {
  const visit = visitOf(r);
  if (!visit?.socket) return INVALID_ARG;
  const s = serverOf(fieldsOf(r)[0]);
  const { socket } = visit;
  const now = clock(m);
  if (!socket.open(now) || socket.over(now)) return RESP_SEND;
  takes(m, 500, 120 + bytes.length * 0.05);
  socket.write(now, bytes);
  const waits = s?.server.any(now - LONG) || s?.visits.some((v) => v !== visit && !v.later && v.socket && v.socket.available(now) > 0 && now - v.since > LONG);
  if (waits && now - visit.since > LONG)
    m.world.note(
      'httpd busy',
      'Bu sunucu aynı anda tek bir isteğe cevap verir. Görüntü yayını bitmeden öteki sayfalar açılmaz. Yayın için ikinci bir sunucu başlat: config.server_port += 1; config.ctrl_port += 1;',
      'This server answers one request at a time. Other pages do not open before the stream ends. Start a second server for the stream: config.server_port += 1; config.ctrl_port += 1;',
    );
  const free = socket.other.arrives - ONE_WAY - AT_ONCE * 1e-6;
  return free > clock(m) ? until(m, free, () => (socket.open(clock(m)) ? good : RESP_SEND)) : good;
}
function head(m: Machine, v: Visit, length: readonly [string, string]): string {
  v.sent = true;
  return writeMessage(`HTTP/1.1 ${textOf(m, v.status) || '200 OK'}`, [['Content-Type', textOf(m, v.type) || 'text/html'], length, ...v.headers.map(([k, x]) => [textOf(m, k), textOf(m, x)] as const)]);
}
const bodyOf = (m: Machine, buf: unknown, n: number): string => (!buf ? '' : n < 0 ? charsText(m, buf) : bytesOf(buf, n));
function send(m: Machine, r: unknown, buf: unknown, n: number): number {
  const v = visitOf(r);
  if (!v) return INVALID_REQ;
  if (v.sent) m.world.note('httpd twice', 'Bir isteğe birden çok cevap gönderildi. Tarayıcı yalnız ilkini gösterir: httpd_resp_send bir kez çalışsın.', 'A request got more than one answer. The browser shows only the first: let httpd_resp_send run once.');
  const body = bodyOf(m, buf, n);
  return out(m, r, head(m, v, ['Content-Length', String(body.length)]) + body);
}
function sendPiece(m: Machine, r: unknown, buf: unknown, n: number): number {
  const v = visitOf(r);
  if (!v) return INVALID_REQ;
  const body = bodyOf(m, buf, n);
  const first = v.sent ? '' : head(m, v, ['Transfer-Encoding', 'chunked']);
  v.pieces = body.length > 0;
  return out(m, r, `${first}${body.length.toString(16)}\r\n${body}\r\n`);
}
function sendError(m: Machine, r: unknown, code: number, words: unknown): number {
  const v = visitOf(r);
  const trouble = TROUBLES[code];
  if (!v || !trouble) return INVALID_REQ;
  [v.status, v.type] = [chars(trouble[0]), 0];
  const body = words ? charsText(m, words) : trouble[1];
  log(m, 2, 'httpd_txrx', `httpd_resp_send_err: ${trouble[0]} - ${body}`);
  return out(m, r, head(m, v, ['Content-Length', String(body.length)]) + body);
}

/** Writes words into a place of the program. Gives the error for words that are too long. */
const fill = (m: Machine, to: unknown, words: string, room: number): number => {
  takes(m, 50, 8);
  putChars(m, to, words, room);
  return words.length >= room ? TRUNC : OK;
};
function read(m: Machine, r: unknown, to: Ref, room: number): number {
  const [s, v] = [serverOf(fieldsOf(r)[0]), visitOf(r)];
  if (!s || !v?.socket) return -2;
  const { socket } = v;
  const length = fieldsOf(r)[3] as number;
  const end = clock(m) + s.of('recv_wait_timeout');
  const look = (): number | undefined => {
    const now = clock(m);
    v.reader.add(socket.read(now));
    const list = v.reader.body.slice(v.taken, v.taken + room);
    if (!list && v.taken < length && !socket.over(now)) return now >= end ? -3 : undefined;
    v.taken += list.length;
    for (let i = 0; i < list.length; i++) to.at[to.i + i] = list.charCodeAt(i);
    m.time += list.length * 0.02;
    return list.length;
  };
  takes(m, 100, 20);
  const now = look();
  if (now !== undefined) return now;
  return poll(m, look);
}

/** httpd_ws_frame_t: final, fragmented, type, payload, len. */
function hear(m: Machine, r: unknown, packet: Ref, room: number): number {
  const visit = visitOf(r);
  if (!visit?.line) return INVALID_ARG;
  const said = visit.said[0];
  if (!said) return FAIL;
  takes(m, 100, 30);
  const f = packet.at[packet.i] as unknown[];
  [f[0], f[1], f[2], f[4]] = [1, 0, said.kind, said.data.length];
  // The first call only asks how long it is.
  if (!room) return OK;
  if (room < said.data.length) return INVALID_SIZE;
  const to = f[3];
  if (!(to instanceof Ref)) return INVALID_ARG;
  for (let i = 0; i < said.data.length; i++) to.at[to.i + i] = said.data.charCodeAt(i);
  visit.said.shift();
  return OK;
}
function say(m: Machine, visit: Visit | undefined, packet: Ref): number {
  if (!visit?.line || !packet) return INVALID_ARG;
  const now = clock(m);
  if (!visit.line.open(now)) return FAIL;
  takes(m, 200, 60);
  const [, , kind, payload, n] = packet.at[packet.i] as [number, number, number, unknown, number];
  if (kind === 8) visit.line.end(now);
  else if (kind === 1 || kind === 2) visit.line.tell(payload ? bytesOf(payload, n) : '', kind === 2, now);
  return OK;
}
const seatOf = (handle: unknown, fd: number): Visit | undefined => serverOf(handle)?.visits.find((v) => v.fd === fd);

/** `/files/*` and `/a/?`: a star takes the rest, a question mark makes the letter before it a choice. */
function wild(like: string, path: string): boolean {
  const star = like.endsWith('*');
  let plain = star ? like.slice(0, -1) : like;
  if (!plain.endsWith('?')) return star ? path.startsWith(plain) : path === plain;
  plain = plain.slice(0, -1);
  const short = plain.slice(0, -1);
  return path === short || (star ? path.startsWith(plain) : path === plain);
}

/** The web server of Espressif. The camera examples for the ESP32 use it. */
export const ESP_HTTP_SERVER: Library = {
  needs: ['esp_err.h'],
  instead: { avr: '', esp8266: 'ESP8266WebServer.h', rp2040: 'WebServer.h', other: '' },
  constants: {
    ...Object.fromEntries(Object.entries(METHODS).map(([name, n]) => [`HTTP_${name}`, n])),
    HTTP_ANY: ANY,
    HTTPD_RESP_USE_STRLEN: -1,
    HTTPD_SOCK_ERR_FAIL: -1,
    HTTPD_SOCK_ERR_INVALID: -2,
    HTTPD_SOCK_ERR_TIMEOUT: -3,
    CONFIG_HTTPD_WS_SUPPORT: 1,
    ESP_HTTPD_DEF_CTRL_PORT: 32768,
  },
  // The words such as HTTPD_200 are macros, which a program has to see too: idf/macros.ts.
  code: `typedef void *httpd_handle_t; typedef int httpd_method_t; typedef int http_method;
typedef void (*httpd_free_ctx_fn_t)(void *ctx);
typedef esp_err_t (*httpd_open_func_t)(httpd_handle_t hd, int sockfd);
typedef void (*httpd_close_func_t)(httpd_handle_t hd, int sockfd);
typedef bool (*httpd_uri_match_func_t)(const char *reference_uri, const char *uri_to_match, size_t match_upto);
typedef void (*httpd_work_fn_t)(void *arg);
enum httpd_err_code_t { ${ERROR_NAMES.map((n) => `HTTPD_${n}`).join(', ')}, HTTPD_ERR_CODE_MAX };
enum httpd_ws_type_t { HTTPD_WS_TYPE_CONTINUE = 0, HTTPD_WS_TYPE_TEXT = 1, HTTPD_WS_TYPE_BINARY = 2, HTTPD_WS_TYPE_CLOSE = 8, HTTPD_WS_TYPE_PING = 9, HTTPD_WS_TYPE_PONG = 10 };
enum httpd_ws_client_info_t { HTTPD_WS_CLIENT_INVALID = 0, HTTPD_WS_CLIENT_HTTP = 1, HTTPD_WS_CLIENT_WEBSOCKET = 2 };
struct httpd_ws_frame_t { bool final; bool fragmented; httpd_ws_type_t type; uint8_t *payload; size_t len; };
struct httpd_config_t { ${CONFIG.map(([f]) => `${f};`).join(' ')} };
httpd_config_t HTTPD_DEFAULT_CONFIG() { httpd_config_t c = { ${CONFIG.map(([, v]) => v).join(', ')} }; return c; }
struct httpd_req_t { httpd_handle_t handle; int method; char uri[513]; size_t content_len; void *aux; void *user_ctx; void *sess_ctx; httpd_free_ctx_fn_t free_ctx; bool ignore_sess_ctx_changes; };
struct httpd_uri_t { const char *uri; httpd_method_t method; esp_err_t (*handler)(httpd_req_t *r); void *user_ctx; bool is_websocket; bool handle_ws_control_frames; const char *supported_subprotocol; };
typedef esp_err_t (*httpd_err_handler_func_t)(httpd_req_t *req, httpd_err_code_t error);
bool httpd_uri_match_wildcard(const char *uri_template, const char *uri_to_match, size_t match_upto) { return __httpd_wild(uri_template, uri_to_match, match_upto); }
esp_err_t __httpd_fail(httpd_req_t *r, httpd_err_code_t code) {
  httpd_err_handler_func_t run = __httpd_on(r->handle, code);
  if (run) return run(r, code);
  httpd_resp_send_err(r, code, NULL);
  return ESP_FAIL;
}
esp_err_t __httpd_route(httpd_req_t *r, httpd_uri_t *u) {
  httpd_uri_match_func_t match = __httpd_matcher(r->handle);
  size_t n = __httpd_path(r->uri);
  bool there = false;
  for (int i = 0; __httpd_uri(r->handle, i, u); i++) {
    if (match ? !match(u->uri, r->uri, n) : !__httpd_same(u->uri, r->uri, n)) continue;
    there = true;
    if (!__httpd_takes(u->method, r->method)) continue;
    r->user_ctx = u->user_ctx;
    if (u->handler(r) == ESP_OK) return ESP_OK;
    __httpd_says(r->method, NULL);
    return ESP_FAIL;
  }
  __httpd_says(there ? r->method : -1, r->uri);
  return __httpd_fail(r, there ? HTTPD_405_METHOD_NOT_ALLOWED : HTTPD_404_NOT_FOUND);
}
void __httpd_run(void *s) {
  httpd_req_t r;
  httpd_uri_t u;
  while (true) {
    int what = __httpd_next(s, &r, &u);
    if (what == ${STOPPED}) break;
    if (what == ${ASKED}) __httpd_done(s, &r, __httpd_route(&r, &u));
    else if (what == ${TOOK} || what == ${MESSAGE}) { esp_err_t e = u.handler(&r); if (what == ${MESSAGE}) __httpd_heard(&r); __httpd_done(s, &r, e); }
    else if (what == ${WORK}) { httpd_work_fn_t work = __httpd_work(s); work(__httpd_arg(s)); }
    else if (what == ${CAME}) { httpd_open_func_t run = __httpd_opener(s); if (run(s, httpd_req_to_sockfd(&r)) != ESP_OK) httpd_sess_trigger_close(s, httpd_req_to_sockfd(&r)); }
    else if (what == ${LEFT}) { httpd_close_func_t run = __httpd_closer(s); run(s, httpd_req_to_sockfd(&r)); }
    else __httpd_done(s, &r, __httpd_fail(&r, (httpd_err_code_t)(what - 100)));
  }
  vTaskDelete(NULL);
}
esp_err_t httpd_start(httpd_handle_t *handle, const httpd_config_t *config) {
  esp_err_t e = __httpd_start(handle, config);
  if (e != ESP_OK) return e;
  if (xTaskCreatePinnedToCore(__httpd_run, "httpd", config->stack_size, *handle, config->task_priority, NULL, config->core_id) != pdPASS) return ESP_ERR_HTTPD_TASK;
  return ESP_OK;
}
esp_err_t httpd_resp_send_404(httpd_req_t *r) { return httpd_resp_send_err(r, HTTPD_404_NOT_FOUND, NULL); }
esp_err_t httpd_resp_send_408(httpd_req_t *r) { return httpd_resp_send_err(r, HTTPD_408_REQ_TIMEOUT, NULL); }
esp_err_t httpd_resp_send_500(httpd_req_t *r) { return httpd_resp_send_err(r, HTTPD_500_INTERNAL_SERVER_ERROR, NULL); }`,
  functions: {
    'esp_err_t __httpd_start(void** handle, const httpd_config_t* config)': start,
    'esp_err_t httpd_stop(httpd_handle_t handle)': (m: Machine, h: unknown) => {
      const s = serverOf(h);
      if (!s || s.over) return INVALID_ARG;
      s.stop(m);
      return OK;
    },
    // What the log of ESP-IDF says about a question that nobody answers.
    'void __httpd_says(int method, const char* uri)': (m: Machine, method: number, uri: unknown) => log(m, 2, 'httpd_uri', `httpd_uri: ${!(uri instanceof Ref) ? 'uri handler execution failed' : method < 0 ? `URI '${charsText(m, uri)}' not found` : `Method '${method}' not allowed for URI '${charsText(m, uri)}'`}`),
    'int __httpd_next(void* s, httpd_req_t* r, httpd_uri_t* u)': next,
    'void __httpd_done(void* s, httpd_req_t* r, int error)': done,
    'void __httpd_heard(httpd_req_t* r)': (_m: Machine, r: unknown) => {
      // A message that the program did not read is gone when its function ends.
      const v = visitOf(r);
      if (v && v.said.length > (serverOf(fieldsOf(r)[0])?.jobs.filter(([what, who]) => what === MESSAGE && who === v).length ?? 0)) v.said.shift();
    },
    'httpd_err_handler_func_t __httpd_on(void* s, int code)': (_m: Machine, s: unknown, code: number) => serverOf(s)?.failed.get(code) ?? 0,
    'httpd_uri_match_func_t __httpd_matcher(void* s)': (_m: Machine, s: unknown) => serverOf(s)?.config[placeOf('uri_match_fn')] ?? 0,
    'httpd_open_func_t __httpd_opener(void* s)': (_m: Machine, s: unknown) => serverOf(s)?.config[placeOf('open_fn')] ?? 0,
    'httpd_close_func_t __httpd_closer(void* s)': (_m: Machine, s: unknown) => serverOf(s)?.config[placeOf('close_fn')] ?? 0,
    'httpd_work_fn_t __httpd_work(void* s)': (_m: Machine, s: unknown) => serverOf(s)!.works[0]![0],
    'void* __httpd_arg(void* s)': (_m: Machine, s: unknown) => serverOf(s)!.works.shift()![1],
    'bool __httpd_uri(void* s, int i, httpd_uri_t* u)': (_m: Machine, s: unknown, i: number, u: Ref) => {
      const route = serverOf(s)?.routes[i];
      if (!route) return 0;
      (u.at[u.i] as unknown[]).splice(0, route.length, ...route);
      return 1;
    },
    'size_t __httpd_path(const char* uri)': (m: Machine, uri: unknown) => charsText(m, uri).replace(/[?#].*$/s, '').length,
    'bool __httpd_same(const char* like, const char* uri, size_t n)': (m: Machine, like: unknown, uri: unknown, n: number) => Number(charsText(m, like) === charsText(m, uri).slice(0, n)),
    'bool __httpd_wild(const char* like, const char* uri, size_t n)': (m: Machine, like: unknown, uri: unknown, n: number) => Number(wild(charsText(m, like), charsText(m, uri).slice(0, n))),
    'bool __httpd_takes(int method, int asked)': (_m: Machine, method: number, asked: number) => Number(method === ANY || method === 255 || method === asked),

    'esp_err_t httpd_register_uri_handler(httpd_handle_t handle, const httpd_uri_t* uri)': register,
    'esp_err_t httpd_unregister_uri_handler(httpd_handle_t handle, const char* uri, int method)': unregister,
    'esp_err_t httpd_unregister_uri(httpd_handle_t handle, const char* uri)': unregister,
    'esp_err_t httpd_register_err_handler(httpd_handle_t handle, int error, httpd_err_handler_func_t run)': (_m: Machine, h: unknown, code: number, run: unknown) => {
      const s = serverOf(h);
      if (!s || !TROUBLES[code]) return INVALID_ARG;
      s.failed.set(code, run);
      return OK;
    },
    'void* httpd_get_global_user_ctx(httpd_handle_t handle)': (_m: Machine, h: unknown) => serverOf(h)?.config[placeOf('global_user_ctx')] ?? 0,
    'esp_err_t httpd_queue_work(httpd_handle_t handle, httpd_work_fn_t work, void* arg)': (_m: Machine, h: unknown, work: unknown, arg: unknown) => {
      const s = serverOf(h);
      if (!s || s.over || !work) return INVALID_ARG;
      s.works.push([work, arg]);
      s.jobs.push([WORK]);
      return OK;
    },

    'esp_err_t httpd_resp_set_status(httpd_req_t* r, const char* status)': (_m: Machine, r: unknown, words: unknown) => set(r, (v) => void (v.status = words)),
    'esp_err_t httpd_resp_set_type(httpd_req_t* r, const char* type)': (_m: Machine, r: unknown, words: unknown) => set(r, (v) => void (v.type = words)),
    'esp_err_t httpd_resp_set_hdr(httpd_req_t* r, const char* field, const char* value)': (_m: Machine, r: unknown, name: unknown, value: unknown) => {
      const s = serverOf(fieldsOf(r)[0]);
      return set(r, (v) => (v.headers.length >= (s?.of('max_resp_headers') ?? 8) ? RESP_HDR : void v.headers.push([name, value])));
    },
    'esp_err_t httpd_resp_send(httpd_req_t* r, const char* buf, ssize_t length)': send,
    'esp_err_t httpd_resp_sendstr(httpd_req_t* r, const char* text)': (m: Machine, r: unknown, text: unknown) => send(m, r, text, -1),
    'esp_err_t httpd_resp_send_chunk(httpd_req_t* r, const char* buf, ssize_t length)': sendPiece,
    'esp_err_t httpd_resp_sendstr_chunk(httpd_req_t* r, const char* text)': (m: Machine, r: unknown, text: unknown) => sendPiece(m, r, text, -1),
    'esp_err_t httpd_resp_send_err(httpd_req_t* r, int error, const char* words)': sendError,
    'esp_err_t httpd_resp_send_custom_err(httpd_req_t* r, const char* status, const char* words)': (m: Machine, r: unknown, status: unknown, words: unknown) => {
      const v = visitOf(r);
      if (!v) return INVALID_REQ;
      [v.status, v.type] = [status, 0];
      return send(m, r, words, -1);
    },
    'int httpd_send(httpd_req_t* r, const char* buf, size_t length)': (m: Machine, r: unknown, buf: unknown, n: number) => {
      const v = visitOf(r);
      if (v) v.sent = true;
      return out(m, r, bytesOf(buf, n), n);
    },

    'int httpd_req_recv(httpd_req_t* r, char* buf, size_t length)': read,
    'size_t httpd_req_get_hdr_value_len(httpd_req_t* r, const char* field)': (m: Machine, r: unknown, name: unknown) => visitOf(r)?.reader.header(charsText(m, name))?.length ?? 0,
    'esp_err_t httpd_req_get_hdr_value_str(httpd_req_t* r, const char* field, char* value, size_t room)': (m: Machine, r: unknown, name: unknown, to: unknown, room: number) => {
      const words = visitOf(r)?.reader.header(charsText(m, name));
      return words === undefined ? NOT_FOUND : fill(m, to, words, room);
    },
    'size_t httpd_req_get_url_query_len(httpd_req_t* r)': (_m: Machine, r: unknown) => {
      const v = visitOf(r);
      return (v && query(v)?.length) ?? 0;
    },
    'esp_err_t httpd_req_get_url_query_str(httpd_req_t* r, char* buf, size_t room)': (m: Machine, r: unknown, to: unknown, room: number) => {
      const v = visitOf(r);
      const words = v && query(v);
      return words ? fill(m, to, words, room) : NOT_FOUND;
    },
    'esp_err_t httpd_query_key_value(const char* query, const char* key, char* value, size_t room)': (m: Machine, from: unknown, key: unknown, to: unknown, room: number) => {
      const name = charsText(m, key).toLowerCase();
      // The signs with % stay as they are: that is the work of the program.
      const part = charsText(m, from)
        .split('&')
        .find((p) => p.slice(0, Math.max(0, p.indexOf('='))).toLowerCase() === name);
      return part === undefined ? NOT_FOUND : fill(m, to, part.slice(part.indexOf('=') + 1), room);
    },
    'esp_err_t httpd_req_get_cookie_val(httpd_req_t* r, const char* name, char* value, size_t* room)': (m: Machine, r: unknown, name: unknown, to: unknown, room: Ref) => {
      const all = readPairs((visitOf(r)?.reader.header('Cookie') ?? '').replace(/;\s*/g, '&'));
      const words = all.find(([k]) => k === charsText(m, name))?.[1];
      if (words === undefined) return NOT_FOUND;
      const had = room.at[room.i] as number;
      room.at[room.i] = words.length;
      return fill(m, to, words, had);
    },
    'int httpd_req_to_sockfd(httpd_req_t* r)': (_m: Machine, r: unknown) => visitOf(r)?.fd ?? -1,
    'esp_err_t httpd_req_async_handler_begin(httpd_req_t* r, httpd_req_t** out)': (_m: Machine, r: unknown, to: Ref) => {
      const v = visitOf(r);
      if (!v) return INVALID_ARG;
      v.later = true;
      const f = fieldsOf(r);
      to.at[to.i] = new Ref([f.map((x) => (Array.isArray(x) ? [...x] : x))], 0);
      return OK;
    },
    'esp_err_t httpd_req_async_handler_complete(httpd_req_t* r)': (m: Machine, r: Ref) => {
      const v = visitOf(r);
      if (!v) return INVALID_ARG;
      v.later = false;
      done(m, fieldsOf(r)[0], r, OK);
      return OK;
    },
    'void* httpd_sess_get_ctx(httpd_handle_t handle, int fd)': (_m: Machine, h: unknown, fd: number) => seatOf(h, fd)?.context[0] ?? 0,
    'void httpd_sess_set_ctx(httpd_handle_t handle, int fd, void* ctx, httpd_free_ctx_fn_t free)': (_m: Machine, h: unknown, fd: number, value: unknown, free: unknown) => {
      const v = seatOf(h, fd);
      if (v) v.context = [value, free];
    },
    'esp_err_t httpd_sess_trigger_close(httpd_handle_t handle, int fd)': (m: Machine, h: unknown, fd: number) => {
      const v = seatOf(h, fd);
      if (!v) return NOT_FOUND;
      serverOf(h)!.leave(v, clock(m));
      return OK;
    },
    'esp_err_t httpd_get_client_list(httpd_handle_t handle, size_t* count, int* fds)': (_m: Machine, h: unknown, count: Ref, to: Ref) => {
      const s = serverOf(h);
      if (!s) return INVALID_ARG;
      if ((count.at[count.i] as number) < s.visits.length) return INVALID_ARG;
      count.at[count.i] = s.visits.length;
      s.visits.forEach((v, i) => (to.at[to.i + i] = v.fd));
      return OK;
    },

    'esp_err_t httpd_ws_recv_frame(httpd_req_t* r, httpd_ws_frame_t* frame, size_t room)': hear,
    'esp_err_t httpd_ws_send_frame(httpd_req_t* r, httpd_ws_frame_t* frame)': (m: Machine, r: unknown, packet: Ref) => say(m, visitOf(r), packet),
    'esp_err_t httpd_ws_send_frame_async(httpd_handle_t handle, int fd, httpd_ws_frame_t* frame)': (m: Machine, h: unknown, fd: number, packet: Ref) => say(m, seatOf(h, fd), packet),
    'esp_err_t httpd_ws_send_data(httpd_handle_t handle, int fd, httpd_ws_frame_t* frame)': (m: Machine, h: unknown, fd: number, packet: Ref) => say(m, seatOf(h, fd), packet),
    'httpd_ws_client_info_t httpd_ws_get_fd_info(httpd_handle_t handle, int fd)': (_m: Machine, h: unknown, fd: number) => {
      const v = seatOf(h, fd);
      return !v ? 0 : v.line ? 2 : 1;
    },
  },
};

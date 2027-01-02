import { charsText } from '../compile.ts';
import { putChars, takes } from '../core.ts';
import { chars, clock, hostOf } from '../libraries/net-base.ts';
import { basic } from '../libraries/net-web.ts';
import { bytesInto, bytesOf } from '../libraries/radio-bytes.ts';
import type { Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { Reader } from '../net-http.ts';
import type { Lock } from '../net.ts';
import type { Type } from '../types.ts';
import { clears, dial, due, hangUp, settled, type Call, type Fault } from './dial.ts';
import { whyNumber } from './errno.ts';
import { heeds, post } from './event.ts';
import { fields, log, put } from './kit.ts';
import { ERRORS } from './mode.ts';
import { forgotten, hold, till } from './online.ts';

/** esp_http_client.h: asks web servers. The steps are those of the real one, so its events come in the same order. */

const TAG = 'HTTP_CLIENT';
const BASE = chars('ESP_HTTP_CLIENT_EVENT');
const { ESP_OK: OK, ESP_FAIL: FAIL, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_NOT_SUPPORTED: ALIEN, ESP_ERR_HTTP_CONNECT: NO_WAY, ESP_ERR_HTTP_CONNECTING: ON_THE_WAY, ESP_ERR_HTTP_WRITE_DATA: UNSENT, ESP_ERR_HTTP_MAX_REDIRECT: ROUND } = ERRORS;
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'NOTIFY', 'SUBSCRIBE', 'UNSUBSCRIBE', 'OPTIONS', 'COPY', 'MOVE', 'LOCK', 'UNLOCK', 'PROPFIND', 'PROPPATCH', 'MKCOL', 'REPORT'];
const [ERROR, CONNECTED, SENT, HEADER, DATA, FINISH, GONE, REDIRECT] = [0, 1, 2, 3, 4, 5, 6, 7];
/** DEFAULT_HTTP_BUF_SIZE */
const ROOM = 512;
const PORTS: Record<string, number> = { http: 80, https: 443 };

/** The settings, in the order of the struct. */
const SETTINGS = ['const char *url', 'const char *host', 'int port', 'const char *username', 'const char *password', 'esp_http_client_auth_type_t auth_type', 'const char *path', 'const char *query', 'const char *cert_pem', 'const char *cert_der', 'size_t cert_len', 'const char *client_cert_pem', 'const char *client_cert_der', 'size_t client_cert_len', 'const char *client_key_pem', 'size_t client_key_len', 'const char *client_key_password', 'size_t client_key_password_len', 'esp_http_client_proto_ver_t tls_version', 'const char *user_agent', 'esp_http_client_method_t method', 'int timeout_ms', 'bool disable_auto_redirect', 'int max_redirection_count', 'int max_authorization_retries', 'http_event_handle_cb event_handler', 'esp_http_client_transport_t transport_type', 'int buffer_size', 'int buffer_size_tx', 'void *user_data', 'bool is_async', 'bool use_global_ca_store', 'bool skip_cert_common_name_check', 'const char *common_name', '__http_attach_t crt_bundle_attach', 'bool keep_alive_enable', 'int keep_alive_idle', 'int keep_alive_interval', 'int keep_alive_count', 'void *if_name', 'const char **alpn_protos', 'esp_http_client_addr_type_t addr_type'];
const NAMES = SETTINGS.map((s) => /\w+$/.exec(s)![0]);

interface Told {
  id: number;
  data?: Ref;
  count?: number;
  key?: string;
  value?: string;
}

/** How far a request is: nothing, connected, its headers are out, everything is out, the answer comes. */
const [IDLE, LINE, ASKED, WHOLE, ANSWERED] = [1, 2, 3, 4, 6];

class Client {
  scheme = 'http';
  host = '';
  port = 80;
  path = '/';
  query = '';
  user: string | undefined;
  password = '';
  /** 0 none, 1 basic, 2 digest. */
  auth = 0;
  method = 0;
  lock: Lock = { trust: 'none' };
  seconds = 5;
  follows = true;
  mostTurns = 10;
  mostTries = 10;
  turns = 0;
  room = ROOM;
  /** It does not wait: the program asks again and again. */
  busy = false;
  headers: [string, string][] = [];
  body: { v: unknown; t: Type; count: number } | undefined;

  state = IDLE;
  again = false;
  call: Call | undefined;
  reader = new Reader(true);
  /** Bytes of the answer that the program has got as an event, and as an answer to esp_http_client_read(). */
  told = 0;
  taken = 0;
  status = 0;
  length = 0;
  /** An answer that does not say how long it is counts as one in pieces. */
  pieces = false;
  readonly fault: Fault = [0, 0, 0, 0];
  readonly news: Told[] = [];

  /** False: this is no address. */
  aim(m: Machine, url: string): boolean {
    const p = /^(?:([a-z][\w+.-]*):\/\/(?:([^@/?#]*)@)?([^:/?#\s]+)(?::(\d+))?)?(\/[^?#\s]*)?(?:\?([^#\s]*))?(?:#\S*)?$/i.exec(url);
    if (!p || !url || (!p[3] && !p[5])) return log(m, 1, TAG, `Error parse url ${url}`), false;
    const [, scheme, who, host, port, path, query] = p;
    const before = { host: this.host.toLowerCase(), port: this.port };
    if (host) this.host = host;
    if (scheme) [this.scheme, this.port] = [scheme.toLowerCase(), PORTS[scheme.toLowerCase()] ?? this.port];
    if (port) this.port = Number(port);
    const moved = before.host !== '' && before.host !== this.host.toLowerCase();
    if (moved) this.header('Host', this.host);
    if (moved || (before.host && before.port !== this.port)) this.close(m);
    if (who) [this.user, this.password] = [who.split(':')[0]!, who.includes(':') ? who.slice(who.indexOf(':') + 1) : this.password];
    [this.path, this.query] = [path || '/', query ?? ''];
    return true;
  }
  header(name: string, value: string | undefined): void {
    const known = this.headers.find(([k]) => k.toLowerCase() === name.toLowerCase());
    if (value === undefined) this.headers = this.headers.filter((h) => h !== known);
    else if (known) known[1] = value.trim();
    else this.headers.push([name, value.trim()]);
  }
  value(name: string): string | undefined {
    return this.headers.find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];
  }

  tell(m: Machine, me: Ref, id: number, more: Omit<Told, 'id'> = {}): void {
    this.news.push({ id, ...more });
    if (heeds(m, BASE)) post(m, BASE, id, id === DATA ? [me, this.told] : id === REDIRECT ? [me, this.status] : [me]);
  }
  /** The address of what went wrong, as events carry it. */
  readonly trouble = new Ref([this.fault], 0);
  me!: Ref;

  /** 0: the line is there. */
  connect(m: Machine): number {
    takes(m, 2000, 400);
    if (this.state >= LINE) return OK;
    const secure = this.scheme === 'https' ? this.lock : undefined;
    if (!(this.scheme in PORTS)) return log(m, 1, TAG, 'No transport found'), ERRORS.ESP_ERR_HTTP_INVALID_TRANSPORT;
    const call = (this.call ??= dial(m, this.host, this.port, secure, this.seconds));
    const look = (): number | undefined => {
      if (!settled(m, call)) return undefined;
      if (!call.line) {
        call.tells!();
        log(m, 1, TAG, 'Connection failed, sock < 0');
        this.fault.splice(0, 4, ...call.fault!);
        this.call = undefined;
        return NO_WAY;
      }
      this.state = LINE;
      this.tell(m, this.me, CONNECTED);
      return OK;
    };
    return hold(m, this.busy ? 0 : Infinity, look, () => ON_THE_WAY, () => till(m, due(call)));
  }
  /** Sends the first line and the headers. `count`: bytes that follow, below zero when the program sends them in pieces. */
  ask(m: Machine, count: number): number {
    takes(m, 3000, 500);
    this.again = false;
    if (this.user !== undefined && this.auth === 1) this.header('Authorization', basic(this.user, this.password));
    if (count < 0) this.header('Transfer-Encoding', 'chunked');
    else this.header('Content-Length', count || !/^(GET|HEAD|DELETE)$/.test(METHODS[this.method]!) ? String(count) : undefined);
    const way = this.path + (this.query && `?${this.query}`);
    const bytes = `${METHODS[this.method]} ${way} HTTP/1.1\r\n${this.headers.map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`;
    this.reader = new Reader(true, METHODS[this.method] === 'HEAD');
    this.told = this.taken = 0;
    if (!this.send(m, bytes)) return log(m, 1, TAG, 'Error write request'), this.close(m), UNSENT;
    this.state = ASKED;
    this.tell(m, this.me, SENT);
    return OK;
  }
  send(m: Machine, bytes: string): boolean {
    const line = this.call?.line;
    const now = clock(m);
    if (!line) return false;
    // To one who has just left, bytes still go out.
    if (!line.write(now, bytes) && !line.left) return !forgotten(m);
    return true;
  }
  /** Takes in what has come, one buffer at most. 0: nothing came in time. -1: the line is closed. */
  step(m: Machine, most: number): number {
    const line = this.call?.line;
    const { reader } = this;
    if (!line || this.state < ASKED) return -1;
    if (this.state < WHOLE) this.state = WHOLE;
    const look = (): number | undefined => {
      const now = clock(m);
      const bytes = line.read(now, most);
      if (bytes) {
        const headed = reader.first !== undefined;
        reader.add(bytes);
        takes(m, 500 + bytes.length * 4, 60 + bytes.length * 0.05);
        if (reader.broken) return this.breaks(FAIL);
        if (!headed && reader.first !== undefined) this.begins(m);
        this.passes(m);
        return bytes.length;
      }
      if (line.fate === 'late') return undefined;
      if (!line.over(now) && !line.fate && !(!line.open(now) && forgotten(m))) return undefined;
      if (reader.first !== undefined) reader.end();
      return this.breaks(line.fate || !line.left ? whyNumber('ECONNABORTED') : whyNumber('ENOTCONN'));
    };
    return hold(m, this.busy ? 0 : this.seconds, look, () => (this.late(m), 0), () => (line.stir ? 5000 : line.arrives > clock(m) ? till(m, line.arrives) : line.left ? 500 : 1e6));
  }
  private breaks(number: number): number {
    this.fault[3] = number;
    return -1;
  }
  private late(m: Machine): void {
    if (this.busy || this.reader.first !== undefined) return;
    log(m, 2, TAG, 'Connection timed out before data was ready!');
    const near = m.world.net.resolve(hostOf(m), this.host, clock(m));
    if (near && hostOf(m).networks.some((n) => hostOf(m).at(n) === near)) m.world.note('self', 'Kart kendi kendine soru sordu ve cevap gelmedi. Sunucu başka bir görevde mi çalışıyor?', 'The board asked itself and no answer came. Does the server run in another task?');
    else m.world.note(`late ${this.host}`, `${this.host} bağlantıyı kabul etti ama ${this.seconds} saniye içinde cevap vermedi.`, `${this.host} took the connection but gave no answer within ${this.seconds} seconds.`);
  }
  /** All headers are there. */
  private begins(m: Machine): void {
    const { reader } = this;
    this.state = ANSWERED;
    this.status = reader.status;
    const length = Number(reader.header('Content-Length') ?? -1);
    this.length = /chunked/i.test(reader.header('Transfer-Encoding') ?? '') ? -1 : length;
    this.pieces = this.length <= 0;
    for (const [key, value] of reader.headers) this.tell(m, this.me, HEADER, { key, value });
  }
  private passes(m: Machine): void {
    const { body } = this.reader;
    if (body.length === this.told) return;
    const fresh = Array.from(body.slice(this.told), (c) => c.charCodeAt(0));
    this.told = body.length;
    this.tell(m, this.me, DATA, { data: new Ref(fresh, 0), count: fresh.length });
  }
  get whole(): boolean {
    return this.pieces ? this.reader.done : this.told === this.length;
  }

  /** What the number of the answer asks for. */
  check(m: Machine): number {
    const { status, reader } = this;
    if (status >= 200 && status < 300) return (this.turns = 0), OK;
    if (this.turns >= this.mostTurns) return log(m, 1, TAG, `Error, reach max_redirection_count count=${this.turns}`), ROUND;
    if ([301, 302, 303, 307, 308].includes(status)) {
      if (!this.follows) this.tell(m, this.me, REDIRECT);
      else if (this.turn(m) !== OK) return FAIL;
    } else if (status === 401) return this.proves(m, reader.header('WWW-Authenticate'));
    return OK;
  }
  /** Goes on to the address that the answer gives. */
  turn(m: Machine): number {
    const to = this.reader.header('Location');
    if (to === undefined || !this.aim(m, to)) return WRONG;
    this.turns++;
    this.again = true;
    return OK;
  }
  proves(m: Machine, asked: string | undefined): number {
    if (this.state !== ANSWERED) return OK;
    if (this.turns >= this.mostTries) return log(m, 1, TAG, `Error, reached max_authorization_retries count=${this.turns}`), FAIL;
    if (asked === undefined) return (this.auth = 0), log(m, 2, TAG, 'This request requires authentication, but does not provide header information for that'), ALIEN;
    this.turns++;
    if (!/^basic/i.test(asked)) {
      this.auth = 0;
      m.world.note('auth', `Sunucu "${asked.split(' ')[0]}" türünde bir parola soruyor. Burada yalnız "Basic" var.`, `The server asks for a password of the kind "${asked.split(' ')[0]}". Only "Basic" is here.`);
      return log(m, 1, TAG, `This authentication method is not supported: ${asked}`), ALIEN;
    }
    this.auth = 1;
    this.again = true;
    return OK;
  }
  ends(m: Machine): void {
    this.tell(m, this.me, FINISH);
    const { reader } = this;
    const stays = !/close/i.test(reader.header('Connection') ?? '') && (!/^HTTP\/1\.0/.test(reader.first ?? '') || /keep-alive/i.test(reader.header('Connection') ?? '')) && (this.length >= 0 || /chunked/i.test(reader.header('Transfer-Encoding') ?? '') || [204, 304].includes(this.status));
    if (!stays) this.close(m);
    else if (this.state > LINE) this.state = LINE;
  }
  close(m: Machine): void {
    if (this.state < IDLE || !this.me) return;
    this.tell(m, this.me, GONE);
    if (this.call) hangUp(m, this.call);
    this.call = undefined;
    this.state = IDLE;
  }
}

const textOf = (m: Machine, v: unknown): string | undefined => (v instanceof Ref ? charsText(m, v) : undefined);
function init(m: Machine, config: unknown): unknown {
  takes(m, 3000, 600);
  const list = fields(config);
  const at = (name: string): unknown => list[NAMES.indexOf(name)];
  const number = (name: string, usual: number): number => (at(name) as number) || usual;
  const text = (name: string): string | undefined => textOf(m, at(name));
  const c = new Client();
  const me = new Ref([[at('event_handler'), at('user_data'), c]], 0);
  const [url, host, path] = [text('url'), text('host'), text('path')];
  c.seconds = number('timeout_ms', 5000) / 1000;
  c.method = number('method', 0);
  c.follows = !at('disable_auto_redirect');
  c.mostTurns = number('max_redirection_count', 10);
  c.mostTries = number('max_authorization_retries', 10);
  c.room = number('buffer_size', ROOM);
  c.busy = !!at('is_async');
  [c.user, c.password, c.auth] = [text('username'), text('password') ?? '', number('auth_type', 0)];
  const given = text('cert_pem') ?? (at('cert_der') instanceof Ref ? 'der' : undefined);
  c.lock = at('crt_bundle_attach') ? { trust: 'system' } : given !== undefined ? { trust: 'given', text: given } : { trust: 'none' };
  c.header('User-Agent', text('user_agent') ?? 'ESP32 HTTP Client/1.0');
  if (url !== undefined) {
    if (!c.aim(m, url)) {
      log(m, 1, TAG, 'Failed to set URL');
      m.world.note(`url ${url}`, `Adres okunamadı: "${url}". http:// ya da https:// ile başlamalı, içinde boşluk olmamalı.`, `The address cannot be read: "${url}". It has to start with http:// or https:// and has no spaces.`);
      return 0;
    }
    if (at('port')) c.port = at('port') as number;
  } else if (host !== undefined && path !== undefined) {
    const safe = number('transport_type', 1) === 2;
    Object.assign(c, { host, path: path.startsWith('/') ? path : `/${path}`, query: text('query') ?? '', scheme: safe ? 'https' : 'http', port: number('port', safe ? 443 : 80) });
  } else {
    log(m, 1, TAG, 'config should have either URL or host & path');
    return 0;
  }
  c.header('Host', PORTS[c.scheme] === c.port ? c.host : `${c.host}:${c.port}`);
  c.me = me;
  return me;
}

const it = (m: Machine, h: unknown): Client => {
  const c = h instanceof Ref ? (fields(h)[2] as unknown) : undefined;
  return c instanceof Client ? c : m.stop('İstemci yok (NULL): esp_http_client_init(&config); çağrısının sonucunu kullan. Ayarda url yazıyor mu?', 'There is no client (NULL): use what esp_http_client_init(&config); gives. Is there a url in the settings?');
};
/** Functions of a client that the program gives first. */
const of = <V extends unknown[]>(run: (m: Machine, c: Client, ...values: V) => number) => (m: Machine, h: unknown, ...values: V): number => run(m, it(m, h), ...values);

/** Fills in the next event. 0: there is none. */
function next(_m: Machine, h: unknown, to: Ref): number {
  const c = it(_m, h);
  const e = c.news.shift();
  if (!e) return 0;
  const error = e.id === ERROR || e.id === GONE;
  fields(to).splice(0, 7, e.id, h, e.data ?? (error ? c.trouble : 0), e.count ?? 0, fields(h)[1], e.key === undefined ? 0 : chars(e.key), e.value === undefined ? 0 : chars(e.value));
  return 1;
}
function body(m: Machine, c: Client, v: unknown, t: Type, count: number): number {
  c.body = v instanceof Ref ? { v, t, count } : undefined;
  if (c.body) c.header('Content-Type', c.value('Content-Type') ?? 'application/x-www-form-urlencoded');
  else c.header('Content-Type', undefined);
  takes(m, 100, 20);
  return OK;
}
const write = (m: Machine, c: Client, v: unknown, t: Type, count: number): number => {
  if (c.state < ASKED) return FAIL;
  takes(m, 300 + count * 2, 50 + count * 0.1);
  return c.send(m, String.fromCharCode(...bytesOf(m, v, t, count))) ? count : FAIL;
};
/** Hands over bytes of the answer that are here and that nobody has read. */
function give(m: Machine, c: Client, to: unknown, t: Type, from: number, most: number): number {
  const bytes = Array.from(c.reader.body.slice(c.taken, c.taken + most - from), (x) => x.charCodeAt(0));
  if (!bytes.length) return 0;
  c.taken += bytes.length;
  bytesInto(m, new Ref((to as Ref).at, (to as Ref).i + from), t, bytes);
  return bytes.length;
}
const say = (c: Client, m: Machine, id: number): number => (c.tell(m, c.me, id), OK);

export const HTTP: Library = {
  functions: {
    'esp_http_client_handle_t esp_http_client_init(const esp_http_client_config_t* config)': init,
    'int __http_next(esp_http_client_handle_t client, esp_http_client_event_t* to)': next,
    'int __http_connect(esp_http_client_handle_t client)': of((m, c) => c.connect(m)),
    'int __http_ask(esp_http_client_handle_t client, int count, bool own)': of((m, c, count: number, own: number) => c.ask(m, own ? (c.body?.count ?? 0) : count)),
    'int __http_body(esp_http_client_handle_t client)': of((m, c) => (c.body?.count && write(m, c, c.body.v, c.body.t, c.body.count) < 0 ? UNSENT : OK)),
    'int __http_step(esp_http_client_handle_t client, int most = 0)': of((m, c, most: number) => c.step(m, most > 0 ? Math.min(most, c.room) : c.room)),
    'int __http_give(esp_http_client_handle_t client, any to, int from, int most)': of((m, c, to: unknown, t: Type, from: number, most: number) => give(m, c, to, t, from, most)),
    'int __http_is(esp_http_client_handle_t client, int what)': of((_m, c, what: number) => Number([c.state === ANSWERED, c.whole, c.busy, c.again, c.state >= ASKED][what])),
    'int __http_check(esp_http_client_handle_t client)': of((m, c) => {
      const e = c.check(m);
      if (e) log(m, 1, TAG, 'Error response');
      return e;
    }),
    'int __http_end(esp_http_client_handle_t client)': of((m, c) => (c.ends(m), OK)),
    'int __http_close(esp_http_client_handle_t client)': of((m, c) => (c.close(m), OK)),
    /** The server has gone without an answer, or something else was wrong. */
    'int __http_lost(esp_http_client_handle_t client)': of((m, c) => {
      if (c.fault[3] !== whyNumber('ENOTCONN')) return say(c, m, ERROR), ERRORS.ESP_ERR_HTTP_FETCH_HEADER;
      log(m, 2, TAG, 'Close connection due to FIN received');
      c.close(m);
      say(c, m, ERROR);
      return ERRORS.ESP_ERR_HTTP_CONNECTION_CLOSED;
    }),
    'int __http_fail(esp_http_client_handle_t client)': of((m, c) => say(c, m, ERROR)),
    'esp_err_t esp_http_client_cancel_request(esp_http_client_handle_t client)': of((m, c) => (c.state < LINE ? FAIL : (c.close(m), c.news.splice(0), OK))),
    'esp_err_t esp_http_client_set_url(esp_http_client_handle_t client, text url)': of((m, c, url: string) => (c.aim(m, url) ? OK : WRONG)),
    'esp_err_t esp_http_client_get_url(esp_http_client_handle_t client, char* to, int room)': of((m, c, to: unknown, room: number) => (putChars(m, to, `${c.scheme}://${c.host}:${c.port}${c.path}`, room), OK)),
    'esp_err_t esp_http_client_set_post_field(esp_http_client_handle_t client, any data, int count)': of(body),
    'int esp_http_client_get_post_field(esp_http_client_handle_t client, char** to)': of((_m, c, to: unknown) => (c.body ? (put(to, c.body.v), c.body.count) : 0)),
    'esp_err_t esp_http_client_set_header(esp_http_client_handle_t client, const char* name, const char* value)': of((m, c, name: unknown, value: unknown) => (c.header(charsText(m, name), textOf(m, value)), OK)),
    'esp_err_t esp_http_client_get_header(esp_http_client_handle_t client, text name, char** to)': of((_m, c, name: string, to: unknown) => {
      const value = c.value(name);
      put(to, value === undefined ? 0 : chars(value));
      return OK;
    }),
    'esp_err_t esp_http_client_delete_header(esp_http_client_handle_t client, text name)': of((_m, c, name: string) => (c.header(name, undefined), OK)),
    'esp_err_t esp_http_client_delete_all_headers(esp_http_client_handle_t client)': of((_m, c) => ((c.headers = []), OK)),
    'esp_err_t esp_http_client_get_username(esp_http_client_handle_t client, char** to)': of((_m, c, to: unknown) => (put(to, c.user === undefined ? 0 : chars(c.user)), OK)),
    'esp_err_t esp_http_client_get_password(esp_http_client_handle_t client, char** to)': of((_m, c, to: unknown) => (put(to, chars(c.password)), OK)),
    'esp_err_t esp_http_client_set_username(esp_http_client_handle_t client, text name)': of((_m, c, name: string) => ((c.user = name), OK)),
    'esp_err_t esp_http_client_set_password(esp_http_client_handle_t client, text password)': of((_m, c, password: string) => ((c.password = password), OK)),
    'esp_err_t esp_http_client_set_authtype(esp_http_client_handle_t client, esp_http_client_auth_type_t type)': of((_m, c, type: number) => ((c.auth = type), OK)),
    'esp_err_t esp_http_client_get_user_data(esp_http_client_handle_t client, void** to)': (m: Machine, h: unknown, to: unknown) => (it(m, h), put(to, fields(h)[1]), OK),
    'esp_err_t esp_http_client_set_user_data(esp_http_client_handle_t client, void* data)': (m: Machine, h: unknown, data: unknown) => (it(m, h), (fields(h)[1] = data), OK),
    'int esp_http_client_get_errno(esp_http_client_handle_t client)': of((_m, c) => c.fault[3]),
    'esp_err_t esp_http_client_get_and_clear_last_tls_error(esp_http_client_handle_t client, int* code, int* flags)': of((m, c, code: unknown, flags: unknown) => clears(m, c.trouble, code, flags)),
    'esp_err_t esp_http_client_set_method(esp_http_client_handle_t client, esp_http_client_method_t method)': of((_m, c, method: number) => ((c.method = method), OK)),
    'esp_err_t esp_http_client_set_timeout_ms(esp_http_client_handle_t client, int ms)': of((_m, c, ms: number) => ((c.seconds = ms / 1000), OK)),
    'int esp_http_client_write(esp_http_client_handle_t client, any data, int count)': of(write),
    'bool esp_http_client_is_chunked_response(esp_http_client_handle_t client)': of((_m, c) => Number(c.pieces)),
    'bool esp_http_client_is_complete_data_received(esp_http_client_handle_t client)': of((_m, c) => Number(c.whole)),
    'int esp_http_client_get_status_code(esp_http_client_handle_t client)': of((_m, c) => c.status),
    'int64_t esp_http_client_get_content_length(esp_http_client_handle_t client)': of((_m, c) => c.length),
    'esp_http_client_transport_t esp_http_client_get_transport_type(esp_http_client_handle_t client)': of((_m, c) => (c.scheme === 'https' ? 2 : 1)),
    'esp_err_t esp_http_client_set_redirection(esp_http_client_handle_t client)': of((m, c) => c.turn(m)),
    'esp_err_t esp_http_client_reset_redirect_counter(esp_http_client_handle_t client)': of((_m, c) => ((c.turns = 0), OK)),
    'esp_err_t esp_http_client_add_auth(esp_http_client_handle_t client)': of((m, c) => c.proves(m, c.reader.header('WWW-Authenticate'))),
  },
  constants: {
    ...Object.fromEntries([...METHODS, 'MAX'].map((name, i) => [`HTTP_METHOD_${name}`, i])),
    ...Object.fromEntries(['ERROR', 'ON_CONNECTED', 'HEADERS_SENT', 'ON_HEADER', 'ON_DATA', 'ON_FINISH', 'DISCONNECTED', 'REDIRECT'].map((name, i) => [`HTTP_EVENT_${name}`, i])),
    HTTP_EVENT_HEADER_SENT: SENT,
    HTTP_AUTH_TYPE_NONE: 0,
    HTTP_AUTH_TYPE_BASIC: 1,
    HTTP_AUTH_TYPE_DIGEST: 2,
    HTTP_TRANSPORT_UNKNOWN: 0,
    HTTP_TRANSPORT_OVER_TCP: 1,
    HTTP_TRANSPORT_OVER_SSL: 2,
    HTTP_ADDR_TYPE_UNSPEC: 0,
    HTTP_ADDR_TYPE_INET: 2,
    HTTP_ADDR_TYPE_INET6: 10,
    ESP_HTTP_CLIENT_TLS_VER_ANY: 0,
    ESP_HTTP_CLIENT_TLS_VER_TLS_1_2: 1,
    ESP_HTTP_CLIENT_TLS_VER_TLS_1_3: 2,
    DEFAULT_HTTP_BUF_SIZE: ROOM,
    ...Object.fromEntries(Object.entries({ Ok: 200, MultipleChoices: 300, MovedPermanently: 301, Found: 302, SeeOther: 303, NotModified: 304, TemporaryRedirect: 307, PermanentRedirect: 308, BadRequest: 400, Unauthorized: 401, Forbidden: 403, NotFound: 404, RangeNotSatisfiable: 416, InternalError: 500 }).map(([name, n]) => [`HttpStatus_${name}`, n])),
  },
  objects: { ESP_HTTP_CLIENT_EVENT: ['esp_event_base_t', () => BASE] },
  code: `typedef int esp_http_client_event_id_t;
typedef int esp_http_client_transport_t;
typedef int esp_http_client_proto_ver_t;
typedef int esp_http_client_method_t;
typedef int esp_http_client_auth_type_t;
typedef int esp_http_client_addr_type_t;
typedef int HttpStatus_Code;
typedef struct esp_http_client *esp_http_client_handle_t;
struct esp_http_client_event_t { esp_http_client_event_id_t event_id; esp_http_client_handle_t client; void *data; int data_len; void *user_data; char *header_key; char *header_value; };
typedef esp_http_client_event_t *esp_http_client_event_handle_t;
typedef esp_err_t (*http_event_handle_cb)(esp_http_client_event_t *evt);
typedef esp_err_t (*__http_attach_t)(void *conf);
struct esp_http_client { http_event_handle_cb handler; void *user_data; int __it; };
struct esp_http_client_on_data_t { esp_http_client_handle_t client; int64_t data_process; };
struct esp_http_client_redirect_event_data_t { esp_http_client_handle_t client; int status_code; };
struct esp_http_client_config_t { ${SETTINGS.join('; ')}; };
void __http_tell(esp_http_client_handle_t client) {
  esp_http_client_event_t evt;
  while (__http_next(client, &evt)) if (client->handler != NULL) client->handler(&evt);
}
esp_err_t __http_fails(esp_http_client_handle_t client, int e) { __http_fail(client); __http_tell(client); return e; }
int64_t esp_http_client_fetch_headers(esp_http_client_handle_t client) {
  if (!__http_is(client, 4)) return ESP_FAIL;
  while (!__http_is(client, 0)) {
    int n = __http_step(client);
    __http_tell(client);
    if (n == 0) return -ESP_ERR_HTTP_EAGAIN;
    if (n < 0) return ESP_FAIL;
  }
  int64_t length = esp_http_client_get_content_length(client);
  return length > 0 ? length : 0;
}
esp_err_t esp_http_client_perform(esp_http_client_handle_t client) {
  do {
    int e;
    if (!__http_is(client, 4)) {
      e = __http_connect(client);
      if (e == ESP_ERR_HTTP_CONNECTING) return ESP_ERR_HTTP_EAGAIN;
      if (e) return __http_fails(client, e);
      __http_tell(client);
      if ((e = __http_ask(client, 0, true))) return __http_fails(client, e);
      __http_tell(client);
      if ((e = __http_body(client))) return __http_fails(client, e);
    }
    if (!__http_is(client, 0)) {
      int64_t got = esp_http_client_fetch_headers(client);
      if (got == -ESP_ERR_HTTP_EAGAIN) return ESP_ERR_HTTP_EAGAIN;
      if (got < 0) { e = __http_lost(client); __http_tell(client); return e; }
      if ((e = __http_check(client))) return __http_fails(client, e);
      __http_tell(client);
    }
    while (!__http_is(client, 1)) {
      int n = __http_step(client);
      __http_tell(client);
      if (n == 0 && __http_is(client, 2)) return ESP_ERR_HTTP_EAGAIN;
      if (n <= 0) break;
    }
    __http_end(client);
    __http_tell(client);
  } while (__http_is(client, 3));
  return ESP_OK;
}
esp_err_t esp_http_client_open(esp_http_client_handle_t client, int write_len) {
  int e = __http_connect(client);
  if (e) return __http_fails(client, e);
  __http_tell(client);
  if ((e = __http_ask(client, write_len, false))) return __http_fails(client, e);
  __http_tell(client);
  return ESP_OK;
}
int esp_http_client_read(esp_http_client_handle_t client, char *buffer, int len) {
  int got = __http_give(client, buffer, 0, len);
  while (got < len && !__http_is(client, 1)) {
    int n = __http_step(client, len - got);
    __http_tell(client);
    if (n == 0) return got ? got : -ESP_ERR_HTTP_EAGAIN;
    if (n < 0) return got || __http_is(client, 1) ? got : __http_fails(client, ESP_FAIL);
    got += __http_give(client, buffer, got, len);
  }
  return got;
}
int esp_http_client_read_response(esp_http_client_handle_t client, char *buffer, int len) {
  int got = 0;
  while (got < len) {
    int n = esp_http_client_read(client, buffer + got, len - got);
    if (n <= 0) return got;
    got += n;
  }
  return got;
}
esp_err_t esp_http_client_flush_response(esp_http_client_handle_t client, int *len) {
  int got = 0;
  while (!__http_is(client, 1)) {
    int n = __http_step(client);
    __http_tell(client);
    if (n < 0) return ESP_FAIL;
    got += n;
  }
  if (len != NULL) *len = got;
  return ESP_OK;
}
esp_err_t esp_http_client_close(esp_http_client_handle_t client) { __http_close(client); __http_tell(client); return ESP_OK; }
esp_err_t esp_http_client_cleanup(esp_http_client_handle_t client) {
  if (client == NULL) return ESP_FAIL;
  return esp_http_client_close(client);
}`,
  needs: ['esp_err.h', 'esp_event.h', 'lwip/sockets.h'],
};

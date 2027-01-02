import { Host, Reader, sha1, webSocketFrame, writeMessage, type AccessPoint, type Exchange, type Line, type Net } from '@coff/sketch';
import { bytesOf, wordsOf, type Door } from './wires.ts';

/**
 * The pages of a board in the real browser of this computer. The installed program opens a door on 127.0.0.1, and what comes
 * through it is asked of the board inside of the lab, as the phone does. The browser never reaches anything else.
 */

/** What a served page needs of the circuit that runs. */
export interface Running {
  readonly net: Net;
  /** Seconds in the circuit. */
  readonly time: number;
  readonly paused: boolean;
  act(what: () => void): void;
}
/** Words for a page that says why there is none. */
export type Apology = (why: 'paused' | 'gone' | 'refused' | 'empty' | 'late' | 'broken' | 'other') => string;

type Pair = readonly [string, string];

/** Bytes of a question at most, and of a message over a WebSocket. */
const ROOM = { head: 16 * 1024, body: 1024 * 1024, message: 64 * 1024 } as const;
/** Lines at the same time. */
const MOST = 32;
/** Seconds without a byte after which a page is shown although the board has not said that it is complete. */
const QUIET = 0.8;
/** Milliseconds on the wall that a browser waits while the time of the circuit stands still. */
const STANDS = 4000;

/** Headers that only count between two neighbours on the way. */
const NEIGHBOURS = /^(?:connection|keep-alive|proxy-.*|te|trailer|transfer-encoding|upgrade|content-length|host|expect)$/i;
/** From RFC 6455: proves that the server knows what a WebSocket is. */
const SOCKET_WORDS = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const escaped = (words: string): string => words.replace(/&/g, '&amp;').replace(/</g, '&lt;');
/** A small page of our own. */
const note = (words: string, again: boolean): string =>
  `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">${again ? '<meta http-equiv="refresh" content="2">' : ''}<title>Coff.dev</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#14232a;color:#e6f0ee;font:18px/1.5 system-ui}p{max-width:34em;padding:24px}</style></head><body><p>${escaped(words)}</p></body></html>`;

/**
 * Pages write whole addresses of the board, and WebSockets mostly have a port of their own. In the browser all of that goes
 * through the one door: /~81/ is port 81 of the board. This stands in front of the scripts of a page and changes only that.
 */
const guide = (names: readonly string[]): string => {
  const script = `(()=>{const N=${JSON.stringify(names).replace(/</g, '\\u003c')},L=location,f=(u,s)=>{try{const a=new URL(u,L.href),p=a.port||(/^(wss|https):$/.test(a.protocol)?"443":"80"),n=N.includes(a.hostname);if(a.host===L.host||!(n||a.hostname===L.hostname))return u;return (s?"ws://":"http://")+L.host+(n&&p==="80"?"":"/~"+p)+a.pathname+a.search}catch{return u}},W=window.WebSocket,F=window.fetch,X=XMLHttpRequest.prototype,O=X.open,E=window.EventSource;window.WebSocket=class extends W{constructor(u,p){p===undefined?super(f(u,1)):super(f(u,1),p)}};window.fetch=(u,o)=>F(typeof u==="string"||u instanceof URL?f(u):u,o);X.open=function(m,u,...r){return O.call(this,m,f(u),...r)};window.EventSource=class extends E{constructor(u,o){super(f(u),o)}}})()`;
  return `<script>${script}</script>`;
};
/** Puts something into the head of a page. In front of its first line it would change how browsers read the page. */
function inHead(page: string, what: string): string {
  const m = /<head(?:\s[^>]*)?>/i.exec(page) ?? /<html(?:\s[^>]*)?>/i.exec(page) ?? /^\s*<!doctype[^>]*>/i.exec(page);
  const at = m ? m.index + m[0].length : 0;
  return page.slice(0, at) + what + page.slice(at);
}

/** One line from the browser. */
interface Caller {
  reader: Reader;
  size: number;
  /** When the whole question was here, in milliseconds on the wall. */
  since: number;
  exchange?: Exchange;
  /** Bytes of the answer that were handed on already. Undefined: not even its first line. */
  told?: number;
  socket?: { line: Line; open: boolean; key: string; rest: string; said: string; binary: boolean };
}

/** Numbers that the computer and its copies use in the lab. */
let count = 0;

export class Served {
  readonly uid: string;
  readonly lan: boolean;
  /** As the browser writes it. Undefined while the door is being opened. */
  get address(): string | undefined {
    return this.door && `http://${this.door.host}/`;
  }
  private door: Door | undefined;
  private readonly run: Running;
  private readonly say: Apology;
  /** The computer as somebody in the network of the board. */
  private readonly me: Host;
  private readonly callers = new Map<number, Caller>();
  private readonly timer: ReturnType<typeof setInterval>;
  private closed = false;

  constructor(run: Running, uid: string, lan: boolean, say: Apology, name: string) {
    this.run = run;
    this.uid = uid;
    this.lan = lan;
    this.say = say;
    this.me = new Host('', `5A:1C:0F:00:02:${(count++ & 255).toString(16).padStart(2, '0').toUpperCase()}`, name);
    run.net.visitors.add(this.me);
    this.timer = setInterval(this.look, 40);
  }

  show(): void {
    this.door?.show();
  }

  /** The door is there. */
  opened(door: Door): void {
    if (this.closed) door.close();
    else this.door = door;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.timer);
    for (const line of [...this.callers.keys()]) this.end(line);
    this.run.net.parts(this.me, this.run.time);
    this.run.net.visitors.delete(this.me);
    this.door?.close();
  }

  /** Something came from the browser. Nothing at all: it has hung up. */
  hear = (line: number, bytes: string): void => {
    if (this.closed) return;
    let c = this.callers.get(line);
    if (!bytes) return c && this.forget(line, c);
    if (c?.socket) return this.frames(line, c, bytes);
    if (!c) {
      if (this.callers.size >= MOST) return this.door?.hang(line);
      this.callers.set(line, (c = { reader: new Reader(false), size: 0, since: 0 }));
    }
    // One question on each line. Whatever follows it is not read.
    if (c.since) return;
    c.size += bytes.length;
    c.reader.add(bytes);
    const head = c.reader.first === undefined ? c.size : c.reader.headers.reduce((n, [k, v]) => n + k.length + v.length, c.reader.first.length);
    if (head > ROOM.head || c.size > ROOM.body) return this.refuse(line, '413 Content Too Large');
    if (!c.reader.done) return;
    c.since = performance.now();
    this.ask(line, c);
    this.look();
  };

  private refuse(line: number, status: string, words = status, again = false): void {
    const body = wordsOf(new TextEncoder().encode(note(words, again)));
    this.door?.send(line, writeMessage(`HTTP/1.1 ${status}`, [['Content-Type', 'text/html; charset=utf-8'], ['Content-Length', String(body.length)], ['Cache-Control', 'no-store'], ['Connection', 'close']], body));
    this.end(line);
  }
  private end(line: number): void {
    const c = this.callers.get(line);
    if (c) this.forget(line, c);
    this.door?.hang(line);
  }
  private forget(line: number, c: Caller): void {
    c.exchange?.stop(this.run.time);
    c.socket?.line.leave(this.run.time);
    this.callers.delete(line);
  }

  /** The network in which the board can be reached, and its address there. The computer goes into it. */
  private board(): { point: AccessPoint; ip: string; names: string[] } | undefined {
    const host = this.run.net.boards.find((h) => h.uid === this.uid);
    const point = host && (host.link?.to ?? host.own);
    const ip = point && host.at(point);
    return ip === undefined ? undefined : { point: point!, ip, names: [ip, ...(host!.local ? [`${host!.local}.local`.toLowerCase()] : [])] };
  }

  private ask(line: number, c: Caller): void {
    const { reader } = c;
    const [, method, path] = /^([A-Z]{3,7}) (\/\S*) HTTP\/1\.[01]$/.exec(reader.first ?? '') ?? [];
    if (!method || path!.length > 4096) return this.refuse(line, '400 Bad Request');
    // A page of somebody else whose name was led to this door. It gets to know nothing.
    const asked = reader.header('Host')?.toLowerCase();
    if (!this.door || (asked !== this.door.host && asked !== this.door.host.replace('127.0.0.1', 'localhost'))) return this.refuse(line, '421 Misdirected Request');
    // Another page in the same browser may lead here, but it may not press the buttons of the board.
    const site = reader.header('Sec-Fetch-Site');
    const origin = reader.header('Origin');
    if ((site === 'cross-site' && reader.header('Sec-Fetch-Mode') !== 'navigate') || (origin !== undefined && origin !== 'null' && origin !== `http://${asked}`)) return this.refuse(line, '403 Forbidden');
    const { net } = this.run;
    const board = this.board();
    if (!board) return this.refuse(line, '503 Service Unavailable', this.say('gone'), true);
    const now = this.run.time;
    if (this.me.link?.to !== board.point || this.me.link.faint !== undefined) {
      net.joins(this.me, board.point.name, board.point.password, now, 0, board.point);
      net.tend(now);
    }
    const [, door, rest] = /^\/~(\d{1,5})(\/.*)$/.exec(path!) ?? [];
    const port = door ? Number(door) : this.port(board.ip);
    const at = `${board.ip}${port === 80 ? '' : `:${port}`}${rest ?? path}`;
    if (/^websocket$/i.test(reader.header('Upgrade') ?? '')) return this.dial(line, c, `ws://${at}`);
    const own = (words: string) => words.replaceAll(`http://${asked}`, `http://${board.ip}`);
    const headers: Pair[] = reader.headers.filter(([k]) => !NEIGHBOURS.test(k) && !/^sec-/i.test(k)).map(([k, v]) => [k, /^(?:origin|referer)$/i.test(k) ? own(v) : v]);
    this.run.act(() => (c.exchange = net.ask(this.me, { address: `http://${at}`, method, headers, body: reader.body, patience: 15 }, this.run.time)));
  }

  /** The port at which the board has its page: 80, or the first other one. */
  private port(ip: string): number {
    const { net } = this.run;
    const all = net.pages(this.me, this.run.time).flatMap(({ uid, address }) => (uid === this.uid && address.startsWith(`http://${ip}`) ? [Number(/:(\d+)\/$/.exec(address)?.[1] ?? 80)] : []));
    return all.includes(80) ? 80 : (all[0] ?? 80);
  }

  /** Looks what the board has said in the meantime. */
  readonly look = (): void => {
    for (const [line, c] of [...this.callers]) {
      if (c.socket) this.flow(line, c, c.socket);
      else if (c.exchange) this.answer(line, c, c.exchange);
    }
  };

  private answer(line: number, c: Caller, x: Exchange): void {
    const now = this.run.time;
    const { reader } = x.look(now);
    if (this.run.paused && c.told === undefined && performance.now() - c.since > STANDS) return this.refuse(line, '503 Service Unavailable', this.say('paused'), true);
    if (x.trouble && c.told === undefined && !(x.trouble === 'late' && reader.body)) {
      const why = x.trouble === 'refused' || x.trouble === 'empty' || x.trouble === 'late' || x.trouble === 'broken' ? x.trouble : 'other';
      return this.refuse(line, why === 'late' ? '504 Gateway Timeout' : '502 Bad Gateway', this.say(why));
    }
    if (reader.first === undefined) return;
    const type = reader.header('Content-Type') ?? (/^\s*</.test(reader.body) ? 'text/html' : 'text/plain');
    const page = /html/i.test(type) && !reader.header('Content-Encoding') && x.method !== 'HEAD';
    if (page && !x.done && !(reader.endless && reader.body && x.quiet(now) > QUIET)) return;
    if (c.told === undefined) {
      const board = this.board();
      const names = board?.names ?? [];
      const body = page ? inHead(reader.body, guide(names)) : reader.body;
      const length = page || x.done ? String(body.length) : /chunked/i.test(reader.header('Transfer-Encoding') ?? '') ? undefined : reader.header('Content-Length');
      const headers = reader.headers.filter(([k]) => !NEIGHBOURS.test(k)).map(([k, v]): Pair => [k, /^location$/i.test(k) ? this.led(v, names) : v]);
      const said = /^HTTP\/\d\.\d (\d{3}.*)$/.exec(reader.first)?.[1] ?? '200 OK';
      this.door!.send(line, writeMessage(`HTTP/1.1 ${said}`, [...headers, ...(length === undefined || x.method === 'HEAD' ? [] : [['Content-Length', length] as const]), ['Connection', 'close']], body));
      c.told = reader.body.length;
      if (page) return this.end(line);
    } else if (reader.body.length > c.told) {
      this.door!.send(line, reader.body.slice(c.told));
      c.told = reader.body.length;
    }
    if (x.done) this.end(line);
  }

  /** Where the board sends the browser: its own address there is this door here. */
  private led(to: string, names: readonly string[]): string {
    const m = /^http:\/\/([^/:?#]+)(?::(\d+))?(.*)$/i.exec(to);
    if (!m || !names.includes(m[1]!.toLowerCase())) return to;
    return `${m[2] && m[2] !== '80' ? `/~${m[2]}` : ''}${m[3]!.startsWith('/') ? m[3] : `/${m[3]}`}`;
  }

  // WebSockets

  private dial(line: number, c: Caller, address: string): void {
    const key = c.reader.header('Sec-WebSocket-Key') ?? '';
    if (!/^[\w+/]{22}==$/.test(key)) return this.refuse(line, '400 Bad Request');
    this.run.act(() => {
      const to = this.run.net.dial(this.me, address, this.run.time);
      if (to) c.socket = { line: to, open: false, key, rest: '', said: '', binary: false };
    });
    if (!c.socket) this.refuse(line, '502 Bad Gateway', this.say('refused'));
  }

  private flow(line: number, c: Caller, s: NonNullable<Caller['socket']>): void {
    const now = this.run.time;
    if (!s.open && now >= s.line.since) {
      s.open = true;
      // The browser may ask for a manner of speaking. Boards take the first one that it names, whatever it is.
      const manner = c.reader.header('Sec-WebSocket-Protocol')?.split(',')[0]?.trim();
      this.door!.send(line, writeMessage('HTTP/1.1 101 Switching Protocols', [['Upgrade', 'websocket'], ['Connection', 'Upgrade'], ['Sec-WebSocket-Accept', btoa(wordsOf(sha1(bytesOf(s.key + SOCKET_WORDS))))], ...(manner ? [['Sec-WebSocket-Protocol', manner] as const] : [])]));
    }
    if (!s.open) return;
    for (let f = s.line.inbox.take(now); f; f = s.line.inbox.take(now)) this.door!.send(line, webSocketFrame(f.data, f.binary, false));
    if (s.line.open(now)) return;
    this.door!.send(line, '\x88\x00');
    this.end(line);
  }

  /** Frames from the browser, RFC 6455: each one is masked, and a long message comes in pieces. */
  private frames(line: number, c: Caller, bytes: string): void {
    const s = c.socket!;
    s.rest += bytes;
    for (;;) {
      const at = (i: number) => s.rest.charCodeAt(i);
      if (s.rest.length < 2) return;
      const kind = at(0) & 15;
      let size = at(1) & 127;
      let from = 2;
      if (size === 126) [size, from] = [(at(2) << 8) | at(3), 4];
      else if (size === 127) return this.end(line);
      if (Number.isNaN(size) || s.rest.length < from + 4 + size) return;
      if (!(at(1) & 128) || size + s.said.length > ROOM.message) return this.end(line);
      const mask = [0, 1, 2, 3].map((i) => at(from + i));
      const words = Array.from({ length: size }, (_, i) => String.fromCharCode(at(from + 4 + i) ^ mask[i % 4]!)).join('');
      const last = !!(at(0) & 128);
      s.rest = s.rest.slice(from + 4 + size);
      if (kind === 8) {
        this.door?.send(line, '\x88\x00');
        return this.end(line);
      }
      if (kind === 9) this.door?.send(line, `\x8a${String.fromCharCode(words.length)}${words}`);
      if (kind > 2) continue;
      if (kind) [s.binary, s.said] = [kind === 2, ''];
      s.said += words;
      if (!last) continue;
      const said = s.said;
      s.said = '';
      this.run.act(() => s.line.say(said, s.binary, this.run.time));
    }
  }
}


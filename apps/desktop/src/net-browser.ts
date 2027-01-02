import { fromBytes, inflate, readAddress, toBytes, type AccessPoint, type Exchange, type Line, type Net, type Question, type Reader, type Trouble } from '@coff/sketch';
import { addressOn, asPage, dataOf, dressPage, framed, lettersOf, Parts, pictureAsPage, readEvents, readRefresh, shortOf, typedAddress } from './net-page.ts';

/** A page in the frame. */
export interface Page {
  /** Another one for each page, also when the same one comes again. */
  readonly key: number;
  readonly token: string;
  readonly address: string;
  readonly status: number;
  /** The text for the frame. */
  readonly text: string;
}
/** Something the person should know about the page that is shown. */
export type Hint = 'letters' | 'open' | 'sync' | 'internet' | 'status' | 'fault' | 'box';
/** `loop`: each page sends to another one. `away`: the page went elsewhere by a way that is closed. */
export type Failure = Trouble | 'loop' | 'away';

type Pair = readonly [string, string];
/** Where a page asked for something that goes on: events or a WebSocket. */
interface Stream {
  exchange?: Exchange;
  line?: Line;
  open: boolean;
  /** Bytes that were handed on already. */
  told: number;
  rest: string;
  /** Moment at which it calls again. */
  again?: number;
  address: string;
}

/** Something that a page asked for. */
interface Errand {
  question: Question;
  exchange: Exchange;
  /** Times that it was sent on to another address. */
  hops: number;
  /** It is for a picture, which may go on moving. */
  picture: boolean;
  parts?: Parts;
}

/** Times that a page may send the phone on to another one. */
const HOPS = 10;
/** Things a page may ask for at once. */
const MOST = 40;
/** Seconds of silence after which a page is shown although the board has not said that it is complete. */
const QUIET = 0.8;
/** Seconds after which a page calls again when its events have stopped. */
const AGAIN = 3;

const words = (v: unknown, most = 4096): string => (typeof v === 'string' ? v.slice(0, most) : '');
const pairsOf = (v: unknown): Pair[] => (Array.isArray(v) ? v.slice(0, 40).flatMap((p: unknown) => (Array.isArray(p) && typeof p[0] === 'string' && typeof p[1] === 'string' && !/[\r\n]/.test(p[0] + p[1]) ? [[p[0], p[1]] as const] : [])) : []);
const moved = (status: number): boolean => status >= 301 && status <= 308 && status !== 304;
/** One picture after the other over a line that stays open, as cameras send them. */
const isLive = (reader: Reader): boolean => /^multipart\/x-mixed-replace/i.test(reader.header('Content-Type') ?? '');
/** What came, unpacked when the board sent it packed. */
function bodyOf(reader: Reader): string {
  if (!/gzip|deflate/i.test(reader.header('Content-Encoding') ?? '')) return reader.body;
  const list = inflate(Uint8Array.from(reader.body, (c) => c.charCodeAt(0)));
  return list ? Array.from({ length: Math.ceil(list.length / 8192) }, (_, i) => String.fromCharCode(...list.subarray(i * 8192, (i + 1) * 8192))).join('') : reader.body;
}
const originOf = (address: string): string => /^\w+:\/\/[^/]+/.exec(address)?.[0] ?? '';

/** The browser of the phone, and what the phone knows about networks. It has no window: it only says what to show. */
export class Browser {
  readonly net: Net;
  /** What the bar shows. */
  address = '';
  page: Page | undefined;
  /** Why there is no page. */
  trouble: { why: Failure; address: string } | undefined;
  readonly hints = new Map<Hint, string>();
  /** The board wants to know who asks. `wrong`: it has said no once already. */
  login: { address: string; realm: string; wrong: boolean } | undefined;
  /** Goes up when there is something else to show. */
  version = 0;
  /** Takes messages to the page. */
  tell: ((what: Record<string, unknown>) => void) | undefined;
  /** The person reads Turkish. */
  turkish = true;
  /** Seconds in the circuit. */
  private readonly clock: () => number;
  private asked: Question | undefined;
  private readonly past: string[] = [];
  private loading: { exchange: Exchange; done: (x: Exchange) => void }[] = [];
  private readonly errands = new Map<unknown, Errand>();
  private readonly streams = new Map<unknown, Stream>();
  private refresh: { at: number; to: string | undefined } | undefined;
  /** The board has not closed the connection of the page that is shown. */
  private lingers: Exchange | undefined;
  /** A stream of pictures that came instead of a page. The page around it asks for it in a moment. */
  private waiting: { address: string; exchange: Exchange } | undefined;
  private readonly cookies = new Map<string, Map<string, string>>();
  private readonly logins = new Map<string, string>();
  private readonly kept = new Map<string, Record<string, string>>();
  private readonly passwords = new Map<string, string>();
  /** The network of this house. Another one when an access point comes to the desk. */
  private house: AccessPoint | undefined;
  /** The network that did not let the phone in, because of the password or because it is full. */
  refused: { name: string; full: boolean } | undefined;
  private scroll = 0;
  private count = 0;
  private seen = '';

  constructor(net: Net, clock: () => number) {
    this.net = net;
    this.clock = clock;
    this.settle();
  }

  // Networks

  /** A phone knows the network of its house and goes into it by itself, unless the person has chosen another one that is still there. */
  private settle(): void {
    const { net } = this;
    const house = net.usual;
    if (this.house === house) return;
    const moved = this.house !== undefined;
    this.house = house;
    this.passwords.set(house.name, house.password);
    const wish = net.phone.wish?.name;
    if (wish === undefined ? !moved : !net.points().some((p) => p.name === wish)) net.joins(net.phone, house.name, house.password, this.clock(), 1);
  }
  /** The phone is in this network, or in another box of the same one. */
  isIn(point: AccessPoint): boolean {
    const to = this.net.phone.link?.to;
    return !!to && (to === point || to.like === point);
  }
  /** Where the page is that stands between the phone and the internet. */
  get welcome(): string | undefined {
    const { phone } = this.net;
    return this.net.wayOut(phone) === 'page' ? `http://${phone.link!.to.gateway}/` : undefined;
  }

  /** The password is known or not needed. */
  knows(name: string): boolean {
    const point = this.net.points().find((p) => p.name === name);
    return !point?.password || this.passwords.has(name);
  }
  join(name: string, password = this.passwords.get(name) ?? ''): void {
    this.refused = undefined;
    this.passwords.set(name, password);
    this.net.joins(this.net.phone, name, password, this.clock(), 1);
    this.version++;
  }

  // Pages

  /** Nothing is there yet, and something is on its way. */
  get busy(): boolean {
    return this.loading.length > 0;
  }
  get canGoBack(): boolean {
    return this.past.length > (this.trouble || this.login ? 0 : 1);
  }

  /** What somebody wrote into the bar. */
  type(text: string): void {
    const to = typedAddress(text);
    if (to) this.open(to);
    else this.fail('address', text);
  }
  open(address: string, more: Omit<Question, 'address'> = {}): void {
    this.load({ ...more, address }, 0);
  }
  reload(): void {
    if (this.asked) this.load(this.asked, 0, true);
  }
  back(): void {
    // Where there was trouble, the last one of the list is the last one that worked.
    if (!this.trouble && !this.login) this.past.pop();
    const to = this.past.at(-1);
    if (to) this.open(to);
    else this.home();
  }
  /** Closes the page. */
  home(): void {
    this.leave();
    this.past.length = 0;
    this.page = this.trouble = this.asked = this.login = undefined;
    this.address = '';
    this.version++;
  }
  /** Name and password for a board that asks for them. */
  enter(name: string, password: string): void {
    const { login, asked } = this;
    if (!login || !asked) return;
    this.logins.set(originOf(login.address), `Basic ${btoa(toBytes(`${name}:${password}`))}`);
    this.load(asked, 0);
  }

  private load(question: Question, hops: number, again = false): void {
    for (const { exchange } of this.loading) exchange.stop(this.clock());
    this.loading = [];
    this.refresh = undefined;
    if (!again && !hops) this.scroll = 0;
    this.asked = hops ? { address: question.address } : question;
    this.address = shortOf(question.address);
    this.version++;
    this.loading.push({ exchange: this.send(question), done: (x) => this.arrived(x, question, hops) });
  }

  /** Sends a question with everything that a browser puts into it. */
  private send(q: Question): Exchange {
    const origin = originOf(q.address);
    const jar = [...(this.cookies.get(origin) ?? [])].map(([k, v]) => `${k}=${v}`).join('; ');
    const login = this.logins.get(origin);
    const has = (name: string) => q.headers?.some(([k]) => k.toLowerCase() === name);
    const headers: Pair[] = [...(q.headers ?? []), ...(has('accept') ? [] : [['Accept', '*/*'] as const]), ...(jar ? [['Cookie', jar] as const] : []), ...(login && !has('authorization') ? [['Authorization', login] as const] : [])];
    return this.net.ask(this.net.phone, { ...q, headers }, this.clock());
  }

  private arrived(x: Exchange, question: Question, hops: number): void {
    if (x.trouble && !(x.trouble === 'late' && x.reader.body)) {
      this.fail(x.trouble, question.address);
      return;
    }
    this.takeCookies(x, question.address);
    const { reader } = x;
    const { status } = reader;
    const to = reader.header('Location');
    if (to && moved(status)) {
      if (hops >= HOPS) this.fail('loop', question.address);
      else {
        const next = addressOn(question.address, to);
        // 307 and 308 keep the form. All others go on with a plain question.
        this.load(status >= 307 ? { ...question, address: next } : { address: next }, hops + 1);
      }
      return;
    }
    const wants = /^Basic(?:.*realm="([^"]*)")?/i.exec(reader.header('WWW-Authenticate') ?? '');
    if (status === 401 && wants) {
      const origin = originOf(question.address);
      this.login = { address: question.address, realm: wants[1] ?? '', wrong: this.logins.has(origin) };
      this.logins.delete(origin);
      this.version++;
      return;
    }
    if (isLive(reader)) {
      this.show(question, x, pictureAsPage(question.address));
      return;
    }
    const body = bodyOf(reader);
    const type = reader.header('Content-Type') ?? (/^\s*</.test(body) ? 'text/html' : 'text/plain');
    if (/^image\//i.test(type)) return this.show(question, x, pictureAsPage(dataOf(body, type.replace(/;.*$/s, ''))));
    const { text, odd } = lettersOf(body, type, this.turkish);
    const more = readRefresh(reader.header('Refresh') ?? '');
    const page = /html/i.test(type) ? text : asPage(text);
    const first = dressPage(page);
    const files = new Map<string, string | undefined>();
    const wanted = [...new Set(first.wants)].slice(0, MOST);
    let left = wanted.length;
    const ready = () => {
      const { html } = wanted.length ? dressPage(page, files) : first;
      this.show(question, x, html, odd);
      const refresh = first.refresh ?? more;
      if (refresh) this.refresh = { at: this.clock() + refresh.after, to: refresh.to && addressOn(question.address, refresh.to) };
    };
    if (!left) return ready();
    const missing: string[] = [];
    for (const want of wanted) {
      const address = addressOn(question.address, want);
      this.loading.push({
        exchange: this.send({ address }),
        done: (y) => {
          if (y.trouble === 'internet') missing.push(address);
          if (!y.trouble && y.reader.status < 400) files.set(want, fromBytes(bodyOf(y.reader)));
          if (--left) return;
          ready();
          if (missing.length) this.hint('internet', missing.join(' '));
        },
      });
    }
  }

  private show(question: Question, x: Exchange, html: string, odd = false): void {
    const { status } = x.reader;
    const live = isLive(x.reader);
    const open = !x.done && !live;
    const { address } = question;
    const same = this.page?.address === address;
    this.leave(true);
    const token = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    const kept = this.kept.get(originOf(address)) ?? {};
    this.page = { key: ++this.count, token, address, status, text: framed(html, { token, address, kept, scroll: same ? this.scroll : 0 }) };
    if (!same) this.scroll = 0;
    this.trouble = this.login = undefined;
    if (this.past.at(-1) !== address) this.past.push(address);
    if (this.past.length > 50) this.past.shift();
    if (odd) this.hint('letters');
    if (open) this.hint('open');
    if (open) this.lingers = x;
    // The picture in the page takes it over.
    if (live) this.waiting = { address, exchange: x };
    if (status >= 400) this.hint('status', String(status));
    this.version++;
  }

  private fail(why: Failure, address: string): void {
    this.leave();
    this.page = this.login = undefined;
    this.trouble = { why, address };
    this.address = shortOf(address);
    this.version++;
  }

  /** Everything that the present page has under way ends with it. */
  private leave(keepLoading = false): void {
    const now = this.clock();
    if (!keepLoading) {
      for (const { exchange } of this.loading) exchange.stop(now);
      this.loading = [];
    }
    for (const { exchange } of this.errands.values()) exchange.stop(now);
    this.errands.clear();
    this.waiting?.exchange.stop(now);
    this.waiting = undefined;
    this.lingers?.stop(now);
    this.lingers = undefined;
    for (const id of [...this.streams.keys()]) this.hang(id);
    this.hints.clear();
    this.refresh = undefined;
  }

  private hint(what: Hint, about = ''): void {
    if (this.hints.get(what) === about) return;
    this.hints.set(what, about.slice(0, 300));
    this.version++;
  }

  private takeCookies(x: Exchange, address: string): void {
    for (const [name, value] of x.reader.headers) {
      const m = /^set-cookie$/i.test(name) && /^\s*([^=;\s]+)=([^;]*)(.*)$/s.exec(value);
      if (!m) continue;
      const jar = this.cookies.get(originOf(address)) ?? new Map<string, string>();
      if (/max-age=0\b/i.test(m[3]!)) jar.delete(m[1]!);
      else jar.set(m[1]!, m[2]!.trim());
      this.cookies.set(originOf(address), jar);
    }
  }

  // Time

  /** Looks what has come in the meantime. */
  look(): void {
    const now = this.clock();
    const { net } = this;
    this.settle();
    const standing = net.standing(net.phone, now);
    if (standing === 'refused') {
      // It asks again instead of trying the same words for ever.
      const { name, password } = net.phone.wish!;
      const full = net.points().some((p) => p.name === name && (!p.password || p.password === password));
      this.refused = { name, full };
      if (!full) this.passwords.delete(name);
      net.parts(net.phone);
    }
    for (const one of [...this.loading]) {
      const { exchange } = one;
      exchange.look(now);
      const { reader } = exchange;
      const enough = reader.first !== undefined && (isLive(reader) || (reader.endless && reader.body.length > 0 && exchange.quiet(now) > QUIET));
      if ((!exchange.done && !enough) || !this.loading.includes(one)) continue;
      this.loading.splice(this.loading.indexOf(one), 1);
      one.done(exchange);
    }
    for (const [id, e] of [...this.errands]) {
      const { reader } = e.exchange.look(now);
      if (e.picture && !e.parts && reader.first !== undefined && isLive(reader)) e.parts = new Parts(reader.header('Content-Type')!);
      if (e.parts) {
        const last = e.parts.add(reader.body).at(-1);
        reader.body = '';
        // Only the newest picture counts: the others are over already.
        if (last) this.tell?.({ id, what: 'picture', type: last.type || 'image/jpeg', body: last.body });
      }
      if (!e.exchange.done) continue;
      const { exchange: x } = e;
      const to = reader.header('Location');
      if (!x.trouble && to && moved(reader.status) && e.hops < HOPS) {
        const address = addressOn(e.question.address, to);
        const question = reader.status >= 307 ? { ...e.question, address } : { address, headers: e.question.headers, patience: e.question.patience };
        Object.assign(e, { question, hops: e.hops + 1, exchange: this.send(question) });
        continue;
      }
      this.errands.delete(id);
      if (x.trouble === 'internet') this.hint('internet', x.to ? `${x.to.scheme}://${x.to.host}` : '');
      if (e.parts) this.tell?.({ id, what: 'over' });
      else this.tell?.(x.trouble ? { id, trouble: x.trouble } : { id, status: reader.status, reason: /^\S+\s+\d+\s?(.*)$/.exec(reader.first ?? '')?.[1] ?? '', headers: reader.headers, body: bodyOf(reader), address: e.question.address });
    }
    for (const [id, s] of [...this.streams]) this.flow(id, s, now);
    if (this.refresh && now >= this.refresh.at && !this.loading.length) {
      const { to } = this.refresh;
      this.refresh = undefined;
      if (to && to !== this.page?.address) this.open(to);
      else this.reload();
    }
    // Whatever the network shows may be in the list of the phone.
    const seen = `${net.version} ${net.broker.version} ${standing}`;
    if (seen !== this.seen) this.version++;
    this.seen = seen;
  }

  /** Hands on what came over a line that stays open. */
  private flow(id: unknown, s: Stream, now: number): void {
    if (s.line) {
      if (!s.open && now >= s.line.since) {
        s.open = true;
        this.tell?.({ id, what: 'open' });
      }
      for (let f = s.line.inbox.take(now); f; f = s.line.inbox.take(now)) this.tell?.({ id, what: 'said', data: f.data, binary: f.binary });
      if (s.line.open(now)) return;
      this.streams.delete(id);
      this.tell?.({ id, what: 'closed', clean: s.open });
      return;
    }
    if (s.again !== undefined) {
      if (now < s.again) return;
      delete s.again;
      s.exchange = this.send({ address: s.address, headers: [['Accept', 'text/event-stream']], patience: Infinity });
      Object.assign(s, { told: 0, rest: '', open: false });
    }
    const x = s.exchange!.look(now);
    const { reader } = x;
    if (!s.open && reader.first !== undefined) {
      if (reader.status !== 200 || !/^text\/event-stream/i.test(reader.header('Content-Type') ?? '')) {
        // The answer is something else. Browsers give up here.
        x.stop(now);
        this.streams.delete(id);
        this.tell?.({ id, what: 'lost', over: true });
        return;
      }
      s.open = true;
      this.tell?.({ id, what: 'open' });
    }
    if (s.open && reader.body.length > s.told) {
      const { events, rest } = readEvents(s.rest + reader.body.slice(s.told));
      [s.rest, s.told] = [rest, reader.body.length];
      for (const e of events) this.tell?.({ id, what: 'said', type: fromBytes(e.type), data: e.data, last: e.id });
    }
    if (!x.done) return;
    if (x.trouble === 'internet') this.hint('internet', s.address);
    this.tell?.({ id, what: 'lost', over: false });
    s.again = now + AGAIN;
  }

  private hang(id: unknown): void {
    const s = this.streams.get(id);
    if (!s) return;
    s.exchange?.stop(this.clock());
    s.line?.leave(this.clock());
    this.streams.delete(id);
  }

  // What a page wants

  /** A message out of the frame. The page may be anything, so nothing in it is taken for granted. */
  hear(d: Record<string, unknown>): void {
    const { page } = this;
    if (!page) return;
    const { id } = d;
    const to = addressOn(page.address, words(d.address));
    const body = words(d.body, 1e6);
    const now = this.clock();
    switch (d.kind) {
      case 'go': {
        if (!/^https?:/i.test(to)) break;
        // A page that sends the phone in circles would leave nobody a chance to read it.
        if (d.replace && this.past.length > 1) this.past.pop();
        const method = words(d.method, 10) || 'GET';
        this.open(to.replace(/#.*$/, ''), method === 'GET' ? {} : { method, body, headers: pairsOf(d.headers) });
        break;
      }
      case 'reload':
        this.reload();
        break;
      case 'back':
        this.back();
        break;
      case 'ask': {
        if (this.errands.size >= MOST) {
          this.tell?.({ id, trouble: 'refused' });
          break;
        }
        const address = to.replace(/#.*$/, '');
        const question: Question = { address, method: words(d.method, 10) || 'GET', headers: pairsOf(d.headers).filter(([k]) => !/^(host|content-length|connection)$/i.test(k)), body, patience: 20 };
        // The stream that the page is about is on its way already.
        const mine = d.picture === true && this.waiting?.address === address ? this.waiting.exchange : undefined;
        if (mine) this.waiting = undefined;
        this.errands.set(id, { question, exchange: mine ?? this.send(question), hops: 0, picture: d.picture === true });
        break;
      }
      case 'stop':
        this.errands.get(id)?.exchange.stop(now);
        this.errands.delete(id);
        this.hang(id);
        break;
      case 'events':
        if (this.streams.size < MOST) this.streams.set(id, { address: to, open: false, told: 0, rest: '', again: now });
        break;
      case 'dial': {
        const line = this.streams.size < MOST ? this.net.dial(this.net.phone, to, now) : undefined;
        if (line) this.streams.set(id, { address: to, line, open: false, told: 0, rest: '' });
        else {
          if (!this.isNear(to)) this.hint('internet', to);
          this.tell?.({ id, what: 'closed', clean: false });
        }
        break;
      }
      case 'say':
        this.streams.get(id)?.line?.say(body || words(d.data, 1e6), d.binary === true, now);
        break;
      case 'hang':
        this.hang(id);
        this.tell?.({ id, what: 'closed', clean: true });
        break;
      case 'keep': {
        const origin = originOf(page.address);
        const all = { ...this.kept.get(origin) };
        const name = words(d.name, 200);
        if (typeof d.value === 'string') all[name] = words(d.value, 50_000);
        else delete all[name];
        this.kept.set(origin, all);
        break;
      }
      case 'scroll':
        if (typeof d.y === 'number' && Number.isFinite(d.y)) this.scroll = Math.max(0, d.y);
        break;
      case 'sync':
        this.hint('sync');
        break;
      case 'fault':
        this.hint('fault', words(d.words, 200));
        break;
      case 'box':
        this.hint('box', words(d.words, 200));
        break;
    }
  }

  /** The page wanted to leave without asking the script in front of it. */
  strayed(): void {
    if (this.page) this.fail('away', this.page.address);
  }

  /** The frame is gone, for example because the person looks at something else on the desk. */
  unseen(): void {
    for (const id of [...this.errands.keys()]) this.hear({ kind: 'stop', id });
    for (const id of [...this.streams.keys()]) this.hang(id);
  }

  private isNear(address: string): boolean {
    const ip = this.net.resolve(this.net.phone, readAddress(address)?.host ?? '', this.clock());
    return ip !== undefined && !this.net.outside(this.net.phone, ip);
  }
}

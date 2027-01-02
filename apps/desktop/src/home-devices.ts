import { md5, Reader, toBytes, fromBytes } from '@coff/sketch';
import { readEvents } from './net-page.ts';
import { bytesOf, WireError, type Wire, type Wires, type WireTrouble } from './wires.ts';

/**
 * Lights, switches and values that people have at home. Each device is asked in the words that its makers describe:
 * WLED with its JSON API, Tasmota with its web requests, ESPHome with its web server and the events of it.
 * The person types the address. Nothing is searched, and nothing is switched without a click.
 */

export type HomeKind = 'wled' | 'tasmota' | 'esphome';

/** `password`: it wants one, or another one. `other`: what answers there is something else. */
export type HomeTrouble = WireTrouble | 'password' | 'other' | 'late' | 'large';
export class HomeError extends Error {
  readonly why: HomeTrouble;
  constructor(why: HomeTrouble) {
    super(why);
    this.why = why;
  }
}

/** Something of a device that can be looked at or switched. */
export interface Thing {
  id: string;
  name: string;
  kind: 'light' | 'switch' | 'value';
  on?: boolean;
  /** What a value says, with its unit. */
  said?: string;
  /** Brightness, 0 to 1. */
  level?: number;
  colour?: readonly [r: number, g: number, b: number];
}
export interface Seen {
  name: string;
  version: string;
  things: Thing[];
}

// ---- Asking over HTTP

const PATIENCE = 8000;
const MOST = 256 * 1024;
const THINGS = 200;

const headOf = (method: string, path: string, host: string, headers: readonly (readonly [string, string])[], body: string): string =>
  `${method} ${path} HTTP/1.1\r\n${[['Host', host], ...headers, ...(body || method === 'POST' ? [['Content-Length', String(body.length)]] : []), ['Connection', 'close']].map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n${body}`;

/** One device behind one address. */
export class Reach {
  private readonly wires: Wires;
  private readonly host: string;
  private readonly port: number;
  constructor(wires: Wires, host: string, port: number) {
    [this.wires, this.host, this.port] = [wires, host, port];
  }

  private call(heard: (bytes: string) => void, gone: () => void): Promise<Wire> {
    return this.wires.open(this.host, this.port, true, heard, gone).catch((e: unknown) => {
      throw new HomeError(e instanceof WireError ? e.why : 'failed');
    });
  }
  private get name(): string {
    return this.port === 80 ? this.host : `${this.host}:${this.port}`;
  }

  async ask(method: 'GET' | 'POST', path: string, headers: readonly (readonly [string, string])[] = [], body = ''): Promise<Reader> {
    const reader = new Reader(true);
    let size = 0;
    let over = false;
    let wire: Wire | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await new Promise<void>((ok, no) => {
        timer = setTimeout(() => no(new HomeError('late')), PATIENCE);
        const look = () => {
          if (reader.broken) no(new HomeError('other'));
          else if (size > MOST) no(new HomeError('large'));
          else if (reader.done) ok();
        };
        this.call(
          (bytes) => ((size += bytes.length), reader.add(bytes), look()),
          () => (reader.end(), look()),
          // A line that opens when nobody waits any more is closed at once.
        ).then((w) => (over ? w.close() : ((wire = w), w.send(headOf(method, path, this.name, headers, body)))), no);
      });
    } finally {
      over = true;
      clearTimeout(timer);
      wire?.close();
    }
    if (!reader.status) throw new HomeError('other');
    return reader;
  }

  /** Listens to an answer that never ends. Gives the answer when it is no good one, otherwise what hangs up. */
  async listen(path: string, headers: readonly (readonly [string, string])[], heard: (piece: string) => void, gone: () => void): Promise<Reader | (() => void)> {
    const reader = new Reader(true);
    let over = false;
    let open = false;
    let wire: Wire | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await new Promise<void>((ok, no) => {
        timer = setTimeout(() => no(new HomeError('late')), PATIENCE);
        const look = () => {
          if (reader.broken || reader.body.length > MOST) return no(new HomeError('other'));
          if (reader.first === undefined) return reader.done ? no(new HomeError('other')) : undefined;
          ok();
          if (reader.status !== 200 || over) return;
          open = true;
          const { body } = reader;
          reader.body = '';
          if (body) heard(body);
        };
        this.call(
          (bytes) => over || (reader.add(bytes), look()),
          () => {
            reader.end();
            look();
            if (open && !over) gone();
            over = true;
          },
        ).then((w) => (over ? w.close() : ((wire = w), w.send(headOf('GET', path, this.name, [['Accept', 'text/event-stream'], ...headers], '')))), no);
      });
    } catch (e) {
      over = true;
      wire?.close();
      throw e;
    } finally {
      clearTimeout(timer);
    }
    const stop = () => ((over = true), wire?.close());
    if (reader.status === 200) return stop;
    stop();
    return reader;
  }
}

// ---- What came is foreign: everything is looked at before it is used

type Json = Record<string, unknown>;
const isBox = (x: unknown): x is Json => typeof x === 'object' && x !== null && !Array.isArray(x);
const box = (x: unknown): Json => (isBox(x) ? x : {});
const words = (x: unknown, most = 80): string => (typeof x === 'string' ? x : typeof x === 'number' || typeof x === 'boolean' ? String(x) : '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, most);
const share = (x: unknown, whole: number): number | undefined => (typeof x === 'number' && x >= 0 ? Math.min(1, x / whole) : undefined);
const byte = (x: unknown): number => (typeof x === 'number' ? Math.min(255, Math.max(0, Math.round(x))) : 0);
function parse(reader: Reader): Json {
  let got: unknown;
  try {
    got = JSON.parse(fromBytes(reader.body));
  } catch {
    throw new HomeError('other');
  }
  if (!isBox(got)) throw new HomeError('other');
  return got;
}
const fine = (reader: Reader): Reader => {
  if (reader.status === 401 || reader.status === 403) throw new HomeError('password');
  if (reader.status !== 200) throw new HomeError('other');
  return reader;
};

export interface Login {
  user: string;
  password: string;
}

/** What the window needs of a device. `more` is called whenever something new came. */
export interface HomeDevice {
  /** Undefined until the first answer. */
  readonly seen: Seen | undefined;
  /** Why there is nothing new. */
  readonly trouble: HomeTrouble | undefined;
  start(more: () => void): void;
  stop(): void;
  turn(thing: Thing, on: boolean): Promise<void>;
  dim(thing: Thing, level: number): Promise<void>;
}

/** Milliseconds between two questions, and until a new try. */
const TURN = 2500;
const AGAIN = 5000;

/** A device that only speaks when it is asked. */
abstract class Asked implements HomeDevice {
  seen: Seen | undefined;
  trouble: HomeTrouble | undefined;
  protected readonly reach: Reach;
  private more: (() => void) | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private turnNo = 0;

  constructor(reach: Reach) {
    this.reach = reach;
  }
  protected abstract read(): Promise<Seen>;
  abstract turn(thing: Thing, on: boolean): Promise<void>;
  abstract dim(thing: Thing, level: number): Promise<void>;

  start(more: () => void): void {
    this.more = more;
    void this.look();
  }
  stop(): void {
    this.turnNo++;
    this.more = undefined;
    clearTimeout(this.timer);
  }
  /** Asks now, and then again and again as long as somebody looks. */
  protected async look(): Promise<void> {
    const mine = ++this.turnNo;
    clearTimeout(this.timer);
    try {
      const seen = await this.read();
      if (mine !== this.turnNo) return;
      [this.seen, this.trouble] = [seen, undefined];
    } catch (e) {
      if (mine !== this.turnNo) return;
      this.trouble = e instanceof HomeError ? e.why : 'failed';
    }
    this.more?.();
    // Whoever does not know the password is not asked again and again.
    if (this.more && this.trouble !== 'password') this.timer = setTimeout(() => void this.look(), this.trouble ? AGAIN : TURN);
  }
}

// ---- WLED: https://kno.wled.ge/interfaces/json-api/

class Wled extends Asked {
  protected async read(): Promise<Seen> {
    const all = parse(fine(await this.reach.ask('GET', '/json/si')));
    const [state, info] = [box(all.state), box(all.info)];
    if (typeof state.on !== 'boolean' || !('ver' in info)) throw new HomeError('other');
    const segments = (Array.isArray(state.seg) ? state.seg : []).filter(isBox).slice(0, 32);
    const colour = (s: Json | undefined): Thing['colour'] => {
      const first: unknown = Array.isArray(s?.col) ? s.col[0] : undefined;
      if (Array.isArray(first) && first.length >= 3) return [byte(first[0]), byte(first[1]), byte(first[2])];
      const hex = typeof first === 'string' ? /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})/i.exec(first) : null;
      return hex ? [parseInt(hex[1]!, 16), parseInt(hex[2]!, 16), parseInt(hex[3]!, 16)] : undefined;
    };
    const light = (id: string, name: string, x: Json, s: Json | undefined): Thing => {
      const [level, rgb] = [share(x.bri, 255), colour(s)];
      return { id, name, kind: 'light', on: x.on === true, ...(level !== undefined && { level }), ...(rgb && { colour: rgb }) };
    };
    const name = words(info.name) || 'WLED';
    const things = [light('all', name, state, segments[0])];
    if (segments.length > 1) segments.forEach((s, i) => things.push(light(String(typeof s.id === 'number' ? s.id : i), words(s.n) || `${name} ${i + 1}`, s, s)));
    const leds = box(info.leds);
    // The strip guesses its current from the colours. Zero: nobody told it about its LEDs.
    const current = typeof leds.pwr === 'number' && leds.pwr > 0 ? ` · ${words(leds.pwr)} mA` : '';
    if (typeof leds.count === 'number') things.push({ id: 'leds', name: 'LED', kind: 'value', said: words(leds.count) + current });
    return { name, version: words(info.ver, 30), things };
  }

  private async set(thing: Thing, what: Json): Promise<void> {
    // A part of the strip goes by its number, all of it by the state itself.
    const body = JSON.stringify(thing.id === 'all' ? what : { seg: [{ id: Number(thing.id), ...what }] });
    fine(await this.reach.ask('POST', '/json/state', [['Content-Type', 'application/json']], body));
    await this.look();
  }
  turn(thing: Thing, on: boolean): Promise<void> {
    return this.set(thing, { on });
  }
  dim(thing: Thing, level: number): Promise<void> {
    return this.set(thing, { on: true, bri: Math.max(1, Math.round(level * 255)) });
  }
}

// ---- Tasmota: https://tasmota.github.io/docs/Commands/#with-web-requests

/** Measured values by their names in the answers. Others are shown without a unit. */
const UNITS: Readonly<Record<string, string>> = { Humidity: '%', Illuminance: 'lx', Power: 'W', ApparentPower: 'VA', ReactivePower: 'var', Voltage: 'V', Current: 'A', Total: 'kWh', Yesterday: 'kWh', Today: 'kWh', CarbonDioxide: 'ppm', eCO2: 'ppm', TVOC: 'ppb', Distance: 'cm' };

class Tasmota extends Asked {
  private readonly login: Login;
  constructor(reach: Reach, login: Login) {
    super(reach);
    this.login = login;
  }

  private async command(line: string): Promise<Json> {
    // The name is always "admin": the device has no other.
    const who = this.login.password ? `user=${encodeURIComponent(this.login.user || 'admin')}&password=${encodeURIComponent(this.login.password)}&` : '';
    const got = parse(fine(await this.reach.ask('GET', `/cm?${who}cmnd=${encodeURIComponent(line)}`)));
    // Older ones say so with a good answer.
    if (typeof got.WARNING === 'string' && /password/i.test(got.WARNING)) throw new HomeError('password');
    return got;
  }

  protected async read(): Promise<Seen> {
    const all = await this.command('Status 0');
    const [status, now, sensors] = [box(all.Status), box(all.StatusSTS), box(all.StatusSNS)];
    if (!isBox(all.Status) || !isBox(all.StatusSTS)) throw new HomeError('other');
    const friendly = (Array.isArray(status.FriendlyName) ? status.FriendlyName : [status.FriendlyName]).map((n) => words(n));
    const name = words(status.DeviceName) || friendly[0] || 'Tasmota';
    const power = Object.keys(now).filter((k) => /^POWER\d{0,2}$/.test(k));
    const level = share(now.Dimmer, 100);
    const rgb = typeof now.Color === 'string' ? /^(\d+),(\d+),(\d+)/.exec(now.Color) ?? /^([\da-f]{2})([\da-f]{2})([\da-f]{2})/i.exec(now.Color) : null;
    const things = power.map((id, i): Thing => {
      // The light of a device comes behind its relays.
      const light = level !== undefined && i === power.length - 1;
      const said = words(now[id]);
      const on = /^(?:on|1|true)$/i.test(said) ? true : /^(?:off|0|false)$/i.test(said) ? false : undefined;
      return {
        id,
        name: friendly[i] || (power.length > 1 ? `${name} ${i + 1}` : name),
        kind: light ? 'light' : 'switch',
        ...(on !== undefined ? { on } : { said }),
        ...(light && { level }),
        ...(light && rgb && { colour: [1, 2, 3].map((n) => Math.min(255, parseInt(rgb[n]!, String(now.Color).includes(',') ? 10 : 16))) as [number, number, number] }),
      };
    });
    const units: Readonly<Record<string, string>> = { ...UNITS, Temperature: `°${words(sensors.TempUnit, 2) || 'C'}`, DewPoint: `°${words(sensors.TempUnit, 2) || 'C'}`, Pressure: words(sensors.PressureUnit, 8) || 'hPa' };
    const value = (path: string, key: string, x: unknown) => {
      if (typeof x !== 'number' && typeof x !== 'string') return;
      things.push({ id: path, name: path, kind: 'value', said: typeof x === 'number' && units[key] ? `${words(x)} ${units[key]}` : words(x) });
    };
    for (const [key, x] of Object.entries(sensors)) {
      if (/^(?:Time|\w+Unit)$/.test(key)) continue;
      if (isBox(x)) for (const [k, y] of Object.entries(x)) value(`${words(key, 40)} ${words(k, 40)}`, k, y);
      else value(words(key, 40), key, x);
    }
    return { name, version: words(box(all.StatusFWR).Version, 30), things: things.slice(0, THINGS) };
  }

  async turn(thing: Thing, on: boolean): Promise<void> {
    // Somebody may have given ON and OFF other names. Then nobody knows which one it is.
    await this.command(`${thing.id.replace('POWER', 'Power')} ${thing.on === undefined ? 'TOGGLE' : on ? 'ON' : 'OFF'}`);
    await this.look();
  }
  async dim(_: Thing, level: number): Promise<void> {
    await this.command(`Dimmer ${Math.max(1, Math.round(level * 100))}`);
    await this.look();
  }
}

// ---- ESPHome: https://esphome.io/web-api/

const hash = (text: string): string => Array.from(md5(bytesOf(text)), (b) => b.toString(16).padStart(2, '0')).join('');
/** The answer to "who are you": Basic, or Digest as RFC 2617 has it. */
export function answerTo(asked: string, { user, password }: Login, method: string, path: string, count: number, own: string): string | undefined {
  const [u, p] = [toBytes(user), toBytes(password)];
  if (/^basic\b/i.test(asked)) return `Basic ${btoa(`${u}:${p}`)}`;
  if (!/^digest\b/i.test(asked)) return undefined;
  const of = (key: string) => new RegExp(`\\b${key}=(?:"([^"]*)"|([^\\s,]*))`, 'i').exec(asked)?.slice(1).find((x) => x !== undefined);
  const [realm, nonce, opaque] = [of('realm') ?? '', of('nonce') ?? '', of('opaque')];
  const secret = hash(`${u}:${realm}:${p}`);
  const what = hash(`${method}:${path}`);
  const nc = count.toString(16).padStart(8, '0');
  const quality = /\bauth\b/.test(of('qop') ?? '');
  const response = hash(quality ? `${secret}:${nonce}:${nc}:${own}:auth:${what}` : `${secret}:${nonce}:${what}`);
  const quoted = (x: string) => `"${x.replace(/["\\]/g, '\\$&')}"`;
  return `Digest username=${quoted(u)}, realm=${quoted(realm)}, nonce=${quoted(nonce)}, uri=${quoted(path)}, ${quality ? `qop=auth, nc=${nc}, cnonce=${quoted(own)}, ` : ''}response=${quoted(response)}${opaque !== undefined ? `, opaque=${quoted(opaque)}` : ''}`;
}

const SWITCHES: readonly string[] = ['switch', 'fan'];

class EspHome implements HomeDevice {
  trouble: HomeTrouble | undefined;
  private name = '';
  private greeted = false;
  private readonly things = new Map<string, Thing>();
  private readonly reach: Reach;
  private readonly login: Login;
  private more: (() => void) | undefined;
  private hang: (() => void) | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private turnNo = 0;
  private count = 0;
  private asked = '';

  constructor(reach: Reach, login: Login) {
    this.reach = reach;
    this.login = login;
  }
  get seen(): Seen | undefined {
    if (!this.greeted) return undefined;
    const order = { light: 0, switch: 1, value: 2 };
    return { name: this.name || 'ESPHome', version: '', things: [...this.things.values()].sort((a, b) => order[a.kind] - order[b.kind] || a.name.localeCompare(b.name)) };
  }

  /** What stands in front of a question, once the device has asked who we are. */
  private who(method: string, path: string): [string, string][] {
    const own = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
    const said = this.asked && this.login.password ? answerTo(this.asked, this.login, method, path, ++this.count, own) : undefined;
    return said ? [['Authorization', said]] : [];
  }
  /** True: the device wants to know who asks, and another try makes sense. */
  private challenged(reader: Reader, before: string): boolean {
    if (reader.status !== 401) return false;
    this.asked = reader.header('WWW-Authenticate') ?? '';
    return !!this.login.password && !!this.asked && !before;
  }

  start(more: () => void): void {
    this.more = more;
    void this.listen();
  }
  stop(): void {
    this.turnNo++;
    this.more = undefined;
    clearTimeout(this.timer);
    this.hang?.();
    this.hang = undefined;
  }

  private async listen(): Promise<void> {
    const mine = ++this.turnNo;
    clearTimeout(this.timer);
    let rest = '';
    const again = (why: HomeTrouble) => {
      if (mine !== this.turnNo) return;
      this.trouble = why;
      this.more?.();
      if (why !== 'password') this.timer = setTimeout(() => void this.listen(), AGAIN);
    };
    const heard = (piece: string) => {
      if (mine !== this.turnNo) return;
      const got = readEvents(rest + piece);
      rest = got.rest.slice(-MOST);
      for (const e of got.events) this.event(e.type, fromBytes(e.data));
      if (this.greeted && got.events.length) (this.trouble = undefined), this.more?.();
    };
    try {
      for (let before = ''; ; before = this.asked) {
        const got = await this.reach.listen('/events', this.who('GET', '/events'), heard, () => again('failed'));
        if (typeof got === 'function') {
          if (mine !== this.turnNo) return got();
          this.hang = got;
          return;
        }
        if (this.challenged(got, before)) continue;
        fine(got);
        return again('other');
      }
    } catch (e) {
      again(e instanceof HomeError ? e.why : 'failed');
    }
  }

  private event(type: string, data: string): void {
    if (type !== 'ping' && type !== 'state' && type !== 'state_detail_all') return;
    let got: unknown;
    try {
      got = data ? JSON.parse(data) : {};
    } catch {
      return;
    }
    const x = box(got);
    if (type === 'ping') {
      this.greeted = true;
      this.name = words(x.title) || this.name;
      return;
    }
    // Since version 2026 the address is in "id", for a while it was in "name_id". Before that the two parts stood together with a line in between.
    const id = typeof x.name_id === 'string' ? x.name_id : x.id;
    if (typeof id !== 'string' || id.length > 400) return;
    const at = id.includes('/') ? id.indexOf('/') : id.indexOf('-');
    if (at < 1) return;
    const [domain, rest] = [id.slice(0, at), id.slice(at + 1)];
    if (!/^[a-z_]+$/.test(domain) || !rest || (!this.things.has(id) && this.things.size >= THINGS)) return;
    this.greeted = true;
    const before = this.things.get(id);
    const kind = domain === 'light' ? 'light' : SWITCHES.includes(domain) ? 'switch' : 'value';
    const state = words(x.state);
    // A button has nothing to say.
    if (kind === 'value' && !state) return;
    const named = words(x.name) && words(x.device) ? `${words(x.device)} ${words(x.name)}` : words(x.name);
    const level = share(x.brightness, 255);
    const c = box(x.color);
    this.things.set(id, {
      id,
      kind,
      name: named || before?.name || words(rest).replace(/[/_]/g, ' '),
      ...(kind === 'value' ? { said: state } : { on: x.value === true || /^on$/i.test(state) }),
      ...(kind === 'light' && level !== undefined && { level }),
      ...(kind === 'light' && 'r' in c && { colour: [byte(c.r), byte(c.g), byte(c.b)] as const }),
    });
  }

  private async post(thing: Thing, action: string): Promise<void> {
    const at = thing.id.includes('/') ? thing.id.indexOf('/') : thing.id.indexOf('-');
    const path = `/${[thing.id.slice(0, at), ...thing.id.slice(at + 1).split('/')].map(encodeURIComponent).join('/')}/${action}`;
    for (let before = ''; ; before = this.asked) {
      const got = await this.reach.ask('POST', path, this.who('POST', path));
      if (!this.challenged(got, before)) return void fine(got);
    }
  }
  turn(thing: Thing, on: boolean): Promise<void> {
    return this.post(thing, on ? 'turn_on' : 'turn_off');
  }
  dim(thing: Thing, level: number): Promise<void> {
    return this.post(thing, `turn_on?brightness=${Math.max(1, Math.round(level * 255))}`);
  }
}

export function homeDevice(kind: HomeKind, reach: Reach, login: Login): HomeDevice {
  return kind === 'wled' ? new Wled(reach) : kind === 'tasmota' ? new Tasmota(reach, login) : new EspHome(reach, login);
}

/** `http://192.168.1.20:8080/` as people copy it. Undefined when this leads nowhere. */
export function addressOf(typed: string, usual: number): { host: string; port: number } | undefined {
  const m = /^(?:[a-z]+:\/\/)?(\[[\da-f:.]+\]|[a-z\d](?:[a-z\d.-]*[a-z\d])?)(?::(\d{1,5}))?(?:\/.*)?$/i.exec(typed.trim());
  const port = m?.[2] ? Number(m[2]) : usual;
  return m && m[1]!.length <= 253 && port > 0 && port < 65536 ? { host: m[1]!.toLowerCase(), port } : undefined;
}

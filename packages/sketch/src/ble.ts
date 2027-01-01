import type { World } from './machine.ts';

/**
 * Bluetooth Low Energy around the desk. Every device is a `Radio`: the boards, whatever library their program uses,
 * and the phone. A radio can say who it is (`Advert`), listen (`Scan`), call another one, and offer services with
 * values. Two that are connected share a `Link`. All moments are seconds of the circuit.
 *
 * What happens to a radio later stands in its own list and runs in `tend`, which its owner calls again and again.
 * So a program that never looks at its radio does not hear anything, as on a real board.
 */

/** What may be done with a value. The bits of the Bluetooth specification (Core, Vol 3, Part G, 3.3.1.1). */
export const CAN = { broadcast: 1, read: 2, quick: 4, write: 8, notify: 16, indicate: 32 } as const;

/** Reasons and errors with the numbers of the specification (Core, Vol 1, Part F, and Vol 3, Part F, 3.4.1.1). */
export const WHY = { vanished: 0x08, they: 0x13, we: 0x16, unanswered: 0x22 } as const;
export const NO = { read: 0x02, write: 0x03, long: 0x0d, unlikely: 0x0e } as const;

// ---- names of things

/** The end of every short name: 180f stands for 0000180f-0000-1000-8000-00805f9b34fb. */
const BASE = '-0000-1000-8000-00805f9b34fb';
/** The whole name, small letters. */
export const wide = (uuid: string): string => (uuid.length > 8 ? uuid : uuid.padStart(8, '0') + BASE);
/** The shortest way to write a name. */
export const short = (uuid: string): string => {
  const all = wide(uuid);
  return !all.endsWith(BASE) ? all : all.startsWith('0000') ? all.slice(4, 8) : all.slice(0, 8);
};
export const same = (a: string, b: string): boolean => wide(a) === wide(b);
/** Four or eight letters, or 32 with dashes. Undefined: no name. */
export function readUuid(text: string): string | undefined {
  const t = text.trim().toLowerCase().replace(/^0x/, '');
  if (/^(?:[\da-f]{4}|[\da-f]{8})$/.test(t)) return t;
  const plain = t.replaceAll('-', '');
  return /^[\da-f]{32}$/.test(plain) ? plain.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5') : undefined;
}
/** As it goes through the air: the last byte first. */
export const uuidBytes = (uuid: string): number[] => (uuid.replaceAll('-', '').match(/../g) ?? []).map((b) => parseInt(b, 16)).reverse();
export const bytesUuid = (bytes: readonly number[]): string => readUuid([...bytes].reverse().map((b) => b.toString(16).padStart(2, '0')).join('')) ?? '';

// ---- what a device says about itself

/** Kinds of data in an advertisement (Bluetooth Assigned Numbers, 2.3). */
export const AD = { flags: 0x01, some16: 0x02, all16: 0x03, some32: 0x04, all32: 0x05, some128: 0x06, all128: 0x07, cut: 0x08, name: 0x09, power: 0x0a, speed: 0x12, data16: 0x16, look: 0x19, data32: 0x20, data128: 0x21, maker: 0xff } as const;
/** Bytes in one advertisement. */
export const AD_ROOM = 31;
export const piece = (kind: number, bytes: readonly number[]): number[] => [bytes.length + 1, kind, ...bytes];

/** The pieces of an advertisement. */
export function* pieces(bytes: readonly number[]): Iterable<{ kind: number; bytes: number[] }> {
  for (let i = 0; i + 1 < bytes.length && bytes[i]!; i += bytes[i]! + 1) yield { kind: bytes[i + 1]!, bytes: bytes.slice(i + 2, i + 1 + bytes[i]!) };
}

export interface Seen {
  name?: string;
  /** Only the beginning of the name was there. */
  cut?: boolean;
  services: string[];
  data: { uuid: string; bytes: number[] }[];
  maker: number[][];
  power?: number;
  look?: number;
  flags?: number;
}
const signed = (b: number): number => (b << 24) >> 24;
export const letters = (bytes: readonly number[]): string => String.fromCharCode(...bytes);

/** Reads an advertisement. */
export function read(...parts: readonly (readonly number[])[]): Seen {
  const out: Seen = { services: [], data: [], maker: [] };
  for (const part of parts) {
    for (const { kind, bytes } of pieces(part)) {
      const size = kind === AD.some16 || kind === AD.all16 ? 2 : kind === AD.some32 || kind === AD.all32 ? 4 : kind === AD.some128 || kind === AD.all128 ? 16 : 0;
      if (size) for (let i = 0; i + size <= bytes.length; i += size) out.services.push(bytesUuid(bytes.slice(i, i + size)));
      else if (kind === AD.name || (kind === AD.cut && out.name === undefined)) {
        out.name = letters(bytes);
        out.cut = kind === AD.cut;
      }
      else if (kind === AD.maker) out.maker.push(bytes);
      else if (kind === AD.power) out.power = signed(bytes[0] ?? 0);
      else if (kind === AD.look) out.look = bytes[0]! | (bytes[1]! << 8);
      else if (kind === AD.flags) out.flags = bytes[0] ?? 0;
      else if (kind === AD.data16 || kind === AD.data32 || kind === AD.data128) {
        const n = kind === AD.data16 ? 2 : kind === AD.data32 ? 4 : 16;
        out.data.push({ uuid: bytesUuid(bytes.slice(0, n)), bytes: bytes.slice(n) });
      }
    }
  }
  return out;
}

/** A number from 0 to 1 that looks like chance, but is the same every time. */
function chance(seed: number): number {
  let n = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b);
  n = Math.imul(n ^ (n >>> 13), 0xc2b2ae35);
  return ((n ^ (n >>> 16)) >>> 0) / 2 ** 32;
}

/** A device calls out who it is, again and again. */
export class Advert {
  /** What everybody gets, and what those get who ask for more. */
  data: readonly number[];
  more: readonly number[];
  /** Somebody may connect. */
  readonly open: boolean;
  /** Answers those who ask for more, even when nobody may connect. */
  readonly asks: boolean;
  readonly since: number;
  readonly until: number;
  /** Mean time between two calls: up to 10 ms of chance come on top (Core, Vol 6, Part B, 4.4.2.2.1). */
  private readonly each: number;

  constructor(data: readonly number[], more: readonly number[], open: boolean, every: number, now: number, until = Infinity, asks = more.length > 0) {
    this.data = data;
    this.more = more;
    this.open = open;
    this.asks = asks;
    this.since = now;
    this.until = until;
    this.each = every + 0.005;
  }
  /** Its calls after one moment and up to another. */
  *calls(after: number, to: number): Iterable<number> {
    for (let n = Math.max(0, Math.floor((after - this.since) / this.each) - 1); ; n++) {
      const at = this.since + 0.005 + n * this.each + 0.005 * (chance(n + Math.round(this.since * 1000)) - 0.5);
      if (at > to || at >= this.until) return;
      if (at > after) yield at;
    }
  }
}

/** One call of a device, as somebody else heard it. */
export interface Report {
  from: Radio;
  at: number;
  /** 0 may be connected to, 2 not but has more to tell, 3 neither, 4 is the answer with more. */
  kind: 0 | 2 | 3 | 4;
  rssi: number;
  data: readonly number[];
}
export interface Scan {
  /** Asks everybody for more. */
  active: boolean;
  /** Listens for `window` seconds in every `every` seconds. */
  every: number;
  window: number;
  since: number;
  until: number;
  heard(report: Report): void;
  over?(now: number): void;
}

// ---- values that a device offers

export interface Attribute {
  uuid: string;
  /** Its number, by which others ask for it. The radio gives it. */
  handle: number;
  value: number[];
  /** Bytes that fit. */
  most: number;
  flags: number;
}
export interface Char extends Attribute {
  descs: Attribute[];
  /** Before somebody gets the value. The answer leaves when `go` is called. */
  asked?: ((link: Link, go: () => void) => void) | undefined;
  /** Somebody has written the value, or one of its descriptors. */
  wrote?: ((link: Link, what: Attribute, bytes: readonly number[]) => void) | undefined;
  /** Somebody wants to hear of changes (1), wants to confirm them too (2), or has enough (0). */
  wanted?: ((link: Link, how: number) => void) | undefined;
}
export interface Service {
  uuid: string;
  start: number;
  end: number;
  chars: Char[];
}
export const char = (uuid: string, flags: number, value: readonly number[] = [], most = 512, descs: Attribute[] = []): Char => ({ uuid, flags, value: [...value], most, handle: 0, descs });
export const desc = (uuid: string, value: readonly number[] = [], flags: number = CAN.read, most = 512): Attribute => ({ uuid, flags, value: [...value], most, handle: 0 });
export const service = (uuid: string, chars: Char[] = []): Service => ({ uuid, start: 0, end: 0, chars });
/** The descriptor with which others ask to hear of changes. */
export const ASKING = '2902';

/** The answer to a question: a value, or the number of an error. Undefined when the connection broke. */
export type Answer = { value: number[]; error?: undefined } | { error: number } | undefined;

// ---- two that are connected

/** Packets that fit into one meeting, and those that may wait. Phones and chips take from 4 to 7, and NimBLE has 12 buffers. */
const [PER_MEETING, WAITING] = [6, 12];
/** Seconds after which a question without an answer ends the connection (Core, Vol 3, Part F, 3.3.3). */
const PATIENCE = 30;

interface Job {
  trips: number;
  work: (reply: (answer: Answer) => void, now: number) => void;
  done: (answer: Answer, now: number) => void;
}

/** A connection. The two meet again and again after the same time, and only then does something go from one to the other. */
export class Link {
  readonly id: number;
  /** The one who called, and the one who was called. */
  readonly central: Radio;
  readonly outer: Radio;
  readonly since: number;
  /** Seconds between two meetings. */
  every: number;
  open = true;
  /** Bytes in one message at most. It is this small until the two agree on more. */
  mtu = 23;
  /** What each side asked to hear of: 1 for notifications, 2 for indications. */
  readonly asked = new Map<Char, number>();
  private readonly jobs: [Job[], Job[]] = [[], []];
  private readonly sent = [{ at: 0, n: 0 }, { at: 0, n: 0 }];

  constructor(id: number, central: Radio, outer: Radio, now: number) {
    this.id = id;
    this.central = central;
    this.outer = outer;
    this.since = now;
    this.every = central.rhythm;
  }
  other(radio: Radio): Radio {
    return radio === this.central ? this.outer : this.central;
  }
  private side(radio: Radio): 0 | 1 {
    return radio === this.central ? 0 : 1;
  }
  private next(now: number): number {
    return this.since + (Math.floor((now - this.since) / this.every + 1e-6) + 1) * this.every;
  }

  /** Asks the other side something. `trips`: how often a message goes there and back until all is known. */
  ask(from: Radio, now: number, work: Job['work'], done: Job['done'], trips = 1): void {
    if (!this.open) return from.plan(now, (t) => done(undefined, t));
    const jobs = this.jobs[this.side(from)];
    jobs.push({ trips, work, done });
    if (jobs.length === 1) this.go(from, now);
  }
  private go(from: Radio, now: number): void {
    const jobs = this.jobs[this.side(from)];
    const job = jobs[0];
    if (!job) return;
    const at = this.next(now) + (job.trips - 1) * this.every;
    let answered = false;
    this.other(from).plan(at, (t) => {
      if (!this.open || answered) return;
      job.work((answer) => {
        if (answered) return;
        answered = true;
        from.plan(Math.max(this.next(t), at + this.every), (t2) => {
          if (jobs[0] !== job) return;
          jobs.shift();
          job.done(answer, t2);
          this.go(from, t2);
        });
      }, t);
    });
    from.plan(at + PATIENCE, (t) => {
      if (!answered && jobs[0] === job && this.open) this.end(from, t, WHY.unanswered);
    });
  }

  /** Sends something that nobody confirms. False when too much waits already: then it is lost. */
  push(from: Radio, now: number, work: (now: number) => void): boolean {
    // The other one has just gone, and this side does not know yet: it goes out and nobody hears it.
    if (!this.open) return true;
    const last = this.sent[this.side(from)]!;
    const at = this.next(now);
    if (last.at < at) Object.assign(last, { at, n: 0 });
    const waits = Math.round((last.at - at) / this.every) * PER_MEETING + last.n;
    if (waits >= WAITING) return false;
    if (last.n >= PER_MEETING) Object.assign(last, { at: last.at + this.every, n: 0 });
    last.n++;
    this.other(from).plan(last.at, (t) => {
      if (this.open) work(t);
    });
    return true;
  }

  /** Agrees on longer messages: the smaller wish counts. */
  widen(from: Radio, now: number, done?: (mtu: number, now: number) => void): void {
    this.ask(
      from,
      now,
      (reply, t) => {
        this.mtu = Math.max(23, Math.min(this.central.mtu, this.outer.mtu));
        this.other(from).ears.widened?.(this, t);
        reply({ value: [] });
      },
      (answer, t) => {
        if (answer) from.ears.widened?.(this, t);
        done?.(this.mtu, t);
      },
    );
  }

  /** Reads a value of the other side. */
  read(from: Radio, now: number, what: Attribute, done: Job['done']): void {
    const c = this.charOf(from, what);
    this.ask(
      from,
      now,
      (reply) => {
        if (what !== c && same(what.uuid, ASKING)) return reply({ value: [this.asked.get(c!) ?? 0, 0] });
        if (!(what.flags & CAN.read)) return reply({ error: NO.read });
        const give = () => reply({ value: [...what.value] });
        if (what === c && c.asked) c.asked(this, give);
        else give();
      },
      done,
      // A long value comes in several pieces.
      1 + Math.floor(what.value.length / (this.mtu - 1)),
    );
  }

  /** Writes a value of the other side. Without `sure` nobody says whether it worked. False when it was lost at once. */
  write(from: Radio, now: number, what: Attribute, bytes: readonly number[], sure: boolean, done?: Job['done']): boolean {
    const c = this.charOf(from, what)!;
    const take = (value: readonly number[]): Answer => {
      if (what !== c && same(what.uuid, ASKING)) {
        const how = (value[0] ?? 0) & ((c.flags & CAN.notify ? 1 : 0) | (c.flags & CAN.indicate ? 2 : 0));
        this.asked.set(c, how);
        what.value = [how, 0];
        c.wanted?.(this, how);
        return { value: [] };
      }
      if (!(what.flags & (sure ? CAN.write : CAN.quick | CAN.write))) return { error: NO.write };
      what.value = value.slice(0, what.most);
      c.wrote?.(this, what, value);
      return { value: [] };
    };
    if (!sure) return this.push(from, now, () => void take(bytes.slice(0, this.mtu - 3)));
    this.ask(from, now, (reply) => reply(take(bytes)), done ?? (() => {}), 1 + (bytes.length > this.mtu - 3 ? Math.ceil(bytes.length / (this.mtu - 5)) : 0));
    return true;
  }

  /** Tells the other side of a new value. What does not fit into one message is cut off. */
  tell(from: Radio, now: number, c: Char, bytes: readonly number[], sure: boolean, done?: Job['done']): boolean {
    const cut = bytes.slice(0, this.mtu - 3);
    const hear = (t: number) => this.other(from).ears.heard?.(this, c, cut, sure, t);
    if (!sure) return this.push(from, now, hear);
    this.ask(from, now, (reply, t) => (hear(t), reply({ value: [] })), done ?? (() => {}));
    return true;
  }

  /** What the other side offers. `how`: the services alone, or all that is in them. */
  explore(from: Radio, now: number, done: (services: Service[] | undefined, now: number) => void, how: 'all' | 'services' = 'all'): void {
    const { services } = this.other(from);
    // One question brings three services or one characteristic with its neighbours, a further one the descriptors.
    const trips = 1 + Math.ceil(services.length / 3) + (how === 'all' ? services.reduce((n, s) => n + 1 + s.chars.length + s.chars.filter((c) => c.descs.length).length, 0) : 0);
    this.ask(from, now, (reply) => reply({ value: [] }), (answer, t) => done(answer && [...this.other(from).services], t), trips);
  }
  /** The characteristic to which a value belongs. */
  private charOf(from: Radio, what: Attribute): Char | undefined {
    for (const s of this.other(from).services) for (const c of s.chars) if (c === what || c.descs.includes(what)) return c;
    return undefined;
  }

  /** One of the two has enough. */
  end(by: Radio, now: number, reason: number = WHY.we): void {
    if (!this.open) return;
    const other = this.other(by);
    this.close(by);
    by.plan(now, (t) => by.ears.parted?.(this, reason, t));
    other.plan(this.next(now), (t) => this.forget(other, reason === WHY.we ? WHY.they : reason, t));
  }
  /** One of the two is gone without a word. The other one notices when it has heard nothing for a while. */
  lose(gone: Radio, now: number): void {
    if (!this.open) return;
    const other = this.other(gone);
    this.close(gone);
    other.plan(now + this.central.patience, (t) => this.forget(other, WHY.vanished, t));
  }
  /** The two have gone too far apart. Both notice when they have heard nothing for a while. */
  fade(now: number): void {
    if (!this.open) return;
    this.close();
    for (const r of [this.central, this.outer]) r.plan(now + this.central.patience, (t) => this.forget(r, WHY.vanished, t));
  }
  /** Nothing goes through any more. The side that ended it knows at once, the other one still takes it for a connection. */
  private close(by?: Radio): void {
    this.open = false;
    by?.links.splice(by.links.indexOf(this), 1);
    for (const r of [this.central, this.outer]) for (const job of this.jobs[this.side(r)].splice(0)) r.plan(0, (t) => job.done(undefined, t));
    this.central.air.version++;
  }
  private forget(side: Radio, reason: number, now: number): void {
    if (!side.links.includes(this)) return;
    side.links.splice(side.links.indexOf(this), 1);
    this.central.air.version++;
    side.ears.parted?.(this, reason, now);
  }
}

/** What the owner of a radio wants to know. */
export interface Ears {
  joined?(link: Link, now: number): void;
  parted?(link: Link, reason: number, now: number): void;
  widened?(link: Link, now: number): void;
  heard?(link: Link, c: Char, bytes: readonly number[], sure: boolean, now: number): void;
}

/** Looks for a device to connect to. */
interface Call {
  mac: string;
  since: number;
  until: number;
  done(link: Link | undefined, now: number): void;
}

export interface RadioWish {
  /** The number `aa:bb:cc:dd:ee:ff`. */
  mac: string;
  /** 1: it made this number up itself, as phones and the chips of Nordic do. */
  kind?: 0 | 1;
  name?: string;
  /** Strength with which it sends, in dBm. */
  power?: number;
  /** Bytes in one message that it can take. */
  mtu?: number;
  /** Seconds between two meetings when this one calls, and until it takes the other one for gone. */
  rhythm?: number;
  patience?: number;
}

/** Bluetooth LE of one device. */
export class Radio {
  readonly air: Air;
  readonly mac: string;
  readonly kind: 0 | 1;
  /** What it answers when somebody asks for its name. Its advertisement may say something else. */
  name: string;
  power: number;
  mtu: number;
  readonly rhythm: number;
  readonly patience: number;
  /** All it offers, with the two that every device has. */
  services: Service[] = [];
  advert: Advert | undefined;
  scan: Scan | undefined;
  readonly links: Link[] = [];
  ears: Ears = {};
  private call: Call | undefined;
  private later: { at: number; run: (now: number) => void }[] = [];
  /** Up to here it has listened. */
  private last = 0;

  constructor(air: Air, { mac, kind = 0, name = '', power = 0, mtu = 256, rhythm = 0.03, patience = 5 }: RadioWish) {
    this.air = air;
    this.mac = mac;
    this.kind = kind;
    this.name = name;
    this.power = power;
    this.mtu = mtu;
    this.rhythm = rhythm;
    this.patience = patience;
    this.offer([]);
  }

  /** Does something at a later moment. */
  plan(at: number, run: (now: number) => void): void {
    let i = this.later.length;
    while (i && this.later[i - 1]!.at > at) i--;
    this.later.splice(i, 0, { at, run });
  }

  /** Puts its services into place and gives every value its number. */
  offer(services: readonly Service[]): void {
    const own = this.services.length ? this.services.slice(0, 2) : [service('1800', [char('2a00', CAN.read), char('2a01', CAN.read, [0, 0])]), service('1801', [char('2a05', CAN.indicate, [], 4, [desc(ASKING, [0, 0], CAN.read | CAN.write, 2)])])];
    own[0]!.chars[0]!.asked = (_link, go) => {
      own[0]!.chars[0]!.value = Array.from(this.name, (c) => c.charCodeAt(0));
      go();
    };
    this.services = [...own, ...services];
    let n = 1;
    for (const s of this.services) {
      s.start = n++;
      for (const c of s.chars) {
        n++;
        c.handle = n++;
        for (const d of c.descs) d.handle = n++;
      }
      s.end = n - 1;
    }
    this.air.version++;
  }

  say(advert: Advert | undefined): void {
    this.advert = advert;
    this.air.version++;
  }
  listen(scan: Scan | undefined): void {
    this.scan = scan;
    this.last = scan?.since ?? 0;
  }

  /** Calls the device with this number. `done` gets nothing when it does not show up in time. */
  dial(mac: string, now: number, until: number, done: Call['done']): void {
    this.call = { mac: mac.toLowerCase(), since: now, until, done };
    this.last = this.scan ? this.last : now;
  }
  /** Gives up the call. */
  giveUp(now: number): boolean {
    const { call } = this;
    this.call = undefined;
    if (call) this.plan(now, (t) => call.done(undefined, t));
    return !!call;
  }
  get dialing(): boolean {
    return !!this.call;
  }

  /** Does what is due and hears what was said until now. */
  tend(now: number): void {
    // Something that runs may plan more for the same moment.
    while (this.later.length && this.later[0]!.at <= now) this.later.shift()!.run(now);
    // The boards stay on their desk, only the phone is carried away.
    if (this === this.air.phone) for (const link of this.links) if (link.open && !this.air.reaches(link.other(this), this)) link.fade(now);
    const { scan, call } = this;
    if (!scan && !call) return;
    if (now - this.last < 1e-3 && now < (scan?.until ?? Infinity)) return;
    const [from, to] = [this.last, now];
    this.last = Math.max(from, now);
    if (scan) this.hear(scan, from, Math.min(to, scan.until));
    if (scan && this.scan === scan && now >= scan.until) {
      this.scan = undefined;
      scan.over?.(now);
    }
    if (call && this.call === call) this.reach(call, Math.max(from, call.since), now);
    while (this.later.length && this.later[0]!.at <= now) this.later.shift()!.run(now);
  }

  private hear(scan: Scan, from: number, to: number): void {
    const reports: Report[] = [];
    for (const other of this.air.radios) {
      const { advert } = other;
      if (other === this || !advert || !this.air.reaches(other, this)) continue;
      for (const at of advert.calls(from, to)) {
        if ((at - scan.since) % scan.every >= scan.window) continue;
        const rssi = this.air.rssi(other, this, at);
        const more = scan.active && advert.more.length > 0;
        reports.push({ from: other, at, kind: advert.open ? 0 : advert.asks ? 2 : 3, rssi, data: advert.data });
        // Every device that can be connected to answers, even when it has nothing more to tell.
        if (more || (scan.active && advert.open)) reports.push({ from: other, at, kind: 4, rssi, data: advert.more });
      }
    }
    reports.sort((a, b) => a.at - b.at || a.kind - b.kind);
    for (const r of reports) if (this.scan === scan) scan.heard(r);
  }

  private reach(call: Call, from: number, now: number): void {
    const other = this.air.radios.find((r) => r.mac === call.mac && r !== this);
    for (const at of other?.advert?.open && this.air.reaches(other, this) ? other.advert.calls(from, now) : []) {
      if (at > call.until) break;
      this.call = undefined;
      // The lowest number that neither of them uses.
      let id = 0;
      while ([...this.links, ...other!.links].some((l) => l.id === id)) id++;
      const link = new Link(id, this, other!, at);
      this.links.push(link);
      other!.links.push(link);
      // It is found, so it stops calling out.
      other!.say(undefined);
      other!.plan(at, (t) => other!.ears.joined?.(link, t));
      this.ears.joined?.(link, now);
      call.done(link, now);
      return;
    }
    if (now < call.until) return;
    this.call = undefined;
    call.done(undefined, now);
  }

  /** Bluetooth is switched off: everybody who was connected gets to know. */
  quit(now: number): void {
    this.advert = this.scan = this.call = undefined;
    for (const link of [...this.links]) link.end(this, now);
    this.air.version++;
  }
}

/** Strength at one metre of a device that sends with 0 dBm: what makers of beacons measure and write into them. */
export const AT_ONE_METRE = -59;
/** The weakest signal that still gets through at 1 Mbit/s, in dBm (datasheet of the ESP32, receiver of Bluetooth LE). That makes about 60 metres without walls. */
const WEAKEST = -94;
/** Metres between two boards of which nobody knows where they lie. */
const ON_THE_DESK = 0.3;

/** Everything that uses Bluetooth LE in this room. */
export class Air {
  /** Goes up when something comes, goes or changes its name. */
  version = 0;
  readonly phone: Radio;
  /** Metres between the phone and the desk. */
  away = 0.5;
  /** Where a board lies, in millimetres. */
  where: (uid: string) => readonly [x: number, y: number] | undefined = () => undefined;
  private readonly boards = new Map<World, Radio>();

  constructor() {
    this.phone = new Radio(this, { mac: 'd4:5a:1c:0f:00:01', kind: 1, mtu: 517 });
  }

  /** The radios that are on. */
  get radios(): Radio[] {
    return [...this.boards.values(), this.phone];
  }
  /** The board to which a radio belongs. */
  uidOf(radio: Radio): string | undefined {
    for (const [world, r] of this.boards) if (r === radio) return world.uid;
    return undefined;
  }
  of(world: World): Radio | undefined {
    return this.boards.get(world);
  }
  /** Switches the radio of a board on. */
  start(world: World, wish: Omit<RadioWish, 'mac'> & { mac?: string }): Radio {
    const old = this.boards.get(world);
    if (old) return old;
    const radio = new Radio(this, { ...wish, mac: (wish.mac ?? this.macOf(world)).toLowerCase() });
    this.boards.set(world, radio);
    this.version++;
    return radio;
  }
  /** The Bluetooth number of an ESP32 is two higher than that of its WiFi. All boards count like this, so that no two have the same. */
  macOf(world: World): string {
    const mac = world.net.host(world).mac.split(':').map((b) => parseInt(b, 16));
    mac[5] = (mac[5]! + 2) & 255;
    return mac.map((b) => b.toString(16).padStart(2, '0')).join(':');
  }
  stop(world: World, now: number): void {
    this.boards.get(world)?.quit(now);
    this.boards.delete(world);
    this.version++;
  }
  /** The program starts again or the power is gone. Nobody was told. */
  forget(world: World, now: number): void {
    const radio = this.boards.get(world);
    if (!radio) return;
    for (const link of [...radio.links]) link.lose(radio, now);
    this.boards.delete(world);
    this.version++;
  }

  metres(a: Radio, b: Radio): number {
    if (a === this.phone || b === this.phone) return this.away;
    const [p, q] = [a, b].map((r) => this.where(this.uidOf(r) ?? ''));
    return p && q ? Math.hypot(p[0] - q[0], p[1] - q[1]) / 1000 : ON_THE_DESK;
  }
  /** How strong one hears the other, in dBm. Twice as far costs 6 dB. */
  private strength(from: Radio, to: Radio): number {
    return from.power + AT_ONE_METRE - 20 * Math.log10(Math.max(0.03, this.metres(from, to)));
  }
  /** Whether the two are near enough to hear each other. */
  reaches(a: Radio, b: Radio): boolean {
    return Math.min(this.strength(a, b), this.strength(b, a)) >= WEAKEST;
  }
  /** What a chip says about the strength. It goes up and down a little all the time. */
  rssi(from: Radio, to: Radio, now: number): number {
    let seed = Math.floor(now * 10);
    for (const c of from.mac + to.mac) seed = Math.imul(seed, 31) + c.charCodeAt(0);
    return Math.round(Math.max(-100, Math.min(-10, this.strength(from, to) + 4 * chance(seed) - 2)));
  }
}

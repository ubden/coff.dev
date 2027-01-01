import { AD, Advert, ASKING, CAN, letters, NO, piece, read, same, WHY, type Air, type Answer, type Attribute, type Char, type Link, type Report, type Seen, type Service } from './ble.ts';
import { fromBytes, toBytes } from './lex.ts';

/**
 * The phone as a device with Bluetooth LE, like the apps with which people look into such devices: it lists who calls
 * out, connects to one of them, and reads, writes and hears its values. The app draws it, and lessons are tested with it.
 */

/** A device that the phone hears. */
export interface Near {
  mac: string;
  /** The board that it is. */
  uid: string | undefined;
  name: string | undefined;
  seen: Seen;
  /** One can connect to it. */
  open: boolean;
  /** Its strength in dBm, and the second at which it was heard last. */
  rssi: number;
  at: number;
}
/** What the phone knows about a value. `times`: how often it came. */
export interface Known {
  bytes: number[];
  at: number;
  times: number;
}
/** One value on its way: from the phone, or to it. */
export interface Went {
  /** Counts up. */
  n: number;
  at: number;
  what: Attribute;
  mine: boolean;
  bytes: number[];
}
/** What went wrong. `asking`: nobody can ask to hear of a value without the descriptor 2902. */
export type Fault = 'missing' | 'left' | 'vanished' | 'unanswered' | 'read' | 'write' | 'long' | 'asking' | 'full' | 'other';

/** Seconds after which a device that says nothing any more leaves the list, and those the phone tries to connect. */
const FORGET = 5;
const TRIES = 10;
/** Values that are kept for the terminal. */
const KEPT = 300;
/** What the phone is called when it calls out itself. */
export const PHONE_NAME = 'Phone';

export class Handset {
  readonly air: Air;
  readonly near = new Map<string, Near>();
  /** `calling`: it looks for the device. `asking`: it is connected and wants to know what there is. */
  state: 'free' | 'calling' | 'asking' | 'joined' = 'free';
  /** The device to which it is connected or wants to be. */
  to: Near | undefined;
  link: Link | undefined;
  services: Service[] = [];
  readonly known = new Map<Attribute, Known>();
  /** Values of which it wants to hear. */
  readonly hearing = new Set<Char>();
  readonly went: Went[] = [];
  /** The last thing that went wrong, and the value it was about. */
  fault: { why: Fault; what?: Attribute | undefined } | undefined;
  /** Goes up with every change. */
  version = 0;
  private count = 0;
  private readonly clock: () => number;

  constructor(air: Air, clock: () => number) {
    this.air = air;
    this.clock = clock;
    air.phone.name = PHONE_NAME;
    air.phone.ears = {
      parted: (_link, why) => this.gone(why === WHY.we ? undefined : why === WHY.vanished ? 'vanished' : why === WHY.unanswered ? 'unanswered' : 'left'),
      widened: () => void this.version++,
      heard: (_link, c, bytes) => {
        if (this.hearing.has(c)) this.came(c, bytes);
      },
    };
  }

  // ---- who is there

  get searching(): boolean {
    return !!this.air.phone.scan;
  }
  /** Listens to all who call out, and asks them for more. */
  search(on: boolean): void {
    if (on === this.searching) return;
    this.version++;
    if (!on) return this.air.phone.listen(undefined);
    this.air.phone.listen({ active: true, every: 0.1, window: 0.1, since: this.clock(), until: Infinity, heard: (r) => this.hears(r) });
  }
  private hears({ from, kind, rssi, at, data }: Report): void {
    const old = this.near.get(from.mac);
    // The answer adds to what the device says to everybody.
    const parts = (this.said.get(from.mac) ?? [[], []]) as [readonly number[], readonly number[]];
    parts[kind === 4 ? 1 : 0] = data;
    this.said.set(from.mac, parts);
    const seen = read(...parts);
    this.near.set(from.mac, { mac: from.mac, uid: this.air.uidOf(from), name: seen.name === undefined ? undefined : fromBytes(seen.name), seen, open: kind === 4 ? !!old?.open : kind === 0, rssi, at });
    this.version++;
  }
  private readonly said = new Map<string, [readonly number[], readonly number[]]>();
  /** Those of whom it heard something lately. */
  get list(): Near[] {
    const now = this.clock();
    return [...this.near.values()].filter((n) => now - n.at < FORGET);
  }

  /** Whether the phone calls out itself, so that boards can hear how near it is. */
  get calls(): boolean {
    return !!this.air.phone.advert;
  }
  call(on: boolean): void {
    if (on === this.calls) return;
    const data = [...piece(AD.flags, [0x06]), ...piece(AD.name, Array.from(PHONE_NAME, (c) => c.charCodeAt(0)))];
    this.air.phone.say(on ? new Advert(data, [], false, 0.1, this.clock()) : undefined);
    this.version++;
  }

  // ---- one of them

  connect(mac: string): void {
    this.leave();
    const to = this.near.get(mac);
    if (!to) return;
    const { phone } = this.air;
    const now = this.clock();
    Object.assign(this, { to, state: 'calling', fault: undefined });
    this.version++;
    phone.dial(mac, now, now + TRIES, (link, t) => {
      if (!link) return this.gone('missing');
      this.link = link;
      this.state = 'asking';
      this.search(false);
      this.version++;
      // A phone agrees on longer messages by itself, and then asks for everything that is there.
      link.widen(phone, t, (_mtu, t) => {
        link.explore(phone, t, (services) => {
          if (!services || this.link !== link) return;
          this.services = services;
          this.state = 'joined';
          // Some values have a name in words. It is only known after a look into it.
          for (const s of services) for (const c of s.chars) for (const d of c.descs) if (same(d.uuid, '2901')) this.read(d);
          this.version++;
        });
      });
    });
  }
  leave(): void {
    if (this.state === 'calling') this.air.phone.giveUp(this.clock());
    this.link?.end(this.air.phone, this.clock());
    if (this.state !== 'free') this.gone(undefined);
  }
  private gone(why: Fault | undefined): void {
    if (this.state === 'free') return;
    this.link = undefined;
    this.state = 'free';
    this.services = [];
    this.known.clear();
    this.hearing.clear();
    this.went.length = 0;
    this.fault = why && { why };
    this.version++;
  }

  // ---- its values

  /** The value with this name. */
  find(uuid: string): Char | undefined {
    for (const s of this.services) for (const c of s.chars) if (same(c.uuid, uuid.toLowerCase())) return c;
    return undefined;
  }
  /** Asks for a value. `done` gets nothing when that did not work. */
  read(what: Attribute, done?: (bytes: number[] | undefined) => void): void {
    this.link?.read(this.air.phone, this.clock(), what, (answer) => {
      const bytes = this.tell(answer, what, 'read');
      if (bytes) this.came(what, bytes);
      done?.(bytes);
    });
  }
  /** Writes a value, and waits for the answer if the device gives one. */
  write(what: Char, bytes: readonly number[], done?: (worked: boolean) => void): void {
    const { link } = this;
    if (!link) return;
    // Without an answer the device would throw it away and nobody would know.
    if (!(what.flags & (CAN.write | CAN.quick))) {
      this.fails('write', what);
      return done?.(false);
    }
    this.put(what, bytes, true);
    const sure = !!(what.flags & CAN.write);
    const sent = link.write(this.air.phone, this.clock(), what, bytes, sure, (answer) => done?.(!!this.tell(answer, what, 'write')));
    if (!sent) this.fails('full', what);
    if (!sure) done?.(sent);
  }
  /** Wants to hear of every change of a value, or has enough. */
  hear(c: Char, on: boolean, done?: (worked: boolean) => void): void {
    const asking = c.descs.find((d) => same(d.uuid, ASKING));
    if (!asking) {
      this.fails('asking', c);
      return done?.(false);
    }
    const how = on ? (c.flags & CAN.notify ? 1 : 2) : 0;
    this.link?.write(this.air.phone, this.clock(), asking, [how, 0], true, (answer) => {
      const worked = !!this.tell(answer, c, 'write');
      this.hearing[worked === on ? 'add' : 'delete'](c);
      this.version++;
      done?.(worked);
    });
    // The first value can be here before the answer.
    if (on) this.hearing.add(c);
    this.version++;
  }

  private tell(answer: Answer, what: Attribute, kind: 'read' | 'write'): number[] | undefined {
    if (answer?.error === undefined) {
      if (answer && this.fault?.what === what) this.fault = undefined;
      return answer?.value;
    }
    const { error } = answer;
    this.fails(error === NO.read || error === NO.write ? kind : error === NO.long ? 'long' : 'other', what);
    return undefined;
  }
  private fails(why: Fault, what: Attribute): void {
    this.fault = { why, what };
    this.version++;
  }
  private came(what: Attribute, bytes: readonly number[]): void {
    this.known.set(what, { bytes: [...bytes], at: this.clock(), times: (this.known.get(what)?.times ?? 0) + 1 });
    this.put(what, bytes, false);
  }
  private put(what: Attribute, bytes: readonly number[], mine: boolean): void {
    this.went.push({ n: this.count++, at: this.clock(), what, mine, bytes: [...bytes] });
    if (this.went.length > KEPT) this.went.shift();
    this.version++;
  }
}

// ---- bytes as people read and write them

export const HOW = ['text', 'number', 'hex'] as const;
export type How = (typeof HOW)[number];

export const hexOf = (bytes: readonly number[]): string => bytes.map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
/** The letters of a value. Undefined when it holds something that is no letter. */
export function textOf(bytes: readonly number[]): string | undefined {
  // Programs in C often send the zero at the end of a text too.
  const words = letters(bytes).replace(/\0+$/, '');
  return bytes.length && (!words || /[^\t\n\r\x20-\x7e\x80-\xff]/.test(words)) ? undefined : fromBytes(words);
}
/** A number of up to four bytes, the smallest first, as all numbers in Bluetooth stand. */
export function numberOf(bytes: readonly number[], signed = false): number | undefined {
  if (!bytes.length || bytes.length > 4) return undefined;
  const n = bytes.reduce((sum, b, i) => sum + b * 2 ** (8 * i), 0);
  return signed && bytes.at(-1)! > 127 ? n - 2 ** (8 * bytes.length) : n;
}
/** What somebody typed, as bytes. Undefined: that is no number, or no bytes. A number takes as few bytes as it needs: 1, 2 or 4. */
export function bytesOf(words: string, how: How): number[] | undefined {
  if (how === 'text') return Array.from(toBytes(words), (c) => c.charCodeAt(0));
  if (how === 'hex') {
    const hex = words.replace(/0x|[\s,:-]/gi, '');
    return /^(?:[\da-f]{2})+$/i.test(hex) ? hex.match(/../g)!.map((b) => parseInt(b, 16)) : undefined;
  }
  if (!/^\s*[-+]?\d+\s*$/.test(words)) return undefined;
  const n = Number(words);
  const size = [1, 2, 4].find((s) => n >= -(2 ** (8 * s - 1)) && n < 2 ** (8 * s));
  return size === undefined ? undefined : Array.from({ length: size }, (_, i) => Math.floor(n / 2 ** (8 * i)) & 255);
}

import type { PinHand } from '@coff/project';
import { beside, type Beside, type Worker } from './beside.ts';
import type { World } from './machine.ts';

/**
 * The RMT of the ESP32 ("remote control"): channels that send pulses with exact lengths from a list, or write down the
 * lengths of pulses that arrive, while the program does something else. ESP-IDF, "Remote Control Transceiver".
 */

/** What the channels of a chip can do. soc_caps.h and rmt_ll.h of the ESP-IDF. */
export interface Kind {
  /** Pairs of pulses in one block of memory. */
  symbols: 64 | 48;
  /** Blocks for sending and for listening. On the older two both take from the same ones. */
  blocks: readonly [out: number, into: number];
  shared: boolean;
  /** It can count how often it repeats a list. */
  counts: boolean;
  /** Most ticks of quiet that it waits for the end. */
  idle: number;
  /** Ticks a second at most. */
  clock: number;
}
const OLD = { symbols: 64, shared: true, idle: 65_535, clock: 80e6 } as const;
const NEW = { symbols: 48, shared: false, counts: true, idle: 32_767, clock: 80e6 } as const;
const KINDS: Record<string, Kind> = {
  esp32: { ...OLD, blocks: [8, 8], counts: false },
  'esp32-s2': { ...OLD, blocks: [4, 4], counts: true },
  'esp32-s3': { ...NEW, blocks: [4, 4] },
  'esp32-c3': { ...NEW, blocks: [2, 2] },
  'esp32-c6': { ...NEW, blocks: [2, 2] },
  'esp32-h2': { ...NEW, blocks: [2, 2], clock: 32e6 },
};

export const kindOf = (model: string): Kind => KINDS[model] ?? KINDS['esp32']!;

/** A pulse: its level and its ticks. */
export type Pulse = readonly [level: 0 | 1, ticks: number];
/** A pulse has 15 bits for its length. */
export const LONGEST = 32_767;
/** Up to this length one round of a list counts as a wave that is there all the time, as with PWM. Slower ones go up and down one by one. */
const WAVE = 1000;

abstract class Channel implements Worker {
  abstract next: number;
  readonly pin: number;
  readonly blocks: number;
  /** Microseconds of one tick, as the divider of the chip makes it. */
  readonly tick: number;
  protected readonly beside: Beside;
  constructor(world: World, pin: number, blocks: number, tick: number) {
    this.beside = beside(world);
    this.pin = pin;
    this.blocks = blocks;
    this.tick = tick;
  }
  abstract go(until: number): void;
}

export class Sender extends Channel {
  next = Infinity;
  /** Hertz, share of the time and level of a wave that is put on top of the pulses, such as the 38 kHz of a remote control. */
  carrier: { hertz: number; duty: number; level: 0 | 1 } | undefined;
  /** The level after the last pulse. */
  end: 0 | 1 = 0;
  /** It repeats its list. */
  looping = false;
  /** The microsecond at which the whole list has been sent. */
  over = 0;
  /** Microseconds of the list, once. */
  private round = 0;
  private pulses: Pulse[] = [];
  private i = 0;
  private rounds = 0;
  private from = 0;
  /** Ticks since `from`. */
  private ticks = 0;

  /** `rounds`: how often the whole list is sent. */
  send(list: readonly Pulse[], rounds: number, time: number): void {
    this.beside.run(time);
    this.pulses = [];
    for (const [level, ticks] of list) {
      // A pulse without a length is the mark for the end.
      if (!ticks) break;
      const last = this.pulses.at(-1);
      if (last?.[0] === level) this.pulses[this.pulses.length - 1] = [level, last[1] + ticks];
      else this.pulses.push([level, ticks]);
    }
    this.looping = rounds > 1;
    this.rounds = this.pulses.length ? rounds : 0;
    [this.i, this.ticks, this.from] = [0, 0, time];
    this.next = time;
    this.round = this.pulses.reduce((sum, [, ticks]) => sum + ticks, 0) * this.tick;
    this.over = time + (this.rounds && this.round * this.rounds);
  }
  /** The end of the round that is on its way at this moment. */
  roundEnd(time: number): number {
    return this.from + Math.ceil((time - this.from) / this.round) * this.round;
  }
  /** Ends at once. The pin takes the level for the end. */
  stop(time: number): void {
    this.beside.run(time);
    this.pulses = [];
    this.rounds = 0;
    this.over = Math.min(this.over, time);
    this.looping = false;
    this.next = Infinity;
    this.beside.drive(this.pin, this.hand(this.end), time);
  }
  private hand(level: 0 | 1): PinHand {
    const c = this.carrier;
    if (c?.level !== level) return level ? 'high' : 'low';
    return { duty: level ? c.duty : 1 - c.duty, hertz: c.hertz };
  }

  /** One pulse at a time: another channel may listen to this pin. */
  go(until: number): void {
    const time = this.next;
    if (time >= until) return;
    if (!this.rounds) {
      this.stop(time);
      return;
    }
    const [first, second] = this.pulses;
    // Up and down, again and again: the circuit gets this as one thing.
    if (!this.i && this.rounds > 1 && this.pulses.length === 2 && !this.carrier && this.round <= WAVE) {
      this.beside.drive(this.pin, { duty: (first![0] ? first![1] : second![1]) / (first![1] + second![1]), hertz: 1e6 / this.round }, time);
      this.ticks += (first![1] + second![1]) * this.rounds;
      this.rounds = 0;
    } else {
      const [level, ticks] = this.pulses[this.i]!;
      this.beside.drive(this.pin, this.hand(level), time);
      this.ticks += ticks;
      if (++this.i === this.pulses.length) (this.i = 0), this.rounds--;
    }
    this.next = this.from + this.ticks * this.tick;
  }
}

export class Listener extends Channel {
  /** Pulses that are shorter do not count, in microseconds. */
  shortest = 0;
  /** So long without a change is the end. */
  quiet: number;
  private most = 0;
  /** What has come so far, with the moment when each level began. The last one still lasts. */
  private got: { level: 0 | 1; from: number }[] = [];
  private level: 0 | 1 = 0;
  private listens = false;
  private seen = -1;
  private last = 0;
  private done: ((pulses: Pulse[], time: number) => void) | undefined;

  constructor(world: World, pin: number, blocks: number, tick: number, quiet: number) {
    super(world, pin, blocks, tick);
    this.quiet = quiet;
  }

  /** Waits for the first change and writes down up to so many pulses. `done` gets them when it has become quiet. */
  listen(time: number, most: number, done: (pulses: Pulse[], time: number) => void): void {
    this.beside.run(time);
    this.got = [];
    this.most = most;
    this.done = done;
    this.listens = true;
    this.last = time;
    this.seen = -1;
    this.level = this.beside.level(this.pin, time);
    this.seen = this.beside.looks;
  }
  stop(): void {
    this.listens = false;
  }
  get next(): number {
    if (!this.listens) return Infinity;
    return Math.min(this.look, this.over);
  }
  /** When the pin could read differently. */
  private get look(): number {
    const { calm, looks, since } = this.beside;
    return Math.max(this.last, looks !== this.seen ? since : calm);
  }
  private get over(): number {
    const last = this.got.at(-1);
    return last ? last.from + this.quiet : Infinity;
  }

  go(until: number): void {
    for (;;) {
      if (!this.listens) return;
      const { look, over } = this;
      const time = Math.min(look, over);
      if (time >= until) return;
      if (over < look) {
        this.finish(over);
        continue;
      }
      this.last = time;
      const now = this.beside.level(this.pin, time);
      this.seen = this.beside.looks;
      if (now === this.level) continue;
      this.level = now;
      const before = this.got.at(-1);
      // Too short to count: the level before it goes on.
      if (before && time - before.from < this.shortest) this.got.pop();
      else this.got.push({ level: now, from: time });
    }
  }
  private finish(time: number): void {
    const pulses = this.got.map(({ level, from }, i): Pulse => {
      const to = this.got[i + 1]?.from;
      // The level that stays has no length.
      return [level, to === undefined ? 0 : Math.min(LONGEST, Math.round((to - from) / this.tick))];
    });
    // They come in pairs.
    if (pulses.length % 2) pulses.push([0, 0]);
    this.listens = false;
    this.got = [];
    this.done?.(pulses.slice(0, this.most), time);
  }
}

/** The channels of one chip, by their pins. */
export class Rmt {
  readonly kind: Kind;
  readonly all = new Map<number, Sender | Listener>();
  private readonly world: World;
  constructor(world: World) {
    this.world = world;
    this.kind = kindOf(world.chip.model);
  }
  /** What one tick lasts when the program asks for so many in a second: the chip can only divide its clock by whole numbers. */
  tickFor(hertz: number): number {
    return Math.max(1, Math.floor(this.kind.clock / hertz)) / (this.kind.clock / 1e6);
  }
  /** Is there memory for another one? */
  fits(blocks: number, out: boolean): boolean {
    let used = 0;
    for (const c of this.all.values()) if (this.kind.shared || c instanceof Sender === out) used += c.blocks;
    return used + blocks <= this.kind.blocks[out ? 0 : 1];
  }
  sender(pin: number, blocks: number, tick: number, time: number): Sender {
    const c = new Sender(this.world, pin, blocks, tick);
    this.put(c);
    // The pin is low as soon as there is a channel.
    c.stop(time);
    return c;
  }
  listener(pin: number, blocks: number, tick: number, quiet: number): Listener {
    const c = new Listener(this.world, pin, blocks, tick, quiet);
    this.put(c);
    // rmt_new_rx_channel switches the resistor of the pin on.
    this.world.drive(pin, 'up');
    return c;
  }
  private put(c: Sender | Listener): void {
    this.drop(c.pin);
    this.all.set(c.pin, c);
    beside(this.world).add(c);
  }
  /** Gives the pin back. */
  drop(pin: number): boolean {
    const c = this.all.get(pin);
    if (!c) return false;
    beside(this.world).drop(c);
    this.all.delete(pin);
    this.world.drive(pin, undefined);
    return true;
  }
}

const chips = new WeakMap<object, Rmt>();
/** `owner`: the program. When the board starts again it is another one. */
export function rmt(owner: object, world: World): Rmt {
  let r = chips.get(owner);
  if (!r) chips.set(owner, (r = new Rmt(world)));
  return r;
}

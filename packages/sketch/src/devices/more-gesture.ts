import type { Site } from './device.ts';

/** Seconds that a hand takes to pass, and centimetres at which it does so. */
const [PASS, NEAR] = [0.3, 2.5];
/** Directions by quarter turns to the right, in the order of the sense: up, down, left, right. */
const WAYS = [0, 2, 3, 1];
/** The same for the eyes of the APDS-9960, in the order in which it stores them. */
const EYES = [0, 2, 3, 1];

const clamp = (n: number): number => Math.max(0, Math.min(1, n));

/** Quarter turns by which a chip sits turned to the right: on its board, as it is drawn there, and with the whole board on the desk. */
export function turnsOf(site: Site): number {
  const drawn = site.item.drawing.find((shape) => 'id' in shape && shape.id === 'sensor');
  const turns = (drawn && 'rot' in drawn ? (drawn.rot ?? 0) / 90 : 0) + site.turns();
  return ((Math.round(turns) % 4) + 4) % 4;
}

/** A hand that passes in front of four eyes. It begins when the person chooses a movement and goes on by itself. */
export class Passing {
  private hand = 0;
  private way = 0;
  private since = -Infinity;
  private readonly site: Site;
  constructor(site: Site) {
    this.site = site;
  }

  forget(): void {
    this.hand = this.site.sense('gesture');
    this.since = -Infinity;
  }
  feel(): void {
    const hand = this.site.sense('gesture');
    if (hand === this.hand) return;
    this.hand = hand;
    if (!hand) return;
    this.way = hand;
    this.since = this.site.now();
  }

  /** From when to when the last hand was there. */
  get time(): readonly [from: number, to: number] {
    return [this.since, this.since + PASS];
  }
  /** How much of the hand each eye sees at this second, 0 to 1, in the order of the chip: up, down, left, right. */
  seen(now: number): readonly number[] {
    const t = now - this.since;
    if (t < 0 || t >= PASS) return [0, 0, 0, 0];
    // Nearer and away: all eyes see the same, which grows or fades.
    if (this.way > 4) {
      const share = clamp(0.1 + (this.way === 5 ? t : PASS - t) / (PASS - 0.05));
      return [share, share, share, share];
    }
    const way = (WAYS[this.way - 1]! - turnsOf(this.site) + 4) % 4;
    // The eye on the side to which the hand goes sees it first, because it looks across. The one behind sees it last.
    return EYES.map((eye) => {
      const late = eye === way ? 0 : (eye + 2) % 4 === way ? 0.06 : 0.03;
      return clamp((t - late) / 0.04) * clamp((0.24 + late - t) / 0.04);
    });
  }
  /** How far something is away at this second, in centimetres. */
  distance(now: number): number {
    const most = Math.max(...this.seen(now));
    const far = this.site.sense('centimetres');
    return most > 0.05 ? Math.min(far, NEAR / Math.sqrt(most)) : far;
  }
}

/** Seconds between two sets of numbers, by the three lowest bits of a setting, and what measuring one takes. */
const WAITS = [0, 2.8e-3, 5.6e-3, 8.4e-3, 14e-3, 22.4e-3, 30.8e-3, 39.2e-3];
const TAKES = 1.4e-3;
/** What an eye counts with the settings of the usual libraries: gain 4, full current, ten pulses of 32 µs. */
const COUNTS = 180;
const ROOM = 32;

/**
 * The part of the APDS-9960 that stores what its four eyes see, one set of four numbers after the other. It begins when
 * something is near enough and stops when the eyes see nothing any more; what it has stored stays until it is read.
 */
export class FourEyes {
  readonly sets: number[][] = [];
  full = false;
  private last = 0;
  private readonly memory: Uint8Array;
  private readonly hand: Passing;
  private readonly near: (at: number) => number;
  constructor(memory: Uint8Array, hand: Passing, near: (at: number) => number) {
    this.memory = memory;
    this.hand = hand;
    this.near = near;
  }

  empty(now: number): void {
    this.sets.length = 0;
    this.full = false;
    this.last = now;
  }

  private get counts(): number {
    const { memory } = this;
    const gain = 1 << ((memory[0xa3]! >> 5) & 3);
    const current = 1 / (1 << ((memory[0xa3]! >> 3) & 3));
    const boost = [1, 1.5, 2, 3][(memory[0x90]! >> 4) & 3]!;
    const pulses = ((memory[0xa6]! & 63) + 1) * (4 << (memory[0xa6]! >> 6));
    return COUNTS * (gain / 4) * current * boost * (pulses / 320);
  }

  /** Comes up to this second. */
  look(now: number): void {
    const { memory } = this;
    const beat = WAITS[memory[0xa3]! & 7]! + TAKES;
    const [from, to] = this.hand.time;
    // Without a hand there is nothing to store.
    let at = Math.max(this.last + beat, from);
    // Power and movements have to be switched on, and something near starts it, or a program that sets its bit by hand.
    const runs = (memory[0x80]! & 0x41) === 0x41 && (memory[0x80]! & 4 || memory[0xab]! & 1);
    // Started by hand and with 0 as the end it goes on until a program stops it, and stores what it sees without a hand too.
    const stays = !memory[0xa1] && !(memory[0x80]! & 4);
    for (; runs && at <= now && at < to + beat; at += beat) {
      if (!(memory[0xab]! & 1)) {
        if (this.near(at) < memory[0xa0]!) continue;
        memory[0xab]! |= 1;
      }
      const counts = this.counts;
      // What is set as an offset is taken away.
      const set = this.hand.seen(at).map((share, i) => Math.max(0, Math.min(255, Math.round(share * counts)) - Math.max(0, (memory[[0xa4, 0xa5, 0xa7, 0xa9][i]!]! << 24) >> 24)));
      const ends = memory[0xa1]!;
      // The bits of a mask say which eyes do not count for the end.
      const mask = (memory[0xa2]! >> 2) & 15;
      if (!stays && set.every((n, i) => n < Math.max(1, ends) || (mask >> (3 - i)) & 1)) memory[0xab]! &= ~1;
      else if (this.sets.length < ROOM) this.sets.push(set);
      else this.full = true;
    }
    if (at > now || at >= to) this.last = runs && at > now ? at - beat : now;
    if (now >= to && !stays) memory[0xab]! &= ~1;
  }

  /** Enough sets for the program, or the hand has gone and some are left. */
  get ready(): boolean {
    const enough = [1, 4, 8, 16][this.memory[0xa2]! >> 6]!;
    return this.sets.length >= enough || (!(this.memory[0xab]! & 1) && this.sets.length > 0);
  }
  /** One of the four numbers of the oldest set. Reading the last one takes the set away. */
  take(eye: number): number {
    const byte = this.sets[0]?.[eye] ?? 0;
    if (eye === 3) this.sets.shift();
    return byte;
  }
}

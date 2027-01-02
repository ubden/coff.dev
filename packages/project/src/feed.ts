import { limitOf, type Item, type Pin } from '@coff/catalog';
import type { AllHands } from './bench.ts';
import { chipAmps, type ChipState } from './chip-current.ts';
import { givesPower } from './circuit.ts';
import { buildNets, type Net } from './nets.ts';
import type { Items, Placed, Project } from './project.ts';
import type { Overload, Solved } from './solved.ts';

/** Where boards get their power from: over a cable from a computer or a charger, or over their pins from a battery. */

export const FEEDS = ['computer', 'charger', 'bank', 'none'] as const;
export type Feed = (typeof FEEDS)[number];

/** Milliamperes that the other end of the cable gives. A USB 2.0 port of a computer has to give 500, chargers and power banks for 5 V and 2 A are common. */
export const FEED_MOST = { computer: 500, charger: 2000, bank: 2000 } as const;

/** A board that takes this much, and a computer on a board of its own, needs more than another computer gives: Raspberry Pi asks for a supply of 1.2 A for a Zero and 2.5 A for a Pi 3. */
const HUNGRY = 500;
const isHungry = (item: Item): boolean => /^(?:BCM|RP3A0)/.test(item.chip ?? '') || (limitOf(item, 'supplyMilliamps')?.value ?? 0) >= HUNGRY;

export const hasSocket = (item: Item): boolean => item.drawing.some((s) => s.use === 'usb');

/** A pin through which the power for the whole board can come in. A pin that gives 5 V takes 5 V too. A coin cell only keeps the clock going, and motors have an input of their own. */
const takesPower = (p: Pin): boolean => p.kind === 'rail' || (p.kind === 'supply' && !(p.volts !== undefined && p.volts <= 3) && !/^(?:VM|M-VIN|SERVO)/.test(p.id));

export interface Feeder {
  /** What gives the power. */
  uid: string;
  /** Pin of the board on which it arrives. */
  pin: string;
}

/** Batteries and other supplies whose plus leads to a power pin of this board, straight or over switches, fuses, diodes and regulators. */
export const feedersOf = (project: Project, items: Items, uid: string): Feeder[] => behind(project, items, uid, new Set());

function behind(project: Project, items: Items, uid: string, asked: Set<string>): Feeder[] {
  asked.add(uid);
  const nets = buildNets(project, items);
  const own = items.get(project.items.find((i) => i.uid === uid)?.item ?? '');
  const found: Feeder[] = [];
  for (const pin of own?.pins ?? []) {
    const start = (own!.kind === 'board' ? takesPower(pin) : pin.kind === 'supply') ? nets.of(uid, pin.id) : undefined;
    const seen = new Set<Net>(start && [start]);
    for (const net of seen) {
      if (net.contacts.some((c) => c.pin.kind === 'ground')) continue;
      for (const { placed, item, pin: p } of net.contacts) {
        if (placed.uid === uid) continue;
        if (p.kind === 'rail') {
          // What this very board feeds does not feed it. A regulator gives nothing without something in front of it.
          if (asked.has(placed.uid) || (!givesPower(item) && !behind(project, items, placed.uid, new Set(asked)).length)) continue;
          // One board feeds another only over an input of that one: two outputs side by side say nothing.
          if (item.kind === 'board' && pin.kind !== 'supply') continue;
          if (!found.some((f) => f.uid === placed.uid && f.pin === pin.id)) found.push({ uid: placed.uid, pin: pin.id });
        } else {
          // Through a switch or a relay only what its contact touches, not the supply of its coil. Parts with two legs let it through as they are.
          const others = item.contacts ? item.contacts.flatMap(([a, b]) => (a === p.id ? [b] : b === p.id ? [a] : [])) : item.pins.length === 2 && !givesPower(item) ? item.pins.filter((o) => o !== p).map((o) => o.id) : [];
          for (const other of others) {
            const next = nets.of(placed.uid, other);
            if (next) seen.add(next);
          }
        }
      }
    }
  }
  return found;
}

/** What the socket of this board is plugged into. */
export function feedOf(project: Project, items: Items, placed: Placed): Feed {
  if (placed.feed) return placed.feed;
  const item = items.get(placed.item);
  if (!item || feedersOf(project, items, placed.uid).length) return 'none';
  // What drives around cannot hang on a wall or on a computer.
  return project.drive ? 'bank' : isHungry(item) ? 'charger' : 'computer';
}

/** Is there anything on the desk that power comes from? */
export const hasSource = (project: Project, items: Items): boolean =>
  project.items.some((placed) => {
    const item = items.get(placed.item);
    if (!item) return false;
    return item.kind === 'board' ? feedOf(project, items, placed) !== 'none' : givesPower(item) && item.pins.some((p) => p.kind === 'rail') && !item.pins.some((p) => p.kind === 'supply');
  });

/** How a board runs that has no cable in its socket. */
export interface Fed {
  /** Pin on which the power arrives. Undefined: nothing arrives, the board is off. */
  pin?: string;
  /** Pins that the board itself puts a voltage on. */
  rails: ReadonlySet<string>;
  /** Amperes that it takes there. */
  amps: number;
}

export const OFF: Fed = { rails: new Set(), amps: 0 };

/** A board starts from this share of the least voltage that its maker names, and stops a little below. Makers leave room. */
const STARTS = 0.8;
const STOPS = 0.74;

/** The least voltage at an input. The number of the board belongs to its main input, a pin for a lithium cell takes less. */
function leastAt(item: Item, pin: Pin): number {
  const named = limitOf(item, 'supplyVoltsMin', { pin })?.value;
  const usual = pin.volts ?? 5;
  return named === undefined || named > usual * 1.02 ? usual * 0.9 : named;
}

/** Volts on this pin below which a board without a cable goes off. */
export function stopsAt(item: Item, pin: string): number {
  const p = item.pins.find((x) => x.id === pin);
  return !p ? 0 : (p.kind === 'supply' ? leastAt(item, p) : (p.volts ?? 0) * 1.06) * STOPS;
}

/** Batteries that suit an input of this board, with that input. Only inputs whose maker says what they take. */
export function batteriesFor(item: Item, batteries: readonly { id: string; volts: number }[]): { id: string; pin: string }[] {
  for (const p of [...item.pins].sort((a, b) => Number(b.kind === 'supply') - Number(a.kind === 'supply'))) {
    if (!takesPower(p)) continue;
    const cell = p.volts !== undefined && p.volts >= 3.6 && p.volts <= 4.25;
    const [min, max] = [limitOf(item, 'supplyVoltsMin', { pin: p })?.value, limitOf(item, 'supplyVoltsMax', { pin: p })?.value];
    const fits = batteries.filter(({ volts }) => (cell ? volts >= 3.6 && volts <= 4.25 : p.kind === 'supply' && min !== undefined && max !== undefined && volts >= min && volts <= max));
    if (fits.length) return fits.map(({ id }) => ({ id, pin: p.id }));
  }
  return [];
}

/**
 * How the voltages on its pins feed a board without a cable. `volts`: what lies on a pin against ground when the board
 * gives nothing itself. `before`: how it ran until now.
 */
export function fedBy(item: Item, volts: (pin: string) => number | undefined, before: Fed = OFF): Fed {
  for (const p of [...item.pins].sort((a, b) => Number(b.kind === 'supply') - Number(a.kind === 'supply'))) {
    if (!takesPower(p) || (p.kind === 'rail' && before.rails.has(p.id))) continue;
    const least = p.kind === 'supply' ? leastAt(item, p) : (p.volts ?? Infinity) * 1.06;
    const now = volts(p.id);
    if (now === undefined || now < least * (before.pin === p.id ? STOPS : STARTS)) continue;
    // A regulator makes less out of what comes in. Those for 3.3 V work from a single lithium cell too.
    const rails = item.pins.filter((r) => r.kind === 'rail' && r.volts !== undefined && (p.kind === 'supply' ? r.volts <= Math.max(3.3, now + 0.6) : r.volts < p.volts!)).map((r) => r.id);
    return { pin: p.id, rails: new Set(rails), amps: before.pin === p.id ? before.amps : ownAmps(item).amps };
  }
  return OFF;
}

/** Where every board of a circuit has its power from while the time goes on. */
export class Supply {
  /** Boards without a cable. */
  readonly fed = new Map<string, Fed>();
  private readonly boards: { uid: string; item: Item; feed: Feed }[] = [];

  /** `before`: a board that ran on its battery goes on when only something else on the desk was changed. `hands`: somebody may have pulled a plug. */
  constructor(project: Project, items: Items, before?: Supply, hands?: AllHands) {
    for (const placed of project.items) {
      const item = items.get(placed.item);
      if (item?.kind !== 'board') continue;
      const feed = hands?.get(placed.uid)?.unplugged ? 'none' : feedOf(project, items, placed);
      this.boards.push({ uid: placed.uid, item, feed });
      if (feed === 'none') this.fed.set(placed.uid, before?.fed.get(placed.uid) ?? OFF);
    }
  }

  /** What the socket of a board is plugged into. */
  feedOf(uid: string): Feed | undefined {
    return this.boards.find((b) => b.uid === uid)?.feed;
  }

  has(uid: string): boolean {
    const fed = this.fed.get(uid);
    return !fed || fed.pin !== undefined;
  }

  /** Follows what arrives at the boards. True when one of them came to life, went off or gives other voltages: the circuit is another one then. */
  look(solved: Solved, load: (uid: string, amps: number) => void, does?: (uid: string) => ChipState): boolean {
    if (!solved.settled || solved.short) return false;
    let other = false;
    for (const { uid, item } of this.boards) {
      const before = this.fed.get(uid);
      if (!before) continue;
      const now = fedBy(item, (pin) => solved.volts(uid, pin), before);
      if (now.pin === undefined && before.pin === undefined) continue;
      const amps = now.pin === before.pin ? takenBy(item, uid, solved, now.pin, does?.(uid)).amps : now.amps;
      if (now.pin !== before.pin || now.rails.size !== before.rails.size || [...now.rails].some((r) => !before.rails.has(r))) other = true;
      // Every little change would keep the circuit from ever coming to rest.
      const same = Math.abs(amps - before.amps) < Math.max(amps, before.amps) * 0.05;
      this.fed.set(uid, { ...now, amps: same ? before.amps : amps });
      if (!other && !same) load(uid, amps);
    }
    return other;
  }

  /** Boards that take more over their cable than the other end gives. */
  cables(solved: Solved, does?: (uid: string) => ChipState): Overload[] {
    if (!solved.settled || solved.short) return [];
    return this.boards.flatMap(({ uid, item, feed }) => {
      if (feed === 'none') return [];
      const [value, max] = [takenBy(item, uid, solved, undefined, does?.(uid)).amps * 1000, FEED_MOST[feed]];
      return value > max * 1.02 ? [{ kind: 'cable' as const, uid, value, max }] : [];
    });
  }
}

/** What a board takes itself: as its maker says, or at least what its chip needs for what it does. `known`: whose number that is. */
function ownAmps(item: Item, does: ChipState = 'run'): { amps: number; known: 'board' | 'chip' | undefined } {
  const asleep = does === 'deep' ? limitOf(item, 'sleepMilliamps')?.value : undefined;
  if (asleep !== undefined) return { amps: asleep / 1000, known: 'board' };
  const chip = chipAmps(item, does);
  const whole = limitOf(item, 'supplyMilliamps')?.value;
  if (whole === undefined) return { amps: chip ?? 0, known: chip === undefined ? undefined : 'chip' };
  // The maker measured while the program ran. A chip that rests takes that much less, and the rest of the board stays on.
  const saved = chip === undefined ? 0 : Math.max(0, chipAmps(item, 'run')! - chip);
  return { amps: Math.max(chip ?? 0, whole / 1000 - saved), known: 'board' };
}

/** Amperes that a board takes for itself and for everything on its pins. `own`: those for itself. */
export function takenBy(item: Item, uid: string, solved: Solved, input?: string, does?: ChipState): { amps: number; own: number; known: 'board' | 'chip' | undefined } {
  const own = ownAmps(item, does);
  const out = item.pins.reduce((sum, p) => (p.id !== input && (p.kind === 'rail' || p.kind === 'io') ? sum + Math.max(0, -solved.amps(uid, p.id)) : sum), 0);
  return { amps: own.amps + out, own: own.amps, known: own.known };
}

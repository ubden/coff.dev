import { limitOf, type Item } from '@coff/catalog';

/** What a buzzer or a speaker sounds like at the moment. */
export interface Sound {
  /** Undefined for a single click. */
  hertz: number | undefined;
  /** 0 to 1 */
  volume: number;
}

/** Fewer turns in a second are clicks and not a tone. */
const LOWEST = 20;
/** Volts that move the cone of a speaker far enough to be heard. */
const LEAST = 0.05;
/** Seconds after which an old high or low voltage no longer counts. */
const FORGETS = 0.03;
/** Seconds of its voltage that an active buzzer sums up: long enough for the pulses of a dimmed pin. */
const LISTENS = 0.02;
/** Turns that are looked at: enough for a steady number, few enough to follow a melody. */
const COUNT = 5;

/** Listens to one part. */
export interface Ear {
  /** The voltage across the part from one moment to another. */
  hear(from: number, to: number, volts: number): void;
  /** What it sounds like now. Undefined while it is silent. */
  sound(now: number): Sound | undefined;
}

/** An active buzzer: its own tone as soon as it has voltage. */
class Beeper implements Ear {
  private sum = 0;
  private time = 0;
  /** The same of the piece of time before this one. */
  private past = [0, 0];
  private last = 0;
  private readonly hertz: number;
  private readonly full: number;
  /** `full`: volts from which on it is as loud as it gets. */
  constructor(hertz: number, full: number) {
    this.hertz = hertz;
    this.full = full;
  }
  hear(from: number, to: number, volts: number): void {
    if (this.time > LISTENS) this.past = [this.sum, this.time], (this.sum = this.time = 0);
    this.sum += volts * (to - from);
    this.time += to - from;
  }
  sound(): Sound | undefined {
    // What was long ago counts no more. Only a very short piece also needs the one before it.
    const [sum, time] = this.time < LISTENS / 4 ? [this.sum + this.past[0]!, this.time + this.past[1]!] : [this.sum, this.time];
    if (time > 0) this.last = sum / time;
    this.past = [0, 0];
    this.sum = this.time = 0;
    // With less voltage it gets weaker, and below a good third it stays silent.
    const volume = Math.min(1, (this.last / this.full - 0.4) / 0.6);
    return volume > 0 ? { hertz: this.hertz, volume } : undefined;
  }
}

/** A coil with a cone or a plate: it follows the voltage, so only changes make a sound. */
export class Cone implements Ear {
  private high = 0;
  private low = 0;
  private up = false;
  private rises: number[] = [];
  private width = 0;
  private click = 0;
  private readonly full: number;
  /** `full`: volts from the middle to the top for the full volume. */
  constructor(full: number) {
    this.full = full;
  }
  hear(from: number, to: number, volts: number): void {
    const fades = 1 - Math.exp(-(to - from) / FORGETS);
    this.high = Math.max(volts, this.high);
    this.low = Math.min(volts, this.low);
    const swing = this.high - this.low;
    if (swing > LEAST) {
      const middle = this.low + swing / 2;
      if (!this.up && volts > middle + swing * 0.15) {
        this.up = true;
        if (from - (this.rises.at(-1) ?? -1) > 1 / LOWEST) this.rises = [];
        this.rises.push(from);
        if (this.rises.length > COUNT) this.rises.shift();
        this.click = Math.max(this.click, this.loud(swing));
      } else if (this.up && volts < middle - swing * 0.15) {
        this.up = false;
        this.width = from - (this.rises.at(-1) ?? from);
        this.click = Math.max(this.click, this.loud(swing));
      }
    }
    this.high += (volts - this.high) * fades;
    this.low += (volts - this.low) * fades;
  }
  sound(now: number): Sound | undefined {
    const { rises, click } = this;
    this.click = 0;
    if (rises.length > 1) {
      const last = rises.at(-1)!;
      const period = steady(rises);
      // Very short pulses hardly move it.
      if (now - last < 2.5 * period) return { hertz: 1 / period, volume: this.loud(this.high - this.low) * Math.sin(Math.PI * Math.min(0.5, Math.max(0.02, Math.min(this.width / period, 1 - this.width / period)))) };
    }
    return click ? { hertz: undefined, volume: click } : undefined;
  }
  private readonly loud = (swing: number): number => Math.min(1, swing / 2 / this.full);
}

/** Seconds from one rise to the next. Where a melody goes on to another note, the turn in between belongs to neither. */
function steady(rises: readonly number[]): number {
  const gaps = rises.slice(1).map((at, i) => at - rises[i]!);
  const alike = (a: number, b: number) => Math.abs(a - b) < a * 0.05;
  for (let i = gaps.length - 1; i > 0; i--) {
    if (!alike(gaps[i]!, gaps[i - 1]!)) continue;
    let first = i - 1;
    while (first > 0 && alike(gaps[i]!, gaps[first - 1]!)) first--;
    return (rises[i + 1]! - rises[first]!) / (i + 1 - first);
  }
  return gaps.at(-1)!;
}

/** Whether people can hear it: a buzzer, a speaker, or a board with a speaker on it. */
export const isHeard = (item: Item): boolean => item.category === 'sound' || !!item.aboard?.some((a) => a.works?.as === 'pin-speaker');

/** The pins of a part that makes a sound, and the ear that listens to it. Undefined for all others. */
export function earOf(item: Item): { plus: string; minus: string; ear: Ear } | undefined {
  const switched = item.works?.as === 'switched';
  if (item.category !== 'sound' || !(item.pins.length === 2 || switched)) return undefined;
  const find = (id: string, kind: string) => (switched ? item.pins.find((p) => p.kind === kind) : item.pins.find((p) => p.id === id));
  const [plus, minus] = [find('+', 'supply') ?? item.pins[0]!, find('-', 'ground') ?? item.pins[1]!];
  const limit = (name: Parameters<typeof limitOf>[1]) => limitOf(item, name)?.value;
  const own = limit('toneHertz');
  if (own) return { plus: plus.id, minus: minus.id, ear: new Beeper(own, limit('supplyVoltsMin') ?? 4) };
  const [ohms, watts, volts] = [limit('coilOhms'), limit('powerWattsMax'), limit('supplyVoltsMax')];
  if (switched) return { plus: plus.id, minus: minus.id, ear: new Cone((limit('supplyVoltsMin') ?? 3) / 2) };
  if (!ohms) return undefined;
  return { plus: plus.id, minus: minus.id, ear: new Cone(volts ? volts / 2 : Math.sqrt(2 * ohms * (watts ?? 0.5))) };
}

const NOTES: [tr: string, en: string][] = [
  ['Do', 'C'],
  ['Do diyez', 'C sharp'],
  ['Re', 'D'],
  ['Re diyez', 'D sharp'],
  ['Mi', 'E'],
  ['Fa', 'F'],
  ['Fa diyez', 'F sharp'],
  ['Sol', 'G'],
  ['Sol diyez', 'G sharp'],
  ['La', 'A'],
  ['La diyez', 'A sharp'],
  ['Si', 'B'],
];

/** The note that a tone is, as long as it is not far off. */
export function noteOf(hertz: number): { tr: string; en: string } | undefined {
  const steps = 69 + 12 * Math.log2(hertz / 440);
  const near = Math.round(steps);
  if (near < 24 || near > 119 || Math.abs(steps - near) > 0.2) return undefined;
  const [tr, en] = NOTES[near % 12]!;
  return { tr, en };
}

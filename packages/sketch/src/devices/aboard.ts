import type { Sound } from '@coff/project';
import { between, isFlat, isPulse, type PinHand } from '@coff/project';
import { Device, type Glow, type Kinds } from './device.ts';

/** Seconds over which the eye adds up the light of a lamp that goes on and off. */
const SEES = 0.02;

/**
 * Lights in rows and columns that hang directly on pins of the board: one is on while its row is high and its
 * column is low. A program goes through the rows so fast that all of them seem to be on at once.
 */
export class LightGrid extends Device {
  private rows: string[] = [];
  private columns: string[] = [];
  /** Seconds that each light was on, in the piece of time that runs and in the one before it. */
  private now: number[] = [];
  private past: number[] = [];
  private began = 0;
  private pastTime = 0;
  /** Share of the time that each one is on right now, and since when. */
  private on: number[] = [];
  private since = 0;
  /** Brightness 0 to 9 of each light, where the software of the board itself goes through the rows. */
  private drawn: readonly number[] | undefined;
  /** The text that runs over it, or the letter that stands on it. */
  words = '';

  override start(): void {
    this.rows = this.jobs('rows');
    this.columns = this.jobs('columns');
    this.alone();
  }

  /** The program of the board starts again: nothing holds the lights any more. */
  override alone(): void {
    const all = this.rows.length * this.columns.length;
    for (const list of ['now', 'past', 'on'] as const) this[list] = new Array<number>(all).fill(0);
    this.began = this.since = this.site.now();
    this.pastTime = 0;
    this.drawn = undefined;
    this.words = '';
    this.version++;
  }

  /** The picture that the software of the board keeps on it, a brightness from 0 to 9 for each light. Undefined: the pins decide again. */
  draw(dots: readonly number[] | undefined): void {
    this.drawn = dots && [...dots];
    this.version++;
  }

  override edge(): void {
    this.add();
    const highs = this.rows.map((pin) => this.site.level(pin) ?? 0);
    const lows = this.columns.map((pin) => 1 - (this.site.level(pin) ?? 1));
    this.on = highs.flatMap((h) => lows.map((l) => h * l));
    this.version++;
  }
  override feel(): void {
    this.edge();
  }

  private add(): void {
    const now = this.site.now();
    const more = now - this.since;
    if (more > 0) this.on.forEach((share, i) => share && (this.now[i]! += share * more));
    this.since = now;
    if (now - this.began < SEES) return;
    [this.past, this.now] = [this.now, this.past.fill(0)];
    this.pastTime = now - this.began;
    this.began = now;
  }

  override light(name: string): Glow | undefined {
    const [row, column] = name.split(',').map(Number) as [number, number];
    const i = row * this.columns.length + column;
    if (!(i >= 0 && i < this.on.length)) return undefined;
    return { level: this.level(i) };
  }

  private level(i: number): number {
    if (this.drawn) return this.drawn[i]! / 9;
    this.add();
    const time = this.pastTime + (this.since - this.began);
    const share = time > 0 ? Math.min(1, (this.past[i]! + this.now[i]!) / time) : this.on[i]!;
    // One row after the other is the most that a program can do. The eye sees twice the light as one step of nine.
    const light = Math.min(1, share * this.rows.length);
    return Math.max(0, Math.min(1, (Math.log2(255 * light || 0.1) + 1) / 9));
  }

  /** The rows from top to bottom, each light from 0 to 9, as the MicroPython of the micro:bit writes a picture down. */
  override written(): string[] {
    const wide = this.columns.length;
    const dots = this.on.map((_, i) => Math.round(this.level(i) * 9));
    return [this.rows.map((_, r) => dots.slice(r * wide, (r + 1) * wide).join('')).join(':'), ...(this.words ? [this.words] : [])];
  }
}

/** Fewer turns in a second are clicks and not a tone. */
const LOWEST = 20;
const isUp = (hand: PinHand | undefined): boolean => (isFlat(hand) ? hand.volts > MIDDLE : hand === 'high');

/** A speaker with its amplifier that hangs on a pin of the board: it follows whatever the pin does. */
export class PinSpeaker extends Device {
  private hand: PinHand | undefined;
  /** When the pin went up the last times. */
  private rises: number[] = [];
  /** It moved since the last time somebody listened. */
  private click = false;
  /** What the software of the board plays on it, which mixes tones and sets how loud they are. */
  private tune: (() => Sound | undefined) | undefined;

  override start(): void {
    this.alone();
  }
  override alone(): void {
    this.hand = this.tune = undefined;
    this.rises = [];
    this.click = false;
  }

  play(tune: (() => Sound | undefined) | undefined): void {
    this.tune = tune;
  }

  override handed(_pin: string, hand: PinHand | undefined): void {
    if (isUp(hand) !== isUp(this.hand)) {
      this.click = true;
      if (isUp(hand)) this.rises = [...this.rises.slice(-4), this.site.now()];
    }
    this.hand = hand;
  }

  override hum(): Sound | undefined {
    const now = this.site.now();
    const { hand, rises, click } = this;
    this.click = false;
    const played = this.tune?.();
    if (played) return played;
    if (isPulse(hand)) return hand.hertz >= LOWEST && hand.duty > 0 && hand.duty < 1 ? { hertz: hand.hertz, volume: Math.sin(Math.PI * Math.min(hand.duty, 1 - hand.duty)) } : undefined;
    const period = rises.length > 1 ? (rises.at(-1)! - rises[0]!) / (rises.length - 1) : 1;
    return period < 1 / LOWEST && now - rises.at(-1)! < 2.5 * period ? { hertz: 1 / period, volume: 1 } : click ? { hertz: undefined, volume: 0.5 } : undefined;
  }
}

/** What people hear is a mix of many tones. These three, in turns a second, make a wave that looks like it. */
const TONES = [[310, 0.5], [730, 0.3], [1490, 0.2]] as const;

/**
 * A microphone whose wave goes to a pin that measures, while another pin gives it power. The wave stands in the
 * middle between ground and the supply and swings as far as it is loud.
 */
export class PinMicrophone extends Device {
  override feel(): void {
    const out = this.job('out');
    if (out === undefined) return;
    this.site.gives?.(out, () => {
      if (!this.high('power', true)) return 0;
      const now = this.site.now();
      const wave = TONES.reduce((sum, [hertz, share]) => sum + share * Math.sin(2 * Math.PI * hertz * now), 0);
      return MIDDLE * (1 + (this.site.sense('loudness') / 100) * wave);
    });
  }
  override alone(): void {
    this.feel();
  }
}
const MIDDLE = 1.65;

/** A light cell or a resistor that changes with the heat, between the supply and a pin that measures. */
export class PinSensor extends Device {
  override feel(): void {
    const out = this.job('out');
    const gives = out && this.site.item.works?.gives?.[out];
    if (!gives) return;
    const supply = this.site.volts('VCC') ?? 3.3;
    this.site.gives?.(out, () => {
      const at = between(gives.at, this.site.sense(gives.of));
      return Math.min(gives.share ? at * supply : at, supply - (gives.below ?? 0));
    });
  }
  override alone(): void {
    this.feel();
  }
}

/** What is soldered on a board and has no chip of its own that understands messages. */
export const ABOARD: Kinds = { 'light-grid': LightGrid, 'pin-speaker': PinSpeaker, 'pin-microphone': PinMicrophone, 'pin-sensor': PinSensor };

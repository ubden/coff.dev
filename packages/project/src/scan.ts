import { jobOf, type Works } from '@coff/catalog';
import type { Chip, Socket } from './chips.ts';
import { Curve, junction } from './flow.ts';

// Chips that light a field of lights one digit after the other. What they show comes from the program, see
// packages/sketch/src/devices. Here their legs switch as fast as the real ones, and the circuit works out every light.

/** What such a chip has been told to show. */
export interface Frame {
  /** The digits that take turns, each with its lights: bit 0 belongs to the first leg of the job `segments`. Empty: all is dark. */
  rows: readonly number[];
  /** Share of its turn for which the lights of a digit are on. */
  on: number;
}

/** How a chip drives its legs. Volts are counted from the supply down to the leg, or from the leg down to ground. */
interface Driver {
  /** Seconds that a digit has for its turn, and turns at the end of a round in which everything is dark. */
  turn: number;
  rests: number;
  /** The common leg of a digit gives current instead of taking it. */
  gives: boolean;
  /** Amperes through the leg of a digit that has its turn, and through the leg of a light that is on. */
  digit(volts: number): number;
  light(volts: number, ohms: number): number;
  /** Ohms to the other side while they are off. Without it the leg is open then. */
  digitOff?: number;
  lightOff?: number;
  /** Volts that the chip holds at its leg `current`. A resistor from there to the supply sets how much flows. */
  reference?: number;
}

/** Table 11 of the sheet: kilohms at ISET for these milliamperes, when the lights need 3.5, 3, 2.5, 2 and 1.5 V of 5 V. */
const MAX7219_MILLIAMPS = [40, 30, 20, 10];
const MAX7219_KILOHMS = [
  [9.69, 10.6, 11.0, 11.8, 12.2],
  [14.0, 15.0, 15.8, 17.1, 17.8],
  [22.6, 24.5, 25.9, 28.0, 29.8],
  [51.2, 55.4, 59.3, 63.7, 66.7],
];
/** Milliamperes for a resistor, by one column of the table. Beyond its ends the current goes with 1 / ohms. */
function fromTable(kilohms: number, column: number): number {
  const at = MAX7219_KILOHMS.findIndex((row) => row[column]! >= kilohms);
  if (at <= 0) {
    const edge = at < 0 ? MAX7219_KILOHMS.length - 1 : 0;
    return (MAX7219_MILLIAMPS[edge]! * MAX7219_KILOHMS[edge]![column]!) / Math.max(kilohms, 1);
  }
  const [low, high] = [MAX7219_KILOHMS[at - 1]![column]!, MAX7219_KILOHMS[at]![column]!];
  const share = Math.log(kilohms / low) / Math.log(high / low);
  return MAX7219_MILLIAMPS[at - 1]! * (MAX7219_MILLIAMPS[at]! / MAX7219_MILLIAMPS[at - 1]!) ** share;
}
/** Milliamperes out of a segment leg of the MAX7219 that is so many volts below the supply. */
export function max7219Milliamps(ohms: number, volts: number): number {
  if (!(ohms < 1e6) || volts <= 0) return 0;
  const place = Math.min(4, Math.max(0, (volts - 1.5) / 0.5));
  const left = Math.min(3, Math.floor(place));
  const [a, b] = [fromTable(ohms / 1000, left), fromTable(ohms / 1000, left + 1)];
  // The sheet promises the full current with one volt to spare. Below that the leg runs out of voltage.
  return (a + (b - a) * (place - left)) * (1 - Math.exp(-volts / 0.25));
}

const DRIVERS: Partial<Record<Works['as'], Driver>> = {
  max7219: {
    // 800 rounds of eight digits in a second. With fewer digits the rounds are shorter.
    turn: 1 / 6400,
    rests: 0,
    gives: false,
    // 320 mA at 0.65 V. Switched off it is pulled up with 2 mA at 0.3 V, and a light with 5 mA at 0.3 V down.
    digit: (v) => v / 2,
    light: (v, ohms) => max7219Milliamps(ohms, v) / 1000,
    digitOff: 150,
    lightOff: 60,
    reference: 1.19,
  },
  tm1637: {
    // The sheet of its bigger sister TM1638 names 0.5 ms for a digit, and as much at the end for the buttons.
    turn: 0.0005,
    rests: 1,
    gives: true,
    // 120 mA at 2 V and 140 mA at 3 V. A light gets 30 mA at 0.3 V and never more than 50 mA.
    digit: (v) => (v <= 0 ? v / 1000 : 0.143 * Math.tanh(v / 1.64)),
    light: (v) => (v <= 0 ? v / 1000 : 0.05 * Math.tanh(v / 0.433)),
  },
};

/** Whether the lights of this item hang on its legs, so that it has to light them one digit after the other. */
export const scans = (works: Works): boolean => !!DRIVERS[works.as] && jobOf(works, 'digits').length > 0;

/** Places in the memory: the digit that has its turn, the ohms at `current`, the share of the turn, the number of digits, and then their lights. */
const DIGIT = 0;
const OHMS = 1;
const ON = 2;
const COUNT = 3;
const ROWS = 4;

export class Scanner implements Chip {
  readonly uid: string;
  readonly single = false;
  readonly watch: Chip['watch'];
  bits = [false];
  since = 0;
  alarm = Infinity;
  memory: number[];
  private readonly s: Socket;
  private readonly drive: Driver;
  private readonly set: { curve: Curve; plus: number; at: number } | undefined;

  constructor(s: Socket, plus: string | undefined, minus: string, least: number) {
    const works = s.item.works!;
    const drive = DRIVERS[works.as]!;
    this.s = s;
    this.uid = s.uid;
    this.drive = drive;
    const [digits, lights, [current]] = [jobOf(works, 'digits'), jobOf(works, 'segments'), jobOf(works, 'current')];
    this.memory = [-1, current === undefined ? 0 : Infinity, 0, 0, ...digits.map(() => 0)];
    const [vcc, gnd] = [plus === undefined ? s.node(minus) : s.node(plus), s.node(minus)];
    this.watch = [(v, now) => v[vcc]! - v[gnd]! - (now ? 0.82 : 0.85) * least];
    if (plus === undefined) return;
    /** A leg with what it does while it is on, towards one side, and while it is off, towards the other. */
    const leg = (pin: string, up: boolean, on: () => boolean, passes: (volts: number) => number, off: number | undefined) => {
      const at = s.node(pin);
      const [top, bottom] = [[plus, vcc], [minus, gnd]] as const;
      const link = (high: readonly [string, number], low: readonly [string, number], pass: (v: number) => number) => s.add(new Curve(s.uid, [high[0], low[0]], [high[1], low[1]], pass));
      const here = [pin, at] as const;
      const does = (v: number) => (on() ? passes(v) : 0);
      const rests = (v: number) => (off === undefined || on() || !this.bits[0] ? 0 : v / off);
      if (up) link(top, here, does);
      else link(here, bottom, does);
      if (off !== undefined) up ? link(here, bottom, rests) : link(top, here, rests);
    };
    digits.forEach((pin, i) => leg(pin, drive.gives, () => this.memory[DIGIT] === i, drive.digit, drive.digitOff));
    lights.forEach((pin, i) => leg(pin, !drive.gives, () => this.lit(i), (v) => drive.light(v, this.memory[OHMS]!), drive.lightOff));
    if (current === undefined || drive.reference === undefined) return;
    const at = s.node(current);
    const holds = junction(drive.reference, 0.0004, 0.05);
    this.set = { curve: s.add(new Curve(s.uid, [current, minus], [at, gnd], (v) => (this.bits[0] ? holds(v) : 0))), plus: vcc, at };
  }

  private lit(light: number): boolean {
    const digit = this.memory[DIGIT]!;
    return digit >= 0 && ((this.memory[ROWS + digit]! >> light) & 1) === 1;
  }

  /** The program has sent something else to show. Gives the milliamperes of a light that takes 2 V, undefined until the chip knows. */
  show({ rows, on }: Frame): number | undefined {
    const next = [on, rows.length, ...rows];
    if (next.some((n, i) => this.memory[ON + i] !== n)) {
      next.forEach((n, i) => (this.memory[ON + i] = n));
      this.step();
      this.s.touch();
    }
    return this.set && this.bits[0] ? max7219Milliamps(this.memory[OHMS]!, 3) : undefined;
  }

  react(): void {
    this.step();
  }

  ring(): void {
    this.step();
  }

  mark(): string {
    return `${this.memory[DIGIT]! < 0 ? '' : this.memory[ROWS + this.memory[DIGIT]!]}:${this.memory[DIGIT]},${this.memory[OHMS]}`;
  }

  /** Looks which digit has its turn now, and when that changes. All chips of a kind keep step, so that many of them in a row are not more work than one. */
  private step(): void {
    const { turn, rests } = this.drive;
    const count = this.memory[COUNT]!;
    const time = this.s.now();
    this.memory[DIGIT] = -1;
    this.alarm = Infinity;
    if (!this.bits[0]) return;
    this.measure();
    if (!count || !this.memory[ON]) return;
    const begun = Math.floor(time / turn + 1e-6);
    for (let i = 0; i <= count + rests; i++) {
      const digit = (begun + i) % (count + rests);
      // Nothing changes while a digit without any light has its turn.
      if (digit >= count || !this.memory[ROWS + digit]) continue;
      const from = (begun + i) * turn;
      const to = from + this.memory[ON]! * turn;
      if (i > 0) return void (this.alarm = from);
      if (time >= to - 1e-9) continue;
      this.memory[DIGIT] = digit;
      return void (this.alarm = to);
    }
  }

  /** What hangs at the leg that sets the current. */
  private measure(): void {
    if (!this.set) return;
    const { curve, plus, at } = this.set;
    const amps = curve.pass(this.s.at(at));
    const ohms = amps > 1e-7 ? (this.s.at(plus) - this.s.at(at)) / amps : Infinity;
    const was = this.memory[OHMS]!;
    if (ohms === was || Math.abs(ohms / was - 1) < 0.01) return;
    this.memory[OHMS] = ohms;
  }
}

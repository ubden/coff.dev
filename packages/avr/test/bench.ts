import { assemble, type Assembled } from '../src/assembler.ts';
import { Chip, type ChipOptions } from '../src/chip.ts';
import { pinOf, planOf } from '../src/chips.ts';
import type { Called, Follower, Hand, Outside, Packing } from '../src/outside.ts';

/** A table with nothing on it but what a test puts there. It writes down what the chip does. */
export class Table implements Outside {
  readonly edges: { pin: number; hand: Hand; time: number }[] = [];
  readonly hands = new Map<number, Hand>();
  /** Levels that come from outside, and volts. */
  readonly levels = new Map<number, 0 | 1>();
  readonly holds = new Map<number, number>();
  readonly notes = new Map<string, string>();
  readonly said: { byte: number; time: number; packing: Packing }[] = [];
  /** Bytes on their way to the chip, with the moment at which each is there. */
  readonly coming: { byte: number; at: number }[] = [];
  /** What happens outside later. */
  readonly later: { at: number; work: () => void }[] = [];
  changed = 0;
  calm = true;
  now = 0;
  aref: number | undefined;
  volt = 5;
  peer: Called | undefined;
  follower: Follower | undefined;
  /** Devices on I2C: what they give, and what they got. */
  readonly devices = new Map<number, { gives: number[]; got: number[][] }>();
  readonly swapped: { byte: number; hertz: number; mode: number }[] = [];
  /** What comes back over SPI. */
  answer = (byte: number): number => byte ^ 255;
  took_ = 0;

  drive(pin: number, hand: Hand, time: number): void {
    this.hands.set(pin, hand);
    this.edges.push({ pin, hand, time });
    this.changed++;
  }
  quiet(time: number): number {
    this.now = Math.max(this.now, time);
    for (let l = this.later[0]; l && l.at <= time; l = this.later[0]) {
      this.later.shift();
      l.work();
      this.changed++;
    }
    return this.later[0]?.at ?? Infinity;
  }
  level(pin: number): 0 | 1 {
    const hand = this.hands.get(pin);
    const outer = this.levels.get(pin);
    if (hand === 'high') return 1;
    if (hand === 'low') return 0;
    return outer ?? (hand === 'up' ? 1 : 0);
  }
  volts(pin: number): number {
    return this.holds.get(pin) ?? this.level(pin) * this.volt;
  }
  reference(): number | undefined {
    return this.aref;
  }
  supply(): number {
    return this.volt;
  }
  chance(): number {
    return 0.5;
  }
  note = (key: string, _tr: string, en: string): void => void this.notes.set(key, en);

  readonly serial = {
    listen: (): void => {},
    say: (_unit: number, _pin: number, byte: number, packing: Packing, time: number): void => void this.said.push({ byte, packing, time }),
    next: (): number => this.coming[0]?.at ?? Infinity,
    take: (): number => this.coming.shift()!.byte,
  };
  readonly wires = {
    there: (address: number): boolean => this.devices.has(address),
    send: (address: number, bytes: readonly number[]): void => void this.devices.get(address)?.got.push([...bytes]),
    ask: (address: number, count: number): number[] | undefined => this.devices.get(address)?.gives.splice(0, count),
    took: (count: number): void => void (this.took_ = count),
    late: undefined,
    answer: (peer: Called | undefined): void => void (this.peer = peer),
  };
  readonly spi = {
    swap: (byte: number, hertz: number, mode: number): number => {
      this.swapped.push({ byte, hertz, mode });
      return this.answer(byte);
    },
    follow: (peer: Follower | undefined): void => void (this.follower = peer),
  };

  /** The moments at which a pin went up or down, in microseconds. */
  of(name: string): { hand: Hand; time: number }[] {
    const pin = pinOf(name);
    return this.edges.filter((e) => e.pin === pin).map(({ hand, time }) => ({ hand, time }));
  }
  hand(name: string): Hand {
    return this.hands.get(pinOf(name));
  }
  put(name: string, level: 0 | 1): void {
    this.levels.set(pinOf(name), level);
    this.changed++;
  }
}

export const HEAD = '#define __SFR_OFFSET 0\n#include <avr/io.h>\n';
/** A program in assembly, with the names of the chip. */
export function build(code: string, name = 'atmega328p'): Assembled {
  const made = assemble([{ name: 'program.S', code: HEAD + code }], planOf(name)!);
  const hard = made.mistakes.filter((m) => !m.soft);
  if (hard.length) throw new Error(hard.map((m) => `${m.line - 2}: ${m.en}`).join('\n'));
  return made;
}
/** A chip with this program in it. */
export function chip(code: string, name = 'atmega328p', more: Partial<ChipOptions> = {}): { chip: Chip; table: Table; made: Assembled } {
  const made = build(code, name);
  const table = new Table();
  const c = new Chip(planOf(name)!, { hertz: 16e6, outside: table, ...more });
  c.cpu.load(made.flash);
  return { chip: c, table, made };
}

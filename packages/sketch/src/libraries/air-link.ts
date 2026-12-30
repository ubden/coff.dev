import { packed, unpacked } from '../devices/air-words.ts';
import { Ref, type Machine, type Wait } from '../machine.ts';
import { outputs, shift, type Spi } from './spi.ts';
import { theWire, type TwoWire } from './wire.ts';

/** What a program hands over with or without a pointer: `Wire`, `&Wire`, or nothing at all. */
export const pointed = <T>(given: unknown): T | undefined => ((given instanceof Ref ? given.at[given.i] : given) as T) || undefined;
export const wireOf = (given: unknown): TwoWire | undefined => pointed<TwoWire>(given);

/** The way of a library to a chip on I2C that takes commands and answers with checked numbers. */
export class Chip {
  /** Name of the chip in notes. */
  readonly name: string;
  address: number;
  wire: TwoWire | undefined;
  begun = false;
  constructor(name: string, address: number) {
    this.name = name;
    this.address = address;
  }

  /** Takes the wires and starts them when the program has not. */
  open(m: Machine, address = this.address, wire?: TwoWire): this {
    this.address = address;
    this.wire = wire ?? this.wire ?? theWire(m);
    if (!this.wire.of(m).begun) this.wire.begin(m);
    this.begun = true;
    return this;
  }

  /** False, and a note for the person, when the program has forgotten the first step. */
  opened(m: Machine, first = 'begin'): boolean {
    if (!this.begun) m.world.note(`air ${first} ${this.name}`, `${this.name} okunamıyor, çünkü setup içinde ….${first}(); yok.`, `The ${this.name} cannot be read because ….${first}(); is missing in setup.`);
    return this.begun;
  }

  /** Sends bytes. 0 when they arrived, like Wire.endTransmission. */
  send(m: Machine, ...bytes: number[]): number {
    return this.opened(m) ? this.wire!.send(m, this.address, bytes) : 4;
  }
  /** Bytes from the chip, fewer or none when it does not answer. */
  ask(m: Machine, count: number): number[] {
    return this.opened(m) ? this.wire!.ask(m, this.address, count) : [];
  }
  /** Bytes from a place in the chip. */
  read(m: Machine, at: number, count: number): number[] {
    return this.send(m, at) === 0 ? this.ask(m, count) : [];
  }

  /** A command of 16 bits, with numbers behind it if there are any. */
  order(m: Machine, code: number, ...words: number[]): boolean {
    return this.send(m, (code >> 8) & 255, code & 255, ...packed(words)) === 0;
  }
  /** Checked numbers from the chip. Undefined when they do not come. */
  words(m: Machine, count: number): number[] | undefined {
    return unpacked(this.ask(m, count * 3), count);
  }
}

/** Four wires as a program names them: the ones of the board, or any pins. */
export interface Four {
  select: number;
  spi?: Spi;
  pins?: { clock: number; out: number; in: number };
}

/** The way to a chip with registers, over two wires or over four. */
export class Cable extends Chip {
  four: Four | undefined;
  /** Bytes without a meaning before the first real one, when it is read over four wires. */
  blanks = 0;

  /** Takes four wires in place of two. */
  attach(m: Machine, four: Four): this {
    this.four = four;
    this.begun = true;
    if (four.spi && !four.spi.of(m).begun) four.spi.begin(m);
    outputs(m, four.select, four.pins?.clock, four.pins?.out);
    return this;
  }
  private swap(m: Machine, bytes: number[]): number[] {
    const { spi, select, pins } = this.four!;
    return pins ? shift(m, { ...pins, select }, bytes, 250_000) : spi!.swap(m, bytes, select);
  }

  /** The byte that names a register over four wires. */
  protected named(_m: Machine, at: number): number {
    return at & 0x7f;
  }

  override read(m: Machine, at: number, count: number): number[] {
    if (!this.four) return super.read(m, at, count);
    if (!this.opened(m)) return [];
    const name = this.named(m, at) | 0x80;
    return this.swap(m, [name, ...new Array<number>(this.blanks + count).fill(0)]).slice(1 + this.blanks);
  }
  write(m: Machine, at: number, value: number): boolean {
    if (!this.four) return this.send(m, at, value) === 0;
    if (!this.opened(m)) return false;
    this.swap(m, [this.named(m, at), value]);
    return true;
  }
}

/** Height above the sea in metres by the pressure there and here, both in hPa. */
export const heightOf = (here: number, sea: number): number => Math.fround(44330 * (1 - (here / sea) ** 0.1903));

/**
 * Sends a command, waits and fetches the answer, as most functions of these libraries do. `then` makes the
 * result out of it; undefined stands for no answer.
 */
export function fetch(m: Machine, chip: Chip, sent: boolean, us: number, count: number, then: (words: number[] | undefined) => unknown): number {
  if (!sent) return then(undefined) as number;
  // The wait is part of the function: the program goes on only when it is over.
  const until = m.time + us;
  m.wait = { until, test: () => (m.time >= until ? then(chip.words(m, count)) : undefined) };
  return 0;
}

/**
 * Does several things one after the other, each after a wait in microseconds. The value of the last one goes
 * to the program; a step before it ends everything by giving one.
 */
export function steps(m: Machine, ...list: (readonly [us: number, act: () => unknown])[]): number {
  let at = 0;
  let next = m.time + list[0]![0];
  const wait: Wait = {
    until: Infinity,
    each: list[0]![0],
    test: () => {
      while (m.time >= next) {
        const found = list[at++]![1]();
        if (found !== undefined || at === list.length) return found ?? 0;
        next = m.time + list[at]![0];
      }
      wait.each = next - m.time;
      return undefined;
    },
  };
  m.wait = wait;
  return 0;
}

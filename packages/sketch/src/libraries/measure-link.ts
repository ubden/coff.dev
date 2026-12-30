import { Ref, type Machine } from '../machine.ts';
import { theWire } from './climate-sensor.ts';
import { TwoWire } from './wire.ts';

/** Writes a value to where the program wants it: `&x`. */
export const put = (to: unknown, value: unknown): void => {
  if (to instanceof Ref) to.at[to.i] = value;
};

/** Two bytes as a number, the high one first. */
export const pairOf = (bytes: readonly number[], at = 0): number => ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0);
/** The same number with a sign. */
export const signedOf = (bytes: readonly number[], at = 0): number => (pairOf(bytes, at) << 16) >> 16;

/** Has the program wait until something is there, at most for `us` microseconds. It looks at once and then every `each`. */
export function until(m: Machine, us: number, each: number, look: () => unknown, late: unknown): unknown {
  const found = look();
  if (found !== undefined) return found;
  m.wait = { until: m.time + us, each, test: look, late };
  return 0;
}

/** The way of a library to its chip: the wires, the address and whether the program has called `begin`. */
export class Link {
  address: number;
  begun = false;
  /** Nobody answered the last time. */
  lost = false;
  private wire: TwoWire | undefined;
  /** How the program calls the function that has to come first. */
  private readonly first: string;
  /** What comes in while nobody answers. */
  private readonly nobody: number;
  constructor(address: number, first = 'begin', nobody = 0, wire?: TwoWire) {
    this.address = address;
    this.first = first;
    this.nobody = nobody;
    this.wire = wire;
  }

  wires(m: Machine): TwoWire {
    return (this.wire ??= theWire(m));
  }

  use(wire: TwoWire): void {
    this.wire = wire;
  }

  /** Starts the wires and looks whether the chip is there. */
  begin(m: Machine, address: number, wire?: TwoWire): boolean {
    if (wire) this.use(wire);
    this.address = address;
    this.begun = true;
    const wires = this.wires(m);
    if (!wires.of(m).begun) wires.begin(m);
    return this.here(m);
  }

  /** Whether somebody answers. If not, the person gets to know why. */
  here(m: Machine): boolean {
    const wires = this.wires(m);
    if (wires.send(m, this.address, []) === 0) return true;
    wires.send(m, this.address, [0]);
    return false;
  }

  /** The program is told when it has forgotten the first step. */
  private allowed(m: Machine): boolean {
    if (!this.begun) m.world.note(`${this.first} ${this.address}`, `Sensör okunamıyor, çünkü setup içinde ….${this.first}() yok.`, `The sensor cannot be read because ….${this.first}() is missing in setup.`);
    return this.begun;
  }

  /** 0 when it arrived, like Wire.endTransmission. */
  write(m: Machine, at: number, ...bytes: number[]): number {
    const answer = this.allowed(m) ? this.wires(m).send(m, this.address, [at, ...bytes]) : 4;
    this.lost = answer !== 0;
    return answer;
  }

  read(m: Machine, at: number, count: number): number[] {
    const bytes = this.allowed(m) ? this.wires(m).read(m, this.address, at, count) : [];
    this.lost = bytes.length < count;
    return Array.from({ length: count }, (_, i) => bytes[i] ?? this.nobody);
  }
  byte(m: Machine, at: number): number {
    return this.read(m, at, 1)[0]!;
  }

  /** Changes some bits of one place and leaves the others. */
  change(m: Machine, at: number, mask: number, bits: number): number {
    return this.write(m, at, (this.byte(m, at) & ~mask) | (bits & mask));
  }
}

/** Names that count up from 0, as in an enum. */
export const enumOf = (name: string, words: string): string => `typedef enum { ${words.trim().split(/\s+/).join(', ')} } ${name};`;

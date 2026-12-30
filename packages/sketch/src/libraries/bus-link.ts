import type { Device } from '../devices/device.ts';
import type { Machine } from '../machine.ts';
import { addressOf } from '../wiring.ts';
import { theWire, type TwoWire } from './wire.ts';

/** The way of a library to its chip over I2C: the wires, the address, and whether the program has called the function that comes first. */
export class BusLink {
  address: number;
  begun = false;
  /** Nobody answered the last time. */
  lost = false;
  /** Name of the chip, for notes to people. */
  readonly chip: string;
  /** What the program has to call first, as it is written. */
  private readonly first: string;
  private wire: TwoWire | undefined;

  constructor(chip: string, address: number, first = 'begin();', wire?: TwoWire) {
    this.chip = chip;
    this.address = address;
    this.first = first;
    this.wire = wire;
  }

  wires(m: Machine): TwoWire {
    return (this.wire ??= theWire(m));
  }

  /** Starts the wires, unless the program has done so already, and looks whether somebody is there. */
  begin(m: Machine, address = this.address, wire?: TwoWire): boolean {
    if (wire) this.wire = wire;
    this.address = address;
    this.begun = true;
    const wires = this.wires(m);
    if (!wires.of(m).begun) wires.begin(m);
    return this.here(m);
  }

  /** The same for libraries that leave the wires to the program. Without Wire.begin() the wires themselves say what is missing. */
  meet(m: Machine): boolean {
    this.begun = true;
    return this.here(m);
  }

  /** Whether somebody answers. If not, the person gets to know why. */
  here(m: Machine): boolean {
    const wires = this.wires(m);
    if (wires.send(m, this.address, []) === 0) return true;
    // An empty message only asks who is there. One with a byte in it also explains why nobody answers.
    wires.send(m, this.address, [0]);
    return false;
  }

  private allowed(m: Machine): boolean {
    if (!this.begun) m.world.note(`first ${this.chip}`, `Program ${this.chip} ile konuşamıyor, çünkü setup içinde ….${this.first} yok.`, `The program cannot talk to the ${this.chip} because ….${this.first} is missing in setup.`);
    return this.begun;
  }

  /** 0 when it arrived, like Wire.endTransmission. */
  send(m: Machine, ...bytes: number[]): number {
    const answer = this.allowed(m) ? this.wires(m).send(m, this.address, bytes) : 4;
    this.lost = answer !== 0;
    return answer;
  }
  /** Bytes without saying from where. `nobody`: what the program gets when nothing comes. */
  ask(m: Machine, count: number, nobody = 0): number[] {
    const bytes = this.allowed(m) ? this.wires(m).ask(m, this.address, count) : [];
    this.lost = bytes.length < count;
    return Array.from({ length: count }, (_, i) => bytes[i] ?? nobody);
  }
  /** Bytes from a place in the chip on. */
  read(m: Machine, at: number, count: number, nobody = 0): number[] {
    return this.send(m, at) ? new Array<number>(count).fill(nobody) : this.ask(m, count, nobody);
  }
  byte = (m: Machine, at: number, nobody = 0): number => this.read(m, at, 1, nobody)[0]!;
  /** Two bytes, the high one first. */
  pair(m: Machine, at: number): number {
    const [high, low] = this.read(m, at, 2) as [number, number];
    return high * 256 + low;
  }
  signed = (m: Machine, at: number): number => (this.pair(m, at) << 16) >> 16;
  putPair = (m: Machine, at: number, value: number): number => this.send(m, at, (value >> 8) & 255, value & 255);
  /** Changes some bits of one place and leaves the others. */
  change(m: Machine, at: number, mask: number, bits: number): number {
    return this.send(m, at, (this.byte(m, at) & ~mask) | (bits & mask));
  }

  /** The parts with power that hang on the same wires. */
  private parts(m: Machine): Device[] {
    const { sda } = this.wires(m).of(m);
    return sda === undefined ? [] : [...new Set(m.world.bus.at(sda).map((c) => c.device))];
  }
  /** The chip of this kind at the address of the library, if there is one. */
  part<T extends Device>(m: Machine, kind: abstract new (...values: never[]) => T): T | undefined {
    return this.parts(m).find((d): d is T => d instanceof kind && addressOf(d) === this.address);
  }
  /** Another chip than the one that the library is made for sits at the address. */
  stranger(m: Machine, kind: abstract new (...values: never[]) => Device): Device | undefined {
    return this.part(m, kind) ? undefined : this.parts(m).find((d) => d.site.item.i2c && addressOf(d) === this.address);
  }
}

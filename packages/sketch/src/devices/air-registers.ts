import { pinWith, type Port } from './device.ts';
import { Registers } from './measure-registers.ts';

/**
 * A chip with registers that listens on two wires or on four. Over SPI the first byte of a message names the
 * register, and its highest bit says that the board wants to read.
 */
export abstract class Cabled extends Registers {
  /** Bytes without a meaning that come before the first real one when it is read over SPI. */
  protected readonly blanks: number = 0;
  /** Each byte that is written brings its own place along, as chips of Bosch want it: place, value, place, value. */
  protected readonly paired: boolean = false;
  /** Undefined: the next byte names a register. */
  private asked: { read: boolean; blanks: number } | undefined;

  /** The leg that answers over SPI chooses between two addresses over I2C. Open: the board itself decides. */
  override get ownAddress(): number | undefined {
    const { item } = this.site;
    const leg = pinWith(item, 'SPI MISO')?.id;
    const level = leg === undefined ? undefined : this.site.level(leg);
    const two = item.i2c?.addresses.map(Number);
    if (level === undefined || two?.length !== 2) return undefined;
    return level > 0.5 ? Math.max(...two) : Math.min(...two);
  }

  override receive(bytes: readonly number[]): boolean {
    if (!this.paired) return super.receive(bytes);
    if (bytes.length) this.place = bytes[0]!;
    for (let i = 1; i < bytes.length; i += 2) this.write(bytes[i - 1]!, bytes[i]!);
    return true;
  }

  override get ports(): Port[] {
    // Without a pin for "you are meant" the board can only be used over I2C.
    return super.ports.filter((p) => p.select !== undefined);
  }

  override edge(pin: string, high: boolean): void {
    if (!high && this.ports.some((p) => p.select === pin)) this.asked = undefined;
  }

  /** The register that a first byte over SPI means. */
  protected named(byte: number): number {
    return byte & 0x7f;
  }

  override swap(byte: number): number | undefined {
    if (!this.asked) {
      this.asked = { read: byte >= 0x80, blanks: this.blanks };
      this.place = this.named(byte);
      return undefined;
    }
    if (this.asked.read) return this.asked.blanks-- > 0 ? 0 : this.request(1)[0];
    this.write(this.place, byte);
    this.place = this.next(this.place);
    if (this.paired) this.asked = undefined;
    return undefined;
  }
}

/** The count whose value comes nearest to the wanted one. The value goes up or down all the way. */
export function countFor(top: number, wanted: number, value: (count: number) => number, least = 0): number {
  let [low, high] = [least, top];
  const up = value(high) > value(low);
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (value(middle) < wanted === up) low = middle;
    else high = middle;
  }
  return Math.abs(value(low) - wanted) <= Math.abs(value(high) - wanted) ? low : high;
}

/** A value that a filter lets in bit by bit. The first one passes as it is. */
export class Filter {
  private kept: number | undefined;
  /** `slow`: how many times weaker each new value counts, 1 for no filter. */
  take(value: number, slow: number, rounds = 1): number {
    this.kept = this.kept === undefined ? value : value + (this.kept - value) * (1 - 1 / slow) ** rounds;
    return this.kept;
  }
  forget(): void {
    this.kept = undefined;
  }
}

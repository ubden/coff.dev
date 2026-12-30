import { Device } from './device.ts';

/** The nearest whole number that fits into 16 bits with a sign. */
export const word = (n: number): number => Math.max(-32768, Math.min(32767, Math.round(n)));

/**
 * A chip whose memory is read and written over I2C: the first byte of a message says where, the others
 * go there one after the other.
 */
export abstract class Registers extends Device {
  protected readonly memory = new Uint8Array(256);
  protected place = 0;

  /** What the memory holds after the power came on. */
  protected fresh(values: Record<number, number>): void {
    this.memory.fill(0);
    for (const [at, value] of Object.entries(values)) this.memory[Number(at)] = value;
  }

  override receive(bytes: readonly number[]): boolean {
    if (!bytes.length) return true;
    this.place = bytes[0]!;
    for (const byte of bytes.slice(1)) {
      this.write(this.place, byte);
      this.place = this.next(this.place);
    }
    return true;
  }

  override request(count: number): number[] {
    return Array.from({ length: count }, () => {
      const byte = this.read(this.place);
      this.place = this.next(this.place);
      return byte & 255;
    });
  }

  /** The place after this one. */
  protected next(at: number): number {
    return (at + 1) & 255;
  }
  protected write(at: number, byte: number): void {
    this.memory[at] = byte;
  }
  protected read(at: number): number {
    return this.memory[at]!;
  }

  /** Puts a number into two places, the high byte first. */
  protected pair(at: number, value: number): void {
    this.memory[at] = (value >> 8) & 255;
    this.memory[at + 1] = value & 255;
  }
  /** The same with the low byte first. */
  protected pairLow(at: number, value: number): void {
    this.memory[at] = value & 255;
    this.memory[at + 1] = (value >> 8) & 255;
  }
}

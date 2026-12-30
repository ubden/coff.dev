import type { Port } from './device.ts';
import { BusChip } from './bus-chip.ts';

const WRITE = 0;
const UP = 1;
const DOWN = 2;
const READ = 3;

const WIPER = 0;

/**
 * Two potentiometers that turn by SPI: the MCP4131 with 129 steps, and the older MCP41010 with 256 and another first byte.
 * Both forget their place without power and start in the middle. Left out: the resistance of the sliding contact itself
 * (about 75 and 52 ohms), letting go of single ends, and reading: in and out share one leg, which hardly any program uses that way.
 */
export class Mcp4131 extends BusChip {
  /** The first of two bytes, while the second one is still missing. */
  private order: number | undefined;
  /** What the older one does as soon as its CS pin goes up. */
  private waiting: [order: number, byte: number] | undefined;
  private value = 0;

  /** The MCP41010, MCP41050 and MCP41100 are one family older. */
  private get old(): boolean {
    const { chip, name } = this.site.item;
    return /MCP41(01|05|10)0/.test(`${[chip].flat().join()} ${name}`);
  }
  private get steps(): number {
    return this.old ? 256 : 128;
  }

  override start(): void {
    super.start();
    this.order = this.waiting = undefined;
    this.move(this.steps / 2);
  }
  private move(value: number): void {
    this.value = Math.max(0, Math.min(this.steps, value));
    this.site.slide(this.value / this.steps);
    this.version++;
  }

  override edge(pin: string, high: boolean): void {
    if (pin !== this.ports[0]?.select) return;
    if (high && this.waiting) this.obey(...this.waiting);
    this.order = this.waiting = undefined;
  }
  private obey(order: number, byte: number): void {
    // The lowest bit means the only potentiometer in it.
    if (!(order & 1)) return;
    if ((order & 0x30) === 0x10) this.move(byte);
    // Switched off, the contact goes to the end B until the next number comes. Its place is not forgotten.
    else if ((order & 0x30) === 0x20) {
      this.site.slide(0);
      this.version++;
    }
  }

  override swap(byte: number, _port: Port): undefined {
    const { order } = this;
    if (order === undefined) return this.begin(byte);
    this.order = undefined;
    if (this.old) {
      this.waiting = [order, byte];
      return undefined;
    }
    // Everything above 128 means the end too.
    if (order >> 4 === WIPER && ((order >> 2) & 3) === WRITE) this.move(((order & 3) << 8) | byte);
    return undefined;
  }

  private begin(byte: number): undefined {
    const way = (byte >> 2) & 3;
    this.waiting = undefined;
    if (this.old || way === WRITE || way === READ) this.order = byte;
    // One step up or down is an order without a second byte.
    else if (byte >> 4 === WIPER) this.move(this.value + (way === UP ? 1 : way === DOWN ? -1 : 0));
    return undefined;
  }
}

/** Resistors in a row in the X9C103 and its sisters. The contact can stand in front of each and behind the last. */
const PARTS = 99;

/** The potentiometer X9C103, which goes one step with each pulse and can remember its place. */
export class X9c103 extends BusChip {
  /** The place it remembers without power. The data sheet names none for a new chip, so it is the middle. */
  readonly cells = Uint8Array.of(50);
  private place = 50;

  override start(): void {
    super.start();
    this.place = Math.min(PARTS, this.cells[0]!);
    this.move(0);
  }
  private move(by: number): void {
    this.place = Math.max(0, Math.min(PARTS, this.place + by));
    this.site.slide(this.place / PARTS);
    this.version++;
  }

  override edge(pin: string, high: boolean): void {
    if (pin === this.job('step') && !high && !this.high('select', true)) this.move(this.high('direction', true) ? 1 : -1);
    // It keeps its place when it is let go while the step pin is high.
    if (pin === this.job('select') && high && this.high('step', false)) this.cells[0] = this.place;
  }
}

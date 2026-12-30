import { Device, type Port } from './device.ts';

/**
 * A display chip on SPI. Besides the data it has a pin that tells what a byte is: 0 for a command, 1 for
 * what belongs to the command. The chip looks at it when the last bit of the byte arrives.
 */
export abstract class SpiScreen extends Device {
  /** The reset pin is low: nothing arrives. */
  protected held = false;

  /** A command. */
  protected abstract order(byte: number): void;
  /** A byte that belongs to the last command. May give the byte that goes back meanwhile. */
  protected abstract data(byte: number): number | undefined;
  /** Everything is as after switching on, only the picture in the memory stays. */
  protected abstract restart(): void;

  override start(): void {
    this.held = !this.high('reset', true);
    this.restart();
  }

  override feel(): void {
    this.hold(!this.high('reset', true));
  }

  override edge(pin: string, high: boolean): void {
    if (pin === this.job('reset')) this.hold(!high);
  }

  private hold(low: boolean): void {
    if (low && !this.held) this.restart();
    this.held = low;
  }

  override swap(byte: number, _port: Port): number | undefined {
    const pin = this.job('command')!;
    const level = this.site.level(pin);
    // With an open pin the chip cannot tell commands from data, so nothing useful happens.
    if (this.held || level === undefined) return undefined;
    if (level > 0.5) return this.data(byte);
    this.order(byte);
    return undefined;
  }
}

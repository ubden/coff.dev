import type { Port } from './device.ts';
import { BusChip } from './bus-chip.ts';

/**
 * Converters with two inputs: the MCP3002 with 10 bits and the MCP3202 with 12. After the first 1 come three bits: against
 * ground or against the other input, which input, and whether the number comes once or a second time the other way round.
 * They compare with their own supply.
 */
abstract class TwoInputs extends BusChip {
  protected abstract readonly bits: number;
  /** Bits since the one that starts a measurement. Zero: it waits for that one. */
  private count = 0;
  private order = 0;
  private value = 0;

  override start(): void {
    super.start();
    this.count = 0;
  }
  override edge(pin: string, _high: boolean): void {
    if (pin === this.ports[0]?.select) this.count = 0;
  }

  private measure(): number {
    const [alone, input] = [this.order & 4, (this.order >> 1) & 1];
    const volts = (i: number): number => this.site.volts(this.jobs('in')[i]!) ?? 0;
    const share = (volts(input) - (alone ? 0 : volts(1 - input))) / (this.supply || Infinity);
    return Math.max(0, Math.min(2 ** this.bits - 1, Math.floor(share * 2 ** this.bits + 1e-6)));
  }

  private step(given: number): number {
    if (!this.count) {
      this.count = given;
      this.order = 0;
      return 1;
    }
    const at = this.count++;
    if (at <= 3) this.order = this.order * 2 + given;
    if (at === 3) this.value = this.measure();
    if (at <= 3) return 1;
    // An empty bit, then the number from its top bit on. Then nothing but zeros, or once more from the lowest bit but one.
    const last = 4 + this.bits;
    if (at === 4 || at > (this.order & 1 ? last : last + this.bits - 1)) return 0;
    return (this.value >> (at <= last ? last - at : at - last)) & 1;
  }

  override swap(byte: number, _port: Port): number {
    let back = 0;
    for (let i = 7; i >= 0; i--) back = back * 2 + this.step((byte >> i) & 1);
    return back;
  }
}
export class Mcp3002 extends TwoInputs {
  protected readonly bits = 10;
}
export class Mcp3202 extends TwoInputs {
  protected readonly bits = 12;
}

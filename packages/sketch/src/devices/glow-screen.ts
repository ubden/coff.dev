import type { Port } from './device.ts';
import { SpiScreen } from './tft-screen.ts';

/** Splits an I2C message for a display. A byte in front tells what follows: commands, or dots for the memory. */
export function sorted(bytes: readonly number[], order: (byte: number) => void, store: (byte: number) => void): void {
  for (let i = 0; i < bytes.length; ) {
    const control = bytes[i++]!;
    // Either one more byte of this kind, or all the rest.
    const end = control & 0x80 ? Math.min(i + 1, bytes.length) : bytes.length;
    for (; i < end; i++) control & 0x40 ? store(bytes[i]!) : order(bytes[i]!);
  }
}

/** Highest voltage at the supply pins of a part. */
export const supplyOf = ({ site }: { site: SpiScreen['site'] }): number => Math.max(0, ...site.item.pins.filter((p) => p.kind === 'supply').map((p) => site.volts(p.id) ?? 0));

/** Puts bytes together for a display whose wires a program moves one by one, for example with shiftOut(). */
export class Bits {
  private bits = 0;
  private count = 0;

  /** A wire changed. Gives a byte when its last bit has come in. */
  edge({ site }: { site: SpiScreen['site'] }, port: Port | undefined, pin: string, high: boolean): number | undefined {
    if (!port) return undefined;
    // A new message begins with its first bit.
    if (pin === port.select) this.count = 0;
    if (pin !== port.clock || !high || (port.select !== undefined && (site.level(port.select) ?? 1) > 0.5)) return undefined;
    this.bits = ((this.bits << 1) | ((site.level(port.hears ?? '') ?? 0) > 0.5 ? 1 : 0)) & 255;
    if (++this.count < 8) return undefined;
    this.count = 0;
    return this.bits;
  }
}

/** A display with one color or greys on SPI that also listens to such programs. */
export abstract class SlowScreen extends SpiScreen {
  private readonly bits = new Bits();

  override edge(pin: string, high: boolean): void {
    super.edge(pin, high);
    const byte = this.bits.edge(this, this.ports[0], pin, high);
    if (byte !== undefined) this.whole(byte, this.ports[0]!);
  }

  /** Eight bits came in one after the other. */
  protected whole(byte: number, port: Port): void {
    this.swap(byte, port);
  }
}

import { Device } from './device.ts';

/** An I2C chip whose inputs compare with its own supply, and whose legs choose the address. */
export abstract class LeggedChip extends Device {
  /** Share of the supply from which on an input is 1. Below the rest of it the input is 0. */
  protected abstract readonly share: number;
  /** It does not answer at the moment. */
  protected abstract get busy(): boolean;

  private supply: string | undefined;
  protected get volts(): number {
    this.supply ??= this.site.item.pins.find((p) => p.kind === 'supply')!.id;
    return this.site.volts(this.supply) ?? 0;
  }

  /** 1 or 0 at a pin. Undefined: nobody holds it, or the volts are somewhere between. */
  protected bit(pin: string): 0 | 1 | undefined {
    const volts = this.site.volts(pin);
    const { volts: supply } = this;
    return volts === undefined ? undefined : volts >= this.share * supply ? 1 : volts <= (1 - this.share) * supply ? 0 : undefined;
  }

  override get ownAddress(): number | undefined {
    if (this.busy) return -1;
    const { addresses, legs } = this.site.item.i2c!;
    // On some boards the legs are out of reach and the address is a setting.
    if (!legs) return undefined;
    return Number(addresses[legs!.reduce((sum, leg, i) => sum + (this.bit(leg) ?? 0) * 2 ** i, 0)]);
  }
}

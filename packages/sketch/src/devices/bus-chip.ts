import type { PinHand } from '@coff/project';
import { Device } from './device.ts';

/** What the chips here have in common: they compare their inputs with their own supply, and they change an output only when it is a new one. */
export abstract class BusChip extends Device {
  private readonly shown = new Map<string, string>();

  override start(): void {
    this.shown.clear();
  }

  /** It does not answer at the moment. */
  protected get busy(): boolean {
    return false;
  }
  override get ownAddress(): number | undefined {
    return this.busy ? -1 : undefined;
  }

  /** Volts of its supply. A module with two of them runs from the higher one. */
  protected get supply(): number {
    const { site } = this;
    return Math.max(0, ...site.item.pins.filter((p) => p.kind === 'supply').map((p) => site.volts(p.id) ?? 0));
  }

  /** 1 or 0 at a pin. Undefined: nobody holds it, or the volts are somewhere between. */
  protected bit(pin: string, share = 0.7): 0 | 1 | undefined {
    const volts = this.site.volts(pin);
    const { supply } = this;
    return volts === undefined ? undefined : volts >= share * supply ? 1 : volts <= (1 - share) * supply ? 0 : undefined;
  }

  /** Sets an output. The circuit is worked out anew after each change, so the same thing again is left out. */
  protected set(pin: string, hand: PinHand | undefined, volts = this.supply): void {
    const now = `${typeof hand === 'object' ? JSON.stringify(hand) : hand} ${volts.toFixed(2)}`;
    if (this.shown.get(pin) === now) return;
    this.shown.set(pin, now);
    this.site.drive(pin, hand, volts);
  }
}

/** Two bytes of a number, the high one first, as often as a program asks for them. */
export const twice = (value: number, count: number): number[] => Array.from({ length: count }, (_, i) => (i % 2 ? value & 255 : (value >> 8) & 255));

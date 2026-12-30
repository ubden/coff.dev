import type { Site } from './device.ts';

/**
 * Where an exchange over SPI begins and ends for a part. The lines of the board announce both around every exchange,
 * even to a part whose select pin is held at 0 by something else, such as a wire in the wrong place. For such a part
 * everything is one endless exchange.
 */
export class Exchange {
  private open = false;

  /** Whether this change of the select pin is a real one. */
  turns(site: Site, pin: string, high: boolean): boolean {
    const real = high ? (site.level(pin) ?? 1) > 0.5 : !this.open;
    if (real) this.open = !high;
    return real;
  }

  /** The part has just got its power. */
  reset(): void {
    this.open = false;
  }
}

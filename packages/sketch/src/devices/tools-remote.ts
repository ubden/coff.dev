import { Device } from './device.ts';

/** Commands of the small remote control with 21 buttons that comes with most kits, in the order of its buttons. */
export const BUTTONS = [
  undefined,
  0x45, 0x46, 0x47, // CH- CH CH+
  0x44, 0x40, 0x43, // |<< >>| >||
  0x07, 0x15, 0x09, // - + EQ
  0x16, 0x19, 0x0d, // 0 100+ 200+
  0x0c, 0x18, 0x5e, // 1 2 3
  0x08, 0x1c, 0x5a, // 4 5 6
  0x42, 0x52, 0x4a, // 7 8 9
] as const;

/** Seconds that a whole NEC message takes, that a repetition takes, and between two starts. */
export const MESSAGE = 67.5e-3;
export const AGAIN = 11.8e-3;
export const PERIOD = 110e-3;

/** A message of the remote control. */
export interface Frame {
  /** Seconds at which it begins and ends. */
  from: number;
  to: number;
  command: number;
  /** The button is still held down: the remote control only says "the same again". */
  repeat: boolean;
}

/** A receiver for remote controls. The person holds a button down, the messages follow by themselves. */
export class IrReceiver extends Device {
  private presses: { button: number; from: number; to: number }[] = [];
  private shown = '';

  override start(): void {
    this.presses = [];
    this.shown = '';
  }

  /** The leg with the signal. */
  get out(): string | undefined {
    return this.job('out');
  }

  /** The button that the person holds, 0 for none. */
  private get button(): number {
    return Math.round(this.site.sense('remote'));
  }

  override feel(): void {
    const now = this.site.now();
    const { button } = this;
    const last = this.presses.at(-1);
    const held = last && last.to === Infinity ? last.button : 0;
    if (button !== held) {
      if (last && held) last.to = now;
      if (BUTTONS[button] !== undefined) this.presses.push({ button, from: now, to: Infinity });
      if (this.presses.length > 20) this.presses.shift();
    }
    // Pulses of 562.5 microseconds are too short to be worked out one by one, but the pin moves as long as the button is held.
    const volts = this.site.volts(this.site.item.pins.find((p) => p.kind === 'supply')!.id) ?? 0;
    const pin = this.out;
    const shown = `${button > 0} ${volts.toFixed(1)}`;
    if (pin === undefined || shown === this.shown) return;
    this.shown = shown;
    this.site.drive(pin, button > 0 ? { hertz: 889, duty: 0.5 } : 'up', volts);
  }

  /** The first message that begins after one moment and is over at another. */
  heard(after: number, until: number): Frame | undefined {
    for (const press of this.presses) {
      const command = BUTTONS[press.button]!;
      if (press.from >= after) {
        // A message that has begun is sent to its end.
        const to = press.from + MESSAGE;
        return to <= until ? { from: press.from, to, command, repeat: false } : undefined;
      }
      const from = press.from + Math.ceil((after - press.from) / PERIOD - 1e-9) * PERIOD;
      if (from >= press.to) continue;
      return from + AGAIN <= until ? { from, to: from + AGAIN, command, repeat: true } : undefined;
    }
    return undefined;
  }
}

import type { PinHand } from '@coff/project';
import { Unheard } from './more-light.ts';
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

/** The NEC code counts in this many seconds: 16 with light and 8 without at the start, or 4 for a repetition, then 1 with light and 1 or 3 without for each bit. */
const UNIT = 562.5e-6;
/** So long before its start a repetition is made ready. */
const EARLY = 3e-3;

/** A message of the remote control, or one that came as light from a part on the desk. */
export interface Frame {
  /** Seconds at which it begins and ends. */
  from: number;
  to: number;
  /** Light on, light off, light on and so on, in microseconds. */
  times: readonly number[];
}

/** What the remote control sends for one of its buttons. While it stays down it only says "the same again". */
function timesOf(command: number, repeat: boolean): number[] {
  const units = [16, repeat ? 4 : 8];
  // The address of this remote control is 0. Every byte comes once more with its bits turned round, and the lowest bit is the first.
  if (!repeat) for (const byte of [0, 255, command, command ^ 255]) for (let bit = 0; bit < 8; bit++) units.push(1, (byte >> bit) & 1 ? 3 : 1);
  return [...units, 1].map((n) => n * UNIT * 1e6);
}

/** A receiver for remote controls. The person holds a button down, the messages follow by themselves. */
export class IrReceiver extends Device {
  private presses: { button: number; from: number; to: number }[] = [];
  private shown = '';
  /** Messages that the button that is held down has sent. */
  private sent = 0;
  private readonly flashes = new Unheard(this);

  override start(): void {
    this.presses = [];
    this.shown = '';
  }

  /** While the button stays down, one message comes after the other. */
  override act(): void {
    this.flashes.look(this.presses.length > 0);
    const last = this.presses.at(-1);
    if (last?.to !== Infinity || this.out === undefined) return;
    const after = last.from + this.sent * PERIOD - this.site.now();
    if (after > EARLY) return;
    this.site.play(this.out, this.pulses(BUTTONS[last.button]!, this.sent > 0, Math.max(0, after)));
    this.sent++;
  }

  /** What programs see that look at the pulses themselves: the leg is 0 as long as light comes in. */
  private pulses(command: number, repeat: boolean, after: number): [number, PinHand][] {
    let at = after;
    return timesOf(command, repeat).map((micros, i) => {
      const from = at;
      at += micros / 1e6;
      return [from, i % 2 ? 'up' : 'low'] as [number, PinHand];
    }).concat([[at, 'up']]);
  }

  /** The leg with the signal. */
  get out(): string | undefined {
    return this.job('out');
  }

  /** The button that the person holds, 0 for none. With something in front of the part nothing of it arrives. */
  private get button(): number {
    return this.site.sense('covered') > 0 ? 0 : Math.round(this.site.sense('remote'));
  }

  override feel(): void {
    const now = this.site.now();
    const { button } = this;
    const last = this.presses.at(-1);
    const held = last && last.to === Infinity ? last.button : 0;
    if (button !== held) {
      if (last && held) last.to = now;
      if (BUTTONS[button] !== undefined) {
        this.presses.push({ button, from: now, to: Infinity });
        this.sent = 0;
      }
      if (this.presses.length > 20) this.presses.shift();
    }
    const volts = this.site.volts(this.site.item.pins.find((p) => p.kind === 'supply')!.id) ?? 0;
    const pin = this.out;
    const shown = volts.toFixed(1);
    if (pin === undefined || shown === this.shown) return;
    this.shown = shown;
    this.site.drive(pin, 'up', volts);
  }

  /** The first message that begins after one moment and is over at another. */
  heard(after: number, until: number): Frame | undefined {
    const [pressed, seen] = [this.sentBy(after, until), this.flashes.seen(after, until)];
    return pressed && seen ? (seen.from < pressed.from ? seen : pressed) : (pressed ?? seen);
  }
  /** One that the remote control in the hand of the person sent. */
  private sentBy(after: number, until: number): Frame | undefined {
    for (const press of this.presses) {
      const command = BUTTONS[press.button]!;
      if (press.from >= after) {
        // A message that has begun is sent to its end.
        const to = press.from + MESSAGE;
        return to <= until ? { from: press.from, to, times: timesOf(command, false) } : undefined;
      }
      const from = press.from + Math.ceil((after - press.from) / PERIOD - 1e-9) * PERIOD;
      if (from >= press.to) continue;
      return from + AGAIN <= until ? { from, to: from + AGAIN, times: timesOf(command, true) } : undefined;
    }
    return undefined;
  }
}

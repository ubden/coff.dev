import type { Talk } from '../talk.ts';
import { Ear } from '../uart.ts';
import { Device, pinWith } from './device.ts';

/** Volts of a 1 on the outputs of these modules, whatever their supply is. */
export const LOGIC = 3.3;

/** A part with a serial line. Bytes come in at its RX pin and go out at its TX pin. */
export abstract class LinePart extends Device {
  /** Bits in a second at which it listens and talks right now. */
  speed = 9600;
  private ear: Ear | undefined;
  /** Second at which its last byte has left. */
  private free = 0;

  get rx(): string {
    return pinWith(this.site.item, 'UART RX')!.id;
  }
  get tx(): string {
    return pinWith(this.site.item, 'UART TX')!.id;
  }

  /** Listens and talks at this speed from now on. What was on its way is gone. */
  protected open(speed: number, volts = LOGIC): void {
    this.speed = speed;
    this.ear = new Ear(speed, Infinity, () => this.site.now());
    this.free = 0;
    // The line rests at 1.
    this.site.drive(this.tx, 'high', volts);
  }

  override hear(pin: string, bytes: string, baud: number, at: number): void {
    if (pin === this.rx) this.ear?.hear(bytes, baud, at);
  }

  /** Bytes that have come in completely since the last time. */
  protected heard(): string {
    const bytes = this.ear?.bytes().splice(0) ?? [];
    return bytes.map((b) => String.fromCharCode(b)).join('');
  }

  /** Sends bytes, at the second `at` or as soon as the bytes before them have left. */
  say(bytes: string, at = 0): void {
    if (!bytes) return;
    this.free = Math.max(this.free, at, this.site.now());
    this.site.say(this.tx, bytes, this.speed, this.free);
    this.free += (bytes.length * 10) / this.speed;
  }
}

/** A number for this part that is the same every time the project is opened. */
export function numberOf(uid: string): number {
  let n = 2166136261;
  for (const c of uid) n = Math.imul(n ^ c.charCodeAt(0), 16777619) >>> 0;
  return n;
}

/** Hangs up when the phone is still connected. */
export const hangUp = (talk: Talk): void => {
  if (talk.on) talk.connect(false);
};

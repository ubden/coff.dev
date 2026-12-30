import { pinWith } from './device.ts';
import { Registers } from './measure-registers.ts';

const DEGREE = Math.PI / 180;

/** Seconds without another change after which it no longer turns. */
const STILL = 0.03;
/** Nothing turns faster than this many degrees a second: somebody moved a slider or put a robot back on its feet. */
const FASTEST = 2000;

/** A hand that shakes it moves back and forth so often in a second. Each time a finger or the table knocks at it once. */
const SHAKES = 4;
/** How strongly a hand shakes it on each axis, in g. */
const SWINGS = [0.6, 0.4, 0.5];
/** A knock lasts a few thousandths of a second. The values that a program reads are too slow for it, the search for taps is not. */
export const KNOCK = 4;

/** The field of the earth in Ankara in microtesla: along the ground and down into it (World Magnetic Model 2025). */
const ALONG = 25.4;
const DOWN = 40.9;

/** A chip that feels how its board lies and moves. */
export abstract class Lean extends Registers {
  /** Roll and pitch at the last change, when that was, and how fast both changed. */
  private lean: readonly number[] = [];
  private leaned = 0;
  private turns: readonly number[] = [0, 0];
  /** Since when somebody shakes it, and the knocks that were counted. */
  private shaken: number | undefined;
  private knocks = 0;

  /** To be called first in `start`. */
  protected settle(): void {
    this.lean = this.leans;
    this.leaned = this.site.now();
    this.turns = [0, 0];
    this.shaken = undefined;
    this.knocks = 0;
  }

  /** Some boards hold the address pin high themselves. There ground at this pin chooses the other address. */
  override get ownAddress(): number | undefined {
    const { item } = this.site;
    const pin = item.i2c && !item.i2c.legs && pinWith(item, 'I2C address');
    return pin && (this.site.level(pin.id) ?? 1) < 0.5 ? Math.min(...item.i2c!.addresses.map(Number)) : undefined;
  }

  private get leans(): number[] {
    return [this.site.sense('roll'), this.site.sense('pitch')];
  }

  /** The person changed something. */
  override feel(): void {
    const { leans, lean } = this;
    const now = this.site.now();
    if (!(this.site.sense('shaking') > 0.5)) this.shaken = undefined;
    else if (this.shaken === undefined) {
      this.shaken = now;
      this.knocks = 0;
    }
    const passed = now - this.leaned;
    if (passed <= 1e-3 || !leans.some((at, i) => at !== lean[i])) return;
    const turns = leans.map((at, i) => (((at - lean[i]! + 540) % 360) - 180) / passed);
    this.turns = turns.some((t) => Math.abs(t) > FASTEST) ? [0, 0] : turns;
    this.lean = leans;
    this.leaned = now;
  }

  /** Lying still it only feels what keeps it from falling: one g upwards. While it falls it feels nothing. In g, at the second `at`. */
  protected pull(at = this.site.now()): number[] {
    if (this.site.sense('falling') > 0.5) return [0, 0, 0];
    const still = this.up();
    if (this.shaken === undefined) return still;
    const swing = Math.sin(2 * Math.PI * SHAKES * (at - this.shaken));
    return still.map((g, i) => g + SWINGS[i]! * swing);
  }

  /** Where up is, without any shaking. */
  protected up(): number[] {
    const [roll, pitch] = this.leans.map((v) => v * DEGREE) as [number, number];
    return [-Math.sin(pitch), Math.sin(roll) * Math.cos(pitch), Math.cos(roll) * Math.cos(pitch)];
  }

  /** How fast it turns around x, y and z, in degrees a second. */
  protected turning(): number[] {
    const [x = 0, y = 0] = this.site.now() - this.leaned < STILL ? this.turns : [];
    return [x, y, this.site.sense('spin')];
  }

  /** Whether something has knocked at it since this was asked the last time. */
  protected knocked(): boolean {
    if (this.shaken === undefined) return false;
    const count = 1 + Math.floor((this.site.now() - this.shaken) * SHAKES);
    if (count <= this.knocks) return false;
    this.knocks = count;
    return true;
  }

  /** The field of the earth along x, y and z of the board in microtesla. North is the magnetic one, as with every compass. */
  protected field(): number[] {
    return fieldAt(this.site.sense('heading'), ...(this.leans as [number, number]));
  }

  // SPI: the first byte says where, its highest bit that the board wants to read.

  /** Bit of the first byte that makes the place go on by itself. 0: it always goes on. */
  protected readonly goes: number = 0;
  private opened = false;
  private reading = false;
  private going = true;

  override edge(pin: string, high: boolean): void {
    if (!high && pin === pinWith(this.site.item, 'SPI CS')?.id) this.opened = false;
  }

  override swap(byte: number): number | undefined {
    if (!this.opened) {
      this.opened = true;
      this.reading = byte >= 0x80;
      this.going = !this.goes || (byte & this.goes) !== 0;
      this.place = byte & (0x7f & ~this.goes);
      return undefined;
    }
    const at = this.place;
    if (this.going) this.place = this.next(at);
    if (this.reading) return this.read(at) & 255;
    this.write(at, byte);
    return undefined;
  }
}

/** The field of the earth in microtesla along x, y and z of a board that looks in this direction and is tilted like this. */
export function fieldAt(heading: number, roll: number, pitch: number): number[] {
  const [sz, cz] = [Math.sin(-heading * DEGREE), Math.cos(-heading * DEGREE)];
  const [sx, cx] = [Math.sin(roll * DEGREE), Math.cos(roll * DEGREE)];
  const [sy, cy] = [Math.sin(pitch * DEGREE), Math.cos(pitch * DEGREE)];
  return [cz * cy * ALONG + sy * DOWN, (cz * sy * sx - sz * cx) * ALONG - cy * sx * DOWN, (cz * sy * cx + sz * sx) * ALONG - cy * cx * DOWN];
}

/** Roll, pitch and heading in degrees of a board that feels up and the field of the earth like this. Down is not needed for the first two. */
export function lies(up: readonly number[], field: readonly number[]): [roll: number, pitch: number, heading: number] {
  const [x = 0, y = 0, z = 0] = up;
  const along = field.reduce((sum, f, i) => sum + f * up[i]!, 0);
  const north = field.map((f, i) => f - along * up[i]!);
  // West stands on both of them.
  const west = y * north[2]! - z * north[1]!;
  return [Math.atan2(y, z) / DEGREE, Math.asin(Math.max(-1, Math.min(1, -x))) / DEGREE, (Math.atan2(-west, north[0]!) / DEGREE + 360) % 360];
}

/** How a chip looks for taps: seconds of rest after the first one, seconds in which the second has to come, and whether it looks for two at all. */
export interface Tapping {
  rest: number;
  window: number;
  two: boolean;
}

/** Tells one tap from two in a row. */
export class Taps {
  private first: number | undefined;

  reset(): void {
    this.first = undefined;
  }

  find(now: number, knocked: boolean, { rest, window, two }: Tapping): 'one' | 'two' | undefined {
    if (!two) return knocked ? 'one' : undefined;
    if (this.first === undefined) {
      if (knocked) this.first = now;
      return undefined;
    }
    const passed = now - this.first;
    if (passed > rest + window) {
      // Nothing came after it, so it was a single one.
      this.first = knocked ? now : undefined;
      return 'one';
    }
    if (!knocked || passed < rest) return undefined;
    this.first = undefined;
    return 'two';
  }
}

/** Tells a program that wants to talk to an address from one that asks every address in turn who is there. */
export class Asked {
  private last = 0;

  really(address: number, wanted: number): boolean {
    const turn = address === this.last + 1;
    this.last = address;
    return address === wanted && !turn;
  }
}

import { FINGERS, type Fit } from './fit.ts';
import type { Place } from './places.ts';
import { clamp, Robot, type Motors } from './robot.ts';

/** Degrees of the servo at which a finger is straight, and at which it lies in the palm. */
export const FINGER = { open: 20, closed: 160 } as const;
/** Below this share a finger counts as straight, above the other one as bent. */
const STRAIGHT = 0.3;
const BENT = 0.6;

/** Signs that a hand can make, by the fingers that are straight. The thumb decides only where it is named. */
const SIGNS = {
  thumbUp: ['thumb'],
  rock: [],
  point: ['index'],
  scissors: ['index', 'tall'],
  horns: ['index', 'small'],
  paper: ['index', 'tall', 'ring', 'small'],
} as const;
export type Sign = keyof typeof SIGNS;

/** A hand on a table. Each servo pulls a string that bends one finger. */
export class Hand extends Robot {
  /** How far each finger is bent, 0 to 1, from the thumb on. */
  bent: number[] = FINGERS.map(() => 0.5);

  constructor(fit: Fit, place: Place, earlier?: Robot) {
    super(fit, place);
    this.goOn(earlier);
    if (earlier instanceof Hand) this.bent = earlier.bent;
  }

  /** How many fingers are straight. */
  get count(): number {
    return this.bent.filter((b) => b < STRAIGHT).length;
  }

  /** What it shows. Undefined while a finger is on its way. */
  get sign(): Sign | undefined {
    if (this.bent.some((b) => b >= STRAIGHT && b <= BENT)) return undefined;
    const straight = FINGERS.filter((_, i) => this.bent[i]! < STRAIGHT);
    const long = straight.filter((f) => f !== 'thumb');
    if (!long.length) return straight.length ? 'thumbUp' : 'rock';
    return (Object.keys(SIGNS) as Sign[]).find((sign) => SIGNS[sign].length === long.length && long.every((f) => (SIGNS[sign] as readonly string[]).includes(f)));
  }

  protected move(_seconds: number, { degrees }: Motors): void {
    this.bent = this.fit.joints.map(({ uid, flipped }) => clamp(((flipped ? 180 - degrees(uid) : degrees(uid)) - FINGER.open) / (FINGER.closed - FINGER.open), 0, 1));
  }

  protected collide(): void {}
}

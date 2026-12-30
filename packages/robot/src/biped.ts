import { push } from './cubes.ts';
import type { Fit } from './fit.ts';
import type { Place } from './places.ts';
import { clamp, type Motors, type Robot, type Vector } from './robot.ts';
import { radians } from './shapes.ts';
import { Walker } from './walker.ts';

/** Millimetres: hips from the middle, from the hips down to the ankle and from there to the sole, and its large feet. */
export const BIPED = { hip: 22, leg: 34, ankle: 12, long: 64, wide: 40, ahead: 5 } as const;
/** The body: half of its length and width, its lower and upper side. It is a little narrower at the top. */
const BODY = { long: 36, wide: 42, from: -6, to: 92 } as const;
/** Grams of the body and of one foot, and how high their middles are. */
const HEAVY = { body: 280, foot: 40, high: 45 } as const;

export interface Step {
  side: 1 | -1;
  /** Radians: how far the toes point to the left, and how far the sole is tilted so that the body leans to the left. */
  yaw: number;
  roll: number;
}

/**
 * A robot with two legs, each with a servo in the hip that turns the foot and one in the ankle that tilts it.
 * It walks like a penguin: lean onto one foot, turn the hips, lean onto the other one.
 */
export class Biped extends Walker {
  readonly steps: Step[] = [{ side: 1, yaw: 0, roll: 0 }, { side: -1, yaw: 0, roll: 0 }];

  constructor(fit: Fit, place: Place, earlier?: Robot) {
    super(fit, place, earlier);
    if (earlier instanceof Biped) earlier.steps.forEach((step, i) => Object.assign(this.steps[i]!, step));
    this.stand(1);
  }

  protected get round(): number {
    return 60;
  }

  protected override get slim(): boolean {
    return true;
  }

  get feet(): readonly [number, number] {
    return [[0, 4].filter((from) => this.touching.slice(from, from + 4).some(Boolean)).length, 2];
  }

  override reset(): void {
    this.up = [0, 0, 1];
    super.reset();
  }

  override put(x: number, y: number, a?: number): void {
    this.up = [0, 0, 1];
    super.put(x, y, a);
  }

  protected soles(): Vector[] {
    return this.steps.flatMap((step) => [1, -1].flatMap((x) => [1, -1].map((y): Vector => footAt(step, [BIPED.ahead + (x * BIPED.long) / 2, (y * BIPED.wide) / 2, -BIPED.ankle]))));
  }

  protected corners(): Vector[] {
    const { long, wide, from, to } = BODY;
    return [1, -1].flatMap((x) => [1, -1].flatMap((y): Vector[] => [[x * long, y * wide, from], [x * (long - 8), y * (wide - 8), to]]));
  }

  protected centre(): Vector {
    const all = HEAVY.body + 2 * HEAVY.foot;
    const [left, right] = this.steps.map((step) => footAt(step, [BIPED.ahead, 0, 0])) as [Vector, Vector];
    const sum = (i: 0 | 1 | 2) => (HEAVY.foot * (left[i] + right[i]) + (i === 2 ? HEAVY.body * HEAVY.high : 0)) / all;
    return [sum(0), sum(1), sum(2)];
  }

  protected move(seconds: number, { degrees }: Motors): void {
    for (const { uid, role, leg = 0, flipped } of this.fit.joints) {
      const at = degrees(uid);
      const by = clamp(radians((flipped ? 180 - at : at) - 90), -1.2, 1.2);
      this.steps[leg]![role === 'hip' ? 'yaw' : 'roll'] = by;
    }
    this.stand(seconds);
    for (const cube of this.cubes) push(cube, this.pose.x, this.pose.y, this.round - 8);
  }
}

/** Where a point of the foot is, seen from the middle between the hips. It is given from the ankle. */
export function footAt({ side, yaw, roll }: Step, [x, y, z]: Vector): Vector {
  const [cr, sr, cy, sy] = [Math.cos(roll), Math.sin(roll), Math.cos(yaw), Math.sin(yaw)];
  const across = y * cr - z * sr;
  return [x * cy - across * sy, side * BIPED.hip + x * sy + across * cy, y * sr + z * cr - BIPED.leg];
}

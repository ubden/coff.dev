import type { Point } from '@coff/catalog';
import { push } from './cubes.ts';
import { PLATES, type Fit, type Joint } from './fit.ts';
import type { Place } from './places.ts';
import { clamp, type Motors, type Robot, type Vector } from './robot.ts';
import { radians } from './shapes.ts';
import { Walker } from './walker.ts';

/** Millimetres of a leg: from its upright axis to the thigh, the thigh and the shin. */
export const LEG = { hip: 28, thigh: 55, shin: 80, foot: 5 } as const;
/** The lowest side of the body, below the axes of the hips. */
export const BELLY = 20;
/** Grams of the body with its battery and of one leg. */
const BODY = 420;
const EACH = 45;

export interface Leg {
  /** The upright axis of its hip. */
  at: Point;
  /** Where it points when its hip servo stands at 90, to the left of ahead. */
  rest: number;
  side: 1 | -1;
  /** Radians: to the left of ahead, and above the level. */
  yaw: number;
  thigh: number;
  shin: number;
  foot: Vector;
}

/** Where the legs sit: a pair at each end, the others evenly between them. */
export function hipsOf(legs: number): Pick<Leg, 'at' | 'rest' | 'side'>[] {
  const pairs = legs / 2;
  return Array.from({ length: legs }, (_, i) => {
    const side = i % 2 ? -1 : 1;
    const ahead = 1 - (2 * Math.floor(i / 2)) / (pairs - 1);
    return { at: [ahead * (PLATES.legs.front - 16), side * (PLATES.legs.wide / 2 - 8)], rest: side * radians(90 - 35 * ahead), side };
  });
}

/** A robot with four legs or more. */
export class Legs extends Walker {
  readonly legs: Leg[];

  constructor(fit: Fit, place: Place, earlier?: Robot) {
    super(fit, place, earlier);
    this.legs = hipsOf(1 + Math.max(...fit.joints.map((j) => j.leg ?? 0))).map((hip) => ({ ...hip, yaw: hip.rest, thigh: 0, shin: -Math.PI / 2, foot: [0, 0, 0] }));
    if (earlier instanceof Legs && earlier.legs.length === this.legs.length) earlier.legs.forEach((leg, i) => this.legs[i] && Object.assign(this.legs[i], leg));
    for (const leg of this.legs) stretch(leg);
    this.stand(1);
  }

  protected get round(): number {
    return 88;
  }

  get feet(): readonly [number, number] {
    return [this.touching.filter(Boolean).length, this.legs.length];
  }

  protected soles(): Vector[] {
    return this.legs.map(({ foot }) => [foot[0], foot[1], foot[2] - LEG.foot]);
  }

  protected corners(): Vector[] {
    const { front, back, wide } = PLATES.legs;
    return [front, back].flatMap((x) => [1, -1].map((s): Vector => [x, (s * wide) / 2, -BELLY]));
  }

  protected move(seconds: number, motors: Motors): void {
    for (const joint of this.fit.joints) this.bend(joint, motors.degrees(joint.uid));
    for (const leg of this.legs) stretch(leg);
    this.stand(seconds);
    for (const cube of this.cubes) push(cube, this.pose.x, this.pose.y, this.round - 10);
  }

  /** The servos of both sides are mounted as in a mirror: a larger number always means ahead, up and outwards. */
  private bend({ role, leg: n = 0, flipped }: Joint, at: number): void {
    const leg = this.legs[n]!;
    const by = radians((flipped ? 180 - at : at) - 90);
    if (role === 'hip') leg.yaw = leg.rest - leg.side * clamp(by, -1.2, 1.2);
    else if (role === 'thigh') leg.thigh = clamp(by, -1.35, 1.35);
    else leg.shin = clamp(by, -1.35, 1.35) - Math.PI / 2;
    if (role === 'thigh' && !this.fit.joints.some((j) => j.role === 'knee')) leg.shin = -Math.PI / 2;
  }

  /** The centre of gravity of the body and its legs. */
  protected centre(): Vector {
    const all = BODY + EACH * this.legs.length;
    const sum = (i: 0 | 1 | 2) => this.legs.reduce((n, { at, foot }) => n + EACH * (((i === 2 ? 0 : at[i]) + foot[i]) / 2), 0) / all;
    return [sum(0), sum(1), sum(2)];
  }
}

/** Works out where the foot is. */
function stretch(leg: Leg): void {
  const shin = leg.thigh + leg.shin;
  const out = LEG.hip + LEG.thigh * Math.cos(leg.thigh) + LEG.shin * Math.cos(shin);
  leg.foot = [leg.at[0] + out * Math.cos(leg.yaw), leg.at[1] + out * Math.sin(leg.yaw), LEG.thigh * Math.sin(leg.thigh) + LEG.shin * Math.sin(shin)];
}

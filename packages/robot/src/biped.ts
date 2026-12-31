import { push } from './cubes.ts';
import type { Fit } from './fit.ts';
import type { Place } from './places.ts';
import { clamp, type Motors, type Robot, type Vector } from './robot.ts';
import { radians } from './shapes.ts';
import { cross, dot, minus, Walker } from './walker.ts';

/** Millimetres: hips from the middle, from the hips down to the ankle and from there to the sole, and its large feet. */
export const BIPED = { hip: 22, leg: 34, ankle: 12, long: 64, wide: 40, ahead: 5 } as const;
/** A foot is a sheet of this thickness with round corners. How far two of them give way when they press against each other. */
const SHEET = 5;
const ROUND = 8;
const SOFT = 1.5;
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
  /** When the feet last ran into each other. */
  private clashed = -Infinity;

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
    this.clashed = -Infinity;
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

  /** Whether the feet touch each other, or did so a moment ago. */
  get rubs(): boolean {
    return this.time - this.clashed < 0.5;
  }

  /** Feet that meet do not go through each other: the hips give way, until the feet point the same way and then until they point ahead. */
  private part(): void {
    if (pressed(this.steps) <= SOFT) return;
    this.clashed = this.time;
    const goals = this.steps.map((s) => s.yaw);
    const mean = (goals[0]! + goals[1]!) / 2;
    const give = (by: number) => this.steps.forEach((step, i) => (step.yaw = by < 1 ? goals[i]! + (mean - goals[i]!) * by : mean * (2 - by)));
    let [held, free] = [0, 2];
    for (let i = 0; i < 8; i++) {
      const by = (held + free) / 2;
      give(by);
      if (pressed(this.steps) <= SOFT) free = by;
      else held = by;
    }
    give(free);
  }

  protected move(seconds: number, { degrees }: Motors): void {
    for (const { uid, role, leg = 0, flipped } of this.fit.joints) {
      const at = degrees(uid);
      const by = clamp(radians((flipped ? 180 - at : at) - 90), -1.2, 1.2);
      this.steps[leg]![role === 'hip' ? 'yaw' : 'roll'] = by;
    }
    this.part();
    this.stand(seconds);
    for (const cube of this.cubes) push(cube, this.pose.x, this.pose.y, this.round - 8);
  }
}

/** Millimetres by which the two feet are in each other. Below zero there is room between them. */
export function pressed(steps: readonly Step[]): number {
  const half = [BIPED.long / 2 - ROUND, BIPED.wide / 2 - ROUND, SHEET / 2];
  const middle: Vector = [BIPED.ahead, 0, SHEET / 2 - BIPED.ankle];
  const [a, b] = steps.map((step) => {
    const at = footAt(step, middle);
    const axis = (i: 0 | 1 | 2): Vector => minus(footAt(step, [middle[0] + +(i === 0), middle[1] + +(i === 1), middle[2] + +(i === 2)]), at);
    return { at, axes: [axis(0), axis(1), axis(2)] };
  }) as [{ at: Vector; axes: Vector[] }, { at: Vector; axes: Vector[] }];
  const apart = minus(b.at, a.at);
  let least = Infinity;
  const [side, other] = [a.axes[1]!, b.axes[1]!];
  // Two sheets are apart when there is a direction in which they are: along their own edges, across two of them, or half way between their sides, where two round corners meet.
  for (const way of [...a.axes, ...b.axes, ...a.axes.flatMap((u) => b.axes.map((v) => cross(u, v))), [side[0] + other[0], side[1] + other[1], side[2] + other[2]] as Vector]) {
    const long = Math.hypot(...way);
    if (long < 1e-6) continue;
    let reach = 0;
    for (const { axes } of [a, b]) {
      const along = axes.map((u) => dot(u, way));
      along.forEach((d, i) => (reach += half[i]! * Math.abs(d)));
      reach += ROUND * Math.hypot(along[0]!, along[1]!);
    }
    least = Math.min(least, (reach - Math.abs(dot(apart, way))) / long);
  }
  return least;
}

/** Where a point of the foot is, seen from the middle between the hips. It is given from the ankle. */
export function footAt({ side, yaw, roll }: Step, [x, y, z]: Vector): Vector {
  const [cr, sr, cy, sy] = [Math.cos(roll), Math.sin(roll), Math.cos(yaw), Math.sin(yaw)];
  const across = y * cr - z * sr;
  return [x * cy - across * sy, side * BIPED.hip + x * sy + across * cy, y * sr + z * cr - BIPED.leg];
}

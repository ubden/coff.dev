import type { Point } from '@coff/catalog';
import { push } from './cubes.ts';
import { PLATES, type Fit, type Joint } from './fit.ts';
import type { Place } from './places.ts';
import { clamp, Robot, type Motors, type Vector } from './robot.ts';
import { overlap, radians } from './shapes.ts';

/** Millimetres of a leg: from its upright axis to the thigh, the thigh and the shin. */
export const LEG = { hip: 28, thigh: 55, shin: 80, foot: 5 } as const;
/** The lowest side of the body, below the axes of the hips. */
export const BELLY = 20;
/** Grams of the body with its battery and of one leg. */
const BODY = 420;
const EACH = 45;
/** The body tips over at this many radians a second at most. */
const TIPS = radians(170);
/** Millimetres above the floor at which a foot still has a grip. */
const GRIP = 1.2;
const ROUND = 88;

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
  down: boolean;
}

/** Where the legs sit: one pair at each end, and one in the middle when there are six. */
export function hipsOf(legs: number): Pick<Leg, 'at' | 'rest' | 'side'>[] {
  const pairs = legs / 2;
  return Array.from({ length: legs }, (_, i) => {
    const side = i % 2 ? -1 : 1;
    const ahead = 1 - (2 * Math.floor(i / 2)) / (pairs - 1);
    return { at: [ahead * (PLATES.legs.front - 16), side * (PLATES.legs.wide / 2 - 8)], rest: side * radians(90 - 35 * ahead), side };
  });
}

/** Three points on which something stands: upwards, and how far the plane is from the middle. */
interface Stand {
  up: Vector;
  off: number;
}

/**
 * A robot with legs. It stands on what is lowest around its centre of gravity, and feet on the floor do not
 * slip: when they go back, the body goes ahead. It tips over when nothing holds it. Swing plays no part.
 */
export class Legs extends Robot {
  readonly legs: Leg[];
  /** Height of the hips above the floor. */
  high = 0;
  /** Millimetres that the centre of gravity could still move before the robot tips over. */
  balance = 0;
  /** The feet it stands on, in a ring, and the centre of gravity, on the floor. */
  ring: Point[] = [];
  middle: Point = [0, 0];
  /** It lies on its body. */
  lies = false;
  /** Where every point was on the floor and how high, before the last step. */
  private last: { x: number; y: number; high: number }[] = [];

  constructor(fit: Fit, place: Place, earlier?: Robot) {
    super(fit, place);
    this.goOn(earlier);
    this.legs = hipsOf(1 + Math.max(...fit.joints.map((j) => j.leg ?? 0))).map((hip) => ({ ...hip, yaw: hip.rest, thigh: 0, shin: -Math.PI / 2, foot: [0, 0, 0], down: false }));
    if (earlier instanceof Legs) {
      earlier.legs.forEach((leg, i) => this.legs[i] && Object.assign(this.legs[i], leg));
      this.up = earlier.up;
    }
    for (const leg of this.legs) stretch(leg);
    this.stand(1);
  }

  get feet(): number {
    return this.legs.filter((l) => l.down).length;
  }

  override reset(): void {
    super.reset();
    this.stand(1);
  }

  override put(x: number, y: number, a?: number): void {
    super.put(x, y, a);
    this.stand(0);
  }

  protected collide(): void {
    const { pose } = this;
    for (const b of this.blocks) {
      const hit = overlap(b, pose.x, pose.y, ROUND);
      if (!hit) continue;
      pose.x += hit.nx * hit.deep;
      pose.y += hit.ny * hit.deep;
      this.bumped = this.time;
    }
  }

  protected move(seconds: number, motors: Motors): void {
    for (const joint of this.fit.joints) this.bend(joint, motors.degrees(joint.uid));
    for (const leg of this.legs) stretch(leg);
    this.stand(seconds);
    for (const cube of this.cubes) push(cube, this.pose.x, this.pose.y, ROUND - 10);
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

  /** Finds how it stands now and where its feet have taken it. */
  private stand(seconds: number): void {
    const { pose, legs } = this;
    const { front, back, wide } = PLATES.legs;
    const corners = [front, back].flatMap((x) => [1, -1].map((s): Vector => [x, (s * wide) / 2, -BELLY]));
    const points: Vector[] = [...legs.map((l): Vector => [l.foot[0], l.foot[1], l.foot[2] - LEG.foot]), ...corners];
    const heavy = this.centre();
    const { up } = standOf(points, heavy) ?? { up: [0, 0, 1] as Vector };
    this.up = towards(this.up, up, TIPS * seconds);
    // The floor is level: turned so that `up` points up, every point has its place on it.
    const level = levelled(this.up);
    const flat = points.map(level);
    const lowest = Math.min(...flat.map((p) => p[2]));
    this.high = -lowest;
    const now = flat.map(([x, y, z]) => ({ x, y, high: z - lowest }));

    const still = now.flatMap((p, i) => {
      const was = this.last[i];
      const grip = was ? Math.min(1 - p.high / GRIP, 1 - was.high / GRIP) : 0;
      return was && grip > 0 ? [{ p, was, grip }] : [];
    });
    if (still.length) {
      const all = still.reduce((n, s) => n + s.grip, 0);
      const mean = (of: (s: (typeof still)[number]) => number) => still.reduce((n, s) => n + of(s) * s.grip, 0) / all;
      const [px, py, wx, wy] = [mean((s) => s.p.x), mean((s) => s.p.y), mean((s) => s.was.x), mean((s) => s.was.y)];
      const [cross, dot] = [mean((s) => (s.p.x - px) * (s.was.y - wy) - (s.p.y - py) * (s.was.x - wx)), mean((s) => (s.p.x - px) * (s.was.x - wx) + (s.p.y - py) * (s.was.y - wy))];
      const turn = still.length > 1 ? Math.atan2(cross, dot) : 0;
      const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
      const [mx, my] = [wx - (px * cos - py * sin), wy - (px * sin + py * cos)];
      pose.x += mx * Math.cos(pose.a) - my * Math.sin(pose.a);
      pose.y += mx * Math.sin(pose.a) + my * Math.cos(pose.a);
      pose.a += turn;
      this.collide();
    }
    this.last = now;

    const onFloor = (x: number, y: number): Point => [pose.x + x * Math.cos(pose.a) - y * Math.sin(pose.a), pose.y + x * Math.sin(pose.a) + y * Math.cos(pose.a)];
    legs.forEach((leg, i) => (leg.down = now[i]!.high < GRIP));
    this.lies = now.slice(legs.length).some((p) => p.high < GRIP);
    const ring = around(now.filter((p) => p.high < GRIP).map((p): Point => [p.x, p.y]));
    const [cx, cy] = level(heavy);
    this.balance = ring.length > 2 ? Math.min(...ring.map((a, i) => beside(a, ring[(i + 1) % ring.length]!, [cx, cy]))) : 0;
    this.ring = ring.map(([x, y]) => onFloor(x, y));
    this.middle = onFloor(cx, cy);
  }

  /** The centre of gravity of the body and its legs. */
  private centre(): Vector {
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

/** The plane through three of the points that carries the others and has the centre of gravity above its triangle. */
function standOf(points: readonly Vector[], heavy: Vector): Stand | undefined {
  let best: Stand | undefined;
  let deepest = -Infinity;
  for (let i = 0; i < points.length; i++)
    for (let j = i + 1; j < points.length; j++)
      for (let k = j + 1; k < points.length; k++) {
        const [a, b, c] = [points[i]!, points[j]!, points[k]!];
        const [u, v] = [minus(b, a), minus(c, a)];
        let up: Vector = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const long = Math.hypot(...up) * Math.sign(up[2]);
        if (Math.abs(long) < 1 || Math.abs(up[2] / long) < 0.25) continue;
        up = [up[0] / long, up[1] / long, up[2] / long];
        const off = dot(up, a);
        if (points.some((p) => dot(up, p) < off - 1e-6)) continue;
        const level = levelled(up);
        const ring = around([a, b, c].map((p): Point => { const [x, y] = level(p); return [x, y]; }));
        const [x, y] = level(heavy);
        const deep = Math.min(...ring.map((p, n) => beside(p, ring[(n + 1) % 3]!, [x, y])));
        // Of several that fit, the one that holds it best.
        if (deep > deepest && deep > -1e-3) [best, deepest] = [{ up, off }, deep];
      }
  return best;
}

const minus = (a: Vector, b: Vector): Vector => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vector, b: Vector): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Turns the shortest way so that this direction points up. */
export function levelled([ux, uy, uz]: Vector): (p: Vector) => Vector {
  const k = 1 / (1 + uz);
  return ([x, y, z]) => [(1 - ux * ux * k) * x - ux * uy * k * y - ux * z, -ux * uy * k * x + (1 - uy * uy * k) * y - uy * z, ux * x + uy * y + uz * z];
}

/** A direction on its way to another one, by this many radians at most. */
function towards(from: Vector, to: Vector, most: number): Vector {
  const angle = Math.acos(clamp(dot(from, to), -1, 1));
  if (angle <= most || angle < 1e-6) return to;
  const [p, q] = [Math.sin(angle - most) / Math.sin(angle), Math.sin(most) / Math.sin(angle)];
  return [from[0] * p + to[0] * q, from[1] * p + to[1] * q, from[2] * p + to[2] * q];
}

/** How far a point is to the left of the line from a to b. */
function beside([ax, ay]: Point, [bx, by]: Point, [x, y]: Point): number {
  const long = Math.hypot(bx - ax, by - ay);
  return long < 1e-9 ? Infinity : ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / long;
}

/** The outer ones of some points, in a ring to the left. */
export function around(points: readonly Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (sorted.length < 3) return sorted;
  const half = (list: Point[]): Point[] => {
    const out: Point[] = [];
    for (const p of list) {
      while (out.length > 1 && beside(out.at(-2)!, out.at(-1)!, p) <= 1e-9) out.pop();
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

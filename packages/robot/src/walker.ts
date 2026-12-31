import type { Point } from '@coff/catalog';
import type { Fit } from './fit.ts';
import type { Place } from './places.ts';
import { clamp, Robot, type Vector } from './robot.ts';
import { overlap, radians } from './shapes.ts';

/** The body tips over at this many radians a second at most. */
const TIPS = radians(170);
/** Millimetres above the floor at which a foot still has a grip. */
const GRIP = 1.2;

/** Three points on which something stands: upwards, and how far the plane is from the middle. */
interface Stand {
  up: Vector;
  off: number;
}

/**
 * A robot on feet. It stands on what is lowest around its centre of gravity, and feet on the floor do not
 * slip: when they go back, the body goes ahead. It tips over when nothing holds it. Swing plays no part.
 */
export abstract class Walker extends Robot {
  /** Millimetres that the centre of gravity could still move before the robot tips over. */
  balance = 0;
  /** The points it stands on, in a ring, and the centre of gravity, on the floor. */
  ring: Point[] = [];
  middle: Point = [0, 0];
  /** It lies on its body. */
  lies = false;
  /** Which points of its soles touch the floor. */
  touching: boolean[] = [];
  /** One that is higher than it is long falls to the nearest side; a flat one settles where it is held best. */
  protected get slim(): boolean {
    return false;
  }

  /** Radius of the body, for walls. */
  protected abstract get round(): number;
  /** Where every point was on the floor and how high, before the last step. */
  private last: { x: number; y: number; high: number }[] = [];

  constructor(fit: Fit, place: Place, earlier?: Robot) {
    super(fit, place);
    this.goOn(earlier);
    if (earlier instanceof Walker) this.up = earlier.up;
  }

  /** How many feet are on the floor, and how many there are. */
  abstract get feet(): readonly [down: number, all: number];

  /** Points of the feet that can touch the floor, seen from the middle of the robot. */
  protected abstract soles(): Vector[];

  /** Points of the body on which it can come to lie. */
  protected abstract corners(): Vector[];

  protected abstract centre(): Vector;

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
      const hit = overlap(b, pose.x, pose.y, this.round);
      if (!hit) continue;
      pose.x += hit.nx * hit.deep;
      pose.y += hit.ny * hit.deep;
      this.bumped = this.time;
    }
  }

  /** Finds how it stands now and where its feet have taken it. */
  protected stand(seconds: number): void {
    const { pose } = this;
    const soles = this.soles();
    const points: Vector[] = [...soles, ...this.corners()];
    const heavy = this.centre();
    const { up } = standOf(points, heavy, this.slim ? this.up : undefined) ?? { up: this.slim ? this.up : ([0, 0, 1] as Vector) };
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
    this.touching = now.slice(0, soles.length).map((p) => p.high < GRIP);
    this.lies = now.slice(soles.length).some((p) => p.high < GRIP);
    const ring = around(now.filter((p) => p.high < GRIP).map((p): Point => [p.x, p.y]));
    const [cx, cy] = level(heavy);
    this.balance = ring.length > 2 ? Math.min(...ring.map((a, i) => beside(a, ring[(i + 1) % ring.length]!, [cx, cy]))) : 0;
    this.ring = ring.map(([x, y]) => onFloor(x, y));
    this.middle = onFloor(cx, cy);
  }
}

/** The plane through three of the points that carries the others and has the centre of gravity above its triangle. Of several it is the one that holds best, or the one nearest to `now`. */
function standOf(points: readonly Vector[], heavy: Vector, now?: Vector): Stand | undefined {
  let best: Stand | undefined;
  let most = -Infinity;
  const steepest = now ? 0.03 : 0.25;
  for (let i = 0; i < points.length; i++)
    for (let j = i + 1; j < points.length; j++)
      for (let k = j + 1; k < points.length; k++) {
        const [a, b, c] = [points[i]!, points[j]!, points[k]!];
        const [u, v] = [minus(b, a), minus(c, a)];
        let up = cross(u, v);
        const long = Math.hypot(...up) * Math.sign(up[2]);
        if (Math.abs(long) < 1 || Math.abs(up[2] / long) < steepest) continue;
        up = [up[0] / long, up[1] / long, up[2] / long];
        const off = dot(up, a);
        if (points.some((p) => dot(up, p) < off - 1e-6)) continue;
        const level = levelled(up);
        const ring = around([a, b, c].map((p): Point => { const [x, y] = level(p); return [x, y]; }));
        const [x, y] = level(heavy);
        const deep = Math.min(...ring.map((p, n) => beside(p, ring[(n + 1) % 3]!, [x, y])));
        const good = now ? dot(up, now) : deep;
        if (deep > -1e-3 && good > most) [best, most] = [{ up, off }, good];
      }
  return best;
}

export const minus = (a: Vector, b: Vector): Vector => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const cross = (a: Vector, b: Vector): Vector => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dot = (a: Vector, b: Vector): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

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

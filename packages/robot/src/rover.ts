import { senseOf, type Point, type SenseName } from '@coff/catalog';
import { PLATE, TRACK, WHEEL, type Eye, type Fit } from './fit.ts';
import { fenceOf, type Place } from './places.ts';
import { awayFrom, blockOf, degrees, overlap, radians, rayAt, type Block, type Hit } from './shapes.ts';

/** What a sensor on the robot notices: values of its senses, or the light on a light sensor from 0 to 1. */
export interface Reading {
  sense?: Partial<Record<SenseName, number>>;
  turned?: number;
}

export interface Pose {
  x: number;
  y: number;
  /** Radians to the left. */
  a: number;
}

/** Radius of the round corners of the robot, and the middles of the circles it is made of. */
const ROUND = 78;
const MIDDLES = [PLATE.front + 12 - ROUND, PLATE.back + ROUND];
/** An echo from a smooth wall comes back when the sound meets it not too much from the side. */
const ECHO = Math.cos(radians(45));
/** Half of the angle in which a distance sensor notices something. */
export const CONE = { sonar: 15, beam: 12.5 } as const;
/** Percent of the light that the floor and the line send back. */
const FLOOR = 90;
const LINE = 5;
/** Radius of the spot on the floor that a sensor sees. */
const SPOT = 2.5;
/** Millimetres at which a flame sensor notices a candle. */
const FLAME = 1000;
const STEP = 4e-3;
/** Millimetres between two points of the trail, and how many there are. */
const TRAIL = 6;
const TRAILS = 4000;

const clamp = (v: number, low: number, high: number): number => Math.max(low, Math.min(high, v));

/**
 * A robot with wheels on a floor. The wheels turn as fast as their motors and do not slide while they
 * roll; at a wall the robot stops and they slide. How heavy it is plays no part yet.
 */
export class Rover {
  readonly fit: Fit;
  readonly place: Place;
  pose: Pose;
  /** Where it was put down. */
  start: Pose;
  /** Turns of each wheel so far, for the drawing. */
  readonly rolled = new Map<string, number>();
  readonly trail: Point[] = [];
  /** Counts how often the trail changed. */
  marks = 0;
  /** Seconds of the world, and when it last ran into something. */
  time = 0;
  bumped = -Infinity;
  /** Millimetres a second along its nose, and radians a second. */
  pace = 0;
  spin = 0;
  /** Millimetres so far. */
  way = 0;
  private readonly blocks: Block[];

  constructor(fit: Fit, place: Place, earlier?: Rover) {
    this.fit = fit;
    this.place = place;
    const [x, y, turned] = place.start;
    this.start = { x, y, a: radians(turned) };
    this.pose = { ...this.start };
    this.blocks = [...fenceOf(place), ...place.walls].map(blockOf);
    // A change of the wiring or of a box does not send it back to the start.
    if (earlier?.place.id === place.id && earlier.start.x === this.start.x && earlier.start.y === this.start.y && earlier.start.a === this.start.a) {
      this.pose = { ...earlier.pose };
      this.time = earlier.time;
      this.way = earlier.way;
      this.trail.push(...earlier.trail);
      this.marks = earlier.marks + 1;
      for (const [uid, turns] of earlier.rolled) this.rolled.set(uid, turns);
      this.collide();
    }
  }

  /** Back to where it was put down. */
  reset(): void {
    this.pose = { ...this.start };
    this.trail.length = 0;
    this.marks++;
    this.way = this.pace = this.spin = 0;
    this.bumped = -Infinity;
  }

  /** Lets the time go on. `perMinute` tells how fast a motor turns, above zero when its plus is at plus. */
  run(seconds: number, perMinute: (uid: string) => number): void {
    const speeds = { left: 0, right: 0 };
    const each = this.fit.wheels.length / 2;
    for (const { uid, side, flipped } of this.fit.wheels) {
      const turns = ((flipped ? -1 : 1) * perMinute(uid)) / 60;
      this.rolled.set(uid, (this.rolled.get(uid) ?? 0) + turns * seconds);
      speeds[side] += (turns * Math.PI * WHEEL.across) / each;
    }
    const before = { ...this.pose };
    const steps = Math.max(1, Math.ceil(seconds / STEP));
    const dt = seconds / steps;
    const [ahead, spin] = [(speeds.left + speeds.right) / 2, (speeds.right - speeds.left) / TRACK];
    for (let i = 0; i < steps && (ahead || spin); i++) {
      const { pose } = this;
      const half = pose.a + (spin * dt) / 2;
      pose.x += Math.cos(half) * ahead * dt;
      pose.y += Math.sin(half) * ahead * dt;
      pose.a += spin * dt;
      this.collide();
    }
    this.time += seconds;
    const { pose } = this;
    const [dx, dy] = [pose.x - before.x, pose.y - before.y];
    this.way += Math.hypot(dx, dy);
    this.pace = seconds > 0 ? (dx * Math.cos(pose.a) + dy * Math.sin(pose.a)) / seconds : 0;
    this.spin = seconds > 0 ? (pose.a - before.a) / seconds : 0;
    this.mark();
  }

  private mark(): void {
    const last = this.trail.at(-1);
    if (last && Math.hypot(last[0] - this.pose.x, last[1] - this.pose.y) < TRAIL) return;
    this.trail.push([this.pose.x, this.pose.y]);
    if (this.trail.length > TRAILS) this.trail.splice(0, TRAILS / 4);
    this.marks++;
  }

  /** Pushes the robot out of the walls. One that only touches with a corner is turned by it. */
  private collide(): void {
    const { pose } = this;
    for (let turn = 0; turn < 3; turn++) {
      let touched = false;
      for (const m of MIDDLES)
        for (const b of this.blocks) {
          const [ox, oy] = [Math.cos(pose.a) * m, Math.sin(pose.a) * m];
          const hit = overlap(b, pose.x + ox, pose.y + oy, ROUND);
          if (!hit) continue;
          touched = true;
          const lever = ox * hit.ny - oy * hit.nx;
          const share = 1 / (1 + (lever / ROUND) ** 2);
          pose.x += hit.nx * hit.deep * share;
          pose.y += hit.ny * hit.deep * share;
          pose.a += (lever / ROUND ** 2) * hit.deep * share;
        }
      if (!touched) return;
      this.bumped = this.time;
    }
  }

  /** Puts the robot somewhere else, as a hand does. */
  put(x: number, y: number, a = this.pose.a): void {
    this.pose = { x, y, a };
    this.collide();
    this.trail.length = 0;
    this.marks++;
  }

  /** Where a sensor is on the floor and where it looks. `bearing` tells the degrees of a servo, 90 is straight ahead. */
  eye({ at, turned, neck }: Eye, bearing: (uid: string) => number): Pose {
    const { x, y, a } = this.pose;
    const [cos, sin] = [Math.cos(a), Math.sin(a)];
    return { x: x + at[0] * cos - at[1] * sin, y: y + at[0] * sin + at[1] * cos, a: a + radians(turned + (neck ? bearing(neck) - 90 : 0)) };
  }

  /** What the sensors notice where the robot stands now. */
  feel(bearing: (uid: string) => number): Map<string, Reading> {
    const all = new Map<string, Reading>();
    for (const eye of this.fit.eyes) {
      const from = this.eye(eye, bearing);
      const sense = (id: SenseName, value: number, grain: number): Reading => {
        const own = eye.item.senses!.find((s) => s.id === id)!;
        const { min, max } = senseOf(own);
        return { sense: { [id]: clamp(Math.round(value / grain) / Math.round(1 / grain), min, max) } };
      };
      switch (eye.kind) {
        case 'sonar':
        case 'beam':
          all.set(eye.uid, sense('centimetres', this.look(from, eye.kind) / 10, 0.1));
          break;
        case 'floor':
          all.set(eye.uid, sense('white', this.white(from.x, from.y), 1));
          break;
        case 'gyro':
          all.set(eye.uid, sense('spin', degrees(this.spin), 0.5));
          break;
        case 'flame':
          all.set(eye.uid, sense('flame', 100 * this.shine(from, true), 1));
          break;
        case 'light': {
          const lux = this.place.lux + this.shine(from, false);
          const { varies } = eye.item;
          all.set(eye.uid, varies ? { turned: Math.round(shareAt(varies.steps, lux) * 1000) / 1000 } : sense('lux', lux, lux < 20 ? 0.1 : 1));
        }
      }
    }
    return all;
  }

  /** Millimetres to the nearest thing. Infinity when nothing comes back. */
  look(from: Pose, kind: 'sonar' | 'beam'): number {
    return Math.min(...this.fan(from, kind, 7).map((hit) => (hit && (kind === 'beam' || hit.straight >= ECHO) ? hit.distance : Infinity)));
  }

  /** What stands in the way of a number of rays, from the right to the left edge of what a distance sensor sees. */
  fan({ x, y, a }: Pose, kind: 'sonar' | 'beam', rays: number): (Hit | undefined)[] {
    return Array.from({ length: rays }, (_, i) => {
      const at = a + radians(CONE[kind]) * ((2 * i) / (rays - 1) - 1);
      const [dx, dy] = [Math.cos(at), Math.sin(at)];
      let first: Hit | undefined;
      for (const b of this.blocks) {
        const hit = rayAt(b, x, y, dx, dy);
        if (hit && hit.distance < (first?.distance ?? Infinity)) first = hit;
      }
      return first;
    });
  }

  /** Percent of its light that a sensor above this place gets back. */
  white(x: number, y: number): number {
    let black = 0;
    for (const { points, closed, width } of this.place.stripes) black = Math.max(black, clamp((width / 2 + SPOT - awayFrom(points, !!closed, x, y)) / (2 * SPOT), 0, 1));
    return FLOOR + (LINE - FLOOR) * black;
  }

  /** Lux from the lamps, or how near a flame looks from 0 to 1. */
  private shine({ x, y, a }: Pose, flames: boolean): number {
    let all = 0;
    for (const { at, candela, flame } of this.place.lamps) {
      if (flames && !flame) continue;
      const [dx, dy] = [at[0] - x, at[1] - y];
      const away = Math.hypot(dx, dy) || 1;
      const facing = (dx * Math.cos(a) + dy * Math.sin(a)) / away;
      if (facing <= 0 || this.blocks.some((b) => (rayAt(b, x, y, dx / away, dy / away)?.distance ?? Infinity) < away)) continue;
      // Closer than a hand the lamp itself is the light and does not get brighter.
      if (flames) all = Math.max(all, facing * (1 - away / FLAME));
      else all += (candela * facing) / (Math.max(away, 80) / 1000) ** 2;
    }
    return all;
  }
}

/** Where a light sensor stands between its steps, 0 to 1. Its resistance goes along a straight line between them on paper with powers of ten. */
export function shareAt(steps: readonly { ohms: number; lux?: number }[], lux: number): number {
  const known = steps.map((s, i) => ({ ...s, i })).filter((s): s is { ohms: number; lux: number; i: number } => !!s.lux);
  const [a, b] = [known.at(-2)!, known.at(-1)!];
  const slope = Math.log(b.ohms / a.ohms) / Math.log(b.lux / a.lux);
  const ohms = clamp(a.ohms * (Math.max(lux, 1e-6) / a.lux) ** slope, steps.at(-1)!.ohms, steps[0]!.ohms);
  const i = Math.max(0, steps.findIndex((s, k) => k + 1 < steps.length && ohms >= steps[k + 1]!.ohms && ohms <= s.ohms));
  const [from, to] = [steps[i]!.ohms, steps[i + 1]!.ohms];
  return (i + Math.log(ohms / from) / Math.log(to / from)) / (steps.length - 1);
}

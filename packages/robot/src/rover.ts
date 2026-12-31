import type { Point } from '@coff/catalog';
import { shove } from './cubes.ts';
import { AXLES, PLATES, TRACK, WHEEL, type Fit } from './fit.ts';
import type { Place } from './places.ts';
import { clamp, Robot, type Motors, type Pose } from './robot.ts';
import { overlap, radians } from './shapes.ts';

const PLATE = PLATES.wheels;
/** For walls the robot is made of two circles of this radius with these middles, so that it does not get caught. */
const ROUND = 78;
const FRONT = PLATE.front + 12;
const MIDDLES = [FRONT - ROUND, PLATE.back + ROUND];
/** What it pushes meets its flat front between two small round corners. */
const CORNER = 14;
const STEP = 4e-3;
/** Tracks have to scrape sideways over the floor when they turn. The robot then turns as if they were this much further apart. */
export const SCRUB = 1.5;
/** Newtons with which it stands on the floor: 600 g with its motors, batteries and board. */
const WEIGHT = 5.9;
/** Shares of its weight: what it takes to roll, to turn wheels on the spot at a wall, and to pull tracks sideways. */
const ROLLS = 0.05;
const GRIPS = 0.7;
const SCRAPES = 0.5;
/** From the middle to where wheels or tracks touch the floor. */
const REACH = { wheels: 58, tracks: 75 } as const;
/** The front wheels of a car turn so far to each side. */
export const STEERS = 35;
/** Its brush or its knife is this wide on each side of its middle. */
const BRUSH = 72;
/** The pen touches the floor from this angle of its servo on. */
export const PEN = 100;
/** A fan puts out a candle this near and this straight ahead, when it blows for so long. Slower fans only make it flicker. */
const BLOW = { near: 420, half: 22, seconds: 0.5, least: 1500 } as const;
/** How far it falls from a table, how long it takes to tip over, and how it lies there. */
const DROP = 240;
const TIPS = 0.35;
const LIES = 105;

/**
 * A robot with wheels or tracks on a floor. They turn as fast as their motors and do not slide while they
 * roll; at a wall the robot stops and they slide. Its weight holds the motors back: a little on a flat floor, more
 * uphill and where tracks scrape sideways, and most of all at a wall.
 */
export class Rover extends Robot {
  /** Turns of each wheel so far, for the drawing. */
  readonly rolled = new Map<string, number>();
  /** Degrees to the left of the front wheels of a car. */
  steered = 0;
  /** The pen is on the floor. */
  writes = false;
  /** Turns a minute of the fan that blows ahead. */
  wind = 0;
  /** Since when it falls off the table and over which side, seen from the robot. */
  falls: { since: number; way: Point } | undefined;
  /** Seconds that a fan has blown at each candle. */
  private readonly blown = new Map<number, number>();

  constructor(fit: Fit, place: Place, earlier?: Robot) {
    super(fit, place);
    this.goOn(earlier);
    if (earlier instanceof Rover) {
      for (const [uid, turns] of earlier.rolled) this.rolled.set(uid, turns);
      this.falls = earlier.pose.x === this.pose.x && earlier.pose.y === this.pose.y ? earlier.falls : undefined;
    }
    this.lean();
  }

  protected move(seconds: number, motors: Motors): void {
    const { fit, pose } = this;
    const { ahead: fast, left, spin } = this.roll(seconds, motors);
    if (this.falls) return this.drop(seconds);
    const steps = Math.max(1, Math.ceil(seconds / STEP));
    const dt = seconds / steps;
    // Uphill it is as quick along the slope, which is less seen from above.
    const ahead = fast * Math.sqrt(1 - this.up[0] ** 2);
    const from = { x: pose.x, y: pose.y };
    for (let i = 0; i < steps && (ahead || left || spin); i++) {
      const half = pose.a + (spin * dt) / 2;
      const [cos, sin] = [Math.cos(half), Math.sin(half)];
      pose.x += (cos * ahead - sin * left) * dt;
      pose.y += (sin * ahead + cos * left) * dt;
      pose.a += spin * dt;
      this.collide();
      this.shove();
    }
    this.lean();
    this.strain(fast, left, spin, Math.hypot(pose.x - from.x, pose.y - from.y) / Math.max(1e-6, Math.hypot(ahead, left) * seconds));
    this.cover?.clear(pose.x, pose.y, BRUSH);
    if (fit.fans) this.blow(seconds, motors);
    if (this.beyond(pose.x, pose.y)) this.tip(pose);
  }

  /** What holds its motors back. `went`: the share of its way that it really made, less than all of it at a wall. */
  private strain(ahead: number, left: number, spin: number, went: number): void {
    const { fit } = this;
    const [straight, round] = [Math.hypot(ahead, left), Math.abs(spin * TRACK) / 2];
    const slope = Math.max(0, this.up[0] * Math.sign(ahead)) * (straight > 1 ? 1 : 0);
    // Wheels that stand behind each other are pulled over the floor sideways while the robot turns.
    const long = fit.body === 'tracks' ? 2 * REACH.tracks : fit.body === 'wheels' && fit.wheels.length > 2 ? 2 * REACH.wheels : 0;
    const scrapes = straight + round > 1 ? ((SCRAPES * long) / (4 * TRACK)) * (round / (straight + round)) : 0;
    const slides = straight > 1 && this.bumped >= this.time ? GRIPS * (1 - clamp(went, 0, 1)) : 0;
    const each = (WEIGHT * (ROLLS + slope + slides)) / fit.wheels.length + (WEIGHT * scrapes * 2) / fit.wheels.length;
    for (const wheel of fit.wheels) this.weigh(wheel, each, WHEEL.across);
  }

  /** What its wheels make of the turns of their motors: millimetres a second ahead and to the left, radians a second. */
  private roll(seconds: number, { perMinute, degrees }: Motors): { ahead: number; left: number; spin: number } {
    const { fit } = this;
    if (fit.pen) this.writes = degrees(fit.pen) >= PEN;
    const speeds = fit.wheels.map(({ uid, flipped }) => {
      const turns = ((flipped ? -1 : 1) * perMinute(uid)) / 60;
      this.rolled.set(uid, (this.rolled.get(uid) ?? 0) + turns * seconds);
      return turns * Math.PI * WHEEL.across;
    });
    const sum = (sign: (w: Fit['wheels'][number]) => number) => fit.wheels.reduce((all, w, i) => all + sign(w) * speeds[i]!, 0) / fit.wheels.length;
    const out = (w: { side: string }) => (w.side === 'right' ? 1 : -1);
    if (fit.body === 'car') {
      const { uid, flipped } = fit.joints[0]!;
      this.steered = clamp((flipped ? -1 : 1) * (degrees(uid) - 90), -STEERS, STEERS);
      const spin = (speeds[0]! * Math.tan(radians(this.steered))) / AXLES;
      // It turns around a point beside its back axle, so its middle also moves to the side.
      return { ahead: speeds[0]!, left: (spin * AXLES) / 2, spin };
    }
    // The rollers of these wheels stand at 45 degrees: opposite corners against the others push it to the side.
    if (fit.body === 'mecanum') return { ahead: sum(() => 1), left: sum((w) => out(w) * Math.sign(w.x)), spin: sum(out) / (REACH.wheels + TRACK / 2) };
    return { ahead: sum(() => 1), left: 0, spin: (2 * sum(out)) / (TRACK * (fit.body === 'tracks' ? SCRUB : 1)) };
  }

  protected override nib(): Point | undefined {
    return (this.fit.pen && !this.writes) || this.falls ? undefined : [this.pose.x, this.pose.y];
  }

  /** A candle goes out when a fan blows at it for a moment. */
  private blow(seconds: number, { perMinute }: Motors): void {
    this.wind = Math.max(...this.fit.fans!.map((uid) => Math.abs(perMinute(uid))));
    const { x, y, a } = this.pose;
    this.place.lamps.forEach(({ at, flame }, i) => {
      if (!flame || this.dark.has(i)) return;
      const [dx, dy] = [at[0] - x - Math.cos(a) * PLATE.front, at[1] - y - Math.sin(a) * PLATE.front];
      const away = Math.hypot(dx, dy);
      const reached = this.wind >= BLOW.least && away < BLOW.near && (dx * Math.cos(a) + dy * Math.sin(a)) / away > Math.cos(radians(BLOW.half));
      const blown = reached ? (this.blown.get(i) ?? 0) + seconds : 0;
      this.blown.set(i, blown);
      if (blown > BLOW.seconds) this.dark.add(i);
    });
  }

  /** Its middle is past the edge of the table. */
  private tip({ x, y, a }: Pose): void {
    const [w, h] = this.place.size;
    const [ox, oy] = [x < 0 ? -1 : x > w ? 1 : 0, y < 0 ? -1 : y > h ? 1 : 0];
    this.falls = { since: this.time, way: [ox * Math.cos(a) + oy * Math.sin(a), oy * Math.cos(a) - ox * Math.sin(a)] };
  }

  private drop(seconds: number): void {
    const { since, way } = this.falls!;
    const { pose } = this;
    const passed = this.time + seconds - since;
    const lean = radians(LIES * Math.min(1, passed / TIPS));
    this.up = [-way[0] * Math.sin(lean), -way[1] * Math.sin(lean), Math.cos(lean)];
    this.z = -Math.min(DROP, (9810 * passed ** 2) / 2);
    if (passed > TIPS) return;
    const [cos, sin, off] = [Math.cos(pose.a), Math.sin(pose.a), 420 * seconds];
    pose.x += (way[0] * cos - way[1] * sin) * off;
    pose.y += (way[0] * sin + way[1] * cos) * off;
  }

  override put(x: number, y: number, a?: number): void {
    this.falls = undefined;
    super.put(x, y, a);
    this.lean();
  }

  override reset(): void {
    this.falls = undefined;
    super.reset();
    this.lean();
  }

  /** On a slope it stands as its four corners do. */
  private lean(): void {
    if (this.falls) return;
    if (!this.place.hills?.length) {
      this.up = [0, 0, 1];
      this.z = 0;
      return;
    }
    const { x, y, a } = this.pose;
    const [cos, sin, along, across] = [Math.cos(a), Math.sin(a), REACH[this.fit.body === 'tracks' ? 'tracks' : 'wheels'], TRACK / 2];
    const at = (u: number, v: number) => this.ground(x + u * cos - v * sin, y + u * sin + v * cos);
    const [fl, fr, bl, br] = [at(along, across), at(along, -across), at(-along, across), at(-along, -across)];
    const [ahead, left] = [(fl + fr - bl - br) / (4 * along), (fl + bl - fr - br) / (4 * across)];
    const long = Math.hypot(ahead, left, 1);
    this.up = [ahead / long, left / long, 1 / long];
    this.z = (fl + fr + bl + br) / 4;
  }

  /** One that only touches with a corner is turned by the wall. */
  protected collide(): void {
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

  /** Pushes light things out of its way. */
  private shove(): void {
    if (!this.cubes.length) return;
    const { x, y, a } = this.pose;
    const [cos, sin, middle] = [Math.cos(a), Math.sin(a), (FRONT + PLATE.back) / 2];
    const body = { x: x + cos * middle, y: y + sin * middle, w: (FRONT - PLATE.back) / 2 - CORNER, d: ROUND - CORNER, cos, sin };
    for (const cube of this.cubes) shove(cube, body, CORNER);
  }
}

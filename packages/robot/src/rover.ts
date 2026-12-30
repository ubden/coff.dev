import { push } from './cubes.ts';
import { PLATES, TRACK, WHEEL, type Fit } from './fit.ts';
import type { Place } from './places.ts';
import { Robot, type Motors } from './robot.ts';
import { overlap } from './shapes.ts';

const PLATE = PLATES.wheels;
/** Radius of the round corners of the robot, and the middles of the circles it is made of. */
const ROUND = 78;
const MIDDLES = [PLATE.front + 12 - ROUND, PLATE.back + ROUND];
const STEP = 4e-3;
/** Tracks have to scrape sideways over the floor when they turn. The robot then turns as if they were this much further apart. */
export const SCRUB = 1.5;
/** From the middle to where wheels or tracks touch the floor. */
const REACH = { wheels: 58, tracks: 75 } as const;

/**
 * A robot with wheels or tracks on a floor. They turn as fast as their motors and do not slide while they
 * roll; at a wall the robot stops and they slide. How heavy it is plays no part yet.
 */
export class Rover extends Robot {
  /** Turns of each wheel so far, for the drawing. */
  readonly rolled = new Map<string, number>();

  constructor(fit: Fit, place: Place, earlier?: Robot) {
    super(fit, place);
    this.goOn(earlier);
    if (earlier instanceof Rover) for (const [uid, turns] of earlier.rolled) this.rolled.set(uid, turns);
    this.lean();
  }

  protected move(seconds: number, { perMinute }: Motors): void {
    const { fit, pose } = this;
    const speeds = { left: 0, right: 0 };
    const each = fit.wheels.length / 2;
    for (const { uid, side, flipped } of fit.wheels) {
      const turns = ((flipped ? -1 : 1) * perMinute(uid)) / 60;
      this.rolled.set(uid, (this.rolled.get(uid) ?? 0) + turns * seconds);
      speeds[side] += (turns * Math.PI * WHEEL.across) / each;
    }
    const steps = Math.max(1, Math.ceil(seconds / STEP));
    const dt = seconds / steps;
    // Uphill it is as quick along the slope, which is less seen from above.
    const [ahead, spin] = [((speeds.left + speeds.right) / 2) * Math.sqrt(1 - this.up[0] ** 2), (speeds.right - speeds.left) / (TRACK * (fit.body === 'tracks' ? SCRUB : 1))];
    for (let i = 0; i < steps && (ahead || spin); i++) {
      const half = pose.a + (spin * dt) / 2;
      pose.x += Math.cos(half) * ahead * dt;
      pose.y += Math.sin(half) * ahead * dt;
      pose.a += spin * dt;
      this.collide();
      this.shove();
    }
    this.lean();
  }

  override put(x: number, y: number, a?: number): void {
    super.put(x, y, a);
    this.lean();
  }

  /** On a slope it stands as its four corners do. */
  private lean(): void {
    if (!this.place.hills?.length) return;
    const { x, y, a } = this.pose;
    const [cos, sin, along, across] = [Math.cos(a), Math.sin(a), REACH[this.fit.body as 'wheels' | 'tracks'], TRACK / 2];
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
    const { x, y, a } = this.pose;
    for (const m of MIDDLES) for (const cube of this.cubes) push(cube, x + Math.cos(a) * m, y + Math.sin(a) * m, ROUND);
  }
}

import { TRACK, WHEEL, type Fit } from './fit.ts';
import type { Place } from './places.ts';
import { clamp, Robot, type Motors } from './robot.ts';
import { overlap, radians } from './shapes.ts';

const RADIUS = WHEEL.across / 2;
const GRAVITY = 9810;
/** From the axle to where the weight of the body swings, in millimetres. */
const SWINGS = 100;
/** The body lies on the floor at this angle. */
export const LIES = radians(68);
/** Wheels slip when they should gain more speed than this in a second. */
const GRIP = 7000;
/** A push with a finger, in radians a second. */
const PUSH = 1.3;
/** The hand holds it like this, because nobody can hold it quite straight. */
const HELD = radians(1);
const STEP = 1e-3;
const ROUND = 82;

/**
 * A robot whose body stands on two wheels like a broomstick on a finger. It falls ahead or back unless its
 * motors keep the wheels below its weight. A hand holds it until the motors turn for the first time.
 */
export class Balancer extends Robot {
  /** Turns of each wheel so far, for the drawing. */
  readonly rolled = new Map<string, number>();
  /** How far it leans ahead, in radians, and how fast that changes. */
  lean = HELD;
  swing = 0;
  held = true;
  fallen = false;
  /** Seconds since the hand let go or it was last lying down. */
  stands = 0;
  /** What the motors make of the wheels, left and right, in millimetres a second. */
  private was = [0, 0];

  constructor(fit: Fit, place: Place, earlier?: Robot) {
    super(fit, place);
    this.goOn(earlier);
    if (earlier instanceof Balancer) {
      for (const [uid, turns] of earlier.rolled) this.rolled.set(uid, turns);
      [this.lean, this.swing, this.held, this.fallen, this.stands, this.was] = [earlier.lean, earlier.swing, earlier.held, earlier.fallen, earlier.stands, earlier.was];
    }
    this.tilt();
  }

  /** Somebody pushes it ahead (1) or back (-1). */
  nudge(way: 1 | -1): void {
    if (!this.held && !this.fallen) this.swing += way * PUSH;
  }

  override reset(): void {
    super.reset();
    this.upright();
  }

  override put(x: number, y: number, a?: number): void {
    super.put(x, y, a);
    this.upright();
  }

  /** A hand holds it straight again. */
  private upright(): void {
    this.lean = HELD;
    this.swing = this.stands = 0;
    this.fallen = false;
    this.held = true;
    this.tilt();
  }

  protected move(seconds: number, { perMinute }: Motors): void {
    const now = [0, 0];
    for (const { uid, side, flipped } of this.fit.wheels) {
      const turns = ((flipped ? -1 : 1) * perMinute(uid)) / 60;
      this.rolled.set(uid, (this.rolled.get(uid) ?? 0) + turns * seconds);
      now[side === 'left' ? 0 : 1]! += turns * Math.PI * WHEEL.across;
    }
    const { was } = this;
    this.was = now;
    if (this.fallen || !seconds) return;
    if (this.held) {
      if (Math.abs(now[0]!) + Math.abs(now[1]!) < 20) return;
      this.held = false;
    }
    this.stands += seconds;
    const gain = clamp((now[0]! + now[1]! - was[0]! - was[1]!) / 2 / seconds, -GRIP, GRIP);
    const turning = (now[1]! - now[0]!) / TRACK;
    const { pose } = this;
    const steps = Math.max(1, Math.ceil(seconds / STEP));
    const dt = seconds / steps;
    for (let i = 0; i < steps && !this.fallen; i++) {
      const [sin, cos] = [Math.sin(this.lean), Math.cos(this.lean)];
      // The weight pulls it over, the wheels that gain speed below it bring it back.
      this.swing += ((GRAVITY * sin - gain * cos) / (SWINGS + RADIUS * cos)) * dt;
      this.lean += this.swing * dt;
      const share = (i + 0.5) / steps;
      // The motors sit in the body: when it leans, the wheels turn with it.
      const ahead = ((was[0]! + was[1]!) * (1 - share) + (now[0]! + now[1]!) * share) / 2 + RADIUS * this.swing;
      const half = pose.a + (turning * dt) / 2;
      pose.x += Math.cos(half) * ahead * dt;
      pose.y += Math.sin(half) * ahead * dt;
      pose.a += turning * dt;
      this.collide();
      if (Math.abs(this.lean) < LIES) continue;
      this.lean = Math.sign(this.lean) * LIES;
      this.swing = 0;
      this.fallen = true;
    }
    this.tilt();
  }

  /** It turns around its axle, not around the floor. */
  private tilt(): void {
    const [sin, cos] = [Math.sin(this.lean), Math.cos(this.lean)];
    this.up = [-sin, 0, cos];
    this.high = RADIUS * (1 - cos);
    this.off = -RADIUS * sin;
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
}

import type { Eye, Fit } from './fit.ts';
import type { Place } from './places.ts';
import { clamp, CONE, Robot, type Motors, type Reading, type Spot } from './robot.ts';
import { overlap, radians } from './shapes.ts';

/** A small quadcopter in millimetres, seconds and radians. */
export const DRONE = {
  /** From the middle to each motor, ahead and to the side. */
  arm: 72,
  /** Radius of a propeller. */
  prop: 38,
  /** A distance sensor below it hangs this far above the floor when it stands. */
  sensor: 20,
} as const;

const GRAVITY = 9810;
/** The share of its free speed that a motor reaches with a propeller: 30,500 of 45,000 turns with one of 8.5 x 20 mm. */
const PROP = 0.68;
/** All four motors at the speed they reach with their propellers lift this many times its weight. */
const LIFT = 2;
/** Seconds that a propeller needs for most of a change of its speed. */
const LAG = 0.045;
/** One side with more lift than the other by its whole weight would turn it this quickly, in radians a second squared. */
const TILTS = 150;
/** The same for the drag of the propellers around the upright axis. */
const YAWS = 28;
/** The air brakes a tumble and a flight: shares a second. */
const BRAKE = { spin: 2.2, flight: 0.45 } as const;
/** A propeller that turns the wrong way round pushes down, but badly. */
const WRONG = -0.4;
const ROUND = DRONE.arm + DRONE.prop;
/** It lies on its back or its side from this angle on. */
const FLIPS = radians(75);
/** Landing faster than this breaks something. */
const HARD = 1800;
const CEILING = 2200;
const STEP = 1e-3;
/** Which way round each propeller has to turn: front left, front right, back left, back right. 1 is to the left, seen from above. */
const WAYS = [1, -1, -1, 1] as const;

/**
 * Four propellers lift it. More lift on one side tips it over, and tipped over it flies to that side; the two that turn
 * the other way round keep it from turning itself. Nothing holds it upright but its program.
 */
export class Drone extends Robot {
  /** Radians it leans ahead and to the left, and how fast that changes. */
  pitch = 0;
  roll = 0;
  private pitching = 0;
  private rolling = 0;
  private turning = 0;
  /** Millimetres a second in the room. */
  speed: [x: number, y: number, z: number] = [0, 0, 0];
  /** Turns a minute of each propeller, and how far it has turned, for the drawing. */
  readonly props = [0, 0, 0, 0];
  readonly turned = [0, 0, 0, 0];
  /** It has flipped over or hit the floor too hard. */
  crashed = false;
  /** The highest it has been. */
  highest = 0;

  constructor(fit: Fit, place: Place, earlier?: Robot) {
    super(fit, place);
    this.goOn(earlier);
    if (!(earlier instanceof Drone) || earlier.pose.x !== this.pose.x || earlier.pose.y !== this.pose.y) return;
    [this.pitch, this.roll, this.z, this.crashed, this.highest, this.speed, this.up] = [earlier.pitch, earlier.roll, earlier.z, earlier.crashed, earlier.highest, earlier.speed, earlier.up];
  }

  get flies(): boolean {
    return this.z > 1;
  }

  /** Stands on the floor again, with everything whole. */
  private settle(): void {
    this.pitch = this.roll = this.pitching = this.rolling = this.turning = this.z = 0;
    this.speed = [0, 0, 0];
    this.crashed = false;
    this.up = [0, 0, 1];
  }

  override reset(): void {
    super.reset();
    this.highest = 0;
    this.settle();
  }

  override put(x: number, y: number, a?: number): void {
    super.put(x, y, a);
    this.settle();
  }

  protected move(seconds: number, { perMinute }: Motors): void {
    const wanted = this.fit.wheels.map(({ uid, flipped, fastest = 1 }, i) => clamp((flipped ? -1 : 1) * WAYS[i]! * perMinute(uid), -fastest, fastest));
    const steps = Math.max(1, Math.ceil(seconds / STEP));
    const dt = seconds / steps;
    for (let i = 0; i < steps; i++) this.step(dt, wanted);
    // The air holds a propeller back with the square of its speed.
    this.fit.wheels.forEach(({ uid, fastest = 1 }, i) => this.loads.set(uid, Math.round(((1000 * (1 - PROP)) / PROP ** 2) * (this.props[i]! / fastest) ** 2) / 10));
    this.props.forEach((speed, i) => (this.turned[i] = (this.turned[i]! + (WAYS[i]! * speed * seconds) / 60) % 1));
    const [cp, sp, cr, sr] = [Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.roll), Math.sin(this.roll)];
    this.up = [-sp * cr, -sr, cp * cr];
    this.highest = Math.max(this.highest, this.z);
  }

  private step(dt: number, wanted: readonly number[]): void {
    const shares = this.fit.wheels.map(({ fastest = 1 }, i) => (this.props[i]! += (wanted[i]! - this.props[i]!) * Math.min(1, dt / LAG)) / (fastest * PROP));
    const lifts = shares.map((share) => ((share > 0 ? 1 : WRONG) * share * share * LIFT) / 4) as [number, number, number, number];
    if (this.crashed) return this.fall(dt);
    const [fl, fr, bl, br] = lifts;
    const all = fl + fr + bl + br;
    const { pose, speed } = this;
    const free = this.z > 0 || all > 1;
    const drag = shares.reduce((sum, share, i) => sum + WAYS[i]! * share * Math.abs(share), 0);
    const brake = Math.max(0, 1 - BRAKE.spin * dt);
    if (free) {
      // Lift in front raises its nose, lift on the right leans it to the left.
      this.pitching = (this.pitching + (bl + br - fl - fr) * TILTS * dt) * brake;
      this.rolling = (this.rolling + (fr + br - fl - bl) * TILTS * dt) * brake;
      this.turning = (this.turning - drag * YAWS * dt) * brake;
      this.pitch += this.pitching * dt;
      this.roll += this.rolling * dt;
      pose.a += this.turning * dt;
    }
    const [cos, sin] = [Math.cos(pose.a), Math.sin(pose.a)];
    const [cp, sp, cr, sr] = [Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.roll), Math.sin(this.roll)];
    const [ahead, left] = [sp * cr, sr];
    // The air that is pressed against the floor carries a little.
    const cushion = 1 + 0.12 * Math.max(0, 1 - this.z / 120);
    const pull = [(ahead * cos - left * sin) * all, (ahead * sin + left * cos) * all, cp * cr * all * cushion - 1] as const;
    const air = Math.max(0, 1 - BRAKE.flight * dt);
    for (const i of [0, 1, 2] as const) speed[i] = (speed[i] + pull[i] * GRAVITY * dt) * air;
    pose.x += speed[0] * dt;
    pose.y += speed[1] * dt;
    this.z = Math.min(CEILING, this.z + speed[2] * dt);
    if (this.z >= CEILING) speed[2] = Math.min(0, speed[2]);
    this.collide();
    if (Math.max(Math.abs(this.pitch), Math.abs(this.roll)) > FLIPS) this.crashed = true;
    if (this.z > 0) return;
    if (speed[2] < -HARD) this.crashed = true;
    this.z = 0;
    this.speed = [0, 0, 0];
    // On its feet it stands level.
    this.pitch = this.roll = this.pitching = this.rolling = this.turning = 0;
  }

  private fall(dt: number): void {
    this.speed[2] -= GRAVITY * dt;
    this.z = Math.max(0, this.z + this.speed[2] * dt);
    const lies = (v: number) => (Math.abs(v) > 0.3 ? Math.sign(v) * Math.min(Math.PI, Math.abs(v) + 4 * dt) : v);
    if (this.z > 0) [this.pitch, this.roll] = [lies(this.pitch), lies(this.roll)];
    else this.speed = [0, 0, 0];
  }

  /** Low above the floor walls are in its way, higher up a net around the place holds it. */
  protected collide(): void {
    const { pose, speed } = this;
    const [w, h] = this.place.size;
    const inside: [number, number] = [clamp(pose.x, ROUND, w - ROUND), clamp(pose.y, ROUND, h - ROUND)];
    let hit = inside[0] !== pose.x || inside[1] !== pose.y;
    [pose.x, pose.y] = inside;
    this.place.walls.forEach((wall, i) => {
      const block = this.fixed[this.fixed.length - this.place.walls.length + i]!;
      const found = this.z < wall.tall && overlap(block, pose.x, pose.y, ROUND);
      if (!found) return;
      pose.x += found.nx * found.deep;
      pose.y += found.ny * found.deep;
      hit = true;
    });
    if (!hit) return;
    this.bumped = this.time;
    speed[0] *= -0.2;
    speed[1] *= -0.2;
  }

  /** Millimetres from the sensor below it to the floor, along its own axis. */
  private get above(): number {
    return (this.z + DRONE.sensor) / Math.max(0.3, this.up[2]);
  }

  protected override notice(eye: Eye, bearing: (uid: string) => number): Reading | undefined {
    return eye.down ? this.sense(eye, { centimetres: this.above / 10 }, 0.01) : super.notice(eye, bearing);
  }

  override sees(eye: Eye, bearing: (uid: string) => number, rays: number): Spot[] {
    if (!eye.down) return super.sees(eye, bearing, rays);
    const { x, y } = this.pose;
    const half = Math.tan(radians(CONE[eye.kind as 'sonar' | 'beam'])) * (this.z + DRONE.sensor);
    return [[x, y, this.z + DRONE.sensor], ...Array.from({ length: rays }, (_, i): Spot => [x + half * ((2 * i) / (rays - 1) - 1), y, 1])];
  }
}

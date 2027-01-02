import { senseOf, type Point } from '@coff/catalog';
import { faceOf } from './aims.ts';
import type { Eye, Fit } from './fit.ts';
import type { Place } from './places.ts';
import { clamp, coneOf, Robot, type Motors, type Pose, type Reading, type Spot } from './robot.ts';
import { blockOf, radians, rayAt, type Block } from './shapes.ts';

/** A head that turns and nods, in millimetres seen from the middle of its foot. */
export const TURRET = {
  /** Height of the axle it nods on, and of the sensors, which only turn. */
  up: 104,
  eyes: 74,
  /** From the axle to the end of the barrel, and to the laser below it. */
  barrel: 62,
  laser: 48,
  below: 13,
  /** Across a ball of foam rubber, and how many fit in. */
  ball: 20,
  balls: 20,
  /** The angles its rods let it nod to, in degrees above the level. */
  low: -15,
  high: 50,
} as const;

const GRAVITY = 9810;
/** Millimetres a second at which the rubber band sends a ball off. */
const SPRING = 4000;
/** Two wheels of 30 mm throw it instead; the ball slips a little between them. */
const WHEELS = { across: 30, grip: 0.6 } as const;
/** How much a light ball is slowed down by the air, for each millimetre a second squared. */
const AIR = 1.1e-4;
/** The pusher is drawn back below the first angle and has let go above the second. */
const PUSHER = { back: 60, gone: 120 } as const;
/** A ball that lies still goes away after so many seconds, and targets stand up again when all have been down for so long. */
const GONE = 2.5;
const AGAIN = 3;
/** Seconds in which one falls over. */
const FALL = 0.35;
/** Lux of a clear winter sun, straight from the front, and the seconds it needs from one side to the other. */
const SUN = 40_000;
const DAY = 40;
/** How far the light of the laser is followed. */
const FAR = 4000;

export interface Ball {
  x: number;
  y: number;
  z: number;
  /** Millimetres a second. */
  v: [number, number, number];
  /** Seconds since it hit something. */
  age: number;
}

/** Where the light of the laser goes. */
export interface Beam {
  from: Spot;
  to: Spot;
  /** The target it meets. */
  meets?: number;
}

/** Two servos turn and lift a head that has distance sensors, a laser and a barrel for foam balls. */
export class Turret extends Robot {
  /** Radians to the left and above the level. */
  yaw = 0;
  pitch = 0;
  balls: Ball[] = [];
  left: number = TURRET.balls;
  shots = 0;
  downs = 0;
  /** While the laser has its voltage. */
  beam: Beam | undefined;
  /** Turns a minute of the wheels that throw. */
  spinning = 0;
  /** How far the pusher is drawn back, 0 to 1. */
  drawn = 0;
  private ready = false;
  private quiet = 0;

  constructor(fit: Fit, place: Place, earlier?: Robot) {
    super(fit, place);
    // It looks over the fence.
    this.fixed = this.blocks = place.walls.map(blockOf);
    this.goOn(earlier);
    if (earlier instanceof Turret) ({ yaw: this.yaw, pitch: this.pitch, balls: this.balls, left: this.left, shots: this.shots, downs: this.downs } = earlier);
    this.lead();
  }

  protected collide(): void {
    const [w, h] = this.place.size;
    this.pose.x = clamp(this.pose.x, 80, w - 80);
    this.pose.y = clamp(this.pose.y, 80, h - 80);
  }

  override put(x: number, y: number, a?: number): void {
    super.put(x, y, a);
    this.lead();
  }

  override reset(): void {
    super.reset();
    this.balls = [];
    [this.left, this.shots, this.downs, this.quiet] = [TURRET.balls, 0, 0, 0];
  }

  protected move(seconds: number, motors: Motors): void {
    for (const { uid, role, flipped } of this.fit.joints) {
      const at = flipped ? 180 - motors.degrees(uid) : motors.degrees(uid);
      if (role === 'pan') this.yaw = radians(at - 90);
      else if (role === 'tilt') this.pitch = radians(clamp(at - 90, TURRET.low, TURRET.high));
      else {
        this.drawn = clamp((PUSHER.gone - at) / (PUSHER.gone - PUSHER.back), 0, 1);
        if (!this.drawn && this.ready) this.shoot();
        this.ready ||= this.drawn === 1;
      }
    }
    const { throwers = [] } = this.fit;
    this.spinning = throwers.reduce((all, uid) => all + Math.abs(motors.perMinute(uid)), 0) / Math.max(1, throwers.length);
    this.lead();
    this.fly(seconds);
    this.beam = this.fit.laser && motors.lit?.(this.fit.laser) ? this.follow(...this.muzzle(TURRET.laser, -TURRET.below)) : undefined;
    const all = this.aims.length > 0 && this.aims.every((a) => a.hit);
    this.quiet = all ? this.quiet + seconds : 0;
    if (this.quiet < AGAIN) return;
    for (const aim of this.aims) Object.assign(aim, { hit: false, down: 0 });
    this.left = TURRET.balls;
  }

  /** A point of the head and where the head looks. */
  private muzzle(ahead: number, up: number): [from: Spot, way: Spot] {
    const a = this.pose.a + this.yaw;
    const [cos, sin] = [Math.cos(this.pitch), Math.sin(this.pitch)];
    const [dx, dy] = [Math.cos(a), Math.sin(a)];
    const far = ahead * cos - up * sin;
    return [[this.pose.x + dx * far, this.pose.y + dy * far, TURRET.up + ahead * sin + up * cos], [dx * cos, dy * cos, sin]];
  }

  private shoot(): void {
    this.ready = false;
    if (!this.left) return;
    // Wheels that stand still hold the ball back.
    const speed = this.fit.throwers?.length ? ((this.spinning * Math.PI * WHEELS.across) / 60) * WHEELS.grip : SPRING;
    if (speed < 300) return;
    this.left--;
    this.shots++;
    const [[x, y, z], [dx, dy, dz]] = this.muzzle(TURRET.barrel, 0);
    this.balls.push({ x, y, z, v: [dx * speed, dy * speed, dz * speed], age: 0 });
  }

  private fly(seconds: number): void {
    const r = TURRET.ball / 2;
    const [w, h] = this.place.size;
    for (const ball of this.balls) {
      const { v } = ball;
      const brake = Math.max(0, 1 - AIR * Math.hypot(...v) * seconds * (ball.age ? 30 : 1));
      v[0] *= brake;
      v[1] *= brake;
      v[2] = v[2] * brake - GRAVITY * seconds;
      const before = [ball.x, ball.y] as const;
      ball.x += v[0] * seconds;
      ball.y += v[1] * seconds;
      ball.z += v[2] * seconds;
      if (ball.age) ball.age += seconds;
      for (const aim of this.aims) {
        if (aim.hit || ball.z > aim.target.tall + r || !crosses(faceOf(aim), before, [ball.x, ball.y], r)) continue;
        aim.hit = true;
        this.downs++;
        bounce(ball, 0.25);
      }
      for (const wall of this.place.walls) {
        if (ball.z > wall.tall + r || !crosses(blockOf(wall), before, [ball.x, ball.y], r)) continue;
        [ball.x, ball.y] = before;
        bounce(ball, 0.35);
      }
      const fence = this.place.open ? undefined : 120;
      if (fence && ball.z < fence && (ball.x < r || ball.y < r || ball.x > w - r || ball.y > h - r)) {
        [ball.x, ball.y] = [clamp(ball.x, r, w - r), clamp(ball.y, r, h - r)];
        bounce(ball, 0.35);
      }
      // A table without a fence ends somewhere.
      const over = !this.place.open || (ball.x > 0 && ball.y > 0 && ball.x < w && ball.y < h);
      if (over && ball.z < r) {
        ball.z = r;
        v[2] = v[2] < -400 ? -v[2] * 0.45 : 0;
        ball.age ||= seconds;
      }
    }
    this.balls = this.balls.filter((b) => b.age < GONE && b.z > -300);
    for (const aim of this.aims) if (aim.hit) aim.down = Math.min(1, aim.down + seconds / FALL);
  }

  /** Follows the light to the first thing in its way. */
  private follow(from: Spot, way: Spot): Beam {
    const flat = Math.hypot(way[0], way[1]);
    const [dx, dy, rise] = [way[0] / flat, way[1] / flat, way[2] / flat];
    let far = rise < 0 ? Math.min(FAR, from[2] / -rise) : FAR;
    let meets: number | undefined;
    const look = (b: Block, tall: number, index?: number) => {
      const hit = rayAt(b, from[0], from[1], dx, dy);
      if (!hit || hit.distance >= far || from[2] + rise * hit.distance > tall) return;
      [far, meets] = [hit.distance, index];
    };
    this.place.walls.forEach((wall) => look(blockOf(wall), wall.tall));
    this.aims.forEach((aim, i) => !aim.hit && look(faceOf(aim), aim.target.tall, i));
    if (!this.place.open) {
      const [w, h] = this.place.size;
      const edge = Math.min(dx > 0 ? (w - from[0]) / dx : dx < 0 ? -from[0] / dx : FAR, dy > 0 ? (h - from[1]) / dy : dy < 0 ? -from[1] / dy : FAR);
      if (edge < far && from[2] + rise * edge < 120) [far, meets] = [edge, undefined];
    }
    return { from, to: [from[0] + dx * far, from[1] + dy * far, from[2] + rise * far], ...(meets !== undefined && { meets }) };
  }

  /** Where the sun stands: radians to the left and above the level. It rises on the left. */
  get sun(): { yaw: number; high: number } | undefined {
    if (!this.place.sun) return undefined;
    // It goes there and comes back, so that nobody has to wait for the next morning.
    const share = 1 - Math.abs(((this.time / DAY) % 2) - 1);
    return { yaw: radians(75 - 150 * share), high: radians(12 + 40 * Math.sin(Math.PI * share)) };
  }

  /** Cosine of the angle between the sun and where something on the head looks, or 0 when the sun is behind it. */
  facing(turned = 0, raised = 0): number {
    const { sun } = this;
    if (!sun) return 0;
    const [side, up] = [radians(turned), radians(raised)];
    // Seen from the head: ahead, to the left, up. Then the head nods and turns.
    const [ahead, left, high] = [Math.cos(up) * Math.cos(side), Math.cos(up) * Math.sin(side), Math.sin(up)];
    const [far, z] = [ahead * Math.cos(this.pitch) - high * Math.sin(this.pitch), ahead * Math.sin(this.pitch) + high * Math.cos(this.pitch)];
    const a = this.pose.a + this.yaw;
    const [x, y] = [far * Math.cos(a) - left * Math.sin(a), far * Math.sin(a) + left * Math.cos(a)];
    return Math.max(0, x * Math.cos(sun.high) * Math.cos(sun.yaw) + y * Math.cos(sun.high) * Math.sin(sun.yaw) + z * Math.sin(sun.high));
  }

  /** Light sensors and the solar cell move with the head. */
  protected override notice(eye: Eye, bearing: (uid: string) => number): Reading | undefined {
    return eye.kind === 'light' && this.place.sun ? this.lit(eye, this.place.lux + SUN * this.facing(eye.turned, eye.raised)) : super.notice(eye, bearing);
  }

  override feel(bearing: (uid: string) => number): Map<string, Reading> {
    const all = super.feel(bearing);
    const { cell } = this.fit;
    if (cell && this.place.sun) all.set(cell, { sense: { lux: Math.round(this.place.lux + SUN * this.facing()) } });
    return all;
  }

  /** Its sensors sit on the plate that turns. */
  override eye({ at, turned }: Eye): Pose {
    const a = this.pose.a + this.yaw;
    return { x: this.pose.x + at[0] * Math.cos(a) - at[1] * Math.sin(a), y: this.pose.y + at[0] * Math.sin(a) + at[1] * Math.cos(a), a: a + radians(turned) };
  }

  protected override level(): number {
    return TURRET.eyes;
  }

  override sees(eye: Eye, _: (uid: string) => number, rays: number): Spot[] {
    const kind = eye.kind as 'sonar' | 'beam';
    const from = this.eye(eye);
    const own = eye.item.senses?.find((s) => s.id === 'centimetres');
    const most = own ? senseOf(own).max * 10 : FAR;
    const half = coneOf(eye);
    const ends = this.fan(from, kind, rays, this.level(), half).map((hit, i): Spot => {
      const at = from.a + radians(half) * ((2 * i) / (rays - 1) - 1);
      const far = Math.min(hit?.distance ?? Infinity, most);
      return [from.x + Math.cos(at) * far, from.y + Math.sin(at) * far, TURRET.eyes];
    });
    return [[from.x, from.y, TURRET.eyes], ...ends];
  }
}

function bounce(ball: Ball, rest: number): void {
  ball.v = [-ball.v[0] * rest, -ball.v[1] * rest, ball.v[2] * 0.5];
  ball.age ||= 1e-3;
}

/** Whether something round that goes from one point to another meets the block on its way. */
function crosses(b: Block, [x, y]: readonly [number, number], to: Point, radius: number): boolean {
  const far = Math.hypot(to[0] - x, to[1] - y);
  if (!far) return false;
  const hit = rayAt({ ...b, w: b.w + radius, d: b.d + radius * 0.6 }, x, y, (to[0] - x) / far, (to[1] - y) / far);
  return !!hit && hit.distance <= far;
}

/**
 * Degrees above the level at which a ball that leaves the barrel this fast (millimetres a second) comes down on a
 * point so far from the foot and so high. The air is left out. Undefined where it does not reach.
 */
export function liftFor(ahead: number, high: number, speed: number = SPRING): number | undefined {
  // The end of the barrel moves with the angle, so it is found step by step.
  let angle = 0;
  for (let i = 0; i < 6; i++) {
    const far = ahead - TURRET.barrel * Math.cos(angle);
    const up = high - TURRET.up - TURRET.barrel * Math.sin(angle);
    const root = speed ** 4 - GRAVITY * (GRAVITY * far * far + 2 * up * speed * speed);
    if (root < 0 || far <= 0) return undefined;
    angle = Math.atan((speed * speed - Math.sqrt(root)) / (GRAVITY * far));
  }
  return (angle * 180) / Math.PI;
}

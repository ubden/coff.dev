import type { Point } from '@coff/catalog';
import { push, under, type Loose } from './cubes.ts';
import type { Eye, Fit, Role } from './fit.ts';
import type { Place } from './places.ts';
import { clamp, COLOURS, LIT, Robot, type Motors, type Reading } from './robot.ts';
import { degrees, radians } from './shapes.ts';

/** Millimetres of an arm whose rods always keep its hand level. */
export const ARM = {
  /** The shoulder, in front of and above the middle of the turntable. */
  ahead: 12,
  up: 60,
  upper: 80,
  fore: 100,
  /** From the wrist to the middle of the fingers, and what stays below the wrist. */
  hand: 58,
  drop: 6,
  finger: 40,
  thick: 9,
  /** Between the fingers when they are open. */
  widest: 56,
} as const;

/** The claw is shut at this angle of its servo and a millimetre wider with each of these degrees. */
const SHUT = 20;
const EACH = 4 / 3;
/** Millimetres above the table up to which a color sensor sees something. */
const NEAR = 45;
/** The largest turn of a joint that is worked out in one go. */
const STEP = 1.5;

export interface Angles {
  base: number;
  shoulder: number;
  elbow: number;
  claw: number;
}

/** Where the arm is now. Angles in radians above the level. */
export interface Reach {
  yaw: number;
  upper: number;
  fore: number;
  /** Between the fingers. */
  gap: number;
  /** The middle of the fingers, seen from the middle of the turntable. */
  ahead: number;
  z: number;
}

/** An arm with four servos that stands on a table. It moves as its servos do; how heavy a cube is plays no part. */
export class Arm extends Robot {
  angles: Angles = { base: 90, shoulder: 90, elbow: 90, claw: 90 };
  reach: Reach;
  /** What the claw holds, how much higher than the fingers and turned by how much. */
  private grip: { loose: Loose; high: number; turned: number } | undefined;
  /** The fingers stand on the table or on a cube. */
  stands = false;

  constructor(fit: Fit, place: Place, earlier?: Robot) {
    super(fit, place);
    this.goOn(earlier);
    this.reach = this.reachOf(this.angles);
    if (!(earlier instanceof Arm)) return;
    this.angles = earlier.angles;
    this.reach = earlier.reach;
    if (this.cubes === earlier.cubes) this.grip = earlier.grip;
  }

  get holds(): Loose | undefined {
    return this.grip?.loose;
  }

  /** The middle of the fingers on the table. */
  get tip(): Point {
    const a = this.pose.a + this.reach.yaw;
    return [this.pose.x + Math.cos(a) * this.reach.ahead, this.pose.y + Math.sin(a) * this.reach.ahead];
  }

  override reset(): void {
    super.reset();
    this.grip = undefined;
  }

  override put(x: number, y: number, a?: number): void {
    super.put(x, y, a);
    this.carry();
  }

  protected collide(): void {
    const [w, h] = this.place.size;
    this.pose.x = clamp(this.pose.x, 60, w - 60);
    this.pose.y = clamp(this.pose.y, 60, h - 60);
  }

  protected move(_: number, motors: Motors): void {
    const now = this.angles;
    const next = { ...now };
    for (const { uid, role, flipped } of this.fit.joints) {
      const at = motors.degrees(uid);
      next[role as Extract<Role, keyof Angles>] = flipped ? 180 - at : at;
    }
    const roles = ['base', 'shoulder', 'elbow', 'claw'] as const;
    const steps = Math.ceil(Math.max(...roles.map((r) => Math.abs(next[r] - now[r]))) / STEP);
    for (let i = 1; i <= steps; i++) {
      this.angles = Object.fromEntries(roles.map((r) => [r, now[r] + ((next[r] - now[r]) * i) / steps])) as unknown as Angles;
      this.reach = this.reachOf(this.angles);
      this.take();
    }
  }

  /** The rods and the table hold back an arm whose servos want too much. */
  private reachOf({ base, shoulder, elbow, claw }: Angles): Reach {
    const upper = radians(180 - clamp(shoulder, 45, 170));
    // The rods of the forearm meet those of the upper arm.
    const free = clamp(radians(elbow - 90), upper - radians(155), upper - radians(12));
    const yaw = radians(base - 90);
    const sole = this.grip ? this.grip.loose.cube.size / 2 - this.grip.high : ARM.thick / 2 + 1;
    const least = sole + (this.grip ? under(this.grip.loose, this.cubes) : 0);
    const shoulderUp = ARM.up + ARM.upper * Math.sin(upper) - ARM.drop;
    const fore = Math.max(free, Math.asin(clamp((least - shoulderUp) / ARM.fore, -1, 1)));
    this.stands = fore > free + 1e-6;
    const wanted = clamp((claw - SHUT) / EACH, 0, ARM.widest);
    return { yaw, upper, fore, gap: this.grip ? Math.max(wanted, this.grip.loose.cube.size) : wanted, ahead: ARM.ahead + ARM.upper * Math.cos(upper) + ARM.fore * Math.cos(fore) + ARM.hand, z: shoulderUp + ARM.fore * Math.sin(fore) };
  }

  /** The fingers take hold of a cube, let go of it or push it away. */
  private take(): void {
    const { reach, grip } = this;
    if (grip) {
      if (reach.gap <= grip.loose.cube.size + 1) return this.carry();
      grip.loose.held = false;
      this.grip = undefined;
      return;
    }
    const a = this.pose.a + reach.yaw;
    const [cos, sin] = [Math.cos(a), Math.sin(a)];
    const [x, y] = this.tip;
    for (const loose of this.cubes) {
      const { size } = loose.cube;
      if (reach.z - ARM.thick / 2 >= loose.z + size || reach.z + ARM.thick / 2 <= loose.z) continue;
      const [dx, dy] = [loose.x - x, loose.y - y];
      const [ahead, left] = [dx * cos + dy * sin, dy * cos - dx * sin];
      // It turns between the fingers until its nearest side lies flat.
      const askew = ((((loose.a - a) % (Math.PI / 2)) + (3 * Math.PI) / 4) % (Math.PI / 2)) - Math.PI / 4;
      const wide = size * (Math.abs(Math.cos(askew)) + Math.abs(Math.sin(askew)));
      if (Math.abs(ahead) < ARM.finger / 2 && Math.abs(left) < size / 2 && reach.gap <= Math.max(size, wide * 0.97) && reach.gap > size * 0.6) {
        this.grip = { loose, high: loose.z + size / 2 - reach.z, turned: loose.a - askew - a };
        Object.assign(loose, { held: true, fall: 0 });
        this.reach = { ...reach, gap: size };
        return this.carry();
      }
      for (const side of [-1, 1]) for (const along of [-ARM.finger / 2, 0, ARM.finger / 2]) {
        const off = side * (reach.gap / 2 + 5);
        push(loose, x + along * cos - off * sin, y + along * sin + off * cos, 5);
      }
      // The palm.
      push(loose, x - (ARM.finger / 2 + 14) * cos, y - (ARM.finger / 2 + 14) * sin, 12);
    }
  }

  /** A color sensor lies on the table and sees the cube above it, when that is near enough. */
  protected override notice(eye: Eye): Reading {
    const { x, y } = this.eye(eye, () => 90);
    const over = this.cubes.find((c) => c.z < NEAR && Math.max(Math.abs(c.x - x), Math.abs(c.y - y)) < c.cube.size / 2 + 4);
    const [red, green, blue] = over ? COLOURS[over.cube.look].map((v) => v * (1 - over.z / (2 * NEAR))) : [3, 3, 3];
    return this.sense(eye, { red: red!, green: green!, blue: blue!, lux: over ? LIT : LIT / 5 }, 1);
  }

  private carry(): void {
    if (!this.grip) return;
    const { loose, high, turned } = this.grip;
    const [x, y] = this.tip;
    Object.assign(loose, { x, y, z: this.reach.z + high - loose.cube.size / 2, a: this.pose.a + this.reach.yaw + turned });
  }
}

/** The angles of the four servos that bring the fingers to a place on the table. Undefined where the arm does not reach. */
export function anglesFor(ahead: number, left: number, z: number): Pick<Angles, 'base' | 'shoulder' | 'elbow'> | undefined {
  const far = Math.hypot(ahead, left) - ARM.hand - ARM.ahead;
  const high = z + ARM.drop - ARM.up;
  const reach = Math.hypot(far, high);
  if (reach > ARM.upper + ARM.fore || reach < ARM.fore - ARM.upper) return undefined;
  const upper = Math.atan2(high, far) + Math.acos((ARM.upper ** 2 + reach ** 2 - ARM.fore ** 2) / (2 * ARM.upper * reach));
  const fore = Math.atan2(high - ARM.upper * Math.sin(upper), far - ARM.upper * Math.cos(upper));
  return { base: 90 + degrees(Math.atan2(left, ahead)), shoulder: 180 - degrees(upper), elbow: 90 + degrees(fore) };
}

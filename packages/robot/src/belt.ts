import type { Point } from '@coff/catalog';
import type { Cube } from '@coff/project';
import type { Loose } from './cubes.ts';
import type { Eye, Fit } from './fit.ts';
import type { Place } from './places.ts';
import { clamp, CONE, Robot, type Motors, type Reading, type Spot } from './robot.ts';
import { blockOf, overlap, radians, type Block } from './shapes.ts';

/** A conveyor in millimetres. x goes the way its belt moves, y to the left of that, and the origin is below its middle. */
export const BELT = {
  long: 600,
  wide: 70,
  /** Height of the belt, and across the roller that moves it. */
  up: 60,
  roller: 32,
  /** A sensor that measures downwards hangs this far above the belt, one that looks at a surface this far. */
  far: 120,
  near: 45,
  /** One that looks across the belt stands this far from its middle. */
  aside: 62,
  /** The hinges of the arms, behind the belt. An arm at 90 degrees lies along the belt. */
  gates: [-20, 120],
  hinge: 43,
  arm: 112,
  /** The way out in front of an arm begins at its hinge and is this wide. */
  opening: 112,
  /** Along and across a box, and from the edge of the belt to it. */
  box: [104, 92],
  ramp: 52,
  /** What the ramps lose from the belt to the box. */
  drop: 26,
} as const;

const HALF = BELT.long / 2;
const SIDE = BELT.wide / 2;
/** Between two cubes that come after each other: the first one has left before the second one is seen. */
const GAP = 320;
/** How fast boxes go down a ramp, in millimetres a second. */
const SLIDE = 260;
/** Seconds until somebody takes everything out of the boxes and puts it into the row again. */
const EMPTIED = 2.5;
const GRAVITY = 9810;
/** How much higher the waiting row stands for each millimetre before the belt. */
export const SLOPE = 0.16;

/** Percent of red, green and blue light that the surfaces send back. */
const COLOURS: Record<Cube['look'], readonly [red: number, green: number, blue: number]> = {
  red: [78, 14, 12],
  green: [16, 58, 24],
  blue: [10, 26, 72],
  wood: [62, 44, 24],
  wall: [88, 87, 82],
};
const RUBBER = [5, 5, 5] as const;
/** Lux on what a colour sensor looks at: its own white light shines on it from close by. */
const LIT = 1500;

/** Where a cube is on its way: it waits, rides, goes down a ramp, lies in a box, or somebody has put it on the table. */
type Where = 'row' | 'belt' | 'ramp' | 'box' | 'table';
interface Trip {
  where: Where;
  /** The way out it has taken. */
  out: number;
  /** Its place in the box. */
  spot: number;
}

/** A way out: the end of the belt is the last one. */
export interface Out {
  /** Middle of the box, seen from the middle of the belt. */
  box: Point;
  /** The way down. */
  way: Point;
  /** Along and across the box. */
  size: readonly [number, number];
}

/** How many of each colour went into a box. */
export type Tally = Partial<Record<Cube['look'], number>>;

/** A conveyor belt: one motor moves the belt, up to two servos turn an arm across it, sensors look at what goes by. */
export class Belt extends Robot {
  /** Millimetres that the belt has moved. */
  moved = 0;
  /** Millimetres a second. */
  speed = 0;
  readonly outs: readonly Out[];
  tallies: Tally[];
  /** Degrees of the arms, 90 is out of the way. */
  readonly arms: number[];
  private trips = new Map<Loose, Trip>();
  /** Since when nothing is left to sort. */
  private idle = 0;
  /** Seen from the belt. */
  private readonly rails: Block[];

  constructor(fit: Fit, place: Place, earlier?: Robot) {
    super(fit, place);
    const gates = fit.joints.length;
    this.arms = fit.joints.map(() => 90);
    this.outs = [
      ...BELT.gates.slice(0, gates).map((x): Out => ({ box: [x + 56, -(SIDE + BELT.ramp + BELT.box[1] / 2)], way: [0, -1], size: BELT.box })),
      { box: [HALF + BELT.ramp + BELT.box[1] / 2, 0], way: [1, 0], size: [BELT.box[1], BELT.box[0]] },
    ];
    this.tallies = this.outs.map(() => ({}));
    const rail = (from: number, to: number, y: number) => blockOf({ at: [(from + to) / 2, y], size: [to - from, 4] });
    const edges = [-HALF, ...BELT.gates.slice(0, gates).flatMap((x) => [x, x + BELT.opening]), HALF];
    this.rails = [rail(-HALF, HALF, SIDE + 3)];
    for (let i = 0; i < edges.length; i += 2) this.rails.push(rail(edges[i]!, edges[i + 1]!, -SIDE - 3));
    this.goOn(earlier);
    if (earlier instanceof Belt) {
      [this.moved, this.speed] = [earlier.moved, earlier.speed];
      if (earlier.outs.length === this.outs.length) this.tallies = earlier.tallies;
      if (earlier.outs.length === this.outs.length) this.keepOn(earlier);
    }
    this.stand();
    if (!this.trips.size) this.line();
  }

  /** Cubes that were there before stay where they are, new ones go to the end of the row. */
  private keepOn(earlier: Belt): void {
    this.cubes = this.cubes.map((loose) => earlier.cubes.find((c) => c.cube === loose.cube) ?? loose);
    for (const loose of this.cubes) {
      const trip = earlier.trips.get(loose);
      if (trip) this.trips.set(loose, trip);
    }
    let x = Math.min(-HALF, ...this.riding('row').map((c) => this.local(c)[0]));
    for (const loose of this.cubes) if (!this.trips.has(loose)) this.queue(loose, (x -= loose.cube.size + 2));
  }

  private queue(loose: Loose, x: number): void {
    Object.assign(loose, { held: true, fall: 0 });
    this.trips.set(loose, { where: 'row', out: 0, spot: 0 });
    this.lay(loose, [x, 0], this.rowAt(x));
  }

  // Between the table and the belt

  private local({ x, y }: { x: number; y: number }): Point {
    const { pose } = this;
    const [dx, dy, cos, sin] = [x - pose.x, y - pose.y, Math.cos(pose.a), Math.sin(pose.a)];
    return [dx * cos + dy * sin, dy * cos - dx * sin];
  }

  private world([x, y]: Point): Point {
    const { pose } = this;
    return [pose.x + x * Math.cos(pose.a) - y * Math.sin(pose.a), pose.y + x * Math.sin(pose.a) + y * Math.cos(pose.a)];
  }

  private lay(loose: Loose, at: Point, z: number, turned = 0): void {
    const [x, y] = this.world(at);
    Object.assign(loose, { x, y, z, a: this.pose.a + turned });
  }

  private riding(where: Where): Loose[] {
    return this.cubes.filter((c) => this.trips.get(c)?.where === where);
  }

  /** The belt and its boxes are in the way of what lies on the table. */
  private stand(): void {
    const turned = (this.pose.a * 180) / Math.PI;
    const bulk = (at: Point, [w, d]: readonly [number, number]) => blockOf({ at: this.world(at), size: [w, d], turned });
    this.blocks.splice(0, this.blocks.length, ...this.place.walls.map(blockOf), bulk([0, 0], [BELT.long, BELT.wide + 20]), ...this.outs.map(({ box, size }) => bulk(box, size)));
  }

  /** Everything waits in a row before the belt. */
  private line(): void {
    this.trips.clear();
    let x = -HALF + 16;
    for (const loose of this.cubes) this.queue(loose, (x -= loose.cube.size + 2));
  }

  private rowAt(x: number): number {
    return BELT.up + Math.max(0, -HALF - x) * SLOPE;
  }

  protected collide(): void {
    const [w, h] = this.place.size;
    const { pose } = this;
    pose.x = w > 1080 ? clamp(pose.x, 620, w - 460) : w / 2;
    pose.y = h > 500 ? clamp(pose.y, 230, h - 250) : h / 2;
  }

  override put(x: number, y: number, a?: number): void {
    const before = this.cubes.map((c) => ({ c, at: this.local(c), turned: c.a - this.pose.a }));
    super.put(x, y, a);
    for (const { c, at, turned } of before) if (this.trips.get(c)?.where !== 'table') this.lay(c, at, c.z, turned);
    this.stand();
  }

  override reset(): void {
    super.reset();
    this.tallies = this.outs.map(() => ({}));
    this.moved = this.speed = this.idle = 0;
    this.stand();
    this.line();
  }

  /** Somebody puts a cube onto the belt, into the row or on the table. */
  override putCube(index: number, at: Point): void {
    const loose = this.cubes[index];
    if (!loose) return;
    const [x, y] = this.local({ x: at[0], y: at[1] });
    const trip: Trip = { where: 'table', out: 0, spot: 0 };
    this.trips.set(loose, trip);
    Object.assign(loose, { fall: 0, held: false });
    if (Math.abs(y) < SIDE + 25 && x < HALF) {
      trip.where = x > -HALF ? 'belt' : 'row';
      loose.held = true;
      const edge = SIDE - loose.cube.size / 2;
      this.lay(loose, [Math.max(x, -HALF - 400), clamp(y, -edge, edge)], this.rowAt(x));
    } else [loose.x, loose.y, loose.z] = [at[0], at[1], 0];
  }

  protected move(seconds: number, motors: Motors): void {
    const { wheels, joints } = this.fit;
    this.speed = wheels.reduce((all, { uid, flipped }) => all + (flipped ? -1 : 1) * motors.perMinute(uid), 0) * (Math.PI * BELT.roller) / 60;
    const gone = this.speed * seconds;
    this.moved += gone;
    this.way += Math.abs(gone);
    joints.forEach(({ uid, flipped }, i) => (this.arms[i] = flipped ? 180 - motors.degrees(uid) : motors.degrees(uid)));
    this.ride(gone);
    this.slide(seconds);
    this.feed(seconds);
  }

  /** An arm as something that is in the way on the belt. */
  private armAt(i: number): Block {
    const a = radians(this.arms[i]! - 90);
    const half = BELT.arm / 2;
    return { x: BELT.gates[i]! + Math.cos(a) * half, y: BELT.hinge + Math.sin(a) * half, w: half, d: 3, cos: Math.cos(a), sin: Math.sin(a) };
  }

  /** The belt takes along what lies on it; arms, rails and other cubes hold it up. */
  private ride(gone: number): void {
    const riding = this.riding('belt').map((loose) => ({ loose, at: this.local(loose) as [number, number], turned: loose.a - this.pose.a, r: loose.cube.size / 2 }));
    const arms = this.arms.map((_, i) => this.armAt(i));
    for (const one of riding) {
      one.at[0] += gone;
      for (const block of [...arms, ...this.rails]) {
        const hit = overlap(block, one.at[0], one.at[1], one.r);
        if (!hit) continue;
        one.at = [one.at[0] + hit.nx * hit.deep, one.at[1] + hit.ny * hit.deep];
        // Along an arm it turns until its side lies flat.
        if (block !== this.rails[0]) one.turned += clamp(flat(Math.atan2(block.sin, block.cos) - one.turned), -0.06, 0.06);
      }
    }
    riding.sort((a, b) => b.at[0] - a.at[0]);
    riding.forEach((one, i) => {
      for (const other of riding.slice(0, i)) {
        const [dx, dy] = [one.at[0] - other.at[0], one.at[1] - other.at[1]];
        const near = one.r + other.r;
        if (Math.abs(dx) < near && Math.abs(dy) < near) one.at[0] = gone < 0 ? one.at[0] : Math.min(one.at[0], other.at[0] - near);
      }
      one.at[0] = Math.max(one.at[0], -HALF + one.r);
      const { loose, at, turned } = one;
      this.lay(loose, at, BELT.up, turned);
      const trip = this.trips.get(loose)!;
      if (at[0] > HALF) Object.assign(trip, { where: 'ramp', out: this.outs.length - 1 });
      else if (at[1] < -SIDE) {
        const near = BELT.gates.slice(0, this.arms.length).map((x) => Math.abs(x + BELT.opening / 2 - at[0]));
        Object.assign(trip, { where: 'ramp', out: near.indexOf(Math.min(...near)) });
      }
    });
  }

  /** Down a ramp and into the next free place of the box. */
  private slide(seconds: number): void {
    for (const loose of this.riding('ramp')) {
      const trip = this.trips.get(loose)!;
      const { way, box } = this.outs[trip.out]!;
      const [x, y] = this.local(loose);
      const edge = way[0] ? HALF : SIDE;
      const down = (way[0] ? x : -y) - edge + SLIDE * seconds;
      const turned = loose.a - this.pose.a;
      // It comes to lie straight on its way down.
      const at: Point = way[0] ? [edge + down, y] : [x + clamp(box[0] - x, -40 * seconds, 40 * seconds), -edge - down];
      this.lay(loose, at, BELT.up - (BELT.drop * Math.min(down, BELT.ramp)) / BELT.ramp, turned - clamp(flat(turned), -2 * seconds, 2 * seconds));
      if (down < BELT.ramp + loose.cube.size / 2 + 4) continue;
      const inside = this.riding('box').filter((c) => this.trips.get(c)!.out === trip.out);
      trip.where = 'box';
      trip.spot = [...Array(inside.length + 1).keys()].find((n) => !inside.some((c) => this.trips.get(c)!.spot === n))!;
      const tally = this.tallies[trip.out]!;
      tally[loose.cube.look] = (tally[loose.cube.look] ?? 0) + 1;
      loose.fall = 0;
    }
    for (const loose of this.riding('box')) {
      const { out, spot } = this.trips.get(loose)!;
      const { box, size } = this.outs[out]!;
      const s = loose.cube.size + 1;
      const across = [Math.max(1, Math.floor((size[0] - 6) / s)), Math.max(1, Math.floor((size[1] - 6) / s))] as const;
      const layer = Math.floor(spot / (across[0] * across[1]));
      const to: Point = [box[0] + ((spot % across[0]) - (across[0] - 1) / 2) * s, box[1] + ((Math.floor(spot / across[0]) % across[1]) - (across[1] - 1) / 2) * s];
      const [x, y] = this.local(loose);
      const step = SLIDE * seconds;
      loose.fall += GRAVITY * seconds;
      const z = Math.max(3 + layer * s, loose.z - loose.fall * seconds);
      this.lay(loose, [x + clamp(to[0] - x, -step, step), y + clamp(to[1] - y, -step, step)], z, loose.a - this.pose.a);
    }
  }

  /** The row moves up, and its first one goes onto the belt when there is room. */
  private feed(seconds: number): void {
    const row = this.riding('row').sort((a, b) => this.local(b)[0] - this.local(a)[0]);
    const last = Math.min(...this.riding('belt').map((c) => this.local(c)[0]), Infinity);
    let front = last < -HALF + GAP ? -HALF : Infinity;
    for (const loose of row) {
      const r = loose.cube.size / 2;
      const [x, y] = this.local(loose);
      const next = Math.min(x + SLIDE * seconds, Math.min(front, -HALF + 2 * r) - r);
      this.lay(loose, [next, y * 0.9], this.rowAt(next));
      if (front === Infinity && next >= -HALF + r - 1e-6) this.trips.get(loose)!.where = 'belt';
      front = Math.min(-HALF, next - r - 2);
    }
    const busy = this.cubes.some((c) => ['row', 'belt', 'ramp'].includes(this.trips.get(c)!.where));
    this.idle = busy ? 0 : this.idle + seconds;
    if (this.idle < EMPTIED) return;
    this.idle = 0;
    let x = -HALF;
    for (const loose of this.riding('box')) this.queue(loose, (x -= loose.cube.size + 2));
  }

  /** What is on the belt below or in front of a sensor, and how far its middle is away along the belt. */
  private near(eye: Eye): { loose: Loose; off: number }[] {
    return this.riding('belt').map((loose) => ({ loose, off: Math.abs(this.local(loose)[0] - eye.at[0]) }));
  }

  /** Millimetres that a distance sensor measures: down to a cube or the belt, or across the belt. */
  reach(eye: Eye): number {
    let first: number = eye.down ? BELT.far : Infinity;
    for (const { loose, off } of this.near(eye)) {
      const { size } = loose.cube;
      const beside = Math.max(0, off - size / 2);
      if (!eye.down) {
        if (!beside) first = Math.min(first, BELT.aside - this.local(loose)[1] - size / 2);
      } else if (beside <= (BELT.far - size) * Math.tan(radians(eye.kind === 'sonar' ? CONE.sonar : CONE.beam))) first = Math.min(first, Math.hypot(beside, BELT.far - size));
    }
    return first;
  }

  protected override notice(eye: Eye): Reading | undefined {
    if (eye.kind === 'sonar' || eye.kind === 'beam') return this.sense(eye, { centimetres: this.reach(eye) / 10 }, 0.1);
    // It sees a spot of a few millimetres.
    const over = this.near(eye).find(({ loose, off }) => off < loose.cube.size / 2);
    const [red, green, blue] = over ? COLOURS[over.loose.cube.look] : RUBBER;
    if (eye.kind === 'colour') return this.sense(eye, { red, green, blue, lux: LIT }, 1);
    return eye.kind === 'floor' ? this.sense(eye, { white: (red + green + blue) / 3 }, 1) : undefined;
  }

  override sees(eye: Eye, _: (uid: string) => number, rays: number): Spot[] {
    const at = ([x, y]: Point, z: number): Spot => [...this.world([x, y]), z];
    const reach = Math.min(this.reach(eye), 400);
    if (!eye.down) return [at([eye.at[0], BELT.aside], BELT.up + 15), ...Array.from({ length: rays }, (_, i) => at([eye.at[0] + (i / (rays - 1) - 0.5) * 6, BELT.aside - reach], BELT.up + 15))];
    const half = Math.tan(radians(eye.kind === 'sonar' ? CONE.sonar : CONE.beam)) * reach;
    const top = BELT.up + BELT.far;
    return [at([eye.at[0], 0], top), ...Array.from({ length: rays }, (_, i) => at([eye.at[0] + half * ((2 * i) / (rays - 1) - 1), 0], top - reach))];
  }
}

/** The turn to the nearest quarter, in radians. */
function flat(a: number): number {
  const quarter = Math.PI / 2;
  return a - Math.round(a / quarter) * quarter;
}

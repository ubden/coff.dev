import { senseOf, type Point, type SenseName } from '@coff/catalog';
import type { Cube } from '@coff/project';
import { aimsOf, faceOf, walk, type Aim } from './aims.ts';
import { Cover } from './cover.ts';
import { PLATES, STAYS, type Eye, type Fit, type Lamp, type Wheel } from './fit.ts';
import { Heap, type Mover } from './heap.ts';
import { isLidar } from './noise.ts';
import { blockAt, keep, looseOf, settle, type Loose } from './cubes.ts';
import { fenceOf, type Place } from './places.ts';
import { awayFrom, blockOf, degrees, radians, rayAt, type Block, type Hit } from './shapes.ts';
import { Grounds, railsOf, rampAt, standsOf, steepOf } from './yard.ts';

/** What a sensor on the robot notices: values of its senses, or the light on a light sensor from 0 to 1. */
export interface Reading {
  sense?: Partial<Record<SenseName, number>>;
  turned?: number;
  /** Contacts that are closed, by their place in the list. */
  closed?: readonly number[];
}

export interface Pose {
  x: number;
  y: number;
  /** Radians to the left. */
  a: number;
}

/** Forward, to the left and up, seen from the robot. */
export type Vector = readonly [ahead: number, left: number, up: number];

/** A place in the room: x, y and how high. */
export type Spot = readonly [x: number, y: number, z: number];

/** What the motors of the circuit do. */
export interface Motors {
  /** How fast a motor turns, above zero when its plus is at plus. */
  perMinute(uid: string): number;
  /** Where a servo stands, 90 is the middle. */
  degrees(uid: string): number;
  /** Whether a lamp has its voltage. */
  lit?(lamp: Lamp): boolean;
}

/** An echo from a smooth wall comes back when the sound meets it not too much from the side. */
const ECHO = Math.cos(radians(45));
/** Half of the angle in which a distance sensor notices something. */
export const CONE = { sonar: 15, beam: 12.5 } as const;
/** A lidar looks along a beam that is only 2 degrees wide. */
export const coneOf = ({ kind, item }: Eye): number => (kind === 'beam' && isLidar(item) ? 1 : CONE[kind as 'sonar' | 'beam']);
/** Percent of the light that the floor and the line send back. */
const FLOOR = 90;
const LINE = 5;
/** Percent of red, green and blue light that the surfaces send back. */
export const COLOURS: Record<Cube['look'], readonly [red: number, green: number, blue: number]> = {
  red: [78, 14, 12],
  green: [16, 58, 24],
  blue: [10, 26, 72],
  wood: [62, 44, 24],
  wall: [88, 87, 82],
};
/** Lux on what a color sensor looks at: its own white light shines on it from close by. */
export const LIT = 1500;
/** Radius of the spot on the floor that a sensor sees. */
const SPOT = 2.5;
/** Millimetres at which a flame sensor notices a candle. */
const FLAME = 1000;
/** So many points of the trail are kept. */
const TRAILS = 20_000;

export const clamp = (v: number, low: number, high: number): number => Math.max(low, Math.min(high, v));

/** What every robot has in common: a place on a floor, things around it and sensors that notice them. */
export abstract class Robot {
  readonly fit: Fit;
  readonly place: Place;
  pose: Pose;
  /** Where it was put down. */
  start: Pose;
  /** Where the sky is, seen from the robot. */
  up: Vector = [0, 0, 1];
  /** How far the floor under its middle is above the rest of the floor. */
  z = 0;
  /** How far legs lift it, and how far ahead of its place it is drawn. */
  high = 0;
  off = 0;
  /** The way it took. A pen that was lifted begins again where `first` stands. */
  readonly trail: (readonly [x: number, y: number, first?: true])[] = [];
  /** Counts how often the trail changed. */
  marks = 0;
  /** Seconds of the world, and when it last ran into something. */
  time = 0;
  bumped = -Infinity;
  /** Millimetres a second along its nose, and radians a second. */
  pace = 0;
  spin = 0;
  /** Millimetres a second to its left. */
  drift = 0;
  /** Millimetres so far. */
  way = 0;
  cubes: Loose[];
  aims: Aim[];
  /** Balls, boxes and cans. */
  heap: Heap | undefined;
  /** Lamps by their number that something has put out. */
  readonly dark = new Set<number>();
  /** Dust or grass, for one that rolls over it. */
  cover: Cover | undefined;
  /** Carpet, ice and the like. */
  readonly soil: Grounds | undefined;
  /** What stands still, and that together with what moves. */
  protected fixed: Block[];
  protected blocks: Block[];

  constructor(fit: Fit, place: Place) {
    this.fit = fit;
    this.place = place;
    const [x, y, turned] = place.start;
    this.start = { x, y, a: radians(turned) };
    this.pose = { ...this.start };
    this.fixed = this.blocks = [...(place.open ? [] : fenceOf(place)), ...place.walls, ...(place.ramps ?? []).flatMap(railsOf), ...standsOf(place.finds)].map(blockOf);
    this.cubes = (place.cubes ?? []).map(looseOf);
    this.aims = aimsOf(place);
    this.soil = place.areas?.length ? new Grounds(place.areas) : undefined;
    if (place.free?.length) this.heap = new Heap(place.free);
    if (this.heap && this.soil) this.heap.soil = this.soil;
    if (place.cover) this.cover = new Cover(place, this.fixed);
    this.lead();
  }

  /** A change of the wiring or of a box does not send it back to the start. */
  protected goOn(earlier: Robot | undefined): void {
    const { start } = this;
    if (!earlier || earlier.fit.body !== this.fit.body || earlier.place.id !== this.place.id) return;
    if (earlier.place.cubes === this.place.cubes) this.cubes = earlier.cubes;
    if (earlier.place.free === this.place.free) this.heap = earlier.heap;
    if (this.heap) this.heap.soil = this.soil;
    if (earlier.soil) this.soil?.adopt(earlier.soil);
    this.aims = this.aims.map((aim) => earlier.aims.find((a) => a.target === aim.target) ?? aim);
    if (earlier.start.x !== start.x || earlier.start.y !== start.y || earlier.start.a !== start.a) return;
    this.pose = { ...earlier.pose };
    this.time = earlier.time;
    this.way = earlier.way;
    this.trail.push(...earlier.trail);
    this.marks = earlier.marks + 1;
    if (earlier.place === this.place) this.cover = earlier.cover;
    if (earlier.place.lamps === this.place.lamps) for (const i of earlier.dark) this.dark.add(i);
    this.lead();
    this.collide();
  }

  /** All that stands in the way, as far as it is no loose thing. */
  get obstacles(): readonly Block[] {
    return this.blocks;
  }

  /** Moves the targets that move and puts all of them in the way. */
  protected lead(): void {
    if (!this.aims.length) return;
    walk(this.aims, this.time, this.pose);
    this.blocks = [...this.fixed, ...this.aims.filter((a) => !a.hit).map(faceOf)];
  }

  /** Back to where it was put down. */
  reset(): void {
    this.pose = { ...this.start };
    this.cubes = (this.place.cubes ?? []).map(looseOf);
    if (this.place.free?.length) this.heap = new Heap(this.place.free);
    if (this.heap) this.heap.soil = this.soil;
    this.soil?.went();
    this.trail.length = 0;
    this.marks++;
    this.way = this.pace = this.spin = this.drift = 0;
    this.bumped = -Infinity;
    this.dark.clear();
    if (this.place.cover) this.cover = new Cover(this.place, this.fixed);
    for (const aim of this.aims) Object.assign(aim, { down: 0, hit: false, put: false });
    this.lead();
  }

  /** Lets the time go on. */
  run(seconds: number, motors: Motors): void {
    const before = { ...this.pose };
    this.move(seconds, motors);
    this.stir(seconds);
    this.time += seconds;
    this.lead();
    keep(this.cubes, this.blocks, this.place.size);
    settle(this.cubes, seconds);
    const { pose } = this;
    const [dx, dy] = [pose.x - before.x, pose.y - before.y];
    this.way += Math.hypot(dx, dy);
    this.pace = seconds > 0 ? (dx * Math.cos(pose.a) + dy * Math.sin(pose.a)) / seconds : 0;
    this.drift = seconds > 0 ? (dy * Math.cos(pose.a) - dx * Math.sin(pose.a)) / seconds : 0;
    this.spin = seconds > 0 ? (pose.a - before.a) / seconds : 0;
    this.mark();
  }

  protected abstract move(seconds: number, motors: Motors): void;

  /** Lets what lies loose on the floor roll on. One with wheels does that itself, because the things push back. */
  protected stir(seconds: number): void {
    const { body } = this.fit;
    const { front, back, wide } = PLATES[body];
    const mover: Mover | undefined = STAYS.has(body) || body === 'drone' ? undefined : { ...this.pose, middle: (front + back) / 2, half: [(front - back) / 2, wide / 2], round: 12 };
    this.heap?.run(seconds, this.blocks, this.cubes, this.place.size, !!this.place.open, this.steep, mover);
  }

  /** How steep the floor is here, along x and y. Undefined when all of it is flat. */
  protected get steep(): ((x: number, y: number) => Point) | undefined {
    const { hills = [], ramps = [] } = this.place;
    if (!hills.length && !ramps.length) return undefined;
    return (x, y) => {
      let [sx, sy] = steepOf(ramps, x, y);
      for (const { at, radius, tall } of hills) {
        const [dx, dy] = [x - at[0], y - at[1]];
        const away = Math.sqrt(dx * dx + dy * dy);
        if (!away || away >= radius) continue;
        const falls = (-tall * Math.PI * Math.sin((away / radius) * Math.PI)) / (2 * radius * away);
        [sx, sy] = [sx + falls * dx, sy + falls * dy];
      }
      return [sx, sy];
    };
  }

  /** How much of what stops them holds each of its motors back just now, in percent. */
  readonly loads = new Map<string, number>();

  /** Newtons that hold a wheel back at its rim, as a load on the shaft of its motor. */
  protected weigh({ uid, torque }: Wheel, newtons: number, across: number): void {
    if (torque) this.loads.set(uid, Math.round(clamp((newtons * across * 50) / torque, 0, 100)));
  }

  /** Pushes the robot out of the walls. */
  protected abstract collide(): void;

  /** Where its trail is drawn now. Undefined while the pen is up. */
  protected nib(): Point | undefined {
    return [this.pose.x, this.pose.y];
  }
  /** Millimetres between two points of the trail. */
  protected readonly grain: number = 6;
  private lifted = true;

  private mark(): void {
    const at = this.nib();
    if (!at) this.lifted = true;
    const last = this.trail.at(-1);
    if (!at || (!this.lifted && last && Math.hypot(last[0] - at[0], last[1] - at[1]) < this.grain)) return;
    this.trail.push(this.lifted ? [...at, true] : at);
    this.lifted = false;
    if (this.trail.length > TRAILS) this.trail.splice(0, TRAILS / 4);
    this.marks++;
  }

  /** Puts the robot somewhere else, as a hand does. */
  put(x: number, y: number, a = this.pose.a): void {
    this.pose = { x, y, a };
    this.collide();
    this.soil?.went();
    this.trail.length = 0;
    this.marks++;
  }

  /** Puts a cube somewhere else. */
  putCube(index: number, [x, y]: Point): void {
    const loose = this.cubes[index];
    if (loose && !loose.held) Object.assign(loose, { x, y, z: 0, fall: 0 });
  }

  /** Puts a ball, a box or a can somewhere else. */
  putFree(index: number, at: Point): void {
    this.heap?.put(index, at);
  }

  /** Puts a target somewhere else. */
  putTarget(index: number, [x, y]: Point): void {
    const aim = this.aims[index];
    if (aim) Object.assign(aim, { x, y, down: 0, hit: false, put: true });
    this.lead();
  }

  /** How many of the marked squares have a cube on them that belongs there, or how many cubes are out of the ring. */
  get done(): number {
    const { goals = [] } = this.place;
    const [ring] = goals.filter((g) => g.out);
    const free = this.heap?.things ?? [];
    if (ring) return [...this.cubes, ...free].filter((c) => Math.hypot(c.x - ring.at[0], c.y - ring.at[1]) > ring.size / 2).length;
    return goals.filter(({ at, size, look }) => this.cubes.some((c) => !c.held && !c.fall && (!look || look === c.cube.look) && Math.max(Math.abs(c.x - at[0]), Math.abs(c.y - at[1])) <= size / 2) || free.some((t) => (!look || look === t.free.look) && Math.max(Math.abs(t.x - at[0]), Math.abs(t.y - at[1])) <= size / 2)).length;
  }
  /** How many there are to do. */
  get tasks(): number {
    const { goals = [] } = this.place;
    const things = this.cubes.length + (this.place.free?.length ?? 0);
    return goals.some((g) => g.out) ? things : things && goals.length;
  }

  /** How high the floor is here. */
  ground(x: number, y: number): number {
    let z = 0;
    for (const ramp of this.place.ramps ?? []) z += rampAt(ramp, x, y)?.z ?? 0;
    for (const { at, radius, tall } of this.place.hills ?? []) {
      const away = Math.hypot(x - at[0], y - at[1]) / radius;
      if (away < 1) z += tall * Math.cos((away * Math.PI) / 2) ** 2;
    }
    return z;
  }

  /** Where a sensor is on the floor and where it looks. `bearing` tells the degrees of a servo, 90 is straight ahead. */
  eye({ at, turned, neck }: Eye, bearing: (uid: string) => number): Pose {
    const { x, y, a } = this.pose;
    const [cos, sin] = [Math.cos(a), Math.sin(a)];
    return { x: x + at[0] * cos - at[1] * sin, y: y + at[0] * sin + at[1] * cos, a: a + radians(turned + (neck ? bearing(neck) - 90 : 0)) };
  }

  /** What the sensors notice where the robot stands now. */
  feel(bearing: (uid: string) => number): Map<string, Reading> {
    return new Map(this.fit.eyes.flatMap((eye) => {
      const reading = this.notice(eye, bearing);
      return reading ? [[eye.uid, reading] as const] : [];
    }));
  }

  /** Values as fine as `grain`, and only those that the sensor has. */
  protected sense(eye: Eye, values: Partial<Record<SenseName, number>>, grain: number): Reading {
    const sense: Partial<Record<SenseName, number>> = {};
    for (const [id, value] of Object.entries(values) as [SenseName, number][]) {
      const own = eye.item.senses?.find((s) => s.id === id);
      if (!own) continue;
      const { min, max } = senseOf(own);
      sense[id] = clamp(Math.round(value / grain) / Math.round(1 / grain), min, max);
    }
    return { sense };
  }

  protected notice(eye: Eye, bearing: (uid: string) => number): Reading | undefined {
    const from = this.eye(eye, bearing);
    switch (eye.kind) {
      case 'sonar':
      case 'beam':
        return this.sense(eye, { centimetres: this.look(from, eye.kind, this.level(eye), coneOf(eye)) / 10 }, 0.1);
      case 'floor':
        return this.sense(eye, { white: this.white(from.x, from.y) }, 1);
      case 'gyro':
        // Its x looks ahead and its y to the left. North is away from the viewer.
        return this.sense(eye, { heading: (((90 - degrees(this.pose.a)) % 360) + 360) % 360, spin: degrees(this.spin), pitch: -degrees(Math.asin(clamp(this.up[0], -1, 1))), roll: degrees(Math.atan2(this.up[1], this.up[2])) }, 0.002);
      case 'flame':
        return this.sense(eye, { flame: 100 * this.shine(from, true) }, 1);
      case 'light':
        return this.lit(eye, this.place.lux + this.shine(from, false));
      case 'colour': {
        const [red, green, blue] = this.paint(from.x, from.y);
        return this.sense(eye, { red, green, blue, lux: LIT }, 1);
      }
    }
  }

  /** What a light sensor makes of so many lux. */
  protected lit(eye: Eye, lux: number): Reading {
    const { varies } = eye.item;
    return varies ? { turned: Math.round(shareAt(varies.steps, lux) * 1e4) / 1e4 } : this.sense(eye, { lux }, lux < 20 ? 0.1 : 1);
  }

  /** The light that the floor sends back at this place. */
  private paint(x: number, y: number): readonly [red: number, green: number, blue: number] {
    if (this.beyond(x, y)) return [0, 0, 0];
    const on = this.place.stripes.filter(({ points, closed, width }) => awayFrom(points, !!closed, x, y) < width / 2).at(-1);
    return on ? (on.look ? COLOURS[on.look] : [LINE, LINE, LINE]) : (this.soil?.at(x, y)?.colour ?? [FLOOR, FLOOR - 2, FLOOR - 6]);
  }

  /** Whether this place is beside a table. */
  protected beyond(x: number, y: number): boolean {
    const [w, h] = this.place.size;
    return !!this.place.open && (x < 0 || y < 0 || x > w || y > h);
  }

  /** How high a distance sensor sits above the floor. */
  protected level(eye?: Eye): number {
    return this.z + this.high + PLATES[this.fit.body].up + (eye?.neck ? 32 : 10);
  }

  /** What a distance sensor looks at: where it is, then the ends of its rays from the right to the left. */
  sees(eye: Eye, bearing: (uid: string) => number, rays: number): Spot[] {
    const kind = eye.kind as 'sonar' | 'beam';
    const from = this.eye(eye, bearing);
    const z = this.level(eye);
    const half = coneOf(eye);
    const ends = this.fan(from, kind, rays, z, half).map((hit, i): Spot => {
      const at = from.a + radians(half) * ((2 * i) / (rays - 1) - 1);
      const far = Math.min(hit?.distance ?? Infinity, half > 1 ? 4000 : 8000);
      return [from.x + Math.cos(at) * far, from.y + Math.sin(at) * far, z];
    });
    return [[from.x, from.y, z], ...ends];
  }

  /** Millimetres to the nearest thing. Infinity when nothing comes back. */
  look(from: Pose, kind: 'sonar' | 'beam', level = this.level(), half: number = CONE[kind]): number {
    return Math.min(...this.fan(from, kind, 7, level, half).map((hit) => (hit && (kind === 'beam' || hit.straight >= ECHO) ? hit.distance : Infinity)));
  }

  /** What stands in the way of a number of rays, from the right to the left edge of what a distance sensor sees. */
  fan({ x, y, a }: Pose, kind: 'sonar' | 'beam', rays: number, level = this.level(), half: number = CONE[kind]): (Hit | undefined)[] {
    // What it notices gets higher and lower with the distance as well: a low box close by lies below that.
    const rise = Math.tan(radians(half));
    const boxes = this.cubes.map((c) => ({ block: blockAt(c), low: c.z, high: c.z + c.cube.size }));
    return Array.from({ length: rays }, (_, i) => {
      const at = a + radians(half) * ((2 * i) / (rays - 1) - 1);
      const [dx, dy] = [Math.cos(at), Math.sin(at)];
      let first: Hit | undefined;
      for (const b of this.blocks) {
        const hit = rayAt(b, x, y, dx, dy);
        if (hit && hit.distance < (first?.distance ?? Infinity)) first = hit;
      }
      for (const { block, low, high } of boxes) {
        const hit = rayAt(block, x, y, dx, dy);
        if (hit && hit.distance < (first?.distance ?? Infinity) && high > level - hit.distance * rise && low < level + hit.distance * rise) first = hit;
      }
      const loose = this.heap?.ray(x, y, dx, dy, (low, high, far) => high > level - far * rise && low < level + far * rise, (b) => rayAt(b, x, y, dx, dy));
      if (loose && loose.distance < (first?.distance ?? Infinity)) first = loose;
      return first;
    });
  }

  /** Percent of its infrared light that a sensor above this place gets back. Colored paint sends back as much of it as the floor. */
  white(x: number, y: number): number {
    if (this.beyond(x, y)) return 0;
    let black = 0;
    for (const { points, closed, width, look } of this.place.stripes) {
      const covers = clamp((width / 2 + SPOT - awayFrom(points, !!closed, x, y)) / (2 * SPOT), 0, 1);
      // What comes later in the list lies on top and hides what is below.
      black = look ? Math.min(black, 1 - covers) : Math.max(black, covers);
    }
    const floor = this.soil?.at(x, y)?.white ?? FLOOR;
    return floor + (LINE - floor) * black;
  }

  /** Lux from the lamps, or how near a flame looks from 0 to 1. */
  private shine({ x, y, a }: Pose, flames: boolean): number {
    let all = 0;
    for (const [i, { at, candela, flame }] of this.place.lamps.entries()) {
      if ((flames && !flame) || this.dark.has(i)) continue;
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

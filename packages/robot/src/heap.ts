import type { Point } from '@coff/catalog';
import type { Free } from '@coff/project';
import { settled } from './chance.ts';
import type { Loose } from './cubes.ts';
import { radians, type Block, type Hit } from './shapes.ts';
import type { Grounds } from './yard.ts';

// Balls, boxes and cans on a floor, seen from above. They slide, roll and push each other. Everything here only adds,
// multiplies, divides and takes square roots, which every computer does in the same way, and it goes on in steps that
// are always as long. So the same start gives the same run everywhere.

/** Seconds of one step. */
export const STEP = 2.5e-3;
/** How often all forces are weighed against each other in a step. */
const ROUNDS = 12;
/** Millimetres a second squared. */
const GRAVITY = 9810;
/** Share of its weight that holds a thing back on the floor: a ball rolls, the others slide. */
export const DRAG = { ball: 0.02, box: 0.35, can: 0.3 } as const;
/** How much of its speed comes back from a wall. */
const BOUNCE = { ball: 0.5, box: 0.1, can: 0.15 } as const;
/** Between two things that rub along each other. */
const RUBS = 0.3;
/** Slower than this nothing bounces. Millimetres a second. */
const SOFT = 60;
/** Grams in a cubic millimetre of the wood that the cubes are made of. */
export const WOOD = 6e-4;

/** Something that can be pushed. Lengths in millimetres, weight in grams. */
interface Lump {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Radians a second. */
  w: number;
  /** Where its own ahead looks. */
  cos: number;
  sin: number;
  /** Half of its sides. A round thing has none, only a radius. Both together are a box with round corners. */
  half: Point;
  round: number;
  /** One through its weight, and one through what it takes to turn it. Zero for what nobody can move. */
  light: number;
  easy: number;
}

/** A thing that rolls or slides, as it is now. */
export interface Thing extends Lump {
  readonly free: Free;
  /** Radians, for the drawing. */
  a: number;
  /** Seconds since it rolled off a table. */
  fell?: number;
}

interface Touch {
  one: Lump;
  two: Lump;
  /** From the first to the second. */
  nx: number;
  ny: number;
  deep: number;
  /** Where they touch, seen from the middle of each. */
  ax: number;
  ay: number;
  bx: number;
  by: number;
  /** The speed at which they should part, and the pushes so far. */
  back: number;
  push: number;
  rub: number;
}

/** What a robot with wheels brings along: its box, its weight, what its wheels want to do and how well they hold. */
export interface Pusher {
  x: number;
  y: number;
  a: number;
  /** Middle of its box ahead of its own middle, half of the sides and the radius of the corners. */
  middle: number;
  half: Point;
  round: number;
  grams: number;
  /** Share of its weight that the wheels can push with. */
  grips: number;
  /** Millimetres from its middle to its wheels. */
  reach: number;
  ahead: number;
  left: number;
  spin: number;
}

/** Without weights it pushes as strongly as it likes: legs, or a hand. */
export type Mover = Pick<Pusher, 'x' | 'y' | 'a' | 'middle' | 'half' | 'round'>;

const inertia = (kind: Free['kind'], size: number, grams: number): number => (kind === 'box' ? (grams * size * size) / 6 : (grams * size * size) / (kind === 'ball' ? 10 : 8));

function thingOf(free: Free): Thing {
  const a = radians(free.turned ?? 0);
  const half = free.size / 2;
  return { free, a, x: free.at[0], y: free.at[1], vx: 0, vy: 0, w: 0, cos: settled(Math.cos(a)), sin: settled(Math.sin(a)), half: free.kind === 'box' ? [half, half] : [0, 0], round: free.kind === 'box' ? 0 : half, light: 1 / free.grams, easy: 1 / inertia(free.kind, free.size, free.grams) };
}

const lumpOf = ({ x, y, w, d, cos, sin }: Block): Lump => ({ x, y, vx: 0, vy: 0, w: 0, cos: settled(cos), sin: settled(sin), half: [w, d], round: 0, light: 0, easy: 0 });

/** Everything on a floor that can be pushed around. */
export class Heap {
  readonly things: Thing[];
  /** Cubes of the place are pushed together with the rest. They can also be lifted, so they are looked at anew in each step. */
  private readonly boxes = new Map<Loose, Lump>();
  private walls: { from: readonly Block[]; lumps: Lump[] } = { from: [], lumps: [] };
  /** Time that was too short for a step. */
  private rest = 0;
  private body: Lump | undefined;
  /** Newtons against the robot along its nose, and whether its wheels turn without moving it. */
  pushes = 0;
  slips = false;
  /** Carpet, ice and the like, which hold what is loose in their own way. */
  soil: Grounds | undefined;

  constructor(free: readonly Free[]) {
    this.things = free.map(thingOf);
  }

  /** Puts a thing somewhere else, as a hand does. */
  put(index: number, [x, y]: Point): void {
    const thing = this.things[index];
    if (!thing) return;
    Object.assign(thing, { x, y, vx: 0, vy: 0, w: 0 });
    delete thing.fell;
  }

  /** Gives a thing a push: millimetres a second. */
  kick(index: number, vx: number, vy: number): void {
    const thing = this.things[index];
    if (thing) [thing.vx, thing.vy] = [settled(vx), settled(vy)];
  }

  /** True while something still moves. */
  get moves(): boolean {
    return this.things.some((t) => t.vx || t.vy || t.w);
  }

  /** Lets so many seconds go by. What its wheels make of it moves the robot, which is given back. */
  run(seconds: number, blocks: readonly Block[], cubes: readonly Loose[], [w, h]: Point, open: boolean, slope: ((x: number, y: number) => Point) | undefined, robot?: Pusher | Mover): { x: number; y: number; a: number } | undefined {
    this.rest += seconds;
    const steps = Math.floor(this.rest / STEP + 1e-6);
    this.rest = Math.max(0, this.rest - steps * STEP);
    if (this.walls.from !== blocks) this.walls = { from: blocks, lumps: blocks.map(lumpOf) };
    const loose = this.take(cubes);
    const drives = robot && 'grams' in robot ? robot : undefined;
    const pose = robot && { x: robot.x, y: robot.y, a: robot.a };
    const body = pose && this.bodyOf(pose, robot, steps * STEP);
    if (!drives) this.pushes = 0;
    for (let i = 0; i < steps; i++) {
      this.step([...this.things.filter((t) => t.fell === undefined), ...loose], slope, body, drives);
      if (drives) {
        // Its own middle lies behind the middle of its box.
        pose!.x += (body!.vx + body!.w * body!.sin * drives.middle) * STEP;
        pose!.y += (body!.vy - body!.w * body!.cos * drives.middle) * STEP;
        pose!.a += body!.w * STEP;
        this.place(body!, pose!, drives.middle);
      }
      for (const t of this.things) {
        if (t.fell !== undefined) t.fell += STEP;
        else if (open && (t.x < 0 || t.y < 0 || t.x > w || t.y > h)) t.fell = 0;
        else if (!open) [t.x, t.y] = [Math.max(0, Math.min(w, t.x)), Math.max(0, Math.min(h, t.y))];
      }
    }
    for (const t of this.things) t.a = Math.atan2(t.sin, t.cos);
    for (const [cube, lump] of this.boxes) [cube.x, cube.y, cube.a] = [lump.x, lump.y, Math.atan2(lump.sin, lump.cos)];
    if (drives && steps) {
      // On its way to a new speed its wheels slide for a moment too. That is over soon and holds nothing back.
      const behind = drives.ahead - body!.vx * body!.cos - body!.vy * body!.sin;
      this.slips = Math.abs(behind) > 3 && Math.abs(this.pushes) > 0.9 * drives.grips * drives.grams * GRAVITY * 1e-6;
    }
    return drives && pose;
  }

  /** The cubes that lie on the floor now. */
  private take(cubes: readonly Loose[]): Lump[] {
    const now = cubes.filter((c) => !c.held && c.z <= 0);
    for (const cube of this.boxes.keys()) if (!now.includes(cube)) this.boxes.delete(cube);
    return now.map((cube) => {
      const { size } = cube.cube;
      const known = this.boxes.get(cube);
      if (known && Math.abs(known.x - cube.x) + Math.abs(known.y - cube.y) < 1e-6) return known;
      const grams = size ** 3 * WOOD;
      const lump: Lump = { x: settled(cube.x), y: settled(cube.y), vx: 0, vy: 0, w: 0, cos: settled(Math.cos(cube.a)), sin: settled(Math.sin(cube.a)), half: [size / 2, size / 2], round: 0, light: 1 / grams, easy: 1 / inertia('box', size, grams) };
      this.boxes.set(cube, lump);
      return lump;
    });
  }

  private place(body: Lump, { x, y, a }: { x: number; y: number; a: number }, middle: number): void {
    [body.cos, body.sin] = [settled(Math.cos(a)), settled(Math.sin(a))];
    [body.x, body.y] = [settled(x) + body.cos * middle, settled(y) + body.sin * middle];
  }

  /** The robot as one of the things. One without weights has gone its way already, and its speed is taken from that. */
  private bodyOf(pose: { x: number; y: number; a: number }, robot: Pusher | Mover, seconds: number): Lump {
    const heavy = 'grams' in robot ? robot.grams : 0;
    const body = this.body ?? { x: robot.x, y: robot.y, vx: 0, vy: 0, w: 0, cos: 1, sin: 0, half: robot.half, round: robot.round, light: 0, easy: 0 };
    const before = { x: body.x, y: body.y };
    [body.light, body.easy] = heavy ? [1 / heavy, 12 / (heavy * ((2 * robot.half[0]) ** 2 + (2 * robot.half[1]) ** 2))] : [0, 0];
    this.place(body, pose, robot.middle);
    if (!heavy) {
      const [vx, vy] = seconds && this.body ? [(body.x - before.x) / seconds, (body.y - before.y) / seconds] : [0, 0];
      // Somebody put it somewhere else: that is no push.
      [body.vx, body.vy] = vx * vx + vy * vy < 9e6 ? [vx, vy] : [0, 0];
    }
    return (this.body = body);
  }

  /** The robot stands somewhere else, or it stopped. */
  forget(): void {
    this.body = undefined;
    this.pushes = 0;
    this.slips = false;
  }

  private step(all: readonly Lump[], slope: ((x: number, y: number) => Point) | undefined, body: Lump | undefined, drives: Pusher | undefined): void {
    const holds: { lump: Lump; vx: number; vy: number; w: number; most: number; turns: number; px: number; py: number; pw: number }[] = [];
    for (const lump of all) {
      const kind = 'free' in lump ? (lump as Thing).free.kind : 'box';
      if (slope) {
        // A ball turns as it rolls, so it gets only 5/7 of the speed of something that slides without a hold.
        const [sx, sy] = slope(lump.x, lump.y);
        const pulls = GRAVITY * STEP * (kind === 'ball' ? 5 / 7 : 1);
        lump.vx -= settled(sx) * pulls;
        lump.vy -= settled(sy) * pulls;
      }
      if (!lump.vx && !lump.vy && !lump.w && !this.near(lump, all, body)) continue;
      const most = ((this.soil?.slows(kind, DRAG[kind], lump.x, lump.y) ?? DRAG[kind]) * GRAVITY * STEP) / lump.light;
      holds.push({ lump, vx: 0, vy: 0, w: 0, most, turns: most * (lump.round || lump.half[0]) * 0.7, px: 0, py: 0, pw: 0 });
    }
    if (drives) {
      // The middle of its box lies a little ahead of its own middle.
      const [vx, vy] = [drives.ahead * body!.cos - (drives.left + drives.spin * drives.middle) * body!.sin, drives.ahead * body!.sin + (drives.left + drives.spin * drives.middle) * body!.cos];
      const most = (drives.grips * GRAVITY * STEP) / body!.light;
      holds.push({ lump: body!, vx, vy, w: drives.spin, most, turns: most * drives.reach, px: 0, py: 0, pw: 0 });
    }
    const touches: Touch[] = [];
    all.forEach((one, i) => {
      for (const two of this.walls.lumps) touch(one, two, touches);
      for (let k = i + 1; k < all.length; k++) touch(one, all[k]!, touches);
      if (body) touch(one, body, touches);
    });
    for (let round = 0; round < ROUNDS; round++) {
      for (const h of holds) {
        const { lump } = h;
        let [px, py] = [h.px + (h.vx - lump.vx) / lump.light, h.py + (h.vy - lump.vy) / lump.light];
        const long = Math.sqrt(px * px + py * py);
        if (long > h.most) [px, py] = [(px * h.most) / long, (py * h.most) / long];
        lump.vx += (px - h.px) * lump.light;
        lump.vy += (py - h.py) * lump.light;
        const pw = Math.max(-h.turns, Math.min(h.turns, h.pw + (h.w - lump.w) / lump.easy));
        lump.w += (pw - h.pw) * lump.easy;
        [h.px, h.py, h.pw] = [px, py, pw];
      }
      for (const t of touches) solve(t);
    }
    for (const lump of all) {
      lump.x += lump.vx * STEP;
      lump.y += lump.vy * STEP;
      if (lump.w) {
        const [cos, sin] = [lump.cos - lump.sin * lump.w * STEP, lump.sin + lump.cos * lump.w * STEP];
        const long = Math.sqrt(cos * cos + sin * sin);
        [lump.cos, lump.sin] = [cos / long, sin / long];
      }
      // So slow that it stands.
      if (lump.vx * lump.vx + lump.vy * lump.vy < 0.25) lump.vx = lump.vy = 0;
      if (Math.abs(lump.w) < 0.01) lump.w = 0;
    }
    if (drives) {
      let against = 0;
      for (const t of touches) if (t.two === body) against -= t.push * (t.nx * body!.cos + t.ny * body!.sin) + t.rub * (t.nx * body!.sin - t.ny * body!.cos);
      // The pushes come in jolts, a motor feels what is left of them after some hundredths of a second.
      this.pushes += ((against / STEP) * 1e-6 - this.pushes) * (STEP / 0.03);
    }
  }

  /** Whether something is so close that it has to be looked at although it stands still. */
  private near(lump: Lump, all: readonly Lump[], body: Lump | undefined): boolean {
    const size = (l: Lump) => l.round + l.half[0] + l.half[1];
    return [...all, ...(body ? [body] : [])].some((o) => o !== lump && (o.vx !== 0 || o.vy !== 0 || o === body) && (o.x - lump.x) ** 2 + (o.y - lump.y) ** 2 < (size(o) + size(lump) + 10) ** 2);
  }

  /** What a ray meets first. */
  ray(x: number, y: number, dx: number, dy: number, seen: (low: number, high: number, distance: number) => boolean, box: (b: Block) => Hit | undefined): Hit | undefined {
    let first: Hit | undefined;
    for (const t of this.things) {
      if (t.fell !== undefined) continue;
      const hit = t.free.kind === 'box' ? box({ x: t.x, y: t.y, w: t.half[0], d: t.half[1], cos: t.cos, sin: t.sin }) : rayRound(t.x, t.y, t.round, x, y, dx, dy);
      if (hit && hit.distance < (first?.distance ?? Infinity) && seen(0, t.free.kind === 'ball' ? t.free.size : t.free.tall, hit.distance)) first = hit;
    }
    return first;
  }
}

/** Where a ray meets something round. */
export function rayRound(cx: number, cy: number, radius: number, x: number, y: number, dx: number, dy: number): Hit | undefined {
  const [ox, oy] = [cx - x, cy - y];
  const along = ox * dx + oy * dy;
  const aside = ox * ox + oy * oy - along * along;
  if (aside > radius * radius || along < -radius) return undefined;
  const half = Math.sqrt(radius * radius - aside);
  if (along + half < 0) return undefined;
  return { distance: Math.max(0, along - half), straight: half / radius };
}

/** Finds out where two things touch. */
function touch(one: Lump, two: Lump, all: Touch[]): void {
  const [dx, dy] = [two.x - one.x, two.y - one.y];
  const size = one.round + one.half[0] + one.half[1] + two.round + two.half[0] + two.half[1];
  if (dx * dx + dy * dy > size * size) return;
  const [square, other] = [!!one.half[0], !!two.half[0]];
  if (!square && !other) {
    const away = Math.sqrt(dx * dx + dy * dy);
    const deep = one.round + two.round - away;
    if (deep > 0) add(all, one, two, away ? dx / away : 1, away ? dy / away : 0, deep, one.x + (away ? dx / away : 1) * one.round, one.y + (away ? dy / away : 0) * one.round);
    return;
  }
  if (square && other) return boxes(one, two, all);
  // Something round against a box.
  const [box, ball] = square ? [one, two] : [two, one];
  const hit = reach(box, ball.x, ball.y, ball.round);
  if (!hit) return;
  const sign = square ? 1 : -1;
  add(all, one, two, hit.nx * sign, hit.ny * sign, hit.deep, ball.x - hit.nx * ball.round, ball.y - hit.ny * ball.round);
}

/** How deep something round is in a box with round corners, and the way out of the box. */
function reach(box: Lump, x: number, y: number, round: number): { nx: number; ny: number; deep: number } | undefined {
  const [ox, oy] = [x - box.x, y - box.y];
  const [px, py] = [ox * box.cos + oy * box.sin, oy * box.cos - ox * box.sin];
  const [w, d] = box.half;
  const [cx, cy] = [Math.max(-w, Math.min(w, px)), Math.max(-d, Math.min(d, py))];
  const away = Math.sqrt((px - cx) ** 2 + (py - cy) ** 2);
  const most = round + box.round;
  if (away >= most) return undefined;
  let [nx, ny, deep] = [(px - cx) / away, (py - cy) / away, most - away];
  if (away < 1e-6) {
    const [sx, sy] = [w - Math.abs(px), d - Math.abs(py)];
    [nx, ny, deep] = sx < sy ? [px < 0 ? -1 : 1, 0, sx + most] : [0, py < 0 ? -1 : 1, sy + most];
  }
  return { nx: nx * box.cos - ny * box.sin, ny: nx * box.sin + ny * box.cos, deep };
}

/** The corners of a box, without what is round about them. */
const cornersOf = ({ x, y, cos, sin, half: [w, d] }: Lump): Point[] => ([[w, d], [-w, d], [-w, -d], [w, -d]] as const).map(([u, v]) => [x + u * cos - v * sin, y + u * sin + v * cos]);

/** Two boxes touch over the side on which they are the least deep in each other, with the corners that lie behind it. */
function boxes(one: Lump, two: Lump, all: Touch[]): void {
  let best: { nx: number; ny: number; deep: number } | undefined;
  for (const box of [one, two])
    for (const [ux, uy] of [[box.cos, box.sin], [-box.sin, box.cos]] as const) {
      const long = (l: Lump) => l.half[0] * Math.abs(l.cos * ux + l.sin * uy) + l.half[1] * Math.abs(l.cos * uy - l.sin * ux) + l.round;
      const apart = (two.x - one.x) * ux + (two.y - one.y) * uy;
      const deep = long(one) + long(two) - Math.abs(apart);
      if (deep <= 0) return;
      if (!best || deep < best.deep - 1e-3) best = { nx: apart < 0 ? -ux : ux, ny: apart < 0 ? -uy : uy, deep };
    }
  const { nx, ny, deep } = best!;
  // Corners of each that are in the other one or close to it.
  const found: { x: number; y: number; deep: number }[] = [];
  for (const [mine, its, sign] of [[one, two, 1], [two, one, -1]] as const)
    for (const [x, y] of cornersOf(mine)) {
      const hit = reach(its, x, y, mine.round + 0.5);
      if (hit && hit.nx * nx * sign + hit.ny * ny * sign < 0) found.push({ x: x + nx * sign * mine.round, y: y + ny * sign * mine.round, deep: Math.min(deep, hit.deep - 0.5) });
    }
  if (!found.length) return add(all, one, two, nx, ny, deep, (one.x + two.x) / 2, (one.y + two.y) / 2);
  // The two that lie furthest apart along the side hold it straight.
  const along = (p: { x: number; y: number }) => p.y * nx - p.x * ny;
  found.sort((a, b) => along(a) - along(b));
  for (const p of found.length > 1 ? [found[0]!, found.at(-1)!] : found) add(all, one, two, nx, ny, Math.max(0, p.deep), p.x, p.y);
}

function add(all: Touch[], one: Lump, two: Lump, nx: number, ny: number, deep: number, x: number, y: number): void {
  const t: Touch = { one, two, nx, ny, deep, ax: x - one.x, ay: y - one.y, bx: x - two.x, by: y - two.y, back: 0, push: 0, rub: 0 };
  const into = -apart(t)[0];
  const bounce = Math.max(...[one, two].map((l) => ('free' in l ? BOUNCE[(l as Thing).free.kind] : 0)));
  // What is too deep is pushed out again a little in each step.
  t.back = Math.max(into > SOFT ? into * bounce : 0, Math.min(200, (0.2 * Math.max(0, deep - 0.2)) / STEP));
  all.push(t);
}

/** How fast they part: along the way out, and along the side. */
function apart({ one, two, nx, ny, ax, ay, bx, by }: Touch): Point {
  const [vx, vy] = [two.vx - two.w * by - one.vx + one.w * ay, two.vy + two.w * bx - one.vy - one.w * ax];
  return [vx * nx + vy * ny, vy * nx - vx * ny];
}

function solve(t: Touch): void {
  const { one, two, nx, ny, ax, ay, bx, by } = t;
  const shove = (x: number, y: number) => {
    one.vx -= x * one.light;
    one.vy -= y * one.light;
    one.w -= (ax * y - ay * x) * one.easy;
    two.vx += x * two.light;
    two.vy += y * two.light;
    two.w += (bx * y - by * x) * two.easy;
  };
  const weight = (x: number, y: number) => one.light + two.light + (ax * y - ay * x) ** 2 * one.easy + (bx * y - by * x) ** 2 * two.easy;
  const push = Math.max(0, t.push + (t.back - apart(t)[0]) / weight(nx, ny));
  shove(nx * (push - t.push), ny * (push - t.push));
  t.push = push;
  const most = RUBS * push;
  const rub = Math.max(-most, Math.min(most, t.rub - apart(t)[1] / weight(-ny, nx)));
  shove(-ny * (rub - t.rub), nx * (rub - t.rub));
  t.rub = rub;
}

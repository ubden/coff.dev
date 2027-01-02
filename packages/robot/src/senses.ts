import { senseOf, type SenseName } from '@coff/catalog';
import type { FindKind } from '@coff/project';
import type { Feeler } from './feelers.ts';
import { ROLLS, STAYS } from './fit.ts';
import { clamp, type Pose, type Reading, type Robot } from './robot.ts';
import { hullOf, Rover } from './rover.ts';
import { shareOfWarmth } from './scenes/hire.ts';
import { holdsWater } from './scenes/physics.ts';
import { blockAt } from './cubes.ts';
import { degrees, inside, overlap, radians, rayAt, type Block } from './shapes.ts';
import { PUDDLE } from './yard.ts';

// What the parts of a robot feel on its floor besides what its eyes see. A place only tells what it has something
// for: without a flame or a heater the warmth stays as the person sets it, and so on. How the robot stands is always told.

/** Degrees and percent of water in the air of every room. */
const AIR = { celsius: 22, humidity: 45 } as const;
/** Watts that a candle and a small heater send out, and how many of them a part gives back to the air for each degree and square metre. */
const WATTS = { flame: 20, heater: 450 } as const;
const GIVES = 10;
/** What they look like to a sensor that feels warmth from afar: millimetres and degrees. */
const GLOWS = { flame: { size: 25, celsius: 400 }, heater: { size: 160, celsius: 110 } } as const;
/** Half of the angle that such a sensor looks at, and one that notices people. */
const LOOKS = 45;
const NOTICES = { half: 55, far: 3000 } as const;
/** Parts of gas in a million parts of clean air, and at the leak. It gets less with the distance as it spreads to all sides. */
const GAS = { air: 100, leak: 10_000, near: 60 } as const;
/** Seconds after which a part has gone two thirds of the way to what is around it. */
const LAG = { celsius: 6, gas: 3 } as const;
/** Decibels: a quiet room, a loudspeaker 10 cm away, the robot's own motors, and what a wall takes away. */
const NOISE = { room: 35, speaker: 88, motors: 55, wall: 10 } as const;
/** Millimetres at which a card reader below the robot finds a card. Its maker names up to 50. */
const CARD = 45;
/** Millitesla above the middle of a magnet on the floor, and the radius of its field. A reed contact closes at the last one. */
const MAGNET = { most: 60, wide: 15, closes: 3 } as const;
/** Seconds that a bump shakes it, and millimetres that a lever stands out. */
const SHAKES = 0.15;
const LEVER = 9;
/** How finely a value is told, or the circuit would never rest. */
const GRAIN: Partial<Record<SenseName, number>> = { celsius: 0.1, tip: 0.5, target: 0.5, humidity: 1, field: 0.5, roll: 0.2, pitch: 0.2 };

/** Percent on the slider for sound. */
const percentOf = (decibels: number): number => (decibels - 32) / 0.65;

interface Felt {
  celsius?: number;
  gas?: number;
}

export class Senses {
  private readonly robot: Robot;
  private readonly feelers: readonly Feeler[];
  /** What parts feel that take their time. */
  private readonly slow = new Map<string, Felt>();

  constructor(robot: Robot, earlier?: Senses) {
    this.robot = robot;
    this.feelers = robot.fit.feelers ?? [];
    for (const f of this.feelers) {
      const known = earlier?.slow.get(f.uid);
      if (known) this.slow.set(f.uid, known);
    }
  }

  /** What the place has for a sense. Without it the person decides. */
  private has(kind: FindKind | 'flame'): boolean {
    const { lamps, finds = [] } = this.robot.place;
    return kind === 'flame' ? lamps.some((l) => l.flame) : finds.some((f) => f.kind === kind);
  }

  private spots(kind: FindKind): { x: number; y: number }[] {
    return (this.robot.place.finds ?? []).filter((f) => f.kind === kind).map(({ at: [x, y] }) => ({ x, y }));
  }

  /** All that gives off warmth. */
  private fires(): { x: number; y: number; kind: 'flame' | 'heater' }[] {
    const { lamps } = this.robot.place;
    return [...lamps.flatMap(({ at: [x, y], flame }, i) => (flame && !this.robot.dark.has(i) ? [{ x, y, kind: 'flame' as const }] : [])), ...this.spots('heater').map((s) => ({ ...s, kind: 'heater' as const }))];
  }

  private hidden(from: Pose, x: number, y: number): boolean {
    const [dx, dy] = [x - from.x, y - from.y];
    const away = Math.hypot(dx, dy) || 1;
    return this.robot.obstacles.some((b) => !holds(b, x, y) && (rayAt(b, from.x, from.y, dx / away, dy / away)?.distance ?? Infinity) < away - 1);
  }

  /** Lets what is slow go on. */
  run(seconds: number): void {
    const [warm, gas] = [this.has('flame') || this.has('heater'), this.has('gas')];
    if (!warm && !gas) return void this.slow.clear();
    for (const f of this.feelers) {
      const from = this.where(f);
      const was = this.slow.get(f.uid) ?? {};
      const next: Felt = {};
      if (warm && f.senses.some((s) => s === 'celsius' || s === 'tip' || s === 'humidity')) next.celsius = nearer(was.celsius ?? AIR.celsius, this.warmth(from), seconds / LAG.celsius);
      if (gas && f.senses.includes('gas')) next.gas = nearer(was.gas ?? GAS.air, this.gas(from), seconds / LAG.gas);
      this.slow.set(f.uid, next);
    }
  }

  private where({ at: [u, v], turned }: Feeler): Pose {
    const { x, y, a } = this.robot.pose;
    const [cos, sin] = [Math.cos(a), Math.sin(a)];
    return { x: x + u * cos - v * sin, y: y + u * sin + v * cos, a: a + radians(turned) };
  }

  /** A part in the glow of something hot gets warmer until it gives as much back to the air. */
  private warmth(from: Pose): number {
    return this.fires().reduce<number>((sum, { x, y, kind }) => {
      const away = Math.max(0.08, Math.hypot(x - from.x, y - from.y) / 1000);
      return this.hidden(from, x, y) ? sum : sum + WATTS[kind] / (4 * Math.PI * away ** 2 * GIVES);
    }, AIR.celsius);
  }

  private gas(from: Pose): number {
    return this.spots('gas').reduce<number>((sum, { x, y }) => sum + (GAS.leak * GAS.near) / (GAS.near + Math.hypot(x - from.x, y - from.y)), GAS.air);
  }

  /** What fills a part of its view counts by that part. */
  private glow(from: Pose): number {
    return this.fires().reduce<number>((sum, { x, y, kind }) => {
      const [dx, dy] = [x - from.x, y - from.y];
      const away = Math.hypot(dx, dy) || 1;
      if ((dx * Math.cos(from.a) + dy * Math.sin(from.a)) / away < Math.cos(radians(LOOKS)) || this.hidden(from, x, y)) return sum;
      const { size, celsius } = GLOWS[kind];
      return sum + (celsius - AIR.celsius) * Math.min(1, (size / (2 * away * Math.tan(radians(LOOKS)))) ** 2);
    }, AIR.celsius);
  }

  private sound(from: Pose): number {
    const { pace, spin, drift } = this.robot;
    const heard = this.spots('speaker').map(({ x, y }) => NOISE.speaker - 20 * Math.log10(Math.max(50, Math.hypot(x - from.x, y - from.y)) / 100) - (this.hidden(from, x, y) ? NOISE.wall : 0));
    if (Math.abs(pace) + Math.abs(drift) > 5 || Math.abs(spin) > 0.05) heard.push(NOISE.motors);
    return 10 * Math.log10([NOISE.room, ...heard].reduce((sum, db) => sum + 10 ** (db / 10), 0));
  }

  private field(from: Pose): number {
    return this.spots('magnet').reduce((sum, { x, y }) => sum + MAGNET.most / (1 + (Math.hypot(x - from.x, y - from.y) / MAGNET.wide) ** 2) ** 1.5, 0);
  }

  /** A sensor for movement sees warm things pass. On a robot that drives everything passes, so it only helps while it stands still. */
  private passes(from: Pose): boolean {
    const { pace, spin, drift, aims } = this.robot;
    if (Math.abs(pace) + Math.abs(drift) > 20 || Math.abs(spin) > 0.1) return true;
    return aims.some((aim) => {
      if (!aim.target.to || aim.hit) return false;
      const [dx, dy] = [aim.x - from.x, aim.y - from.y];
      const away = Math.hypot(dx, dy) || 1;
      return away < NOTICES.far && (dx * Math.cos(from.a) + dy * Math.sin(from.a)) / away > Math.cos(radians(NOTICES.half));
    });
  }

  /** Whether the lever of a switch in front is pushed in. */
  private pushed({ covers = [1, -1] }: Feeler): boolean {
    const { robot } = this;
    if (!ROLLS.has(robot.fit.body)) return false;
    const { front, round } = hullOf(robot.fit);
    const { x, y, a } = robot.pose;
    const [cos, sin] = [Math.cos(a), Math.sin(a)];
    const blocks: Block[] = [...robot.obstacles, ...robot.cubes.filter((c) => !c.held).map(blockAt)];
    const things = robot.heap?.things.filter((t) => t.fell === undefined) ?? [];
    return [0.1, 0.5, 0.9].some((share) => {
      const v = round * (covers[0] + (covers[1] - covers[0]) * share) * 0.95;
      // Its front is round at the corners, and the lever goes along with that.
      const u = front - round + Math.sqrt(Math.max(0, round ** 2 - v ** 2)) + LEVER / 2;
      const [px, py] = [x + u * cos - v * sin, y + u * sin + v * cos];
      return blocks.some((b) => overlap(b, px, py, LEVER / 2)) || things.some((t) => Math.hypot(t.x - px, t.y - py) < t.free.size / 2 + LEVER / 2);
    });
  }

  /** What the parts feel now. What is not in the list is as the person sets it. */
  readings(): Map<string, Reading> {
    const all = new Map<string, Reading>();
    for (const f of this.feelers) {
      const from = this.where(f);
      if (f.closes) {
        if (f.closes.by === 'magnet' ? !this.has('magnet') : !ROLLS.has(this.robot.fit.body)) continue;
        const closed = f.closes.by === 'magnet' ? this.field(from) >= MAGNET.closes : this.pushed(f);
        all.set(f.uid, f.senses.length ? { sense: { touch: closed ? 1 : 0 } } : { closed: closed ? [f.closes.contact] : [] });
        continue;
      }
      const felt = this.felt(f, from);
      if (f.warm) {
        if (felt.celsius !== undefined) all.set(f.uid, { turned: Math.round(shareOfWarmth(f.item.varies!.steps, felt.celsius) * 1e4) / 1e4 });
        continue;
      }
      const sense: Partial<Record<SenseName, number>> = {};
      for (const own of f.item.senses ?? []) {
        const value = felt[own.id];
        if (value === undefined || !f.senses.includes(own.id)) continue;
        const { min, max } = senseOf(own);
        const grain = GRAIN[own.id] ?? (own.id === 'gas' ? 10 ** (Math.floor(Math.log10(Math.max(1, value))) - 1) : 1);
        sense[own.id] = clamp(Math.round(Math.round(value / grain) * grain * 1e3) / 1e3 + 0, min, max);
      }
      if (Object.keys(sense).length) all.set(f.uid, { sense });
    }
    return all;
  }

  private felt(f: Feeler, from: Pose): Partial<Record<SenseName, number>> {
    const { robot } = this;
    const { up, time, place } = robot;
    const { celsius, gas } = this.slow.get(f.uid) ?? {};
    const warm = this.has('flame') || this.has('heater');
    const ground = place.areas?.length ? (robot.soil!.kind(from.x, from.y) ?? 'floor') : undefined;
    return {
      ...(warm && { celsius: celsius ?? AIR.celsius, tip: celsius ?? AIR.celsius, humidity: (AIR.humidity * holdsWater(AIR.celsius)) / holdsWater(celsius ?? AIR.celsius), target: this.glow(from) }),
      ...(this.has('gas') && { gas: gas ?? GAS.air }),
      ...(this.has('speaker') && { loudness: percentOf(this.sound(from)) }),
      ...(this.has('card') && { card: this.spots('card').some(({ x, y }) => Math.hypot(x - from.x, y - from.y) < CARD) ? 1 : 0 }),
      ...(this.has('magnet') && { field: this.field(from) }),
      ...(place.areas?.some((a) => a.kind === 'water') && { water: ground === 'water' ? PUDDLE : 0 }),
      ...(ground && { moisture: ground === 'water' ? 100 : ground === 'grass' ? 40 : ground === 'sand' ? 8 : 0 }),
      ...(!STAYS.has(robot.fit.body) && { pitch: -degrees(Math.asin(clamp(up[0], -1, 1))), roll: degrees(Math.atan2(up[1], up[2])) }),
      // These two only ever add something to what the person does.
      ...(this.passes(from) && { motion: 1 }),
      ...(time - robot.bumped < SHAKES && { shaking: 1 }),
      ...(robot instanceof Rover && robot.falls && time - robot.falls.since < 0.25 && { falling: 1 }),
    };
  }
}

/** Whether this is the thing itself that stands there. */
const holds = (b: Block, x: number, y: number): boolean => {
  const [u, v] = inside(b, x, y);
  return Math.abs(u) <= b.w && Math.abs(v) <= b.d;
};
const nearer = (now: number, goal: number, share: number): number => now + (goal - now) * (1 - Math.exp(-share));

import type { Point } from '@coff/catalog';
import { readFree, readMotion, readOwnRobot, readWorld, type Free, type Motion, type OwnRobot, type OwnWorld } from './motion.ts';
import { readYard, type Yard } from './yard.ts';

/**
 * The floor of a robot. Everything is in millimetres: x to the right, y away from the viewer.
 * Angles are degrees to the left, 0 looks along x.
 */
export interface Box {
  at: Point;
  /** Along its own x and y. */
  size: Point;
  turned?: number;
}

export const WALL_LOOKS = ['wall', 'wood', 'red', 'blue', 'green'] as const;

export interface Wall extends Box {
  tall: number;
  look: (typeof WALL_LOOKS)[number];
}

/** A line on the light floor. It is black unless it has a color. */
export interface Stripe {
  points: readonly Point[];
  closed?: true;
  width: number;
  look?: (typeof WALL_LOOKS)[number];
}

export interface Lamp {
  at: Point;
  /** Candela, which is lux at a distance of one metre. */
  candela: number;
  /** An open flame. */
  flame?: true;
}

/** Something small and light that a robot can push, take and carry. */
export interface Cube {
  at: Point;
  size: number;
  turned?: number;
  look: (typeof WALL_LOOKS)[number];
}

/** A square on the floor where something belongs. */
export interface Goal {
  at: Point;
  size: number;
  /** Only something of this color belongs there. */
  look?: (typeof WALL_LOOKS)[number];
  /** The other way round: a circle, so wide, in which nothing may stay. */
  out?: true;
}

/** A round hill, or a hollow when `tall` is below zero. */
export interface Hill {
  at: Point;
  radius: number;
  tall: number;
}

/** Something to aim at: it turns its face to who aims and falls over when it is hit. */
export interface Target {
  at: Point;
  /** How wide it is. */
  size: number;
  tall: number;
  look: (typeof WALL_LOOKS)[number];
  /** It goes from `at` to here and back in so many seconds. */
  to?: Point;
  seconds?: number;
}

/** What stands on the floor. */
export interface Things extends Yard {
  walls: readonly Wall[];
  stripes: readonly Stripe[];
  lamps: readonly Lamp[];
  cubes?: readonly Cube[];
  goals?: readonly Goal[];
  hills?: readonly Hill[];
  targets?: readonly Target[];
  /** Balls, boxes and cans that roll and slide. */
  free?: readonly Free[];
}

/** Where a motor or a sensor sits, seen from the middle between the wheels: forward, to the left, degrees to the left. */
export interface Seat {
  at?: Point;
  turned?: number;
  /** A motor that was put in the other way round. */
  flipped?: true;
}

/** What a circuit that drives needs on top of its wires. */
export interface Drive {
  /** Name of a ready place. */
  place: string;
  /** Where the robot starts, when it was moved. */
  start?: readonly [x: number, y: number, turned: number];
  /** What the person put on the floor in place of what was there. */
  things?: Things;
  seats?: Record<string, Seat>;
  /** Which robot it is when the same motors could be several: tracks instead of wheels, two legs instead of an arm. */
  build?: string;
  /** What makes it more like a real one: a load, batteries that get empty, noise. */
  motion?: Motion;
  /** A body of one's own, and a world of one's own. */
  own?: OwnRobot;
  world?: OwnWorld;
}

/** Reads what somebody else may have written. Throws when it is something else. */
export function readDrive(data: unknown): Drive {
  const fail = (): never => {
    throw new Error('structure');
  };
  const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : fail());
  const number = (v: unknown, most = 1e5): number => (typeof v === 'number' && Math.abs(v) <= most ? v : fail());
  const list = (v: unknown): unknown[] => (Array.isArray(v) && v.length <= 2000 ? v : fail());
  const point = (v: unknown): Point => {
    const l = list(v);
    return l.length === 2 ? [number(l[0]), number(l[1])] : fail();
  };
  const paint = (v: unknown) => {
    const look = WALL_LOOKS.find((l) => l === v);
    return look && { look };
  };
  const { place, start, things, seats, build, motion, own, world } = record(data);
  const drive: Drive = { place: typeof place === 'string' ? place : fail() };
  if (start !== undefined) {
    const l = list(start);
    drive.start = [number(l[0]), number(l[1]), number(l[2])];
  }
  if (things !== undefined) {
    const t = record(things);
    // Who writes a file by hand names only what stands there.
    drive.things = {
      walls: list(t.walls ?? []).map((w) => {
        const { at, size, turned, tall, look } = record(w);
        return { at: point(at), size: point(size), tall: number(tall), look: WALL_LOOKS.find((l) => l === look) ?? 'wall', ...(turned !== undefined && { turned: number(turned) }) };
      }),
      stripes: list(t.stripes ?? []).map((s) => {
        const { points, closed, width, look } = record(s);
        return { points: list(points).map(point), width: number(width), ...(closed === true && { closed }), ...paint(look) };
      }),
      lamps: list(t.lamps ?? []).map((l) => {
        const { at, candela, flame } = record(l);
        return { at: point(at), candela: number(candela), ...(flame === true && { flame }) };
      }),
      ...(t.cubes !== undefined && {
        cubes: list(t.cubes).map((c) => {
          const { at, size, turned, look } = record(c);
          return { at: point(at), size: number(size), look: WALL_LOOKS.find((l) => l === look) ?? 'red', ...(turned !== undefined && { turned: number(turned) }) };
        }),
      }),
      ...(t.goals !== undefined && {
        goals: list(t.goals).map((g) => {
          const { at, size, look, out } = record(g);
          return { at: point(at), size: number(size), ...paint(look), ...(out === true && { out }) };
        }),
      }),
      ...(t.hills !== undefined && { hills: list(t.hills).map((h) => ({ at: point(record(h).at), radius: number(record(h).radius), tall: number(record(h).tall) })) }),
      ...(t.targets !== undefined && {
        targets: list(t.targets).map((g) => {
          const { at, size, tall, look, to, seconds } = record(g);
          return { at: point(at), size: number(size), tall: number(tall), look: WALL_LOOKS.find((l) => l === look) ?? 'red', ...(to !== undefined && { to: point(to) }), ...(seconds !== undefined && { seconds: Math.max(1, number(seconds)) }) };
        }),
      }),
      ...(t.free !== undefined && { free: readFree(t.free) }),
      ...readYard(t),
    };
  }
  if (build !== undefined) drive.build = typeof build === 'string' ? build : fail();
  if (motion !== undefined) drive.motion = readMotion(motion);
  if (own !== undefined) drive.own = readOwnRobot(own);
  if (world !== undefined) drive.world = readWorld(world);
  if (seats !== undefined)
    drive.seats = Object.fromEntries(
      Object.entries(record(seats)).map(([uid, seat]) => {
        const { at, turned, flipped } = record(seat);
        return [uid, { ...(at !== undefined && { at: point(at) }), ...(turned !== undefined && { turned: number(turned) }), ...(flipped === true && { flipped }) }];
      }),
    );
  return drive;
}

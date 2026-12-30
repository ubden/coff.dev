import type { Point } from '@coff/catalog';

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

/** A black line on the light floor. */
export interface Stripe {
  points: readonly Point[];
  closed?: true;
  width: number;
}

export interface Lamp {
  at: Point;
  /** Candela, which is lux at a distance of one metre. */
  candela: number;
  /** An open flame. */
  flame?: true;
}

/** What stands on the floor. */
export interface Things {
  walls: readonly Wall[];
  stripes: readonly Stripe[];
  lamps: readonly Lamp[];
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
  const { place, start, things, seats } = record(data);
  const drive: Drive = { place: typeof place === 'string' ? place : fail() };
  if (start !== undefined) {
    const l = list(start);
    drive.start = [number(l[0]), number(l[1]), number(l[2])];
  }
  if (things !== undefined) {
    const t = record(things);
    drive.things = {
      walls: list(t.walls).map((w) => {
        const { at, size, turned, tall, look } = record(w);
        return { at: point(at), size: point(size), tall: number(tall), look: WALL_LOOKS.find((l) => l === look) ?? 'wall', ...(turned !== undefined && { turned: number(turned) }) };
      }),
      stripes: list(t.stripes).map((s) => {
        const { points, closed, width } = record(s);
        return { points: list(points).map(point), width: number(width), ...(closed === true && { closed }) };
      }),
      lamps: list(t.lamps).map((l) => {
        const { at, candela, flame } = record(l);
        return { at: point(at), candela: number(candela), ...(flame === true && { flame }) };
      }),
    };
  }
  if (seats !== undefined)
    drive.seats = Object.fromEntries(
      Object.entries(record(seats)).map(([uid, seat]) => {
        const { at, turned, flipped } = record(seat);
        return [uid, { ...(at !== undefined && { at: point(at) }), ...(turned !== undefined && { turned: number(turned) }), ...(flipped === true && { flipped }) }];
      }),
    );
  return drive;
}

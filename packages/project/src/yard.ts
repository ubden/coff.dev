import type { Point } from '@coff/catalog';

// What the floor of a robot can have besides walls, lines and lamps: pieces with another ground, ramps, and
// things that only some sensors notice. It may come from anywhere, so the reader looks at everything twice.

export const GROUNDS = ['carpet', 'grass', 'sand', 'ice', 'water'] as const;
export type GroundKind = (typeof GROUNDS)[number];

/** A piece of the floor with another ground. What comes later in the list lies on top. */
export interface Area {
  kind: GroundKind;
  /** Its corners. */
  points: readonly Point[];
}

/** Up, flat and down again along its own x, with a rail on both sides. */
export interface Ramp {
  at: Point;
  size: Point;
  turned?: number;
  /** Height of its flat top. */
  tall: number;
}

export const FINDS = ['gas', 'heater', 'speaker', 'card', 'magnet'] as const;
export type FindKind = (typeof FINDS)[number];

/** Something that a sensor of its own kind notices: a leak of gas, a heater, a loudspeaker, a card or a magnet on the floor. */
export interface Find {
  kind: FindKind;
  at: Point;
  turned?: number;
}

export interface Yard {
  areas?: readonly Area[];
  ramps?: readonly Ramp[];
  finds?: readonly Find[];
}

/** More than this nobody puts on a floor by hand. */
export const YARD_ROOM = { areas: 60, corners: 400, ramps: 30, finds: 60 } as const;

export function readYard(data: Record<string, unknown>): Yard {
  const fail = (): never => {
    throw new Error('structure');
  };
  const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : fail());
  const number = (v: unknown, low = -1e5, high = 1e5): number => (typeof v === 'number' && v >= low && v <= high ? v : fail());
  const list = (v: unknown, most: number): unknown[] => (Array.isArray(v) && v.length <= most ? v : fail());
  const point = (v: unknown, low = -1e5): Point => {
    const l = list(v, 2);
    return [number(l[0], low), number(l[1], low)];
  };
  const { areas, ramps, finds } = data;
  return {
    ...(areas !== undefined && {
      areas: list(areas, YARD_ROOM.areas).map((a) => {
        const { kind, points } = record(a);
        const corners = list(points, YARD_ROOM.corners).map((p) => point(p));
        return { kind: GROUNDS.find((k) => k === kind) ?? fail(), points: corners.length > 2 ? corners : fail() };
      }),
    }),
    ...(ramps !== undefined && {
      ramps: list(ramps, YARD_ROOM.ramps).map((r) => {
        const { at, size, turned, tall } = record(r);
        return { at: point(at), size: point(size, 1), tall: number(tall, 1, 1000), ...(turned !== undefined && { turned: number(turned) }) };
      }),
    }),
    ...(finds !== undefined && {
      finds: list(finds, YARD_ROOM.finds).map((f) => {
        const { kind, at, turned } = record(f);
        return { kind: FINDS.find((k) => k === kind) ?? fail(), at: point(at), ...(turned !== undefined && { turned: number(turned) }) };
      }),
    }),
  };
}

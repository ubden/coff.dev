import type { Point } from '@coff/catalog';
import type { Project, Wire } from './project.ts';

/** How a wire lies on the desk: it hangs in a curve, or it runs in straight lines with corners. */
export type Way = 'curve' | 'square';
export const WAYS: readonly Way[] = ['curve', 'square'];

/** The way of a wire: its own one, otherwise that of the whole desk. */
export const wayOf = (project: Pick<Project, 'way'>, wire: Pick<Wire, 'way'>): Way => wire.way ?? project.way ?? 'curve';

/**
 * The corners of a wire that somebody set by hand. The first line leaves `from` sideways (h) or up and down (v), and each number
 * says how far the next line goes: to this x, to this y, to this x again. From the last one the wire goes on to its other end with a
 * line in each direction. So the lines always meet at right angles, wherever the ends are moved to.
 */
export type Bends = readonly [first: 'h' | 'v', ...at: number[]];

/** More corners than that are no wire any more. */
export const MOST_BENDS = 64;

const SAME = 0.005;
const fine = (v: number): number => Math.round(v * 1000) / 1000 + 0;
const other = (way: 'h' | 'v'): 'h' | 'v' => (way === 'h' ? 'v' : 'h');
/** Which coordinate a line changes: 0 for x, 1 for y. */
const along = (bends: Bends, line: number): 0 | 1 => ((line + (bends[0] === 'h' ? 0 : 1)) % 2) as 0 | 1;
const across = (bends: Bends, line: number): 0 | 1 => (1 - along(bends, line)) as 0 | 1;
const numbers = (bends: Bends): number[] => bends.slice(1) as number[];

/** Every point of the way, both ends included. There are always two lines more than numbers; some can have no length. */
export function bent(from: Point, bends: Bends, to: Point): Point[] {
  const at = numbers(bends);
  const out: Point[] = [from];
  for (let line = 0; line < at.length + 2; line++) {
    const last = out.at(-1)!;
    const goal = at[line] ?? to[along(bends, line)];
    out.push(along(bends, line) ? [last[0], goal] : [goal, last[1]]);
  }
  out[out.length - 1] = to;
  return out;
}

/** Makes the numbers of a way out of its points. Points that do not lie at right angles get a corner in between. */
export function bendsOf(points: readonly Point[]): Bends {
  const clean: Point[] = [];
  const near = (a: number, b: number) => Math.abs(a - b) < SAME;
  for (const p of points) {
    const last = clean.at(-1);
    if (last && near(last[0], p[0]) && near(last[1], p[1])) continue;
    if (last && !near(last[0], p[0]) && !near(last[1], p[1])) {
      const before = clean.at(-2);
      // The corner goes where the wire has to turn anyway.
      clean.push(before && near(before[1], last[1]) ? [last[0], p[1]] : [p[0], last[1]]);
    }
    const [a, b] = [clean.at(-2), clean.at(-1)];
    if (a && b && ((near(a[0], b[0]) && near(b[0], p[0])) || (near(a[1], b[1]) && near(b[1], p[1])))) clean.pop();
    clean.push(p);
  }
  const [a, b] = [clean[0]!, clean[1]];
  if (!b) return ['h'];
  const first = near(a[1], b[1]) ? 'h' : 'v';
  const way = (i: number): 0 | 1 => ((i + (first === 'h' ? 0 : 1)) % 2) as 0 | 1;
  // A straight wire gets a corner in its middle, where it can take a step when its ends move.
  if (clean.length === 2) return [first, fine((a[way(0)] + b[way(0)]) / 2)];
  return [first, ...clean.slice(1, -2).map((p, i) => fine(p[way(i)]))];
}

/** The numbers of a way that nobody has touched yet. A straight one can be pulled as a whole: it gets a corner at each of its pins. */
export function untouched(way: readonly Point[]): Bends {
  const bends = bendsOf(way);
  const [a, b] = [way[0]!, way.at(-1)!];
  const flat = Math.abs(a[1] - b[1]) < SAME;
  return bends.length === 2 && (flat || Math.abs(a[0] - b[0]) < SAME) ? (flat ? ['v', fine(a[1])] : ['h', fine(a[0])]) : bends;
}

/** A short line away from the pin stays when the first or the last line is pulled. In the direction in which the wire leaves the pin, in degrees. */
const STUB = 2.54;
const stub = (out: number | undefined, axis: 0 | 1): number => (out === undefined || (out % 180 === 0) !== (axis === 0) ? 0 : out === 0 || out === 90 ? STUB : -STUB);

export interface Ends {
  from: Point;
  to: Point;
  outFrom?: number | undefined;
  outTo?: number | undefined;
}

/** Moves one line sideways, by so many millimetres. The lines beside it grow or shrink. */
export function pullLine(bends: Bends, line: number, by: number, ends: Ends): Bends {
  const at = numbers(bends);
  const last = at.length + 1;
  const side = across(bends, line);
  if (line > 0 && line < last) return [bends[0], ...at.map((v, i) => (i === line - 1 ? fine(v + by) : v))];
  const [pin, out] = line === 0 ? [ends.from, ends.outFrom] : [ends.to, ends.outTo];
  const away = stub(out, (1 - side) as 0 | 1);
  const goal = fine(pin[side] + by);
  if (line === 0) return away ? [bends[0], fine(pin[1 - side]! + away), goal, ...at] : [other(bends[0]), goal, ...at];
  return [bends[0], ...at, goal, ...(away ? [fine(pin[1 - side]! + away)] : [])];
}

/** Moves the corner behind a line, and with it both lines that meet there. */
export function pullCorner(bends: Bends, corner: number, [dx, dy]: Point, ends: Ends): Bends {
  const by = (line: number) => (across(bends, line) ? dy : dx);
  // The line behind it first: pulling the first line can add lines in front of the others.
  const next = by(corner + 1) ? pullLine(bends, corner + 1, by(corner + 1), ends) : bends;
  return by(corner) ? pullLine(next, corner, by(corner), ends) : next;
}

/** A new corner on a line. The wire looks the same until somebody pulls one of the two halves. */
export function addCorner(bends: Bends, line: number, at: Point, ends: Ends): Bends {
  const list = numbers(bends);
  if (list.length + 2 > MOST_BENDS) return bends;
  const side = across(bends, line);
  const level = line === 0 ? ends.from[side] : line === list.length + 1 ? ends.to[side] : list[line - 1]!;
  const here = fine(at[1 - side]!);
  if (line === list.length + 1) return [bends[0], ...list, fine(level), here];
  return [bends[0], ...list.slice(0, line), here, fine(level), ...list.slice(line)];
}

/** Takes the corner behind a line away: the shorter line at it goes, and the two beside that become one. Undefined when the wire finds its way by itself again. */
export function removeCorner(bends: Bends, corner: number, ends: Ends): Bends | undefined {
  const at = numbers(bends);
  const points = bent(ends.from, bends, ends.to);
  const long = (line: number) => Math.abs(points[line + 1]![0] - points[line]![0]) + Math.abs(points[line + 1]![1] - points[line]![1]);
  const inner = [corner, corner + 1].filter((l) => l > 0 && l <= at.length);
  const gone = inner.sort((a, b) => long(a) - long(b))[0];
  if (gone === undefined || at.length < 2) return undefined;
  const [before, after] = [gone - 1, gone + 1];
  // Lines that hang on a pin stay where they are. Of two others the longer one does.
  const keepsFirst = before === 0 || (after !== at.length + 1 && long(before) >= long(after));
  if (before === 0 && after === at.length + 1) return undefined;
  const without = keepsFirst ? [gone - 1, gone] : [gone - 2, gone - 1];
  return [bends[0], ...at.filter((_, i) => !without.includes(i))];
}

/** The same corners moved with everything around them. */
export const shifted = (bends: Bends, by: Point): Bends => [bends[0], ...numbers(bends).map((v, i) => fine(v + by[along(bends, i)]))];

/** The same corners after a quarter turn to the right around a point. */
export const quartered = (bends: Bends, [mx, my]: Point): Bends => [other(bends[0]), ...numbers(bends).map((v, i) => fine(along(bends, i) ? mx - (v - my) : my + (v - mx)))];

/** Checks the corners of a file. */
export function readBends(v: unknown, away: number): Bends {
  if (!Array.isArray(v) || (v[0] !== 'h' && v[0] !== 'v') || v.length > MOST_BENDS + 1 || v.slice(1).some((n) => typeof n !== 'number' || !(Math.abs(n) <= away))) throw new Error('structure');
  return v as unknown as Bends;
}

/** The lines of a way that can be seen, with their number among all lines. */
export function linesOf(points: readonly Point[]): { line: number; a: Point; b: Point; long: number }[] {
  return points.slice(1).flatMap((b, line) => {
    const a = points[line]!;
    const long = Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]);
    return long < SAME ? [] : [{ line, a, b, long }];
  });
}

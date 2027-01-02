import type { Point } from '@coff/catalog';
import { bendsOf, bent, MOST_BENDS, type Bends } from './bends.ts';
import { MM } from './wokwi-parts.ts';

// A connection of theirs ends with a list of steps, such as ["v10", "h-5.5", "*", "v-15"]: so many pixels up, down or sideways from the
// first pin, and behind the star those from the second pin, the last one first. What is left in between joins them.

const STEP = /^([hv])(-?\d{1,6}(?:\.\d{1,9})?)$/;

/** The corners of a wire there, as corners here. Undefined when the list says nothing, and the wire finds its way by itself. */
export function bendsFromSteps(path: unknown, from: Point, to: Point): Bends | undefined {
  if (!Array.isArray(path) || path.length > MOST_BENDS + 1) return undefined;
  const star = path.indexOf('*');
  const walk = (start: Point, steps: readonly unknown[]): Point[] => {
    const points: Point[] = [start];
    for (const step of steps) {
      const found = typeof step === 'string' ? STEP.exec(step) : null;
      if (!found) continue;
      const [x, y] = points.at(-1)!;
      const by = Number(found[2]) * MM;
      points.push(found[1] === 'h' ? [x + by, y] : [x, y + by]);
    }
    return points;
  };
  const one = walk(from, star < 0 ? path : path.slice(0, star));
  const two = walk(to, star < 0 ? [] : path.slice(star + 1).reverse());
  if (one.length === 1 && two.length === 1) return undefined;
  const bends = bendsOf([...one, ...two.reverse()]);
  // Their pins lie a hair beside ours, so lines that meet there can miss each other here by less than a wire is thick.
  return bends.length - 1 <= MOST_BENDS ? calm(bends, from, to) : undefined;
}

/** Takes steps out that are only there because a pin lies a little beside the place that it has in the other drawing. */
function calm(bends: Bends, from: Point, to: Point): Bends {
  const points = bent(from, bends, to);
  for (let i = 1; i < points.length - 2; i++) {
    const [a, b] = [points[i]!, points[i + 1]!];
    const long = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (long < 0.01 || long > 0.7) continue;
    // The line that does not hang on a pin gives way.
    const side = Math.abs(a[0] - b[0]) < 0.01 ? 1 : 0;
    const keep = i === 1 ? a[side]! : b[side]!;
    for (const k of i === 1 ? [i + 1, i + 2] : [i - 1, i]) if (k > 0 && k < points.length - 1) points[k] = side ? [points[k]![0], keep] : [keep, points[k]![1]];
  }
  return bendsOf(points);
}

/** The corners of one of our wires as steps for them: the first half from its first pin, the rest from the other one. The line in the middle is left to them. */
export function stepsFor(points: readonly Point[]): string[] {
  const apart = bent(points[0]!, bendsOf(points), points.at(-1)!).filter((p, i, all) => !i || Math.hypot(p[0] - all[i - 1]![0], p[1] - all[i - 1]![1]) > 0.02);
  // A point in the middle of a line is no corner.
  const way = apart.filter((p, i) => !i || i === apart.length - 1 || ![0, 1].some((k) => Math.abs(p[k]! - apart[i - 1]![k]!) < 0.01 && Math.abs(p[k]! - apart[i + 1]![k]!) < 0.01));
  const lines = way.slice(1).map((p, i) => [p[0] - way[i]![0], p[1] - way[i]![1]] as const);
  if (lines.length < 2) return [];
  const say = ([x, y]: readonly [number, number], sign = 1): string => (Math.abs(x) > Math.abs(y) ? 'h' : 'v') + String(Math.round(((Math.abs(x) > Math.abs(y) ? x : y) * sign * 100) / MM) / 100);
  const middle = Math.floor(lines.length / 2);
  const rest = lines.slice(middle + 1).map((l) => say(l, -1));
  return [...lines.slice(0, middle).map((l) => say(l)), '*', ...rest];
}

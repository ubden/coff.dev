import type { Point } from '@coff/catalog';

export const WIRE_TONES: Record<string, string> = {
  red: '#e5484d',
  black: '#3b444a',
  yellow: '#f2c230',
  green: '#35b866',
  blue: '#3e8bf0',
  orange: '#f08a34',
  purple: '#9b6cf0',
  white: '#e3e8ea',
};

const SEGMENTS = 36;

/** Points of a hanging wire. `out` is the direction in which it leaves each end, in degrees. */
export function wirePoints(from: Point, to: Point, outFrom?: number, outTo?: number): Point[] {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const far = Math.hypot(dx, dy);
  const reach = Math.min(28, 3 + far * 0.38);
  const lean = (out: number | undefined, sign: 1 | -1): Point => {
    if (out !== undefined) return [Math.cos((out * Math.PI) / 180) * reach, Math.sin((out * Math.PI) / 180) * reach];
    // Without a side the wire rises a little towards the other end.
    return [sign * dx * 0.28, sign * dy * 0.28 - Math.min(9, far * 0.16)];
  };
  const a = lean(outFrom, 1);
  const b = lean(outTo, -1);
  const c1: Point = [from[0] + a[0], from[1] + a[1]];
  const c2: Point = [to[0] + b[0], to[1] + b[1]];
  return Array.from({ length: SEGMENTS + 1 }, (_, i): Point => {
    const t = i / SEGMENTS;
    const u = 1 - t;
    const mix = (k: 0 | 1) => u * u * u * from[k] + 3 * u * u * t * c1[k] + 3 * u * t * t * c2[k] + t * t * t * to[k];
    return [mix(0), mix(1)];
  });
}

/** Points on a line, `gap` apart, the first one `start` after its beginning. */
export function along(points: readonly Point[], gap: number, start: number): Point[] {
  const out: Point[] = [];
  let next = start;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (; next <= long; next += gap) out.push([a[0] + ((b[0] - a[0]) * next) / (long || 1), a[1] + ((b[1] - a[1]) * next) / (long || 1)]);
    next -= long;
  }
  return out;
}

/** Shortest distance from a point to a line through several points. */
export function distanceTo(points: readonly Point[], at: Point): number {
  const near = nearestOn(points, at);
  return Math.hypot(near[0] - at[0], near[1] - at[1]);
}

/** The place on such a line that is closest to a point. */
export function nearestOn(points: readonly Point[], [x, y]: Point): Point {
  let [best, near]: [number, Point] = [Infinity, points[0] ?? [Infinity, Infinity]];
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1]!;
    const [bx, by] = points[i]!;
    const [vx, vy] = [bx - ax, by - ay];
    const len = vx * vx + vy * vy;
    const t = len ? Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / len)) : 0;
    const far = Math.hypot(x - ax - t * vx, y - ay - t * vy);
    if (far < best) [best, near] = [far, [ax + t * vx, ay + t * vy]];
  }
  return near;
}

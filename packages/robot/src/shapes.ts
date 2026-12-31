import type { Box } from '@coff/project';
import type { Point } from '@coff/catalog';

export const radians = (degrees: number): number => (degrees * Math.PI) / 180;
export const degrees = (angle: number): number => (angle * 180) / Math.PI;

/** A box with its sine and cosine worked out. */
export interface Block {
  x: number;
  y: number;
  /** Half of its size. */
  w: number;
  d: number;
  cos: number;
  sin: number;
}

export const blockOf = ({ at, size, turned = 0 }: Box): Block => {
  const a = radians(turned);
  return { x: at[0], y: at[1], w: size[0] / 2, d: size[1] / 2, cos: Math.cos(a), sin: Math.sin(a) };
};

/** The turn to the nearest quarter, in radians. */
export function flat(a: number): number {
  const quarter = Math.PI / 2;
  return a - Math.round(a / quarter) * quarter;
}

/** A point seen from the middle of the block, along its own sides. */
export const inside = (b: Block, x: number, y: number): Point => [(x - b.x) * b.cos + (y - b.y) * b.sin, (y - b.y) * b.cos - (x - b.x) * b.sin];

export interface Hit {
  distance: number;
  /** Cosine of the angle at which the ray meets the side: 1 is head-on. */
  straight: number;
}

/** Where a ray from a point first meets the block. The direction has the length 1. */
export function rayAt(b: Block, x: number, y: number, dx: number, dy: number): Hit | undefined {
  const [px, py] = inside(b, x, y);
  const [ux, uy] = [dx * b.cos + dy * b.sin, dy * b.cos - dx * b.sin];
  let [near, far, straight] = [-Infinity, Infinity, 1];
  for (const [p, u, half] of [[px, ux, b.w], [py, uy, b.d]] as const) {
    if (Math.abs(u) < 1e-9) {
      if (Math.abs(p) > half) return undefined;
      continue;
    }
    const [one, two] = [(-half - p) / u, (half - p) / u];
    const first = Math.min(one, two);
    if (first > near) [near, straight] = [first, Math.abs(u)];
    far = Math.min(far, Math.max(one, two));
  }
  return near <= far && far >= 0 ? { distance: Math.max(0, near), straight } : undefined;
}

/** How deep something round is in the block, and the way out. Undefined when they do not touch. */
export function overlap(b: Block, x: number, y: number, radius: number): { deep: number; nx: number; ny: number } | undefined {
  const [px, py] = inside(b, x, y);
  const [cx, cy] = [Math.max(-b.w, Math.min(b.w, px)), Math.max(-b.d, Math.min(b.d, py))];
  const away = Math.hypot(px - cx, py - cy);
  if (away >= radius) return undefined;
  let [nx, ny, deep] = [(px - cx) / away, (py - cy) / away, radius - away];
  if (away < 1e-6) {
    // Its middle is in the block already: out over the nearest side.
    const [ox, oy] = [b.w - Math.abs(px), b.d - Math.abs(py)];
    [nx, ny, deep] = ox < oy ? [Math.sign(px) || 1, 0, ox + radius] : [0, Math.sign(py) || 1, oy + radius];
  }
  return { deep, nx: nx * b.cos - ny * b.sin, ny: nx * b.sin + ny * b.cos };
}

/** Whether a point lies in the shape that has these corners. */
export function within(corners: readonly Point[], x: number, y: number): boolean {
  let odd = false;
  corners.forEach(([ax, ay], i) => {
    const [bx, by] = corners[(i + 1) % corners.length]!;
    if (ay > y !== by > y && x < ax + ((y - ay) * (bx - ax)) / (by - ay)) odd = !odd;
  });
  return odd;
}

/** Distance of a point from a line that goes through all these points. */
export function awayFrom(points: readonly Point[], closed: boolean, x: number, y: number): number {
  let best = Infinity;
  const last = closed ? points.length : points.length - 1;
  for (let i = 0; i < last; i++) {
    const [ax, ay] = points[i]!;
    const [bx, by] = points[(i + 1) % points.length]!;
    const [vx, vy] = [bx - ax, by - ay];
    const t = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy || 1)));
    best = Math.min(best, (ax + t * vx - x) ** 2 + (ay + t * vy - y) ** 2);
  }
  return Math.sqrt(best);
}

/** A round curve through the points: some more of them in between. */
export function smooth(points: readonly Point[], closed: boolean, steps = 12): Point[] {
  const count = points.length;
  const at = (i: number): Point => (closed ? points[(i + count) % count]! : points[Math.max(0, Math.min(count - 1, i))]!);
  const all: Point[] = [];
  for (let i = 0; i < (closed ? count : count - 1); i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      const mix = (n: 0 | 1) => 0.5 * (2 * b[n] + (c[n] - a[n]) * t + (2 * a[n] - 5 * b[n] + 4 * c[n] - d[n]) * t * t + (3 * b[n] - a[n] - 3 * c[n] + d[n]) * t ** 3);
      all.push([Math.round(mix(0) * 10) / 10, Math.round(mix(1) * 10) / 10]);
    }
  }
  if (!closed) all.push(points[count - 1]!);
  return all;
}

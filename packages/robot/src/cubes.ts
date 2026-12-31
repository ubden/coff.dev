import type { Point } from '@coff/catalog';
import type { Cube } from '@coff/project';
import { flat, inside, overlap, radians, type Block } from './shapes.ts';

/** Millimetres a second squared. */
const GRAVITY = 9810;

/** A cube as it lies or flies now. */
export interface Loose {
  readonly cube: Cube;
  x: number;
  y: number;
  /** Height of its lower side. */
  z: number;
  a: number;
  /** Something holds it. */
  held: boolean;
  /** How fast it falls. */
  fall: number;
}

export const looseOf = (cube: Cube): Loose => ({ cube, x: cube.at[0], y: cube.at[1], z: 0, a: radians(cube.turned ?? 0), held: false, fall: 0 });

export const blockAt = ({ cube: { size }, x, y, a }: Loose): Block => ({ x, y, w: size / 2, d: size / 2, cos: Math.cos(a), sin: Math.sin(a) });

/** Pushes a cube away from something round. True when they touched. */
export function push(loose: Loose, x: number, y: number, radius: number): boolean {
  const hit = overlap(blockAt(loose), x, y, radius);
  if (!hit) return false;
  loose.x -= hit.nx * hit.deep;
  loose.y -= hit.ny * hit.deep;
  // A push beside its middle also turns it.
  const lever = (x - loose.x) * -hit.ny + (y - loose.y) * hit.nx;
  loose.a += (lever / loose.cube.size ** 2) * hit.deep;
  return true;
}

/** Pushes a cube away from a box with round corners. In front of a flat side it comes to lie flat and stays there, a corner turns it aside. */
export function shove(loose: Loose, b: Block, corner: number): void {
  const { size } = loose.cube;
  const [px, py] = inside(b, loose.x, loose.y);
  const [ox, oy] = [Math.abs(px) - b.w, Math.abs(py) - b.d];
  const out = (u: number, v: number): Point => [u * b.cos - v * b.sin, u * b.sin + v * b.cos];
  if (ox > 0 && oy > 0) {
    const [x, y] = out(Math.sign(px) * b.w, Math.sign(py) * b.d);
    push(loose, b.x + x, b.y + y, corner);
    return;
  }
  const turned = loose.a - Math.atan2(b.sin, b.cos);
  // Its nearest edge or side touches first.
  const deep = corner + (size / 2) * (Math.abs(Math.cos(turned)) + Math.abs(Math.sin(turned))) - Math.max(ox, oy);
  if (deep <= 0) return;
  const [x, y] = ox > oy ? out(Math.sign(px) * deep, 0) : out(0, Math.sign(py) * deep);
  loose.x += x;
  loose.y += y;
  loose.a -= Math.max(-deep / size, Math.min(deep / size, flat(turned)));
}

/** Height of what is below a cube: the floor or another cube. */
export function under(loose: Loose, all: readonly Loose[]): number {
  const reach = (l: Loose) => l.cube.size * 0.55;
  let top = 0;
  for (const other of all) {
    if (other === loose || other.held || other.z + other.cube.size > loose.z + loose.cube.size / 2) continue;
    if (Math.max(Math.abs(other.x - loose.x), Math.abs(other.y - loose.y)) < reach(other) + reach(loose) - 6) top = Math.max(top, other.z + other.cube.size);
  }
  return top;
}

/** Lets everything that nobody holds fall. */
export function settle(all: readonly Loose[], seconds: number): boolean {
  let moved = false;
  for (const loose of all) {
    if (loose.held) continue;
    const ground = under(loose, all);
    if (loose.z <= ground) {
      loose.fall = 0;
      continue;
    }
    loose.fall += GRAVITY * seconds;
    loose.z = Math.max(ground, loose.z - loose.fall * seconds);
    moved = true;
  }
  return moved;
}

/** Cubes do not go through each other, nor through walls or over the edge. */
export function keep(all: readonly Loose[], blocks: readonly Block[], [w, h]: Point): void {
  for (const loose of all) {
    if (loose.held) continue;
    const r = loose.cube.size / 2;
    for (const b of blocks) {
      const hit = overlap(b, loose.x, loose.y, r);
      if (hit) [loose.x, loose.y] = [loose.x + hit.nx * hit.deep, loose.y + hit.ny * hit.deep];
    }
    for (const other of all) {
      if (other === loose || other.held || Math.abs(other.z - loose.z) >= r) continue;
      const hit = overlap(blockAt(other), loose.x, loose.y, r);
      if (hit) [loose.x, loose.y, other.x, other.y] = [loose.x + (hit.nx * hit.deep) / 2, loose.y + (hit.ny * hit.deep) / 2, other.x - (hit.nx * hit.deep) / 2, other.y - (hit.ny * hit.deep) / 2];
    }
    loose.x = Math.max(r, Math.min(w - r, loose.x));
    loose.y = Math.max(r, Math.min(h - r, loose.y));
  }
}

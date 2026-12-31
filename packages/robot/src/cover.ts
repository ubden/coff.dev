import type { Point } from '@coff/catalog';
import type { Place } from './places.ts';
import { overlap, within, type Block } from './shapes.ts';

/** Millimetres of the squares in which the floor is counted. */
export const PATCH = 25;

/** Dust or grass on a floor, and where a robot has taken it away. */
export class Cover {
  readonly across: number;
  readonly down: number;
  /** For each square: 0 when nothing is there, 2 when it counts, 1 when it lies outside of the border of a garden. */
  private readonly there: Uint8Array;
  private readonly all: number;
  private done = 0;
  /** The squares that were cleared, in this order. */
  readonly cleared: number[] = [];

  constructor({ size: [w, h], cover, stripes }: Place, blocks: readonly Block[]) {
    const borders = cover === 'grass' ? stripes.filter((s) => s.closed && !s.look) : [];
    [this.across, this.down] = [Math.floor(w / PATCH), Math.floor(h / PATCH)];
    this.there = new Uint8Array(this.across * this.down);
    let all = 0;
    for (let i = 0; i < this.there.length; i++) {
      const [x, y] = this.at(i);
      if (blocks.some((b) => overlap(b, x, y, 1))) continue;
      const counts = !borders.length || borders.some(({ points }) => within(points, x, y));
      this.there[i] = counts ? 2 : 1;
      if (counts) all++;
    }
    this.all = all;
  }

  /** Middle of a square. */
  at(i: number): Point {
    return [((i % this.across) + 0.5) * PATCH, (Math.floor(i / this.across) + 0.5) * PATCH];
  }

  /** Clears a circle. */
  clear(x: number, y: number, radius: number): void {
    const range = (v: number, most: number) => [Math.max(0, Math.floor((v - radius) / PATCH)), Math.min(most - 1, Math.floor((v + radius) / PATCH))] as const;
    const [[x0, x1], [y0, y1]] = [range(x, this.across), range(y, this.down)];
    for (let row = y0; row <= y1; row++)
      for (let col = x0; col <= x1; col++) {
        const i = row * this.across + col;
        if (!this.there[i] || Math.hypot((col + 0.5) * PATCH - x, (row + 0.5) * PATCH - y) > radius) continue;
        if (this.there[i] === 2) this.done++;
        this.there[i] = 0;
        this.cleared.push(i);
      }
  }

  /** How much of what counts is gone, 0 to 1. */
  get share(): number {
    return this.all ? this.done / this.all : 0;
  }
}

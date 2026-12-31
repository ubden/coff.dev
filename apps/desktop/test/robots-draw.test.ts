import type { Point } from '@coff/catalog';
import { PLOTTER, type Belt, type Plotter, type Robot } from '@coff/robot';
import { describe, expect, it } from 'vitest';
import { drive } from './drive.ts';

/** The lines on the paper in millimetres from its lower left corner, one list for each time the pen went down. */
function linesOf({ trail, pose }: Robot): Point[][] {
  const lines: Point[][] = [];
  const [cos, sin] = [Math.cos(pose.a), Math.sin(pose.a)];
  for (const [x, y, first] of trail) {
    const [dx, dy] = [x - pose.x, y - pose.y];
    if (first) lines.push([]);
    lines.at(-1)!.push([dx * cos + dy * sin + PLOTTER.paper[0] / 2, dy * cos - dx * sin + PLOTTER.paper[1] / 2]);
  }
  return lines;
}

/** How far a point is from the nearest side of a shape. */
function away([x, y]: Point, corners: readonly Point[]): number {
  return Math.min(...corners.slice(1).map(([bx, by], i) => {
    const [ax, ay] = corners[i]!;
    const along = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
    return Math.hypot(x - ax - along * (bx - ax), y - ay - along * (by - ay));
  }));
}

/** The direction of a point as seen from the middle of the paper. */
const from = ([x, y]: Point): number => Math.atan2(y - 75, x - 100);

describe('the machines that draw and the packing line', { timeout: 120_000 }, () => {
  it('robot-plotter draws a square and a triangle and lifts its pen in between', () => {
    const { robot } = drive('robot-plotter', 19);
    const lines = linesOf(robot);
    const shapes: Point[][] = [
      [[10, 10], [25, 10], [25, 25], [10, 25], [10, 10]],
      [[35, 10], [50, 10], [42.5, 25], [35, 10]],
    ];
    expect(lines.length).toBeGreaterThanOrEqual(2);
    shapes.forEach((corners, i) => {
      for (const point of lines[i]!) expect(away(point, corners)).toBeLessThan(0.4);
      for (const [x, y] of corners) expect(Math.min(...lines[i]!.map((p) => Math.hypot(p[0] - x, p[1] - y)))).toBeLessThan(0.8);
    });
    expect((robot as Plotter).stuck).toBe(false);
  });

  it('robot-writer writes PICO, one line for each letter', () => {
    const { robot } = drive('robot-writer', 23.5);
    const lines = linesOf(robot);
    // Where each letter begins and ends, from left to right. All stand on one line and are equally tall.
    const letters = [[10, 18], [26, 26], [34, 42], [46, 54]] as const;
    expect(lines.length).toBe(letters.length);
    lines.forEach((line, i) => {
      const [xs, ys] = [line.map((p) => p[0]), line.map((p) => p[1])];
      [Math.min(...xs), Math.max(...xs)].forEach((x, side) => expect(Math.abs(x - letters[i]![side]!)).toBeLessThan(0.5));
      [Math.min(...ys), Math.max(...ys)].forEach((y, side) => expect(Math.abs(y - [12, 24][side]!)).toBeLessThan(0.5));
    });
    // The O is closed, the C is not.
    const gap = (line: Point[]) => Math.hypot(line.at(-1)![0] - line[0]![0], line.at(-1)![1] - line[0]![1]);
    expect(gap(lines[3]!)).toBeLessThan(1);
    expect(gap(lines[2]!)).toBeGreaterThan(8);
  });

  it('robot-flower draws petals out of short lines', () => {
    const { robot } = drive('robot-flower', 9);
    const [line] = linesOf(robot);
    // Seen from the middle of the paper: the first half of the flower has three petals.
    let turned = 0;
    let petals = 0;
    let out = false;
    for (const [i, [x, y]] of line!.entries()) {
      const angle = from([x, y]);
      const far = Math.hypot(x - 100, y - 75);
      expect(Math.abs(far - (30 + 18 * Math.sin(6 * angle)))).toBeLessThan(2.5);
      if (i) turned += Math.atan2(Math.sin(angle - from(line![i - 1]!)), Math.cos(angle - from(line![i - 1]!)));
      if (far > 40 && !out) petals += 1;
      out = far > 40 || (out && far > 20);
    }
    expect(turned).toBeGreaterThan(Math.PI);
    expect(petals).toBeGreaterThanOrEqual(3);
    expect((robot as Plotter).stuck).toBe(false);
  });

  it('robot-packer puts three cubes into each box and counts none of them twice', () => {
    const inside: string[] = [];
    let told = '';
    const { robot } = drive('robot-packer', 15.5, ({ robot }, _, rig) => {
      const now = (robot as Belt).tallies.map((t) => Object.values(t).reduce((a, b) => a + b, 0)).join(' ');
      if (now !== inside.at(-1)) inside.push(now);
      told = rig.controllers[0]!.text;
    });
    expect((robot as Belt).outs.length).toBe(2);
    expect(inside).toEqual(['0 0', '1 0', '2 0', '3 0', '3 1', '3 2', '3 3']);
    expect(told.trim().split(/\s+/)).toEqual(['1', '2', '3', '4', '5', '6']);
  });
});

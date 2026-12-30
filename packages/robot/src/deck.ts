import type { Item, Point } from '@coff/catalog';
import { pluggedHoles, toDesk, type Items, type Placed, type Project } from '@coff/project';
import { PLATES, type Fit, type Plate } from './fit.ts';

/** Something that lies on a plate of the robot. */
export interface Load {
  placed: Placed;
  item: Item;
  /** Middle of the item, forward and to the left, seen from the middle between the wheels. */
  at: Point;
  /** Degrees to the left. */
  turned: number;
  /** The breadboard it is plugged into. */
  on?: string;
}

const GAP = 4;

/** Lays everything that is no wheel and no eye on plates, the heavy batteries on the lowest one. */
export function loadRobot(project: Project, items: Items, fit: Fit): Load[][] {
  const whole = PLATES[fit.body];
  /** Room on it, to the front and across. */
  const most = [whole.front - whole.back - 2 * GAP, whole.wide - 2 * GAP] as const;
  const seated = new Set([...fit.wheels.map((w) => w.uid), ...fit.joints.map((j) => j.uid), ...fit.eyes.filter((e) => e.kind !== 'gyro').map((e) => e.uid), ...(fit.throwers ?? []), ...(fit.fans ?? []), fit.laser?.uid, fit.cell, fit.neck, fit.pen]);
  const parts = project.items.flatMap((placed) => {
    const item = items.get(placed.item);
    return item && !seated.has(placed.uid) ? [{ placed, item }] : [];
  });
  const breadboards = parts.filter((p) => p.item.category === 'breadboard');
  const carrier = new Map(parts.flatMap(({ placed, item }) => breadboards.filter((b) => pluggedHoles(placed, item, b.placed, b.item).length).map((b) => [placed.uid, b] as const)));
  const area = ({ item }: { item: Item }) => item.size[0] * item.size[1];
  const loose = parts.filter((p) => !carrier.has(p.placed.uid)).sort((a, b) => Number(b.item.category === 'power') - Number(a.item.category === 'power') || area(b) - area(a));

  const plates: Load[][] = [];
  // Rows from the front to the back, each as deep as its first and largest item.
  let [plate, front, deep, side] = [[] as Load[], 0, 0, 0];
  for (const { placed, item } of loose) {
    // The long side lies across, unless it is too long for that.
    const long = Math.max(...item.size);
    const across = long <= most[1];
    const wide = item.size[0] >= item.size[1] === across;
    const [length, width] = wide ? [item.size[1], item.size[0]] : [item.size[0], item.size[1]];
    if (length > most[0] || width > most[1]) continue;
    if (side + width > most[1]) [front, deep, side] = [front + deep + GAP, 0, 0];
    if (front + length > most[0]) {
      plates.push(plate);
      [plate, front, deep, side] = [[], 0, 0, 0];
    }
    plate.push({ placed, item, at: [whole.front - GAP - front - length / 2, whole.wide / 2 - GAP - side - width / 2], turned: wide ? 0 : 90 });
    side += width + GAP;
    deep = Math.max(deep, length);
  }
  if (plate.length) plates.push(plate);
  for (const row of plates) centre(row, whole);

  // What is plugged into a breadboard keeps its place on it.
  for (const { placed, item } of parts) {
    const board = carrier.get(placed.uid);
    const bed = board && plates.flatMap((p) => p.map((load) => ({ load, p }))).find(({ load }) => load.placed.uid === board.placed.uid);
    if (!board || !bed) continue;
    const [w, h] = item.size;
    const [bw, bh] = board.item.size;
    const mine = toDesk(placed, item, [w / 2, h / 2]);
    const its = toDesk(board.placed, board.item, [bw / 2, bh / 2]);
    // From the drawing, where y goes down, to the robot, where the drawing looks up at `turned` 0 with its top to the front.
    const [right, down] = turn([mine[0] - its[0], mine[1] - its[1]], -board.placed.rot);
    const [ahead, left] = turn([-down, -right], -bed.load.turned);
    bed.p.push({ placed, item, at: [bed.load.at[0] + ahead, bed.load.at[1] + left], turned: bed.load.turned - (placed.rot - board.placed.rot), on: board.placed.uid });
  }
  return plates;
}

/** Clockwise in the drawing. */
function turn([x, y]: Point, degrees: number): Point {
  const a = (degrees * Math.PI) / 180;
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
}

/** Rows are filled from the left; this puts them into the middle. */
function centre(loads: Load[], plate: Plate): void {
  const half = ({ item: { size }, turned }: Load, along: 0 | 1) => size[turned ? along : along ? 0 : 1] / 2;
  const back = Math.min(...loads.map((l) => l.at[0] - half(l, 0)));
  const slack = (back - plate.back - GAP) / 2;
  const rows = new Map<number, Load[]>();
  for (const load of loads) {
    const front = Math.round((load.at[0] + half(load, 0)) * 10);
    rows.set(front, [...(rows.get(front) ?? []), load]);
  }
  for (const row of rows.values()) {
    const free = Math.min(...row.map((l) => l.at[1] - half(l, 1))) + plate.wide / 2 - GAP;
    for (const load of row) load.at = [load.at[0] - Math.max(0, slack), load.at[1] - free / 2];
  }
}

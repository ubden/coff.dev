import type { Item, Pin, Point } from '@coff/catalog';
import { bent, bendsOf, wayOf, type Bends, type Ends } from './bends.ts';
import { deskBox, GRID, pinDirection, toDesk, withoutBends, type End, type Items, type Placed, type Project, type Wire } from './project.ts';

/*
 * Wires at right angles find their way here. The desk is a grid with lines every half hole, so that a wire runs between the rows of a
 * breadboard. Every cell costs something: a part a lot, a hole a little, a cell with another wire in the same direction nearly as much
 * as a part. The cheapest way wins. Wires are laid in the order of the project, so a new one never moves the others.
 */

const CELL = GRID / 2;
/** Costs, in tenths of a cell. */
const STEP = 10;
const PART = 130;
const EDGE = 8;
const BOARD = 2;
const HOLE = 18;
const TURN = 32;
const SAME_LANE = 260;
const NEXT_LANE = 9;
const CROSSING = 24;
const EAGER = 1.6;
/** Free cells around everything, so that a wire can go around the outermost part. */
const MARGIN = 12;
/** Room in millimetres that a desk gets beyond something that is pulled out of it, so that it does not have to grow with every move. */
const SLACK = 120;
/** A wire looks for its way this far around its ends, in cells. */
const REACH = 48;
/** More cells than that are a desk nobody has. Wires then only get a corner. */
const MOST_CELLS = 2_400_000;
/** Steps of looking for all wires of a desk together. */
const PATIENCE = 6_000_000;

/** Directions are 0 right, 1 down, 2 left and 3 up. */
const quarter = (degrees: number | undefined): number | undefined => (degrees === undefined ? undefined : ((degrees / 90) % 4 + 4) % 4);

const pinsOf = new WeakMap<Item, Map<string, Pin>>();
const pinOf = (item: Item, id: string): Pin | undefined => {
  let map = pinsOf.get(item);
  if (!map) pinsOf.set(item, (map = new Map(item.pins.map((p) => [p.id, p]))));
  return map.get(id);
};

export interface Spot {
  at: Point;
  /** Direction in which a wire leaves the pin, in degrees. */
  out: number | undefined;
}

/** Where a pin is on the desk. */
export function spotOf(placed: ReadonlyMap<string, Placed>, items: Items, [uid, id]: End): Spot | undefined {
  const p = placed.get(uid);
  const item = p && items.get(p.item);
  const pin = item && pinOf(item, id);
  return p && item && pin ? { at: toDesk(p, item, pin.at), out: pinDirection(p, pin) } : undefined;
}

// What a search writes into. One search after the other, so one set is enough for all desks.
let best = new Int32Array(0);
let came = new Uint8Array(0);
const FAR = 2 ** 30;

interface Laid {
  key: string;
  points: Point[];
  /** Cells of its corners, as they were marked. */
  cells: number[] | undefined;
  /** The same as lines: 1 for a row and 0 for a column, which one, and from where to where. */
  runs: number[] | undefined;
}

const keyOf = (w: Wire): string => `${w.from.join(' ')}|${w.to.join(' ')}|${w.bends?.join(' ') ?? ''}`;

/** The wires of one desk. */
class Field {
  private readonly x0: number = 0;
  private readonly y0: number = 0;
  readonly cols: number = 0;
  private readonly rows: number = 0;
  private base = new Uint8Array(0);
  /** First and last column and row of the parts: left, top, right, bottom. */
  private boxes: [number, number, number, number][] = [];
  /** Breadboards with the columns and rows that lie between their holes. */
  private boards: { box: [number, number, number, number]; free: [number[], number[]] }[] = [];
  /** What a wire adds for others that run sideways here, and for those that run up and down. */
  private readonly flat = new Int32Array(0);
  private readonly steep = new Int32Array(0);
  private readonly busy = new Uint16Array(0);
  private placed: ReadonlyMap<string, Placed> = new Map();
  private list: readonly Placed[];
  private readonly items: Items;
  laid = new Map<string, Laid>();
  private patience = PATIENCE;

  /** `far`: places outside that a wire has to reach as well. */
  constructor(project: Project, items: Items, far: readonly Point[] = []) {
    this.items = items;
    this.list = project.items;
    this.placed = new Map(project.items.map((p) => [p.uid, p]));
    const wired = new Set(project.wires.flatMap((w) => (wayOf(project, w) === 'square' ? [w.from[0], w.to[0]] : [])));
    const size = (all: readonly Placed[]): [number, number, number, number] => {
      let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const p of all) {
        const item = items.get(p.item);
        if (!item) continue;
        const [x, y, w, h] = deskBox(p, item);
        [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x + w), Math.max(y1, y + h)];
      }
      for (const [x, y] of far) [x0, y0, x1, y1] = [Math.min(x0, x < x0 ? x - SLACK : x), Math.min(y0, y < y0 ? y - SLACK : y), Math.max(x1, x > x1 ? x + SLACK : x), Math.max(y1, y > y1 ? y + SLACK : y)];
      return [x0, y0, x1, y1];
    };
    // The lines lie between the holes of the breadboard, or between the pins of the first board.
    const lead = project.items.find((p) => items.get(p.item)?.category === 'breadboard') ?? project.items.find((p) => items.get(p.item)?.kind === 'board') ?? project.items.find((p) => items.has(p.item));
    const pin = lead && items.get(lead.item)!.pins[0];
    const [px, py] = lead && pin ? toDesk(lead, items.get(lead.item)!, pin.at) : [0, 0];
    for (const some of [project.items, project.items.filter((p) => wired.has(p.uid))]) {
      const [x0, y0, x1, y1] = size(some);
      if (!(x1 >= x0)) return;
      const [cols, rows] = [Math.ceil((x1 - x0) / CELL) + 2 * MARGIN + 2, Math.ceil((y1 - y0) / CELL) + 2 * MARGIN + 2];
      if (cols * rows > MOST_CELLS) continue;
      const line = (v: number, phase: number) => phase + (Math.floor((v - phase) / CELL) - MARGIN) * CELL;
      [this.x0, this.y0, this.cols, this.rows] = [line(x0, px), line(y0, py), cols, rows];
      break;
    }
    const cells = this.cols * this.rows;
    this.flat = new Int32Array(cells);
    this.steep = new Int32Array(cells);
    this.busy = new Uint16Array(cells);
    this.lay();
  }

  /** Are the same things in the same places? Then the ways of the wires stay. */
  sits(project: Project, items: Items): boolean {
    const { list } = this;
    if (list === project.items && items === this.items) return true;
    const same = list.length === project.items.length && project.items.every((p, i) => {
      const o = list[i]!;
      return o === p || (o.uid === p.uid && o.item === p.item && o.rot === p.rot && o.at[0] === p.at[0] && o.at[1] === p.at[1]);
    });
    if (!same || (items !== this.items && project.items.some((p) => items.get(p.item) !== this.items.get(p.item)))) return false;
    this.list = project.items;
    return true;
  }

  /** Is there room to walk around these places? */
  reaches(places: readonly Point[]): boolean {
    return !this.cols || places.every(([x, y]) => [[x - this.x0, this.cols], [y - this.y0, this.rows]].every(([v, n]) => v! / CELL >= MARGIN / 2 && v! / CELL <= n! - MARGIN / 2));
  }

  /** What the parts cost where they are now. */
  private lay(): void {
    const { cols, rows } = this;
    const base = new Uint8Array(cols * rows).fill(STEP);
    const box = (p: Placed, item: Item, more: number): [number, number, number, number] => {
      const [x, y, w, h] = deskBox(p, item);
      const col = (v: number) => (v - this.x0) / CELL;
      const row = (v: number) => (v - this.y0) / CELL;
      return [Math.max(0, Math.ceil(col(x) - more)), Math.max(0, Math.ceil(row(y) - more)), Math.min(cols - 1, Math.floor(col(x + w) + more)), Math.min(rows - 1, Math.floor(row(y + h) + more))];
    };
    this.boxes = [];
    this.boards = [];
    const boards: [Placed, Item][] = [];
    const parts: [Placed, Item][] = [];
    for (const p of this.placed.values()) {
      const item = this.items.get(p.item);
      if (item) (item.category === 'breadboard' ? boards : parts).push([p, item]);
    }
    for (const [p, item] of boards) {
      const [a, b, c, d] = box(p, item, 0);
      for (let r = b; r <= d; r++) base.fill(STEP + BOARD, r * cols + a, r * cols + c + 1);
      const taken = [new Set<number>(), new Set<number>()] as const;
      for (const pin of item.pins) {
        const cell = this.cell(toDesk(p, item, pin.at));
        if (cell < 0) continue;
        base[cell] = STEP + BOARD + HOLE;
        taken[0].add(cell % cols);
        taken[1].add(Math.floor(cell / cols));
      }
      const between = (first: number, last: number, no: ReadonlySet<number>) => Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i).filter((n) => !no.has(n));
      this.boards.push({ box: [a, b, c, d], free: [between(a, c, taken[0]), between(b, d, taken[1])] });
    }
    for (const [p, item] of parts) {
      const [a, b, c, d] = box(p, item, 1);
      for (let r = b; r <= d; r++) for (let i = r * cols + a; i <= r * cols + c; i++) if (base[i]! < PART) base[i] = Math.max(base[i]!, STEP + EDGE);
    }
    for (const [p, item] of parts) {
      const [a, b, c, d] = box(p, item, 0);
      for (let r = b; r <= d; r++) base.fill(STEP + PART, r * cols + a, r * cols + c + 1);
      this.boxes.push([a, b, c, d]);
    }
    this.base = base;
  }

  private cell([x, y]: Point): number {
    const [c, r] = [Math.round((x - this.x0) / CELL), Math.round((y - this.y0) / CELL)];
    return c < 0 || r < 0 || c >= this.cols || r >= this.rows ? -1 : r * this.cols + c;
  }

  /** Puts a wire on the grid, or takes it off. Others then keep away from it. */
  private mark(cells: readonly number[], sign: 1 | -1): void {
    const { cols, flat, steep, busy } = this;
    for (let i = 1; i < cells.length; i++) {
      const [a, b] = [Math.min(cells[i - 1]!, cells[i]!), Math.max(cells[i - 1]!, cells[i]!)];
      if (b - a < cols && Math.floor(a / cols) === Math.floor(b / cols))
        for (let c = a; c <= b; c++) {
          flat[c]! += sign * SAME_LANE;
          steep[c]! += sign * CROSSING;
          busy[c]! += sign;
          if (c >= cols) flat[c - cols]! += sign * NEXT_LANE;
          if (c + cols < flat.length) flat[c + cols]! += sign * NEXT_LANE;
        }
      else
        for (let c = a; c <= b; c += cols) {
          steep[c]! += sign * SAME_LANE;
          flat[c]! += sign * CROSSING;
          busy[c]! += sign;
          if (c > 0) steep[c - 1]! += sign * NEXT_LANE;
          if (c + 1 < steep.length) steep[c + 1]! += sign * NEXT_LANE;
        }
    }
  }

  private runsOf(cells: readonly number[]): number[] {
    return cells.slice(1).flatMap((two, i) => {
      const one = cells[i]!;
      const [c0, r0, c1, r1] = [one % this.cols, Math.floor(one / this.cols), two % this.cols, Math.floor(two / this.cols)];
      return r0 === r1 ? [1, r0, Math.min(c0, c1), Math.max(c0, c1)] : [0, c0, Math.min(r0, r1), Math.max(r0, r1)];
    });
  }

  /** The cells of a way that was not looked for here. */
  private cellsOf(points: readonly Point[]): number[] | undefined {
    const cells = points.map((p) => this.cell(p));
    if (cells.includes(-1)) return undefined;
    // Rounding can put the two ends of a line into different rows. The corner takes the row of the point before.
    for (let i = 1; i < cells.length; i++) {
      const flat = Math.abs(points[i]![1] - points[i - 1]![1]) < 0.01;
      const [a, b] = [cells[i - 1]!, cells[i]!];
      cells[i] = flat ? Math.floor(a / this.cols) * this.cols + (b % this.cols) : Math.floor(b / this.cols) * this.cols + (a % this.cols);
    }
    return cells;
  }

  /** Columns or rows of the grid in which a wire can usefully run between `from` and `to`: beside a part or another wire, between two rows of holes, and straight away from its ends. */
  private lanes(side: 0 | 1, from: number, to: number, [low, high]: readonly [number, number], ends: readonly number[]): number[] {
    const on = new Uint8Array(to - from + 1);
    const put = (n: number) => void (n >= from && n <= to && (on[n - from] = 1));
    const [a, b] = side ? [1, 0] : [0, 1];
    for (const end of ends) for (const n of [end, end - 2, end + 2]) put(n);
    for (const box of this.boxes) if (box[a + 2]! >= from - 4 && box[a]! <= to + 4 && box[b + 2]! >= low && box[b]! <= high) for (const n of [1, 2, 4]) put(box[a]! - n), put(box[a + 2]! + n);
    for (const board of this.boards) if (board.box[a + 2]! >= from && board.box[a]! <= to && board.box[b + 2]! >= low && board.box[b]! <= high) for (const n of board.free[side]) put(n);
    for (const { runs } of this.laid.values())
      for (let i = 0; runs && i < runs.length; i += 4) if (runs[i] === side && runs[i + 3]! >= low && runs[i + 2]! <= high) put(runs[i + 1]! - 2), put(runs[i + 1]! + 2);
    const out: number[] = [];
    on.forEach((yes, i) => yes && out.push(from + i));
    return out;
  }

  /** The cheapest way from one pin to another. Undefined when one of them is off the grid. */
  search(from: Spot, to: Spot): { points: Point[]; cells: number[] } | undefined {
    const { cols, base, flat, steep, busy } = this;
    const [start, goal] = [this.cell(from.at), this.cell(to.at)];
    if (start < 0 || goal < 0 || this.patience <= 0) return undefined;
    if (start === goal) return { points: [from.at, to.at], cells: [start, goal] };
    const [sc, sr, gc, gr] = [start % cols, Math.floor(start / cols), goal % cols, Math.floor(goal / cols)];
    const wide = [Math.max(0, Math.min(sc, gc) - REACH), Math.min(cols - 1, Math.max(sc, gc) + REACH)] as const;
    const high = [Math.max(0, Math.min(sr, gr) - REACH), Math.min(this.rows - 1, Math.max(sr, gr) + REACH)] as const;
    const xs = this.lanes(0, ...wide, high, [sc, gc]);
    const ys = this.lanes(1, ...high, wide, [sr, gr]);
    const width = xs.length;
    const size = width * ys.length * 4;
    if (best.length < size) {
      best = new Int32Array(size * 2);
      came = new Uint8Array(size * 2);
    }
    best.fill(FAR, 0, size);
    came.fill(0, 0, size);
    const go = quarter(from.out);
    const arrive = to.out === undefined ? undefined : (quarter(to.out)! + 2) % 4;
    // No way costs less than that.
    const least = STEP * (Math.abs(gc - sc) + Math.abs(gr - sr));
    let lowest = Infinity;
    const buckets: number[][] = [];
    /** Goes on to the next lane in this direction. A state is a place where two lanes cross, and the direction in which the wire came there. */
    const step = (x: number, y: number, d: number, cost: number, way: number): void => {
      const c = xs[x]!;
      const r = ys[y]!;
      let sum = cost;
      let cell = r * cols + c;
      if (d & 1) {
        if (d === 1 ? ++y === ys.length : --y < 0) return;
        const by = d === 1 ? cols : -cols;
        for (let n = Math.abs(ys[y]! - r); n; n--) (cell += by), (sum += cell === goal ? STEP : base[cell]! + steep[cell]!);
      } else {
        if (d === 0 ? ++x === width : --x < 0) return;
        const by = d === 0 ? 1 : -1;
        for (let n = Math.abs(xs[x]! - c); n; n--) (cell += by), (sum += cell === goal ? STEP : base[cell]! + flat[cell]!);
      }
      const state = (y * width + x) * 4 + d;
      // What was looked at once is done: a little cheaper is not worth looking at everything behind it again.
      if (sum >= best[state]! || came[state]! & 4) return;
      best[state] = sum;
      came[state] = way;
      const dx = gc - xs[x]!;
      const dy = gr - ys[y]!;
      // At least one more turn when the goal does not lie straight ahead.
      const ahead = d === 0 ? dy === 0 && dx >= 0 : d === 1 ? dx === 0 && dy >= 0 : d === 2 ? dy === 0 && dx <= 0 : dx === 0 && dy <= 0;
      const left = STEP * (Math.abs(dx) + Math.abs(dy)) + (ahead ? 0 : TURN);
      // Aiming a little more at the goal than the costs say looks at far fewer places, and nobody sees the difference.
      const key = Math.max(0, Math.floor((sum + left * EAGER - least) / STEP));
      const bucket = buckets[key];
      if (bucket) bucket.push(state);
      else buckets[key] = [state];
      if (key < lowest) lowest = key;
    };
    const [x0, y0, x1, y1] = [xs.indexOf(sc), ys.indexOf(sr), xs.indexOf(gc), ys.indexOf(gr)];
    for (let d = 0; d < 4; d++) if (go === undefined || go === d) step(x0, y0, d, 0, d);
    let end = -1;
    while (lowest < buckets.length) {
      const state = buckets[lowest]?.pop();
      if (state === undefined) {
        lowest++;
        continue;
      }
      // Looked at already, and nothing cheaper came since.
      if (came[state]! & 4) continue;
      const d = state & 3;
      const x = (state >> 2) % width;
      const y = ((state >> 2) - x) / width;
      if (x === x1 && y === y1) {
        if (arrive !== undefined && arrive !== d) continue;
        end = d;
        break;
      }
      if (--this.patience < 0) break;
      came[state] = came[state]! | 4;
      const cost = best[state]!;
      step(x, y, d, cost, d);
      const turn = cost + TURN + (busy[ys[y]! * cols + xs[x]!] ? CROSSING * 2 : 0);
      step(x, y, (d + 1) & 3, turn, d);
      step(x, y, (d + 3) & 3, turn, d);
    }
    if (end < 0) return undefined;
    const cells = [goal];
    for (let [x, y, d] = [x1, y1, end]; ; ) {
      const way = came[(y * width + x) * 4 + d]! & 3;
      if (d & 1) y -= d === 1 ? 1 : -1;
      else x -= d === 0 ? 1 : -1;
      const there = x === x0 && y === y0;
      if (way !== d || there) cells.push(ys[y]! * cols + xs[x]!);
      if (there) break;
      d = way;
    }
    cells.reverse();
    return { cells, points: this.exact(cells, from.at, to.at) };
  }

  /** The corners in millimetres. The first and the last line run exactly at the height of their pin. */
  private exact(cells: readonly number[], from: Point, to: Point): Point[] {
    const points = cells.map((c): Point => [this.x0 + (c % this.cols) * CELL, this.y0 + Math.floor(c / this.cols) * CELL]);
    const flat = (i: number): boolean => Math.abs(cells[i]! - cells[i + 1]!) < this.cols;
    const last = points.length - 1;
    const side = flat(0) ? 1 : 0;
    if (last === 1) return Math.abs(from[side]! - to[side]!) < 0.01 ? [from, to] : bent(from, bendsOf(side ? [from, [(from[0] + to[0]) / 2, from[1]], [(from[0] + to[0]) / 2, to[1]], to] : [from, [from[0], (from[1] + to[1]) / 2], [to[0], (from[1] + to[1]) / 2], to]), to);
    points[1]![side] = from[side]!;
    points[last - 1]![flat(last - 1) ? 1 : 0] = to[flat(last - 1) ? 1 : 0]!;
    points[0] = from;
    points[last] = to;
    return points;
  }

  /** The way of one wire, on the grid as it is. */
  way(wire: Wire, a: Spot, b: Spot): { points: Point[]; cells: number[] | undefined } {
    if (wire.bends) {
      const points = bent(a.at, wire.bends, b.at);
      return { points, cells: this.cellsOf(points) };
    }
    return this.search(a, b) ?? plain(a, b);
  }

  /** Lays all wires. Those at the beginning that are the same as before stay. */
  update(project: Project): void {
    const wires = project.wires.filter((w) => wayOf(project, w) === 'square');
    const before = [...this.laid];
    let same = 0;
    while (same < wires.length && same < before.length && before[same]![0] === wires[same]!.id && before[same]![1].key === keyOf(wires[same]!)) same++;
    for (const [id, { cells }] of before.slice(same)) {
      if (cells) this.mark(cells, -1);
      this.laid.delete(id);
    }
    this.patience = PATIENCE;
    for (const w of wires.slice(same)) {
      const [a, b] = [spotOf(this.placed, this.items, w.from), spotOf(this.placed, this.items, w.to)];
      if (!a || !b) continue;
      const { points, cells } = this.way(w, a, b);
      if (cells) this.mark(cells, 1);
      this.laid.set(w.id, { key: keyOf(w), points, cells, runs: cells && this.runsOf(cells) });
    }
  }

  /** A way for a wire that does not exist yet. */
  draft(a: Spot, b: Spot): Point[] {
    this.patience = PATIENCE;
    return (this.search(a, b) ?? plain(a, b)).points;
  }

  /** While something is dragged only the wires at it look for a new way. */
  dragged(project: Project, moved: ReadonlySet<string>): Map<string, Point[]> {
    const out = new Map<string, Point[]>();
    const marked: number[][] = [];
    const { placed, base, boxes, boards } = this;
    this.placed = new Map(project.items.map((p) => [p.uid, p]));
    this.lay();
    this.patience = PATIENCE;
    for (const w of project.wires) {
      if (wayOf(project, w) !== 'square') continue;
      const old = this.laid.get(w.id);
      if (!moved.has(w.from[0]) && !moved.has(w.to[0]) && old) {
        out.set(w.id, old.points);
        continue;
      }
      if (old?.cells) {
        this.mark(old.cells, -1);
        marked.push(old.cells);
      }
    }
    const fresh: number[][] = [];
    for (const w of project.wires) {
      if (out.has(w.id) || wayOf(project, w) !== 'square') continue;
      const [a, b] = [spotOf(this.placed, this.items, w.from), spotOf(this.placed, this.items, w.to)];
      if (!a || !b) continue;
      const { points, cells } = this.way(w, a, b);
      if (cells) {
        this.mark(cells, 1);
        fresh.push(cells);
      }
      out.set(w.id, points);
    }
    for (const cells of fresh) this.mark(cells, -1);
    for (const cells of marked) this.mark(cells, 1);
    Object.assign(this, { placed, base, boxes, boards });
    return out;
  }
}

/** One corner, or two when both ends leave in the same direction. For a desk too large to look around on. */
function plain(a: Spot, b: Spot): { points: Point[]; cells: undefined } {
  const flat = a.out === undefined ? Math.abs(a.at[0] - b.at[0]) >= Math.abs(a.at[1] - b.at[1]) : a.out % 180 === 0;
  return { points: bent(a.at, bendsOf([a.at, flat ? [b.at[0], a.at[1]] : [a.at[0], b.at[1]], b.at]), b.at), cells: undefined };
}

/** The desks that were asked for last. The one in the window comes again and again, a small picture only once. */
const fields: Field[] = [];

/** `far`: places that wires have to reach just now, also where the desk has nothing yet. */
function fieldOf(project: Project, items: Items, far: readonly Point[] = []): Field {
  const at = fields.findIndex((f) => f.sits(project, items));
  const [old] = at < 0 ? [] : fields.splice(at, 1);
  const field = old?.reaches(far) ? old : new Field(project, items, far);
  fields.unshift(field);
  fields.length = Math.min(fields.length, 3);
  return field;
}

const NONE: ReadonlyMap<string, readonly Point[]> = new Map();

/** Every point of the wires that run in straight lines, by the id of the wire. The others are not in it. */
export function waysOf(project: Project, items: Items): ReadonlyMap<string, readonly Point[]> {
  if (!project.wires.some((w) => wayOf(project, w) === 'square')) return NONE;
  const field = fieldOf(project, items);
  field.update(project);
  return new Map([...field.laid].map(([id, l]) => [id, l.points]));
}

/** The same while these items are on their way from `project` to another place, as in `now`. */
export function waysWhile(project: Project, now: Project, items: Items, moved: ReadonlySet<string>): ReadonlyMap<string, readonly Point[]> {
  if (!project.wires.some((w) => wayOf(project, w) === 'square')) return NONE;
  const far = now.items.flatMap((p): Point[] => {
    const item = moved.has(p.uid) && items.get(p.item);
    if (!item) return [];
    const [x, y, w, h] = deskBox(p, item);
    return [[x, y], [x + w, y + h]];
  });
  const field = fieldOf(project, items, far);
  field.update(project);
  return field.dragged(now, moved);
}

/** Where a wire begins and ends, and the sides to which it leaves its pins. Undefined when one of them is not there. */
export function endsOf(project: Project, items: Items, wire: Wire): Ends | undefined {
  const placed = new Map(project.items.filter((p) => p.uid === wire.from[0] || p.uid === wire.to[0]).map((p) => [p.uid, p]));
  const [a, b] = [spotOf(placed, items, wire.from), spotOf(placed, items, wire.to)];
  return a && b && { from: a.at, to: b.at, outFrom: a.out, outTo: b.out };
}

/** The same circuit with these corners in a wire. Without them it finds its way by itself. */
export function withBends(project: Project, id: string, bends: Bends | undefined): Project {
  return { ...project, wires: project.wires.map((w) => (w.id === id ? { ...withoutBends(w), ...(bends && { bends }) } : w)) };
}

/** The way of a wire that is being drawn: from a pin to another one, or to where the pointer is. */
export function wayTo(project: Project, items: Items, from: End, to: End | Point): readonly Point[] {
  const placed = new Map(project.items.map((p) => [p.uid, p]));
  const a = spotOf(placed, items, from);
  const b: Spot | undefined = typeof to[0] === 'string' ? spotOf(placed, items, to as End) : { at: to as Point, out: undefined };
  if (!a || !b) return [];
  const field = fieldOf(project, items, [b.at]);
  field.update(project);
  return field.draft(a, b);
}

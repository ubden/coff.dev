/**
 * How a group is solved when it is known which unknowns meet: in an order in which few new numbers come up, and without a
 * look at places that are always zero. A long chain of parts takes as many steps as it has parts, not the cube of that.
 */
interface Plan {
  /** The rows in the order in which they are worked off. */
  order: Int32Array;
  /** For each of them those after it that it meets then, as places in that order. */
  later: Int32Array[];
  /** For each of them all that may hold a number, before and after it. */
  held: Int32Array[];
}

/** Below this many unknowns, looking at all places is quicker. */
const FEW = 6;
/** A row whose own number is this much smaller than one below it would make the answers inexact. */
const WEAK = 1e-3;

function plan(group: readonly number[], meets: readonly ReadonlySet<number>[]): Plan {
  const near = new Map(group.map((n) => [n, new Set([...meets[n]!].filter((o) => o !== n))]));
  const order: number[] = [];
  const after: number[][] = [];
  while (near.size) {
    let next = -1;
    let few = Infinity;
    for (const [n, others] of near) if (others.size < few) [next, few] = [n, others.size];
    const others = [...near.get(next)!];
    near.delete(next);
    order.push(next);
    after.push(others);
    // When it is worked off, all that it meets meet each other.
    for (const a of others) {
      const set = near.get(a)!;
      set.delete(next);
      for (const b of others) if (b !== a) set.add(b);
    }
  }
  const place = new Map(order.map((n, i) => [n, i]));
  const later = after.map((list) => list.map((n) => place.get(n)!).sort((a, b) => a - b));
  const held: number[][] = order.map((_, i) => [i]);
  later.forEach((list, i) => list.forEach((j) => (held[i]!.push(j), held[j]!.push(i))));
  return { order: Int32Array.from(order), later: later.map((l) => Int32Array.from(l)), held: held.map((l) => Int32Array.from(l)) };
}

/** Linear equations of a fixed size that are filled and solved again and again. The last column is the right side. */
export class Equations {
  readonly size: number;
  /** The determinant of what was solved last is below zero. In a circuit that is a point where nothing stays, like a ball on top of a hill. */
  hill = false;
  private readonly all: Float64Array;
  private readonly rows: Float64Array[];
  private used: Int32Array | undefined;
  /** Rows that only say what one unknown is, and groups of the others that have nothing to do with each other. */
  private known: readonly number[] = [];
  private groups: readonly (readonly number[])[];
  private plans: readonly (Plan | undefined)[] = [];
  /** While solving: the rows of a group, where each begins in their new order, and the places in a column and in a row that are not zero. */
  private readonly work: Float64Array;
  private readonly from: Int32Array;
  private readonly down: Int32Array;
  private readonly along: Int32Array;

  constructor(size: number) {
    this.size = size;
    const all = (this.all = new Float64Array(size * (size + 1)));
    this.rows = Array.from({ length: size }, (_, i) => all.subarray(i * (size + 1), (i + 1) * (size + 1)));
    this.groups = [Array.from({ length: size }, (_, i) => i)];
    this.work = new Float64Array(all.length);
    [this.from, this.down, this.along] = [new Int32Array(size), new Int32Array(size), new Int32Array(size + 1)];
  }

  /**
   * Many small groups are solved much quicker than all of the rows together. `meets` tells for each row of a group which
   * others of the group it may have a number for. They then may have one for it.
   */
  split(known: readonly number[], groups: readonly (readonly number[])[], meets?: readonly ReadonlySet<number>[]): void {
    [this.known, this.groups] = [known, groups];
    this.plans = meets ? groups.map((g) => (g.length < FEW ? undefined : plan(g, meets))) : [];
  }

  row(n: number): Float64Array {
    return this.rows[n]!;
  }

  /** From now on only the right side and these places of each row are written: the others stay zero and need no visit. */
  only(places: readonly ReadonlySet<number>[]): void {
    this.all.fill(0);
    this.used = Int32Array.from(places.flatMap((list, n) => [...list, this.size].map((k) => n * (this.size + 1) + k)));
  }

  clear(): void {
    const { all, used } = this;
    if (!used) return void all.fill(0);
    for (let i = 0; i < used.length; i++) all[used[i]!] = 0;
  }

  /** `other` has the same size and the same places. */
  copy(other: Equations): void {
    const { all, used } = this;
    if (!used) return all.set(other.all);
    for (let i = 0; i < used.length; i++) all[used[i]!] = other.all[used[i]!]!;
  }

  /** Writes the unknowns into `out`. False when there is no single answer. */
  solve(out: Float64Array): boolean {
    const { rows, size } = this;
    this.hill = false;
    for (const k of this.known) out[k] = rows[k]![size]! / rows[k]![k]!;
    for (let i = 0; i < this.groups.length; i++) {
      const plan = this.plans[i];
      if (!(plan && this.planned(plan, out)) && !this.group(this.groups[i]!, out)) return false;
    }
    return true;
  }

  /** False when a row is too weak to be worked off in its turn. Nothing is lost then: the group can still be solved the long way. */
  private planned({ order, later, held }: Plan, out: Float64Array): boolean {
    const { rows, known, work, size } = this;
    const n = order.length;
    const wide = n + 1;
    for (let i = 0, at = 0; i < n; i++, at += wide) {
      const row = rows[order[i]!]!;
      const places = held[i]!;
      for (let j = 0; j < places.length; j++) work[at + places[j]!] = row[order[places[j]!]!]!;
      let right = row[size]!;
      for (const k of known) if (row[k] !== 0) right -= row[k]! * out[k]!;
      work[at + n] = right;
    }
    let hill = this.hill;
    for (let c = 0, at = 0; c < n; c++, at += wide) {
      const top = work[at + c]!;
      const least = Math.abs(top);
      if (!(least >= 1e-18)) return false;
      if (top < 0) hill = !hill;
      const list = later[c]!;
      const right = work[at + n]!;
      for (let i = 0; i < list.length; i++) {
        const other = list[i]! * wide;
        const v = work[other + c]!;
        if (v === 0) continue;
        if (least < WEAK * Math.abs(v)) return false;
        const f = v / top;
        for (let j = 0; j < list.length; j++) work[other + list[j]!]! -= f * work[at + list[j]!]!;
        work[other + n]! -= f * right;
      }
    }
    for (let c = n - 1, at = c * wide; c >= 0; c--, at -= wide) {
      const list = later[c]!;
      let sum = work[at + n]!;
      for (let i = 0; i < list.length; i++) sum -= work[at + list[i]!]! * out[order[list[i]!]!]!;
      out[order[c]!] = sum / work[at + c]!;
    }
    this.hill = hill;
    return true;
  }

  private group(g: readonly number[], out: Float64Array): boolean {
    const { rows, known, work, from, down, along, size } = this;
    const n = g.length;
    for (let i = 0, at = 0; i < n; i++) {
      const row = rows[g[i]!]!;
      from[i] = at;
      for (let j = 0; j < n; j++) work[at++] = row[g[j]!]!;
      let right = row[size]!;
      for (const k of known) if (row[k] !== 0) right -= row[k]! * out[k]!;
      work[at++] = right;
    }
    for (let c = 0; c < n; c++) {
      let best = c;
      let most = 0;
      let high = 0;
      let wide = 0;
      // A node of a circuit touches few others, so most of the numbers are zero and there is nothing to do for them.
      for (let r = c; r < n; r++) {
        const v = work[from[r]! + c]!;
        if (v === 0) continue;
        down[high++] = from[r]!;
        if (Math.abs(v) <= most) continue;
        best = r;
        most = Math.abs(v);
      }
      if (!(most >= 1e-18)) return false;
      const row = from[best]!;
      const top = work[row + c]!;
      // Every change of places turns the sign round.
      if (top < 0 !== (best !== c)) this.hill = !this.hill;
      from[best] = from[c]!;
      from[c] = row;
      if (high === 1) continue;
      for (let k = c + 1; k <= n; k++) if (work[row + k] !== 0) along[wide++] = k;
      for (let i = 0; i < high; i++) {
        const other = down[i]!;
        if (other === row) continue;
        const f = work[other + c]! / top;
        for (let j = 0; j < wide; j++) {
          const k = along[j]!;
          work[other + k]! -= f * work[row + k]!;
        }
      }
    }
    for (let r = n - 1; r >= 0; r--) {
      const row = from[r]!;
      let sum = work[row + n]!;
      for (let k = r + 1; k < n; k++) sum -= work[row + k]! * out[g[k]!]!;
      out[g[r]!] = sum / work[row + r]!;
    }
    return true;
  }
}

/**
 * The same for waves: every number has a size and a place in the turn, held as two halves. The equations are taken
 * apart once, and then answer for what comes in at any place.
 */
export class Waves {
  readonly size: number;
  private readonly re: Float64Array[];
  private readonly im: Float64Array[];
  private readonly order: Int32Array;
  private readonly x: Float64Array;
  private readonly y: Float64Array;
  private readonly out: readonly [Float64Array, Float64Array];

  constructor(size: number) {
    this.size = size;
    const rows = () => Array.from({ length: size }, () => new Float64Array(size));
    [this.re, this.im] = [rows(), rows()];
    this.order = new Int32Array(size);
    [this.x, this.y] = [new Float64Array(size), new Float64Array(size)];
    this.out = [new Float64Array(size), new Float64Array(size)];
  }

  /** Takes `still` + i · `turn` · `moving` apart into two triangles. False when there is no single answer. */
  set(still: Equations, moving: Equations, turn: number): boolean {
    const { re, im, order, size: n } = this;
    for (let r = 0; r < n; r++) {
      const [a, b, from, more] = [re[r]!, im[r]!, still.row(r), moving.row(r)];
      for (let c = 0; c < n; c++) {
        a[c] = from[c]!;
        b[c] = turn * more[c]!;
      }
      order[r] = r;
    }
    for (let c = 0; c < n; c++) {
      let [best, most] = [c, 0];
      for (let r = c; r < n; r++) {
        const size = Math.abs(re[r]![c]!) + Math.abs(im[r]![c]!);
        if (size > most) [best, most] = [r, size];
      }
      if (!(most > 1e-18)) return false;
      if (best !== c) {
        [re[c], re[best]] = [re[best]!, re[c]!];
        [im[c], im[best]] = [im[best]!, im[c]!];
        [order[c], order[best]] = [order[best]!, order[c]!];
      }
      const [a, b] = [re[c]!, im[c]!];
      const square = a[c]! ** 2 + b[c]! ** 2;
      for (let r = c + 1; r < n; r++) {
        const [p, q] = [re[r]!, im[r]!];
        const [x, y] = [p[c]!, q[c]!];
        if (!x && !y) continue;
        const f = (x * a[c]! + y * b[c]!) / square;
        const g = (y * a[c]! - x * b[c]!) / square;
        [p[c], q[c]] = [f, g];
        for (let k = c + 1; k < n; k++) {
          const [s, t] = [a[k]!, b[k]!];
          if (!s && !t) continue;
          p[k]! -= f * s - g * t;
          q[k]! -= f * t + g * s;
        }
      }
    }
    return true;
  }

  /**
   * How much of 1 that comes in at each place shows at `at`, less what shows at `less`. That is the answer to the
   * turned equations: one for all places at once. The two halves stay valid until the next call.
   */
  reach(at: number, less?: number): readonly [Float64Array, Float64Array] {
    const { re, im, order, size: n, x, y, out } = this;
    x.fill(0);
    y.fill(0);
    x[at] = 1;
    if (less !== undefined) x[less]! -= 1;
    for (let c = 0; c < n; c++) {
      let [s, t] = [x[c]!, y[c]!];
      for (let k = 0; k < c; k++) {
        const [a, b] = [re[k]![c]!, im[k]![c]!];
        if (!a && !b) continue;
        s -= a * x[k]! - b * y[k]!;
        t -= a * y[k]! + b * x[k]!;
      }
      const [a, b] = [re[c]![c]!, im[c]![c]!];
      const square = a * a + b * b;
      x[c] = (s * a + t * b) / square;
      y[c] = (t * a - s * b) / square;
    }
    for (let c = n - 1; c >= 0; c--)
      for (let k = c + 1; k < n; k++) {
        const [a, b] = [re[k]![c]!, im[k]![c]!];
        if (!a && !b) continue;
        x[c]! -= a * x[k]! - b * y[k]!;
        y[c]! -= a * y[k]! + b * x[k]!;
      }
    for (let c = 0; c < n; c++) {
      out[0][order[c]!] = x[c]!;
      out[1][order[c]!] = y[c]!;
    }
    return out;
  }
}

/** Groups of numbers that belong together. */
export class Links {
  private readonly up: Int32Array;
  constructor(count: number) {
    this.up = new Int32Array(count);
    for (let i = 0; i < count; i++) this.up[i] = i;
  }
  root(n: number): number {
    while (this.up[n] !== n) n = this.up[n] = this.up[this.up[n]!]!;
    return n;
  }
  join(a: number, b: number): void {
    this.up[this.root(a)] = this.root(b);
  }
}

export const clamp = (v: number, low = 0, high = 1): number => Math.min(high, Math.max(low, v));

/** Zero below zero, `v` above it, with a round corner that is `s` wide. */
export const above = (v: number, s: number): number => (v > 30 * s ? v : v < -30 * s ? 0 : s * Math.log1p(Math.exp(v / s)));

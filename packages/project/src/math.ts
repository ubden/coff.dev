/** Linear equations of a fixed size that are filled and solved again and again. The last column is the right side. */
export class Equations {
  readonly size: number;
  /** The determinant of what was solved last is below zero. In a circuit that is a point where nothing stays, like a ball on top of a hill. */
  hill = false;
  private readonly all: Float64Array;
  private readonly rows: Float64Array[];
  /** Rows that only say what one unknown is, and groups of the others that have nothing to do with each other. */
  private known: readonly number[] = [];
  private groups: readonly (readonly number[])[];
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

  /** Many small groups are solved much quicker than all of the rows together. */
  split(known: readonly number[], groups: readonly (readonly number[])[]): void {
    [this.known, this.groups] = [known, groups];
  }

  row(n: number): Float64Array {
    return this.rows[n]!;
  }

  clear(): void {
    this.all.fill(0);
  }

  copy(other: Equations): void {
    this.all.set(other.all);
  }

  /** Writes the unknowns into `out`. False when there is no single answer. */
  solve(out: Float64Array): boolean {
    const { rows, size } = this;
    this.hill = false;
    for (const k of this.known) out[k] = rows[k]![size]! / rows[k]![k]!;
    for (const g of this.groups) if (!this.group(g, out)) return false;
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

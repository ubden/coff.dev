/** Linear equations of a fixed size that are filled and solved again and again. The last column is the right side. */
export class Equations {
  readonly size: number;
  /** The determinant of what was solved last is below zero. In a circuit that is a point where nothing stays, like a ball on top of a hill. */
  hill = false;
  private readonly rows: Float64Array[];

  constructor(size: number) {
    this.size = size;
    const all = new Float64Array(size * (size + 1));
    this.rows = Array.from({ length: size }, (_, i) => all.subarray(i * (size + 1), (i + 1) * (size + 1)));
  }

  row(n: number): Float64Array {
    return this.rows[n]!;
  }

  clear(): void {
    for (const r of this.rows) r.fill(0);
  }

  copy(from: Equations): void {
    for (let i = 0; i < this.size; i++) this.rows[i]!.set(from.rows[i]!);
  }

  /** Writes the unknowns into `out`. False when there is no single answer. Uses the rows up. */
  solve(out: Float64Array): boolean {
    const { rows, size: n } = this;
    this.hill = false;
    for (let c = 0; c < n; c++) {
      let best = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(rows[r]![c]!) > Math.abs(rows[best]![c]!)) best = r;
      const row = rows[best]!;
      if (Math.abs(row[c]!) < 1e-18) return false;
      // Every change of places turns the sign round.
      if (row[c]! < 0 !== (best !== c)) this.hill = !this.hill;
      rows[best] = rows[c]!;
      rows[c] = row;
      for (let r = c + 1; r < n; r++) {
        const other = rows[r]!;
        if (!other[c]) continue;
        const f = other[c]! / row[c]!;
        for (let k = c; k <= n; k++) other[k]! -= f * row[k]!;
      }
    }
    for (let r = n - 1; r >= 0; r--) {
      const row = rows[r]!;
      let sum = row[n]!;
      for (let k = r + 1; k < n; k++) sum -= row[k]! * out[k]!;
      out[r] = sum / row[r]!;
    }
    return true;
  }
}

/** Groups of numbers that belong together. */
export class Links {
  private readonly up: Int32Array;
  constructor(count: number) {
    this.up = Int32Array.from({ length: count }, (_, i) => i);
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

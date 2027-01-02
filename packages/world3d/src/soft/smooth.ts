import type { Paper } from './paper.ts';

/** From here on two points belong to two things: the share by which one of them is further away, and how much the surface turns, in bytes. */
const APART = 0.012;
const TURNED = 60;
/** Along an edge, in points to each side. */
const REACH = 8;

/**
 * Takes the steps out of the edges of a finished picture. Only edges between things are touched, so that letters on a board stay as sharp as they are.
 * Along the edge that the brightness of the four neighbours shows, a few points are mixed.
 */
export class Smoother {
  private from = new Uint8ClampedArray(0);
  private edge = new Uint8Array(0);
  private w = 0;
  private h = 0;
  /** Red, green, blue and how much there is, added up. */
  private r = 0;
  private g = 0;
  private b = 0;
  private a = 0;

  smooth(paper: Paper, out: Uint8ClampedArray): void {
    const { w, h } = paper;
    [this.w, this.h] = [w, h];
    if (this.from.length !== out.length) [this.from, this.edge] = [new Uint8ClampedArray(out.length), new Uint8Array(w * h)];
    this.from.set(out);
    this.find(paper);
    const { edge } = this;
    for (let y = 1; y < h - 1; y++) for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) if (edge[i]) this.mend(x, y, i, out);
  }

  /** Marks the points at which one thing ends and another one begins. */
  private find({ w, h, near, way }: Paper): void {
    const { edge } = this;
    edge.fill(0);
    for (let y = 0; y < h - 1; y++)
      for (let x = 0, i = y * w; x < w - 1; x++, i++) {
        const p = near[i]!;
        const s = way[i]!;
        for (let k = i + 1, n = 0; n < 2; n++, k = i + w) {
          const q = near[k]!;
          if (p === q && s === way[k]) continue;
          const far = p > q ? p - q > APART * p : q - p > APART * q;
          if (!far) {
            const t = way[k]!;
            if (s === t || !p) continue;
            const [a, b, c] = [(s & 255) - (t & 255), ((s >> 8) & 255) - ((t >> 8) & 255), ((s >> 16) & 255) - ((t >> 16) & 255)];
            if ((a < 0 ? -a : a) + (b < 0 ? -b : b) + (c < 0 ? -c : c) <= TURNED) continue;
          }
          edge[i] = edge[k] = 1;
        }
      }
  }

  /** How bright a point is. What is not there has no light: the page behind it is seen. */
  private luma(i: number): number {
    const { from } = this;
    return ((from[4 * i]! * 77 + from[4 * i + 1]! * 151 + from[4 * i + 2]! * 28) * from[4 * i + 3]!) / 16_646_400;
  }

  private one(at: number, much: number): void {
    const { from } = this;
    const there = from[4 * at + 3]! * much;
    this.r += from[4 * at]! * there;
    this.g += from[4 * at + 1]! * there;
    this.b += from[4 * at + 2]! * there;
    this.a += there;
  }

  /** Adds what is seen between four points. */
  private add(x: number, y: number): void {
    const { w, h } = this;
    const u = x < 0 ? 0 : x > w - 1.001 ? w - 1.001 : x;
    const v = y < 0 ? 0 : y > h - 1.001 ? h - 1.001 : y;
    const at = (v | 0) * w + (u | 0);
    const [a, b] = [u - (u | 0), v - (v | 0)];
    this.one(at, (1 - a) * (1 - b));
    this.one(at + 1, a * (1 - b));
    this.one(at + w, (1 - a) * b);
    this.one(at + w + 1, a * b);
  }

  private mend(x: number, y: number, i: number, out: Uint8ClampedArray): void {
    const { w } = this;
    const nw = this.luma(i - w - 1);
    const ne = this.luma(i - w + 1);
    const sw = this.luma(i + w - 1);
    const se = this.luma(i + w + 1);
    const m = this.luma(i);
    const least = Math.min(nw, ne, sw, se, m);
    const most = Math.max(nw, ne, sw, se, m);
    if (most - least < Math.max(0.03, most * 0.1)) return;
    let dx = sw + se - nw - ne;
    let dy = nw + sw - ne - se;
    const scale = 1 / (Math.min(Math.abs(dx), Math.abs(dy)) + Math.max((nw + ne + sw + se) / 32, 1 / 128));
    dx = Math.max(-REACH, Math.min(REACH, dx * scale));
    dy = Math.max(-REACH, Math.min(REACH, dy * scale));
    this.r = this.g = this.b = this.a = 0;
    this.add(x - dx / 6, y - dy / 6);
    this.add(x + dx / 6, y + dy / 6);
    const [r, g, b, a] = [this.r, this.g, this.b, this.a];
    this.add(x - dx / 2, y - dy / 2);
    this.add(x + dx / 2, y + dy / 2);
    const wide = (this.r * 77 + this.g * 151 + this.b * 28) / (4 * 16_646_400);
    // Too far along the edge something else was met.
    const narrow = wide < least || wide > most;
    const all = narrow ? a : this.a;
    out[4 * i + 3] = all / (narrow ? 2 : 4);
    if (!all) return;
    out[4 * i] = (narrow ? r : this.r) / all;
    out[4 * i + 1] = (narrow ? g : this.g) / all;
    out[4 * i + 2] = (narrow ? b : this.b) / all;
  }
}

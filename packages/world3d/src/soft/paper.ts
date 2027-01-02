/** Triangles on a grid of points, drawn by the processor. Nothing here knows what they belong to. */

/** What is seen at each point of a picture. */
export class Paper {
  readonly w: number;
  readonly h: number;
  /** One over the distance from the eye, so the larger one is in front. 0: nothing is there. */
  readonly near: Float32Array;
  /** Red, green and blue as on the screen, above them how much of a metal it is in six bits, and the two bits of `KIND`. */
  readonly skin: Uint32Array;
  /** Where the surface looks, a byte for each direction, and above them which light of its own it has. */
  readonly way: Uint32Array;

  /** `plain`: only how near everything is, for shadows. */
  constructor(w: number, h: number, plain = false) {
    [this.w, this.h] = [w, h];
    this.near = new Float32Array(w * h);
    this.skin = new Uint32Array(plain ? 0 : w * h);
    this.way = new Uint32Array(plain ? 0 : w * h);
  }
}

/** It takes the light of the room, or it is as bright as it is. */
export const KIND = { lit: 1 << 30, plain: 2 << 30 } as const;

/** One size of a texture. Each is half as large as the one before. */
export interface Level {
  w: number;
  h: number;
  data: Uint32Array;
}

/** The corners of a body on the picture. */
export class Corners {
  /** Points of the picture, and one over the distance. 0 when the corner is behind the eye. */
  x = new Float32Array(0);
  y = new Float32Array(0);
  near = new Float32Array(0);
  /** Three numbers each, as long as 1. */
  way = new Float32Array(0);
  /** Two numbers each. */
  uv = new Float32Array(0);
  /** The same corners before they are divided by the distance, which comes last. */
  private raw = new Float32Array(0);
  private count = 0;
  private half: readonly [number, number] = [0, 0];

  private hold(count: number): void {
    this.count = count;
    if (this.x.length >= count + 4) return;
    const most = Math.ceil(count * 1.4) + 64;
    [this.x, this.y, this.near] = [new Float32Array(most), new Float32Array(most), new Float32Array(most)];
    [this.way, this.uv, this.raw] = [new Float32Array(3 * most), new Float32Array(2 * most), new Float32Array(3 * most)];
  }

  /** `m`: from the body to the picture, as the library orders its sixteen numbers. `nearest`: what is closer to the eye is not seen. */
  see(at: ArrayLike<number>, m: ArrayLike<number>, w: number, h: number, nearest: number): void {
    const count = at.length / 3;
    this.hold(count);
    const { raw } = this;
    this.half = [w / 2, h / 2];
    const [a0, a1, a3, b0, b1, b3] = [m[0]!, m[1]!, m[3]!, m[4]!, m[5]!, m[7]!];
    const [c0, c1, c3, d0, d1, d3] = [m[8]!, m[9]!, m[11]!, m[12]!, m[13]!, m[15]!];
    for (let i = 0, k = 0; i < count; i++, k += 3) {
      const [x, y, z] = [at[k]!, at[k + 1]!, at[k + 2]!];
      raw[k] = a0 * x + b0 * y + c0 * z + d0;
      raw[k + 1] = a1 * x + b1 * y + c1 * z + d1;
      raw[k + 2] = a3 * x + b3 * y + c3 * z + d3;
      this.settle(i, nearest);
    }
  }

  private settle(i: number, nearest: number): void {
    const { raw, half } = this;
    const far = raw[3 * i + 2]!;
    if (far < nearest) return void (this.near[i] = 0);
    const near = 1 / far;
    this.near[i] = near;
    this.x[i] = half[0] * (1 + raw[3 * i]! * near);
    this.y[i] = half[1] * (1 - raw[3 * i + 1]! * near);
  }

  /** Seen from a light far away: nothing becomes smaller, and `near` says how close to it a corner is. */
  cast(at: ArrayLike<number>, m: ArrayLike<number>, size: number): void {
    const count = at.length / 3;
    this.hold(count);
    for (let i = 0, k = 0; i < count; i++, k += 3) {
      const [x, y, z] = [at[k]!, at[k + 1]!, at[k + 2]!];
      this.x[i] = size * (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!);
      this.y[i] = size * (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!);
      this.near[i] = 2 - (m[2]! * x + m[6]! * y + m[10]! * z + m[14]!);
    }
  }

  /** `m`: the nine numbers that turn where a surface looks. */
  turn(ways: ArrayLike<number>, m: ArrayLike<number>): void {
    const { way } = this;
    for (let k = 0; k < ways.length; k += 3) {
      const [x, y, z] = [ways[k]!, ways[k + 1]!, ways[k + 2]!];
      const a = m[0]! * x + m[3]! * y + m[6]! * z;
      const b = m[1]! * x + m[4]! * y + m[7]! * z;
      const c = m[2]! * x + m[5]! * y + m[8]! * z;
      const one = 1 / (Math.sqrt(a * a + b * b + c * c) || 1);
      way[k] = a * one;
      way[k + 1] = b * one;
      way[k + 2] = c * one;
    }
  }

  /** What is left of a triangle that reaches behind the eye: up to four corners, one after the other from the number that comes back. */
  cut(corners: readonly [number, number, number], nearest: number): { from: number; count: number } {
    const { raw, way, uv, count: from } = this;
    let count = 0;
    const put = (a: number, b: number, share: number) => {
      const i = from + count++;
      const mix = (list: Float32Array, width: number) => {
        for (let k = 0; k < width; k++) list[width * i + k] = list[width * a + k]! * (1 - share) + list[width * b + k]! * share;
      };
      mix(raw, 3);
      mix(way, 3);
      mix(uv, 2);
      this.settle(i, nearest * 0.999);
    };
    corners.forEach((a, i) => {
      const b = corners[(i + 1) % 3]!;
      const [p, q] = [raw[3 * a + 2]! - nearest, raw[3 * b + 2]! - nearest];
      if (p >= 0) put(a, a, 0);
      if (p >= 0 !== q >= 0) put(a, b, p / (p - q));
    });
    return { from, count };
  }
}

const pack = (x: number, y: number, z: number): number => ((x * 127 + 128) & 255) | (((y * 127 + 128) & 255) << 8) | (((z * 127 + 128) & 255) << 16);

/** The size of a texture at which one of its points is about one of the picture. `share`: how many points of the largest one there are for one of the picture. */
export const levelFor = (levels: readonly Level[], share: number): Level => levels[Math.max(0, Math.min(levels.length - 1, Math.floor(0.5 * Math.log2(Math.max(1, share)) + 0.25)))]!;

/** How a number changes from one point of a triangle to the next. */
interface Slope {
  start: number;
  dx: number;
  dy: number;
}

/** Draws one triangle after the other: first `take`, then what it is to become. */
export class Pen {
  private readonly c: Corners;
  paper: Paper;
  private a = 0;
  private b = 0;
  private d = 0;
  private x0 = 0;
  private y0 = 0;
  private ux = 0;
  private uy = 0;
  private vx = 0;
  private vy = 0;
  /** Twice the area, with its sign. */
  private area = 0;
  /** The same corners from the top down. */
  private tx = 0;
  private ty = 0;
  private mx = 0;
  private my = 0;
  private long = 0;
  private upper = 0;
  private lower = 0;
  private turn = 0;
  private first = 0;
  private last = 0;
  private from = 0;
  private to = 0;

  constructor(corners: Corners, paper: Paper) {
    [this.c, this.paper] = [corners, paper];
  }

  /** False for a triangle with a corner behind the eye, without area, outside of the picture, or that shows its wrong side. `turned`: the sign of its area, 0 takes both. */
  take(a: number, b: number, d: number, turned: number): boolean {
    const { x, y, near } = this.c;
    const { w, h } = this.paper;
    if (!(near[a]! > 0 && near[b]! > 0 && near[d]! > 0)) return false;
    const [ax, ay, bx, by, cx, cy] = [x[a]!, y[a]!, x[b]!, y[b]!, x[d]!, y[d]!];
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (turned ? area * turned <= 0 : area === 0) return false;
    if ((ax < 0 && bx < 0 && cx < 0) || (ax > w && bx > w && cx > w)) return false;
    let [px, py, qx, qy, rx, ry] = [ax, ay, bx, by, cx, cy];
    if (qy < py) [px, py, qx, qy] = [qx, qy, px, py];
    if (ry < py) [px, py, rx, ry] = [rx, ry, px, py];
    if (ry < qy) [qx, qy, rx, ry] = [rx, ry, qx, qy];
    this.first = Math.max(0, Math.ceil(py - 0.5));
    this.last = Math.min(h, Math.ceil(ry - 0.5));
    if (this.first >= this.last) return false;
    [this.a, this.b, this.d, this.area] = [a, b, d, area];
    [this.x0, this.y0, this.ux, this.uy, this.vx, this.vy] = [ax, ay, bx - ax, by - ay, cx - ax, cy - ay];
    [this.tx, this.ty, this.mx, this.my] = [px, py, qx, qy];
    this.turn = Math.ceil(qy - 0.5);
    this.long = (rx - px) / (ry - py);
    this.upper = (qx - px) / (qy - py);
    this.lower = (rx - qx) / (ry - qy);
    return true;
  }

  /** Finds the points of a line whose middles lie inside. Two triangles that share an edge share no point and leave none out. */
  private line(y: number): boolean {
    const m = y + 0.5;
    const p = this.tx + (m - this.ty) * this.long;
    const q = y < this.turn ? this.tx + (m - this.ty) * this.upper : this.mx + (m - this.my) * this.lower;
    this.from = Math.max(0, Math.ceil((p < q ? p : q) - 0.5));
    this.to = Math.min(this.paper.w, Math.ceil((p < q ? q : p) - 0.5));
    return this.from < this.to;
  }

  private slope(a: number, b: number, d: number): Slope {
    const dx = ((b - a) * this.vy - (d - a) * this.uy) / this.area;
    const dy = ((d - a) * this.ux - (b - a) * this.vx) / this.area;
    return { dx, dy, start: a - (this.x0 - 0.5) * dx - (this.y0 - 0.5) * dy };
  }

  private nearness(closer: number): Slope {
    const { near } = this.c;
    return this.slope(near[this.a]! * closer, near[this.b]! * closer, near[this.d]! * closer);
  }

  /** The size of a texture that suits this triangle, and how its two numbers change, each divided by the distance. */
  private cloth(levels: readonly Level[]): { level: Level; u: Slope; v: Slope } {
    const { a, b, d } = this;
    const { uv, near } = this.c;
    const [au, av, bu, bv, du, dv] = [uv[2 * a]!, 1 - uv[2 * a + 1]!, uv[2 * b]!, 1 - uv[2 * b + 1]!, uv[2 * d]!, 1 - uv[2 * d + 1]!];
    const size = Math.abs((bu - au) * (dv - av) - (du - au) * (bv - av)) * levels[0]!.w * levels[0]!.h;
    const level = levelFor(levels, size / Math.abs(this.area));
    const [na, nb, nd] = [near[a]!, near[b]!, near[d]!];
    return { level, u: this.slope(au * na * level.w, bu * nb * level.w, du * nd * level.w), v: this.slope(av * na * level.h, bv * nb * level.h, dv * nd * level.h) };
  }

  /** Something that hides what is behind it. `closer`: a little more than 1 for what lies on something else. */
  solid(skin: number, light: number, closer: number, levels: readonly Level[] | undefined): void {
    const { a, b, d } = this;
    const { way } = this.c;
    const { near, skin: skins, way: ways, w } = this.paper;
    const n = this.nearness(closer);
    const [ax, ay, az] = [way[3 * a]!, way[3 * a + 1]!, way[3 * a + 2]!];
    const [bx, by, bz] = [way[3 * b]!, way[3 * b + 1]!, way[3 * b + 2]!];
    const [cx, cy, cz] = [way[3 * d]!, way[3 * d + 1]!, way[3 * d + 2]!];
    const even = Math.abs(ax - bx) + Math.abs(ay - by) + Math.abs(az - bz) + Math.abs(ax - cx) + Math.abs(ay - cy) + Math.abs(az - cz) < 0.02;
    const shine = light << 24;
    const same = pack(ax, ay, az) | shine;
    const i = even ? undefined : this.slope(ax, bx, cx);
    const j = even ? undefined : this.slope(ay, by, cy);
    const k = even ? undefined : this.slope(az, bz, cz);
    if (!levels) {
      for (let y = this.first; y < this.last; y++) {
        if (!this.line(y)) continue;
        let z = n.start + this.from * n.dx + y * n.dy;
        for (let x = this.from, at = y * w + x; x < this.to; x++, at++, z += n.dx) {
          if (z <= near[at]!) continue;
          near[at] = z;
          skins[at] = skin;
          ways[at] = i ? pack(i.start + x * i.dx + y * i.dy, j!.start + x * j!.dx + y * j!.dy, k!.start + x * k!.dx + y * k!.dy) | shine : same;
        }
      }
      return;
    }
    const { level, u, v } = this.cloth(levels);
    const { data, w: tw, h: th } = level;
    const top = skin & 0xff000000;
    for (let y = this.first; y < this.last; y++) {
      if (!this.line(y)) continue;
      const { from } = this;
      let z = n.start + from * n.dx + y * n.dy;
      let us = u.start + from * u.dx + y * u.dy;
      let vs = v.start + from * v.dx + y * v.dy;
      for (let x = from, at = y * w + x; x < this.to; x++, at++, z += n.dx, us += u.dx, vs += v.dx) {
        if (z <= near[at]!) continue;
        near[at] = z;
        const far = closer / z;
        let tx = (us * far) | 0;
        let ty = (vs * far) | 0;
        if (tx < 0) tx = 0;
        else if (tx >= tw) tx = tw - 1;
        if (ty < 0) ty = 0;
        else if (ty >= th) ty = th - 1;
        skins[at] = (data[ty * tw + tx]! & 0xffffff) | top;
        ways[at] = i ? pack(i.start + x * i.dx + y * i.dy, j!.start + x * j!.dx + y * j!.dy, k!.start + x * k!.dx + y * k!.dy) | shine : same;
      }
    }
  }

  /** Only how near it is. */
  shade(): void {
    const { near, w } = this.paper;
    const n = this.nearness(1);
    for (let y = this.first; y < this.last; y++) {
      if (!this.line(y)) continue;
      let z = n.start + this.from * n.dx + y * n.dy;
      for (let at = y * w + this.from, end = y * w + this.to; at < end; at++, z += n.dx) if (z > near[at]!) near[at] = z;
    }
  }

  /** Something that lets light through, over the finished picture. The colour is one of the screen; a texture is multiplied with it. */
  glass(out: Uint8ClampedArray, r: number, g: number, b: number, alpha: number, closer: number, levels: readonly Level[] | undefined): void {
    const { near, w } = this.paper;
    const n = this.nearness(closer);
    const cloth = levels && this.cloth(levels);
    const [u, v] = [cloth?.u, cloth?.v];
    const [data, tw, th] = [cloth?.level.data, cloth?.level.w ?? 0, cloth?.level.h ?? 0];
    for (let y = this.first; y < this.last; y++) {
      if (!this.line(y)) continue;
      const { from } = this;
      let z = n.start + from * n.dx + y * n.dy;
      for (let x = from, at = y * w + x; x < this.to; x++, at++, z += n.dx) {
        if (z <= near[at]!) continue;
        if (!data) {
          over(out, 4 * at, r, g, b, alpha);
          continue;
        }
        const far = closer / z;
        const tx = Math.max(0, Math.min(tw - 1, ((u!.start + x * u!.dx + y * u!.dy) * far) | 0));
        const ty = Math.max(0, Math.min(th - 1, ((v!.start + x * v!.dx + y * v!.dy) * far) | 0));
        const t = data[ty * tw + tx]!;
        const through = (t >>> 24) / 255;
        if (through > 0.004) over(out, 4 * at, ((t & 255) * r) / 255, (((t >> 8) & 255) * g) / 255, (((t >> 16) & 255) * b) / 255, alpha * through);
      }
    }
  }

  /** As dark as somebody says for each point: for shadows on nothing. */
  veil(out: Uint8ClampedArray, dark: (x: number, y: number, near: number) => number): void {
    const { near, w } = this.paper;
    const n = this.nearness(1);
    for (let y = this.first; y < this.last; y++) {
      if (!this.line(y)) continue;
      let z = n.start + this.from * n.dx + y * n.dy;
      for (let x = this.from, at = y * w + x; x < this.to; x++, at++, z += n.dx) {
        const alpha = z > near[at]! ? dark(x, y, z) : 0;
        if (alpha > 0.004) over(out, 4 * at, 0, 0, 0, alpha);
      }
    }
  }
}

/** Puts a colour over a point that may be empty so far. */
export function over(out: Uint8ClampedArray, at: number, r: number, g: number, b: number, alpha: number): void {
  const under = (out[at + 3]! / 255) * (1 - alpha);
  const all = alpha + under;
  out[at] = (r * alpha + out[at]! * under) / all;
  out[at + 1] = (g * alpha + out[at + 1]! * under) / all;
  out[at + 2] = (b * alpha + out[at + 2]! * under) / all;
  out[at + 3] = all * 255;
}

import { KIND, type Paper } from './paper.ts';

type Three = readonly [number, number, number];

/** How bright each byte of a screen colour is, and the byte for each of 4096 steps of brightness. */
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => (i <= 10 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));
const STEPS = 4095;
const BYTE = Uint8Array.from({ length: STEPS + 2 }, (_, i) => Math.round(255 * (i / STEPS <= 0.0031308 ? (12.92 * i) / STEPS : 1.055 * (i / STEPS) ** (1 / 2.4) - 0.055)));
export const byteOf = (v: number): number => BYTE[v >= 1 ? STEPS : v > 0 ? (v * STEPS + 0.5) | 0 : 0]!;

/** How much light comes from the room around a scene for a surface that looks there. Measured on a white ball in the room that the graphics card paints; no spot of it is further off than a tenth. */
const roomAt = (x: number, y: number, z: number): number => 1.02 + 0.08 * x + 0.54 * y + 0.5 * z + 0.05 * x * y + 0.27 * y * z - 0.09 * z * x - 0.03 * y * y - 0.17 * (x * x - z * z);

/** What an eye sees in front of it: where it is, and how far it has to go to the right, up and ahead for one step of distance. */
export interface Eye {
  at: Three;
  right: Three;
  up: Three;
  ahead: Three;
}

/** The light of a place, and what it does with the things in it. All colours are brightness, already divided by pi. */
export class Lights {
  exposure = 0.9;
  room = 0.5;
  sunWay: Three = [0, 1, 0];
  sun: Three = [0, 0, 0];
  sky: Three = [0, 0, 0];
  ground: Three = [0, 0, 0];
  /** Place and colour of each lamp. */
  lamps: { at: Three; color: Three }[] = [];
  /** The light of its own of each thing that has some, by its number. */
  own = new Float32Array(3 * 256);
  /** How near everything is to the sun, from the room to that picture, and how many millimetres one of its points is. */
  shadow: { paper: Paper; m: ArrayLike<number>; point: number; deep: number } | undefined;
  eye: Eye = { at: [0, 0, 0], right: [1, 0, 0], up: [0, 1, 0], ahead: [0, 0, -1] };

  /** How much of the sun reaches a place, 0 to 1. */
  sunAt(x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
    const { shadow } = this;
    if (!shadow) return 1;
    const { m, paper, point, deep } = shadow;
    const size = paper.w;
    // A little above the surface, or it would lie in its own shadow.
    const [px, py, pz] = [x + 1.6 * point * nx, y + 1.6 * point * ny, z + 1.6 * point * nz];
    const u = size * (m[0]! * px + m[4]! * py + m[8]! * pz + m[12]!) - 0.5;
    const v = size * (m[1]! * px + m[5]! * py + m[9]! * pz + m[13]!) - 0.5;
    if (!(u >= 0 && v >= 0 && u < size - 1 && v < size - 1)) return 1;
    const own = 2 - (m[2]! * px + m[6]! * py + m[10]! * pz + m[14]!) + (0.6 * point) / deep;
    const [i, k] = [u | 0, v | 0];
    const [a, b] = [u - i, v - k];
    const at = k * size + i;
    const { near } = paper;
    return (near[at]! <= own ? (1 - a) * (1 - b) : 0) + (near[at + 1]! <= own ? a * (1 - b) : 0) + (near[at + size]! <= own ? (1 - a) * b : 0) + (near[at + size + 1]! <= own ? a * b : 0);
  }

  /** The colour on the screen of a bit of surface, as red, green and blue from the lowest byte up. `color`: the same of the surface itself. */
  shine(color: number, metal: number, light: number, nx: number, ny: number, nz: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, shaded: boolean): number {
    const { sunWay, sun, sky, ground, lamps, own, room } = this;
    const [ar, ag, ab] = [LINEAR[color & 255]!, LINEAR[(color >> 8) & 255]!, LINEAR[(color >> 16) & 255]!];
    const up = 0.5 + 0.5 * ny;
    const around = room * roomAt(nx, ny, nz);
    let r = around + ground[0] + (sky[0] - ground[0]) * up;
    let g = around + ground[1] + (sky[1] - ground[1]) * up;
    let b = around + ground[2] + (sky[2] - ground[2]) * up;
    const facing = nx * sunWay[0] + ny * sunWay[1] + nz * sunWay[2];
    let sunny = 0;
    if (facing > 0 && sun[0] > 0) {
      sunny = shaded ? this.sunAt(x, y, z, nx, ny, nz) : 1;
      const much = facing * sunny;
      r += sun[0] * much;
      g += sun[1] * much;
      b += sun[2] * much;
    }
    for (let i = 0; i < lamps.length; i++) {
      const { at, color } = lamps[i]!;
      const [dx, dy, dz] = [at[0] - x, at[1] - y, at[2] - z];
      const turned = dx * nx + dy * ny + dz * nz;
      if (turned <= 0) continue;
      const far = dx * dx + dy * dy + dz * dz;
      const much = turned / (far * Math.sqrt(far));
      r += color[0] * much;
      g += color[1] * much;
      b += color[2] * much;
    }
    // What it throws back like a mirror: all of it for a metal, a little for everything else.
    const back = 2 * (vx * nx + vy * ny + vz * nz);
    const long = 1 / Math.sqrt(vx * vx + vy * vy + vz * vz);
    const [mx, my, mz] = [(vx - back * nx) * long, (vy - back * ny) * long, (vz - back * nz) * long];
    let mirror = 0.9 * room * roomAt(mx, my, mz);
    if (metal > 0 && sunny > 0) {
      const at = mx * sunWay[0] + my * sunWay[1] + mz * sunWay[2];
      if (at > 0) mirror += sunny * 2.2 * sun[0] * at ** 12;
    }
    const plain = 1 - metal;
    const gloss = 0.035 * plain * mirror;
    r = ar * (r * plain + mirror * metal) + gloss;
    g = ag * (g * plain + mirror * metal) + gloss;
    b = ab * (b * plain + mirror * metal) + gloss;
    if (light) {
      r += own[3 * light]!;
      g += own[3 * light + 1]!;
      b += own[3 * light + 2]!;
    }
    return this.tone(r, g, b);
  }

  /** From brightness to the screen: what is too bright becomes white little by little. The same way as the one of the graphics card. */
  private tone(r: number, g: number, b: number): number {
    r *= this.exposure;
    g *= this.exposure;
    b *= this.exposure;
    const least = r < g ? (r < b ? r : b) : g < b ? g : b;
    const off = least < 0.08 ? least - 6.25 * least * least : 0.04;
    r -= off;
    g -= off;
    b -= off;
    const peak = r > g ? (r > b ? r : b) : g > b ? g : b;
    if (peak > 0.76) {
      const most = 1 - 0.0576 / (peak - 0.52);
      const less = most / peak;
      const white = 1 - 1 / (0.15 * (peak - most) + 1);
      r = r * less * (1 - white) + most * white;
      g = g * less * (1 - white) + most * white;
      b = b * less * (1 - white) + most * white;
    }
    return byteOf(r) | (byteOf(g) << 8) | (byteOf(b) << 16);
  }

  /** Lights everything that was drawn. `out`: four bytes for each point. */
  light(paper: Paper, out: Uint32Array): void {
    const { w, h, near, skin, way } = paper;
    const { at, right, up, ahead } = this.eye;
    for (let y = 0, i = 0; y < h; y++) {
      const ty = 1 - (2 * y + 1) / h;
      const [lx, ly, lz] = [ahead[0] + ty * up[0], ahead[1] + ty * up[1], ahead[2] + ty * up[2]];
      for (let x = 0; x < w; x++, i++) {
        const n = near[i]!;
        if (n === 0) {
          out[i] = 0;
          continue;
        }
        const s = skin[i]!;
        if (s >>> 31) {
          out[i] = (s & 0xffffff) | 0xff000000;
          continue;
        }
        const tx = (2 * x + 1) / w - 1;
        const [vx, vy, vz] = [lx + tx * right[0], ly + tx * right[1], lz + tx * right[2]];
        const far = 1 / n;
        const q = way[i]!;
        let [nx, ny, nz] = [((q & 255) - 128) / 127, (((q >> 8) & 255) - 128) / 127, (((q >> 16) & 255) - 128) / 127];
        // The wrong side of something thin.
        if (nx * vx + ny * vy + nz * vz > 0.3) [nx, ny, nz] = [-nx, -ny, -nz];
        out[i] = this.shine(s, ((s >> 24) & 63) / 63, q >>> 24, nx, ny, nz, at[0] + vx * far, at[1] + vy * far, at[2] + vz * far, vx, vy, vz, true) | 0xff000000;
      }
    }
  }
}

/** What `Paper` keeps of a surface. `color`: red, green and blue from the highest byte down, as in the web. */
export const skinOf = (color: number, metal: number, plain: boolean): number => (plain ? KIND.plain : KIND.lit) | (Math.round(63 * metal) << 24) | ((color & 255) << 16) | (color & 0xff00) | (color >> 16);

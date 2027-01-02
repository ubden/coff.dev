import type * as THREE from 'three';
import type { Level } from './paper.ts';

/** Textures are never larger than this here: the processor reads every point of them. */
const LONGEST = 1024;

/** The drawings on the things, in all sizes. */
export class Cloths {
  private readonly known = new WeakMap<THREE.Texture, { version: number; levels: Level[] | undefined }>();
  private sheet: CanvasRenderingContext2D | undefined;

  /** Undefined while there is nothing on it. */
  of(texture: THREE.Texture): readonly Level[] | undefined {
    const old = this.known.get(texture);
    if (old?.version === texture.version) return old.levels;
    const first = this.read(texture.image as HTMLCanvasElement | { width: number; height: number; data: ArrayLike<number> } | null);
    const levels = first && smaller(first);
    this.known.set(texture, { version: texture.version, levels });
    return levels;
  }

  private read(image: HTMLCanvasElement | { width: number; height: number; data: ArrayLike<number> } | null): Level | undefined {
    if (!image?.width || !image.height) return undefined;
    if ('data' in image) {
      // The first line of such a list is the lowest one of the picture.
      const { width: w, height: h } = image;
      const data = new Uint32Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const k = 4 * ((h - 1 - y) * w + x);
        data[y * w + x] = image.data[k]! | (image.data[k + 1]! << 8) | (image.data[k + 2]! << 16) | (image.data[k + 3]! << 24);
      }
      return { w, h, data };
    }
    const scale = Math.min(1, LONGEST / Math.max(image.width, image.height));
    const [w, h] = [Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale))];
    this.sheet ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const { sheet } = this;
    if (sheet.canvas.width < w || sheet.canvas.height < h) [sheet.canvas.width, sheet.canvas.height] = [Math.max(w, sheet.canvas.width), Math.max(h, sheet.canvas.height)];
    sheet.imageSmoothingQuality = 'high';
    sheet.clearRect(0, 0, w, h);
    sheet.drawImage(image, 0, 0, w, h);
    return { w, h, data: new Uint32Array(sheet.getImageData(0, 0, w, h).data.buffer) };
  }
}

/** A texture and the same one half, a quarter and so on as large. What cannot be seen does not colour what can. */
export function smaller(first: Level): Level[] {
  const levels = [first];
  for (let from = first; from.w > 2 && from.h > 2; ) {
    const [w, h] = [from.w >> 1, from.h >> 1];
    const data = new Uint32Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const at = 2 * y * from.w + 2 * x;
        const four = [from.data[at]!, from.data[at + 1]!, from.data[at + from.w]!, from.data[at + from.w + 1]!];
        let [r, g, b, a] = [0, 0, 0, 0];
        for (const c of four) {
          const much = c >>> 24;
          r += (c & 255) * much;
          g += ((c >> 8) & 255) * much;
          b += ((c >> 16) & 255) * much;
          a += much;
        }
        data[y * w + x] = a ? Math.round(r / a) | (Math.round(g / a) << 8) | (Math.round(b / a) << 16) | (Math.round(a / 4) << 24) : 0;
      }
    levels.push((from = { w, h, data }));
  }
  return levels;
}

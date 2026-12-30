import { takes } from '../core.ts';
import type { Machine, Ref } from '../machine.ts';
import { Gfx } from './gfx.ts';

/** Red, green and blue from 0 to 255 as a color of 16 bits. */
export const color565 = (r: number, g: number, b: number): number => ((r & 0xf8) << 8) | ((g & 0xfc) << 3) | ((b & 255) >> 3);

/**
 * Drawing on something with a color of 16 bits for each dot. The chip of the display does the turning, so
 * everything is given in places as the program counts them.
 */
export abstract class ColorGfx extends Gfx {
  /** Fills an area that lies completely on the display. */
  protected abstract block(x: number, y: number, w: number, h: number, color: number): void;
  /** Puts colors into such an area, line by line. */
  protected abstract image(x: number, y: number, w: number, h: number, colors: Uint16Array): void;

  /** Only the way without turning needs this. */
  protected dot(x: number, y: number, color: number): void {
    this.block(x, y, 1, 1, color);
  }

  protected override spend(m: Machine): void {
    takes(m, 4 + this.work * 0.8, 0.5 + this.work * 0.02);
  }

  override pixel(x: number, y: number, color: number): void {
    this.work++;
    if (x >= 0 && y >= 0 && x < this.width && y < this.height) this.block(x, y, 1, 1, color);
  }

  override rect(x: number, y: number, w: number, h: number, color: number): void {
    // Negative sizes go to the other side.
    if (w < 0) [x, w] = [x + w + 1, -w];
    if (h < 0) [y, h] = [y + h + 1, -h];
    const [left, top] = [Math.max(0, x), Math.max(0, y)];
    const [right, bottom] = [Math.min(this.width, x + w), Math.min(this.height, y + h)];
    this.work++;
    if (right > left && bottom > top) this.block(left, top, right - left, bottom - top, color);
  }

  /** A picture with a color for each dot. `swap`: the two bytes of each color are the wrong way round. */
  override colors(x: number, y: number, list: Ref, w: number, h: number, swap = false, clear?: number): void {
    const [left, top] = [Math.max(0, x), Math.max(0, y)];
    const [right, bottom] = [Math.min(this.width, x + w), Math.min(this.height, y + h)];
    if (right <= left || bottom <= top || w <= 0 || h <= 0) return;
    // A list that is too short is found at its end, before anything is drawn.
    this.byte(list, w * h - 1);
    const out = new Uint16Array((right - left) * (bottom - top));
    let n = 0;
    for (let j = top; j < bottom; j++)
      for (let i = left; i < right; i++) {
        const c = this.byte(list, (j - y) * w + i - x) & 0xffff;
        out[n++] = swap ? (c >> 8) | ((c & 255) << 8) : c;
      }
    if (clear === undefined) return this.image(left, top, right - left, bottom - top, out);
    // Dots with the clear color stay as they are: only the pieces between them are drawn.
    this.pieces(left, top, right - left, bottom - top, out, clear);
  }

  protected pieces(x: number, y: number, w: number, h: number, colors: Uint16Array, clear: number): void {
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; ) {
        if (colors[j * w + i] === clear) {
          i++;
          continue;
        }
        let end = i;
        while (end < w && colors[j * w + end] !== clear) end++;
        this.image(x + i, y + j, end - i, 1, colors.subarray(j * w + i, j * w + end));
        i = end;
      }
  }
}

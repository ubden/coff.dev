import { BLEED, drawItem } from './compose.ts';
import type { PropValues } from './props.ts';
import { toCanvas } from './render.ts';
import type { Item } from './types.ts';

/** The drawing as a picture with BLEED millimetres of room on every side. */
export function paintItem(item: Item, props: PropValues | undefined, pixelsPerMm: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil((item.size[0] + 2 * BLEED) * pixelsPerMm);
  canvas.height = Math.ceil((item.size[1] + 2 * BLEED) * pixelsPerMm);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(pixelsPerMm, pixelsPerMm);
  ctx.translate(BLEED, BLEED);
  toCanvas(drawItem(item, props), ctx);
  return canvas;
}

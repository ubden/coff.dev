import { BLEED, drawItem, drawTurning } from './compose.ts';
import type { Op } from './pen.ts';
import type { PropValues } from './props.ts';
import { toCanvas } from './render.ts';
import type { Turning } from './symbols/index.ts';
import type { Item } from './types.ts';

/** The drawing as a picture with BLEED millimetres of room on every side. `still`: without the pieces that turn. */
export const paintItem = (item: Item, props: PropValues | undefined, pixelsPerMm: number, still = false): HTMLCanvasElement =>
  paint(item.size[0] + 2 * BLEED, item.size[1] + 2 * BLEED, [BLEED, BLEED], pixelsPerMm, drawItem(item, props, still));

/** A piece that turns, with its axis in the middle of a square. */
export const paintTurning = (turning: Turning, pixelsPerMm: number): HTMLCanvasElement => {
  const side = 2 * (turning.reach + 1);
  return paint(side, side, [side / 2, side / 2], pixelsPerMm, drawTurning(turning));
};

function paint(width: number, height: number, [x, y]: [number, number], pixelsPerMm: number, ops: Op[]): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width * pixelsPerMm);
  canvas.height = Math.ceil(height * pixelsPerMm);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(pixelsPerMm, pixelsPerMm);
  ctx.translate(x, y);
  toCanvas(ops, ctx);
  return canvas;
}

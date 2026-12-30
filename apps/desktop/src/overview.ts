import type { Sight } from '@coff/canvas';

/** What a small map has to show, or nothing while everything is on the screen anyway. */
export function overviewOf(boxes: readonly Sight[], view: Sight): Sight | undefined {
  const inside = ([x, y, w, h]: Sight) => x >= view[0] && y >= view[1] && x + w <= view[0] + view[2] && y + h <= view[1] + view[3];
  if (!boxes.length || boxes.every(inside)) return undefined;
  const all = [...boxes, view];
  const [x, y] = [Math.min(...all.map((b) => b[0])), Math.min(...all.map((b) => b[1]))];
  const [right, low] = [Math.max(...all.map((b) => b[0] + b[2])), Math.max(...all.map((b) => b[1] + b[3]))];
  return [x, y, right - x, low - y];
}

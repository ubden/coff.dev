/** Steps of 1, 2 or 5 that part the height into two to six. */
export function stepOf(height: number): number {
  const ten = 10 ** Math.floor(Math.log10(height / 3));
  return [1, 2, 5, 10].map((n) => n * ten).find((s) => height / s <= 6) ?? 10 * ten;
}

export interface Span {
  low: number;
  high: number;
}

/** Whole steps around the values. `now` stays as it is while everything fits well, so that the lines do not jump. */
export function spanOf(low: number, high: number, least: number, now?: Span): Span {
  const height = Math.max(high - low, least);
  if (now && low >= now.low - 1e-9 && high <= now.high + 1e-9 && height > (now.high - now.low) * 0.45) return now;
  const step = stepOf(height);
  const from = Math.floor(low / step + 0.02) * step;
  return { low: from, high: Math.max(Math.ceil(high / step - 0.02) * step, from + step) };
}

/** Makes the canvas as sharp as the screen and clears it. Undefined while there is no room to draw. */
export function sheetOf(canvas: HTMLCanvasElement): { g: CanvasRenderingContext2D; w: number; h: number; ink: (name: string) => string } | undefined {
  const [w, h, ratio] = [canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio || 1];
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) [canvas.width, canvas.height] = [Math.round(w * ratio), Math.round(h * ratio)];
  const g = canvas.getContext('2d')!;
  const style = getComputedStyle(canvas);
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, w, h);
  return w < 80 || h < 40 ? undefined : { g, w, h, ink: (name) => style.getPropertyValue(name).trim() };
}

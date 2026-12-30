import { FACES, letterIn } from './faces.ts';

/** A letter as pieces of its lines: left, top and length. */
export interface Glyph {
  /** Columns to the next letter. */
  wide: number;
  runs: readonly (readonly [x: number, y: number, length: number])[];
}

/** The size of a font in dots. */
interface Shape {
  tall: number;
  /** Line on which the letters stand. */
  base: number;
  /** Height of the big letters. */
  cap: number;
  /** Columns of a digit with the gap behind it. */
  digit: number;
  /** The only characters in it. */
  only?: string;
}

/**
 * The numbered fonts of TFT_eSPI with their heights and the widths of their digits. The letters are our own,
 * so they look a little different.
 */
const SHAPES: Record<number, Shape> = {
  2: { tall: 16, base: 13, cap: 10, digit: 8 },
  4: { tall: 26, base: 19, cap: 18, digit: 14 },
  6: { tall: 48, base: 36, cap: 35, digit: 27, only: ' 0123456789:-.apm' },
  7: { tall: 48, base: 47, cap: 46, digit: 32, only: ' 0123456789:-.' },
  8: { tall: 75, base: 73, cap: 72, digit: 55, only: ' 0123456789:-.' },
};

/** Height of a font and the line on which its letters stand. Unknown numbers mean the small font. */
export const heightOf = (font: number): { tall: number; base: number } => SHAPES[font] ?? { tall: 8, base: 7 };
export const hasFont = (font: number): boolean => font in SHAPES;

const cache = new Map<number, Glyph>();

/** The letter with this number in one of the bigger fonts. */
export function glyph(font: number, c: number): Glyph {
  const key = font * 256 + c;
  let known = cache.get(key);
  if (!known) cache.set(key, (known = make(font, c)));
  return known;
}

type Stroke = readonly [x0: number, y0: number, x1: number, y1: number];

function make(font: number, c: number): Glyph {
  const s = SHAPES[font]!;
  if (c < 32 || c > 126 || (s.only && !s.only.includes(String.fromCharCode(c)))) return { wide: 0, runs: [] };
  if (font === 7) return segments(s, c);
  const sign = String.fromCharCode(c);
  // The letters of the smallest one are hardly wider than its digits.
  const cell = font === 2 && /[A-Z@#%&]/.test(sign) ? (sign === 'I' ? 4 : /[MW@%]/.test(sign) ? 10 : 8) : undefined;
  const { step, runs } = letterIn(FACES['FreeSans']!, sign, s.digit / 0.556, s.cap, cell);
  return { wide: step, runs: runs.map(([x, up, n]) => [x, s.base - 1 - up, n] as const).filter(([, y]) => y < s.tall) };
}

/** How far a point is from a line between two points. */
export function distance(x: number, y: number, [x0, y0, x1, y1]: Stroke): number {
  const [dx, dy] = [x1 - x0, y1 - y0];
  const t = dx || dy ? Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(x - x0 - t * dx, y - y0 - t * dy);
}

function runs(wide: number, tall: number, lit: (x: number, y: number) => boolean): Glyph['runs'] {
  const list: [number, number, number][] = [];
  for (let y = 0; y < tall; y++)
    for (let x = 0; x < wide; x++) {
      if (!lit(x + 0.5, y + 0.5)) continue;
      const from = x;
      while (x < wide && lit(x + 0.5, y + 0.5)) x++;
      list.push([from, y, x - from]);
    }
  return list;
}

/** Bars of a digit as on a clock: top, right above, right below, bottom, left below, left above, middle. */
const BARS = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f];

function segments(s: Shape, c: number): Glyph {
  if (c === 32) return { wide: 12, runs: [] };
  const [half, right, middle, bottom] = [3, 28, s.tall / 2, s.tall - 1];
  if (c === 58 || c === 46) {
    const dots = c === 46 ? [bottom - half] : [15, 33];
    return { wide: 12, runs: runs(12, s.tall, (x, y) => dots.some((d) => Math.abs(y - d) <= half && Math.abs(x - 6) <= half)) };
  }
  const on = c === 45 ? 0x40 : BARS[c - 48]!;
  const [l, r, t, b] = [2 + half, right - half + 1, half, bottom - half];
  const bars: Stroke[] = [[l, t, r, t], [r, t, r, middle], [r, middle, r, b], [l, b, r, b], [l, middle, l, b], [l, t, l, middle], [l, middle, r, middle]];
  // Each bar ends in a point, with a thin gap to the next one.
  const inside = (x: number, y: number, [x0, y0, x1, y1]: Stroke) => {
    const flat = y0 === y1;
    const [side, from, to, at] = flat ? [Math.abs(y - y0), x0, x1, x] : [Math.abs(x - x0), y0, y1, y];
    return side <= half && at >= from + side + 0.7 && at <= to - side - 0.7;
  };
  return { wide: s.digit, runs: runs(s.digit, s.tall, (x, y) => bars.some((bar, i) => (on >> i) & 1 && inside(x, y, bar))) };
}

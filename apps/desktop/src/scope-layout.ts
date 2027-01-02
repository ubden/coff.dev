import { BOXES, divFor, VOLT_STEPS, type Scope, type ScopeChannel } from '@coff/project';
import { spanOf } from './scale.ts';
import type { Line } from './scope-eye.ts';

/** Where the lines of an oscilloscope stand on its screen. */

const HALF = BOXES / 2;

export interface Laid {
  /** Each line has volts of its own for a box. Without it all of them share one scale. */
  boxes: boolean;
  lines: { line: Line; div: number; shift: number; low: number; high: number }[];
}

export type Sizes = Pick<ScopeChannel, 'div' | 'shift'>;

/** The lowest and the highest point of a line between two moments. */
function heightOf({ strip }: Line, from: number, to: number): [low: number, high: number] {
  let [low, high] = [Infinity, -Infinity];
  for (let i = 0; i < strip.length; i++) {
    if (strip.times[i]! < from || strip.times[i]! > to) continue;
    const v = strip.volts[i]!;
    if (v < low) low = v;
    if (v > high) high = v;
  }
  return low <= high ? [low, high] : [0, 0];
}

/** Puts lines under each other, each in a stripe of its own. */
export function apart(heights: readonly (readonly [low: number, high: number])[]): Required<Sizes>[] {
  const tall = BOXES / heights.length;
  return heights.map(([a, b], i) => {
    const [low, high] = [Math.min(a, 0), Math.max(b, 0)];
    const div = VOLT_STEPS.find((d) => high - low <= d * tall * 0.76) ?? VOLT_STEPS.at(-1)!;
    return { div, shift: Math.round((HALF - (i + 0.5) * tall - (low + high) / 2 / div) * 10) / 10 };
  });
}

/** Remembers the scale, so that a line does not jump with every small change. */
export class Layout {
  private scale = { low: 0, high: 5 };
  private heights = new Map<Line['of'], [number, number]>();

  lay(lines: readonly Line[], scope: Scope, from: number, to: number): Laid {
    const sizes = (of: Line['of']): Sizes => (of === 'math' ? scope.math : scope.channels?.[of]) ?? {};
    const now = lines.map((l) => heightOf(l, from, to));
    const byHand = lines.some((l) => sizes(l.of).div !== undefined || sizes(l.of).shift !== undefined);
    // Two fast lines lie on each other exactly. Under each other one can read them.
    const spread = !byHand && lines.filter((l) => l.bus).length > 1;
    if (!byHand && !spread && !(scope.math?.does === 'times' && lines.some((l) => l.of === 'math'))) {
      const scale = lines.length ? spanOf(Math.min(0, ...now.map((h) => h[0])), Math.max(0, ...now.map((h) => h[1])), 0.5, this.scale) : this.scale;
      this.scale = { ...scale };
      const div = (scale.high - scale.low) / BOXES;
      return { boxes: false, lines: lines.map((line) => ({ line, div, shift: -scale.low / div - HALF, ...scale })) };
    }
    const calm = lines.map((l, i): [number, number] => {
      const [low, high] = now[i]!;
      const old = this.heights.get(l.of);
      const fits = old && low >= old[0] && high <= old[1] && high - low > (old[1] - old[0]) * 0.4;
      const kept: [number, number] = fits ? old : [low, high];
      this.heights.set(l.of, kept);
      return kept;
    });
    const places = spread ? apart(calm) : undefined;
    return {
      boxes: true,
      lines: lines.map((line, i) => {
        const { div = divFor(...calm[i]!), shift = 0 } = places?.[i] ?? sizes(line.of);
        return { line, div, shift, low: (-HALF - shift) * div, high: (HALF - shift) * div };
      }),
    };
  }
}

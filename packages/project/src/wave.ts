import type { Trace } from './bench.ts';

/** A row of moments, the oldest first: a recording or a piece of one. */
export type Moments = Pick<Trace, 'length' | 'time' | 'find'>;

/** What a recorded voltage does. */
export interface Wave {
  low: number;
  high: number;
  mean: number;
  /** The steady voltage that would heat a resistor just as much (RMS). */
  rms: number;
  /** Only when it repeats itself. */
  hertz?: number;
  /** Share of the time it is in the upper half, for one that repeats itself. */
  duty?: number;
  /** Moments at which it rises through the middle, the latest last. */
  rises: number[];
}

/** Smaller changes are not worth a frequency. */
const LEAST = 0.02;
/** Rises that count: enough for a steady number, few enough to follow a change at once. */
const COUNT = 9;

/**
 * Looks at the recording from one moment to another. `volts`: the voltage at a place of the recording,
 * so that the difference of two wires can be looked at too.
 */
export function waveOf(trace: Moments, volts: (i: number) => number, from: number, to: number): Wave | undefined {
  const [first, last] = [trace.find(from), Math.min(trace.find(to), trace.length - 1)];
  if (last < first || !trace.length) return undefined;
  const whole = spread(trace, volts, first, last);
  const height = whole.high - whole.low;
  if (!(height > LEAST)) return { ...whole, rises: [] };

  const middle = whole.low + height / 2;
  const rises: { at: number; i: number }[] = [];
  let up = volts(first) > middle;
  let crossed: { at: number; i: number } | undefined;
  for (let i = first + 1; i <= last; i++) {
    const [was, now] = [volts(i - 1), volts(i)];
    if (was <= middle && now > middle) crossed = { at: trace.time(i - 1) + ((middle - was) / (now - was)) * (trace.time(i) - trace.time(i - 1)), i };
    // It has to go well beyond the middle, so that a wobble there does not count as a wave.
    if (!up && now > middle + height * 0.15) {
      up = true;
      if (crossed) rises.push(crossed);
    } else if (up && now < middle - height * 0.15) up = false;
  }
  const wave: Wave = { ...whole, rises: rises.map((r) => r.at) };
  const lately = rises.slice(-COUNT);
  if (lately.length < 3) return wave;
  const gaps = lately.slice(1).map((r, i) => r.at - lately[i]!.at);
  const newest = gaps.at(-1)!;
  // After a change only the newest ones tell the frequency.
  let same = gaps.length;
  while (same > 0 && Math.abs(gaps[same - 1]! - newest) < newest * 0.1) same--;
  const used = lately.slice(same);
  const [begin, end] = [used[0]!, used.at(-1)!];
  if (used.length < 3 || trace.time(last) - end.at > 2.5 * newest) return wave;
  let above = 0;
  for (let i = begin.i; i < end.i; i++) {
    const [low, high] = [volts(i), volts(i + 1)].sort((a, b) => a - b) as [number, number];
    above += (trace.time(i + 1) - trace.time(i)) * (low > middle ? 1 : high <= middle ? 0 : (high - middle) / (high - low));
  }
  const length = end.at - begin.at;
  return { ...wave, ...spread(trace, volts, begin.i, end.i), hertz: (used.length - 1) / length, duty: Math.min(1, above / length) };
}

function spread(trace: Moments, volts: (i: number) => number, first: number, last: number): { low: number; high: number; mean: number; rms: number } {
  let [low, high, sum, squares] = [Infinity, -Infinity, 0, 0];
  for (let i = first; i <= last; i++) {
    const v = volts(i);
    low = Math.min(low, v);
    high = Math.max(high, v);
    if (i === first) continue;
    const [was, long] = [volts(i - 1), trace.time(i) - trace.time(i - 1)];
    sum += ((v + was) / 2) * long;
    squares += ((v * v + v * was + was * was) / 3) * long;
  }
  const length = trace.time(last) - trace.time(first);
  return length > 0 ? { low, high, mean: sum / length, rms: Math.sqrt(squares / length) } : { low, high, mean: volts(last), rms: Math.abs(volts(last)) };
}

/** What an oscilloscope waits for: the voltage crosses a level, upwards or downwards. */
export interface Trigger {
  level: number;
  falls: boolean;
}

/** The latest moment between two others at which that happened. */
export function crossingOf(trace: Moments, volts: (i: number) => number, { level, falls }: Trigger, from: number, to: number): number | undefined {
  const [first, last] = [Math.max(0, trace.find(from) - 1), Math.min(trace.find(to), trace.length - 1)];
  const over = (v: number): boolean => (falls ? v < level : v > level);
  for (let i = last; i > first; i--) {
    const [was, now] = [volts(i - 1), volts(i)];
    if (over(was) || !over(now)) continue;
    const at = trace.time(i - 1) + ((level - was) / (now - was)) * (trace.time(i) - trace.time(i - 1));
    if (at <= to && at >= from) return at;
  }
  return undefined;
}

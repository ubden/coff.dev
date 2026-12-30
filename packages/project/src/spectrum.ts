import type { Trace } from './bench.ts';

/** Which frequencies a recorded voltage is made of. */
export interface Spectrum {
  /** Hertz from one place of the list to the next. The first place is the steady part. */
  step: number;
  /** Effective volts of each frequency. */
  volts: Float64Array;
}

/** Slices of the time that is looked at. Half as many frequencies come out. */
const SLICES = 8192;

/** Visits the straight pieces of the recording between two moments. The ends are cut where they have to be. */
function pieces(trace: Trace, volts: (i: number) => number, from: number, to: number, visit: (t: number, v: number, u: number, w: number) => void): void {
  for (let i = Math.max(1, trace.find(from)); i < trace.length; i++) {
    const [a, b] = [trace.time(i - 1), trace.time(i)];
    if (a >= to) return;
    if (b <= a) continue;
    const [v, w] = [volts(i - 1), volts(i)];
    const at = (t: number) => v + ((w - v) * (t - a)) / (b - a);
    const [t, u] = [Math.max(a, from), Math.min(b, to)];
    if (u > t) visit(t, at(t), u, at(u));
  }
}

/** The mean of the voltage in each slice. What is faster than a slice evens out there and does not turn up as something slow. */
function slices(trace: Trace, volts: (i: number) => number, from: number, to: number): Float64Array {
  const sums = new Float64Array(SLICES);
  const long = (to - from) / SLICES;
  pieces(trace, volts, from, to, (t, v, u, w) => {
    const steep = (w - v) / (u - t);
    let [now, level] = [t, v];
    for (let n = Math.min(SLICES - 1, Math.floor((t - from) / long)); now < u; n++) {
      const end = n >= SLICES - 1 ? u : Math.min(u, from + (n + 1) * long);
      if (end <= now) continue;
      const next = v + steep * (end - t);
      sums[n]! += ((level + next) / 2) * (end - now);
      [now, level] = [end, next];
    }
  });
  return sums.map((s) => s / long);
}

/** The fast Fourier transform, in place. The length is a power of two. */
function transform(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [re[i], re[j], im[i], im[j]] = [re[j]!, re[i]!, im[j]!, im[i]!];
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    for (let k = 0; k < half; k++) {
      const [c, s] = [Math.cos((-2 * Math.PI * k) / size), Math.sin((-2 * Math.PI * k) / size)];
      for (let i = k; i < n; i += size) {
        const j = i + half;
        const [x, y] = [re[j]! * c - im[j]! * s, re[j]! * s + im[j]! * c];
        re[j] = re[i]! - x;
        im[j] = im[i]! - y;
        re[i]! += x;
        im[i]! += y;
      }
    }
  }
}

/**
 * Takes the recording between two moments apart into its frequencies. A wave that repeats itself comes out sharpest
 * when whole periods lie between them. Undefined: nothing was recorded there.
 */
export function spectrumOf(trace: Trace, volts: (i: number) => number, from: number, to: number): Spectrum | undefined {
  if (!trace.length) return undefined;
  const [begin, end] = [Math.max(from, trace.time(0)), Math.min(to, trace.time(trace.length - 1))];
  if (!(end > begin)) return undefined;
  const re = slices(trace, volts, begin, end);
  if (re.some((v) => !Number.isFinite(v))) return undefined;
  const im = new Float64Array(SLICES);
  // Fading in and out keeps the cut ends from looking like a signal.
  for (let i = 0; i < SLICES; i++) re[i]! *= 1 - Math.cos((2 * Math.PI * i) / SLICES);
  transform(re, im);
  const found = new Float64Array(SLICES / 2);
  for (let k = 0; k < found.length; k++) {
    const x = (Math.PI * k) / SLICES;
    // A slice weakens fast waves by a known share.
    found[k] = ((k ? Math.SQRT2 : 1) * Math.hypot(re[k]!, im[k]!)) / SLICES / (k ? Math.sin(x) / x : 1);
  }
  return { step: 1 / (end - begin), volts: found };
}

/**
 * How much of a wave is not a pure sine: the total harmonic distortion, as a share of the base wave. `rises`: the
 * moments at which it rises through its middle, as `waveOf` finds them.
 */
export function distortionOf(trace: Trace, volts: (i: number) => number, rises: readonly number[]): number | undefined {
  const [from, to] = [rises.at(-Math.min(rises.length, 9)), rises.at(-1)];
  const periods = Math.min(rises.length, 9) - 1;
  if (from === undefined || to === undefined || periods < 1) return undefined;
  const turn = (2 * Math.PI * periods) / (to - from);
  let [sum, squares, sine, cosine] = [0, 0, 0, 0];
  pieces(trace, volts, from, to, (t, v, u, w) => {
    const long = u - t;
    const steep = (w - v) / long;
    sum += ((v + w) / 2) * long;
    squares += ((v * v + v * w + w * w) / 3) * long;
    const [a, b] = [turn * (t - from), turn * (u - from)];
    // Straight pieces have an exact answer.
    sine += (v * Math.cos(a) - w * Math.cos(b)) / turn + (steep * (Math.sin(b) - Math.sin(a))) / turn ** 2;
    cosine += (w * Math.sin(b) - v * Math.sin(a)) / turn + (steep * (Math.cos(b) - Math.cos(a))) / turn ** 2;
  });
  const long = to - from;
  const base = (2 * (sine ** 2 + cosine ** 2)) / long ** 2;
  if (!(base > 1e-9)) return undefined;
  return Math.sqrt(Math.max(0, squares / long - (sum / long) ** 2 - base) / base);
}

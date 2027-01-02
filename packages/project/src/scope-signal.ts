import type { Rule } from './scope.ts';
import { waveOf, type Moments, type Wave } from './wave.ts';

/** What an oscilloscope makes out of recorded volts before it draws them. */

/** Volts at a place of a recording. */
export type Read = (i: number) => number;

/** Below this many waves a second the capacitor in front of the input takes more than a third away. Real oscilloscopes: 2 to 10 Hz. */
export const AC_HERTZ = 5;
/** Seconds after which 63 % of a steady voltage are gone. */
export const AC_SECONDS = 1 / (2 * Math.PI * AC_HERTZ);

/**
 * The capacitor in front of an input that is set to AC. It charges itself with the steady part of the voltage, which is
 * then missing behind it. It starts empty, so the picture slides to the middle at first, as on a real one.
 */
export class Coupler {
  /** What it held at some moments. It changes so slowly that a hundred of them for each of its times are plenty. */
  private readonly room = 1 << 16;
  private readonly times = new Float64Array(this.room);
  private readonly kept = new Float32Array(this.room);
  private count = 0;
  private at = Number.NaN;
  private volts = 0;
  private held = 0;

  /** Takes in what the line did since the last time. */
  follow(moments: Moments, read: Read, to: number): void {
    const last = Math.min(moments.find(to), moments.length - 1);
    if (last < 0) return;
    // It is switched on now: what was before came through without it.
    if (Number.isNaN(this.at)) {
      [this.at, this.volts] = [moments.time(last), read(last)];
      return;
    }
    for (let i = moments.find(this.at); i <= last; i++) {
      const [time, volts] = [moments.time(i), read(i)];
      const dt = time - this.at;
      if (dt < 0 || Number.isNaN(volts)) continue;
      // A straight line from the last moment to this one goes in. That has an exact answer.
      if (dt > 0) {
        const lag = ((volts - this.volts) / dt) * AC_SECONDS;
        this.held = volts - lag + (this.held - this.volts + lag) * Math.exp(-dt / AC_SECONDS);
      }
      [this.at, this.volts] = [time, volts];
      if (this.count && time - this.times[(this.count - 1) % this.room]! < AC_SECONDS / 100) continue;
      this.times[this.count % this.room] = time;
      this.kept[this.count % this.room] = this.held;
      this.count++;
    }
  }

  private holds(time: number): number {
    let [low, high] = [Math.max(0, this.count - this.room), this.count];
    const first = low;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.times[middle % this.room]! < time) low = middle + 1;
      else high = middle;
    }
    if (low === first) return this.count && time >= this.times[first % this.room]! ? this.kept[first % this.room]! : 0;
    const [a, from] = [this.times[(low - 1) % this.room]!, this.kept[(low - 1) % this.room]!];
    const [b, to] = low < this.count ? [this.times[low % this.room]!, this.kept[low % this.room]!] : [this.at, this.held];
    return b > a ? from + (to - from) * Math.min(1, (time - a) / (b - a)) : to;
  }

  /** What comes out behind it. */
  behind(line: Strip): Strip {
    return new Strip(line.times, line.volts.map((v, i) => v - this.holds(line.times[i]!)));
  }
}

/** A line that lies over the recording from one moment to another, for what the recording does not know: the edges of a fast line. */
export interface Overlay {
  from: number;
  to: number;
  times: ArrayLike<number>;
  volts: ArrayLike<number>;
}

/** A line that stays as it is when the recording goes on. */
export class Strip implements Moments {
  readonly times: Float64Array;
  readonly volts: Float32Array;
  constructor(times: Float64Array, volts: Float32Array) {
    [this.times, this.volts] = [times, volts];
  }
  get length(): number {
    return this.times.length;
  }
  time = (i: number): number => this.times[i]!;
  read: Read = (i) => this.volts[i]!;
  find(time: number): number {
    let [low, high] = [0, this.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.times[middle]! < time) low = middle + 1;
      else high = middle;
    }
    return low;
  }
}

/** Volts between two moments of a row. */
export function voltsAt(moments: Moments, read: Read, time: number): number {
  const next = Math.min(moments.find(time), moments.length - 1);
  const i = Math.max(0, next - 1);
  const [a, b] = [moments.time(i), moments.time(next)];
  const [from, to] = [read(i), read(next)];
  return b > a ? from + (to - from) * Math.min(1, Math.max(0, (time - a) / (b - a))) : to;
}

/** Cuts out what lies between two moments, with one more on each side. `over`: what lies over the line there, one piece after the other. */
export function cut(moments: Moments, read: Read, from: number, to: number, over: readonly Overlay[] = []): Strip {
  const first = Math.max(0, moments.find(from) - 1);
  const last = Math.min(moments.length - 1, moments.find(to));
  const pieces = over.filter((o) => o.to > from && o.from < to && o.times.length);
  const most = Math.max(0, last - first + 1) + pieces.reduce((sum, o) => sum + o.times.length + 2, 0);
  const [times, volts] = [new Float64Array(most), new Float32Array(most)];
  let n = 0;
  const add = (t: number, v: number) => {
    times[n] = t;
    volts[n++] = v;
  };
  let i = first;
  for (const [p, o] of pieces.entries()) {
    for (; i <= last && moments.time(i) < o.from; i++) add(moments.time(i), read(i));
    // The recording goes up to the piece and on behind it, unless the next piece begins right there.
    if (moments.length && n && !(p && pieces[p - 1]!.to >= o.from)) add(o.from, voltsAt(moments, read, o.from));
    for (let k = 0; k < o.times.length; k++) add(Math.min(o.times[k]!, o.to), o.volts[k]!);
    for (; i <= last && moments.time(i) <= o.to; i++);
    if (i <= last && !(pieces[p + 1]?.from !== undefined && pieces[p + 1]!.from <= o.to)) add(o.to, voltsAt(moments, read, o.to));
  }
  for (; i <= last; i++) add(moments.time(i), read(i));
  return new Strip(times.slice(0, n), volts.slice(0, n));
}

/** Puts lines with moments of their own beside each other, for a table or a file. */
export function abreast(strips: readonly Strip[]): { moments: Moments; reads: Read[] } {
  const all = new Float64Array(strips.reduce((sum, s) => sum + s.length, 0));
  let at = 0;
  for (const s of strips) {
    all.set(s.times, at);
    at += s.length;
  }
  all.sort();
  let n = 0;
  // A moment that several lines share stands there once, a jump of one line twice.
  for (let i = 0; i < all.length; i++) if (i < 1 || all[i] !== all[i - 1] || strips.some((s) => s.times[s.find(all[i]!) + 1] === all[i])) if (n < 2 || all[i] !== all[n - 2]) all[n++] = all[i]!;
  const times = all.slice(0, n);
  const reads = strips.map((s) => {
    const volts = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const first = s.find(times[i]!);
      let last = first;
      // A jump: here stands what the line has behind it. Where a piece begins with a jump there are more than two points.
      if (i > 0 && times[i - 1] === times[i]) while (s.times[last + 1] === times[i]) last++;
      volts[i] = s.length ? (last > first ? s.volts[last]! : voltsAt(s, s.read, times[i]!)) : Number.NaN;
    }
    return (i: number) => volts[i]!;
  });
  const moments = new Strip(times, new Float32Array(0));
  return { moments, reads };
}

/** Works two lines into one: what the first has more than the second, or both multiplied. */
export function mix(a: Strip, b: Strip, does: 'less' | 'times'): Strip {
  const most = a.length + b.length;
  const [times, volts] = [new Float64Array(most), new Float32Array(most)];
  const at = (s: Strip, i: number, time: number): number => {
    if (i <= 0) return s.volts[0] ?? 0;
    if (i >= s.length) return s.volts[s.length - 1]!;
    const [from, to] = [s.times[i - 1]!, s.times[i]!];
    return to > from ? s.volts[i - 1]! + ((s.volts[i]! - s.volts[i - 1]!) * (time - from)) / (to - from) : s.volts[i]!;
  };
  let [i, k, n] = [0, 0, 0];
  while (i < a.length || k < b.length) {
    // Two points at one moment are a jump. Both lines keep theirs.
    const first = k >= b.length || (i < a.length && a.times[i]! <= b.times[k]!);
    const time = first ? a.times[i]! : b.times[k]!;
    const same = i < a.length && k < b.length && a.times[i] === b.times[k];
    const [x, y] = [first ? a.volts[i]! : at(a, i, time), !first || same ? b.volts[k]! : at(b, k, time)];
    times[n] = time;
    volts[n++] = does === 'less' ? x - y : x * y;
    if (first) i++;
    if (!first || same) k++;
  }
  return new Strip(times.slice(0, n), volts.slice(0, n));
}

/**
 * Finds the moments for which an oscilloscope waits. It goes through a recording once, forwards, so that the time in
 * which nothing counts and the length of a pulse are right.
 */
export class Catcher {
  /** The last moment that counted. */
  at: number | undefined;
  private seen: number;
  private was: number | undefined;
  /** When the line went up and down last. */
  private up = Number.NaN;
  private down = Number.NaN;
  private readonly rule: Rule;
  constructor(rule: Rule, from: number) {
    this.rule = rule;
    this.seen = from;
  }

  /** Looks at everything up to this moment that it has not seen yet. `first`: it stops at the first find, so that none is missed. */
  follow(moments: Moments, read: Read, to: number, first = false): number | undefined {
    const { level, edge, pulse, hold = 0 } = this.rule;
    const last = Math.min(moments.length - 1, moments.find(to));
    let found = false;
    for (let i = Math.max(1, moments.find(this.seen)); i <= last; i++) {
      const [a, b] = [moments.time(i - 1), moments.time(i)];
      const [was, now] = [read(i - 1), read(i)];
      if (was > level === now > level || Number.isNaN(was) || Number.isNaN(now)) continue;
      const time = a + ((level - was) / (now - was)) * (b - a);
      if (time > to) break;
      if (time < this.seen || time === this.was) continue;
      this.was = time;
      const rises = now > level;
      const long = time - (rises ? this.down : this.up);
      if (rises) this.up = time;
      else this.down = time;
      // A pulse upwards ends with the way down.
      const right = pulse ? edge === 'both' || (edge === 'up') !== rises : edge === 'both' || (edge === 'up') === rises;
      if (!right || (pulse && !(pulse.way === 'shorter' ? long < pulse.seconds : long > pulse.seconds))) continue;
      if (this.at !== undefined && time < this.at + hold) continue;
      this.at = time;
      if (first) {
        found = true;
        break;
      }
    }
    // After one find it goes on right there the next time.
    this.seen = found ? this.at! : Math.max(this.seen, Math.min(to, moments.length ? moments.time(moments.length - 1) : to));
    return this.at;
  }
}

/** What the table beside the screen shows for a line. */
export interface Measured extends Wave {
  /** From the lowest to the highest point. */
  height: number;
  /** Seconds in which the last way up goes from a tenth to nine tenths of the height. */
  rise?: number;
}

export function measureOf(moments: Moments, read: Read, from: number, to: number): Measured | undefined {
  const wave = waveOf(moments, read, from, to);
  if (!wave) return undefined;
  const rise = riseOf(moments, read, from, to, wave.low, wave.high);
  return { ...wave, height: wave.high - wave.low, ...(rise !== undefined && { rise }) };
}

/** Seconds from a tenth to nine tenths of the way between two levels, for the last way up. */
function riseOf(moments: Moments, read: Read, from: number, to: number, low: number, high: number): number | undefined {
  if (high - low < 0.02) return undefined;
  const [first, last] = [moments.find(from), Math.min(moments.find(to), moments.length - 1)];
  const [foot, top] = [low + 0.1 * (high - low), low + 0.9 * (high - low)];
  const cross = (i: number, level: number): number => {
    const [a, b] = [read(i - 1), read(i)];
    return moments.time(i - 1) + ((level - a) / (b - a)) * (moments.time(i) - moments.time(i - 1));
  };
  let over: number | undefined;
  for (let i = last; i > first; i--) {
    const [was, now] = [read(i - 1), read(i)];
    if (was < top && now >= top) over = cross(i, top);
    // It went down again on the way up: that was no single way.
    if (over !== undefined && was >= top && now < top) over = undefined;
    if (over !== undefined && was <= foot && now > foot) return over - cross(i, foot);
  }
  return undefined;
}

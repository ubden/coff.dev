import type { Moments } from './wave.ts';

/** A wire of a recording: what it is called, and its volts at each place of it. */
export interface Recorded {
  name: string;
  read: (i: number) => number;
}

/** Differences in volts that are worth a new line. */
const FINE = 5e-4;
/** A wire that hardly moves counts as 1 from here on. */
const HALF = 1.5;

/** Names must do without spaces, and most programs only read plain letters. */
const plain = (name: string): string =>
  name
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'pin';

/**
 * The recording as a VCD file, which programs for logic analysers open. Every wire is there twice: with its volts, and
 * as 0 and 1.
 */
export function toVcd(trace: Moments, wires: readonly Recorded[], from: number, to: number): string {
  const first = Math.max(0, trace.find(from) - 1);
  const last = Math.min(trace.length - 1, trace.find(to));
  const zero = trace.length ? Math.max(from, trace.time(first)) : 0;
  const marks = wires.map((_, i) => [String.fromCharCode(33 + 2 * i), String.fromCharCode(34 + 2 * i)] as const);
  const lines = ['$version Coff.dev $end', '$timescale 1 ns $end', '$scope module coff $end'];
  wires.forEach(({ name }, i) => lines.push(`$var real 64 ${marks[i]![0]} ${plain(name)}_V $end`, `$var wire 1 ${marks[i]![1]} ${plain(name)} $end`));
  lines.push('$upscope $end', '$enddefinitions $end');

  const middle = wires.map(({ read }) => {
    let [low, high] = [Infinity, -Infinity];
    for (let i = first; i <= last; i++) {
      low = Math.min(low, read(i));
      high = Math.max(high, read(i));
    }
    return high - low > 0.5 ? { at: (low + high) / 2, sway: (high - low) / 10 } : { at: HALF, sway: 0 };
  });
  const volts: number[] = [];
  const bits: boolean[] = [];
  let written = -1;
  for (let i = first; i <= last; i++) {
    const news: string[] = [];
    wires.forEach(({ read }, n) => {
      const v = read(i);
      if (!Number.isFinite(v)) return;
      const { at, sway } = middle[n]!;
      const bit = bits[n] === undefined ? v > at : bits[n] ? v > at - sway : v > at + sway;
      if (volts[n] === undefined || Math.abs(v - volts[n]!) > FINE) news.push(`r${Number(v.toFixed(4))} ${marks[n]![0]}`), (volts[n] = v);
      if (bit !== bits[n]) news.push(`${bit ? 1 : 0}${marks[n]![1]}`), (bits[n] = bit);
    });
    if (!news.length && i !== last) continue;
    const time = Math.max(0, Math.round((trace.time(i) - zero) * 1e9));
    if (time !== written) lines.push(`#${time}`);
    written = time;
    lines.push(...news);
  }
  return `${lines.join('\n')}\n`;
}

import type { Text } from '@coff/catalog';
import { LIMIT, type Bit, type Lane } from './decode.ts';

/** A line of a logic analyzer. */
export interface Wired {
  name: string;
  lane: Lane;
}
export interface Recording {
  lanes: Wired[];
  /** Seconds from the first to the last change. */
  seconds: number;
  /** Lines that the file has as well and that do not fit on the screen. */
  left: number;
}

/** Largest file, lines and changes. A page takes a second or two for that much. */
const MOST = { letters: 30_000_000, lanes: 32, changes: 1_500_000 } as const;
const STEP: Readonly<Record<string, number>> = { s: 1, ms: 1e-3, us: 1e-6, ns: 1e-9, ps: 1e-12, fs: 1e-15 };

const problem = (tr: string, en: string): { problem: Text } => ({ problem: { tr, en } });

/** Bytes of a file that are worth reading. */
export const VCD_MOST = MOST.letters;
export const tooLarge = (): { problem: Text } => problem('Bu kayıt çok büyük. Coff en çok 30 MB açar. Kayıt programında daha kısa bir süre seç ve yeniden kaydet.', 'This recording is too large. Coff opens up to 30 MB. Choose a shorter time in the program that recorded it and save it again.');

/**
 * Reads a recording in the form that the standard for Verilog (IEEE 1364, chapter 18) describes: first the names of the lines, then
 * the moments and what changed in each. A line with several bits becomes several lines, a voltage becomes 0 and 1.
 */
export function readVcd(text: string): Recording | { problem: Text } {
  if (text.length > MOST.letters) return tooLarge();
  const word = /\S+/g;
  const next = (): string | undefined => word.exec(text)?.[0];
  /** Everything up to the `$end`. */
  const rest = (): string[] => {
    const words: string[] = [];
    for (let w = next(); w !== undefined && w !== '$end'; w = next()) if (words.length < 64) words.push(w);
    return words;
  };
  const lanes: { name: string; lane: [number, Bit][] }[] = [];
  /** Which lanes hang on a sign, the largest bit first. One sign can have several names. */
  const signs = new Map<string, { first: number; bits: number }[]>();
  const scope: string[] = [];
  let [step, left, begun] = [1e-9, 0, false];
  let [now, first, last, changes]: [number, number | undefined, number, number] = [0, undefined, 0, 0];
  const set = (sign: string, values: string): void => {
    for (const { first: lane, bits } of signs.get(sign) ?? []) {
      // A short number is filled up on its left side: with 0, or with x and z when it begins so.
      const fill = values[0] === '1' ? '0' : values[0]!;
      const all = values.padStart(bits, fill).slice(-bits);
      for (let i = 0; i < bits; i++) {
        const level: Bit = all[i] === '0' ? 0 : all[i] === '1' ? 1 : 2;
        const to = lanes[lane + i]!.lane;
        const before = to.at(-1);
        if (before?.[1] === level) continue;
        if (before?.[0] === now) before[1] = level;
        else {
          to.push([now, level]);
          changes++;
        }
      }
    }
  };
  for (let w = next(); w !== undefined; w = next()) {
    if (changes > MOST.changes) return problem('Bu kayıtta çok fazla değişiklik var. Daha kısa bir süre kaydet.', 'This recording has too many changes. Record a shorter time.');
    if (w[0] === '$') {
      if (w === '$timescale') {
        const [, count, unit] = /^(1|10|100)(s|ms|us|ns|ps|fs)$/.exec(rest().join('')) ?? [];
        if (!unit) return problem('Dosyadaki $timescale satırı anlaşılmıyor. Orada 1 ns ya da 10 us gibi bir şey yazmalı.', 'The line $timescale in this file cannot be understood. It should say something like 1 ns or 10 us.');
        step = Number(count) * STEP[unit]!;
      } else if (w === '$scope') scope.push(rest()[1] ?? '');
      else if (w === '$upscope') {
        rest();
        scope.pop();
      } else if (w === '$var') {
        const [type, size, sign, name, range] = rest();
        const bits = Number(size);
        if (!sign || !name || !(bits >= 1 && bits <= 1024)) return problem('Dosyadaki bir $var satırı bozuk.', 'A line $var in this file is broken.');
        const wide = type === 'real' || type === 'realtime' ? 1 : bits;
        if (lanes.length + wide > MOST.lanes) {
          left++;
          continue;
        }
        const list = signs.get(sign) ?? [];
        list.push({ first: lanes.length, bits: wide });
        signs.set(sign, list);
        for (let i = 0; i < wide; i++) lanes.push({ name: wide > 1 ? `${name}[${wide - 1 - i}]` : `${name}${range && bits === 1 ? range : ''}`, lane: [] });
      } else if (w === '$enddefinitions') {
        rest();
        begun = true;
      } else if (w === '$comment' || w === '$date' || w === '$version') rest();
      // $dumpvars, $dumpon, $dumpoff, $dumpall and their $end only stand around values.
      continue;
    }
    if (!begun) return problem('Bu bir .vcd kaydı değil ya da başı eksik.', 'This is no .vcd recording, or its beginning is missing.');
    if (w[0] === '#') {
      const time = Number(w.slice(1)) * step;
      if (!Number.isFinite(time) || time < now) return problem('Dosyadaki zamanlar geriye gidiyor. Kayıt bozuk.', 'The times in this file go backwards. The recording is broken.');
      now = time;
      first ??= now;
      last = now;
    } else if (/^[01xXzZ]\S+$/.test(w)) set(w.slice(1), w[0]!.toLowerCase());
    else if (/^[bB][01xXzZ]+$/.test(w)) set(next() ?? '', w.slice(1).toLowerCase());
    else if (/^[rR]/.test(w)) {
      const volts = Number(w.slice(1));
      if (!Number.isFinite(volts)) return problem('Dosyada okunamayan bir sayı var.', 'There is a number in this file that cannot be read.');
      set(next() ?? '', volts > LIMIT ? '1' : '0');
    } else return problem(`Dosyada anlaşılmayan bir satır var: ${w.slice(0, 20)}`, `There is a line in this file that cannot be understood: ${w.slice(0, 20)}`);
  }
  if (!begun || !lanes.length) return problem('Bu dosyada hiç hat yok.', 'There are no lines in this file.');
  // The recording begins at 0 on the screen, whatever its clock said.
  const zero = first ?? 0;
  for (const { lane } of lanes) {
    for (const step of lane) step[0] -= zero;
    if (!lane.length || lane[0]![0] > 0) lane.unshift([0, 2]);
  }
  return { lanes, seconds: last - zero, left };
}

const plain = (name: string): string => name.normalize('NFD').replace(/ı/g, 'i').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'pin';
const signOf = (i: number): string => String.fromCharCode(33 + i);
/** All lines with the moments at which something changes. */
function* rows(lanes: readonly Wired[], from: number, to: number): Generator<[time: number, levels: readonly Bit[], changed: readonly number[]]> {
  const at = lanes.map(({ lane }) => Math.max(0, lane.findLastIndex(([t]) => t <= from)));
  const levels = lanes.map(({ lane }, i) => lane[at[i]!]?.[1] ?? 2);
  yield [from, levels, lanes.map((_, i) => i)];
  for (;;) {
    let time = Infinity;
    for (const [i, { lane }] of lanes.entries()) time = Math.min(time, lane[at[i]! + 1]?.[0] ?? Infinity);
    if (time > to) return;
    const changed: number[] = [];
    for (const [i, { lane }] of lanes.entries()) {
      if (lane[at[i]! + 1]?.[0] !== time) continue;
      levels[i] = lane[++at[i]!]![1];
      changed.push(i);
    }
    yield [time, levels, changed];
  }
}

/** The lines of a logic analyzer as a .vcd file, in steps of a nanosecond. */
export function lanesToVcd(lanes: readonly Wired[], from: number, to: number): string {
  const lines = ['$version Coff.dev $end', '$timescale 1 ns $end', '$scope module coff $end', ...lanes.map(({ name }, i) => `$var wire 1 ${signOf(i)} ${plain(name)} $end`), '$upscope $end', '$enddefinitions $end'];
  let written = -1;
  for (const [time, levels, changed] of rows(lanes, from, to)) {
    const at = Math.round((time - from) * 1e9);
    if (at !== written) lines.push(`#${at}`);
    written = at;
    for (const i of changed) lines.push(`${levels[i] === 2 ? 'x' : levels[i]}${signOf(i)}`);
  }
  const end = Math.round((to - from) * 1e9);
  if (end > written) lines.push(`#${end}`);
  return `${lines.join('\n')}\n`;
}

/** The same as rows for a table: the second, then each line. */
export const lanesToRows = (lanes: readonly Wired[], from: number, to: number): (string | number)[][] => [['s', ...lanes.map((l) => l.name)], ...Array.from(rows(lanes, from, to), ([time, levels]) => [Number((time - from).toFixed(9)), ...levels.map((l) => (l === 2 ? '' : l))])];

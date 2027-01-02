import type { Name, Row } from '@coff/sketch';

/** What the views of machine code have in common. Addresses are in bytes, as compilers print them. */

export const hex = (n: number, digits = 4): string => `0x${n.toString(16).toUpperCase().padStart(digits, '0')}`;
export const pair = (n: number): string => n.toString(16).toUpperCase().padStart(2, '0');

/** A line of the listing: an instruction, or the name of the place where the next ones begin. */
export type Line = { row: Row; label?: undefined } | { row: Row; label: string };

export function linesFor(rows: readonly Row[], label: (at: number) => string | undefined): Line[] {
  return rows.flatMap((row): Line[] => {
    const name = label(row.at);
    return name === undefined ? [{ row }] : [{ row, label: name }, { row }];
  });
}

/** The line of the instruction at an address, or of the one before it. */
export function indexAt(lines: readonly Line[], at: number): number {
  let [low, high] = [0, lines.length - 1];
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (lines[middle]!.row.at <= at) low = middle;
    else high = middle - 1;
  }
  return lines[low]?.label !== undefined && lines[low + 1]?.row.at === lines[low]!.row.at ? low + 1 : low;
}

export const written = ({ name, args }: Row): string => `${name} ${args.join(', ')}`.trim();

/** The next line with these words, from `from` on and around the end. An address finds its place, such as 0x1a4. */
export function seek(lines: readonly Line[], words: string, from: number): number | undefined {
  const wanted = words.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!wanted || !lines.length) return undefined;
  const address = /^(?:0x|\$)([\da-f]{1,5})$/.exec(wanted)?.[1];
  if (address) return indexAt(lines, parseInt(address, 16));
  for (let k = 1; k <= lines.length; k++) {
    const i = (from + k) % lines.length;
    const { row, label } = lines[i]!;
    if ((label ?? written(row)).toLowerCase().includes(wanted)) return i;
  }
  return undefined;
}

/** What stands at a place of the program, in words: the name before it and how far behind that it is. */
export function nearName(names: readonly Name[], at: number): string {
  let best: Name | undefined;
  for (const n of names) if (n.where === 'flash' && n.at <= at && (!best || n.at > best.at)) best = n;
  return best ? (best.at === at ? best.name : `${best.name}+${hex(at - best.at, 2)}`) : hex(at);
}

/** One value on the stack, and where it may lead back to. */
export interface OnStack {
  at: number;
  value: number;
  /** An address in bytes: the instruction in front of it calls something. */
  back?: number;
}
/** The top of the stack comes first. `calls`: the instruction at this word calls something. */
export function onStack(data: Uint8Array, sp: number, end: number, wide: boolean, calls: (word: number) => boolean, most = 64): OnStack[] {
  const out: OnStack[] = [];
  const long = wide ? 3 : 2;
  for (let at = sp + 1; at <= end && out.length < most; at++) {
    let word = 0;
    for (let i = 0; i < long; i++) word = (word << 8) | (data[at + i] ?? 0);
    const fits = at + long - 1 <= end && (calls(word - 1) || calls(word - 2));
    out.push({ at, value: data[at]!, ...(fits && { back: 2 * word }) });
    if (!fits) continue;
    for (let i = 1; i < long && out.length < most; i++) out.push({ at: ++at, value: data[at]! });
  }
  return out;
}

/** An address that somebody typed: 0x1F, $1F, 1Fh or 31. */
export function addressOf(typed: string): number | undefined {
  const t = typed.trim();
  const [, a, b, c] = /^(?:(?:0x|\$)([\da-f]{1,6})|([\da-f]{1,6})h|(\d{1,7}))$/i.exec(t) ?? [];
  return a ?? b ? parseInt((a ?? b)!, 16) : c ? Number(c) : undefined;
}

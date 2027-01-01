import type { Text } from '@coff/catalog';

/** Where something stands in the program. Lines and columns count from 1. */
export interface Spot {
  line: number;
  col: number;
  length: number;
}

/** Something that keeps the program from running, or that stopped it. */
export interface Problem extends Spot {
  text: Text;
  /** The file it stands in, when that is not the program itself. */
  file?: string;
}

export class SketchError extends Error {
  readonly problem: Problem;
  constructor(at: Spot & { file?: string }, tr: string, en: string) {
    super(`${at.file ? `${at.file}:` : ''}${at.line}:${at.col} ${en}`);
    this.problem = { line: at.line, col: at.col, length: at.length, text: { tr, en }, ...(at.file && { file: at.file }) };
  }
}

export function fail(at: Spot, tr: string, en: string): never {
  throw new SketchError(at, written(tr), written(en));
}

/** A sentence with the names as they stand in the program: what a template makes for the second of many values is `args#2`, what only the third file knows is `@2::speed`, and the Print that a class is built on is `__Print`. */
export const written = (text: string): string => text.replace(/(\w)#\d+/g, '$1').replace(/@h?\d+::/g, '').replace(/\b__(Print|Stream)\b/g, '$1');

/** The known name that is closest to a misspelled one. */
export function closest(name: string, known: Iterable<string>): string | undefined {
  const low = name.toLowerCase();
  // A short word is near to many others: with one letter only its case can be wrong, and `count` was not meant to be `round`.
  let [best, least] = [undefined as string | undefined, Math.min(3, Math.floor((name.length + 2) / 4) + 0.5)];
  for (const k of known) {
    if (k === name || Math.abs(k.length - name.length) > 2) continue;
    // Upper and lower case mixed up is by far the most common mistake, and two letters that changed places come next.
    const d = k.toLowerCase() === low ? 0 : distance(low, k.toLowerCase()) - (sorted(k) === sorted(name) ? 0.5 : 0);
    // In a word of three letters another letter makes another word: `pin` was not meant to be `sin`, and not `PINB` either.
    if (d > 0 && name.length <= 3 && (distance(name, k) > Math.ceil(d) || (k.length <= name.length && sorted(k) !== sorted(name)))) continue;
    if (d < least) [best, least] = [k, d];
  }
  return best;
}

const sorted = (word: string): string => [...word].sort().join('');

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  let above = row;
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      let d = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, above[j - 2]! + 1);
      next.push(d);
    }
    [above, row] = [row, next];
  }
  return row[b.length]!;
}

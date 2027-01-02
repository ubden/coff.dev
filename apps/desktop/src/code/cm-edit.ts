import type { Change } from './types.ts';

/** Small sums with places in a text, for the code window. */

/** Where a line and a column are in the whole text. Both count from 1. */
export function placeAt(source: string, line: number, col: number): number {
  let from = 0;
  for (let i = 1; i < line; i++) {
    const end = source.indexOf('\n', from);
    if (end < 0) return source.length;
    from = end + 1;
  }
  const end = source.indexOf('\n', from);
  return Math.min(from + col - 1, end < 0 ? source.length : end);
}

/** The line of a place, counted from 1. */
export const lineAt = (source: string, at: number): number => source.slice(0, at).split('\n').length;

// Searched from -1, a program that begins with an empty line would give the end of that one.
export const startOfLine = (source: string, at: number): number => (at > 0 ? source.lastIndexOf('\n', at - 1) + 1 : 0);

/** Brackets and the semicolon that close a statement stay with it: small words follow behind them. */
export const behind = (source: string, at: number): number => at + /^[)\]}]*;?/.exec(source.slice(at, at + 12))![0].length;

export function endOfLine(source: string, at: number): number {
  const end = source.indexOf('\n', at);
  return end < 0 ? source.length : end;
}

/** The text after some changes, which are in its order and all counted in the text before. */
export function applied(source: string, changes: readonly Change[]): string {
  let [out, done] = ['', 0];
  for (const c of changes) {
    out += source.slice(done, c.from) + c.insert;
    done = c.to;
  }
  return out + source.slice(done);
}

/** Where a place of the changed text was before. Undefined for letters that were not there. */
export function before(at: number, changes: readonly Change[]): number | undefined {
  let grown = 0;
  for (const c of changes) {
    if (at < c.from + grown) break;
    if (at < c.from + grown + c.insert.length) return undefined;
    grown += c.insert.length - (c.to - c.from);
  }
  return at - grown;
}

/** The smallest single change that makes `next` of `now`. So the cursor and the undo steps of an editor survive a change from outside. */
export function difference(now: string, next: string): Change | undefined {
  if (now === next) return undefined;
  const most = Math.min(now.length, next.length);
  let from = 0;
  while (from < most && now[from] === next[from]) from++;
  let end = 0;
  while (end < most - from && now[now.length - 1 - end] === next[next.length - 1 - end]) end++;
  return { from, to: now.length - end, insert: next.slice(from, next.length - end) };
}

/** What a pin number takes the place of: the number the cursor touches, so 9 becomes 8 and not 98, or the name that a value begins with. A command stays whole. */
export function valueAt(source: string, at: number): [from: number, to: number] {
  const line = startOfLine(source, at);
  const left = /[\p{L}\p{N}_]*$/u.exec(source.slice(line, at))![0];
  const right = /^[\p{L}\p{N}_]*/u.exec(source.slice(at))![0];
  const [from, to] = [at - left.length, at + right.length];
  const number = /^[AD]?\d+$/.test(left + right);
  const value = !left && right !== '' && /[(,=]\s*$/.test(source.slice(line, at)) && !/^\s*[(.]/.test(source.slice(to));
  return number || value ? [from, to] : [at, at];
}

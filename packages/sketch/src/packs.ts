import type { Token } from './lex.ts';
import { fail } from './problem.ts';

/** `typename... Args` or `int... pins`: how many there are, and whether they are types. */
export interface Pack {
  size: number;
  types: boolean;
}

const OPEN = new Set(['(', '[', '{']);
const CLOSE = new Set([')', ']', '}']);

/**
 * Writes out what a template says for any number of things: with two of them `f(args...)` becomes `f(args#1, args#2)`.
 * `plain`: there is one of each, which keeps its name.
 */
export function spread(words: readonly Token[], sizes: ReadonlyMap<string, Pack>, plain = false): Token[] {
  const out = [...words];
  /** The values of functions, with the last word of their function. */
  const values = new Map<string, { pack: Pack; until: Token | undefined }>();
  const op = (k: number, text: string): boolean => out[k]?.kind === 'op' && out[k].text === text;
  const packOf = (k: number): Pack | undefined => {
    const t = out[k]!;
    if (t.kind !== 'name' || op(k - 1, '.') || op(k - 1, '->') || op(k - 1, '::')) return undefined;
    return values.get(t.text)?.pack ?? sizes.get(t.text);
  };
  const packIn = (from: number, to: number): Pack | undefined => {
    let found: Pack | undefined;
    for (let k = from; k < to; k++) {
      const pack = packOf(k);
      if (found && pack && found.size !== pack.size) fail(out[k]!, `Burada birlikte açılanların sayısı farklı: ${found.size} ve ${pack.size}.`, `What is written out together here differs in number: ${found.size} and ${pack.size}.`);
      found ??= pack;
    }
    return found;
  };
  /** The words from one place to another for the one with this number. */
  const copy = (from: number, to: number, n: number): Token[] => Array.from({ length: to - from }, (_, j) => (!plain && packOf(from + j) ? { ...out[from + j]!, text: `${out[from + j]!.text}#${n + 1}` } : out[from + j]!));
  const sign = (at: Token, text: string): Token => ({ ...at, kind: 'op', text });
  const number = (at: Token, value: number): Token => ({ ...at, kind: 'number', text: String(value), value, float: false, suffix: '' });
  /** The bracket that belongs to the one here. */
  const back = (k: number): number => {
    for (let depth = 0; k >= 0; k--) {
      if (out[k]!.kind !== 'op') continue;
      if (CLOSE.has(out[k]!.text)) depth++;
      if (OPEN.has(out[k]!.text) && --depth === 0) break;
    }
    return k;
  };
  const forth = (k: number): number => {
    for (let depth = 0; k < out.length; k++) {
      if (out[k]!.kind !== 'op') continue;
      if (OPEN.has(out[k]!.text)) depth++;
      if (CLOSE.has(out[k]!.text) && --depth === 0) break;
    }
    return k;
  };
  /** The `<` that belongs to the `>` here, if it is a bracket. */
  const angle = (k: number): number => {
    for (let depth = 0; k >= 0; k--) {
      const { kind, text } = out[k]!;
      if (kind !== 'op') continue;
      if (CLOSE.has(text)) k = back(k);
      else if (OPEN.has(text) || text === ';') return -1;
      else if (text === '>') depth++;
      else if (text === '>>') depth += 2;
      else if (text === '<' && --depth === 0) return k;
    }
    return -1;
  };
  /** Where that begins which the three dots belong to. */
  const start = (at: number): number => {
    let k = at - 1;
    for (; k >= 0; k--) {
      const { kind, text } = out[k]!;
      if (kind !== 'op') continue;
      if (CLOSE.has(text)) k = back(k);
      else if (text === '>' || text === '>>') k = Math.max(angle(k), 0) || k;
      else if (OPEN.has(text) || [',', '<', ';', ':'].includes(text)) break;
    }
    return k + 1;
  };
  /** The last word of the function whose values stand here. */
  const end = (k: number): Token | undefined => {
    for (let depth = 0; k < out.length; k++) {
      const { kind, text } = out[k]!;
      if (kind !== 'op') continue;
      if (text === '{' && depth <= 0) {
        k = forth(k);
        if (!op(k + 1, ',') && !op(k + 1, '{')) return out[k];
      } else if (OPEN.has(text)) depth++;
      else if (CLOSE.has(text)) depth--;
      else if (text === ';' && depth <= 0) return out[k];
    }
    return undefined;
  };

  /** `(f(args), ...)`, `(... + args)`, `(0 + ... + args)`: everything joined by one sign. False: it is none of these. */
  const fold = (at: number): boolean => {
    if (!op(at - 1, '(') && !op(at + 1, ')') && !(out[at - 1]!.kind === 'op' && out[at + 1]?.kind === 'op' && out[at - 1]!.text === out[at + 1]!.text)) return false;
    let from = at - 1;
    while (from >= 0 && !(out[from]!.kind === 'op' && OPEN.has(out[from]!.text))) from = (out[from]!.kind === 'op' && CLOSE.has(out[from]!.text) ? back(from) : from) - 1;
    if (!op(from, '(')) return false;
    const to = forth(from);
    const [left, right] = [
      [from + 1, Math.max(from + 1, at - 1)],
      [Math.min(to, at + 2), to],
    ] as const;
    const [a, b] = [packIn(...left), packIn(...right)];
    const joint = out[left[0] < left[1] ? at - 1 : at + 1]!;
    if (!(a || b) || joint.kind !== 'op' || CLOSE.has(joint.text) || OPEN.has(joint.text)) return false;
    // `void f(Args&&...)` only names types.
    if (left[1] - left[0] <= 2 && packOf(left[1] - 1)?.types && ['&', '&&', '*'].includes(joint.text)) return false;
    const { size } = (a ?? b)!;
    const [first, last] = a ? left : right;
    const items = Array.from({ length: size }, (_, n) => copy(first, last, n));
    const other = a ? right : left;
    if (other[0] < other[1]) items[a ? 'push' : 'unshift'](out.slice(...other));
    let all = items[a ? 'pop' : 'shift']();
    while (all && items.length) all = a ? [...items.pop()!, joint, sign(joint, '('), ...all, sign(joint, ')')] : [sign(joint, '('), ...all, sign(joint, ')'), joint, ...items.shift()!];
    if (!all) {
      const none = ({ '&&': 'true', '||': 'false', ',': '0' } as Record<string, string>)[joint.text];
      if (!none) return fail(out[at]!, `Burada hiç değer yok, "${joint.text}" ile birleştirilecek bir şey kalmıyor. Bir başlangıç yaz: (0 ${joint.text} ... ${joint.text} x)`, `There are no values here, so nothing is left to join with "${joint.text}". Write a start: (0 ${joint.text} ... ${joint.text} x)`);
      all = [none === '0' ? number(joint, 0) : { ...joint, kind: 'name', text: none }];
    }
    out.splice(from + 1, to - from - 1, ...all);
    return true;
  };

  for (let at = 0; at < out.length; at++) {
    for (const [name, v] of values) if (v.until === out[at]) values.delete(name);
    if (!op(at, '...')) continue;
    // `sizeof...(Args)`
    if (out[at - 1]?.text === 'sizeof' && op(at + 1, '(')) {
      const pack = packOf(at + 2);
      if (pack) out.splice(--at, 5, number(out[at]!, pack.size));
      continue;
    }
    if (at > 0 && fold(at)) {
      at = Math.max(0, at - 2);
      continue;
    }
    const from = start(at);
    const pack = packIn(from, at);
    if (!pack) continue;
    const named = out[at + 1]?.kind === 'name' ? out[at + 1] : undefined;
    if (named) values.set(named.text, { pack: { size: pack.size, types: false }, until: end(at) });
    const all = Array.from({ length: pack.size }, (_, n) => [...(n ? [sign(out[at]!, ',')] : []), ...copy(from, at, n), ...(named ? copy(at + 1, at + 2, n) : [])]).flat();
    let [first, count] = [from, at + (named ? 2 : 1) - from];
    // With nothing in it, its comma goes as well.
    if (!pack.size && op(first - 1, ',')) [first, count] = [first - 1, count + 1];
    else if (!pack.size && op(first + count, ',')) count++;
    out.splice(first, count, ...all);
    at = first + all.length - 1;
  }
  return out;
}

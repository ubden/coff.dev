import type { FToken } from '../lex.ts';
import { Bound, Bytes, BYTES, Fn, hinted, STR, TYPE_ERROR, type Value } from '../value.ts';

/**
 * The MicroPython of the micro:bit is a smaller one than that of the other boards: it has no f-strings, fewer functions for
 * texts and numbers, and classes may only give a meaning to some of the signs. Programs that use them stop on the real board.
 */

/** Methods of texts and bytes that are left out. */
export const LESS: ReadonlySet<string> = new Set(['center', 'partition', 'rpartition', 'splitlines', 'hex', 'fromhex']);
export const lacks = (o: Value, name: string): boolean => LESS.has(name) && (typeof o === 'string' || o instanceof Bytes || o === STR || o === BYTES);

/** What is left out of modules that are the same otherwise. */
export const LEFT: Readonly<Record<string, ReadonlySet<string>>> = {
  math: new Set('tau inf nan expm1 log2 log10 cosh sinh tanh acosh asinh atanh erf erfc gamma lgamma factorial isclose'.split(' ')),
  collections: new Set(['deque']),
  errno: new Set('EADDRINUSE ECONNABORTED ECONNREFUSED ECONNRESET EHOSTUNREACH ENOBUFS ENOTDIR'.split(' ')),
};

/** Signs for which a class of the program is asked: + and -, and += and -=. The ones that compare are always asked. */
const ASKED = new Set(['__add__', '__sub__', '__iadd__', '__isub__']);
/** Stops at an operator of a class of the program that nobody asks for on a micro:bit. `says`: the words of MicroPython. */
export function askable(f: Value, name: string, says: string): void {
  if (!(f instanceof Bound && f.fn instanceof Fn) || ASKED.has(name)) return;
  hinted(TYPE_ERROR, `micro:bit'in MicroPython'u kendi yazdığın sınıflarda yalnız + ve - işaretlerini ve karşılaştırmaları bilir, ${name} hiç çağrılmaz. Onun yerine adı olan bir fonksiyon yaz ve onu çağır.`, `In your own classes the MicroPython of the micro:bit only knows the signs + and - and those that compare, and never calls ${name}. Write a function with a name instead and call that.`, says);
}

/** The same as an f-string with `format`, for the sentence that says what to write instead. */
export function withFormat(quote: string, raw: boolean, parts: readonly FToken[]): string {
  const given: string[] = [];
  const text = (list: readonly FToken[]): string =>
    list.map((p) => (typeof p === 'string' ? p.replace(/[{}]/g, '$&$&') : (given.push(p.code.trim()), `{${['', '!r', '!s'][p.show]}${p.form ? `:${text(p.form)}` : ''}}`))).join('');
  const words = text(parts);
  // Without a value in it, the f in front of the text is all that is too much. The doubled brackets mean one each there.
  return given.length ? `${raw ? 'r' : ''}${quote}${words}${quote}.format(${given.join(', ')})` : `${raw ? 'r' : ''}${quote}${parts.join('')}${quote}`;
}

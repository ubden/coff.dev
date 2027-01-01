import { int, text, type Table } from '../native.ts';
import { equal, textLength } from '../operate.ts';
import type { Runner } from '../runner.ts';
import { formatAll, repr } from '../show.ts';
import * as V from '../value.ts';
import { Bytes, Dict, Exc, Float, isInt, KEY_ERROR, raise, Tuple, TYPE_ERROR, typeOf, VALUE_ERROR, type Named, type Value } from '../value.ts';
import { more } from './classes.ts';
import { UNICODE_DECODE_ERROR, UNICODE_ENCODE_ERROR } from './errors.ts';

/** Methods of texts, numbers and lists that Python 3 has and MicroPython leaves out, or that take more there. */

type Words = (self: string) => string;
const give = (f: Words) => (m: Runner, self: string) => m.text(f(self));
const is = (test: RegExp) => (_: Runner, self: string) => test.test(self);
const pads = (left: (room: number) => number) => (m: Runner, self: string, width: Value, fill: Value) => {
  const by = text(fill);
  if (textLength(by) !== 1) raise(TYPE_ERROR, 'The fill character must be exactly one character long');
  const room = Math.max(0, int(width) - textLength(self));
  return m.text(by.repeat(left(room)) + self + by.repeat(room - left(room)));
};
const upper: Words = (s) => s.toUpperCase();
const title: Words = (s) => s.toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
/** `startswith` and `endswith` also take a tuple of texts. */
const edge = (test: (s: string, part: string) => boolean, name: string) => (_: Runner, self: string, p: Value, a: Value, b: Value) => {
  const letters = a === null && b === null ? self : Array.from(self).slice(a === null ? 0 : int(a), b === null ? undefined : int(b)).join('');
  if (typeof p === 'string') return test(letters, p);
  return p instanceof Tuple ? p.items.some((x) => test(letters, text(x))) : raise(TYPE_ERROR, `${name} first arg must be str or a tuple of str, not ${typeOf(p).name}`);
};
/** The methods that take their values by name as well: `split(maxsplit=1)`. */
const named = (cls: V.Class, name: string) => (m: Runner, self: Value, sep: Value, most: Value) => (cls.attrs.get(name) as V.Native).run(m, ...([self, sep, most] as never[]));
/** `rsplit(None, 1)` */
const rsplit = (m: Runner, self: string, sep: Value, most: Value): Value => {
  if (sep !== null || int(most) < 0) return named(V.STR, 'rsplit')(m, self, sep, most);
  const out: string[] = [];
  let rest = self.trimEnd();
  while (rest) {
    const i = rest.search(/\s\S*$/);
    if (i < 0 || out.length >= int(most)) return [rest, ...out];
    out.unshift(rest.slice(i + 1));
    rest = rest.slice(0, i).trimEnd();
  }
  return out;
};

const LATIN = new Set(['latin-1', 'latin1', 'iso-8859-1', 'iso8859-1', 'l1', 'cp1252']);
const codecOf = (v: Value): 'utf-8' | 'ascii' | 'latin-1' | 'utf-16' => {
  const name = text(v).toLowerCase().replaceAll('_', '-');
  if (LATIN.has(name)) return 'latin-1';
  if (name === 'ascii' || name === 'us-ascii') return 'ascii';
  return ['utf-8', 'utf8', 'utf-8-sig', 'u8'].includes(name) ? 'utf-8' : raise(V.LOOKUP_ERROR, `unknown encoding: ${text(v)}`);
};
export function encode(s: string, how: Value, errors: Value): Bytes {
  const codec = codecOf(how);
  if (codec === 'utf-8') return new Bytes(new TextEncoder().encode(s));
  const most = codec === 'ascii' ? 128 : 256;
  const out: number[] = [];
  for (const [i, c] of Array.from(s).entries()) {
    const n = c.codePointAt(0)!;
    if (n < most) out.push(n);
    else if (errors === 'replace') out.push(63);
    else if (errors !== 'ignore') raise(UNICODE_ENCODE_ERROR, `'${codec}' codec can't encode character '\\${n < 256 ? `x${n.toString(16)}` : `u${n.toString(16).padStart(4, '0')}`}' in position ${i}: ordinal not in range(${most})`);
  }
  return new Bytes(Uint8Array.from(out));
}
export function decoded(d: Uint8Array, how: Value, errors: Value): string {
  const codec = codecOf(how);
  if (codec === 'latin-1') return Array.from(d, (b) => String.fromCharCode(b)).join('');
  if (errors === 'ignore' || errors === 'replace') return new TextDecoder().decode(d).replaceAll('\ufffd', errors === 'ignore' ? '' : '\ufffd');
  const bad = codec === 'ascii' ? d.findIndex((b) => b > 127) : firstWrong(d);
  if (bad >= 0) raise(UNICODE_DECODE_ERROR, codec, new Bytes(d.slice()), bad, bad + 1, codec === 'ascii' ? 'ordinal not in range(128)' : d[bad]! < 0xc2 || d[bad]! > 0xf4 ? 'invalid start byte' : bad === d.length - 1 ? 'unexpected end of data' : 'invalid continuation byte');
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(d);
}
/** The place of the first byte that belongs to no letter, or -1. */
function firstWrong(d: Uint8Array): number {
  for (let i = 0; i < d.length; ) {
    const b = d[i]!;
    const n = b < 0x80 ? 1 : b >= 0xc2 && b < 0xe0 ? 2 : b >= 0xe0 && b < 0xf0 ? 3 : b >= 0xf0 && b < 0xf5 ? 4 : 0;
    if (!n) return i;
    for (let k = 1; k < n; k++) if (i + k >= d.length || (d[i + k]! & 0xc0) !== 0x80) return i;
    i += n;
  }
  return -1;
}

more(V.STR, {
  'upper()': give(upper),
  'lower()': give((s) => s.toLowerCase()),
  'casefold()': give((s) => s.toLowerCase().replaceAll('ß', 'ss')),
  'title()': give(title),
  'capitalize()': give((s) => ((l) => upper(l.slice(0, 1).join('')) + l.slice(1).join('').toLowerCase())(Array.from(s))),
  'swapcase()': give((s) => Array.from(s, (c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase())).join('')),
  "ljust(width, fillchar=' ', /)": pads(() => 0),
  "rjust(width, fillchar=' ', /)": pads((room) => room),
  "center(width, fillchar=' ', /)": pads((room) => (room >> 1)),
  'zfill(width, /)': (m: Runner, self: string, width: Value) => {
    const [, sign, rest] = /^([+-]?)([\s\S]*)$/.exec(self) as unknown as [string, string, string];
    return m.text(sign + rest.padStart(int(width) - sign.length, '0'));
  },
  'expandtabs(tabsize=8)': (m: Runner, self: string, size: Value) => m.text(self.split('\n').map((l) => l.split('\t').reduce((out, x) => out + (int(size) ? ' '.repeat(int(size) - (out.length % int(size))) : '') + x)).join('\n')),
  'removeprefix(prefix, /)': (_: Runner, self: string, p: Value) => (self.startsWith(text(p)) ? self.slice(text(p).length) : self),
  'removesuffix(suffix, /)': (_: Runner, self: string, p: Value) => (text(p) && self.endsWith(text(p)) ? self.slice(0, -text(p).length) : self),
  'startswith(prefix, start=None, end=None, /)': edge((s, p) => s.startsWith(p), 'startswith'),
  'endswith(suffix, start=None, end=None, /)': edge((s, p) => s.endsWith(p), 'endswith'),
  'split(sep=None, maxsplit=-1)': named(V.STR, 'split'),
  'rsplit(sep=None, maxsplit=-1)': rsplit,
  'join(items, /)': (m: Runner, self: string, items: Value) => m.all(items, (list) => m.text(list.map((v, i) => (typeof V.bare(v) === 'string' ? (V.bare(v) as string) : raise(TYPE_ERROR, `sequence item ${i}: expected str instance, ${typeOf(v).name} found`))).join(self))),
  'isalpha()': is(/^\p{L}+$/u),
  'isdigit()': is(/^[\p{Nd}²³¹⁰⁴-⁹]+$/u),
  'isdecimal()': is(/^\p{Nd}+$/u),
  'isnumeric()': is(/^\p{N}+$/u),
  'isalnum()': is(/^[\p{L}\p{N}]+$/u),
  'isascii()': is(/^[\0-\x7f]*$/),
  'isidentifier()': is(/^[\p{L}_][\p{L}\p{N}_]*$/u),
  'isprintable()': is(/^[^\p{C}\n\r\t]*$/u),
  'isupper()': (_: Runner, self: string) => self === self.toUpperCase() && self !== self.toLowerCase(),
  'islower()': (_: Runner, self: string) => self === self.toLowerCase() && self !== self.toUpperCase(),
  'istitle()': (_: Runner, self: string) => /\p{L}/u.test(self) && self === title(self),
  'format_map(mapping, /)': (m: Runner, self: string, map: Value) => m.text(formatAll(self, [], new Map((V.bare(map) as Dict).map.values()) as Named)),
  'translate(table, /)': (m: Runner, self: string, table: Value) => {
    const map = V.bare(table) as Dict;
    return m.text(Array.from(self, (c) => {
      const v = map.get(c.codePointAt(0));
      return v === undefined ? c : v === null ? '' : typeof v === 'number' ? String.fromCodePoint(v) : text(v);
    }).join(''));
  },
  'static maketrans(x, y=None, z=None, /)': (_: Runner, x: Value, y: Value, z: Value) => {
    if (y === null) return new Dict([...(x as Dict).map.values()].map(([k, v]) => [typeof k === 'string' ? k.codePointAt(0) : k, v] as const));
    const [from, to] = [Array.from(text(x)), Array.from(text(y))];
    if (from.length !== to.length) raise(VALUE_ERROR, 'the first two maketrans arguments must have equal length');
    return new Dict([...from.map((c, i) => [c.codePointAt(0), to[i]!.codePointAt(0)] as const), ...Array.from(z === null ? '' : text(z), (c) => [c.codePointAt(0), null] as const)]);
  },
  "encode(encoding='utf-8', errors='strict')": (_: Runner, self: string, how: Value, errors: Value) => encode(self, how, errors),
});

const forBytes: Table = {
  "decode(encoding='utf-8', errors='strict')": (m: Runner, self: Bytes, how: Value, errors: Value) => m.text(decoded(self.data, how, errors)),
  'split(sep=None, maxsplit=-1)': named(V.BYTES, 'split'),
  'zfill(width, /)': (_: Runner, self: Bytes, width: Value) => {
    const room = Math.max(0, int(width) - self.data.length);
    return new Bytes(Uint8Array.from([...Array<number>(room).fill(48), ...self.data]), self.fixed);
  },
};
more(V.BYTES, forBytes);
more(V.BYTEARRAY, {
  ...forBytes,
  'clear()': (_: Runner, self: Bytes) => void (self.data = new Uint8Array()),
  'copy()': (_: Runner, self: Bytes) => new Bytes(self.data.slice(), false),
  'reverse()': (_: Runner, self: Bytes) => void self.data.reverse(),
  'insert(index, value, /)': (_: Runner, self: Bytes, i: Value, v: Value) => {
    const list = [...self.data];
    list.splice(int(i), 0, int(v));
    self.data = Uint8Array.from(list);
  },
  'pop(index=-1, /)': (_: Runner, self: Bytes, i: Value) => {
    if (!self.data.length) raise(V.INDEX_ERROR, 'pop from empty bytearray');
    const list = [...self.data];
    const [v] = list.splice(int(i), 1);
    self.data = Uint8Array.from(list);
    return v;
  },
  'remove(value, /)': (_: Runner, self: Bytes, v: Value) => {
    const i = self.data.indexOf(int(v));
    if (i < 0) raise(VALUE_ERROR, 'value not found in bytearray');
    self.data = Uint8Array.from([...self.data.slice(0, i), ...self.data.slice(i + 1)]);
  },
});

type Whole = number | bigint | boolean;
more(V.INT, {
  'bit_length()': (_: Runner, self: Whole) => ((n) => (n === 0n ? 0 : (n < 0n ? -n : n).toString(2).length))(BigInt(self)),
  'bit_count()': (_: Runner, self: Whole) => BigInt(self).toString(2).replace(/[^1]/g, '').length,
  'is_integer()': () => true,
  'conjugate()': (_: Runner, self: Whole) => self,
  'as_integer_ratio()': (_: Runner, self: Whole) => new Tuple([self, 1]),
  '__index__()': (_: Runner, self: Whole) => self,
  real: new V.Field((_, self: Whole) => self), imag: 0, numerator: new V.Field((_, self: Whole) => self), denominator: 1,
  "to_bytes(length=1, byteorder='big', *, signed=False)": (_: Runner, self: Whole, size: Value, order: Value, signed: Value) => {
    const n = BigInt(int(size) * 8);
    let v = BigInt(self);
    if (v < 0n && signed !== true) raise(V.OVERFLOW_ERROR, "can't convert negative int to unsigned");
    if (signed === true ? v >= 1n << (n - 1n) || v < -(1n << (n - 1n)) : v >= 1n << n) raise(V.OVERFLOW_ERROR, 'int too big to convert');
    v = BigInt.asUintN(Number(n), v);
    const out = Uint8Array.from({ length: int(size) }, (_, i) => Number((v >> BigInt(8 * i)) & 255n));
    return new Bytes(order === 'little' ? out : out.reverse());
  },
});
more(V.FLOAT, {
  'is_integer()': (_: Runner, self: Float) => Number.isInteger(self.v),
  'conjugate()': (_: Runner, self: Float) => self,
  real: new V.Field((_, self: Float) => self), imag: new V.Field(() => new Float(0)),
  'as_integer_ratio()': (_: Runner, self: Float) => {
    if (!Number.isFinite(self.v)) raise(V.OVERFLOW_ERROR, 'cannot convert Infinity to integer ratio');
    let [n, d] = [self.v, 1n];
    while (!Number.isInteger(n)) [n, d] = [n * 2, d * 2n];
    return new Tuple([V.small(BigInt(n)), V.small(d)]);
  },
});

more(V.LIST, {
  'index(value, start=0, stop=9223372036854775807, /)': (m: Runner, self: Value[], v: Value, a: Value, b: Value) => {
    const at = (i: number) => (i < 0 ? Math.max(0, i + self.length) : i);
    for (let i = at(int(a)); i < Math.min(self.length, at(Number(b))); i++) if (equal(m, self[i], v)) return i;
    return V.told(VALUE_ERROR, 'object not in sequence', `${repr(v)} is not in list`);
  },
  'remove(value, /)': (m: Runner, self: Value[], v: Value) => {
    const i = self.findIndex((x) => equal(m, x, v));
    if (i < 0) V.told(VALUE_ERROR, 'object not in sequence', 'list.remove(x): x not in list');
    self.splice(i, 1);
  },
  'pop(index=-1, /)': (_: Runner, self: Value[], i: Value) => {
    const n = int(i) < 0 ? int(i) + self.length : int(i);
    if (n < 0 || n >= self.length) raise(V.INDEX_ERROR, self.length ? 'pop index out of range' : 'pop from empty list');
    return self.splice(n, 1)[0];
  },
});
more(V.DICT, {
  'copy()': (_: Runner, self: Dict) => new Dict(self.map.values(), self.ordered),
});
more(V.ORDERED_DICT, {
  'move_to_end(key, last=True)': (m: Runner, self: Dict, k: Value, last: Value) => {
    const v = self.get(k);
    if (v === undefined) raise(KEY_ERROR, k);
    const rest = [...self.map.values()].filter(([x]) => !equal(m, x, k));
    self.map.clear();
    for (const [x, y] of m.truth(last) ? [...rest, [k, v] as const] : [[k, v] as const, ...rest]) self.set(x, y);
  },
  'popitem(last=True)': (m: Runner, self: Dict, last: Value) => {
    const pair = [...self.map.values()].at(m.truth(last) ? -1 : 0) ?? raise(KEY_ERROR, 'dictionary is empty');
    self.delete(pair[0]);
    return new Tuple([...pair]);
  },
});
more(V.RANGE, {
  'index(value, /)': (_: Runner, self: V.Range, v: Value) => ((i) => (Number.isInteger(i) && i >= 0 && i < self.length ? i : raise(VALUE_ERROR, `${repr(v)} is not in range`)))((Number(v) - self.start) / self.step),
  'count(value, /)': (_: Runner, self: V.Range, v: Value) => ((i) => Number(isInt(v) && Number.isInteger(i) && i >= 0 && i < self.length))((Number(v) - self.start) / self.step),
});
more(V.BASE_EXCEPTION, {
  'with_traceback(tb, /)': (_: Runner, self: Exc) => self,
  'add_note(note, /)': (_: Runner, self: Exc, note: Value) => {
    const list = self.attrs.get('__notes__');
    if (Array.isArray(list)) list.push(text(note));
    else self.attrs.set('__notes__', [text(note)]);
  },
});
more(V.PROPERTY, { fget: new V.Field((_, self: V.Property) => self.get), fset: new V.Field((_, self: V.Property) => self.set) });
more(V.SLICE, {
  'indices(length, /)': (_: Runner, self: V.Slice, n: Value) => {
    const step = self.step === null ? 1 : int(self.step);
    const at = (v: Value, other: number) => (v === null ? other : Math.max(step < 0 ? -1 : 0, Math.min(step < 0 ? int(n) - 1 : int(n), int(v) < 0 ? int(v) + int(n) : int(v))));
    return new Tuple([at(self.start, step < 0 ? int(n) - 1 : 0), at(self.stop, step < 0 ? -1 : int(n)), step]);
  },
});


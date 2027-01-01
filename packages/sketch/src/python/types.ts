import { Op } from './code.ts';
import { andThen as then, call, Later, Resume, type Steps } from './later.ts';
import { apply, data, decode, extend, field, float, func, int, MISSING, text, type Table } from './native.ts';
import { compare, equal, fit, textLength, truncate, wide } from './operate.ts';
import type { Runner } from './runner.ts';
import { formatAll, repr, writing } from './show.ts';
import * as V from './value.ts';
import { Bytes, Class, Dict, DONE, era, Float, isInt, KEY_ERROR, NumberList, PySet, raise, Raised, small, Tuple, TYPE_ERROR, typeOf, VALUE_ERROR, type Named, type Value } from './value.ts';

/** The methods of texts, lists and all the other kinds of values that belong to the language. */

const latin = (d: Uint8Array): string => Array.from(d, (b) => String.fromCharCode(b)).join('');
const unlatin = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0));

/** MicroPython knows upper and lower case only for the letters from a to z. */
const upper = (s: string): string => s.replace(/[a-z]+/g, (x) => x.toUpperCase());
const lower = (s: string): string => s.replace(/[A-Z]+/g, (x) => x.toLowerCase());
const BLANK = ' \t\n\r\v\f';

/** Methods that texts and bytes share. `self` is worked on as a JavaScript text; `take` and `give` go there and back. */
function texts<T>(open: (self: T) => string, take: (v: Value) => string, give: (m: Runner, s: string, self: T) => Value): Table {
  /** Turns places of the program into those of JavaScript, and back. */
  const at = (s: string, v: Value, other: number): number => {
    if (v === null) return other;
    const n = textLength(s);
    const i = Math.min(n, Math.max(0, int(v) < 0 ? int(v) + n : int(v)));
    return wide(s) ? wide(s)!.slice(0, i).join('').length : i;
  };
  const back = (s: string, i: number) => (i > 0 && wide(s) ? textLength(s.slice(0, i)) : i);
  const search = (s: string, part: string, from: Value, to: Value, last: boolean): number => {
    const [a, b] = [at(s, from, 0), at(s, to, s.length)];
    const i = last ? s.slice(0, b).lastIndexOf(part) : s.slice(0, b).indexOf(part, a);
    return i < a ? -1 : back(s, i);
  };
  const strip = (s: string, chars: Value, left: boolean, right: boolean): string => {
    const set = chars === null ? BLANK : take(chars);
    let [a, b] = [0, s.length];
    while (left && a < b && set.includes(s[a]!)) a++;
    while (right && b > a && set.includes(s[b - 1]!)) b--;
    return s.slice(a, b);
  };
  const found = (i: number): number => (i < 0 ? raise(VALUE_ERROR, 'substring not found') : i);
  const is = (test: RegExp) => (_: Runner, self: T) => test.test(open(self));
  const part = (m: Runner, self: T, sep: Value, last: boolean): Value => {
    const s = open(self);
    const p = take(sep);
    if (!p) raise(VALUE_ERROR, 'empty separator');
    const i = last ? s.lastIndexOf(p) : s.indexOf(p);
    const three = i < 0 ? (last ? ['', '', s] : [s, '', '']) : [s.slice(0, i), p, s.slice(i + p.length)];
    return m.tuple(three.map((x) => give(m, x, self)));
  };
  const split = (s: string, sep: Value, most: number): string[] => {
    if (sep === null) {
      const out: string[] = [];
      let rest = strip(s, null, true, false);
      while (rest) {
        const i = rest.search(/[ \t\n\r\v\f]/);
        if (i < 0 || (most >= 0 && out.length >= most)) return [...out, rest];
        out.push(rest.slice(0, i));
        rest = strip(rest.slice(i), null, true, false);
      }
      return out;
    }
    const p = take(sep);
    if (!p) raise(VALUE_ERROR, 'empty separator');
    const all = s.split(p);
    return most >= 0 && all.length > most + 1 ? [...all.slice(0, most), all.slice(most).join(p)] : all;
  };
  return {
    'find(sub, start=None, end=None, /)': (_: Runner, self: T, sub: Value, a: Value, b: Value) => search(open(self), take(sub), a, b, false),
    'rfind(sub, start=None, end=None, /)': (_: Runner, self: T, sub: Value, a: Value, b: Value) => search(open(self), take(sub), a, b, true),
    'index(sub, start=None, end=None, /)': (_: Runner, self: T, sub: Value, a: Value, b: Value) => found(search(open(self), take(sub), a, b, false)),
    'rindex(sub, start=None, end=None, /)': (_: Runner, self: T, sub: Value, a: Value, b: Value) => found(search(open(self), take(sub), a, b, true)),
    'join(items, /)': (m: Runner, self: T, items: Value) =>
      m.all(items, (list) => {
        const parts = list.map((v) => (typeOf(v) === typeOf(self) || (v instanceof Bytes && self instanceof Bytes) ? take(v) : raise(TYPE_ERROR, 'join expects a list of str/bytes objects consistent with self object')));
        return give(m, parts.join(open(self)), self);
      }),
    'split(sep=None, maxsplit=-1, /)': (m: Runner, self: T, sep: Value, most: Value) => split(open(self), sep, int(most)).map((x) => give(m, x, self)),
    'rsplit(sep=None, maxsplit=-1, /)': (m: Runner, self: T, sep: Value, most: Value) => {
      const n = int(most);
      if (sep === null && n >= 0) raise(V.NOT_IMPLEMENTED_ERROR, 'rsplit(None,n)');
      const all = split(open(self), sep, -1);
      const cut = n < 0 || all.length <= n + 1 ? all : [all.slice(0, all.length - n).join(take(sep)), ...all.slice(all.length - n)];
      return cut.map((x) => give(m, x, self));
    },
    'splitlines(keepends=False)': (m: Runner, self: T, keep: Value) => (open(self).match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) ?? []).map((x) => give(m, m.truth(keep) ? x : x.replace(/[\r\n]+$/, ''), self)),
    'startswith(prefix, start=0, /)': (_: Runner, self: T, p: Value, from: Value) => open(self).startsWith(take(p), at(open(self), from, 0)),
    'endswith(suffix, /)': (_: Runner, self: T, p: Value) => open(self).endsWith(take(p)),
    'strip(chars=None, /)': (m: Runner, self: T, c: Value) => give(m, strip(open(self), c, true, true), self),
    'lstrip(chars=None, /)': (m: Runner, self: T, c: Value) => give(m, strip(open(self), c, true, false), self),
    'rstrip(chars=None, /)': (m: Runner, self: T, c: Value) => give(m, strip(open(self), c, false, true), self),
    'replace(old, new, count=-1, /)': (m: Runner, self: T, a: Value, b: Value, most: Value) => {
      const [s, old, fresh] = [open(self), take(a), take(b)];
      let n = int(most);
      if (n < 0) return give(m, s.split(old).join(fresh), self);
      let [out, i] = ['', 0];
      for (let j = s.indexOf(old); n > 0 && j >= 0; n--, j = s.indexOf(old, i)) {
        out += s.slice(i, j) + fresh;
        i = j + old.length;
        if (!old) break;
      }
      return give(m, out + s.slice(i), self);
    },
    'count(sub, start=None, end=None, /)': (_: Runner, self: T, sub: Value, a: Value, b: Value) => {
      const s = open(self);
      const inside = s.slice(at(s, a, 0), at(s, b, s.length));
      const p = take(sub);
      return p ? inside.split(p).length - 1 : textLength(inside) + 1;
    },
    'partition(sep, /)': (m: Runner, self: T, sep: Value) => part(m, self, sep, false),
    'rpartition(sep, /)': (m: Runner, self: T, sep: Value) => part(m, self, sep, true),
    'center(width, /)': (m: Runner, self: T, width: Value) => {
      const s = open(self);
      const free = Math.max(0, int(width) - textLength(s));
      return give(m, ' '.repeat(free >> 1) + s + ' '.repeat(free - (free >> 1)), self);
    },
    'lower()': (m: Runner, self: T) => give(m, lower(open(self)), self),
    'upper()': (m: Runner, self: T) => give(m, upper(open(self)), self),
    'isspace()': is(/^[ \t\n\r\v\f]+$/),
    'isalpha()': is(/^[a-zA-Z]+$/),
    'isdigit()': is(/^\d+$/),
    'isupper()': is(/^[^a-z]*[A-Z][^a-z]*$/),
    'islower()': is(/^[^A-Z]*[a-z][^A-Z]*$/),
  };
}

const CODECS = new Set(['utf-8', 'utf8', 'ascii']);
const codec = (v: Value): void => {
  if (!CODECS.has(text(v).toLowerCase())) raise(V.LOOKUP_ERROR, `unknown encoding: ${text(v)}`);
};

extend(V.STR, {
  ...texts<string>((s) => s, text, (m, s) => m.text(s)),
  'format(*args, **named)': (m: Runner, self: string, args: Value[], named: Named) => {
    m.took(15 + writing(args));
    return m.text(formatAll(self, args, named));
  },
  "encode(encoding='utf-8', errors='strict', /)": (_: Runner, self: string, how: Value) => {
    codec(how);
    return new Bytes(new TextEncoder().encode(self));
  },
});

const forBytes: Table = {
  ...texts<Bytes>((b) => latin(b.data), (v) => latin(typeof v === 'string' ? raise(TYPE_ERROR, 'object with buffer protocol required') : data(v)), (m, s, self) => {
    m.take(17 + s.length);
    return new Bytes(unlatin(s), self.fixed);
  }),
  "decode(encoding='utf-8', errors='strict', /)": (m: Runner, self: Bytes, how: Value, errors: Value) => {
    codec(how);
    return m.text(errors === 'ignore' || errors === 'replace' ? new TextDecoder().decode(self.data).replaceAll('\ufffd', errors === 'ignore' ? '' : '\ufffd') : decode(self.data));
  },
  'hex(sep=None, /)': (m: Runner, self: Bytes, sep: Value) => m.text(Array.from(self.data, (b) => b.toString(16).padStart(2, '0')).join(sep === null ? '' : text(sep))),
  'static fromhex(text, /)': (_: Runner, s: Value) => new Bytes(unhex(text(s).replace(/\s/g, ''))),
};
export function unhex(s: string): Uint8Array {
  if (s.length % 2 || /[^\da-fA-F]/.test(s)) raise(VALUE_ERROR, s.length % 2 ? 'odd-length string' : 'non-hex digit found');
  return Uint8Array.from(s.match(/../g) ?? [], (h) => parseInt(h, 16));
}
extend(V.BYTES, {
  ...forBytes,
  // MicroPython has it although Python on a computer does not.
  'format(*args, **named)': (m: Runner, self: Bytes, args: Value[], named: Named) => {
    m.took(15 + writing(args));
    return new Bytes(new TextEncoder().encode(formatAll(new TextDecoder().decode(self.data), args, named)));
  },
});
extend(V.BYTEARRAY, {
  ...forBytes,
  'append(value, /)': (m: Runner, self: Bytes, v: Value) => {
    self.add([Number(fit('B', v)) & 255]);
    m.take(2);
  },
  'extend(data, /)': (m: Runner, self: Bytes, v: Value) => {
    const more = data(v).slice();
    self.add(more);
    m.take(more.length);
  },
});

extend(V.ARRAY, {
  'append(value, /)': (_: Runner, self: NumberList, v: Value) => grow(self, [fit(self.code, v)]),
  'extend(values, /)': (m: Runner, self: NumberList, v: Value) => then(m.all(v, (items) => grow(self, items.map((x) => fit(self.code, x)))), () => null),
  'decode()': (m: Runner, self: NumberList) => m.text(decode(data(self))),
});
function grow(self: NumberList, more: readonly (number | bigint)[]): null {
  const next = new (self.data.constructor as Uint8ArrayConstructor)(self.data.length + more.length);
  next.set(self.data as Uint8Array);
  more.forEach((v, i) => ((next as unknown as (number | bigint)[])[self.data.length + i] = v));
  self.data = next;
  return null;
}

/** Puts values in order. `key` may be a function of the program. */
export function* sorted(m: Runner, items: readonly Value[], key: Value, reverse: boolean): Steps<Value[]> {
  const pairs: { v: Value; by: Value }[] = [];
  for (const v of items) pairs.push({ v, by: key === null ? v : yield* call(key, v) });
  m.took(items.length * Math.log2(items.length + 1) * 3);
  m.take(4 * items.length);
  const less = (a: Value, b: Value) => (typeof a === 'number' && typeof b === 'number' ? a < b : compare(m, Op.LT, a, b));
  pairs.sort((a, b) => (less(a.by, b.by) ? -1 : less(b.by, a.by) ? 1 : 0) * (reverse ? -1 : 1));
  return pairs.map((p) => p.v);
}

const whereIs = (m: Runner, list: readonly Value[], v: Value, from = 0, to = list.length): number => {
  for (let i = from < 0 ? Math.max(0, from + list.length) : from; i < Math.min(list.length, to < 0 ? to + list.length : to); i++) if (equal(m, list[i], v)) return i;
  return raise(VALUE_ERROR, 'object not in sequence');
};

extend(V.LIST, {
  'append(value, /)': (m: Runner, self: Value[], v: Value) => {
    self.push(v);
    m.take(4);
  },
  'clear()': (_: Runner, self: Value[]) => void (self.length = 0),
  'copy()': (m: Runner, self: Value[]) => {
    m.take(16 + 4 * self.length);
    return [...self];
  },
  'count(value, /)': (m: Runner, self: Value[], v: Value) => self.filter((x) => equal(m, x, v)).length,
  'extend(values, /)': (m: Runner, self: Value[], v: Value) =>
    m.all(v, (items) => {
      m.take(4 * items.length);
      for (const x of items === self ? [...items] : items) self.push(x);
      return null;
    }),
  'index(value, start=0, stop=2147483647, /)': (m: Runner, self: Value[], v: Value, a: Value, b: Value) => whereIs(m, self, v, int(a), int(b)),
  'insert(index, value, /)': (m: Runner, self: Value[], i: Value, v: Value) => {
    self.splice(int(i), 0, v);
    m.take(4);
  },
  'pop(index=-1, /)': (_: Runner, self: Value[], i: Value) => {
    if (!self.length) raise(V.INDEX_ERROR, 'pop from empty list');
    const n = int(i) < 0 ? int(i) + self.length : int(i);
    if (n < 0 || n >= self.length) raise(V.INDEX_ERROR, 'list index out of range');
    return self.splice(n, 1)[0];
  },
  'remove(value, /)': (m: Runner, self: Value[], v: Value) => void self.splice(whereIs(m, self, v), 1),
  'reverse()': (_: Runner, self: Value[]) => void self.reverse(),
  *'sort(*, key=None, reverse=False)'(m: Runner, self: Value[], key: Value, reverse: Value): Steps {
    const list = yield* sorted(m, [...self], key, m.truth(reverse));
    self.splice(0, self.length, ...list);
    return null;
  },
});

extend(V.TUPLE, {
  'count(value, /)': (m: Runner, self: Tuple, v: Value) => self.items.filter((x) => equal(m, x, v)).length,
  'index(value, start=0, stop=2147483647, /)': (m: Runner, self: Tuple, v: Value, a: Value, b: Value) => whereIs(m, self.items, v, int(a), int(b)),
});

/** Puts everything from another dict, or from pairs, into a dict. */
export const merge = (m: Runner, into: Dict, from: Value): Value => {
  from = V.bare(from);
  if (from instanceof Dict) {
    for (const [k, v] of from.map.values()) into.set(k, v);
    m.take(8 * from.size);
    return null;
  }
  return m.all(from, (items) => {
    for (const [i, p] of items.entries()) {
      const pair = m.items(p);
      if (pair?.length !== 2) V.told(VALUE_ERROR, 'dict update sequence has wrong length', pair ? `#${i} has length ${pair.length}; 2 is required` : `#${i}`);
      into.set(pair![0], pair![1]);
    }
    m.take(8 * items.length);
    return null;
  });
};
const drop = (self: Dict, key: Value, other: Value): Value => {
  const v = self.get(key);
  if (v === undefined) return other === MISSING ? raise(KEY_ERROR, key) : other;
  self.delete(key);
  return v;
};
extend(V.DICT, {
  'clear()': (_: Runner, self: Dict) => self.map.clear(),
  'copy()': (m: Runner, self: Dict) => {
    m.take(24 + 8 * self.size);
    return new Dict(self.map.values(), self.ordered);
  },
  'static fromkeys(keys, value=None, /)': (m: Runner, keys: Value, v: Value) => m.all(keys, (items) => new Dict(items.map((k) => [k, v] as const))),
  'get(key, default=None, /)': (_: Runner, self: Dict, k: Value, other: Value) => {
    const v = self.get(k);
    return v === undefined ? other : v;
  },
  'items()': (_: Runner, self: Dict) => new V.DictView(self, 'items'),
  'keys()': (_: Runner, self: Dict) => new V.DictView(self, 'keys'),
  'values()': (_: Runner, self: Dict) => new V.DictView(self, 'values'),
  'pop(key, default=..., /)': (_: Runner, self: Dict, k: Value, other: Value) => drop(self, k, other),
  'popitem()': (_: Runner, self: Dict) => {
    const last = [...self.map.values()].at(-1) ?? raise(KEY_ERROR, 'popitem(): dictionary is empty');
    self.delete(last[0]);
    return new Tuple([...last]);
  },
  'setdefault(key, default=None, /)': (m: Runner, self: Dict, k: Value, other: Value) => {
    if (!self.has(k)) {
      m.take(8);
      self.set(k, other);
    }
    return self.get(k);
  },
  'update(other=None, /, **named)': (m: Runner, self: Dict, other: Value, named: Named) =>
    then(other === null ? null : merge(m, self, other), () => {
      for (const [k, v] of named) self.set(k, v);
      return null;
    }),
});

const asSet = (items: readonly Value[]) => new PySet(items);
/** Methods that take any values and do the same as an operator. */
const two = (go: (a: PySet, b: PySet) => Iterable<Value>, change: boolean) => (m: Runner, self: PySet, others: Value[]) => {
  const step = (now: PySet, i: number): Value => (i >= others.length ? now : m.all(others[i], (items) => step(new PySet(go(now, asSet(items)), self.frozen), i + 1)));
  return then(step(self, 0), (out) => {
    if (!change) return out === self ? new PySet(self.map.values(), self.frozen) : out;
    const keep = [...(out as PySet).map];
    self.map.clear();
    for (const [k, v] of keep) self.map.set(k, v);
    return null;
  });
};
const minus = (a: PySet, b: PySet) => [...a.map.values()].filter((v) => !b.has(v));
const both = (a: PySet, b: PySet) => [...a.map.values()].filter((v) => b.has(v));
const either = (a: PySet, b: PySet) => [...a.map.values(), ...b.map.values()];
const oneOf = (a: PySet, b: PySet) => [...minus(a, b), ...minus(b, a)];
const shared: Table = {
  'copy()': (_: Runner, self: PySet) => new PySet(self.map.values(), self.frozen),
  'difference(*others)': two(minus, false),
  'intersection(*others)': two(both, false),
  'union(*others)': two(either, false),
  'symmetric_difference(*others)': two(oneOf, false),
  'isdisjoint(other, /)': (m: Runner, self: PySet, v: Value) => m.all(v, (items) => !items.some((x) => self.has(x))),
  'issubset(other, /)': (m: Runner, self: PySet, v: Value) => m.all(v, (items) => minus(self, asSet(items)).length === 0),
  'issuperset(other, /)': (m: Runner, self: PySet, v: Value) => m.all(v, (items) => items.every((x) => self.has(x))),
};
extend(V.FROZENSET, shared);
extend(V.SET, {
  ...shared,
  'add(value, /)': (m: Runner, self: PySet, v: Value) => {
    self.add(v);
    m.take(4);
  },
  'clear()': (_: Runner, self: PySet) => self.map.clear(),
  'discard(value, /)': (_: Runner, self: PySet, v: Value) => void self.delete(v),
  'remove(value, /)': (_: Runner, self: PySet, v: Value) => (self.delete(v) ? null : raise(KEY_ERROR, v)),
  'pop()': (_: Runner, self: PySet) => {
    const [first] = self.map;
    if (!first) return raise(KEY_ERROR, 'pop from an empty set');
    self.map.delete(first[0]);
    return first[1];
  },
  'update(*others)': two(either, true),
  'difference_update(*others)': two(minus, true),
  'intersection_update(*others)': two(both, true),
  'symmetric_difference_update(*others)': two(oneOf, true),
});

extend(V.INT, {
  "static from_bytes(bytes, byteorder='big', signed=False)": (_: Runner, v: Value, order: Value, signed: Value) => {
    const d = [...data(v)];
    if (order !== 'little') d.reverse();
    const n = d.reduceRight((sum, b) => sum * 256n + BigInt(b), 0n);
    return small(signed === true && d.length ? BigInt.asIntN(d.length * 8, n) : n);
  },
  "to_bytes(length, byteorder='big', signed=False)": (_: Runner, self: number | bigint | boolean, size: Value, order: Value) => {
    const n = int(size);
    let v = BigInt(self);
    if (v >= 1n << BigInt(n * 8) || v < -(1n << BigInt(Math.max(0, n * 8 - 1)))) raise(V.OVERFLOW_ERROR, 'buffer too small');
    v = BigInt.asUintN(n * 8, v);
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++, v >>= 8n) out[order === 'little' ? i : n - 1 - i] = Number(v & 255n);
    return new Bytes(out);
  },
});

for (const cls of [V.SLICE, V.RANGE]) {
  extend(cls, { start: field((_, self: V.Slice) => self.start), stop: field((_, self: V.Slice) => self.stop), step: field((_, self: V.Slice) => self.step) });
}
extend(V.MEMORYVIEW, { itemsize: field((_, self: V.MemoryView) => self.data.BYTES_PER_ELEMENT) });

extend(V.PROPERTY, {
  'getter(fn, /)': (_: Runner, self: V.Property, fn: Value) => new V.Property(fn, self.set, self.del),
  'setter(fn, /)': (_: Runner, self: V.Property, fn: Value) => new V.Property(self.get, fn, self.del),
  'deleter(fn, /)': (_: Runner, self: V.Property, fn: Value) => new V.Property(self.get, self.set, fn),
});

/** What a generator gives next, or StopIteration with its result. */
export function* step(m: Runner, gen: Value, value: Value = null, error?: Value): Steps {
  const v = yield new Resume(gen, value, error);
  if (v !== DONE) return v;
  return m.result === null ? raise(V.STOP_ITERATION) : raise(V.STOP_ITERATION, m.result);
}
extend(V.GENERATOR, {
  *'__next__()'(m: Runner, self: Value): Steps {
    return yield* step(m, self);
  },
  *'send(value, /)'(m: Runner, self: Value, v: Value): Steps {
    return yield* step(m, self, v);
  },
  *'throw(type, value=None, traceback=None, /)'(m: Runner, self: Value, type: Value, value: Value): Steps {
    const exc = type instanceof Class ? yield* value === null ? call(type) : call(type, value) : type;
    return yield* step(m, self, null, exc);
  },
  *'close()'(_: Runner, self: Value): Steps {
    try {
      const v = yield new Resume(self, null, new V.Exc(V.GENERATOR_EXIT));
      if (v !== DONE) raise(V.RUNTIME_ERROR, 'generator ignored GeneratorExit');
    } catch (e) {
      if (!(e instanceof Raised) || !(e.exc.cls.is(V.GENERATOR_EXIT) || e.exc.cls.is(V.STOP_ITERATION))) throw e;
    }
    return null;
  },
});

extend(V.BASE_EXCEPTION, {
  '__init__(*args)': (_: Runner, self: V.Exc, args: Value[]) => {
    self.args = args;
  },
});

// ---- making values out of others: int("5"), list(range(3))

const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';
export function parseInteger(s: string, base: number): number | bigint {
  const wrong = (): never => V.told(VALUE_ERROR, `invalid syntax for integer with base ${base}`, repr(s));
  if (era.three && (base < 0 || base === 1 || base > 36)) raise(VALUE_ERROR, 'int() base must be >= 2 and <= 36, or 0');
  const m = /^\s*([+-]?)(0[xXoObB])?([\da-zA-Z_]+)\s*$/.exec(s);
  if (!m || base === 1 || base > 36 || base < 0) return wrong();
  let digits = m[3]!.toLowerCase();
  const own = m[2] ? { x: 16, o: 8, b: 2 }[m[2][1]!.toLowerCase() as 'x' | 'o' | 'b'] : undefined;
  if (own && base !== 0 && base !== own) {
    // The b of 0b1 may be a digit when the base is large enough.
    digits = m[2]!.toLowerCase() + digits;
  } else if (own) base = own;
  if (base === 0) base = 10;
  digits = digits.replaceAll('_', '');
  let v = 0n;
  if (base === 10 && /^\d+$/.test(digits)) v = BigInt(digits);
  else {
    for (const c of digits) {
      const d = DIGITS.indexOf(c);
      if (d < 0 || d >= base) return wrong();
      v = v * BigInt(base) + BigInt(d);
    }
  }
  return small(m[1] === '-' ? -v : v);
}

export function parseFloat32(s: string): Float {
  const t = s.trim().toLowerCase().replaceAll('_', '');
  const m = /^([+-]?)(inf(?:inity)?|nan)$/.exec(t);
  if (m) return new Float(m[2] === 'nan' ? NaN : m[1] === '-' ? -Infinity : Infinity);
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/.test(t)) V.told(VALUE_ERROR, 'invalid syntax for number', repr(s));
  return new Float(Number(t));
}

/** Classes that make their objects here: the maker, and how it is called. */
const makes = (cls: Class, words: string, make: (m: Runner, ...values: never[]) => Value): void => {
  const f = func(words, make);
  cls.way = f.way;
  cls.make = (m, _cls, args, named) => apply(m, f, args, named);
};

makes(V.INT, 'int(x=0, base=10, /)', (m: Runner, x: Value, base: Value) => {
  x = V.bare(x);
  if (typeof x === 'string') {
    // Each further digit multiplies all that is there.
    m.took(x.length * (1 + x.length * 0.01));
    return parseInteger(x, int(base));
  }
  if (x instanceof Bytes) return parseInteger(latin(x.data), int(base));
  if (x instanceof Float) return truncate(x.v);
  if (x instanceof V.Instance) {
    const f = m.method(x, '__int__');
    if (f !== undefined) return new Later(call(f));
  }
  return typeof x === 'bigint' ? x : isInt(x) ? int(x) : V.told(TYPE_ERROR, `can't convert ${typeOf(x).name} to int`, 'int()');
});
makes(V.FLOAT, 'float(x=0, /)', (m: Runner, x: Value) => {
  x = V.bare(x);
  if (x instanceof V.Instance) {
    const f = m.method(x, '__float__');
    if (f !== undefined) return new Later(call(f));
  }
  return typeof x === 'string' ? parseFloat32(x) : x instanceof Bytes ? parseFloat32(latin(x.data)) : x instanceof Float ? x : isInt(x) ? m.float(float(x)) : V.told(TYPE_ERROR, `can't convert ${typeOf(x).name} to float`, 'float()');
});
makes(V.BOOL, 'bool(x=False, /)', (m: Runner, x: Value) => m.truth(x));

export const bytesFrom = (m: Runner, v: Value, coded: Value, fixed: boolean): Value => {
  v = V.bare(v);
  if (typeof v === 'string') return coded === null ? raise(TYPE_ERROR, 'string argument without an encoding') : new Bytes(new TextEncoder().encode(v), fixed);
  if (isInt(v)) {
    if (Number(v) < 0) raise(VALUE_ERROR, '');
    m.take(Number(v));
    return new Bytes(new Uint8Array(Number(v)), fixed);
  }
  if (v instanceof Bytes || v instanceof NumberList || v instanceof V.MemoryView) {
    m.take(data(v).length);
    return new Bytes(data(v).slice(), fixed);
  }
  return m.all(v, (items) =>
    new Bytes(
      Uint8Array.from(items, (x) => {
        const n = int(x);
        return fixed && (n < 0 || n > 255) ? raise(VALUE_ERROR, 'bytes value out of range') : n;
      }),
      fixed,
    ),
  );
};
const withEmpty = (cls: Class, name: string, fixed: boolean) => {
  makes(cls, `${name}(source=0, encoding=None, errors=None, /)`, (m: Runner, v: Value, coded: Value) => bytesFrom(m, v, coded, fixed));
};
withEmpty(V.BYTES, 'bytes', true);
withEmpty(V.BYTEARRAY, 'bytearray', false);
makes(V.MEMORYVIEW, 'memoryview(object, /)', (_: Runner, v: Value) => {
  v = V.bare(v);
  if (v instanceof NumberList || v instanceof V.MemoryView) return new V.MemoryView(v.code, v.data, false);
  return v instanceof Bytes ? new V.MemoryView('B', v.data, v.fixed) : raise(TYPE_ERROR, 'object with buffer protocol required');
});
makes(V.LIST, 'list(items=None, /)', (m: Runner, v: Value) =>
  v === null ? [] : m.all(v, (items) => {
    m.take(16 + 4 * items.length);
    return [...items];
  }),
);
makes(V.TUPLE, 'tuple(items=None, /)', (m: Runner, v: Value) => (v === null ? new Tuple([]) : v instanceof Tuple && !v.cls ? v : m.all(v, (items) => m.tuple([...items]))));
makes(V.SET, 'set(items=None, /)', (m: Runner, v: Value) => (v === null ? new PySet() : m.all(v, (items) => new PySet(items))));
makes(V.FROZENSET, 'frozenset(items=None, /)', (m: Runner, v: Value) => (v === null ? new PySet([], true) : m.all(v, (items) => new PySet(items, true))));
const makeDict = (ordered: boolean) => (m: Runner, from: Value, named: Named) => {
  const d = new Dict(undefined, ordered);
  return then(from === null ? null : merge(m, d, from), () => {
    for (const [k, v] of named) d.set(k, v);
    return d;
  });
};
makes(V.DICT, 'dict(items=None, /, **named)', makeDict(false));
makes(V.ORDERED_DICT, 'OrderedDict(items=None, /, **named)', makeDict(true));
makes(V.RANGE, 'range(start, stop=None, step=1, /)', (_: Runner, a: Value, b: Value, s: Value) => {
  const step = int(s);
  if (step === 0) raise(VALUE_ERROR, '');
  return b === null ? new V.Range(0, int(a), step) : new V.Range(int(a), int(b), step);
});
makes(V.SLICE, 'slice(start, stop=None, step=None, /)', (_: Runner, a: Value, b: Value, s: Value) => (b === null && s === null ? new V.Slice(null, a, null) : new V.Slice(a, b, s)));
makes(V.PROPERTY, 'property(fget=None, fset=None, fdel=None, doc=None)', (_: Runner, a: Value, b: Value, c: Value) => new V.Property(a, b, c));
makes(V.STATICMETHOD, 'staticmethod(fn, /)', (_: Runner, f: Value) => new V.StaticMethod(f));
makes(V.CLASSMETHOD, 'classmethod(fn, /)', (_: Runner, f: Value) => new V.ClassMethod(f));
makes(V.SUPER, 'super(type, object, /)', (_: Runner, c: Value, o: Value) => (c instanceof Class ? new V.Super(c, o) : raise(TYPE_ERROR, '')));

const KINDS: Record<string, new (n: number) => NumberList['data']> = { b: Int8Array, B: Uint8Array, h: Int16Array, H: Uint16Array, i: Int32Array, I: Uint32Array, l: Int32Array, L: Uint32Array, q: BigInt64Array, Q: BigUint64Array, f: Float32Array, d: Float64Array };
makes(V.ARRAY, 'array(typecode, items=None, /)', (m: Runner, code: Value, from: Value) => {
  const Kind = KINDS[text(code)] ?? raise(VALUE_ERROR, 'bad typecode');
  if (from === null) return new NumberList(text(code), new Kind(0));
  if (from instanceof Bytes) {
    const n = Math.floor(from.data.length / new Kind(0).BYTES_PER_ELEMENT);
    const out = new Kind(n);
    new Uint8Array(out.buffer).set(from.data.slice(0, out.byteLength));
    return new NumberList(text(code), out);
  }
  return m.all(from, (items) => {
    const out = new Kind(items.length);
    m.take(out.byteLength);
    items.forEach((v, i) => ((out as unknown as (number | bigint)[])[i] = fit(text(code), v)));
    return new NumberList(text(code), out);
  });
});

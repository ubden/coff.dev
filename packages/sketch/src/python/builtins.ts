import { Op } from './code.ts';
import { compileProgram, compileValue } from './compile.ts';
import { andThen as then, call, Later, Resume, type Steps } from './later.ts';
import { askable } from './microbit/core.ts';
import { attrs, data, float, func, int, MISSING, text, type Table } from './native.ts';
import { binary, compare, floorDiv, forgot, length, truncate } from './operate.ts';
import { parse, parseValue } from './parse.ts';
import { Gen, type Runner } from './runner.ts';
import { format, repr, str, writing } from './show.ts';
import { sorted, step } from './types.ts';
import * as V from './value.ts';
import { Bound, BUILTINS, Bytes, Class, Dict, DONE, era, Float, Fn, Instance, isInt, Iter, ListIter, MadeIter, Module, Native, raise, Tuple, TYPE_ERROR, typeOf, VALUE_ERROR, type Value } from './value.ts';

/** The functions that every program knows without importing anything. */

const inBase = (v: Value, base: number, front: string): string => {
  const n = BigInt(isInt(v = V.bare(v)) ? v : int(v));
  return `${n < 0n ? '-' : ''}${front}${(n < 0n ? -n : n).toString(base)}`;
};

/** `min` and `max`. */
function* best(m: Runner, op: number, args: Value[], key: Value, other: Value): Steps {
  const it = yield* iterated(m, args.length === 1 ? args[0] : args);
  let [top, by] = [undefined as Value, undefined as Value];
  for (let v = yield* next(it); v !== DONE; v = yield* next(it)) {
    const k = key === null ? v : yield* call(key, v);
    m.took(1.5);
    if (top === undefined || compare(m, op, k, by)) [top, by] = [v, k];
  }
  if (top !== undefined) return top;
  return other === MISSING ? V.told(VALUE_ERROR, 'arg is an empty sequence', op === Op.LT ? 'min' : 'max') : other;
}

/** All values of anything one can go through. */
export function* list(m: Runner, v: Value): Steps {
  const items = m.all(v, (x) => [...x]);
  return items instanceof Later ? yield* items.steps : items;
}

/** The next value of something, or DONE. */
function* next(it: Value): Steps {
  return yield new Resume(it);
}

/** What a board says when somebody asks for help at its prompt. */
const HELP = `Welcome to MicroPython on a board in Coff.dev!

Type a line of Python and the board does it at once:
  from machine import Pin
  led = Pin(2, Pin.OUT)
  led.on()

  help('modules')   the modules you can import
  help(led)         what a thing can do
  Ctrl+C            stops the program
  Ctrl+D            starts it again
`;
/** The same for a micro:bit, which has other modules. */
const HELP_SCHOOL = `Welcome to MicroPython on a micro:bit in Coff.dev!

Type a line of Python and the board does it at once:
  from microbit import *
  display.show(Image.HEART)
  button_a.is_pressed()
  temperature()

  help('modules')   the modules you can import
  help(display)     what a thing can do
  Ctrl+C            stops the program
  Ctrl+D            starts it again
`;

const isA = (cls: Class, of: Value, asks = 'issubclass'): boolean => {
  if (of instanceof Class) return cls.is(of);
  return of instanceof Tuple ? of.items.some((c) => isA(cls, c, asks)) : raise(TYPE_ERROR, `${asks}() arg 2 must be a class or a tuple of classes`);
};

const round = (v: number): number => {
  const r = Math.round(v);
  return Math.abs(v % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
};

export const hash = (v: Value): number => {
  if (isInt(v)) return Number(v);
  if (typeof v === 'string' || v instanceof Bytes) {
    let h = 5381;
    for (const b of typeof v === 'string' ? new TextEncoder().encode(v) : v.data) h = ((h * 33) ^ b) & 0xffff;
    return h || 1;
  }
  const key = V.keyOf(v);
  return typeof key === 'string' ? hash(key) : v instanceof Float ? Math.trunc(v.v) : typeof key === 'object' && key !== null ? V.idOf(key) : 0;
};

/** The names of something, as `dir` lists them. */
export function names(m: Runner, v: Value): string[] {
  const out = new Set<string>();
  const add = (map: Map<string, unknown>) => [...map.keys()].forEach((k) => out.add(k));
  if (v instanceof Module) for (const [k, c] of v.cells) c.v !== undefined && out.add(k);
  else {
    if (v instanceof Instance) add(v.attrs);
    for (const c of (v instanceof Class ? v : typeOf(v)).order) add(c.attrs);
    if (v instanceof Instance && v.native !== undefined) names(m, v.native).forEach((n) => out.add(n));
  }
  return [...out];
}

/** Runs a text as a program or works out its value. */
function* execute(m: Runner, source: Value, globals: Value, value: boolean): Steps {
  const words = source instanceof Bytes ? new TextDecoder().decode(source.data) : text(source);
  const code = value ? m.reading('<string>', () => compileValue(parseValue(words), '<string>')) : m.reading('<string>', () => compileProgram(parse(words), '<string>'));
  if (!(globals instanceof Dict)) return yield* call(new Fn(code, m.here));
  const own = new Module('__main__');
  own.set('__name__', undefined);
  for (const [k, v] of globals.map.values()) own.set(str(k), v);
  const v = yield* call(new Fn(code, own));
  for (const [k, c] of own.cells) if (c.v !== undefined) globals.set(k, c.v);
  return v;
}

const table: Table = {
  // The end of a print is what most programs wait for, so it is written in one piece.
  "print(*args, sep=' ', end='\\n', file=None)": (m: Runner, sep: Value, end: Value, file: Value, args: Value[]) => {
    const words = args.map(str).join(sep === null ? ' ' : text(sep)) + (end === null ? '\n' : text(end));
    if (file !== null) return new Later(call(m.attr(file, 'write'), words));
    for (const a of args) if (a instanceof V.Bound) forgot(m, a);
    m.took(writing(args));
    m.print(words);
    return null;
  },
  "input(prompt='', /)": (m: Runner, words: Value) => m.readLine(str(words)),
  'len(object, /)': (m: Runner, v: Value) => length(m, v),
  'repr(object, /)': (m: Runner, v: Value) => {
    m.took(writing([v]));
    return m.text(repr(v));
  },
  "format(value, spec='', /)": (m: Runner, v: Value, spec: Value) => m.text(format(v, text(spec))),
  'abs(x, /)': (m: Runner, v: Value) => {
    v = V.bare(v);
    if (typeof v === 'number') return Math.abs(v);
    if (typeof v === 'bigint') return v < 0n ? -v : v;
    if (v instanceof Instance) {
      const f = m.method(v, '__abs__');
      if (f !== undefined) {
        if (era.school) askable(f, '__abs__', `unsupported type for __abs__: '${v.cls.name}'`);
        return new Later(call(f));
      }
    }
    return v instanceof Float ? m.float(Math.abs(v.v)) : isInt(v) ? Number(v) : raise(TYPE_ERROR, `unsupported type for __abs__: '${typeOf(v).name}'`);
  },
  *'min(*args, key=None, default=...)'(m: Runner, key: Value, other: Value, args: Value[]): Steps {
    return yield* best(m, Op.LT, args, key, other);
  },
  *'max(*args, key=None, default=...)'(m: Runner, key: Value, other: Value, args: Value[]): Steps {
    return yield* best(m, Op.GT, args, key, other);
  },
  *'sum(items, start=0, /)'(m: Runner, items: Value, start: Value): Steps {
    let sum = start;
    const it = yield* iterated(m, items);
    for (let v = yield* next(it); v !== DONE; v = yield* next(it)) {
      const more = typeof sum === 'number' && typeof v === 'number' && Number.isSafeInteger(sum + v) ? sum + v : binary(m, Op.ADD, false, sum, v);
      sum = more instanceof Later ? yield* more.steps : more;
    }
    return sum;
  },
  *'sorted(items, /, *, key=None, reverse=False)'(m: Runner, items: Value, key: Value, reverse: Value): Steps {
    return yield* sorted(m, (yield* list(m, items)) as Value[], key, m.truth(reverse));
  },
  'reversed(items, /)': (m: Runner, v: Value) => {
    if (v instanceof Instance) {
      const f = m.method(v, '__reversed__');
      if (f !== undefined) return then(new Later(call(f)), (r) => m.iterate(r));
    }
    if (v instanceof Dict || v instanceof V.PySet || v instanceof Iter || v instanceof Gen) raise(TYPE_ERROR, `'${typeOf(v).name}' object isn't reversible`);
    return m.all(v, (items) => new ListIter([...items].reverse()));
  },
  'round(number, digits=None, /)': (m: Runner, v: Value, digits: Value) => {
    v = V.bare(v);
    if (isInt(v)) {
      if (digits !== null && era.school) V.hinted(V.NOT_IMPLEMENTED_ERROR, 'micro:bit\'in MicroPython\'u tam sayıları round(sayı, 1) gibi yuvarlayamaz. Tam sayının zaten virgülden sonrası yoktur, yalnız sayıyı yaz.', 'The MicroPython of the micro:bit cannot round a whole number with round(number, 1). A whole number has nothing behind its point, so just write the number.');
      if (digits === null || int(digits) >= 0) return typeof v === 'boolean' ? Number(v) : v;
      const p = 10 ** -int(digits);
      return round(Number(v) / p) * p;
    }
    const n = float(v);
    if (digits === null) return truncate(round(n));
    const p = 10 ** int(digits);
    return m.float(Number.isFinite(n) ? round(n * p) / p : n);
  },
  'divmod(a, b, /)': (m: Runner, a: Value, b: Value) => {
    if (typeof a === 'number' && typeof b === 'number' && b !== 0) return m.tuple([floorDiv(a, b), binary(m, Op.MOD, false, a, b)]);
    return m.tuple([binary(m, Op.FLOOR, false, a, b), binary(m, Op.MOD, false, a, b)]);
  },
  'pow(base, exp, mod=None, /)': (m: Runner, a: Value, b: Value, mod: Value) => {
    if (mod === null) return binary(m, Op.POW, false, a, b);
    if (era.school) V.hinted(V.NOT_IMPLEMENTED_ERROR, 'micro:bit\'in MicroPython\'unda pow iki sayı alır. Şöyle yaz: (a ** b) % c', 'On a micro:bit, pow takes two numbers. Write it like this: (a ** b) % c', '3-arg pow() not supported');
    if (!isInt(a) || !isInt(b) || !isInt(mod)) raise(TYPE_ERROR, 'pow() with 3 arguments requires integers');
    const p = BigInt(mod as number);
    if (p === 0n) raise(V.ZERO_DIVISION_ERROR, 'divide by zero');
    let [out, x, e] = [1n, ((BigInt(a as number) % p) + p) % p, BigInt(b as number)];
    for (; e > 0n; e >>= 1n, x = (x * x) % p) if (e & 1n) out = (out * x) % p;
    return V.small(out % p);
  },
  'hex(x, /)': (_: Runner, v: Value) => inBase(v, 16, '0x'),
  'oct(x, /)': (_: Runner, v: Value) => inBase(v, 8, '0o'),
  'bin(x, /)': (_: Runner, v: Value) => inBase(v, 2, '0b'),
  'chr(i, /)': (_: Runner, v: Value) => {
    const n = int(v);
    return n >= 0 && n < 0x110000 ? String.fromCodePoint(n) : raise(VALUE_ERROR, 'chr() arg not in range(0x110000)');
  },
  'ord(c, /)': (_: Runner, v: Value) => {
    v = V.bare(v);
    const n = typeof v === 'string' ? Array.from(v).length : v instanceof Bytes ? v.data.length : raise(TYPE_ERROR, `ord() expected string of length 1, but ${typeOf(v).name} found`);
    if (n !== 1) raise(TYPE_ERROR, `ord() expected a character, but string of length ${n} found`);
    return typeof v === 'string' ? v.codePointAt(0) : (v as Bytes).data[0];
  },
  'isinstance(object, type, /)': (_: Runner, v: Value, c: Value) => isA(typeOf(v), c, era.three ? 'isinstance' : undefined),
  'issubclass(type, of, /)': (_: Runner, a: Value, b: Value) => (a instanceof Class ? isA(a, b) : raise(TYPE_ERROR, 'issubclass() arg 1 must be a class')),
  'id(object, /)': (_: Runner, v: Value) => (typeof v === 'object' && v !== null ? V.idOf(v) : typeof v === 'number' ? v * 2 + 1 : hash(v)),
  'hash(object, /)': (m: Runner, v: Value) => {
    const f = v instanceof Instance ? m.method(v, '__hash__') : undefined;
    return f === undefined ? hash(v) : new Later(call(f));
  },
  *'any(items, /)'(m: Runner, items: Value): Steps {
    const it = yield* iterated(m, items);
    for (let v = yield* next(it); v !== DONE; v = yield* next(it)) if (m.truth(v)) return true;
    return false;
  },
  *'all(items, /)'(m: Runner, items: Value): Steps {
    const it = yield* iterated(m, items);
    for (let v = yield* next(it); v !== DONE; v = yield* next(it)) if (!m.truth(v)) return false;
    return true;
  },
  'iter(object, /)': (m: Runner, v: Value) => {
    const f = v instanceof Instance ? m.method(v, '__iter__') : undefined;
    // An object with a `__next__` of its own stays what it is.
    return f === undefined ? m.iterate(v) : then(new Later(call(f)), (r) => (r instanceof Instance ? r : m.iterate(r)));
  },
  *'next(iterator, default=..., /)'(m: Runner, it: Value, other: Value): Steps {
    try {
      const f = it instanceof Instance ? m.method(it, '__next__') : undefined;
      return f === undefined ? yield* step(m, it) : yield* call(f);
    } catch (e) {
      if (other !== MISSING && e instanceof V.Raised && e.exc.cls.is(V.STOP_ITERATION)) return other;
      throw e;
    }
  },
  'callable(object, /)': (m: Runner, v: Value) => v instanceof Fn || v instanceof Native || v instanceof Bound || v instanceof Class || (v instanceof Instance && m.method(v, '__call__') !== undefined),
  'getattr(object, name, default=..., /)': (m: Runner, o: Value, name: Value, other: Value) => {
    if (other === MISSING) return m.attr(o, text(name));
    const v = m.look(o, text(name));
    return v === undefined ? other : v instanceof Later ? new Later(orElse(v, other)) : v;
  },
  'hasattr(object, name, /)': (m: Runner, o: Value, name: Value) => {
    const v = m.look(o, text(name));
    return v instanceof Later ? then(new Later(orElse(v, MISSING)), (x) => x !== MISSING) : v !== undefined;
  },
  'setattr(object, name, value, /)': (m: Runner, o: Value, name: Value, v: Value) => m.setAttr(o, text(name), v),
  'delattr(object, name, /)': (m: Runner, o: Value, name: Value) => m.delAttr(o, text(name)),
  'dir(object=..., /)': (m: Runner, v: Value) => names(m, v === MISSING ? m.here : v).sort(),
  'help(object=..., /)': (m: Runner, v: Value) => {
    if (v === MISSING) return m.print(m.world.chip.family === 'microbit' ? HELP_SCHOOL : HELP);
    if (v === 'modules') {
      const all = [...m.libraries.keys()].sort();
      const rows = Math.ceil(all.length / 4);
      for (let i = 0; i < rows; i++) m.print(`${[0, 1, 2, 3].map((k) => (all[i + k * rows] ?? '').padEnd(18)).join('').trimEnd()}\n`);
      return m.print('Plus any modules on the filesystem\n');
    }
    m.print(`object ${repr(v)} is of type ${typeOf(v).name}\n`);
    for (const name of names(m, v).sort()) if (!name.startsWith('__')) m.print(`  ${name} -- ${repr(m.attr(v, name))}\n`);
  },
  'globals()': (m: Runner) => m.look(m.here, '__dict__'),
  'locals()': (m: Runner) => m.look(m.here, '__dict__'),
  *'exec(source, globals=None, locals=None, /)'(m: Runner, source: Value, globals: Value): Steps {
    yield* execute(m, source, globals, false);
    return null;
  },
  *'eval(source, globals=None, locals=None, /)'(m: Runner, source: Value, globals: Value): Steps {
    return yield* execute(m, source, globals, true);
  },
  *'execfile(name, /)'(m: Runner, name: Value): Steps {
    const file = m.disk.read(text(name).replace(/^\//, '')) ?? raise(V.OS_ERROR, 2);
    yield* call(new Fn(m.read(new TextDecoder().decode(file), text(name)), m.here));
    return null;
  },
  '__import__(name, /)': (m: Runner, name: Value) => m.import(text(name)),
  'enumerate(items, start=0)': (m: Runner, items: Value, start: Value) => {
    let i = int(start);
    return through(m, [items], (v) => new Tuple([i++, v[0]]));
  },
  'zip(*items)': (m: Runner, items: Value[]) => (items.length ? through(m, items, (v) => new Tuple(v)) : new ListIter([])),
  'map(fn, *items)': (m: Runner, f: Value, items: Value[]) => through(m, items, (v) => new Later(call(f, ...v))),
  'filter(fn, items, /)': (m: Runner, f: Value, items: Value) => {
    const from = m.iterate(items);
    return then(from, (it) => new MadeIter(() => new Later(pick(m, f, it)), [f, it]));
  },
};

function* iterated(m: Runner, v: Value): Steps {
  const it = m.iterate(v);
  return it instanceof Later ? yield* it.steps : it;
}

/** An attribute that has to be worked out, or something else when there is none. */
function* orElse(v: Later, other: Value): Steps {
  try {
    return yield* v.steps;
  } catch (e) {
    if (e instanceof V.Raised && e.exc.cls.is(V.ATTRIBUTE_ERROR)) return other;
    throw e;
  }
}

function* pick(m: Runner, f: Value, it: Value): Steps {
  for (;;) {
    const v = yield* next(it);
    if (v === DONE || m.truth(f === null ? v : yield* call(f, v))) return v;
  }
}

/** Goes through several things side by side, until one of them has no more. */
function through(m: Runner, items: Value[], make: (v: Value[]) => Value): Value {
  const its: Value[] = [];
  const open = (i: number): Value => (i === items.length ? new MadeIter(() => side(), its) : then(m.iterate(items[i]), (it) => (its.push(it), open(i + 1))));
  const side = (): Value => {
    // In most cases nobody has to work for the values.
    const v: Value[] = [];
    for (const [i, it] of its.entries()) {
      const x = it instanceof Iter ? it.next(m) : new Later(next(it));
      if (x === DONE) return DONE;
      if (x instanceof Later) return new Later(rest(v, x, i));
      v.push(x);
    }
    return make(v);
  };
  const rest = function* (v: Value[], first: Later, from: number): Steps {
    for (let i = from; i < its.length; i++) {
      const x = i === from ? yield* first.steps : yield* next(its[i]);
      if (x === DONE) return DONE;
      v.push(x);
    }
    const out = make(v);
    return out instanceof Later ? yield* out.steps : out;
  };
  return open(0);
}

for (const [k, v] of attrs(table, false)) BUILTINS.set(k, v);
// Classes that can be called: int, str, list and so on.
for (const c of [V.INT, V.BOOL, V.FLOAT, V.BYTES, V.BYTEARRAY, V.MEMORYVIEW, V.LIST, V.TUPLE, V.DICT, V.SET, V.FROZENSET, V.RANGE, V.SLICE, V.OBJECT, V.TYPE, V.STR, V.PROPERTY, V.STATICMETHOD, V.CLASSMETHOD, V.SUPER]) BUILTINS.set(c.name, c);
for (const c of Object.values(V)) if (c instanceof Class && c.is(V.BASE_EXCEPTION)) BUILTINS.set(c.name, c);
BUILTINS.set('NotImplemented', V.NOT_IMPLEMENTED);
BUILTINS.set('Ellipsis', V.ELLIPSIS);
BUILTINS.set('__debug__', true);
BUILTINS.set('__name__', '__main__');

{
  const f = func("str(object='', encoding=None, errors=None, /)", (m: Runner, v: Value, coded: Value) => (coded !== null && typeof v !== 'string' ? new Later(call(m.attr(v instanceof Bytes ? v : new Bytes(data(v).slice()), 'decode'), coded)) : typeof v === 'string' ? v : (m.took(writing([v])), m.text(str(v)))));
  V.STR.way = f.way;
  V.STR.make = (m, _cls, args) => f.run(m, ...([args[0] ?? '', args[1] ?? null, null] as never[]));
  V.TYPE.make = (m, _cls, args) => {
    if (args.length === 1) return typeOf(args[0]);
    if (args.length !== 3) raise(TYPE_ERROR, 'type takes 1 or 3 arguments');
    const [name, bases, attrs] = args;
    return m.type(text(name), [...(bases as Tuple).items], new Map([...(attrs as Dict).map.values()].map(([k, v]) => [str(k), v])));
  };
}

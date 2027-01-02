import { names } from '../builtins.ts';
import { Op } from '../code.ts';
import { andThen as then, call, Later, type Steps } from '../later.ts';
import { attrs, float, int, MISSING, text, type Table } from '../native.ts';
import { binary, equal, truncate } from '../operate.ts';
import type { Runner } from '../runner.ts';
import { repr, str, writing } from '../show.ts';
import * as V from '../value.ts';
import { BUILTINS, BUILTINS_3, Bytes, Class, Dict, DONE, era, Instance, isInt, ListIter, MadeIter, Module, type Native, raise, Tuple, TYPE_ERROR, typeOf, VALUE_ERROR, type Value } from '../value.ts';
import { decoded, encode } from './types.ts';
import { exact } from './dialect.ts';
import { Terminal } from './system.ts';

/** The functions that every program knows without an import, where they take more in Python 3 than in MicroPython. */

const native = (name: string): Native => BUILTINS.get(name) as Native;
/** The same function, with a longer way to call it. */
const again = (name: string) => (m: Runner, ...values: Value[]) => native(name).run(m, ...(values as never[]));

/** `round(2.675, 2)`: halves go to the even neighbour, and it counts what the number really is, not what it looks like. */
const round = (v: number, digits: number): number => {
  if (!Number.isFinite(v) || digits > 100) return v;
  if (digits >= 0) return Number(exact(Math.abs(v), digits)) * (v < 0 || Object.is(v, -0) ? -1 : 1);
  const p = 10 ** -digits;
  const r = Math.abs(v) / p;
  return ((r % 1 === 0.5 ? 2 * Math.round(r / 2) : Math.round(r)) * p) * (v < 0 ? -1 : 1);
};

const table: Table = {
  "print(*args, sep=' ', end='\\n', file=None, flush=False)": (m: Runner, sep: Value, end: Value, file: Value, _flush: Value, args: Value[]) => {
    const words = args.map(str).join(sep === null ? ' ' : text(sep)) + (end === null ? '\n' : text(end));
    // Who writes to sys.stdout or sys.stderr, or puts something else in their place.
    const to = file ?? m.modules.get('sys')?.get('stdout') ?? null;
    if (to !== null && !(to instanceof Terminal)) return new Later(call(m.attr(to, 'write'), words));
    m.took(writing(args));
    m.print(words);
    return null;
  },
  "input(prompt='', /)": (m: Runner, words: Value) => m.readLine(str(words)),
  *'sum(items, /, start=0)'(m: Runner, items: Value, start: Value): Steps {
    if (typeof start === 'string') raise(TYPE_ERROR, "sum() can't sum strings [use ''.join(seq) instead]");
    let sum = start;
    // Python 3.12 and later carry the small rest of every addition along (Neumaier), so that ten times 0.1 is 1.
    let rest = 0;
    const list = (yield* call(V.LIST, items)) as Value[];
    m.took(list.length * 0.5);
    for (const v of list) {
      if (sum instanceof V.Float && (v instanceof V.Float || typeof v === 'number')) {
        const [a, b] = [sum.v, Number(v instanceof V.Float ? v.v : v)];
        const t = a + b;
        if (Number.isFinite(t)) rest += Math.abs(a) >= Math.abs(b) ? a - t + b : b - t + a;
        sum = new V.Float(t);
        continue;
      }
      const next = typeof sum === 'number' && typeof v === 'number' && Number.isSafeInteger(sum + v) ? sum + v : binary(m, Op.ADD, false, sum, v);
      sum = next instanceof Later ? yield* next.steps : next;
    }
    return rest && sum instanceof V.Float ? new V.Float(sum.v + rest) : sum;
  },
  'round(number, ndigits=None)': (m: Runner, v: Value, digits: Value) => {
    if (v instanceof Instance && v.native === undefined) {
      const f = m.method(v, '__round__');
      if (f === undefined) raise(TYPE_ERROR, `type ${v.cls.name} doesn't define __round__ method`);
      return new Later(call(f, ...(digits === null ? [] : [digits])));
    }
    v = V.bare(v);
    if (isInt(v)) return digits === null || int(digits) >= 0 ? (typeof v === 'boolean' ? Number(v) : v) : round(Number(v), int(digits));
    if (!(v instanceof V.Float)) raise(TYPE_ERROR, `type ${typeOf(v).name} doesn't define __round__ method`);
    const n = float(v);
    if (digits !== null) return new V.Float(round(n, int(digits)));
    if (!Number.isFinite(n)) truncate(n);
    return truncate(round(n, 0));
  },
  'pow(base, exp, mod=None)': again('pow'),
  'divmod(a, b, /)': (m: Runner, a: Value, b: Value) => then(binary(m, Op.FLOOR, false, a, b), (q) => then(binary(m, Op.MOD, false, a, b), (r) => new Tuple([q, r]))),
  'zip(*items, strict=False)': (m: Runner, strict: Value, items: Value[]) => {
    if (strict !== true) return again('zip')(m, items);
    const go = (i: number, lists: Value[][]): Value => {
      if (i < items.length) return m.all(items[i], (x) => go(i + 1, [...lists, [...x]]));
      const other = lists.findIndex((l) => l.length !== lists[0]!.length);
      if (other > 0) raise(VALUE_ERROR, `zip() argument ${other + 1} is ${lists[other]!.length < lists[0]!.length ? 'shorter' : 'longer'} than argument${other > 1 ? `s 1-${other}` : ' 1'}`);
      return new ListIter((lists[0] ?? []).map((_, k) => new Tuple(lists.map((l) => l[k]))));
    };
    return go(0, []);
  },
  'reversed(items, /)': (m: Runner, v: Value) => (v instanceof Dict || (v instanceof V.DictView) ? new ListIter([...m.items(v)!].reverse()) : again('reversed')(m, v)),
  'iter(object, sentinel=..., /)': (m: Runner, v: Value, stop: Value) =>
    stop === MISSING ? again('iter')(m, v) : new MadeIter((m) => new Later((function* () {
      const x = yield* call(v);
      return equal(m, x, stop) ? DONE : x;
    })()), [v]),
  'vars(object=..., /)': (m: Runner, v: Value) => (v === MISSING ? (m.locals ?? m.look(m.here, '__dict__')) : m.look(v, '__dict__') ?? raise(TYPE_ERROR, 'vars() argument must have __dict__ attribute')),
  'locals()': (m: Runner) => m.locals ?? m.look(m.here, '__dict__'),
  'dir(object=..., /)': (m: Runner, v: Value) => {
    if (v === MISSING) return m.locals ? m.locals.keys().map(str).sort() : names(m, m.here).sort();
    const own = v instanceof Instance ? m.method(v, '__dir__') : undefined;
    return v instanceof Module ? names(m, v).sort() : own === undefined ? [...new Set([...names(m, v), ...(v instanceof Class ? v : typeOf(v)).order.flatMap((c) => [...(c.more?.keys() ?? [])])])].sort() : new Later(call(own));
  },
  'ascii(object, /)': (_: Runner, v: Value) => repr(v).replace(/[^\0-\x7f]/gu, (c) => ((n) => (n < 256 ? `\\x${n.toString(16)}` : n < 65536 ? `\\u${n.toString(16).padStart(4, '0')}` : `\\U${n.toString(16).padStart(8, '0')}`))(c.codePointAt(0)!)),
  'exit(code=None, /)': (_: Runner, code: Value) => (code === null ? raise(V.SYSTEM_EXIT) : raise(V.SYSTEM_EXIT, code)),
  'quit(code=None, /)': (_: Runner, code: Value) => (code === null ? raise(V.SYSTEM_EXIT) : raise(V.SYSTEM_EXIT, code)),
  *'aiter(async_iterable, /)'(m: Runner, v: Value): Steps {
    return yield* call(m.attr(v, '__aiter__'));
  },
  *'anext(async_iterator, /)'(m: Runner, v: Value): Steps {
    return yield* call(m.attr(v, '__anext__'));
  },
  'breakpoint(*args, **named)': (m: Runner) => m.world.note('breakpoint', 'breakpoint() burada bir şey yapmaz. Programı durdurmak için satır numarasına tıkla.', 'breakpoint() does nothing here. Click on the number of a line to stop the program there.'),
  'help(object=None, /)': (m: Runner, v: Value) => m.print(`${str(v === null ? '' : (m.look(v, '__doc__') ?? repr(v)))}\n`),
  '__import__(name, globals=None, locals=None, fromlist=None, level=0)': (m: Runner, name: Value) => then(m.import(text(name)), () => m.modules.get(text(name).split('.')[0]!)),
};

for (const [k, v] of attrs(table, false)) BUILTINS_3.set(k, v);
// Python 3 lost it.
BUILTINS_3.set('execfile', undefined);
// That of Python 3 opens the pages of its manual.
BUILTINS_3.set('help', undefined);

/** Classes that are made in more ways here: `int("ff", base=16)`, `str(b, encoding="utf-8")`, `bytes("a", "latin-1")`. */
function wider(cls: Class, order: readonly string[], go?: (args: Value[]) => Value | undefined): void {
  const before = cls.make!;
  cls.make = (m, c, args, given) => {
    if (!era.three) return before(m, c, args, given);
    if (given?.size && [...given.keys()].every((k) => order.includes(k))) {
      const out = [...args];
      for (const [k, v] of given) out[order.indexOf(k)] = v;
      [args, given] = [Array.from(out, (v) => (v === undefined ? null : v)), undefined];
    }
    return go?.(args) ?? before(m, c, args, given);
  };
}
wider(V.INT, ['x', 'base']);
wider(V.STR, ['object', 'encoding', 'errors'], ([v, how, errors]) => (v instanceof Bytes && (how ?? errors) !== undefined ? decoded(v.data, how ?? 'utf-8', errors ?? 'strict') : undefined));
wider(V.BYTES, ['source', 'encoding', 'errors'], ([v, how, errors]) => (typeof v === 'string' && typeof how === 'string' ? encode(v, how, errors ?? 'strict') : undefined));
wider(V.BYTEARRAY, ['source', 'encoding', 'errors'], ([v, how, errors]) => (typeof v === 'string' && typeof how === 'string' ? new Bytes(encode(v, how, errors ?? 'strict').data, false) : undefined));

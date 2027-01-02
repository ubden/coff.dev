import { Op } from './code.ts';
import { got, Later, call, type Steps } from './later.ts';
import { askable } from './microbit/core.ts';
import type { Runner } from './runner.ts';
import { percent, writing } from './show.ts';
import { bare, Bound, Bytes, Class, Dict, DictView, digits, era, Float, Fn, hinted, INDEX_ERROR, Instance, isInt, KEY_ERROR, MemoryView, Native, NOT_IMPLEMENTED, NOT_IMPLEMENTED_ERROR, NumberList, OVERFLOW_ERROR, PySet, raise, Range, Slice, small, Tuple, TYPE_ERROR, typeOf, VALUE_ERROR, whole, ZERO_DIVISION_ERROR, type Value } from './value.ts';

/** What the operators are called in messages and as methods of classes. */
export const WORD: Record<number, string> = {
  [Op.ADD]: 'add', [Op.SUB]: 'sub', [Op.MUL]: 'mul', [Op.DIV]: 'truediv', [Op.FLOOR]: 'floordiv', [Op.MOD]: 'mod', [Op.POW]: 'pow', [Op.MATMUL]: 'matmul', [Op.AND]: 'and', [Op.OR]: 'or', [Op.XOR]: 'xor', [Op.SHL]: 'lshift', [Op.SHR]: 'rshift',
  [Op.LT]: 'lt', [Op.GT]: 'gt', [Op.LE]: 'le', [Op.GE]: 'ge', [Op.EQ]: 'eq', [Op.NE]: 'ne', [Op.IN]: 'contains', [Op.NEG]: 'neg', [Op.POS]: 'pos', [Op.INV]: 'invert',
};

const nameOf = (v: Value): string => typeOf(v).name;
const big = (v: Value): bigint => (typeof v === 'bigint' ? v : BigInt(v as number));
/** A whole number as a float. The small boards round it to 32 bits first. */
const near = (n: number): number => (era.three ? n : Math.fround(n));
const num = (v: Value): number => (v instanceof Float ? v.v : near(Number(v)));

/** Functions of the libraries whose result people want to look at. */
const ANSWERS = new Set('value read read_u16 read_uv any isconnected active status temperature humidity ticks_ms ticks_us time'.split(' '));
/** `if button.value == 0:` is never true. The brackets are missing, and Python says nothing. */
export function forgot(m: Runner, v: Value): void {
  const fn = v instanceof Bound ? v.fn : v;
  const name = fn instanceof Fn ? fn.code.name : fn instanceof Native ? fn.way.name : undefined;
  if (name === undefined) return;
  m.world.note(`brackets ${name}`, `${name} bir fonksiyon. Çağrılmadığı için sonucu burada yok. Sonuna parantez yaz: ${name}()`, `${name} is a function. It was not called, so its result is not here. Write brackets behind it: ${name}()`);
}

/** `three`: Python 3 says which kind of division it was. */
export const zero = (three = 'division by zero'): never => raise(ZERO_DIVISION_ERROR, era.three ? three : 'divide by zero');
const unsupported = (op: number, change: boolean, a: Value, b: Value): never => raise(TYPE_ERROR, `unsupported types for __${change && op <= Op.SHR ? 'i' : ''}${WORD[op]}__: '${nameOf(a)}', '${nameOf(b)}'`);
const notText = (v: Value): never => raise(TYPE_ERROR, `can't convert '${nameOf(v)}' object to str implicitly`);

/** Remembers the last text that was looked at, because programs go through one letter by letter. */
let looked = '';
let letters: string[] | undefined;
/** The letters of a text when some of them need two places in JavaScript, such as emojis. */
export function wide(s: string): string[] | undefined {
  if (s === looked) return letters;
  looked = s;
  return (letters = /[\ud800-\udfff]/.test(s) ? Array.from(s) : undefined);
}
export const textLength = (s: string): number => wide(s)?.length ?? s.length;

/** Division that rounds down, and what is left: both take the sign of the divisor. */
export const floorDiv = (a: number, b: number): number => Math.floor(a / b) + 0;
export const floorMod = (a: number, b: number): number => {
  const r = a % b;
  return (r !== 0 && r < 0 !== b < 0 ? r + b : r) + 0;
};
function bigDiv(a: bigint, b: bigint): [bigint, bigint] {
  const [q, r] = [a / b, a % b];
  return r !== 0n && r < 0n !== b < 0n ? [q - 1n, r + b] : [q, r];
}

function ints(m: Runner, op: number, a: number | bigint, b: number | bigint): Value {
  if (typeof a === 'number' && typeof b === 'number') {
    let r: number;
    switch (op) {
      case Op.ADD: r = a + b; break;
      case Op.SUB: r = a - b; break;
      case Op.MUL: r = a * b + 0; break;
      case Op.DIV: return b === 0 ? zero() : m.float(near(a) / near(b));
      case Op.FLOOR: {
        if (b === 0) zero('integer division or modulo by zero');
        // The quotient of two large numbers may not be exact.
        r = Math.abs(a) < 4503599627370496 ? (a - floorMod(a, b)) / b + 0 : NaN;
        break;
      }
      case Op.MOD: r = b === 0 ? zero('integer modulo by zero') : floorMod(a, b); break;
      case Op.AND: case Op.OR: case Op.XOR:
        r = (a | 0) === a && (b | 0) === b ? (op === Op.AND ? a & b : op === Op.OR ? a | b : a ^ b) : NaN;
        break;
      case Op.SHL: r = b >= 0 && b < 32 ? a * 2 ** b : NaN; break;
      case Op.SHR: r = b >= 0 && (a | 0) === a ? a >> Math.min(b, 31) : NaN; break;
      case Op.POW: r = b >= 0 ? a ** b : NaN; break;
      default: r = NaN;
    }
    if (Number.isSafeInteger(r)) return r;
  }
  const [x, y] = [big(a), big(b)];
  const [p, q] = [digits(x), digits(y)];
  m.take(16 + 2 * (op === Op.MUL ? p + q : Math.max(p, q)));
  if (op === Op.MUL || op === Op.FLOOR || op === Op.MOD) m.took(p * q * 0.1);
  switch (op) {
    case Op.ADD: return small(x + y);
    case Op.SUB: return small(x - y);
    case Op.MUL: return small(x * y);
    case Op.DIV: return y === 0n ? zero() : m.float(near(Number(x)) / near(Number(y)));
    case Op.FLOOR: return y === 0n ? zero('integer division or modulo by zero') : small(bigDiv(x, y)[0]);
    case Op.MOD: return y === 0n ? zero('integer modulo by zero') : small(bigDiv(x, y)[1]);
    case Op.AND: return small(x & y);
    case Op.OR: return small(x | y);
    case Op.XOR: return small(x ^ y);
    case Op.SHL: case Op.SHR:
      if (y < 0n) raise(VALUE_ERROR, 'negative shift count');
      if (op === Op.SHL) m.take(Math.ceil(Number(y) / 8));
      return small(op === Op.SHL ? x << y : x >> y);
    case Op.POW:
      if (y < 0n) return x === 0n ? zero('0.0 cannot be raised to a negative power') : m.float(num(a) ** num(b));
      m.take(2 * p * Number(y));
      m.took((p * Number(y)) ** 2 * 0.05);
      return small(x ** y);
  }
  return undefined;
}

function floats(m: Runner, op: number, a: number, b: number): Value {
  switch (op) {
    case Op.ADD: return m.float(a + b);
    case Op.SUB: return m.float(a - b);
    case Op.MUL: return m.float(a * b);
    case Op.DIV: return b === 0 ? zero('float division by zero') : m.float(a / b);
    case Op.FLOOR: return b === 0 ? zero('float floor division by zero') : m.float(Math.floor(a / b));
    case Op.MOD: return b === 0 ? zero('float modulo') : m.float(floorMod(a, b));
    case Op.POW:
      if (a === 0 && b < 0) zero('0.0 cannot be raised to a negative power');
      // A real one would need complex numbers here, which these boards do not have.
      if (a < 0 && !Number.isInteger(b)) hinted(VALUE_ERROR, 'Eksi bir sayının böyle bir kuvveti karmaşık bir sayıdır. Coff karmaşık sayılarla hesap yapmaz.', 'Such a power of a negative number is a complex number. Coff does not work with complex numbers.', 'complex values not supported');
      return m.float(a ** b);
  }
  return undefined;
}

/** How often a list or text is repeated. */
const times = (v: Value): number => Math.max(0, Number(v));

function sets(op: number, a: PySet, b: PySet): Value {
  const out = new PySet([], a.frozen);
  const put = (from: PySet, test: (key: unknown) => boolean) => {
    for (const [k, v] of from.map) if (test(k)) out.map.set(k, v);
  };
  if (op === Op.AND) put(a, (k) => b.map.has(k));
  else if (op === Op.SUB) put(a, (k) => !b.map.has(k));
  else if (op === Op.OR || op === Op.XOR) {
    put(a, (k) => op === Op.OR || !b.map.has(k));
    put(b, (k) => !a.map.has(k));
  } else return undefined;
  return out;
}

/** The bytes behind a value: bytes, bytearray, array and memoryview. */
export function rawBytes(v: Value): Uint8Array | undefined {
  if (v instanceof Instance) v = v.native;
  if (v instanceof Bytes) return v.data;
  if (v instanceof NumberList || v instanceof MemoryView) return new Uint8Array(v.data.buffer, v.data.byteOffset, v.data.byteLength);
  return undefined;
}

/** `a + b` and all its relatives for everything that is no object of the program. Undefined: these two do not fit together. */
function work(m: Runner, op: number, change: boolean, a: Value, b: Value): Value | undefined {
  if (isInt(a)) {
    const x = typeof a === 'boolean' ? Number(a) : a;
    if (isInt(b)) return ints(m, op, x, typeof b === 'boolean' ? Number(b) : b);
    if (b instanceof Float) return floats(m, op, num(a), b.v);
    // 3 * "ab" is the same as "ab" * 3.
    if (op === Op.MUL && !(b instanceof Dict) && !(b instanceof PySet)) return isInt(b) ? undefined : work(m, op, false, b, a);
    return undefined;
  }
  if (a instanceof Float) return isInt(b) || b instanceof Float ? floats(m, op, a.v, num(b)) : undefined;
  if (typeof a === 'string') {
    if (op === Op.MOD) {
      m.took(15 + writing(b instanceof Tuple ? b.items : [b]));
      return m.text(percent(a, b));
    }
    if (op === Op.MUL) {
      if (!isInt(b)) return undefined;
      m.take(a.length * times(b));
      return a.repeat(times(b));
    }
    if (typeof b !== 'string') return era.three ? undefined : notText(b);
    return op === Op.ADD ? m.text(a + b) : undefined;
  }
  if (Array.isArray(a)) {
    if (op === Op.ADD && (Array.isArray(b) || change)) {
      if (!change) {
        m.take(16 + 4 * (a.length + (b as Value[]).length));
        return [...a, ...(b as Value[])];
      }
      // a += b takes anything that one can go through.
      return m.all(b, (more) => {
        m.take(4 * more.length);
        for (const v of more === a ? [...more] : more) a.push(v);
        return a;
      });
    }
    if (op === Op.MUL && isInt(b)) {
      m.take(16 + 4 * a.length * times(b));
      const out: Value[] = [];
      for (let i = 0; i < times(b); i++) for (const v of a) out.push(v);
      if (!change) return out;
      a.splice(0, a.length, ...out);
      return a;
    }
    return undefined;
  }
  if (a instanceof Tuple) {
    if (op === Op.ADD && b instanceof Tuple) return m.tuple([...a.items, ...b.items]);
    if (op === Op.MUL && isInt(b)) {
      m.take(8 + 4 * a.items.length * times(b));
      return new Tuple(Array.from({ length: times(b) }, () => a.items).flat());
    }
    return undefined;
  }
  if (a instanceof Bytes) {
    if (op === Op.MOD) return new Bytes(Uint8Array.from(percent(String.fromCharCode(...a.data), b, true), (c) => c.charCodeAt(0)), a.fixed);
    if (op === Op.MUL && isInt(b)) {
      m.take(a.data.length * times(b));
      const out = new Uint8Array(a.data.length * times(b));
      for (let i = 0; i < times(b); i++) out.set(a.data, i * a.data.length);
      return new Bytes(out, a.fixed);
    }
    // On the small boards a text counts as its bytes here, and programs for Bluetooth and sockets use that: b"\x04\x09" + "Box"
    const more = typeof b === 'string' && !era.three ? new TextEncoder().encode(b) : rawBytes(b);
    if (op !== Op.ADD || !more) return undefined;
    m.take(more.length);
    if (change && !a.fixed) {
      a.add(more.slice());
      return a;
    }
    const out = new Uint8Array(a.data.length + more.length);
    out.set(a.data);
    out.set(more, a.data.length);
    return new Bytes(out, a.fixed);
  }
  if (a instanceof NumberList && op === Op.ADD && b instanceof NumberList) {
    const data = new (a.data.constructor as Uint8ArrayConstructor)(a.data.length + b.data.length);
    data.set(a.data as Uint8Array);
    data.set(b.data as Uint8Array, a.data.length);
    if (!change) return new NumberList(a.code, data);
    a.data = data;
    return a;
  }
  if (a instanceof PySet || a instanceof DictView) {
    const one = a instanceof PySet ? a : a.kind === 'keys' ? new PySet(a.list()) : undefined;
    const two = b instanceof DictView && b.kind === 'keys' ? new PySet(b.list()) : b;
    if (!one || !(two instanceof PySet)) return undefined;
    const out = sets(op, one, two);
    if (!change || one.frozen || !(out instanceof PySet)) return out;
    one.map.clear();
    for (const [k, v] of out.map) one.map.set(k, v);
    return one;
  }
  if (a instanceof Dict && b instanceof Dict && op === Op.OR) {
    const out = change ? a : new Dict(a.map.values(), a.ordered);
    for (const [k, v] of b.map.values()) out.set(k, v);
    return out;
  }
  return undefined;
}

/** `a + b`, `a += b` and so on. May need the program's own methods, then the result comes later. */
export function binary(m: Runner, op: number, change: boolean, a: Value, b: Value): Value {
  if (era.three && op >= Op.AND && op <= Op.XOR) {
    // True & False stays True or False there, and int | None is a hint for both of them.
    if (typeof a === 'boolean' && typeof b === 'boolean') return op === Op.AND ? a && b : op === Op.OR ? a || b : a !== b;
    const either = op === Op.OR ? era.either(a, b) : undefined;
    if (either !== undefined) return either;
  }
  if (a instanceof Instance || b instanceof Instance) return new Later(ownBinary(m, op, change, a, b));
  const v = work(m, op, change, a, b);
  return v === undefined ? unsupported(op, change, a, b) : v;
}

function* ownBinary(m: Runner, op: number, change: boolean, a: Value, b: Value): Steps {
  const word = WORD[op]!;
  if (a instanceof Instance) {
    for (const name of change ? [`__i${word}__`, `__${word}__`] : [`__${word}__`]) {
      const f = m.method(a, name);
      if (f === undefined) continue;
      if (era.school) askable(f, name, `unsupported types for ${name}: '${nameOf(a)}', '${nameOf(b)}'`);
      const v = yield* call(f, b);
      if (v !== NOT_IMPLEMENTED) return v;
    }
  }
  const f = b instanceof Instance ? m.method(b, `__r${word}__`) : undefined;
  if (f !== undefined) {
    if (era.school) askable(f, `__r${word}__`, `unsupported types for __${change ? 'i' : ''}${word}__: '${nameOf(a)}', '${nameOf(b)}'`);
    const v = yield* call(f, a);
    if (v !== NOT_IMPLEMENTED) return v;
  }
  const [x, y] = [bare(a), bare(b)];
  if (x instanceof Instance || y instanceof Instance) return unsupported(op, change, a, b);
  const v = work(m, op, change, x, y);
  return v === undefined ? unsupported(op, change, a, b) : v === x ? a : yield* got(v);
}

/** `-a`, `+a` and `~a`. */
export function unary(m: Runner, op: number, a: Value): Value {
  if (a instanceof Instance) {
    const f = m.method(a, `__${WORD[op]}__`);
    if (f !== undefined) {
      if (era.school) askable(f, `__${WORD[op]}__`, `unsupported type for __${WORD[op]}__: '${nameOf(a)}'`);
      return new Later(call(f));
    }
    a = bare(a);
  }
  if (isInt(a)) {
    const x = typeof a === 'boolean' ? Number(a) : a;
    if (op === Op.POS) return x;
    if (op === Op.INV) return typeof x === 'number' && (x | 0) === x ? ~x : small(-big(x) - 1n);
    return typeof x === 'number' ? 0 - x : small(-x);
  }
  if (a instanceof Float && op !== Op.INV) return op === Op.POS ? a : m.float(-a.v);
  return raise(TYPE_ERROR, `unsupported type for __${WORD[op]}__: '${nameOf(a)}'`);
}

// ---- comparing

export function truth(m: Runner, v: Value): boolean {
  switch (typeof v) {
    case 'boolean': return v;
    case 'number': return v !== 0;
    case 'string': return v.length > 0;
    case 'bigint': return true;
  }
  if (v === null) return false;
  if (v instanceof Float) return v.v !== 0;
  if (Array.isArray(v)) return v.length > 0;
  if (v instanceof Instance) {
    const f = m.method(v, '__bool__');
    if (f !== undefined) return truth(m, m.now(f));
    if (m.method(v, '__len__') !== undefined) return length(m, v) !== 0;
    return v.native === undefined || truth(m, v.native);
  }
  if (v instanceof Tuple) return v.items.length > 0;
  if (v instanceof Bytes) return v.data.length > 0;
  if (v instanceof Dict) return v.size > 0;
  if (v instanceof PySet) return v.map.size > 0;
  if (v instanceof Range) return v.length > 0;
  if (v instanceof NumberList || v instanceof MemoryView) return v.data.length > 0;
  if (v instanceof Bound && v.fn instanceof Native && ANSWERS.has(v.fn.way.name)) forgot(m, v);
  return true;
}

/** `==` */
export function equal(m: Runner, a: Value, b: Value): boolean {
  if (a === b) return !(typeof a === 'object' && a instanceof Float && Number.isNaN(a.v));
  if (typeof a === 'string' || typeof b === 'string') {
    if (!(a instanceof Instance) && !(b instanceof Instance)) return false;
  }
  if (a instanceof Instance || b instanceof Instance) {
    for (const [x, y] of [[a, b], [b, a]]) {
      const f = x instanceof Instance ? m.method(x, '__eq__') : undefined;
      if (f === undefined) continue;
      const v = m.now(f, y);
      if (v !== NOT_IMPLEMENTED) return truth(m, v);
    }
    const [x, y] = [bare(a), bare(b)];
    return (x !== a || y !== b) && equal(m, x, y);
  }
  if (isInt(a) || a instanceof Float) {
    if (!isInt(b) && !(b instanceof Float)) return false;
    // A float is compared as it is; a large int does not have to be rounded for that.
    const [x, y] = [a instanceof Float ? a.v : a, b instanceof Float ? b.v : b];
    return Number.isNaN(Number(x)) ? false : typeof x === 'bigint' || typeof y === 'bigint' ? (x as number) == (y as number) : Number(x) === Number(y);
  }
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => equal(m, v, b[i]));
  if (a instanceof Tuple) return b instanceof Tuple && a.items.length === b.items.length && a.items.every((v, i) => equal(m, v, b.items[i]));
  const bytes = rawBytes(a);
  if (bytes) {
    const more = rawBytes(b);
    return !!more && bytes.length === more.length && bytes.every((v, i) => v === more[i]);
  }
  if (a instanceof Dict) {
    if (!(b instanceof Dict) || a.size !== b.size) return false;
    for (const [key, [, v]] of a.map) {
      const other = b.map.get(key);
      if (!other || !equal(m, v, other[1])) return false;
    }
    return true;
  }
  if (a instanceof PySet) return b instanceof PySet && a.map.size === b.map.size && [...a.map.keys()].every((k) => b.map.has(k));
  if (a instanceof Range) return b instanceof Range && a.length === b.length && (!a.length || (a.start === b.start && (a.length === 1 || a.step === b.step)));
  if (a instanceof DictView) return b instanceof DictView && equal(m, new PySet(a.list()), new PySet(b.list()));
  return false;
}

/** `<`, `>`, `<=`, `>=` for values that are no objects of the program. */
function order(m: Runner, op: number, a: Value, b: Value): boolean {
  const by = (x: number | string | bigint, y: number | string | bigint) => (op === Op.LT ? x < y : op === Op.GT ? x > y : op === Op.LE ? x <= y : x >= y);
  if ((isInt(a) || a instanceof Float) && (isInt(b) || b instanceof Float)) return by(a instanceof Float ? a.v : typeof a === 'boolean' ? Number(a) : a, b instanceof Float ? b.v : typeof b === 'boolean' ? Number(b) : b);
  if (typeof a === 'string') return typeof b === 'string' ? by(a, b) : era.three ? unsupported(op, false, a, b) : notText(b);
  const items = (v: Value) => (Array.isArray(v) ? (v as Value[]) : v instanceof Tuple ? v.items : undefined);
  const [x, y] = [items(a), items(b)];
  if (x && y && Array.isArray(a) === Array.isArray(b)) {
    const i = x.findIndex((v, i) => i >= y.length || !equal(m, v, y[i]));
    return i < 0 || i >= y.length ? by(x.length, y.length) : compare(m, op, x[i], y[i]);
  }
  if (a instanceof PySet && b instanceof PySet) {
    const [less, more] = op === Op.LT || op === Op.LE ? [a, b] : [b, a];
    return [...less.map.keys()].every((k) => more.map.has(k)) && (op === Op.LE || op === Op.GE || less.map.size < more.map.size);
  }
  const [p, q] = [rawBytes(a), rawBytes(b)];
  if (p && q) return by(String.fromCharCode(...p), String.fromCharCode(...q));
  return unsupported(op, false, a, b);
}

/** Any comparison whose result is needed at once. */
/** A number, a text, True or False. */
const simple = (v: Value): boolean => typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string' || v instanceof Float;

export function compare(m: Runner, op: number, a: Value, b: Value): boolean {
  if (op === Op.EQ || op === Op.NE) {
    if (simple(b)) forgot(m, a);
    else if (simple(a)) forgot(m, b);
  }
  if (op === Op.EQ) return equal(m, a, b);
  if (op === Op.NE) {
    const f = a instanceof Instance ? m.method(a, '__ne__') : undefined;
    const v = f === undefined ? NOT_IMPLEMENTED : m.now(f, b);
    return v === NOT_IMPLEMENTED ? !equal(m, a, b) : truth(m, v);
  }
  if (a instanceof Instance || b instanceof Instance) {
    const f = a instanceof Instance ? m.method(a, `__${WORD[op]}__`) : undefined;
    const v = f === undefined ? NOT_IMPLEMENTED : m.now(f, b);
    if (v !== NOT_IMPLEMENTED) return truth(m, v);
    const [x, y] = [bare(a), bare(b)];
    return x instanceof Instance || y instanceof Instance ? unsupported(op, false, a, b) : order(m, op, x, y);
  }
  return order(m, op, a, b);
}

/** `item in box`. May need to work through a generator, then the result comes later. */
export function contains(m: Runner, box: Value, item: Value): Value {
  if (box instanceof Instance) {
    const f = m.method(box, '__contains__');
    if (f !== undefined) return truth(m, m.now(f, item));
    if (box.native !== undefined) return contains(m, box.native, item);
  }
  const f = box instanceof Class ? box.meta?.find('__contains__') : undefined;
  if (f !== undefined) return truth(m, m.now(f, box, item));
  if (typeof box === 'string') return typeof item === 'string' ? box.includes(item) : notText(item);
  if (box instanceof Dict) return box.has(item);
  if (box instanceof PySet) return box.has(item);
  if (Array.isArray(box)) return box.some((v) => equal(m, v, item));
  if (box instanceof Tuple) return box.items.some((v) => equal(m, v, item));
  if (box instanceof Range) {
    const n = item instanceof Float ? item.v : isInt(item) ? Number(item) : NaN;
    return box.length > 0 && (n - box.start) % box.step === 0 && (box.step > 0 ? n >= box.start && n < box.stop : n <= box.start && n > box.stop);
  }
  if (box instanceof Bytes) {
    if (isInt(item)) return box.data.includes(Number(item));
    const part = typeof item === 'string' && !era.three ? new TextEncoder().encode(item) : (rawBytes(item) ?? raise(TYPE_ERROR, 'object with buffer protocol required'));
    return find(box.data, part, 0) >= 0;
  }
  if (box instanceof DictView) return box.kind === 'keys' ? box.dict.has(item) : box.list().some((v) => equal(m, v, item));
  if (box instanceof NumberList) raise(NOT_IMPLEMENTED_ERROR, '');
  return m.all(box, (items) => items.some((v) => equal(m, v, item)));
}

/** Where some bytes stand in others, or -1. */
export function find(data: Uint8Array, part: Uint8Array, from: number, to = data.length): number {
  outer: for (let i = from; i <= to - part.length; i++) {
    for (let j = 0; j < part.length; j++) if (data[i + j] !== part[j]) continue outer;
    return i;
  }
  return -1;
}

export function length(m: Runner, v: Value): number {
  if (typeof v === 'string') return textLength(v);
  if (Array.isArray(v)) return v.length;
  if (v instanceof Dict) return v.size;
  if (v instanceof Tuple) return v.items.length;
  if (v instanceof Bytes || v instanceof NumberList || v instanceof MemoryView) return v.data.length;
  if (v instanceof Range) return v.length;
  if (v instanceof PySet) return v.map.size;
  if (v instanceof DictView) return v.dict.size;
  if (v instanceof Instance) {
    const f = m.method(v, '__len__');
    if (f !== undefined) return Number(m.now(f));
    if (v.native !== undefined) return length(m, v.native);
  }
  // How many members an Enum has.
  const f = v instanceof Class ? v.meta?.find('__len__') : undefined;
  if (f !== undefined) return Number(m.now(f, v));
  return raise(TYPE_ERROR, `object of type '${nameOf(v)}' has no len()`);
}

// ---- a[b]

/** The place an index means, counted from the end when it is below zero. */
export function place(kind: string, n: number, key: Value): number {
  if (key instanceof Instance) key = bare(key);
  if (!isInt(key)) raise(TYPE_ERROR, `${kind} indices must be integers, not ${nameOf(key)}`);
  const i = Number(key) < 0 ? Number(key) + n : Number(key);
  if (i < 0 || i >= n) raise(INDEX_ERROR, `${kind} index out of range`);
  return i;
}

/** First place, last place and step of a slice. */
export function cut(s: Slice, n: number): [from: number, to: number, step: number] {
  const at = (v: Value, other: number, low: number, high: number) => {
    if (v === null) return other;
    if (!isInt(v)) raise(TYPE_ERROR, `can't convert ${nameOf(v)} to int`);
    const i = Number(v);
    return Math.min(high, Math.max(low, i < 0 ? i + n : i));
  };
  const step = s.step === null ? 1 : isInt(s.step) ? Number(s.step) : raise(TYPE_ERROR, `can't convert ${nameOf(s.step)} to int`);
  if (step === 0) raise(VALUE_ERROR, 'slice step can\'t be zero');
  if (step < 0) return [at(s.start, n - 1, -1, n - 1), at(s.stop, -1, -1, n - 1), step];
  return [at(s.start, 0, 0, n), at(s.stop, n, 0, n), step];
}

/** The same for everything that MicroPython can only cut without a step. */
function plain(s: Slice, n: number): [number, number] {
  const [from, to, step] = cut(s, n);
  if (step !== 1) hinted(NOT_IMPLEMENTED_ERROR, 'Burada yalnız adımsız bir dilim olur: x[1:4].', 'Only a slice without a step works here: x[1:4].', 'only slices with step=1 (aka None) are supported');
  return [from, Math.max(from, to)];
}

/** Every place of a slice with a step. */
export const steps = ([from, to, step]: [number, number, number]): number[] => {
  const out: number[] = [];
  for (let i = from; step > 0 ? i < to : i > to; i += step) out.push(i);
  return out;
};
/** The small boards cut texts, tuples and bytes only without a step. */
const stepped = (key: Value): key is Slice => era.three && key instanceof Slice && key.step !== null && key.step !== 1;

export function getItem(m: Runner, o: Value, key: Value): Value {
  if (stepped(key)) {
    if (typeof o === 'string') {
      const letters = wide(o) ?? o;
      return m.text(steps(cut(key, letters.length)).map((i) => letters[i]).join(''));
    }
    if (o instanceof Tuple) return m.tuple(steps(cut(key, o.items.length)).map((i) => o.items[i]));
    if (o instanceof Bytes) return new Bytes(Uint8Array.from(steps(cut(key, o.data.length)), (i) => o.data[i]!), o.fixed);
    if (o instanceof NumberList) {
      const from = o.data as Float64Array;
      return new NumberList(o.code, (from.constructor as Float64ArrayConstructor).from(steps(cut(key, from.length)), (i) => from[i]!));
    }
  }
  // `list[int]` and `dict[str, int]` only tell people what is in it.
  if (era.three && o instanceof Class) {
    const f = o.meta?.find('__getitem__');
    return f === undefined ? o : new Later(call(f, o, key));
  }  if (Array.isArray(o)) {
    if (!(key instanceof Slice)) return o[place('list', o.length, key)];
    const [from, to, step] = cut(key, o.length);
    if (step === 1) {
      const part = o.slice(from, Math.max(from, to));
      m.take(16 + 4 * part.length);
      return part;
    }
    const out: Value[] = [];
    for (let i = from; step > 0 ? i < to : i > to; i += step) out.push(o[i]);
    m.take(16 + 4 * out.length);
    return out;
  }
  if (o instanceof Dict) {
    const v = o.get(key);
    return v === undefined ? raise(KEY_ERROR, key) : v;
  }
  if (typeof o === 'string') {
    const w = wide(o);
    if (!(key instanceof Slice)) {
      const i = place('str', w?.length ?? o.length, key);
      return w ? w[i] : o[i];
    }
    const [from, to] = plain(key, w?.length ?? o.length);
    return m.text(w ? w.slice(from, to).join('') : o.slice(from, to));
  }
  if (o instanceof Tuple) return key instanceof Slice ? m.tuple(o.items.slice(...plain(key, o.items.length))) : o.items[place('tuple', o.items.length, key)];
  if (o instanceof Bytes) {
    if (!(key instanceof Slice)) return o.data[place(o.fixed ? 'bytes' : 'bytearray', o.data.length, key)];
    const part = o.data.slice(...plain(key, o.data.length));
    m.take(16 + part.length);
    return new Bytes(part, o.fixed);
  }
  if (o instanceof NumberList || o instanceof MemoryView) {
    if (key instanceof Slice) {
      const [from, to] = plain(key, o.data.length);
      return o instanceof MemoryView ? new MemoryView(o.code, o.data.subarray(from, to), o.fixed) : new NumberList(o.code, o.data.slice(from, to));
    }
    const v = o.data[place(o instanceof MemoryView ? 'memoryview' : 'array', o.data.length, key)]!;
    return o.code === 'f' || o.code === 'd' ? m.float(Number(v)) : typeof v === 'bigint' ? small(v) : v;
  }
  if (o instanceof Range) {
    if (!(key instanceof Slice)) return o.start + place('range', o.length, key) * o.step;
    const [from, to, step] = cut(key, o.length);
    return new Range(o.start + from * o.step, o.start + to * o.step, o.step * step);
  }
  if (o instanceof Instance) {
    const f = m.method(o, '__getitem__');
    if (f !== undefined) return new Later(call(f, key));
    if (era.three && o.native instanceof Dict && !o.native.has(key)) {
      const missing = o.cls.find('__missing__');
      if (missing !== undefined) return new Later(call(missing, o, key));
    }
    if (o.native !== undefined) return getItem(m, o.native, key);
  }
  return raise(TYPE_ERROR, `'${nameOf(o)}' object isn't subscriptable`);
}

/** Whole numbers that fit into an array or bytearray. Too large ones lose their upper bits, as on the board. */
export function fit(code: string, v: Value): number | bigint {
  if (v instanceof Instance) v = bare(v);
  if (code === 'f' || code === 'd') return v instanceof Float ? v.v : isInt(v) ? Number(v) : raise(TYPE_ERROR, `can't convert ${nameOf(v)} to float`);
  if (!isInt(v)) raise(TYPE_ERROR, `can't convert ${nameOf(v)} to int`);
  return code === 'q' || code === 'Q' ? big(v) : typeof v === 'bigint' ? Number(BigInt.asIntN(32, v)) : Number(v);
}

export function setItem(m: Runner, o: Value, key: Value, v: Value): Value {
  if (Array.isArray(o)) {
    if (!(key instanceof Slice)) {
      o[place('list', o.length, key)] = v;
      return null;
    }
    if (era.three)
      return m.all(v, (items) => {
        if (!stepped(key)) {
          const [from, to] = plain(key, o.length);
          o.splice(from, to - from, ...items);
          return null;
        }
        const places = steps(cut(key, o.length));
        if (places.length !== items.length) raise(VALUE_ERROR, `attempt to assign sequence of size ${items.length} to extended slice of size ${places.length}`);
        const fresh = [...items];
        places.forEach((at, i) => (o[at] = fresh[i]));
        return null;
      });
    const items = Array.isArray(v) ? [...(v as Value[])] : v instanceof Tuple ? v.items : raise(TYPE_ERROR, `object '${nameOf(v)}' isn't a tuple or list`);
    const [from, to] = plain(key, o.length);
    o.splice(from, to - from, ...items);
    return null;
  }
  if (o instanceof Dict) {
    if (!o.has(key)) m.take(12);
    o.set(key, v);
    return null;
  }
  if (o instanceof Bytes && !o.fixed) {
    if (key instanceof Slice) {
      const more = (rawBytes(v) ?? (Array.isArray(v) || v instanceof Tuple ? Uint8Array.from(Array.isArray(v) ? (v as number[]) : (v.items as number[])) : raise(NOT_IMPLEMENTED_ERROR, 'array/bytes required on right side'))).slice();
      const [from, to] = plain(key, o.data.length);
      if (more.length === to - from) o.data.set(more, from);
      else {
        const rest = o.data.slice(to);
        o.data = o.data.slice(0, from);
        o.add(more);
        o.add(rest);
      }
    } else o.data[place('bytearray', o.data.length, key)] = Number(fit('B', v));
    return null;
  }
  if (o instanceof NumberList || (o instanceof MemoryView && !o.fixed)) {
    if (key instanceof Slice) {
      const [from, to] = plain(key, o.data.length);
      const more = rawBytes(v) ?? raise(NOT_IMPLEMENTED_ERROR, 'array/bytes required on right side');
      const size = o.data.BYTES_PER_ELEMENT;
      if (more.length !== (to - from) * size) raise(VALUE_ERROR, 'lhs and rhs should be compatible');
      new Uint8Array(o.data.buffer, o.data.byteOffset + from * size).set(more.slice());
    } else (o.data as { [i: number]: number | bigint })[place('array', o.data.length, key)] = fit(o.code, v);
    return null;
  }
  if (o instanceof Instance) {
    const f = m.method(o, '__setitem__');
    if (f !== undefined) return new Later(call(f, key, v));
    if (o.native !== undefined) return setItem(m, o.native, key, v);
  }
  return raise(TYPE_ERROR, `'${nameOf(o)}' object doesn't support item assignment`);
}

export function delItem(m: Runner, o: Value, key: Value): Value {
  if (Array.isArray(o)) {
    if (stepped(key)) for (const i of steps(cut(key, o.length)).sort((a, b) => b - a)) o.splice(i, 1);
    else if (key instanceof Slice) {
      const [from, to] = plain(key, o.length);
      o.splice(from, to - from);
    } else o.splice(place('list', o.length, key), 1);
    return null;
  }
  if (o instanceof Dict) return o.delete(key) ? null : raise(KEY_ERROR, key);
  if (o instanceof Instance) {
    const f = m.method(o, '__delitem__');
    if (f !== undefined) return new Later(call(f, key));
    if (o.native !== undefined) return delItem(m, o.native, key);
  }
  return raise(TYPE_ERROR, `'${nameOf(o)}' object doesn't support item deletion`);
}

/** A float turned into an int, which drops what is behind the point. */
export function truncate(v: number): number | bigint {
  if (Number.isNaN(v)) raise(VALUE_ERROR, "can't convert NaN to int");
  if (!Number.isFinite(v)) raise(OVERFLOW_ERROR, "can't convert inf to int");
  return whole(Math.trunc(v));
}

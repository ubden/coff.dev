import type { Text } from '@coff/catalog';
import type { Spot } from '../problem.ts';
import type { Code } from './code.ts';
import type { Steps } from './later.ts';
import type { Runner } from './runner.ts';

/**
 * Something a MicroPython program works with. This is how it is kept here:
 *
 *   int → number, beyond 53 bits bigint      float → Float         str → string
 *   True, False → boolean                    None → null           list → array
 *   tuple → Tuple                            dict → Dict           set, frozenset → PySet
 *   bytes, bytearray → Bytes                 class → Class         object of a class → Instance
 *
 * `undefined` is never a value of the program: it stands for "not there".
 */
export type Value = unknown;

/**
 * Two kinds of Python run here: the MicroPython of the small boards, and the Python 3 of a Raspberry Pi. The second one keeps
 * 64 bits of a number with a point, shows values in another way and has other words for mistakes. `three` is on while a program
 * for a Raspberry Pi is read or runs. The functions come from linux/dialect.ts.
 */
export const era: {
  three: boolean;
  /** On for the MicroPython of the micro:bit, which has modules of its own. */
  school: boolean;
  /** Gives an exception of the language the class and the words of Python 3. */
  say: (exc: Exc) => Exc;
  /** What `repr(v)` shows, where that is another text than in MicroPython. */
  repr: (v: Value) => string | undefined;
  /** What `str(e)` shows of an exception. */
  words: (e: Exc) => string;
  format: (v: Value, spec: string) => string;
  /** `{0.name}` and `{0[2]}` in `str.format`. */
  part: (v: Value, path: string) => Value;
  /** Attributes that only Python 3 has: `f.__doc__`, `e.strerror`. */
  look: (m: Runner, o: Value, name: string) => Value | undefined;
  /** Finishes a class that has just been made. */
  grow: (m: Runner, cls: Class, named: Named) => Value;
  /** `int | None` between classes. */
  either: (a: Value, b: Value) => Value | undefined;
  /** The text for an exception that nobody caught. */
  trace: (m: Runner, exc: Exc) => string;
  /** What happens behind the last line of the program. `exc`: what ended it. */
  end: (m: Runner, exc?: Exc) => Steps;
  /** A call gave something that nobody took. */
  lost: (m: Runner, v: Value) => void;
} = {
  three: false, school: false, say: (exc) => exc, repr: () => undefined, words: () => '', format: () => '', part: (v) => v, look: () => undefined, grow: (_, cls) => cls, either: () => undefined, trace: () => '', lost: () => {},
  *end() {
    return null;
  },
};

/** Values given by name. */
export type Named = Map<string, Value>;

/** A number with a point. The small boards keep 32 bits of it, about seven digits. */
export class Float {
  readonly v: number;
  constructor(v: number) {
    this.v = era.three ? v : Math.fround(v);
  }
}

export class Tuple {
  readonly items: readonly Value[];
  /** Set for a tuple whose places have names. */
  readonly cls: Class | undefined;
  constructor(items: readonly Value[], cls?: Class) {
    this.items = items;
    this.cls = cls;
  }
}

/** bytes when it is fixed, else bytearray. */
export class Bytes {
  data: Uint8Array;
  readonly fixed: boolean;
  constructor(data: Uint8Array, fixed = true) {
    this.data = data;
    this.fixed = fixed;
  }
  /** Adds bytes at the end. There is some room behind the data, so that not every byte needs a copy of all. */
  add(more: ArrayLike<number>): void {
    const n = this.data.length + more.length;
    let room = this.data.buffer as ArrayBuffer;
    if (this.data.byteOffset + n > room.byteLength || this.data.byteOffset) {
      room = new ArrayBuffer(Math.max(16, n * 2));
      new Uint8Array(room).set(this.data);
    }
    const next = new Uint8Array(room, 0, n);
    next.set(more, this.data.length);
    this.data = next;
  }
}

type Numbers = Int8Array | Uint8Array | Int16Array | Uint16Array | Int32Array | Uint32Array | BigInt64Array | BigUint64Array | Float32Array | Float64Array;

/** `array.array`: numbers of one kind, close together. */
export class NumberList {
  /** Letter of the kind, as in `struct`. */
  readonly code: string;
  data: Numbers;
  constructor(code: string, data: Numbers) {
    this.code = code;
    this.data = data;
  }
}

/** A window onto the bytes or numbers of something else. */
export class MemoryView {
  readonly code: string;
  readonly data: Numbers;
  readonly fixed: boolean;
  constructor(code: string, data: Numbers, fixed: boolean) {
    this.code = code;
    this.data = data;
    this.fixed = fixed;
  }
}

/** What a dict or set finds a value by: 1, 1.0 and True are the same key. */
export type Key = unknown;

/** Runs the program's own way to make a key. Set by the runner, because objects may bring a `__hash__`. */
export const own: { key: (v: Instance) => Key } = { key: (v) => v };

const latin = (data: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < data.length; i++) s += String.fromCharCode(data[i]!);
  return s;
};

export function keyOf(v: Value): Key {
  switch (typeof v) {
    case 'string': return v.charCodeAt(0) === 0 ? `\0s${v}` : v;
    case 'number': case 'bigint': return v;
    case 'boolean': return v ? 1 : 0;
  }
  if (v instanceof Float) return Number.isInteger(v.v) && !Number.isSafeInteger(v.v) ? BigInt(v.v) : v.v;
  if (v instanceof Tuple) return `\0t${v.items.map(part).join('')}`;
  if (v instanceof Bytes && v.fixed) return `\0b${latin(v.data)}`;
  if (v instanceof PySet && v.frozen) return `\0f${[...v.map.keys()].map(tag).sort().join('')}`;
  if (v instanceof Instance) return own.key(v);
  if (Array.isArray(v) || v instanceof Dict || v instanceof PySet || v instanceof Bytes || v instanceof NumberList) raise(TYPE_ERROR, `unsupported type for __hash__: '${typeOf(v).name}'`);
  return v;
}
const part = (v: Value): string => tag(keyOf(v));
const tag = (key: Key): string => (typeof key === 'string' ? `s${key.length}:${key}` : typeof key === 'number' || typeof key === 'bigint' ? `n${key};` : key === null ? 'N' : `o${idOf(key as object)};`);

/** Keeps the order in which the keys came. A real board mixes them up, except in an OrderedDict. */
export class Dict {
  readonly map = new Map<Key, [key: Value, value: Value]>();
  readonly ordered: boolean;
  constructor(pairs?: Iterable<readonly [Value, Value]>, ordered = false) {
    this.ordered = ordered;
    if (pairs) for (const [k, v] of pairs) this.set(k, v);
  }
  get size(): number {
    return this.map.size;
  }
  get(k: Value): Value | undefined {
    return this.map.get(keyOf(k))?.[1];
  }
  has(k: Value): boolean {
    return this.map.has(keyOf(k));
  }
  set(k: Value, v: Value): void {
    const key = keyOf(k);
    const there = this.map.get(key);
    if (there) there[1] = v;
    else this.map.set(key, [k, v]);
  }
  delete(k: Value): boolean {
    return this.map.delete(keyOf(k));
  }
  keys(): Value[] {
    return Array.from(this.map.values(), (e) => e[0]);
  }
  values(): Value[] {
    return Array.from(this.map.values(), (e) => e[1]);
  }
  pairs(): Tuple[] {
    return Array.from(this.map.values(), (e) => new Tuple([e[0], e[1]]));
  }
}

/** What `d.keys()`, `d.values()` and `d.items()` give: it follows the dict. */
export class DictView {
  readonly dict: Dict;
  readonly kind: 'keys' | 'values' | 'items';
  constructor(dict: Dict, kind: 'keys' | 'values' | 'items') {
    this.dict = dict;
    this.kind = kind;
  }
  list(): Value[] {
    return this.kind === 'keys' ? this.dict.keys() : this.kind === 'values' ? this.dict.values() : this.dict.pairs();
  }
}

export class PySet {
  readonly map = new Map<Key, Value>();
  readonly frozen: boolean;
  constructor(items: Iterable<Value> = [], frozen = false) {
    this.frozen = frozen;
    for (const v of items) this.add(v);
  }
  has(v: Value): boolean {
    return this.map.has(keyOf(v));
  }
  add(v: Value): void {
    const key = keyOf(v);
    if (!this.map.has(key)) this.map.set(key, v);
  }
  delete(v: Value): boolean {
    return this.map.delete(keyOf(v));
  }
}

export class Range {
  readonly start: number;
  readonly stop: number;
  readonly step: number;
  readonly length: number;
  constructor(start: number, stop: number, step: number) {
    this.start = start;
    this.stop = stop;
    this.step = step;
    this.length = Math.max(0, Math.ceil((stop - start) / step));
  }
}

export class Slice {
  readonly start: Value;
  readonly stop: Value;
  readonly step: Value;
  constructor(start: Value, stop: Value, step: Value) {
    this.start = start;
    this.stop = stop;
    this.step = step;
  }
}

/** A place for a variable that several functions share, or for a global one. */
export class Cell {
  v: Value | undefined;
  /** What the name means when the program did not set it: print, len and so on. */
  readonly known: Value | undefined;
  constructor(v?: Value, known?: Value) {
    this.v = v;
    this.known = known;
  }
}

/** Names that every program knows. */
export const BUILTINS = new Map<string, Value>();
/** What Python 3 has besides, or in another way. `undefined`: it does not know this name. */
export const BUILTINS_3 = new Map<string, Value | undefined>();
export const builtin = (name: string): Value | undefined => (era.three && BUILTINS_3.has(name) ? BUILTINS_3.get(name) : BUILTINS.get(name));
/** All of these names. */
export const builtins = (): string[] => [...new Set([...BUILTINS.keys(), ...(era.three ? BUILTINS_3.keys() : [])])].filter((name) => builtin(name) !== undefined);

export class Module {
  readonly name: string;
  readonly cells = new Map<string, Cell>();
  private readonly links = new Map<Code, Cell[]>();
  /** True until its file has been read to the end. It stays so when a mistake stops it. */
  busy = false;
  constructor(name: string, attrs: Record<string, Value> = {}) {
    this.name = name;
    this.set('__name__', name);
    for (const [k, v] of Object.entries(attrs)) this.set(k, v);
  }
  cell(name: string): Cell {
    let c = this.cells.get(name);
    if (!c) this.cells.set(name, (c = new Cell(undefined, builtin(name))));
    return c;
  }
  get(name: string): Value | undefined {
    return this.cells.get(name)?.v;
  }
  set(name: string, v: Value | undefined): void {
    this.cell(name).v = v;
  }
  /** The places of the global names that a piece of the program uses. */
  link(code: Code): Cell[] {
    let list = this.links.get(code);
    if (!list) this.links.set(code, (list = code.globals.map((n) => this.cell(n))));
    return list;
  }
}

/** Makes an object of a class that is written in TypeScript. */
export type Maker = (m: Runner, cls: Class, args: Value[], named?: Named) => Value;

export class Class {
  readonly name: string;
  readonly bases: readonly Class[];
  readonly attrs: Map<string, Value>;
  /** What the class has besides in Python 3, or in another way. */
  more: Map<string, Value> | undefined;
  /** This class and those above it, in the order in which names are looked up: down one side first, as MicroPython does it. */
  readonly order: readonly Class[];
  /** What the class itself can do, for example `for color in Color` with an Enum. */
  meta: Class | undefined;
  /** Methods marked with `abstractmethod` that nobody has written yet. */
  abstract: readonly string[] | undefined;
  /** Only for classes written in TypeScript: makes an object, and what stands in the brackets for that. */
  make: Maker | undefined;
  way: Way | undefined;
  /** Names of the places of a tuple of this class. */
  fields: readonly string[] | undefined;
  constructor(name: string, bases: readonly Class[] = [], attrs: Map<string, Value> = new Map(), make?: Maker) {
    this.name = name;
    this.bases = bases;
    this.attrs = attrs;
    this.make = make;
    this.order = (era.three && bases.length > 1 && merged([...bases.map((b) => b.order), bases], [this])) || [...new Set<Class>([this, ...bases.flatMap((b) => b.order)])];
    this.meta = bases.find((b) => b.meta)?.meta;
  }
  find(name: string): Value | undefined {
    for (const c of this.order) {
      const v = (era.three ? c.more?.get(name) : undefined) ?? c.attrs.get(name);
      if (v !== undefined) return v;
    }
    return era.three && this === BOOL ? INT.find(name) : undefined;
  }
  /** What the classes behind `cls` have, which is what `super()` looks for in Python 3. */
  after(cls: Class, name: string): Value | undefined {
    for (const c of this.order.slice(this.order.indexOf(cls) + 1)) {
      const v = c.more?.get(name) ?? c.attrs.get(name);
      if (v !== undefined) return v;
    }
    return undefined;
  }
  /** The nearest class above that is written in TypeScript and makes objects of its own. */
  get native(): Class | undefined {
    return this.order.find((c) => c.make);
  }
  is(other: Class): boolean {
    // Only in Python 3 True is a number.
    return this.order.includes(other) || (era.three && this === BOOL && other === INT);
  }
}

/** The order of Python 3: a class comes before those it is made from, and these stay in the order in which they were written. Undefined: that is not possible. */
function merged(lists: (readonly Class[])[], out: Class[]): Class[] | undefined {
  lists = lists.filter((l) => l.length);
  if (!lists.length) return out;
  const next = lists.find(([first]) => lists.every((l) => !l.includes(first!, 1)))?.[0];
  return next && merged(lists.map((l) => (l[0] === next ? l.slice(1) : l)), [...out, next]);
}

/** An object of a class. Classes written in TypeScript may use their own class that extends this one. */
export class Instance {
  readonly cls: Class;
  readonly attrs = new Map<string, Value>();
  /** What it is underneath when its class was derived from a class of the language or of a library: the list in a `class Stack(list)`. */
  native: Value | undefined;
  constructor(cls: Class) {
    this.cls = cls;
  }
}

/** A place in the program where an exception went through. */
export interface Place {
  file: string;
  spot: Spot;
  name: string;
  /** Who was there: the module with its names, the names of the variables of the function, and the object of a method. */
  module?: Module;
  locals?: readonly string[];
  self?: Value;
}

export class Exc extends Instance {
  args: Value[];
  trace: Place[] = [];
  /** It is raised once more in the function that caught it, which is already in the list. */
  again = false;
  /** What happened in words that a child understands, when the one who raised it knows better than `explain`. */
  hint: Text | undefined;
  /** The name that had no value, or the module in which something was not found. */
  about: string | undefined;
  /** What has no such attribute. */
  of: Value;
  /** The usual words of MicroPython for the same mistake, when this board has others: `explain` goes by them. */
  words: string | undefined;
  /** What was going on when it came: another exception, and whether it was named with `from`. */
  cause: Exc | null | undefined;
  context: Exc | undefined;
  constructor(cls: Class, args: Value[] = []) {
    super(cls);
    this.args = args;
  }
}

/** How an exception of the program travels through TypeScript. */
export class Raised {
  readonly exc: Exc;
  constructor(exc: Exc) {
    this.exc = exc;
  }
}

/** An exception that comes from the language and not from the program. It may still get `about`, `of` or a hint. */
export function made(cls: Class, args: Value[], more: Partial<Pick<Exc, 'about' | 'of' | 'hint' | 'words'>> = {}): Exc {
  const exc = Object.assign(new Exc(cls, args), more);
  return era.three ? era.say(exc) : exc;
}

/** Raises an exception of the program: `raise(VALUE_ERROR, 'out of range')`. */
export function raise(cls: Class, ...args: Value[]): never {
  throw new Raised(made(cls, args));
}

/** The same with a word that the message of Python 3 has in it, such as the name of the function. */
export function told(cls: Class, words: string, about: string): never {
  throw new Raised(made(cls, [words], { about }));
}

/** Pieces of 16 bits that a number takes. The time of a calculation depends on them. */
export function digits(x: bigint): number {
  const n = Math.abs(Number(x));
  return n < Infinity ? Math.ceil(Math.log2(n + 1) / 16) : Math.ceil(x.toString(16).length / 4);
}

/** The same with a sentence for the person: `hinted(OS_ERROR, tr, en, 19)`. */
export function hinted(cls: Class, tr: string, en: string, ...args: Value[]): never {
  throw new Raised(made(cls, args, { hint: { tr, en } }));
}

/** A function of the program. */
export class Fn {
  readonly code: Code;
  readonly module: Module;
  readonly cells: Cell[];
  /** Values for the last of its parameters. */
  readonly defaults: readonly Value[];
  readonly named: Named | undefined;
  readonly closure: readonly Cell[];
  /** The class in whose body it was written, as soon as that is made. `super()` needs it. */
  home: { cls?: Class } | undefined;
  /** What the program has written onto the function: `f.count = 0`. Only in Python 3. */
  attrs: Map<string, Value> | undefined;
  constructor(code: Code, module: Module, defaults: readonly Value[] = [], named?: Named, closure: readonly Cell[] = []) {
    this.code = code;
    this.module = module;
    this.cells = module.link(code);
    this.defaults = defaults;
    this.named = named;
    this.closure = closure;
  }
}

/** One value that a function written in TypeScript takes. */
export interface Param {
  name: string;
  /** What it is when it is not given. */
  init?: Value | undefined;
  needed: boolean;
}

/** How a function is called. */
export interface Way {
  name: string;
  params: Param[];
  /** So many of them go by position, the others only by name. */
  positional: number;
  /** So many of them do not go by name. */
  unnamed: number;
  /** Takes as many more by position, or by name, as one likes. */
  more: boolean;
  moreNamed: boolean;
  /** As it is shown to people. */
  text: string;
}

/** What a function written in TypeScript does. It gets the values in the order of its way: `*args` as an array, `**named` as a Map. */
export type Run = (m: Runner, ...values: never[]) => Value;

export class Native {
  readonly way: Way;
  readonly run: Run;
  constructor(way: Way, run: Run) {
    this.way = way;
    this.run = run;
  }
}

/** A function together with the object it belongs to. */
export class Bound {
  readonly self: Value;
  readonly fn: Value;
  constructor(self: Value, fn: Value) {
    this.self = self;
    this.fn = fn;
  }
}

export class Property {
  readonly get: Value;
  readonly set: Value;
  readonly del: Value;
  constructor(get: Value, set: Value = null, del: Value = null) {
    this.get = get;
    this.set = set;
    this.del = del;
  }
}

export class StaticMethod {
  readonly fn: Value;
  constructor(fn: Value) {
    this.fn = fn;
  }
}

export class ClassMethod {
  readonly fn: Value;
  constructor(fn: Value) {
    this.fn = fn;
  }
}

/** A value of an object written in TypeScript that is read, and perhaps set, without brackets. */
export class Field {
  readonly get: (m: Runner, self: never) => Value;
  readonly set: ((m: Runner, self: never, v: Value) => void) | undefined;
  constructor(get: (m: Runner, self: never) => Value, set?: (m: Runner, self: never, v: Value) => void) {
    this.get = get;
    this.set = set;
  }
}

/** What `super()` gives. */
export class Super {
  readonly cls: Class;
  readonly self: Value;
  constructor(cls: Class, self: Value) {
    this.cls = cls;
    this.self = self;
  }
}

/** There is no next value. */
export const DONE = Symbol('done');
/** What an operator method gives when it does not know the other side. */
export const NOT_IMPLEMENTED = new (class NotImplementedType {})();
export const ELLIPSIS = new (class Ellipsis {})();

/** Gives one value after the other. */
export abstract class Iter {
  /** The next value, DONE when there is none, or a `Later` when the program has to work for it. */
  abstract next(m: Runner): Value;
  /** Nobody waits for the next value any more, because an exception came. */
  drop?(m: Runner): void;
}

export class ListIter extends Iter {
  readonly list: readonly Value[];
  private i = 0;
  constructor(list: readonly Value[]) {
    super();
    this.list = list;
  }
  next(): Value {
    // A list that grows during the loop is followed to its new end.
    return this.i < this.list.length ? this.list[this.i++] : DONE;
  }
}

export class RangeIter extends Iter {
  private at: number;
  private left: number;
  private readonly step: number;
  constructor(r: Range) {
    super();
    this.at = r.start;
    this.left = r.length;
    this.step = r.step;
  }
  next(): Value {
    if (this.left <= 0) return DONE;
    this.left--;
    const v = this.at;
    this.at += this.step;
    return v;
  }
}

/** Anything that JavaScript can go through. */
export class AnyIter extends Iter {
  private readonly it: Iterator<Value>;
  constructor(from: Iterable<Value>) {
    super();
    this.it = from[Symbol.iterator]();
  }
  next(): Value {
    const r = this.it.next();
    return r.done ? DONE : r.value;
  }
}

/** One that works its values out with a function. */
export class MadeIter extends Iter {
  private readonly made: (m: Runner) => Value;
  /** What it goes through. */
  readonly of: readonly Value[];
  constructor(made: (m: Runner) => Value, of: readonly Value[]) {
    super();
    this.made = made;
    this.of = of;
  }
  next(m: Runner): Value {
    return this.made(m);
  }
}

const ids = new WeakMap<object, number>();
let lastId = 0x20008a40;
/** The address of an object, as `id()` shows it. */
export function idOf(v: object): number {
  let id = ids.get(v);
  if (id === undefined) ids.set(v, (id = lastId += 48));
  return id;
}

// ---- the classes of the language

const cls = (name: string, ...bases: Class[]) => new Class(name, bases);
export const OBJECT = cls('object');
export const TYPE = cls('type', OBJECT);
export const NONE = cls('NoneType', OBJECT);
export const INT = cls('int', OBJECT);
// In MicroPython True is no int: isinstance(True, int) gives False.
export const BOOL = cls('bool', OBJECT);
export const FLOAT = cls('float', OBJECT);
export const STR = cls('str', OBJECT);
export const BYTES = cls('bytes', OBJECT);
export const BYTEARRAY = cls('bytearray', OBJECT);
export const MEMORYVIEW = cls('memoryview', OBJECT);
export const ARRAY = cls('array', OBJECT);
export const LIST = cls('list', OBJECT);
export const TUPLE = cls('tuple', OBJECT);
export const DICT = cls('dict', OBJECT);
export const ORDERED_DICT = cls('OrderedDict', DICT);
export const DICT_VIEW = cls('dict_view', OBJECT);
export const SET = cls('set', OBJECT);
export const FROZENSET = cls('frozenset', OBJECT);
export const RANGE = cls('range', OBJECT);
export const SLICE = cls('slice', OBJECT);
export const FUNCTION = cls('function', OBJECT);
export const METHOD = cls('bound_method', OBJECT);
export const GENERATOR = cls('generator', OBJECT);
export const ITERATOR = cls('iterator', OBJECT);
export const MODULE = cls('module', OBJECT);
export const PROPERTY = cls('property', OBJECT);
export const STATICMETHOD = cls('staticmethod', OBJECT);
export const CLASSMETHOD = cls('classmethod', OBJECT);
export const SUPER = cls('super', OBJECT);
const OTHER = cls('object', OBJECT);

export const BASE_EXCEPTION = cls('BaseException', OBJECT);
export const SYSTEM_EXIT = cls('SystemExit', BASE_EXCEPTION);
export const KEYBOARD_INTERRUPT = cls('KeyboardInterrupt', BASE_EXCEPTION);
export const GENERATOR_EXIT = cls('GeneratorExit', BASE_EXCEPTION);
export const EXCEPTION = cls('Exception', BASE_EXCEPTION);
export const ARITHMETIC_ERROR = cls('ArithmeticError', EXCEPTION);
export const OVERFLOW_ERROR = cls('OverflowError', ARITHMETIC_ERROR);
export const ZERO_DIVISION_ERROR = cls('ZeroDivisionError', ARITHMETIC_ERROR);
export const ASSERTION_ERROR = cls('AssertionError', EXCEPTION);
export const ATTRIBUTE_ERROR = cls('AttributeError', EXCEPTION);
export const EOF_ERROR = cls('EOFError', EXCEPTION);
export const IMPORT_ERROR = cls('ImportError', EXCEPTION);
export const LOOKUP_ERROR = cls('LookupError', EXCEPTION);
export const INDEX_ERROR = cls('IndexError', LOOKUP_ERROR);
export const KEY_ERROR = cls('KeyError', LOOKUP_ERROR);
export const MEMORY_ERROR = cls('MemoryError', EXCEPTION);
export const NAME_ERROR = cls('NameError', EXCEPTION);
export const OS_ERROR = cls('OSError', EXCEPTION);
export const RUNTIME_ERROR = cls('RuntimeError', EXCEPTION);
export const NOT_IMPLEMENTED_ERROR = cls('NotImplementedError', RUNTIME_ERROR);
export const STOP_ITERATION = cls('StopIteration', EXCEPTION);
export const STOP_ASYNC_ITERATION = cls('StopAsyncIteration', EXCEPTION);
export const SYNTAX_ERROR = cls('SyntaxError', EXCEPTION);
export const INDENTATION_ERROR = cls('IndentationError', SYNTAX_ERROR);
export const TYPE_ERROR = cls('TypeError', EXCEPTION);
export const VALUE_ERROR = cls('ValueError', EXCEPTION);
export const UNICODE_ERROR = cls('UnicodeError', VALUE_ERROR);

/** The class of a value: what `type(x)` gives. */
export function typeOf(v: Value): Class {
  switch (typeof v) {
    case 'number': case 'bigint': return INT;
    case 'string': return STR;
    case 'boolean': return BOOL;
  }
  if (v === null) return NONE;
  if (v instanceof Instance) return v.cls;
  if (Array.isArray(v)) return LIST;
  if (v instanceof Float) return FLOAT;
  if (v instanceof Tuple) return v.cls ?? TUPLE;
  if (v instanceof Dict) return v.ordered ? ORDERED_DICT : DICT;
  if (v instanceof Bytes) return v.fixed ? BYTES : BYTEARRAY;
  if (v instanceof Class) return v.meta ?? TYPE;
  if (v instanceof Fn || v instanceof Native) return FUNCTION;
  if (v instanceof Bound) return METHOD;
  if (v instanceof Module) return MODULE;
  if (v instanceof PySet) return v.frozen ? FROZENSET : SET;
  if (v instanceof Range) return RANGE;
  if (v instanceof Iter) return ITERATOR;
  if (v instanceof DictView) return DICT_VIEW;
  if (v instanceof MemoryView) return MEMORYVIEW;
  if (v instanceof NumberList) return ARRAY;
  if (v instanceof Slice) return SLICE;
  if (v instanceof Property) return PROPERTY;
  if (v instanceof StaticMethod) return STATICMETHOD;
  if (v instanceof ClassMethod) return CLASSMETHOD;
  if (v instanceof Super) return SUPER;
  return (v as { cls?: Class }).cls ?? OTHER;
}

/** What an object is underneath: the list in an object of `class Stack(list)`, else the value itself. */
export const bare = (v: Value): Value => (v instanceof Instance && v.native !== undefined ? v.native : v);

export const isInt = (v: Value): v is number | bigint | boolean => typeof v === 'number' || typeof v === 'bigint' || typeof v === 'boolean';

/** Small numbers are kept as number, only large ones as bigint. */
export const small = (v: bigint): number | bigint => (v <= 9007199254740991n && v >= -9007199254740991n ? Number(v) : v);

/** A whole number out of the result of a calculation with floats. */
export const whole = (v: number): number | bigint => (Number.isSafeInteger(v) ? v + 0 : BigInt(v));

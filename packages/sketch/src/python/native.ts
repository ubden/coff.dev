/**
 * How to give a MicroPython program functions, classes and constants that are written in TypeScript.
 *
 *   register('buzzer', {
 *     LOUD: 10,
 *     'beep(ms, times=1, *, volume=LOUD)': (m, ms, times, volume) => { ... },
 *     Buzzer: BUZZER,
 *   });
 *
 * A key with brackets is a function, written as in the documents of MicroPython. Any other key is a value.
 * After this a program can write `import buzzer` and `buzzer.beep(100, volume=5)`.
 *
 *   Parameters   `x` must be given, `x=1` has a value of its own (None, True, False, a number, a text, or the
 *                name of a value that stands above it in the same list; `x=...` gives MISSING when nothing came).
 *                Behind `*` they go only by name.
 *                In front of `/` they do not go by name. `*args` gives an array, `**named` a Map.
 *   Values       come as in value.ts: a number for an int, `Float` for a float, `Tuple`, `Bytes` and so on.
 *                `int(v)`, `float(v)`, `text(v)`, `data(v)` and `m.truth(v)` below turn them into what
 *                TypeScript needs, or raise the TypeError that the board would raise.
 *   Result       any such value; None when the function gives nothing. `new Float(1.5)` for a float.
 *   Errors       `raise(VALUE_ERROR, 'bad pin')`, or `hinted(...)` with a sentence for the person as well.
 *   Time         every call costs about two microseconds. `m.took(100)` adds more, as measured on a
 *                Pico at 125 MHz; `m.sleep(100)` waits, no matter how fast the chip is.
 *                `m.sync()` lets the circuit catch up before a pin is read or set.
 *
 *   const BUZZER = kind('Buzzer(pin, *, loud=False)', (m, cls, pin, loud) => new Buzzer(cls, pin), {
 *     HIGH: 1,
 *     'on()': (m, self) => { ... },                           a method; `self` is what the function above made
 *     tone: field((m, self) => self.tone, (m, self, v) => { self.tone = int(v); }),     read and set without brackets
 *     'static find()': (m) => ...,                            called on the class, without an object
 *     '__call__(x=None)', '__len__()', '__getitem__(i)', '__iter__()', '__enter__()', '__exit__(*args)', '__str__()' ...
 *   });
 *
 * The object is of a TypeScript class that extends `Instance` and calls `super(cls)`. A program may derive its own
 * classes from it. Then such an object arrives as an argument inside of another one: `bare(v)` takes it out.
 * `__iter__` may give any array, `Iter` or generator; `__enter__` is left out when it only gives the object itself.
 *
 * A function that has to wait, or that calls a function of the program, is a `function*`:
 *
 *   *'measure(done)'(m, done) {
 *     const v = yield* wait(m.time + 750_000, () => (ready() ? 1 : undefined));    waits, at most 750 ms
 *     yield* call(done, v);                                                        calls back
 *   }
 *
 * `m.all(v, (items) => ...)` goes through a list, a generator or anything else of that sort.
 * `m.at(time, go)` does something at a later moment, `m.interrupt(fn, ...args)` lets the program jump into a
 * function as an interrupt does, `m.watchers.add(look)` calls `look` every 20 microseconds, and
 * `m.keep(key, make)` holds what belongs to this run of the program: it is new after every reset.
 */
import { Bytes, Class, era, Field, Float, Instance, isInt, made, Native, OBJECT, raise, Raised, StaticMethod, TYPE_ERROR, typeOf, UNICODE_ERROR, VALUE_ERROR, whole, type Named, type Param, type Run, type Value, type Way } from './value.ts';
import { Later, type Steps } from './later.ts';
import { rawBytes } from './operate.ts';
import type { Runner } from './runner.ts';

const PARAM = /^(\*{0,2})([\p{L}_][\p{L}\p{N}_]*)?(?:=(.*))?$/u;

/** Reads `beep(ms, times=1, *, volume=5)`. */
export function way(text: string, known: Record<string, Value> = {}): Way {
  const open = text.indexOf('(');
  const out: Way = { name: text.slice(0, open), params: [], positional: 0, unnamed: 0, more: false, moreNamed: false, text };
  let late = false;
  // A comma between quotes or brackets does not separate parameters.
  for (const part of text.slice(open + 1, text.lastIndexOf(')')).match(/(?:'[^']*'|\([^)]*\)|[^,])+/g) ?? []) {
    const p = part.trim();
    if (p === '/') {
      out.unnamed = out.params.length;
      continue;
    }
    const [, stars, name, init] = PARAM.exec(p) ?? [];
    if (stars === '**') out.moreNamed = true;
    else if (stars === '*') {
      late = true;
      out.more = name !== undefined;
    } else if (name) {
      out.params.push({ name, needed: init === undefined, ...(init !== undefined && { init: constant(init.trim(), known) }) });
      if (!late) out.positional++;
    }
  }
  return out;
}

/** Stands for a value that was not given, where None would mean something else. */
export const MISSING = Symbol('missing');

function constant(s: string, known: Record<string, Value>): Value {
  if (s === '...') return MISSING;
  if (s === 'None') return null;
  if (s === 'True' || s === 'False') return s === 'True';
  if (s in known) return known[s];
  if (s === "b''") return new Bytes(new Uint8Array());
  if (/^'.*'$/.test(s)) return s.slice(1, -1).replaceAll('\\n', '\n');
  const n = Number(s);
  if (Number.isNaN(n)) throw new Error(`"${s}" is no value for a parameter`);
  return /[.e]/.test(s) && !/^0x/.test(s) ? new Float(n) : n;
}

const Generator = Object.getPrototypeOf(function* () {}).constructor as unknown;

type Work = (m: Runner, ...values: never[]) => unknown;

/** Makes one function. */
export function func(text: string | Way, work: Work): Native {
  const w = typeof text === 'string' ? way(text) : text;
  const run = work.constructor === Generator ? (m: Runner, ...values: never[]) => new Later(work(m, ...values) as Steps) : work;
  return new Native(w, run as Run);
}

export type Table = Record<string, unknown>;

/** Turns what stands in a list like the ones above into values of the program. */
export function attrs(table: Table, self: boolean): Map<string, Value> {
  const out = new Map<string, Value>();
  for (const [key, v] of Object.entries(table)) {
    if (!key.includes('(')) {
      out.set(key, v);
      continue;
    }
    const alone = key.startsWith('static ');
    const w = way(alone ? key.slice(7) : key, table);
    if (self && !alone) {
      w.params.unshift(SELF);
      w.positional++;
      w.unnamed++;
    }
    const f = func(w, v as Work);
    for (const name of w.name.split('|')) out.set(name, alone ? new StaticMethod(f) : f);
  }
  return out;
}
const SELF: Param = { name: 'self', needed: true };

/** Makes a class. `make` gives a new object of it. */
export function kind(text: string, make: Work | undefined, table: Table = {}, base: Class = OBJECT): Class {
  const w = way(text.includes('(') ? text : `${text}()`, table);
  const cls = new Class(w.name, [base], attrs(table, true));
  if (make) {
    const f = func(w, make);
    cls.way = w;
    cls.make = (m, c, args, named) => f.run(m, c as never, ...(ordered(w, args, named) as never[]));
  }
  return cls;
}

/** Puts more into a class that is there already. */
export function extend(cls: Class, table: Table): void {
  for (const [k, v] of attrs(table, true)) cls.attrs.set(k, v);
}

/** Something of an object that is read, and perhaps set, without brackets. */
export const field = <T>(get: (m: Runner, self: T) => unknown, set?: (m: Runner, self: T, v: Value) => void): Field => new Field(get as (m: Runner, self: never) => Value, set as ((m: Runner, self: never, v: Value) => void) | undefined);

/** Everything that `import` finds. */
export const LIBRARY = new Map<string, Library>();
/** What it finds on a Raspberry Pi. Only what `computer` puts there: the modules of the small boards do not exist in Python 3. */
export const COMPUTER = new Map<string, Library>();
/** What it finds on a micro:bit, whose MicroPython has modules of its own and only a few of the usual ones. */
export const SCHOOL = new Map<string, Library>();
/** The libraries that boards of a family have, by their names. */
export const libraries = (family: string | undefined): ReadonlyMap<string, Library> => (family === 'linux' ? COMPUTER : family === 'microbit' ? SCHOOL : LIBRARY);
export interface Library {
  /** Its names, for a fresh start of a program. */
  open(m?: Runner): Map<string, Value>;
  /** Only chips of these families have it. */
  families: readonly string[] | undefined;
  /** The program of a module that is written in Python. It runs when it is imported, after `open` gave it its first names. */
  source?: string;
}

/**
 * Makes a module known. Several names for the same thing are separated by spaces: 'time utime'.
 * `table` may be a function when something in it depends on the board.
 */
export function register(names: string, table: Table | ((m: Runner | undefined) => Table), families?: readonly string[]): void {
  let ready: Map<string, Value> | undefined;
  const open = (m?: Runner) => (typeof table === 'function' ? attrs(table(m), false) : (ready ??= attrs(table, false)));
  for (const name of names.split(' ')) LIBRARY.set(name, { open, families });
}

/**
 * The same for a Raspberry Pi. `source`: a program in Python that runs when the module is imported; the names of `table` are there
 * already. The table is read when it is needed for the first time, because numbers with a point are longer there.
 */
export function computer(names: string, table: Table | ((m: Runner | undefined) => Table), source?: string): void {
  let ready: Map<string, Value> | undefined;
  const open = (m?: Runner) => (typeof table === 'function' ? attrs(table(m), false) : (ready ??= attrs(table, false)));
  for (const name of names.split(' ')) COMPUTER.set(name, { open, families: undefined, ...(source !== undefined && { source }) });
}

/** The same for a micro:bit. `source` as above. */
export function school(names: string, table: Table | ((m: Runner | undefined) => Table), source?: string): void {
  let ready: Map<string, Value> | undefined;
  const open = (m?: Runner) => (typeof table === 'function' ? attrs(table(m), false) : (ready ??= attrs(table, false)));
  for (const name of names.split(' ')) SCHOOL.set(name, { open, families: undefined, ...(source !== undefined && { source }) });
}

/**
 * Makes a module known that is a program in Python, as most libraries are on a real board. `extras` are names that the
 * program uses and that are written in TypeScript, such as for a note to the person.
 */
export function script(name: string, source: string, families?: readonly string[], extras: Table = {}): void {
  register(name, extras, families);
  LIBRARY.get(name)!.source = source;
}

// ---- from the values of a call to those of the function

/** How a function is called, for people: `sleep_ms(ms)`, and `.append(value)` for a method. */
function shape(w: Way): string {
  const method = w.params[0]?.name === 'self';
  const one = (v: Value): string => (v === null ? 'None' : v === true ? 'True' : v === false ? 'False' : typeof v === 'string' ? `'${v}'` : `${v instanceof Float ? v.v : Number(v)}`);
  const all = w.params.slice(method ? 1 : 0).map((p) => (p.needed || p.init === MISSING ? p.name : `${p.name}=${one(p.init)}`));
  // Those behind the * are given by their names.
  if (!w.more && w.positional < w.params.length) all.splice(w.positional - (method ? 1 : 0), 0, '*');
  return `${method ? '.' : ''}${w.name}(${[...all, ...(w.more ? ['...'] : [])].join(', ')})`;
}
/** These count their values before they look at the names, on a micro:bit too. */
const COUNTS = /^(?:say|pronounce|sing|open|NeoPixel)$/;
/** `school`: the words of a micro:bit, whose functions say it in another way when they know names. */
function wrong(w: Way, words: string, school = words): never {
  const other = school !== words && era.school && w.unnamed < w.params.length;
  throw new Raised(made(TYPE_ERROR, [other ? school : words], { about: shape(w), ...(other && { words }) }));
}

/** Puts the values of a call into the order in which a function written in TypeScript takes them. */
export function ordered(w: Way, args: readonly Value[], named: Named | undefined): Value[] {
  const { params, positional } = w;
  const given = args.length;
  if (named?.size && !w.moreNamed && w.unnamed >= params.length) wrong(w, "function doesn't take keyword arguments");
  if (given > positional && !w.more) {
    const least = params.slice(0, positional).filter((p) => p.needed).length;
    wrong(w, least === positional ? `function takes ${positional} positional arguments but ${given} were given` : `function expected at most ${positional} arguments, got ${given}`, 'extra positional arguments given');
  }
  const out: Value[] = [];
  let used = 0;
  for (let i = 0; i < params.length; i++) {
    const p = params[i]!;
    if (i < positional && i < given) {
      if (named?.has(p.name) && i >= w.unnamed) wrong(w, `function got multiple values for argument '${p.name}'`, 'extra keyword arguments given');
      out.push(args[i]);
    } else if (named?.has(p.name) && i >= w.unnamed) {
      out.push(named.get(p.name));
      used++;
    } else if (!p.needed) out.push(p.init);
    else if (i >= positional || named?.size) wrong(w, `'${p.name}' argument required`);
    else {
      const least = params.slice(0, positional).filter((q) => q.needed).length;
      wrong(w, least === positional && !w.more ? `function takes ${positional} positional arguments but ${given} were given` : `function missing ${least - given} required positional arguments`, i < w.unnamed ? undefined : COUNTS.test(w.name) ? `function missing ${least - given} required positional arguments` : `'${p.name}' argument required`);
    }
  }
  if (w.more) out.push(args.slice(positional));
  if (w.moreNamed) out.push(new Map([...(named ?? [])].filter(([k]) => !params.some((p, i) => i >= w.unnamed && p.name === k))));
  else if (named && used < named.size) {
    for (const k of named.keys()) if (!params.some((p, i) => i >= w.unnamed && p.name === k)) wrong(w, `unexpected keyword argument '${k}'`, 'extra keyword arguments given');
  }
  return out;
}

/** Calls a function written in TypeScript. */
export const apply = (m: Runner, f: Native, args: readonly Value[], named?: Named): Value => f.run(m, ...(ordered(f.way, args, named) as never[]));

// ---- from values of the program to those of TypeScript

const under = (v: Value): Value => (v instanceof Instance && v.native !== undefined ? v.native : v);

/** A whole number. A float is refused, as the board does it. */
export function int(v: Value): number {
  if (typeof v === 'number') return v;
  v = under(v);
  return isInt(v) ? Number(v) : raise(TYPE_ERROR, `can't convert ${typeOf(v).name} to int`);
}

/** Any number. */
export function float(v: Value): number {
  if (typeof v === 'number') return v;
  v = under(v);
  return v instanceof Float ? v.v : isInt(v) ? Number(v) : raise(TYPE_ERROR, `can't convert ${typeOf(v).name} to float`);
}

export function text(v: Value): string {
  v = under(v);
  return typeof v === 'string' ? v : raise(TYPE_ERROR, `can't convert '${typeOf(v).name}' object to str implicitly`);
}

/** The bytes of bytes, bytearray, array, memoryview or a text. Changing them changes the original. */
export function data(v: Value): Uint8Array {
  v = under(v);
  if (typeof v === 'string') return new TextEncoder().encode(v);
  return rawBytes(v) ?? raise(TYPE_ERROR, 'object with buffer protocol required');
}

/** The same, but it has to be something that can be written into: `readinto(buf)`. */
export function room(v: Value): Uint8Array {
  v = under(v);
  if (v instanceof Bytes && v.fixed) raise(TYPE_ERROR, 'object with buffer protocol required');
  return typeof v === 'string' ? raise(TYPE_ERROR, 'object with buffer protocol required') : data(v);
}

/** Bytes as a text. Raises an error when they are none. */
export function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return raise(UNICODE_ERROR, '');
  }
}

/** A whole number out of a calculation, whatever its size. */
export const count = (v: number): Value => whole(Math.trunc(v));
/** Raises a ValueError unless the number lies between the two. */
export function within(v: number, low: number, high: number, words: string): number {
  return v >= low && v <= high ? v : raise(VALUE_ERROR, words);
}

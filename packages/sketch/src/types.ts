import type { Token } from './lex.ts';

/** A whole number or one with a point. `bool` and `char` are whole numbers that print differently. */
export interface Num {
  k: 'num';
  name: string;
  size: 1 | 2 | 4 | 8;
  signed: boolean;
  float?: boolean;
  /** An enum: prints like an int, but is a type of its own. */
  own?: string;
  /** `byte mode : 3;` in a struct: only so many bits of it are there. */
  bits?: number;
}

/** Who may use something of a class: only the class itself, or those built on it too. */
export interface Veil {
  how: 'private' | 'protected';
  of: Struct;
}
export interface Field {
  name: string;
  type: Type;
  init?: Expr;
  veil?: Veil;
  /** `mutable`: functions with `const` may change it too. */
  loose?: boolean;
}

/** A struct or class of the program. Its values are lists of fields. */
export interface Struct {
  k: 'struct';
  name: string;
  /** Those of the class it is built on come first, so an object also passes for one of that class. */
  fields: Field[];
  methods: Fn[];
  makers: Fn[];
  /** The class it is built on. */
  base?: Struct;
  /** Further ones, which have no fields of their own. */
  more?: Struct[];
  /** So many of its fields come from the base. */
  from?: number;
  /** `~Lamp()`: runs when an object goes. */
  ender?: Fn;
  /** Place of the field that says which class an object is of. Only classes with virtual functions have one. */
  kind?: number;
  /** All of its fields lie at the same place. */
  union?: boolean;
  /** `__attribute__((packed))`: no gaps between its fields, on large chips as well. */
  packed?: boolean;
  /** The class it stands in. */
  outer?: Struct;
  /** Classes and functions that may use everything in here. `*`: it is not known which ones. */
  friends?: string[];
  /** What it was made from: `Ring<int, 8>`. */
  made?: { from: object; args: Arg[] };
  /** Functions in it that take a type between < and >. */
  templates?: Template[];
}

/** What stands between < and >. */
export type Arg = Type | number;

/** A function that is made anew for every type: `template <typename T> T larger(T a, T b)`. */
export interface Template {
  name: string;
  /** A constructor: `template <typename U> Box(const Box<U>& other)`. */
  maker?: boolean;
  /** `value`: a number, not a type. `pack`: any number of them. */
  params: { name: string; value: boolean; pack?: boolean }[];
  /** The types of what it takes, with holes where its own types belong. `pack`: the last one stands for any number of values. */
  shape(): { types: Type[]; least: number; pack: boolean };
  /** The function for these types. `rest`: those of its pack. Undefined when one of them is still missing. */
  make(args: ReadonlyMap<string, Arg>, rest?: readonly Arg[]): Fn | undefined;
}

/** A class and all it is built on, the nearest first. */
export function line(t: Struct): Struct[] {
  const out = [t];
  for (const c of out) out.push(...(c.base ? [c.base] : []), ...(c.more ?? []));
  return out;
}
/** The parts of the name of a class, without what stands between < >. */
const partsOf = (t: Struct): string[] => {
  let name = t.name;
  for (let before = ''; before !== name; ) [before, name] = [name, name.replace(/<[^<>]*>/g, '')];
  return name.split('::');
};
/** The name of a class without its namespaces and types. */
export const ownName = (t: Struct): string => partsOf(t).at(-1)!;
/** Name of the field in which a class that is built on one of a library keeps its object. */
export const CORE_FIELD = '~';
/** The class of a library that this one is built on. */
export const coreOf = (t: Type): Lib | undefined => (t.k === 'struct' && t.fields[0]?.name === CORE_FIELD ? (t.fields[0].type as Lib) : undefined);
/** The namespaces around a class. */
export const spacesOf = (t: Struct): string[] => (t.outer ? spacesOf(t.outer) : partsOf(t).slice(0, -1));
/** Where the names in a class are looked up next: in the class around it, or in its namespace. */
export const spaceOf = (t: Struct): string => t.outer?.name ?? spacesOf(t).join('::');

export const isA = (t: Type, of: Type): boolean => t.k === 'struct' && of.k === 'struct' && line(t).some((c) => c.name === of.name);
/** The functions of a class with this name. Those of a class hide the ones of the class it is built on. */
export const methodsOf = (t: Struct, name: string): Fn[] => line(t).find((c) => c.methods.some((f) => f.name === name))?.methods.filter((f) => f.name === name) ?? [];

/** The way to a field: the places of the nameless structs it lies in, then the struct it belongs to and its place there. */
export interface Route {
  via: number[];
  list: Struct;
  i: number;
}
export function route(t: Struct, name: string): Route | undefined {
  for (let i = t.fields.length - 1; i >= 0; i--) if (t.fields[i]!.name === name) return { via: [], list: t, i };
  for (const [i, f] of t.fields.entries()) {
    const inner = f.name.startsWith('#') && f.type.k === 'struct' ? route(f.type, name) : undefined;
    if (inner) return { ...inner, via: [i, ...inner.via] };
  }
  return undefined;
}

/** A class of a library. */
export interface Lib {
  k: 'lib';
  name: string;
}

export type Type =
  | Num
  | Struct
  | Lib
  | { k: 'void' }
  /** `flash`: `const __FlashStringHelper*`, what F("...") gives. A text like any other here, but functions can tell the two apart. */
  | { k: 'string'; flash?: true }
  | { k: 'ptr'; to: Type }
  /** `hole`: a template leaves the number open. */
  | { k: 'array'; of: Type; n: number; hole?: string }
  /** `gone`: `&&`, only for values that nobody needs any more. */
  | { k: 'ref'; to: Type; gone?: boolean }
  /** `self`: `void (Lamp::*)()`, which needs an object. */
  /** `open`: a lambda with `auto` for what it takes. Its first call says what that is. */
  | { k: 'fn'; ret: Type; params: Type[]; self?: Struct; open?: Fn }
  /** Only for functions of the libraries: takes anything, and gets to know its type. */
  | { k: 'any' }
  /** Taken from the value behind it. */
  | { k: 'auto' }
  /** A type that a template leaves open. `of`: `Ring<T, 8>`, which is open in a part of it. */
  | { k: 'hole'; name: string; of?: object; args?: Arg[] };

/** The name of the last parameter in `void say(const char* pattern, ...)`. It points at the values, each followed by its type. */
export const MORE = '...';
export interface Param {
  name: string;
  type: Type;
  init?: Expr;
  at: Token;
  isConst?: boolean;
}

/** A function of the program. */
export interface Fn {
  name: string;
  at: Token;
  ret: Type;
  params: Param[];
  body?: Stmt;
  /** Class it belongs to. */
  of?: Struct;
  /** Class of a static function: it knows the names in there but has no object. */
  within?: Struct;
  /** Starting values of the fields and of the class below: `Blinker(int p) : pin(p) {}`. */
  starts?: { name: string; args: Expr[]; at: Token }[];
  /** `maker`: a constructor, `ender`: what runs when an object goes. */
  role?: 'maker' | 'ender';
  /** A virtual function shares this with all that take its place in other classes. */
  slot?: object;
  /** What cannot be read in the body of this function of a library. It only matters to those who call it. */
  broken?: Error;
  /** `= 0`: other classes have to bring it. `none`: `= delete`, nobody may use it. `usual`: `= default`. */
  lacks?: 'pure' | 'none' | 'usual';
  /** `operator float()`: turns an object into something else. */
  turns?: boolean;
  /** The namespace it stands in. */
  space?: string;
  veil?: Veil;
  /** `int read() const`: it leaves the object as it is. */
  still?: boolean;
}

export type Expr = { at: Token } & (
  | { k: 'num'; value: number; type: Num }
  | { k: 'text'; bytes: string }
  | { k: 'null' }
  | { k: 'this' }
  /** `given`: `larger<float>`. */
  | { k: 'name'; name: string; given?: Arg[] }
  | { k: 'unary'; op: string; of: Expr }
  /** x++ and x--. */
  | { k: 'post'; op: '++' | '--'; of: Expr }
  | { k: 'binary'; op: string; a: Expr; b: Expr }
  /** `op` is empty for a plain =. */
  | { k: 'assign'; op: string; to: Expr; from: Expr }
  | { k: 'choose'; test: Expr; yes: Expr; no: Expr }
  | { k: 'call'; of: Expr; args: Expr[] }
  | { k: 'member'; of: Expr; name: string; arrow: boolean; given?: Arg[] }
  | { k: 'index'; of: Expr; i: Expr }
  /** `tried`: dynamic_cast, which looks whether the object is one. `gone`: `std::move(x)`. */
  | { k: 'cast'; to: Type; args: Expr[]; tried?: boolean; gone?: boolean; braces?: boolean; /** To the type of this. */ like?: Expr; /** `(Point){ .x = 1 }`: a nameless variable, the way C writes it. Its list is the only one of `args`. */ literal?: boolean }
  | { k: 'size'; type?: Type; of?: Expr }
  /** `names`: `{.x = 5}`. */
  | { k: 'list'; items: Expr[]; names?: (string | undefined)[] }
  | { k: 'lambda'; fn: Fn }
  /** `here`: `new (place) Lamp(5)`, which makes it at an address that is there already. */
  | { k: 'make'; type: Type; n?: Expr; args: Expr[]; here?: Expr }
  /** `delete lamp` and `delete[] lamps`. `here`: `lamp.~Lamp()`, which only ends the object. */
  | { k: 'free'; of: Expr; all: boolean; here?: boolean }
  /** `(lamp.*what)`: a function that waits for its values and has its object already. */
  | { k: 'bound'; of: Expr; fn: Expr; arrow: boolean }
);

export interface Decl {
  name: string;
  type: Type;
  at: Token;
  init?: Expr;
  /** `Servo arm(9)`. */
  args?: Expr[];
  isStatic?: boolean;
  isConst?: boolean;
  /** It lies in the memory that stays awake while the chip sleeps: `RTC_DATA_ATTR int starts;`. With RTC_NOINIT_ATTR it also outlives esp_restart(). */
  stays?: 'sleep' | 'restart';
  /** The namespace it stands in. */
  space?: string;
  veil?: Veil;
  /** `auto [a, b] = pair;`: so many of the next ones are parts of this one. */
  parts?: number;
}

export type Stmt = { at: Token } & (
  | { k: 'expr'; e: Expr }
  | { k: 'decl'; list: Decl[] }
  | { k: 'block'; list: Stmt[]; end: Token }
  | { k: 'if'; test: Expr; yes: Stmt; no?: Stmt }
  | { k: 'while'; test: Expr; body: Stmt }
  | { k: 'do'; test: Expr; body: Stmt }
  | { k: 'for'; first?: Stmt; test?: Expr; step?: Expr; body: Stmt }
  | { k: 'each'; item: Decl; list: Expr; body: Stmt }
  | { k: 'switch'; of: Expr; cases: { test?: Expr; last?: Expr; at: Token; body: Stmt[] }[] }
  | { k: 'break' }
  | { k: 'goto' | 'label'; name: string }
  | { k: 'continue' }
  | { k: 'return'; e?: Expr }
  | { k: 'empty' }
);

/** Sizes that depend on the chip. */
export interface Sizes {
  /** 2 on the small AVR chips, 4 elsewhere. */
  int: 2 | 4;
  double: 4 | 8;
  charSigned: boolean;
  /** Since version 5 of ESP-IDF a time can be before 1970, and the difference of two times below zero. */
  time?: 8;
}

export const AVR: Sizes = { int: 2, double: 4, charSigned: true };
export const WIDE: Sizes = { int: 4, double: 8, charSigned: false };

const whole = (name: string, size: Num['size'], signed: boolean): Num => ({ k: 'num', name, size, signed });

export const VOID: Type = { k: 'void' };
export const STRING: Type = { k: 'string' };
export const FLASH: Type = { k: 'string', flash: true };
export const ANY: Type = { k: 'any' };
export const BOOL = whole('bool', 1, false);
export const FLOAT: Num = { k: 'num', name: 'float', size: 4, signed: true, float: true };

/** The types that have a name without any library. */
export function basicTypes(s: Sizes): Map<string, Type> {
  const int = whole('int', s.int, true);
  const uint = whole('unsigned int', s.int, false);
  const long = whole('long', 4, true);
  const ulong = whole('unsigned long', 4, false);
  const double: Num = s.double === 4 ? { ...FLOAT, name: 'double' } : { k: 'num', name: 'double', size: 8, signed: true, float: true };
  const byte = whole('byte', 1, false);
  return new Map<string, Type>([
    ['void', VOID],
    ['va_list', { k: 'ptr', to: VOID }],
    ['bool', BOOL],
    ['boolean', BOOL],
    ['char', whole('char', 1, s.charSigned)],
    ['signed char', whole('signed char', 1, true)],
    ['int8_t', whole('int8_t', 1, true)],
    ['unsigned char', byte],
    ['byte', byte],
    ['uint8_t', byte],
    ['short', whole('short', 2, true)],
    ['int16_t', whole('short', 2, true)],
    ['unsigned short', whole('unsigned short', 2, false)],
    ['uint16_t', whole('unsigned short', 2, false)],
    ['word', whole('unsigned short', 2, false)],
    ['char16_t', whole('unsigned short', 2, false)],
    ['int', int],
    ['unsigned int', uint],
    ['size_t', s.int === 2 ? uint : whole('unsigned int', 4, false)],
    ['long', long],
    ['int32_t', long],
    ['ssize_t', int],
    ['intptr_t', int],
    ['uintptr_t', uint],
    ['ptrdiff_t', int],
    ['int_least8_t', whole('int8_t', 1, true)],
    ['uint_least8_t', byte],
    ['int_least16_t', whole('short', 2, true)],
    ['uint_least16_t', whole('unsigned short', 2, false)],
    ['int_least32_t', long],
    ['uint_least32_t', ulong],
    ['int_fast8_t', int],
    ['uint_fast8_t', uint],
    ['int_fast16_t', int],
    ['uint_fast16_t', uint],
    ['int_fast32_t', long],
    ['uint_fast32_t', ulong],
    ['intmax_t', whole('long long', 8, true)],
    ['uintmax_t', whole('unsigned long long', 8, false)],
    ['unsigned long', ulong],
    ['uint32_t', ulong],
    ['time_t', s.time ? whole('long long', 8, true) : ulong],
    ['long long', whole('long long', 8, true)],
    ['int64_t', whole('long long', 8, true)],
    ['unsigned long long', whole('unsigned long long', 8, false)],
    ['uint64_t', whole('unsigned long long', 8, false)],
    ['float', FLOAT],
    ['double', double],
    ['String', STRING],
    ['__FlashStringHelper', FLASH],
    ['auto', { k: 'auto' }],
  ]);
}

export const isNum = (t: Type): t is Num => t.k === 'num';
export const isWhole = (t: Type): t is Num => t.k === 'num' && !t.float;
export const isChar = (t: Type): boolean => t.k === 'num' && (t.name === 'char' || t.name === 'signed char' || t.name === 'int8_t');
/** A text the old way: a pointer to characters. */
export const isChars = (t: Type): boolean => (t.k === 'ptr' && isChar(t.to)) || (t.k === 'array' && isChar(t.of));
export const isText = (t: Type): boolean => t.k === 'string' || isChars(t);

export function sameType(a: Type, b: Type): boolean {
  if (a.k !== b.k) return false;
  if (a.k === 'num' && b.k === 'num') return a.size === b.size && a.signed === b.signed && !!a.float === !!b.float && (a.name === 'bool') === (b.name === 'bool') && isChar(a) === isChar(b) && a.own === b.own;
  if (a.k === 'struct' || a.k === 'lib') return a.name === (b as Struct | Lib).name;
  if (a.k === 'ptr' || a.k === 'ref') return sameType(a.to, (b as { to: Type }).to);
  if (a.k === 'array' && b.k === 'array') return a.n === b.n && sameType(a.of, b.of);
  if (a.k === 'fn' && b.k === 'fn') return a.open === b.open;
  return true;
}

export function sizeOf(t: Type, s: Sizes): number {
  if (t.k === 'num') return t.size;
  if (t.k === 'array') return t.n * sizeOf(t.of, s);
  if (t.k === 'struct') return placed(t, s).size;
  if (t.k === 'string') return t.flash ? s.int : s.int === 2 ? 6 : 16;
  if (t.k === 'void') return 1;
  return s.int;
}

/** A list without a length at the end of a struct, `uint8_t data[];`. `at`: where it starts, `each`: the bytes of an item. */
export function tailOf(t: Type, s: Sizes): { of: Type; at: number; each: number } | undefined {
  const last = t.k === 'struct' && !t.union ? t.fields.at(-1)?.type : undefined;
  return last?.k === 'array' && !last.n && !last.hole ? { of: last.of, at: placed(t as Struct, s).spots.at(-1)!.at, each: sizeOf(last.of, s) } : undefined;
}

/** Where the fields of a struct lie, and how many bytes it takes. `bit`: the first bit of a field that has only a few. */
export function placed(t: Struct, s: Sizes): { spots: { at: number; bit: number }[]; size: number } {
  // The small chips pack fields without gaps, the others start each one at a multiple of its size.
  let [now, end, most] = [0, 0, 1];
  const spots = t.fields.map(({ type }) => {
    const align = s.int === 2 || t.packed ? 1 : alignOf(type, s);
    most = Math.max(most, align);
    if (t.union) now = 0;
    const unit = sizeOf(type, s) * 8;
    if (isNum(type) && type.bits !== undefined) {
      // Bits share a number of their type as long as all of them fit into it.
      if (!type.bits || now % unit + type.bits > unit) now = Math.ceil(now / unit) * unit;
      const spot = { at: (Math.floor(now / unit) * unit) / 8, bit: now % unit };
      now += type.bits;
      end = Math.max(end, now);
      return spot;
    }
    now = Math.ceil(now / 8 / align) * align * 8;
    const spot = { at: now / 8, bit: 0 };
    now += unit;
    end = Math.max(end, now);
    return spot;
  });
  return { spots, size: Math.max(1, Math.ceil(Math.ceil(end / 8) / most) * most) };
}

function alignOf(t: Type, s: Sizes): number {
  if (t.k === 'array') return alignOf(t.of, s);
  if (t.k === 'struct') return t.packed ? 1 : Math.max(1, ...t.fields.map((f) => alignOf(f.type, s)));
  if (t.k === 'string') return 4;
  return sizeOf(t, s);
}

const seen = new WeakMap<Fn, number>();
let last = 0;
/** A lambda has no name, so each one gets a number. */
function numberOf(fn: Fn): number {
  let n = seen.get(fn);
  if (n === undefined) seen.set(fn, (n = ++last));
  return n;
}

/** The name of a type as it is written in a program. */
export function typeName(t: Type): string {
  if (t.k === 'num') return t.own ?? t.name;
  if (t.k === 'struct' || t.k === 'lib') return t.name;
  if (t.k === 'string') return t.flash ? '__FlashStringHelper*' : 'String';
  if (t.k === 'ptr') return `${typeName(t.to)}*`;
  if (t.k === 'ref') return `${typeName(t.to)}&`;
  if (t.k === 'array') return `${typeName(t.of)}[${t.n}]`;
  if (t.k === 'fn' && t.open) return `[${numberOf(t.open)}]`;
  if (t.k === 'fn') return `${typeName(t.ret)}(${t.params.map(typeName).join(', ')})`;
  if (t.k === 'hole') return t.name;
  return t.k;
}

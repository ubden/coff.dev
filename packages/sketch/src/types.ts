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
}

export interface Field {
  name: string;
  type: Type;
  init?: Expr;
}

/** A struct or class of the program. Its values are lists of fields. */
export interface Struct {
  k: 'struct';
  name: string;
  fields: Field[];
  methods: Fn[];
  makers: Fn[];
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
  | { k: 'string' }
  | { k: 'ptr'; to: Type }
  | { k: 'array'; of: Type; n: number }
  | { k: 'ref'; to: Type }
  | { k: 'fn'; ret: Type; params: Type[] }
  /** Only for functions of the libraries: takes anything, and gets to know its type. */
  | { k: 'any' }
  /** Taken from the value behind it. */
  | { k: 'auto' };

export interface Param {
  name: string;
  type: Type;
  init?: Expr;
  at: Token;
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
  /** Starting values of the fields: `Blinker(int p) : pin(p) {}`. */
  starts?: { name: string; args: Expr[]; at: Token }[];
}

export type Expr = { at: Token } & (
  | { k: 'num'; value: number; type: Num }
  | { k: 'text'; bytes: string }
  | { k: 'null' }
  | { k: 'this' }
  | { k: 'name'; name: string }
  | { k: 'unary'; op: string; of: Expr }
  /** x++ and x--. */
  | { k: 'post'; op: '++' | '--'; of: Expr }
  | { k: 'binary'; op: string; a: Expr; b: Expr }
  /** `op` is empty for a plain =. */
  | { k: 'assign'; op: string; to: Expr; from: Expr }
  | { k: 'choose'; test: Expr; yes: Expr; no: Expr }
  | { k: 'call'; of: Expr; args: Expr[] }
  | { k: 'member'; of: Expr; name: string; arrow: boolean }
  | { k: 'index'; of: Expr; i: Expr }
  | { k: 'cast'; to: Type; args: Expr[] }
  | { k: 'size'; type?: Type; of?: Expr }
  | { k: 'list'; items: Expr[] }
  | { k: 'lambda'; fn: Fn }
  | { k: 'make'; type: Type; n?: Expr; args: Expr[] }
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
  /** It lies in the memory that stays awake while the chip sleeps: `RTC_DATA_ATTR int starts;`. */
  stays?: boolean;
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
  | { k: 'switch'; of: Expr; cases: { test?: Expr; at: Token; body: Stmt[] }[] }
  | { k: 'break' }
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
}

export const AVR: Sizes = { int: 2, double: 4, charSigned: true };
export const WIDE: Sizes = { int: 4, double: 8, charSigned: false };

const whole = (name: string, size: Num['size'], signed: boolean): Num => ({ k: 'num', name, size, signed });

export const VOID: Type = { k: 'void' };
export const STRING: Type = { k: 'string' };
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
    ['unsigned long', ulong],
    ['uint32_t', ulong],
    ['time_t', ulong],
    ['long long', whole('long long', 8, true)],
    ['int64_t', whole('long long', 8, true)],
    ['unsigned long long', whole('unsigned long long', 8, false)],
    ['uint64_t', whole('unsigned long long', 8, false)],
    ['float', FLOAT],
    ['double', double],
    ['String', STRING],
    ['any', ANY],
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
  return true;
}

export function sizeOf(t: Type, s: Sizes): number {
  if (t.k === 'num') return t.size;
  if (t.k === 'array') return t.n * sizeOf(t.of, s);
  if (t.k === 'struct') {
    // The small chips pack fields without gaps, the others start each one at a multiple of its size.
    let [at, most] = [0, 1];
    for (const f of t.fields) {
      const align = s.int === 2 ? 1 : alignOf(f.type, s);
      most = Math.max(most, align);
      at = Math.ceil(at / align) * align + sizeOf(f.type, s);
    }
    return Math.max(1, Math.ceil(at / most) * most);
  }
  if (t.k === 'string') return s.int === 2 ? 6 : 16;
  if (t.k === 'void') return 1;
  return s.int;
}

function alignOf(t: Type, s: Sizes): number {
  if (t.k === 'array') return alignOf(t.of, s);
  if (t.k === 'struct') return Math.max(1, ...t.fields.map((f) => alignOf(f.type, s)));
  if (t.k === 'string') return 4;
  return sizeOf(t, s);
}

/** The name of a type as it is written in a program. */
export function typeName(t: Type): string {
  if (t.k === 'num') return t.own ?? t.name;
  if (t.k === 'struct' || t.k === 'lib') return t.name;
  if (t.k === 'string') return 'String';
  if (t.k === 'ptr') return `${typeName(t.to)}*`;
  if (t.k === 'ref') return `${typeName(t.to)}&`;
  if (t.k === 'array') return `${typeName(t.of)}[${t.n}]`;
  if (t.k === 'fn') return `${typeName(t.ret)}(${t.params.map(typeName).join(', ')})`;
  return t.k;
}

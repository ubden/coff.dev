import type { Chip, Machine, Native } from './machine.ts';
import { ANY, FLASH, STRING, type Type } from './types.ts';

/** Functions by how they are written: `int analogRead(uint8_t pin)`. */
export type Functions = Record<string, Native>;

export interface LibClass {
  /** By their values: `(uint8_t clk, uint8_t dio)`. */
  make: Functions;
  /** Among them operators: `DateTime operator+(TimeSpan span)`. */
  methods: Functions;
  /** Values that a program reads without brackets: `uint16_t command`. They cannot be set. */
  fields?: Record<string, (self: never, m: Machine) => unknown>;
  /** More general classes of the same library: where one of them is asked for, an object of this one will do. */
  is?: readonly string[];
  /** Programs build classes of their own on it. Nothing of the library calls a function that such a class writes anew. */
  base?: true;
}

/** What a header brings. */
export interface Library {
  functions?: Functions;
  classes?: Record<string, LibClass>;
  /** Methods for every class that prints, whichever header brings the class. `print`: what its `print(any value)` does. */
  printing?: (print: Native) => Functions;
  /** Numbers with a name. The type is int unless it is given. */
  constants?: Record<string, number | [type: string, value: number]>;
  /** Objects that exist without being declared, such as Serial. `cls` is a class of a library or a struct from `code`. */
  objects?: Record<string, [cls: string, make: () => unknown]>;
  /** Structs and small functions in C++. In native functions a struct is the list of its fields. */
  code?: string;
  /** Second names of fields, for each struct from `code`: `{ CRGB: { red: 'r' } }`. */
  aliases?: Record<string, Record<string, string>>;
  /** Numbers that lie inside of the chip, under a name: its registers. Each function gets this name. */
  registers?: { types: Record<string, string>; read: Native; write: Native; at: Native };
  /** What the header includes itself. */
  needs?: string[];
  /** Boards that have no such library, and the one they use in its place. */
  instead?: Partial<Record<Chip['family'], string>>;
  /** The same for single boards, by a macro of theirs. It comes before the family. The own name of the header: this board has it. */
  insteadOn?: Record<string, string>;
  /** Why a board cannot use it, by the macros of the board. `before`: the headers that stand above it. */
  lacks?: (macros: Record<string, string>, before?: ReadonlySet<string>) => { tr: string; en: string } | undefined;
  /** The names that come from it. With `lacks`, a program that uses none of them may include it all the same. */
  mine?: RegExp;
  /** For the core of a board: names that bring a header along, because `Arduino.h` includes it there. */
  homes?: Record<string, string>;
}

export interface Signature {
  name: string;
  ret: Type;
  params: { name: string; type: Type; init?: number | string }[];
  /** Takes as many more values as one likes. */
  open?: boolean;
  native: Native;
  /** As it is shown to people. */
  text: string;
}

/** The header that a board uses in place of this one. Undefined: it has this one. */
export function standIn(name: string, lib: Library, family: Chip['family'] | undefined, macros: Record<string, string> = {}): string | undefined {
  const own = Object.entries(lib.insteadOn ?? {}).find(([macro]) => macro in macros)?.[1];
  return own === name ? undefined : (own ?? (family && lib.instead?.[family]));
}

/** Reads how a function is written. */
export function signature(text: string, native: Native, types: ReadonlyMap<string, Type>): Signature {
  const m = /^(.*?)((?:\w+::)?\w+|operator[^\w\s(]+)?\s*\((.*)\)$/.exec(text)!;
  const params: Signature['params'] = [];
  let open = false;
  for (const part of m[3] ? m[3].split(/,\s*/) : []) {
    if (part === '...') {
      open = true;
      continue;
    }
    const p = /^(.*?)\s*(\w+)(?:\s*=\s*(.+))?$/.exec(part)!;
    const init = p[3] === undefined ? undefined : /^"/.test(p[3]) ? p[3].slice(1, -1) : p[3] === 'true' ? 1 : p[3] === 'false' ? 0 : Number(p[3]);
    if (Number.isNaN(init)) throw new Error(`a library has the unknown default value in "${text}"`);
    params.push({ name: p[2]!, type: typeOf(p[1]!, types), ...(init !== undefined && { init }) });
  }
  return { name: m[2] ?? '', ret: /^F(PSTR)?$/.test(m[2] ?? '') ? FLASH : m[1]?.trim() ? typeOf(m[1].trim(), types) : { k: 'void' }, params, ...(open && { open }), native, text };
}

/** The type with this name, for example `const uint8_t*`. */
export function typeOf(text: string, types: ReadonlyMap<string, Type>): Type {
  const m = /^(?:const\s+)?([\w ]+?)\s*([*&]*)$/.exec(text)!;
  if (m[1] === 'text') return STRING;
  if (m[1] === 'function') return { k: 'fn', ret: { k: 'auto' }, params: [] };
  if (m[1] === 'any') return ANY;
  let type = types.get(m[1]!);
  if (!type) throw new Error(`a library uses the unknown type "${text}"`);
  for (const s of m[2]!) type = s === '*' ? { k: 'ptr', to: type } : { k: 'ref', to: type };
  return type;
}

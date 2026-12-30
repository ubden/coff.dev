import type { Native } from './machine.ts';
import { STRING, type Type } from './types.ts';

/** Functions by how they are written: `int analogRead(uint8_t pin)`. */
export type Functions = Record<string, Native>;

export interface LibClass {
  /** By their values: `(uint8_t clk, uint8_t dio)`. */
  make: Functions;
  methods: Functions;
}

/** What a header brings. */
export interface Library {
  functions?: Functions;
  classes?: Record<string, LibClass>;
  /** Numbers with a name. The type is int unless it is given. */
  constants?: Record<string, number | [type: string, value: number]>;
  /** Objects that exist without being declared, such as Serial. */
  objects?: Record<string, [cls: string, make: () => unknown]>;
  /** What the header includes itself. */
  needs?: string[];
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

/** Reads how a function is written. */
export function signature(text: string, native: Native, types: ReadonlyMap<string, Type>): Signature {
  const m = /^(.*?)(\w+)?\s*\((.*)\)$/.exec(text)!;
  const params: Signature['params'] = [];
  let open = false;
  for (const part of m[3] ? m[3].split(/,\s*/) : []) {
    if (part === '...') {
      open = true;
      continue;
    }
    const p = /^(.*?)\s*(\w+)(?:\s*=\s*(.+))?$/.exec(part)!;
    const init = p[3] === undefined ? undefined : /^"/.test(p[3]) ? p[3].slice(1, -1) : Number(p[3]);
    params.push({ name: p[2]!, type: typeOf(p[1]!, types), ...(init !== undefined && { init }) });
  }
  return { name: m[2] ?? '', ret: m[1]?.trim() ? typeOf(m[1].trim(), types) : { k: 'void' }, params, ...(open && { open }), native, text };
}

function typeOf(text: string, types: ReadonlyMap<string, Type>): Type {
  const m = /^(?:const\s+)?([\w ]+?)\s*([*&]*)$/.exec(text)!;
  if (m[1] === 'text') return STRING;
  if (m[1] === 'function') return { k: 'fn', ret: { k: 'auto' }, params: [] };
  let type = types.get(m[1]!);
  if (!type) throw new Error(`a library uses the unknown type "${text}"`);
  for (const s of m[2]!) type = s === '*' ? { k: 'ptr', to: type } : { k: 'ref', to: type };
  return type;
}

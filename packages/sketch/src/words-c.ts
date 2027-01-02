import type { Word } from './words.ts';

/** What a library that is written in C brings: functions, and structs with the fields that a program fills in. */

export interface PlainC {
  functions: [name: string, way: string][];
  /** The fields of each struct. A struct without a name of its own stands under `outer.field`. */
  structs: Map<string, Map<string, Word>>;
}

/** What begins or ends with a line is only for the library itself. */
export const inner = (name: string): boolean => /^_|_$/.test(name);

/** The end of a block that opens here. */
function endOf(code: string, open: number): number {
  let deep = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === '{') deep++;
    else if (code[i] === '}' && --deep === 0) return i;
  }
  return code.length;
}

/** Everything in the brackets of a struct. Blocks inside without a name bring their fields to the struct around them. */
function fieldsOf(body: string, name: string, into: PlainC['structs']): Map<string, Word> {
  const fields = new Map<string, Word>();
  const add = (field: string, type: string) => void (inner(field) || fields.set(field, { name: field, kind: 'constant', ways: [`${type} ${field}`] }));
  for (let i = 0; i < body.length; ) {
    const block = /^\s*(?:struct|union)(?:\s+\w+)?\s*\{/.exec(body.slice(i));
    if (block) {
      const open = i + block[0].length - 1;
      const close = endOf(body, open);
      const named = /^\}\s*(\w*)[^;]*;?/.exec(body.slice(close))!;
      const of = named[1] ? `${name}.${named[1]}` : name;
      const inside = fieldsOf(body.slice(open + 1, close), of, into);
      if (named[1]) add(named[1], of);
      else for (const [k, w] of inside) fields.set(k, w);
      i = close + Math.max(1, named[0].length);
      continue;
    }
    const end = body.indexOf(';', i);
    if (end < 0) break;
    const row = body.slice(i, end).replace(/\s*:\s*\d+\s*$/, '').trim();
    const call = /^(.+?)\(\s*\*\s*(\w+)\s*\)/.exec(row);
    const [first, ...more] = (call ? `${call[1]}(*) ${call[2]}` : row).split(',');
    const plain = /^([\s\S]+?[\s*)])(\w+)(?:\[[^\]]*\])*$/.exec(first!.replace(/\s*=.*$/, '').trim());
    if (plain) {
      const type = plain[1]!.trim();
      add(plain[2]!, type);
      if (!call) for (const m of more) add(/\w+/.exec(m)?.[0] ?? '_', type);
    }
    i = end + 1;
  }
  into.set(name, fields);
  return fields;
}

const KNOWN = new Map<string, PlainC>();

export function plainC(code: string): PlainC {
  const known = KNOWN.get(code);
  if (known) return known;
  const all: PlainC = { functions: [], structs: new Map() };
  KNOWN.set(code, all);
  for (const m of code.matchAll(/^(?:typedef )?struct(?: (\w+))? ?\{/gm)) {
    const open = m.index + m[0].length - 1;
    const close = endOf(code, open);
    const name = m[1] ?? /^\}\s*(\w+)/.exec(code.slice(close))?.[1];
    if (name) fieldsOf(code.slice(open + 1, close).replace(/\/\/[^\n]*|^[^\S\n]*#[^\n]*/gm, ''), name, all.structs);
  }
  // Another name for the same struct.
  for (const [, from, to] of code.matchAll(/\btypedef (?:struct )?(\w+) (\w+);/g)) if (all.structs.has(from!)) all.structs.set(to!, all.structs.get(from!)!);
  for (const [, type, name, takes] of code.matchAll(/^(?!static\b|typedef\b|struct\b|class\b|template\b|else\b|return\b)([a-z]\w*(?: \w+)*[ *]+)(\w+)\(([^()\n]*(?:\([^()\n]*\)[^()\n]*)*)\)\s*\{/gm))
    if (!inner(name!)) all.functions.push([name!, `${type}${name}(${takes})`]);
  return all;
}

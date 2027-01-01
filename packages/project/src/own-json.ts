import type { Text } from '@coff/catalog';

/** A mistake in a file of a chip, and where it stands. Lines and columns count from 1. */
export interface Mistake {
  line: number;
  col: number;
  length: number;
  text: Text;
  /** It works like this too. */
  note?: true;
}

/** The line and the column of a place in a text. */
export function spotIn(text: string, at: number): { line: number; col: number } {
  const before = text.slice(0, at).split('\n');
  return { line: before.length, col: before.at(-1)!.length + 1 };
}

const DEEP = 20;

class Broken extends Error {
  readonly at: number;
  readonly words: Text;
  constructor(at: number, tr: string, en: string) {
    super(en);
    this.at = at;
    this.words = { tr, en };
  }
}

/** A value and where it and everything in it stands: `look.sides.left.0`. */
export interface Read {
  value: unknown;
  at(path: string): { line: number; col: number; length: number };
}

/** Reads JSON like `JSON.parse`, but remembers where everything stands, so that a mistake can be shown at its line. */
export function readJson(text: string): Read | Mistake {
  const spots = new Map<string, [from: number, to: number]>();
  let i = 0;
  const space = () => {
    while (i < text.length && ' \t\r\n\ufeff'.includes(text[i]!)) i++;
  };
  const words = (): string => {
    const m = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;
    m.lastIndex = i;
    const found = m.exec(text)?.[0];
    if (found === undefined) throw new Broken(i, 'Bu metin kapanmıyor. Sonuna " koy.', 'This text does not end. Put a " behind it.');
    i += found.length;
    return JSON.parse(found) as string;
  };
  const value = (path: string, deep: number): unknown => {
    if (deep > DEEP) throw new Broken(i, 'Burada çok fazla parantez iç içe.', 'Too many brackets inside of each other.');
    space();
    const from = i;
    const got = inside(path, deep);
    spots.set(path, [from, i]);
    return got;
  };
  const inside = (path: string, deep: number): unknown => {
    const c = text[i];
    if (c === '"') return words();
    if (c === '{' || c === '[') {
      const list = c === '[';
      const end = list ? ']' : '}';
      const opened = i;
      const out: unknown[] = [];
      const fields: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
      i++;
      for (let n = 0; ; n++) {
        space();
        if (text[i] === end && !n) break;
        if (i >= text.length) throw new Broken(opened, `Bu parantez kapanmıyor. Sonuna ${end} koy.`, `This bracket is never closed. Put a ${end} at its end.`);
        if (text[i] === end) throw new Broken(i, 'Son öğeden sonra virgül olmaz. Virgülü sil.', 'There is no comma behind the last one. Take it away.');
        if (list) out.push(value(`${path}${path && '.'}${n}`, deep + 1));
        else {
          if (text[i] !== '"') throw new Broken(i, 'Burada tırnak içinde bir ad bekleniyor, örneğin "name".', 'A name in quotes belongs here, for example "name".');
          const key = words();
          space();
          if (text[i] !== ':') throw new Broken(i, `"${key}" adından sonra iki nokta (:) olmalı.`, `A colon (:) belongs behind "${key}".`);
          i++;
          fields[key] = value(`${path}${path && '.'}${key}`, deep + 1);
        }
        space();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === end) break;
        if (i >= text.length) throw new Broken(opened, `Bu parantez kapanmıyor. Sonuna ${end} koy.`, `This bracket is never closed. Put a ${end} at its end.`);
        throw new Broken(i, 'Burada virgül eksik.', 'A comma is missing here.');
      }
      i++;
      return list ? out : fields;
    }
    const m = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][-+]?\d+)?|true|false|null/y;
    m.lastIndex = i;
    const found = m.exec(text)?.[0];
    if (found === undefined) throw new Broken(i, 'Burada bir değer bekleniyor: tırnak içinde bir metin, bir sayı, true ya da false.', 'A value belongs here: a text in quotes, a number, true or false.');
    i += found.length;
    return JSON.parse(found);
  };
  try {
    const got = value('', 0);
    space();
    if (i < text.length) throw new Broken(i, 'Son parantezden sonra bir şey daha yazıyor.', 'Something else stands behind the last bracket.');
    return {
      value: got,
      at: (path) => {
        // What is missing is shown at the thing in which it is missing.
        let name = path;
        while (!spots.has(name) && name) name = name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : '';
        const [from, to] = spots.get(name)!;
        const end = text.indexOf('\n', from);
        return { ...spotIn(text, from), length: Math.max(1, Math.min(to, end < 0 ? text.length : end) - from) };
      },
    };
  } catch (e) {
    if (!(e instanceof Broken)) throw e;
    return { ...spotIn(text, Math.min(e.at, text.length)), length: 1, text: e.words };
  }
}

/** Writes a description the way people do: what is short stays in one line. */
export function writeJson(value: unknown, indent = ''): string {
  const line = (v: unknown): string => {
    if (Array.isArray(v)) return `[${v.map(line).join(', ')}]`;
    if (typeof v !== 'object' || v === null) return JSON.stringify(v);
    const all = Object.entries(v).filter(([, x]) => x !== undefined);
    return all.length ? `{ ${all.map(([k, x]) => `${JSON.stringify(k)}: ${line(x)}`).join(', ')} }` : '{}';
  };
  const short = line(value);
  if (typeof value !== 'object' || value === null || (indent && indent.length + short.length <= 110)) return short;
  const deeper = `${indent}  `;
  const rows = Array.isArray(value) ? value.map((v) => writeJson(v, deeper)) : Object.entries(value).flatMap(([k, v]) => (v === undefined ? [] : [`${JSON.stringify(k)}: ${writeJson(v, deeper)}`]));
  const [open, close] = Array.isArray(value) ? '[]' : '{}';
  return rows.length ? `${open}\n${rows.map((r) => deeper + r).join(',\n')}\n${indent}${close}` : `${open}${close}`;
}

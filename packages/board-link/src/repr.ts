/** Reads what `repr()` of Python makes out of a text, bytes, a number or nothing. That is how a board tells its values, because every board can do it. */
export type Said = string | Uint8Array | number | null;

const SHORT: Readonly<Record<string, number>> = { n: 10, r: 13, t: 9, '\\': 92, "'": 39, '"': 34, a: 7, b: 8, f: 12, v: 11, 0: 0 };

/** Undefined: this is none of them. */
export function readRepr(words: string): Said | undefined {
  const text = words.trim();
  if (text === 'None') return null;
  if (/^-?\d+$/.test(text)) return Number(text);
  const [, letter, quote, inside] = /^(b?)(['"])([^]*)\2$/.exec(text) ?? [];
  if (inside === undefined || !quote) return undefined;
  const out: number[] = [];
  const letters = Array.from(inside);
  for (let i = 0; i < letters.length; i++) {
    const c = letters[i]!;
    if (c !== '\\') {
      out.push(c.codePointAt(0)!);
      continue;
    }
    const next = letters[++i] ?? '';
    const digits = { x: 2, u: 4, U: 8 }[next];
    if (digits) {
      const n = Number.parseInt(letters.slice(i + 1, i + 1 + digits).join(''), 16);
      if (Number.isNaN(n)) return undefined;
      out.push(n);
      i += digits;
    } else if (next in SHORT) out.push(SHORT[next]!);
    else return undefined;
  }
  if (letter) return out.every((n) => n < 256) ? Uint8Array.from(out) : undefined;
  return out.map((n) => (n <= 0x10ffff ? String.fromCodePoint(n) : '')).join('');
}

/** Text as Python reads it, with plain signs only. */
export function textFor(words: string): string {
  let out = '';
  for (const c of words) {
    const n = c.codePointAt(0)!;
    out += n === 39 || n === 92 ? `\\${c}` : n >= 32 && n < 127 ? c : n < 256 ? `\\x${n.toString(16).padStart(2, '0')}` : n < 65536 ? `\\u${n.toString(16).padStart(4, '0')}` : `\\U${n.toString(16).padStart(8, '0')}`;
  }
  return `'${out}'`;
}
export function bytesFor(data: Uint8Array): string {
  let out = '';
  for (const n of data) out += n === 39 || n === 92 ? `\\${String.fromCharCode(n)}` : n >= 32 && n < 127 ? String.fromCharCode(n) : n === 10 ? '\\n' : `\\x${n.toString(16).padStart(2, '0')}`;
  return `b'${out}'`;
}

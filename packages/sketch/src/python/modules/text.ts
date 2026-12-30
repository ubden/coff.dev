import { call, type Steps } from '../later.ts';
import { data, decode, int, kind, register, room, text } from '../native.ts';
import { fit } from '../operate.ts';
import type { Runner } from '../runner.ts';
import { floatText, repr } from '../show.ts';
import { unhex } from '../types.ts';
import { bare, Bytes, Dict, Float, hinted, Instance, raise, small, Tuple, VALUE_ERROR, type Value } from '../value.ts';
import { Finder, type Hit, type State } from './pattern.ts';

/** Modules that turn values into texts or bytes and back: json, struct, re, binascii. */

// ---- json

const ESCAPE: Record<string, string> = { '"': '\\"', '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t' };
function write(v: Value, comma: string, colon: string, depth = 0): string {
  v = bare(v);
  if (depth > 50) raise(VALUE_ERROR, 'nested too deep');
  const go = (x: Value) => write(x, comma, colon, depth + 1);
  if (v === null) return 'null';
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'string') return `"${v.replace(/["\\\x00-\x1f]/g, (c) => ESCAPE[c] ?? `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}"`;
  if (Array.isArray(v)) return `[${v.map(go).join(comma)}]`;
  if (v instanceof Tuple) return `[${v.items.map(go).join(comma)}]`;
  if (v instanceof Dict) return `{${[...v.map.values()].map(([k, x]) => (typeof k === 'string' ? go(k) : `"${repr(k)}"`) + colon + go(x)).join(comma)}}`;
  return v instanceof Float ? floatText(v.v) : repr(v);
}
const dumps = (m: Runner, v: Value, separators: Value): string => {
  const [comma, colon] = separators === null ? [', ', ': '] : ((m.items(separators) ?? []).map(text) as [string, string]);
  const s = write(v, comma, colon);
  m.took(s.length * 2);
  return m.text(s);
};

function read(m: Runner, s: string): Value {
  let i = 0;
  const wrong = (): never => raise(VALUE_ERROR, 'syntax error in JSON');
  const blank = () => {
    while (i < s.length && ' \t\r\n'.includes(s[i]!)) i++;
  };
  const value = (): Value => {
    blank();
    const c = s[i];
    if (c === '{') {
      const d = new Dict();
      i++;
      for (blank(); s[i] !== '}'; blank()) {
        if (d.size && s[i++] !== ',') wrong();
        blank();
        if (s[i] !== '"') wrong();
        const key = value();
        blank();
        if (s[i++] !== ':') wrong();
        d.set(key, value());
      }
      i++;
      return d;
    }
    if (c === '[') {
      const list: Value[] = [];
      i++;
      for (blank(); s[i] !== ']'; blank()) {
        if (list.length && s[i++] !== ',') wrong();
        list.push(value());
      }
      i++;
      return list;
    }
    const m2 = /"((?:[^"\\]|\\[\s\S])*)"|true|false|null|-?\d+(\.\d+)?([eE][+-]?\d+)?/y;
    m2.lastIndex = i;
    const t = m2.exec(s);
    if (!t) return wrong();
    i += t[0].length;
    if (t[0] === 'true' || t[0] === 'false') return t[0] === 'true';
    if (t[0] === 'null') return null;
    if (t[1] !== undefined) return t[1].replace(/\\(u([\da-fA-F]{4})|[\s\S])/g, (_, e: string, hex?: string) => (hex ? String.fromCharCode(parseInt(hex, 16)) : ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' }[e] ?? e)));
    return t[2] || t[3] ? new Float(Number(t[0])) : small(BigInt(t[0]));
  };
  m.took(s.length * 2);
  m.take(s.length);
  if (!s) hinted(VALUE_ERROR, 'Boş bir metin JSON olamaz. Bir dosyadan geldiyse: yazdıktan sonra dosya close() ile kapatılmadıkça içi boş kalır.', 'An empty text is no JSON. If it comes from a file: the file stays empty until it is closed with close() after writing.', 'syntax error in JSON');
  const v = value();
  blank();
  return i < s.length ? wrong() : v;
}

register('json ujson', {
  'dumps(object, separators=None)': (m: Runner, v: Value, sep: Value) => dumps(m, v, sep),
  'loads(text, /)': (m: Runner, v: Value) => read(m, typeof v === 'string' ? v : decode(data(v))),
  *'dump(object, stream, separators=None)'(m: Runner, v: Value, file: Value, sep: Value): Steps {
    yield* call(m.attr(file, 'write'), dumps(m, v, sep));
    return null;
  },
  *'load(stream, /)'(m: Runner, file: Value): Steps {
    const v = yield* call(m.attr(file, 'read'));
    return read(m, typeof v === 'string' ? v : decode(data(v)));
  },
});

// ---- struct

const SIZE: Record<string, number> = { x: 1, c: 1, b: 1, B: 1, h: 2, H: 2, i: 4, I: 4, l: 4, L: 4, q: 8, Q: 8, f: 4, d: 8, P: 4 };
interface Piece {
  code: string;
  /** For `s` the number of bytes, else 1. */
  size: number;
  at: number;
}
/** Reads `<hhB` into places. */
function plan(form: string): { pieces: Piece[]; size: number; little: boolean } {
  const m = /^([@=<>!]?)(.*)$/s.exec(form.replace(/\s/g, ''))!;
  const aligned = !m[1] || m[1] === '@';
  const pieces: Piece[] = [];
  let at = 0;
  let rest = m[2]!;
  while (rest) {
    const p = /^(\d*)([a-zA-Z])/.exec(rest) ?? raise(VALUE_ERROR, 'bad typecode');
    rest = rest.slice(p[0].length);
    const [count, code] = [p[1] === '' ? 1 : Number(p[1]), p[2]!];
    if (code === 's') {
      pieces.push({ code, size: count, at });
      at += count;
      continue;
    }
    const size = SIZE[code] ?? raise(VALUE_ERROR, 'bad typecode');
    for (let n = 0; n < count; n++) {
      if (aligned) at = Math.ceil(at / size) * size;
      if (code !== 'x') pieces.push({ code, size, at });
      at += size;
    }
  }
  return { pieces, size: at, little: m[1] !== '>' && m[1] !== '!' };
}
const SET: Record<string, (d: DataView, at: number, v: never, little: boolean) => void> = {
  b: (d, at, v) => d.setInt8(at, v), B: (d, at, v) => d.setUint8(at, v), h: (d, at, v, l) => d.setInt16(at, v, l), H: (d, at, v, l) => d.setUint16(at, v, l), i: (d, at, v, l) => d.setInt32(at, v, l), I: (d, at, v, l) => d.setUint32(at, v, l),
  l: (d, at, v, l) => d.setInt32(at, v, l), L: (d, at, v, l) => d.setUint32(at, v, l), P: (d, at, v, l) => d.setUint32(at, v, l), q: (d, at, v, l) => d.setBigInt64(at, v, l), Q: (d, at, v, l) => d.setBigUint64(at, v, l), f: (d, at, v, l) => d.setFloat32(at, v, l), d: (d, at, v, l) => d.setFloat64(at, v, l),
};
const GET: Record<string, (d: DataView, at: number, little: boolean) => Value> = {
  b: (d, at) => d.getInt8(at), B: (d, at) => d.getUint8(at), h: (d, at, l) => d.getInt16(at, l), H: (d, at, l) => d.getUint16(at, l), i: (d, at, l) => d.getInt32(at, l), I: (d, at, l) => d.getUint32(at, l),
  l: (d, at, l) => d.getInt32(at, l), L: (d, at, l) => d.getUint32(at, l), P: (d, at, l) => d.getUint32(at, l), q: (d, at, l) => small(d.getBigInt64(at, l)), Q: (d, at, l) => small(d.getBigUint64(at, l)), f: (d, at, l) => new Float(d.getFloat32(at, l)), d: (d, at, l) => new Float(d.getFloat64(at, l)),
};
function pack(form: string, into: Uint8Array, from: number, values: readonly Value[]): void {
  const { pieces, size, little } = plan(form);
  if (from < 0) from += into.length;
  if (from < 0 || from + size > into.length) raise(VALUE_ERROR, 'buffer too small');
  const view = new DataView(into.buffer, into.byteOffset, into.byteLength);
  // Too few or too many values are no error on the board.
  pieces.slice(0, values.length).forEach((p, i) => {
    if (p.code === 's') into.set(data(values[i]).slice(0, p.size), from + p.at);
    else if (p.code === 'c') into.set(data(values[i]).slice(0, 1), from + p.at);
    else SET[p.code]!(view, from + p.at, fit(p.code === 'q' || p.code === 'Q' || p.code === 'f' || p.code === 'd' ? p.code : 'I', values[i]) as never, little);
  });
}
function unpack(form: string, bytes: Uint8Array, from: number): Tuple {
  const { pieces, size, little } = plan(form);
  if (from < 0) from += bytes.length;
  if (from < 0 || from + size > bytes.length) raise(VALUE_ERROR, 'buffer too small');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return new Tuple(pieces.map((p) => (p.code === 's' || p.code === 'c' ? new Bytes(bytes.slice(from + p.at, from + p.at + p.size)) : GET[p.code]!(view, from + p.at, little))));
}
register('struct ustruct', {
  'calcsize(format, /)': (_: Runner, f: Value) => plan(text(f)).size,
  'pack(format, *values)': (_: Runner, f: Value, values: Value[]) => {
    const out = new Uint8Array(plan(text(f)).size);
    pack(text(f), out, 0, values);
    return new Bytes(out);
  },
  'pack_into(format, buffer, offset, *values)': (_: Runner, f: Value, buf: Value, at: Value, values: Value[]) => pack(text(f), room(buf), int(at), values),
  'unpack(format, data, /)': (_: Runner, f: Value, v: Value) => unpack(text(f), data(v), 0),
  'unpack_from(format, data, offset=0, /)': (_: Runner, f: Value, v: Value, at: Value) => unpack(text(f), data(v), int(at)),
});

// ---- re

class Match extends Instance {
  readonly hit: Hit;
  readonly bytes: boolean;
  constructor(hit: Hit, bytes: boolean) {
    super(MATCH);
    this.hit = hit;
    this.bytes = bytes;
  }
  group(i: number): Value {
    const s = this.hit.group(i);
    return s === undefined ? null : this.bytes ? new Bytes(Uint8Array.from(s, (c) => c.charCodeAt(0))) : s;
  }
}
const MATCH = kind('match', undefined, {
  'group(*groups)': (_: Runner, self: Match, list: Value[]) => (list.length > 1 ? new Tuple(list.map((g) => self.group(int(g)))) : self.group(list.length ? int(list[0]) : 0)),
  'groups()': (_: Runner, self: Match) => new Tuple(Array.from({ length: self.hit.groups }, (_x, i) => self.group(i + 1))),
  'span(group=0, /)': (_: Runner, self: Match, g: Value) => new Tuple(self.hit.span(int(g))),
  'start(group=0, /)': (_: Runner, self: Match, g: Value) => self.hit.span(int(g))[0],
  'end(group=0, /)': (_: Runner, self: Match, g: Value) => self.hit.span(int(g))[1],
});

class Pattern extends Instance {
  readonly finder: Finder;
  constructor(finder: Finder) {
    super(PATTERN);
    this.finder = finder;
  }
  /** `here`: it has to begin at this place. */
  find(m: Runner, s: string, from: number, here: boolean, bytes = false): Match | null {
    const search: State = { text: s, marks: [], steps: 0 };
    try {
      const hit = this.finder.find(search, from, here);
      return hit ? new Match(hit, bytes) : null;
    } finally {
      m.took(20 + search.steps * 2);
    }
  }
}
const words = (v: Value): string => (typeof v === 'string' ? v : Array.from(data(v), (b) => String.fromCharCode(b)).join(''));
const searches = {
  'match(text, /)': (m: Runner, self: Pattern, s: Value) => self.find(m, words(s), 0, true, typeof s !== 'string'),
  'search(text, /)': (m: Runner, self: Pattern, s: Value) => self.find(m, words(s), 0, false, typeof s !== 'string'),
  'split(text, max_split=-1, /)': (m: Runner, self: Pattern, v: Value, most: Value) => {
    const s = words(v);
    const out: Value[] = [];
    let at = 0;
    for (let n = int(most), from = 0; n !== 0 && from <= s.length; n--) {
      const hit = self.find(m, s, from, false);
      if (!hit || hit.hit.end === hit.hit.start) break;
      out.push(s.slice(at, hit.hit.start), ...Array.from({ length: hit.hit.groups }, (_, i) => hit.group(i + 1)));
      from = at = hit.hit.end;
    }
    return [...out, s.slice(at)];
  },
  *'sub(replace, text, count=0, flags=0, /)'(m: Runner, self: Pattern, by: Value, v: Value, count: Value): Steps {
    const s = words(v);
    let [out, at] = ['', 0];
    for (let n = int(count) || -1, from = 0; n !== 0 && from <= s.length; n--) {
      const hit = self.find(m, s, from, false);
      if (!hit) break;
      const fresh = typeof by === 'string' ? by.replace(/\\(?:g<(\d+)>|(\d))/g, (_, a?: string, b?: string) => (hit.group(Number(a ?? b)) ?? '') as string) : text(yield* call(by, hit));
      out += s.slice(at, hit.hit.start) + fresh;
      at = hit.hit.end;
      from = at > hit.hit.start ? at : at + 1;
    }
    return m.text(out + s.slice(at));
  },
};
const PATTERN = kind('re', undefined, searches);
const compiled = (m: Runner, v: Value): Pattern => {
  if (v instanceof Pattern) return v;
  const known = m.keep(Pattern, () => new Map<string, Pattern>());
  const s = words(v);
  let p = known.get(s);
  if (!p) {
    known.set(s, (p = new Pattern(new Finder(s))));
    const { odd } = p.finder;
    if (odd) m.world.note('pattern', `MicroPython arama kalıbında \\${odd} yazımını bilmez, yalnız ${odd} harfini arar. Satır sonu gibi işaretler için kalıbın önündeki r kaldırılır.`, `MicroPython does not know \\${odd} in a pattern and looks for the letter ${odd}. For signs such as the end of a line, leave out the r in front of the pattern.`);
  }
  return p;
};
register('re ure', {
  'compile(pattern, flags=0, /)': compiled,
  'match(pattern, text, /)': (m: Runner, p: Value, s: Value) => searches['match(text, /)'](m, compiled(m, p), s),
  'search(pattern, text, /)': (m: Runner, p: Value, s: Value) => searches['search(text, /)'](m, compiled(m, p), s),
  'split(pattern, text, max_split=-1, /)': (m: Runner, p: Value, s: Value, n: Value) => searches['split(text, max_split=-1, /)'](m, compiled(m, p), s, n),
  *'sub(pattern, replace, text, count=0, flags=0, /)'(m: Runner, p: Value, by: Value, s: Value, n: Value): Steps {
    return yield* searches['sub(replace, text, count=0, flags=0, /)'](m, compiled(m, p), by, s, n);
  },
});

// ---- binascii

const hex = (d: Uint8Array, sep = ''): string => Array.from(d, (b) => b.toString(16).padStart(2, '0')).join(sep);
const ascii = (s: string): Bytes => new Bytes(Uint8Array.from(s, (c) => c.charCodeAt(0)));
register('binascii ubinascii', {
  'hexlify(data, sep=None, /)': (_: Runner, v: Value, sep: Value) => ascii(hex(data(v), sep === null ? '' : words(sep))),
  'unhexlify(data, /)': (_: Runner, v: Value) => new Bytes(unhex(words(v))),
  'b2a_base64(data, *, newline=True)': (m: Runner, v: Value, line: Value) => ascii(btoa(words(new Bytes(data(v)))) + (m.truth(line) ? '\n' : '')),
  'a2b_base64(data, /)': (_: Runner, v: Value) => {
    try {
      return ascii(atob(words(v).trim()));
    } catch {
      return raise(VALUE_ERROR, 'incorrect padding');
    }
  },
  'crc32(data, value=0, /)': (_: Runner, v: Value, start: Value) => {
    let c = ~int(start) >>> 0;
    for (const b of data(v)) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    }
    return ~c >>> 0;
  },
});

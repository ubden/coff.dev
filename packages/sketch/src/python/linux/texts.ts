import { call, type Steps } from '../later.ts';
import { computer, data, decode, field, int, kind, room, text, type Table } from '../native.ts';
import { compare } from '../operate.ts';
import type { Runner } from '../runner.ts';
import { repr } from '../show.ts';
import { Op } from '../code.ts';
import * as V from '../value.ts';
import { Bytes, Class, Dict, Exc, Float, INDEX_ERROR, Instance, isInt, ListIter, raise, Raised, small, Tuple, TYPE_ERROR, typeOf, VALUE_ERROR, type Value } from '../value.ts';
import { floatText } from './dialect.ts';

/** json, re, struct, string, binascii, base64 and hashlib. */

// ---- json

const SIGNS: Record<string, string> = { '"': '\\"', '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t', '\b': '\\b', '\f': '\\f' };
const hex4 = (c: string): string => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`;
const inQuotes = (s: string, plain: boolean): string => `"${s.replace(plain ? /["\\\x00-\x1f]/g : /["\\\x00-\x1f]|[^\x00-\x7f]/g, (c) => SIGNS[c] ?? hex4(c))}"`;

interface Shape {
  indent: string | undefined;
  comma: string;
  colon: string;
  plain: boolean;
  sorted: boolean;
  skip: boolean;
  strange: boolean;
  /** Turns what JSON does not know into something it knows. */
  other: Value;
}
const keyText = (k: Value): string | undefined => (typeof k === 'string' ? k : typeof k === 'boolean' ? String(k) : k === null ? 'null' : k instanceof Float ? floatText(k.v) : isInt(k) ? String(k) : undefined);

function* write(m: Runner, v: Value, how: Shape, deep: number, around: readonly Value[]): Steps<string> {
  v = V.bare(v);
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'string') return inQuotes(v, how.plain);
  if (isInt(v)) return String(v);
  if (v instanceof Float) {
    if (Number.isFinite(v.v)) return floatText(v.v);
    return how.strange ? (Number.isNaN(v.v) ? 'NaN' : v.v > 0 ? 'Infinity' : '-Infinity') : raise(VALUE_ERROR, `Out of range float values are not JSON compliant: ${floatText(v.v)}`);
  }
  if (around.includes(v)) raise(VALUE_ERROR, 'Circular reference detected');
  const inner = [...around, v];
  const line = (n: number): string => (how.indent === undefined ? '' : `\n${how.indent.repeat(n)}`);
  const list = Array.isArray(v) ? (v as Value[]) : v instanceof Tuple ? v.items : undefined;
  if (list) {
    if (!list.length) return '[]';
    const parts: string[] = [];
    for (const x of list) parts.push(yield* write(m, x, how, deep + 1, inner));
    return `[${line(deep + 1)}${parts.join(how.comma + line(deep + 1))}${line(deep)}]`;
  }
  if (v instanceof Dict) {
    let pairs = [...v.map.values()];
    if (how.sorted) pairs = pairs.sort(([a], [b]) => (compare(m, Op.LT, a, b) ? -1 : 1));
    const parts: string[] = [];
    for (const [k, x] of pairs) {
      const key = keyText(k);
      if (key === undefined) {
        if (how.skip) continue;
        raise(TYPE_ERROR, `keys must be str, int, float, bool or None, not ${typeOf(k).name}`);
      }
      parts.push(`${inQuotes(key, how.plain)}${how.colon}${yield* write(m, x, how, deep + 1, inner)}`);
    }
    return parts.length ? `{${line(deep + 1)}${parts.join(how.comma + line(deep + 1))}${line(deep)}}` : '{}';
  }
  if (how.other === null) raise(TYPE_ERROR, `Object of type ${typeOf(v).name} is not JSON serializable`);
  return yield* write(m, yield* call(how.other, v), how, deep, inner);
}
const DUMP = 'skipkeys=False, ensure_ascii=True, check_circular=True, allow_nan=True, cls=None, indent=None, separators=None, default=None, sort_keys=False';
function* dumps(m: Runner, v: Value, skip: Value, ascii: Value, nan: Value, cls: Value, indent: Value, separators: Value, other: Value, sorted: Value): Steps {
  const [comma, colon] = separators === null ? [indent === null ? ', ' : ',', ': '] : (m.items(separators)!.map(text) as [string, string]);
  const own = cls === null ? undefined : yield* call(cls);
  const s = yield* write(m, v, { indent: indent === null ? undefined : typeof indent === 'string' ? indent : ' '.repeat(int(indent)), comma: comma!, colon: colon!, plain: !m.truth(ascii), sorted: m.truth(sorted), skip: m.truth(skip), strange: m.truth(nan), other: own === undefined ? other : m.attr(own, 'default') }, 0, []);
  m.took(s.length * 0.2);
  return m.text(s);
}

const JSON_ERROR = new Class('JSONDecodeError', [VALUE_ERROR], new Map<string, Value>([['__module__', 'json.decoder']]));
const badJson = (words: string, s: string, at: number): never => {
  const before = s.slice(0, at).split('\n');
  const [line, column] = [before.length, before.at(-1)!.length + 1];
  const exc = new Exc(JSON_ERROR, [`${words}: line ${line} column ${column} (char ${at})`]);
  for (const [k, v] of Object.entries({ msg: words, doc: s, pos: at, lineno: line, colno: column })) exc.attrs.set(k, v);
  // The most frequent reasons, in words.
  if (s.trimStart()[0] === "'" || /[{,]\s*'/.test(s)) exc.hint = { tr: "JSON'da metinler çift tırnakla yazılır: {\"ad\": 1}. Tek tırnak olmaz.", en: 'JSON writes texts in double quotes: {"name": 1}. Single quotes are not allowed.' };
  else if (!s.trim()) exc.hint = { tr: 'Boş bir metin JSON olamaz.', en: 'An empty text is no JSON.' };
  throw new Raised(exc);
};
const NUMBER = /-?(?:0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/y;
function* read(m: Runner, s: string, hook: Value, floats: Value): Steps {
  let i = 0;
  const blank = (): string | undefined => {
    while (' \t\r\n'.includes(s[i] ?? 'x')) i++;
    return s[i];
  };
  const words = (from: number): string => {
    let out = '';
    for (;;) {
      const c = s[++i];
      if (c === undefined) return badJson('Unterminated string starting at', s, from);
      if (c === '"') return i++, out;
      if (c < ' ') return badJson('Invalid control character at', s, i);
      if (c !== '\\') {
        out += c;
        continue;
      }
      const e = s[++i];
      if (e === 'u') {
        const code = /^[\da-fA-F]{4}/.exec(s.slice(i + 1))?.[0];
        if (!code) return badJson('Invalid \\uXXXX escape', s, i);
        out += String.fromCharCode(parseInt(code, 16));
        i += 4;
      } else out += { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '"': '"', '\\': '\\', '/': '/' }[e ?? ''] ?? badJson('Invalid \\escape', s, i - 1);
    }
  };
  function* value(): Steps {
    const c = blank();
    const from = i;
    if (c === '"') return m.text(words(i));
    if (c === '{') {
      const d = new Dict();
      i++;
      if (blank() === '}') i++;
      else for (;;) {
        if (blank() !== '"') badJson(d.size ? (s[i] === '}' ? 'Illegal trailing comma before end of object' : 'Expecting property name enclosed in double quotes') : 'Expecting property name enclosed in double quotes', s, s[i] === '}' ? s.lastIndexOf(',', i) : i);
        const key = words(i);
        if (blank() !== ':') badJson("Expecting ':' delimiter", s, i);
        i++;
        d.set(key, yield* value());
        const next = blank();
        if (next === '}') break;
        if (next !== ',') badJson("Expecting ',' delimiter", s, i);
        i++;
      }
      if (d.size) i++;
      return hook === null ? d : yield* call(hook, d);
    }
    if (c === '[') {
      const list: Value[] = [];
      i++;
      if (blank() === ']') return i++, list;
      for (;;) {
        list.push(yield* value());
        const next = blank();
        i++;
        if (next === ']') return list;
        if (next !== ',') badJson("Expecting ',' delimiter", s, i - 1);
        if (blank() === ']') badJson('Illegal trailing comma before end of array', s, s.lastIndexOf(',', i));
      }
    }
    for (const [name, v] of [['true', true], ['false', false], ['null', null], ['NaN', new Float(NaN)], ['Infinity', new Float(Infinity)], ['-Infinity', new Float(-Infinity)]] as const) if (s.startsWith(name, i)) return (i += name.length), v;
    NUMBER.lastIndex = i;
    const n = NUMBER.exec(s) ?? badJson('Expecting value', s, from);
    i += n[0].length;
    return n[1] || n[2] ? (floats === null ? new Float(Number(n[0])) : yield* call(floats, n[0])) : small(BigInt(n[0]));
  }
  m.took(s.length * 0.2);
  if (s.startsWith('\ufeff')) badJson('Unexpected UTF-8 BOM (decode using utf-8-sig)', s, 0);
  const v = yield* value();
  if (blank() !== undefined) badJson('Extra data', s, i);
  return v;
}
const source = (v: Value): string => (typeof V.bare(v) === 'string' ? text(v) : v instanceof Bytes ? decode(v.data) : raise(TYPE_ERROR, `the JSON object must be str, bytes or bytearray, not ${typeOf(v).name}`));
const ENCODER = kind(`JSONEncoder(*, ${DUMP.replace('cls=None, ', '')})`, (_: Runner, cls: Class) => new Instance(cls), {
  __module__: 'json.encoder',
  'default(o, /)': (_: Runner, _self: Instance, v: Value) => raise(TYPE_ERROR, `Object of type ${typeOf(v).name} is not JSON serializable`),
  *'encode(o, /)'(m: Runner, self: Instance, v: Value): Steps {
    return yield* write(m, v, { indent: undefined, comma: ', ', colon: ': ', plain: false, sorted: false, skip: false, strange: true, other: m.attr(self, 'default') }, 0, []);
  },
});
computer('json', {
  JSONDecodeError: JSON_ERROR, JSONEncoder: ENCODER,
  *[`dumps(obj, *, ${DUMP})`](m: Runner, v: Value, skip: Value, ascii: Value, _circular: Value, nan: Value, cls: Value, indent: Value, separators: Value, other: Value, sorted: Value): Steps {
    return yield* dumps(m, v, skip, ascii, nan, cls, indent, separators, other, sorted);
  },
  *[`dump(obj, fp, *, ${DUMP})`](m: Runner, v: Value, file: Value, skip: Value, ascii: Value, _circular: Value, nan: Value, cls: Value, indent: Value, separators: Value, other: Value, sorted: Value): Steps {
    yield* call(m.attr(file, 'write'), yield* dumps(m, v, skip, ascii, nan, cls, indent, separators, other, sorted));
    return null;
  },
  *'loads(s, *, cls=None, object_hook=None, parse_float=None, parse_int=None)'(m: Runner, v: Value, _cls: Value, hook: Value, floats: Value): Steps {
    return yield* read(m, source(v), hook, floats);
  },
  *'load(fp, *, cls=None, object_hook=None, parse_float=None, parse_int=None)'(m: Runner, file: Value, _cls: Value, hook: Value, floats: Value): Steps {
    return yield* read(m, source(yield* call(m.attr(file, 'read'))), hook, floats);
  },
});

// ---- re, on top of the one that the browser has

const FLAGS = { A: 256, I: 2, M: 8, S: 16, U: 32, X: 64 } as const;
const RE_ERROR = new Class('PatternError', [V.EXCEPTION], new Map<string, Value>([['__module__', 're']]));
/** Turns a pattern of Python into one of JavaScript. */
function translate(p: string, flags: number): { js: string; flags: number } {
  const bad = (words: string, at: number): never => raise(RE_ERROR, `${words} at position ${at}`);
  let out = '';
  const first = /^\(\?([aiLmsux]+)\)/.exec(p);
  let i = 0;
  if (first) {
    for (const c of first[1]!) flags |= FLAGS[c.toUpperCase() as 'I'] ?? 0;
    i = first[0].length;
  }
  const verbose = (flags & FLAGS.X) !== 0;
  let open = 0;
  let inside = false;
  let start = 0;
  for (; i < p.length; i++) {
    const c = p[i]!;
    if (c === '\\') {
      const e = p[++i];
      if (e === undefined) bad('bad escape (end of pattern)', i - 1);
      if (e === 'A') out += '(?<![\\s\\S])';
      else if (e === 'Z') out += '(?![\\s\\S])';
      else if (e === 'a') out += '\\x07';
      else if (/[1-9]/.test(e!) && !inside) out += `(?:\\${e}${/\d/.test(p[i + 1] ?? '') ? p[++i] : ''})`;
      else if (/[dDwWsSnrtfv0]/.test(e!)) out += `\\${e}`;
      else if (e === 'b' || e === 'B') out += inside ? '\\x08' : `\\${e}`;
      else if (e === 'x' || e === 'u') out += `\\${e}`;
      else if (/[a-zA-Z]/.test(e!)) bad(`bad escape \\${e}`, i - 1);
      else out += /[\^$\\.*+?()[\]{}|/]/.test(e!) || (inside && e === '-') ? `\\${e}` : e;
    } else if (inside) {
      if (c === ']' && i > start) inside = false;
      out += c === '[' ? '\\[' : c === ']' && inside ? '\\]' : c;
    } else if (c === '[') {
      inside = true;
      out += c;
      if (p[i + 1] === '^') out += p[++i];
      start = i + 1;
    } else if (verbose && /\s/.test(c)) continue;
    else if (verbose && c === '#') {
      while (i < p.length && p[i] !== '\n') i++;
    } else if (p.startsWith('(?P<', i)) {
      out += '(?<';
      i += 3;
      open++;
    } else if (p.startsWith('(?P=', i)) {
      const end = p.indexOf(')', i);
      out += `\\k<${p.slice(i + 4, end)}>`;
      i = end;
    } else if (p.startsWith('(?#', i)) i = p.indexOf(')', i);
    else {
      if (c === '(') open++;
      if (c === ')' && --open < 0) bad('unbalanced parenthesis', i);
      // Without MULTILINE the end is also in front of a last new line.
      if (c === '$') out += flags & FLAGS.M ? '(?=\\n|(?![\\s\\S]))' : '(?=\\n?(?![\\s\\S]))';
      else if ((c === '{' && !/^\{(\d+(,\d*)?|,\d+)\}/.test(p.slice(i))) || (c === '}' && !/\{[\d,]+$/.test(p.slice(0, i)))) out += `\\${c}`;
      else if (c === '{' && p[i + 1] === ',') out += '{0';
      else out += c;
      if (/[*+?]/.test(c) && (!out.slice(0, -1).replace(/\((\?[:=!]|\?<[^>]*[>=!])?$/, '') || /(^|\||\()[*+?]$/.test(p.slice(0, i + 1))) && !/\(\?$/.test(p.slice(0, i + 1))) bad('nothing to repeat', i);
    }
  }
  if (inside) bad('unterminated character set', start - 1);
  if (open > 0) bad('missing ), unterminated subpattern', p.lastIndexOf('('));
  return { js: out, flags };
}
class Pattern extends Instance {
  readonly source: string;
  readonly bytes: boolean;
  readonly flags: number;
  readonly re: RegExp;
  readonly names: string[];
  readonly groups: number;
  constructor(source: string, flags: number, bytes: boolean) {
    super(PATTERN);
    const t = translate(source, flags);
    this.source = source;
    this.bytes = bytes;
    this.flags = t.flags | (bytes || t.flags & FLAGS.A ? 0 : FLAGS.U);
    try {
      this.re = new RegExp(t.js, `dgu${t.flags & FLAGS.I ? 'i' : ''}${t.flags & FLAGS.M ? 'm' : ''}${t.flags & FLAGS.S ? 's' : ''}`);
    } catch (e) {
      raise(RE_ERROR, `${(e as Error).message.replace(/^.*: /, '').toLowerCase()} at position 0`);
    }
    const all = new RegExp(`${t.js}|`, 'u').exec('')!;
    this.groups = all.length - 1;
    this.names = [...source.matchAll(/\\.|\(\?P<(\w+)>/gs)].map((x) => x[1]!).filter(Boolean);
  }
  /** `way`: at the very place, from there on, or the whole text. */
  find(m: Runner, s: string, from: number, way: 'here' | 'search' | 'all', to = s.length): Match | null {
    const words = to < s.length ? s.slice(0, to) : s;
    const re = way === 'search' ? this.re : new RegExp(way === 'all' ? `(?:${this.re.source})(?![\\s\\S])` : this.re.source, this.re.flags.replace('g', 'y'));
    re.lastIndex = Math.min(from, s.length + 1);
    m.took(1 + s.length * 0.02);
    const hit = re.exec(words);
    return hit ? new Match(this, hit, s) : null;
  }
  *each(m: Runner, s: string, from = 0): Generator<Match> {
    while (from <= s.length) {
      const hit = this.find(m, s, from, 'search');
      if (!hit) return;
      yield hit;
      const [a, b] = hit.hit.indices![0]!;
      from = b > a ? b : b + 1;
    }
  }
  give(s: string | undefined): Value {
    return s === undefined ? null : this.bytes ? new Bytes(Uint8Array.from(s, (c) => c.charCodeAt(0))) : s;
  }
}
class Match extends Instance {
  readonly of: Pattern;
  readonly hit: RegExpExecArray;
  readonly text: string;
  constructor(of: Pattern, hit: RegExpExecArray, s: string) {
    super(MATCH);
    this.of = of;
    this.hit = hit;
    this.text = s;
  }
  place(g: Value): string | number {
    if (typeof g === 'string') return this.of.names.includes(g) ? g : raise(INDEX_ERROR, 'no such group');
    const n = int(g);
    return n >= 0 && n <= this.of.groups ? n : raise(INDEX_ERROR, 'no such group');
  }
  group(g: Value): Value {
    const p = this.place(g);
    return this.of.give(typeof p === 'string' ? this.hit.groups![p] : this.hit[p]);
  }
  span(g: Value): [number, number] {
    const p = this.place(g);
    return (typeof p === 'string' ? this.hit.indices!.groups![p] : this.hit.indices![p]) ?? [-1, -1];
  }
  /** The groups of the template of `sub`. */
  fill(template: string): string {
    return template.replace(/\\(?:g<(\w+)>|(\d\d?)|([\s\S]))/g, (_, name?: string, n?: string, c?: string) => {
      if (c !== undefined) return ({ n: '\n', t: '\t', r: '\r', '\\': '\\' }[c] ?? (/[a-zA-Z]/.test(c) ? raise(RE_ERROR, `bad escape \\${c} at position ${template.indexOf(`\\${c}`)}`) : `\\${c}`));
      const g = name !== undefined && !/^\d+$/.test(name) ? name : Number(name ?? n);
      if (typeof g === 'number' ? g > this.of.groups : !this.of.names.includes(g)) raise(typeof g === 'number' ? RE_ERROR : INDEX_ERROR, typeof g === 'number' ? `invalid group reference ${g} at position 1` : `unknown group name '${g}'`);
      return (typeof g === 'string' ? this.hit.groups![g] : this.hit[g]) ?? '';
    });
  }
}
const MATCH: Class = kind('Match', undefined, {
  __module__: 're',
  'group(*groups)': (_: Runner, self: Match, list: Value[]) => (list.length > 1 ? new Tuple(list.map((g) => self.group(g))) : self.group(list.length ? list[0] : 0)),
  '__getitem__(group, /)': (_: Runner, self: Match, g: Value) => self.group(g),
  'groups(default=None)': (_: Runner, self: Match, other: Value) => new Tuple(Array.from({ length: self.of.groups }, (_x, i) => self.group(i + 1) ?? other)),
  'groupdict(default=None)': (_: Runner, self: Match, other: Value) => new Dict(self.of.names.map((n) => [n, self.group(n) ?? other] as const)),
  'span(group=0, /)': (_: Runner, self: Match, g: Value) => new Tuple(self.span(g)),
  'start(group=0, /)': (_: Runner, self: Match, g: Value) => self.span(g)[0],
  'end(group=0, /)': (_: Runner, self: Match, g: Value) => self.span(g)[1],
  'expand(template)': (_: Runner, self: Match, t: Value) => self.fill(text(t)),
  string: field((_, self: Match) => self.of.give(self.text)),
  re: field((_, self: Match) => self.of),
  pos: 0,
  lastindex: field((_, self: Match) => { for (let i = self.of.groups; i > 0; i--) if (self.hit[i] !== undefined) return i; return null; }),
  '__bool__()': () => true,
  '__repr__()': (_: Runner, self: Match) => `<re.Match object; span=(${self.span(0).join(', ')}), match=${repr(self.group(0))}>`,
});
const letters = (p: Pattern, v: Value): string => {
  v = V.bare(v);
  if (typeof v === 'string') return p.bytes ? raise(TYPE_ERROR, 'cannot use a bytes pattern on a string-like object') : v;
  if (v instanceof Bytes) return p.bytes ? Array.from(v.data, (b) => String.fromCharCode(b)).join('') : raise(TYPE_ERROR, 'cannot use a string pattern on a bytes-like object');
  return raise(TYPE_ERROR, `expected string or bytes-like object, got '${typeOf(v).name}'`);
};
/** What `findall` gives for one place: the whole, the only group, or all groups. */
const found = (p: Pattern, x: Match): Value => (p.groups === 0 ? x.group(0) : p.groups === 1 ? (x.group(1) ?? p.give('')) : new Tuple(Array.from({ length: p.groups }, (_, i) => x.group(i + 1) ?? p.give(''))));
function* replaced(m: Runner, p: Pattern, by: Value, v: Value, most: number): Steps<[string, number]> {
  const s = letters(p, v);
  let [out, at, n] = ['', 0, 0];
  for (const hit of p.each(m, s)) {
    if (most && n >= most) break;
    const [a, b] = hit.span(0);
    const plain = V.bare(by);
    const fresh = typeof plain === 'string' || plain instanceof Bytes ? hit.fill(letters(p, plain)) : letters(p, yield* call(by, hit));
    out += s.slice(at, a) + fresh;
    at = b;
    n++;
  }
  return [out + s.slice(at), n];
}
const WORK: Record<string, unknown> = {
  'match(string, pos=0, endpos=None)': (m: Runner, p: Pattern, s: Value, from: Value, to: Value) => p.find(m, letters(p, s), int(from), 'here', to === null ? undefined : int(to)),
  'fullmatch(string, pos=0, endpos=None)': (m: Runner, p: Pattern, s: Value, from: Value, to: Value) => p.find(m, letters(p, s), int(from), 'all', to === null ? undefined : int(to)),
  'search(string, pos=0, endpos=None)': (m: Runner, p: Pattern, s: Value, from: Value, to: Value) => p.find(m, letters(p, s), int(from), 'search', to === null ? undefined : int(to)),
  'findall(string, pos=0)': (m: Runner, p: Pattern, s: Value, from: Value) => [...p.each(m, letters(p, s), int(from))].map((x) => found(p, x)),
  'finditer(string, pos=0)': (m: Runner, p: Pattern, s: Value, from: Value) => new ListIter([...p.each(m, letters(p, s), int(from))]),
  'split(string, maxsplit=0)': (m: Runner, p: Pattern, v: Value, most: Value) => {
    const s = letters(p, v);
    const out: Value[] = [];
    let at = 0;
    let n = 0;
    for (const hit of p.each(m, s)) {
      if (int(most) && n++ >= int(most)) break;
      const [a, b] = hit.span(0);
      out.push(p.give(s.slice(at, a)), ...Array.from({ length: p.groups }, (_, i) => hit.group(i + 1)));
      at = b;
    }
    return [...out, p.give(s.slice(at))];
  },
  *'sub(repl, string, count=0)'(m: Runner, p: Pattern, by: Value, v: Value, count: Value): Steps {
    return p.give((yield* replaced(m, p, by, v, int(count)))[0]);
  },
  *'subn(repl, string, count=0)'(m: Runner, p: Pattern, by: Value, v: Value, count: Value): Steps {
    const [s, n] = yield* replaced(m, p, by, v, int(count));
    return new Tuple([p.give(s), n]);
  },
};
const PATTERN: Class = kind('Pattern', undefined, {
  __module__: 're', ...WORK,
  pattern: field((_, self: Pattern) => self.give(self.source)),
  flags: field((_, self: Pattern) => self.flags),
  groups: field((_, self: Pattern) => self.groups),
  groupindex: field((_, self: Pattern) => new Dict(self.names.map((n) => [n, new RegExp(self.re.source.slice(0, self.re.source.indexOf(`(?<${n}>`)).replace(/\\.|\(\?(?!<\w)/g, '').replace(/[^(]/g, '')).source.length + 1] as const))),
  '__repr__()': (_: Runner, self: Pattern) => `re.compile(${repr(self.give(self.source))})`,
});
const compiled = (m: Runner, v: Value, flags: Value): Pattern => {
  if (v instanceof Pattern) return int(flags) ? raise(VALUE_ERROR, 'cannot process flags argument with a compiled pattern') : v;
  const bytes = v instanceof Bytes;
  const s = bytes ? Array.from(v.data, (b) => String.fromCharCode(b)).join('') : typeof V.bare(v) === 'string' ? text(v) : raise(TYPE_ERROR, 'first argument must be string or compiled pattern');
  const known = m.keep(Pattern, () => new Map<string, Pattern>());
  const key = `${bytes ? 'b' : 's'}${int(flags)}:${s}`;
  const p = known.get(key) ?? new Pattern(s, int(flags), bytes);
  known.set(key, p);
  return p;
};
const RE: Table = {
  error: RE_ERROR, PatternError: RE_ERROR, Pattern: PATTERN, Match: MATCH, NOFLAG: 0,
  ...FLAGS, ASCII: 256, IGNORECASE: 2, MULTILINE: 8, DOTALL: 16, UNICODE: 32, VERBOSE: 64,
  'compile(pattern, flags=0)': compiled,
  'escape(pattern)': (_: Runner, v: Value) => text(v).replace(/[()[\]{}?*+\-|^$\\.&~# \t\n\r\v\f]/g, '\\$&'),
  'purge()': () => null,
};
for (const [key, f] of Object.entries(WORK)) {
  const name = key.slice(0, key.indexOf('('));
  const work = f as (m: Runner, p: Pattern, ...values: Value[]) => unknown;
  if (name.startsWith('sub')) {
    RE[`${name}(pattern, repl, string, count=0, flags=0)`] = function* (m: Runner, p: Value, by: Value, s: Value, count: Value, flags: Value): Steps {
      return yield* work(m, compiled(m, p, flags), by, s, count) as Steps;
    };
  } else if (name === 'split') RE['split(pattern, string, maxsplit=0, flags=0)'] = (m: Runner, p: Value, s: Value, most: Value, flags: Value) => work(m, compiled(m, p, flags), s, most);
  else RE[`${name}(pattern, string, flags=0)`] = (m: Runner, p: Value, s: Value, flags: Value) => work(m, compiled(m, p, flags), s, 0, null);
}
computer('re', RE);

// ---- struct

const STRUCT_ERROR = new Class('error', [V.EXCEPTION], new Map<string, Value>([['__module__', 'struct']]));
const wrong = (words: string): never => raise(STRUCT_ERROR, words);
/** Bytes of each letter with one of the signs = < > ! in front, and as the chip has them: a long there has 8. */
const SIZE: Record<string, number> = { x: 1, c: 1, b: 1, B: 1, '?': 1, h: 2, H: 2, e: 2, i: 4, I: 4, l: 4, L: 4, f: 4, q: 8, Q: 8, d: 8 };
const OWN: Record<string, number> = { ...SIZE, l: 8, L: 8, n: 8, N: 8, P: 8 };
const LIMITS: Record<string, [bigint, bigint, string]> = {
  b: [-128n, 127n, 'byte format requires (-128) <= number <= 127'], B: [0n, 255n, 'ubyte format requires 0 <= number <= 255'],
  h: [-32768n, 32767n, "'h' format requires (-32768) <= number <= 32767"], H: [0n, 65535n, "'H' format requires 0 <= number <= 65535"],
};
interface Piece {
  code: string;
  size: number;
  at: number;
}
function plan(form: Value): { pieces: Piece[]; size: number; little: boolean } {
  const s = form instanceof Bytes ? decode(form.data) : text(form);
  const [, sign, body] = /^([@=<>!]?)(.*)$/s.exec(s) as unknown as [string, string, string];
  const own = sign === '' || sign === '@';
  const pieces: Piece[] = [];
  let at = 0;
  for (const [, n, code] of body.replace(/\s/g, '').matchAll(/(\d*)(.)/gs)) {
    const size = (own ? OWN : SIZE)[code!] ?? (code === 's' || code === 'p' ? 1 : wrong('bad char in struct format'));
    const count = n === '' ? 1 : Number(n);
    if (code === 's' || code === 'p') {
      pieces.push({ code: code!, size: count, at });
      at += count;
      continue;
    }
    for (let k = 0; k < count; k++) {
      if (own) at = Math.ceil(at / size) * size;
      if (code !== 'x') pieces.push({ code: code!, size, at });
      at += size;
    }
  }
  return { pieces, size: at, little: sign !== '>' && sign !== '!' };
}
function pack(form: Value, into: Uint8Array, from: number, values: readonly Value[], name = 'pack'): void {
  const { pieces, size, little } = plan(form);
  if (values.length !== pieces.length) wrong(`${name} expected ${pieces.length} items for packing (got ${values.length})`);
  if (from < 0) from += into.length;
  if (from < 0 || from + size > into.length) wrong(`pack_into requires a buffer of at least ${from + size} bytes for packing ${size} bytes at offset ${from} (actual buffer size is ${into.length})`);
  const view = new DataView(into.buffer, into.byteOffset, into.byteLength);
  pieces.forEach(({ code, size: n, at }, i) => {
    const v = V.bare(values[i]);
    const p = from + at;
    if (code === 's' || code === 'p' || code === 'c') {
      if (!(v instanceof Bytes) || (code === 'c' && v.data.length !== 1)) return wrong(code === 'c' ? 'char format requires a bytes object of length 1' : `argument for '${code}' must be a bytes object`);
      return into.set(v.data.subarray(0, n), p);
    }
    if (code === '?') return void (into[p] = v === null || v === 0 || v === false || v === '' ? 0 : 1);
    if ('efd'.includes(code)) {
      const x = v instanceof Float ? v.v : isInt(v) ? Number(v) : wrong('required argument is not a float');
      if (code === 'd') return view.setFloat64(p, x, little);
      if (code === 'e') return view.setUint16(p, half(x), little);
      if (Number.isFinite(x) && !Number.isFinite(Math.fround(x))) raise(V.OVERFLOW_ERROR, 'float too large to pack with f format');
      return view.setFloat32(p, x, little);
    }
    if (!isInt(v)) return wrong('required argument is not an integer');
    const x = BigInt(v as number);
    const signed = code === code.toLowerCase();
    const bits = BigInt(n * 8);
    const [low, high, words] = LIMITS[code] ?? [signed ? -(1n << (bits - 1n)) : 0n, signed ? (1n << (bits - 1n)) - 1n : (1n << bits) - 1n, n === 8 ? 'int too large to convert' : signed ? `'${code}' format requires (-2147483647 -1) <= number <= 2147483647` : `'${code}' format requires 0 <= number <= 4294967295`];
    if (x < low || x > high) wrong(words);
    for (let k = 0; k < n; k++) into[p + (little ? k : n - 1 - k)] = Number((x >> BigInt(8 * k)) & 255n);
  });
}
/** 16 bits of a float, as the format e has them. */
function half(x: number): number {
  const sign = x < 0 || Object.is(x, -0) ? 0x8000 : 0;
  const a = Math.abs(x);
  if (Number.isNaN(x)) return 0x7e00;
  if (a >= 65520) return Number.isFinite(x) ? raise(V.OVERFLOW_ERROR, 'float too large to pack with e format') : sign | 0x7c00;
  if (a < 2 ** -14) return sign | Math.round(a * 2 ** 24);
  const e = Math.floor(Math.log2(a));
  return sign + ((e + 15) << 10) + Math.round((a / 2 ** e - 1) * 1024);
}
function unpack(form: Value, bytes: Uint8Array, from: number, whole: boolean): Tuple {
  const { pieces, size, little } = plan(form);
  if (whole && bytes.length !== size) wrong(`unpack requires a buffer of ${size} bytes`);
  if (from < 0) from += bytes.length;
  if (from < 0 || from + size > bytes.length) wrong(`unpack_from requires a buffer of at least ${from + size} bytes for unpacking ${size} bytes at offset ${from} (actual buffer size is ${bytes.length})`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return new Tuple(pieces.map(({ code, size: n, at }) => {
    const p = from + at;
    if (code === 's' || code === 'p' || code === 'c') return new Bytes(bytes.slice(p, p + n));
    if (code === '?') return bytes[p] !== 0;
    if (code === 'f') return new Float(view.getFloat32(p, little));
    if (code === 'd') return new Float(view.getFloat64(p, little));
    if (code === 'e') {
      const h = view.getUint16(p, little);
      const [e, f] = [(h >> 10) & 31, h & 1023];
      return new Float((h >> 15 ? -1 : 1) * (e === 31 ? (f ? NaN : Infinity) : e ? 2 ** (e - 15) * (1 + f / 1024) : f * 2 ** -24));
    }
    let x = 0n;
    for (let k = 0; k < n; k++) x |= BigInt(bytes[p + (little ? k : n - 1 - k)]!) << BigInt(8 * k);
    return small(code === code.toLowerCase() ? BigInt.asIntN(n * 8, x) : x);
  }));
}
const packed = (form: Value, values: readonly Value[]): Bytes => {
  const out = new Uint8Array(plan(form).size);
  pack(form, out, 0, values);
  return new Bytes(out);
};
class Form extends Instance {
  readonly form: Value;
  constructor(form: Value) {
    super(STRUCT);
    this.form = form;
  }
}
const rows = (form: Value, v: Value): Value => {
  const { size } = plan(form);
  const bytes = data(v);
  if (!size || bytes.length % size) wrong(`iterative unpacking requires a buffer of a multiple of ${size} bytes`);
  return new ListIter(Array.from({ length: bytes.length / size }, (_, i) => unpack(form, bytes, i * size, false)));
};
const STRUCT: Class = kind('Struct(format)', (_: Runner, _cls: Class, form: Value) => (plan(form), new Form(form)), {
  __module__: '_struct',
  'pack(*values)': (_: Runner, self: Form, values: Value[]) => packed(self.form, values),
  'unpack(buffer, /)': (_: Runner, self: Form, v: Value) => unpack(self.form, data(v), 0, true),
  'unpack_from(buffer, offset=0)': (_: Runner, self: Form, v: Value, at: Value) => unpack(self.form, data(v), int(at), false),
  'iter_unpack(buffer, /)': (_: Runner, self: Form, v: Value) => rows(self.form, v),
  size: field((_, self: Form) => plan(self.form).size),
  format: field((_, self: Form) => self.form),
});
computer('struct', {
  error: STRUCT_ERROR, Struct: STRUCT,
  'calcsize(format, /)': (_: Runner, f: Value) => plan(f).size,
  'pack(format, *values)': (_: Runner, f: Value, values: Value[]) => packed(f, values),
  'pack_into(format, buffer, offset, *values)': (_: Runner, f: Value, buf: Value, at: Value, values: Value[]) => pack(f, room(buf), int(at), values, 'pack_into'),
  'unpack(format, buffer, /)': (_: Runner, f: Value, v: Value) => unpack(f, data(v), 0, true),
  'unpack_from(format, /, buffer, offset=0)': (_: Runner, f: Value, v: Value, at: Value) => unpack(f, data(v), int(at), false),
  'iter_unpack(format, buffer, /)': (_: Runner, f: Value, v: Value) => rows(f, v),
});

// ---- string, textwrap, binascii, base64, hashlib

computer('string', {
  ascii_lowercase: 'abcdefghijklmnopqrstuvwxyz', ascii_uppercase: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', ascii_letters: 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ', digits: '0123456789', hexdigits: '0123456789abcdefABCDEF', octdigits: '01234567', punctuation: '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~', whitespace: ' \t\n\r\v\f',
  printable: '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~ \t\n\r\v\f',
}, `
def capwords(s, sep=None):
    return (sep or ' ').join(x.capitalize() for x in s.split(sep))
class Template:
    def __init__(self, template):
        self.template = template
    def _fill(self, values, safe):
        import re
        def one(m):
            if m.group(0) == '$$':
                return '$'
            name = m.group(1) or m.group(2)
            if name in values:
                return str(values[name])
            if safe:
                return m.group(0)
            raise KeyError(name)
        return re.sub(r'\\$\\$|\\$(\\w+)|\\$\\{(\\w+)\\}', one, self.template)
    def substitute(self, mapping={}, /, **kws):
        return self._fill({**mapping, **kws}, False)
    def safe_substitute(self, mapping={}, /, **kws):
        return self._fill({**mapping, **kws}, True)
`);
computer('textwrap', {}, `
def wrap(text, width=70, *, initial_indent='', subsequent_indent=''):
    lines, line = [], ''
    for word in text.split():
        front = subsequent_indent if lines else initial_indent
        while len(front) + len(word) > width:
            if line:
                lines.append(front + line)
                line = ''
                front = subsequent_indent
                continue
            lines.append(front + word[:width - len(front)])
            word = word[width - len(front):]
            front = subsequent_indent
        if line and len(front) + len(line) + 1 + len(word) > width:
            lines.append(front + line)
            line = word
        else:
            line = f'{line} {word}' if line else word
    if line:
        lines.append((subsequent_indent if lines else initial_indent) + line)
    return lines
def fill(text, width=70, **named):
    return '\\n'.join(wrap(text, width, **named))
def shorten(text, width, *, placeholder=' [...]'):
    text = ' '.join(text.split())
    if len(text) <= width:
        return text
    out = ''
    for word in text.split():
        if len(out) + len(word) + (1 if out else 0) + len(placeholder) > width:
            break
        out = f'{out} {word}' if out else word
    return (out + placeholder).strip()
def dedent(text):
    lines = text.split('\\n')
    deep = min((len(l) - len(l.lstrip()) for l in lines if l.strip()), default=0)
    return '\\n'.join(l[deep:] if l.strip() else '' for l in lines)
def indent(text, prefix, predicate=None):
    return ''.join((prefix + l if (predicate or str.strip)(l) else l) for l in text.splitlines(True))
`);
const BINASCII_ERROR = new Class('Error', [VALUE_ERROR], new Map<string, Value>([['__module__', 'binascii']]));
const hexOf = (d: Uint8Array): string => Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
const bytesOf = (s: string): Bytes => new Bytes(Uint8Array.from(s, (c) => c.charCodeAt(0)));
const latin = (d: Uint8Array): string => Array.from(d, (b) => String.fromCharCode(b)).join('');
const from64 = (v: Value): Bytes => {
  const s = latin(data(v)).replace(/[^A-Za-z\d+/=]/g, '');
  if (s.replace(/=+$/, '').length % 4 === 1) raise(BINASCII_ERROR, `Invalid base64-encoded string: number of data characters (${s.replace(/=+$/, '').length}) cannot be 1 more than a multiple of 4`);
  return s.length % 4 ? raise(BINASCII_ERROR, 'Incorrect padding') : bytesOf(atob(s));
};
const parted = (d: Uint8Array, sep: Value, each: Value): string => (sep === null ? hexOf(d) : Array.from({ length: Math.ceil(d.length / int(each)) }, (_, i) => hexOf(d.subarray(i * int(each), (i + 1) * int(each)))).join(typeof sep === 'string' ? sep : latin(data(sep))));
const unhexed = (_: Runner, v: Value): Bytes => {
  const s = typeof v === 'string' ? v : latin(data(v));
  if (s.length % 2) raise(BINASCII_ERROR, 'Odd-length string');
  return /^[\da-f]*$/i.test(s) ? new Bytes(Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16))) : raise(BINASCII_ERROR, 'Non-hexadecimal digit found');
};
const crc32 = (d: Uint8Array, start: number): number => {
  let c = ~start >>> 0;
  for (const b of d) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
};
computer('binascii', {
  Error: BINASCII_ERROR,
  'hexlify(data, sep=None, bytes_per_sep=1)': (_: Runner, v: Value, sep: Value, each: Value) => bytesOf(parted(data(v), sep, each)), 'b2a_hex(data, sep=None, bytes_per_sep=1)': (_: Runner, v: Value, sep: Value, each: Value) => bytesOf(parted(data(v), sep, each)),
  'unhexlify(hexstr, /)': unhexed, 'a2b_hex(hexstr, /)': unhexed,
  'b2a_base64(data, /, *, newline=True)': (m: Runner, v: Value, line: Value) => bytesOf(btoa(latin(data(v))) + (m.truth(line) ? '\n' : '')),
  'a2b_base64(data, /)': (_: Runner, v: Value) => from64(v),
  'crc32(data, value=0, /)': (_: Runner, v: Value, start: Value) => crc32(data(v), int(start)),
});
computer('zlib', { 'crc32(data, value=0, /)': (_: Runner, v: Value, start: Value) => crc32(data(v), int(start)) });
const needBytes = (v: Value): Uint8Array => (typeof V.bare(v) === 'string' ? raise(TYPE_ERROR, "a bytes-like object is required, not 'str'") : data(v));
computer('base64', {
  'b64encode(s, altchars=None)': (_: Runner, v: Value) => bytesOf(btoa(latin(needBytes(v)))),
  'b64decode(s, altchars=None, validate=False)': (_: Runner, v: Value) => from64(v),
  'urlsafe_b64encode(s)': (_: Runner, v: Value) => bytesOf(btoa(latin(needBytes(v))).replaceAll('+', '-').replaceAll('/', '_')),
  'urlsafe_b64decode(s)': (_: Runner, v: Value) => from64(latin(data(v)).replaceAll('-', '+').replaceAll('_', '/')),
  'b16encode(s)': (_: Runner, v: Value) => bytesOf(hexOf(needBytes(v)).toUpperCase()),
});

/** The first 32 bits behind the point of a root of a prime number, which SHA-2 takes for its tables. */
const primes = (n: number): number[] => {
  const out: number[] = [];
  for (let p = 2; out.length < n; p++) if (out.every((q) => p % q)) out.push(p);
  return out;
};
const behind = (p: number, cube: boolean): number => {
  // With whole numbers, because 53 bits are too few to be sure of the last one.
  const want = BigInt(p) << (cube ? 96n : 64n);
  let [low, high] = [0n, 1n << 40n];
  while (low < high) {
    const mid = (low + high + 1n) >> 1n;
    if ((cube ? mid * mid * mid : mid * mid) <= want) low = mid;
    else high = mid - 1n;
  }
  return Number(low & 0xffffffffn);
};
let tables: { k: number[]; h: number[] } | undefined;
const turn = (x: number, n: number): number => (x >>> n) | (x << (32 - n));
/** The message with a one, zeros and its length in bits behind it. */
const filled = (d: Uint8Array, little: boolean): DataView => {
  const out = new DataView(new ArrayBuffer((((d.length + 8) >> 6) + 1) << 6));
  new Uint8Array(out.buffer).set(d);
  out.setUint8(d.length, 0x80);
  out.setBigUint64(out.byteLength - 8, BigInt(d.length) * 8n, little);
  return out;
};
const wordsOf = (h: readonly number[], little: boolean): Uint8Array => {
  const v = new DataView(new ArrayBuffer(h.length * 4));
  h.forEach((x, i) => v.setUint32(i * 4, x >>> 0, little));
  return new Uint8Array(v.buffer);
};
/** FIPS 180-4 */
function sha256(d: Uint8Array): Uint8Array {
  tables ??= { k: primes(64).map((p) => behind(p, true)), h: primes(8).map((p) => behind(p, false)) };
  const h = [...tables.h];
  const v = filled(d, false);
  const w = new Int32Array(64);
  for (let at = 0; at < v.byteLength; at += 64) {
    for (let i = 0; i < 64; i++) {
      if (i < 16) w[i] = v.getInt32(at + i * 4);
      else {
        const [a, b] = [w[i - 15]!, w[i - 2]!];
        w[i] = w[i - 16]! + (turn(a, 7) ^ turn(a, 18) ^ (a >>> 3)) + w[i - 7]! + (turn(b, 17) ^ turn(b, 19) ^ (b >>> 10));
      }
    }
    let [a, b, c, e4, e, f, g, x] = h as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const t1 = (x + (turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) + ((e & f) ^ (~e & g)) + tables.k[i]! + w[i]!) | 0;
      const t2 = ((turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      [x, g, f, e, e4, c, b, a] = [g, f, e, (e4 + t1) | 0, c, b, a, (t1 + t2) | 0];
    }
    [a, b, c, e4, e, f, g, x].forEach((n, i) => (h[i] = (h[i]! + n) | 0));
  }
  return wordsOf(h, false);
}
/** FIPS 180-4 */
function sha1(d: Uint8Array): Uint8Array {
  const h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const v = filled(d, false);
  const w = new Int32Array(80);
  for (let at = 0; at < v.byteLength; at += 64) {
    for (let i = 0; i < 80; i++) w[i] = i < 16 ? v.getInt32(at + i * 4) : turn(w[i - 3]! ^ w[i - 8]! ^ w[i - 14]! ^ w[i - 16]!, 31);
    let [a, b, c, e, f] = h as [number, number, number, number, number];
    for (let i = 0; i < 80; i++) {
      const [mix, k] = i < 20 ? [(b & c) | (~b & e), 0x5a827999] : i < 40 ? [b ^ c ^ e, 0x6ed9eba1] : i < 60 ? [(b & c) | (b & e) | (c & e), 0x8f1bbcdc] : [b ^ c ^ e, 0xca62c1d6];
      const t = (turn(a, 27) + mix + f + k + w[i]!) | 0;
      [f, e, c, b, a] = [e, c, turn(b, 2), a, t];
    }
    [a, b, c, e, f].forEach((n, i) => (h[i] = (h[i]! + n) | 0));
  }
  return wordsOf(h, false);
}
/** RFC 1321 */
function md5(d: Uint8Array): Uint8Array {
  const h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  const v = filled(d, true);
  const by = [[7, 12, 17, 22], [5, 9, 14, 20], [4, 11, 16, 23], [6, 10, 15, 21]];
  for (let at = 0; at < v.byteLength; at += 64) {
    let [a, b, c, e] = h as [number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const round = i >> 4;
      const [mix, g] = [[(b & c) | (~b & e), i], [(e & b) | (~e & c), (5 * i + 1) % 16], [b ^ c ^ e, (3 * i + 5) % 16], [c ^ (b | ~e), (7 * i) % 16]][round] as [number, number];
      const x = (a + mix + Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) + v.getInt32(at + g * 4, true)) | 0;
      [a, e, c, b] = [e, c, b, (b + turn(x, 32 - by[round]![i % 4]!)) | 0];
    }
    [a, b, c, e].forEach((n, i) => (h[i] = (h[i]! + n) | 0));
  }
  return wordsOf(h, true);
}
const HASHES = { sha256: [sha256, 32], sha1: [sha1, 20], md5: [md5, 16] } as const;
class Hash extends Instance {
  bytes = new Uint8Array();
  readonly name: keyof typeof HASHES;
  constructor(name: keyof typeof HASHES) {
    super(HASH);
    this.name = name;
  }
  add(more: Uint8Array): void {
    const all = new Uint8Array(this.bytes.length + more.length);
    all.set(this.bytes);
    all.set(more, this.bytes.length);
    this.bytes = all;
  }
}
const HASH: Class = kind('HASH', undefined, {
  __module__: '_hashlib',
  'update(data, /)': (_: Runner, self: Hash, v: Value) => (typeof v === 'string' ? raise(TYPE_ERROR, 'Strings must be encoded before hashing') : self.add(data(v))),
  'digest()': (_: Runner, self: Hash) => new Bytes(HASHES[self.name][0](self.bytes)),
  'hexdigest()': (_: Runner, self: Hash) => hexOf(HASHES[self.name][0](self.bytes)),
  name: field((_, self: Hash) => self.name), digest_size: field((_, self: Hash) => HASHES[self.name][1]), block_size: 64,
});
const hashing = (name: string, v: Value): Hash => {
  if (!(name in HASHES)) raise(VALUE_ERROR, `unsupported hash type ${name}`);
  if (typeof v === 'string') raise(TYPE_ERROR, 'Strings must be encoded before hashing');
  const h = new Hash(name as keyof typeof HASHES);
  h.add(data(v));
  return h;
};
computer('hashlib', {
  "new(name, data=b'')": (_: Runner, name: Value, v: Value) => hashing(text(name), v),
  ...Object.fromEntries(Object.keys(HASHES).map((n) => [`${n}(string=b'')`, (_: Runner, v: Value) => hashing(n, v)])),
});
computer('uuid', {
  '_random()': (m: Runner) => new Bytes(Uint8Array.from({ length: 16 }, () => Math.floor(m.world.chance() * 256))),
}, `
class UUID:
    def __init__(self, hex=None, bytes=None):
        self.hex = bytes.hex() if hex is None else hex.replace('-', '').lower()
        if len(self.hex) != 32:
            raise ValueError('badly formed hexadecimal UUID string')
    @property
    def int(self):
        return int(self.hex, 16)
    def __str__(self):
        h = self.hex
        return f'{h[:8]}-{h[8:12]}-{h[12:16]}-{h[16:20]}-{h[20:]}'
    def __repr__(self):
        return f"UUID('{self}')"
    def __eq__(self, other):
        return isinstance(other, UUID) and self.hex == other.hex
    def __hash__(self):
        return hash(self.hex)
def uuid4():
    b = bytearray(_random())
    b[6] = b[6] & 0x0f | 0x40
    b[8] = b[8] & 0x3f | 0x80
    return UUID(bytes=bytes(b))
`);

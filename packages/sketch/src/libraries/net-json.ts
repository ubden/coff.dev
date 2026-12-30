import { charsText } from '../compile.ts';
import { putChars, takes } from '../core.ts';
import type { Functions, LibClass, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { isChars, isNum, type Type } from '../types.ts';
import { chars, poll } from './net-base.ts';
import { bytesOf } from './net-client.ts';

/** Text that goes out as it is, without quotes around it. */
class Ready {
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
}
export type Json = null | boolean | number | string | Json[] | Map<string, Json> | Ready;

/** What can go wrong while reading, in the order of the library. */
const PROBLEMS = ['Ok', 'EmptyInput', 'IncompleteInput', 'InvalidInput', 'NoMemory', 'TooDeep'] as const;
const [OK, EMPTY, INCOMPLETE, INVALID, , DEEP] = [0, 1, 2, 3, 4, 5];
/** How deep lists may stand in lists. */
const DEPTH = 10;

class Trouble extends Error {
  readonly number: number;
  constructor(number: number) {
    super();
    this.number = number;
  }
}

const utf8 = (code: number): string => String.fromCharCode(...new TextEncoder().encode(String.fromCodePoint(code)));
const ESCAPES: Record<string, string> = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };

/** Reads one value from the start of a text of bytes. `end` tells how far it went. */
export function readJson(text: string): { value: Json; problem: number; end: number } {
  let i = 0;
  const fail = (number: number): never => {
    throw new Trouble(number);
  };
  const more = (): string => (i < text.length ? text[i]! : fail(INCOMPLETE));
  const space = () => {
    while (i < text.length && ' \t\r\n'.includes(text[i]!)) i++;
  };
  const words = (): string => {
    const quote = text[i++]!;
    let out = '';
    for (;;) {
      const c = more();
      i++;
      if (c === quote) return out;
      if (c !== '\\') {
        out += c;
        continue;
      }
      const e = more();
      i++;
      if (e !== 'u') {
        out += ESCAPES[e] ?? e;
        continue;
      }
      const four = (): number => {
        if (i + 4 > text.length) fail(INCOMPLETE);
        const code = /^[0-9a-f]{4}$/i.test(text.slice(i, i + 4)) ? parseInt(text.slice(i, i + 4), 16) : fail(INVALID);
        i += 4;
        return code;
      };
      let code = four();
      // Signs beyond the first 65536 come as two halves.
      if (code >= 0xd800 && code < 0xdc00 && text.startsWith('\\u', i)) {
        i += 2;
        code = 0x10000 + ((code - 0xd800) << 10) + (four() - 0xdc00);
      }
      out += utf8(code);
    }
  };
  const value = (depth: number): Json => {
    space();
    const c = more();
    if (c === '{' || c === '[') {
      if (depth >= DEPTH) fail(DEEP);
      i++;
      const list: Json[] = [];
      const map = new Map<string, Json>();
      const close = c === '{' ? '}' : ']';
      space();
      if (more() === close) return i++, c === '{' ? map : list;
      for (;;) {
        space();
        if (c === '{') {
          const quoted = more() === '"' || more() === "'";
          const start = i;
          if (!quoted) while (/\w/.test(more())) i++;
          const name = quoted ? words() : text.slice(start, i) || fail(INVALID);
          space();
          if (more() !== ':') fail(INVALID);
          i++;
          map.set(name, value(depth + 1));
        } else list.push(value(depth + 1));
        space();
        const next = more();
        if (next !== ',' && next !== close) fail(INVALID);
        i++;
        if (next === close) return c === '{' ? map : list;
      }
    }
    if (c === '"' || c === "'") return words();
    const word = /^[-+.\w]+/.exec(text.slice(i))?.[0] ?? fail(INVALID);
    for (const [name, is] of [['true', true], ['false', false], ['null', null]] as const) {
      if (word === name) return (i += word.length), is;
      if (i + word.length === text.length && name.startsWith(word)) fail(INCOMPLETE);
    }
    if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(word)) fail(INVALID);
    i += word.length;
    return Number(word);
  };
  try {
    space();
    if (i >= text.length) return { value: null, problem: EMPTY, end: i };
    const v = value(0);
    return { value: v, problem: OK, end: i };
  } catch (e) {
    if (e instanceof Trouble) return { value: null, problem: e.number, end: i };
    throw e;
  }
}

/** A float has seven sure digits and a double some more, and that is how many the library writes. */
function digits(n: number): string {
  if (!Number.isFinite(n)) return 'null';
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  const text = String(Number(n.toPrecision(Math.fround(n) === n ? 7 : 10)));
  return text.replace('e+', 'e');
}
const SIGNS: Record<string, string> = { '"': '\\"', '\\': '\\\\', '\b': '\\b', '\f': '\\f', '\n': '\\n', '\r': '\\r', '\t': '\\t', '\0': '\\u0000' };
const quoted = (text: string): string => `"${text.replace(/["\\\b\f\n\r\t\0]/g, (c) => SIGNS[c]!)}"`;
/** Writes a value as text. With `tab` each thing gets a line of its own. */
export function writeJson(v: Json | undefined, tab = '', before = '', number = digits): string {
  if (v === undefined || v === null) return 'null';
  if (typeof v === 'number') return number(v);
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'string') return quoted(v);
  if (v instanceof Ready) return v.text;
  const deeper = before + tab;
  const [open, close] = Array.isArray(v) ? '[]' : '{}';
  const parts = Array.isArray(v) ? v.map((x) => writeJson(x, tab, deeper, number)) : [...v].map(([name, x]) => `${quoted(name)}:${tab && ' '}${writeJson(x, tab, deeper, number)}`);
  if (!parts.length) return `${open}${close}`;
  return tab ? `${open}\r\n${parts.map((p) => deeper + p).join(',\r\n')}\r\n${before}${close}` : `${open}${parts.join(',')}${close}`;
}

/** Keeps only what the pattern has a `true` for. */
function sieve(v: Json, by: Json | undefined): Json | undefined {
  if (by === true) return v;
  if (Array.isArray(v) && Array.isArray(by)) return v.flatMap((x) => sieve(x, by[0]) ?? []);
  if (v instanceof Map && by instanceof Map) {
    const out = new Map<string, Json>();
    for (const [name, x] of v) {
      const kept = sieve(x, by.get(name) ?? by.get('*'));
      if (kept !== undefined) out.set(name, kept);
    }
    return out;
  }
  return undefined;
}

export const copyJson = (v: Json): Json => (Array.isArray(v) ? v.map(copyJson) : v instanceof Map ? new Map([...v].map(([k, x]) => [k, copyJson(x)])) : v);

/** A place in a document. It may not exist yet: writing to it makes it. */
export class Place {
  get: () => Json | undefined;
  readonly put: (v: Json) => void;
  constructor(get: () => Json | undefined, put: (v: Json) => void) {
    this.get = get;
    this.put = put;
  }
  static fresh(): Place {
    let value: Json | undefined;
    return new Place(
      () => value,
      (v) => void (value = v),
    );
  }
  named(name: string): Place {
    return new Place(
      () => {
        const v = this.get();
        return v instanceof Map ? v.get(name) : undefined;
      },
      (x) => {
        let v = this.get();
        if (v === undefined || v === null) this.put((v = new Map()));
        if (v instanceof Map) v.set(name, x);
      },
    );
  }
  at(i: number): Place {
    return new Place(
      () => {
        const v = this.get();
        return Array.isArray(v) ? v[i] : undefined;
      },
      (x) => {
        let v = this.get();
        if (v === undefined || v === null) this.put((v = []));
        if (!Array.isArray(v) || i < 0) return;
        while (v.length < i) v.push(null);
        v[i] = x;
      },
    );
  }
  /** One more thing at the end of a list. */
  add(v: Json): Place | undefined {
    let list = this.get();
    if (list === undefined || list === null) this.put((list = []));
    if (!Array.isArray(list)) return undefined;
    return this.at(list.push(v) - 1);
  }
  made(v: Json): Place {
    this.put(v);
    return this;
  }
  /** As text, the way `String s = doc["x"];` has it. */
  text(): string {
    const v = this.get();
    return typeof v === 'string' ? v : writeJson(v);
  }
  number(): number {
    const v = this.get();
    return typeof v === 'number' ? v : typeof v === 'boolean' ? Number(v) : typeof v === 'string' ? Number(/^\s*[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?/i.exec(v)?.[0] ?? 0) : 0;
  }
  truth(): boolean {
    const v = this.get();
    return typeof v === 'number' ? v !== 0 : typeof v === 'boolean' ? v : v !== undefined && v !== null;
  }
}

/** A value of the program as one of a document. */
export function jsonOf(m: Machine, v: unknown, t: Type): Json {
  if (t.k === 'string') return v as string;
  if (isChars(t)) return v ? charsText(m, v) : null;
  if (isNum(t)) return t.name === 'bool' ? v !== 0 : (v as number);
  if (v === 0) return null;
  const o = v as { toText?: () => string };
  return o.toText ? o.toText() : m.stop('Bu değer JSON içine yazılamaz. Sayı, metin, true ve false yazılır.', 'This value cannot go into JSON. Numbers, texts, true and false can.');
}
/** The value of the place if it is of the same kind as the other one, which is what stands behind `|`. */
function orElse(p: Place, v: unknown, t: Type): unknown {
  const own = p.get();
  if (t.k === 'string') return typeof own === 'string' ? own : v;
  if (isChars(t)) return typeof own === 'string' ? chars(own) : v;
  if (isNum(t) && t.name === 'bool') return typeof own === 'boolean' ? Number(own) : v;
  if (typeof own !== 'number') return v;
  return isNum(t) && !t.float ? (Number.isInteger(own) ? own : v) : own;
}
export const compared = (m: Machine, p: Place, v: unknown, t: Type): number => {
  const [a, b] = [p.get(), jsonOf(m, v, t)];
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0;
  if (typeof b === 'number' && (typeof a === 'number' || typeof a === 'boolean')) return Number(a) - b;
  if (typeof b === 'boolean' && typeof a === 'boolean') return Number(a) - Number(b);
  return b === null && (a === undefined || a === null) ? 0 : NaN;
};
type Native = (m: Machine, p: Place, v: unknown, t: Type) => unknown;

const isA = (test: (v: Json | undefined) => boolean) => (_m: Machine, p: Place) => test(p.get());
const isList = (v: Json | undefined): boolean => Array.isArray(v);
const isThing = (v: Json | undefined): boolean => v instanceof Map;
const sizeOf = (p: Place): number => {
  const v = p.get();
  return Array.isArray(v) ? v.length : v instanceof Map ? v.size : 0;
};
const same = (_m: Machine, p: Place): Place => p;
/** What the program holds stays what it was, even if the document later gets another value at this place. */
const held = (is: (v: Json | undefined) => boolean) => (_m: Machine, p: Place): Place => {
  const v = p.get();
  // Nothing there yet: the list or object may still come to be, for example in `JsonObject o = doc["x"]; o["y"] = 1;`
  return is(v) ? new Place(() => v, p.put) : p;
};
const nothing = (_m: Machine, p: Place) => p.get() === undefined || p.get() === null;

/** What documents, objects, lists and single values have in common. */
const COMMON: Functions = {
  'bool truth()': (_m: Machine, p: Place) => p.truth(),
  'double as_number()': (_m: Machine, p: Place) => p.number(),
  'bool as_bool()': (_m: Machine, p: Place) => p.truth(),
  'String as_text()': (_m: Machine, p: Place) => p.text(),
  'const char* as_chars()': (_m: Machine, p: Place) => {
    const v = p.get();
    return typeof v === 'string' ? chars(v) : 0;
  },
  'JsonVariant as_JsonVariant()': same,
  'JsonObject as_JsonObject()': held(isThing),
  'JsonArray as_JsonArray()': held(isList),
  'JsonVariant to_JsonVariant()': (_m: Machine, p: Place) => p.made(null),
  'JsonObject to_JsonObject()': (_m: Machine, p: Place) => p.made(new Map()),
  'JsonArray to_JsonArray()': (_m: Machine, p: Place) => p.made([]),
  'bool is_int()': isA((v) => typeof v === 'number' && Number.isInteger(v)),
  'bool is_float()': isA((v) => typeof v === 'number'),
  'bool is_bool()': isA((v) => typeof v === 'boolean'),
  'bool is_text()': isA((v) => typeof v === 'string'),
  'bool is_JsonObject()': isA(isThing),
  'bool is_JsonArray()': isA(isList),
  'bool is_JsonVariant()': isA((v) => v !== undefined),
  'bool isNull()': nothing,
  'bool isUnbound()': (_m: Machine, p: Place) => p.get() === undefined,
  'size_t size()': (_m: Machine, p: Place) => sizeOf(p),
  'JsonVariant operator[](text name)': (_m: Machine, p: Place, name: string) => p.named(name),
  'JsonVariant operator[](int i)': (_m: Machine, p: Place, i: number) => p.at(i),
  'JsonVariant operator[](JsonVariant name)': (_m: Machine, p: Place, name: Place) => {
    const v = name.get();
    return typeof v === 'number' ? p.at(v) : p.named(name.text());
  },
  'JsonVariant getMember(text name)': (_m: Machine, p: Place, name: string) => p.named(name),
  'JsonVariant getElement(int i)': (_m: Machine, p: Place, i: number) => p.at(i),
  'bool containsKey(text name)': (_m: Machine, p: Place, name: string) => p.named(name).get() !== undefined,
  'void operator=(any value)': (m: Machine, p: Place, v: unknown, t: Type) => p.put(jsonOf(m, v, t)),
  'void operator=(JsonVariant value)': (_m: Machine, p: Place, v: Place) => p.put(copyJson(v.get() ?? null)),
  'void operator=(JsonReady_ value)': (_m: Machine, p: Place, v: Ready) => p.put(v),
  'bool set(any value)': (m: Machine, p: Place, v: unknown, t: Type) => (p.put(jsonOf(m, v, t)), 1),
  'bool set(JsonVariant value)': (_m: Machine, p: Place, v: Place) => (p.put(copyJson(v.get() ?? null)), 1),
  'any operator|(any other)': (_m: Machine, p: Place, v: unknown, t: Type) => orElse(p, v, t),
  'bool operator==(JsonVariant other)': (_m: Machine, p: Place, o: Place) => writeJson(p.get()) === writeJson(o.get()),
  'bool operator!=(JsonVariant other)': (_m: Machine, p: Place, o: Place) => writeJson(p.get()) !== writeJson(o.get()),
  'bool operator==(any other)': ((m, p, v, t) => compared(m, p, v, t) === 0) as Native,
  'bool operator!=(any other)': ((m, p, v, t) => compared(m, p, v, t) !== 0) as Native,
  'bool operator<(any other)': ((m, p, v, t) => compared(m, p, v, t) < 0) as Native,
  'bool operator>(any other)': ((m, p, v, t) => compared(m, p, v, t) > 0) as Native,
  'bool operator<=(any other)': ((m, p, v, t) => compared(m, p, v, t) <= 0) as Native,
  'bool operator>=(any other)': ((m, p, v, t) => compared(m, p, v, t) >= 0) as Native,
  'bool add(any value)': (m: Machine, p: Place, v: unknown, t: Type) => p.add(jsonOf(m, v, t)) !== undefined,
  'bool add(JsonVariant value)': (_m: Machine, p: Place, v: Place) => p.add(copyJson(v.get() ?? null)) !== undefined,
  'bool add(JsonReady_ value)': (_m: Machine, p: Place, v: Ready) => p.add(v) !== undefined,
  'JsonVariant add()': (_m: Machine, p: Place) => p.add(null) ?? Place.fresh(),
  'JsonObject add_JsonObject()': (_m: Machine, p: Place) => p.add(new Map()) ?? Place.fresh(),
  'JsonArray add_JsonArray()': (_m: Machine, p: Place) => p.add([]) ?? Place.fresh(),
  'JsonVariant add_JsonVariant()': (_m: Machine, p: Place) => p.add(null) ?? Place.fresh(),
  'JsonObject createNestedObject()': (_m: Machine, p: Place) => p.add(new Map()) ?? Place.fresh(),
  'JsonArray createNestedArray()': (_m: Machine, p: Place) => p.add([]) ?? Place.fresh(),
  'JsonObject createNestedObject(text name)': (_m: Machine, p: Place, name: string) => p.named(name).made(new Map()),
  'JsonArray createNestedArray(text name)': (_m: Machine, p: Place, name: string) => p.named(name).made([]),
  'void remove(text name)': (_m: Machine, p: Place, name: string) => {
    const v = p.get();
    if (v instanceof Map) v.delete(name);
  },
  'void remove(int i)': (_m: Machine, p: Place, i: number) => {
    const v = p.get();
    if (Array.isArray(v) && i >= 0) v.splice(i, 1);
  },
  'void clear()': (_m: Machine, p: Place) => {
    const v = p.get();
    if (v instanceof Map) v.clear();
    else if (Array.isArray(v)) v.length = 0;
    else if (v !== undefined) p.put(null);
  },
  'size_t memoryUsage()': () => 0,
};
const VARIANT: LibClass = { make: { '()': Place.fresh }, methods: { ...COMMON, 'JsonVariant item_(int i)': (_m: Machine, p: Place, i: number) => p.at(i) } };
const LIST: LibClass = VARIANT;
interface Pair {
  name: string;
  value: Place;
}
const THING: LibClass = {
  make: { '()': Place.fresh },
  methods: {
    ...COMMON,
    'JsonPair item_(int i)': (_m: Machine, p: Place, i: number): Pair => {
      const v = p.get();
      const name = v instanceof Map ? [...v.keys()][i]! : '';
      return { name, value: p.named(name) };
    },
  },
};
const room = (): Place => Place.fresh();
const DOCUMENT: LibClass = {
  make: { '()': room, '(size_t bytes)': room },
  methods: {
    ...COMMON,
    'JsonVariant item_(int i)': (_m: Machine, p: Place, i: number) => p.at(i),
    'JsonDocument as_JsonDocument()': (_m: Machine, p: Place) => Place.fresh().made(copyJson(p.get() ?? null)),
    'size_t capacity()': () => 0,
    'bool overflowed()': () => 0,
    'bool garbageCollect()': () => 1,
    'void shrinkToFit()': () => 0,
    'void clear()': (_m: Machine, p: Place) => p.put(null),
  },
};

/** What reading a text has told. */
class Report {
  readonly number: number;
  constructor(number: number) {
    this.number = number;
  }
  get name(): string {
    return PROBLEMS[this.number]!;
  }
  toText(): string {
    return this.name;
  }
}
const REPORT: LibClass = {
  make: {},
  methods: {
    'bool truth()': (_m: Machine, r: Report) => r.number !== OK,
    'const char* c_str()': (_m: Machine, r: Report) => chars(r.name),
    'const char* f_str()': (_m: Machine, r: Report) => chars(r.name),
    'int code()': (_m: Machine, r: Report) => r.number,
    'bool operator==(int other)': (_m: Machine, r: Report, n: number) => r.number === n,
    'bool operator!=(int other)': (_m: Machine, r: Report, n: number) => r.number !== n,
  },
};

function take(m: Machine, doc: Place, text: string, by?: Place): Report {
  takes(m, 200 + text.length * 10, 20 + text.length * 0.5);
  const { value, problem } = readJson(text);
  // After a mistake the document is empty.
  doc.put(problem || !by ? value : (sieve(value, by.get()) ?? null));
  if (problem === INVALID) m.world.note('json invalid', `Bu metin JSON değil: ${text.slice(0, 60)}`, `This text is not JSON: ${text.slice(0, 60)}`);
  else if (problem === INCOMPLETE) m.world.note('json short', `JSON metni yarıda bitiyor: ...${text.slice(-40)}`, `The JSON text ends too early: ...${text.slice(-40)}`);
  return new Report(problem);
}
/** Reads from a line, and only as far as the value goes. */
function takeFrom(m: Machine, doc: Place, from: { inbox(m: Machine): number[]; timeout: number }, by?: Place): number {
  let [seen, until] = [-1, 0];
  return poll(m, () => {
    const box = from.inbox(m);
    if (box.length !== seen) {
      seen = box.length;
      until = m.time + from.timeout * 1000;
      const { problem, end } = readJson(String.fromCharCode(...box));
      if (problem !== EMPTY && problem !== INCOMPLETE) return take(m, doc, String.fromCharCode(...box.splice(0, end || box.length)), by);
    }
    return m.time < until ? undefined : take(m, doc, String.fromCharCode(...box.splice(0)), by);
  });
}

type Out = { write(m: Machine, bytes: string): number };
/** The functions that write a document, once in one line and once for people. */
const writers = (name: string, tab: string): Functions => {
  const text = (m: Machine, p: Place): string => {
    const t = writeJson(p.get(), tab);
    takes(m, 100 + t.length * 8, 10 + t.length * 0.4);
    return t;
  };
  return {
    [`size_t serializeJson${name}(JsonVariant doc, String& to)`]: (m: Machine, p: Place, to: Ref) => (to.at[to.i] = text(m, p)).length,
    [`size_t serializeJson${name}(JsonVariant doc, Print to)`]: (m: Machine, p: Place, to: Out) => {
      const t = text(m, p);
      to.write(m, t);
      return t.length;
    },
    [`size_t serializeJson${name}(JsonVariant doc, char* to, size_t room)`]: (m: Machine, p: Place, to: Ref, n: number) => put(m, to, text(m, p), n),
    [`size_t serializeJson${name}(JsonVariant doc, char* to)`]: (m: Machine, p: Place, to: Ref) => put(m, to, text(m, p), to.at.length - to.i),
    [`size_t measureJson${name}(JsonVariant doc)`]: (m: Machine, p: Place) => text(m, p).length,
  };
};
const put = (m: Machine, to: Ref, text: string, n: number): number => {
  if (text.length + 1 > n) m.world.note('json room', `JSON metni ${text.length} harf, ama yer ${n} harflik: sonu kesildi. Diziyi büyüt ya da String kullan.`, `The JSON text has ${text.length} letters, but there is room for ${n}: the end is cut off. Make the list bigger or use a String.`);
  putChars(m, to, text.slice(0, n - 1), n);
  return Math.min(text.length, n - 1);
};

const reader = 'DeserializationError deserializeJson(JsonDocument doc';
const bytes = (m: Machine, p: Place, r: unknown, n: number, by?: Place) => take(m, p, bytesOf(r, n).replace(/\0[\s\S]*$/, ''), by);
/** Reads and writes JSON, the way in which programs send each other values. */
export const ARDUINO_JSON: Library = {
  needs: ['IPAddress.h'],
  classes: {
    JsonVariant: VARIANT,
    JsonArray: LIST,
    JsonObject: THING,
    JsonDocument: DOCUMENT,
    JsonPair: {
      make: {},
      methods: { 'JsonString key()': (_m: Machine, p: Pair) => ({ toText: () => p.name }), 'JsonVariant value()': (_m: Machine, p: Pair) => p.value },
    },
    JsonString: {
      make: {},
      methods: {
        'const char* c_str()': (_m: Machine, s: { toText(): string }) => chars(s.toText()),
        'const char* as_chars()': (_m: Machine, s: { toText(): string }) => chars(s.toText()),
        'size_t size()': (_m: Machine, s: { toText(): string }) => s.toText().length,
        'bool operator==(text other)': (_m: Machine, s: { toText(): string }, o: string) => s.toText() === o,
      },
    },
    JsonReady_: { make: {}, methods: {} },
    JsonFilter_: { make: {}, methods: {} },
    DeserializationError: REPORT,
  },
  functions: {
    [`${reader}, text input)`]: (m: Machine, p: Place, text: string) => take(m, p, text),
    [`${reader}, const char* input, size_t length)`]: bytes,
    [`${reader}, const uint8_t* input, size_t length)`]: bytes,
    [`${reader}, const uint8_t* input)`]: (m: Machine, p: Place, r: Ref) => bytes(m, p, r, r.at.length - r.i),
    [`${reader}, Stream input)`]: (m: Machine, p: Place, s: Parameters<typeof takeFrom>[2]) => takeFrom(m, p, s),
    [`${reader}, text input, JsonFilter_ by)`]: (m: Machine, p: Place, text: string, by: Place) => take(m, p, text, by),
    [`${reader}, Stream input, JsonFilter_ by)`]: (m: Machine, p: Place, s: Parameters<typeof takeFrom>[2], by: Place) => takeFrom(m, p, s, by),
    'JsonFilter_ DeserializationOption::Filter(JsonDocument by)': (_m: Machine, by: Place) => by,
    'JsonReady_ serialized(text value)': (_m: Machine, text: string) => new Ready(text),
    // A place in the memory for each value: 8 bytes on the small boards, 16 on the others.
    'int JSON_OBJECT_SIZE(int count)': (m: Machine, n: number) => n * (m.world.chip.family === 'avr' ? 8 : 16),
    'int JSON_ARRAY_SIZE(int count)': (m: Machine, n: number) => n * (m.world.chip.family === 'avr' ? 8 : 16),
    'int JSON_STRING_SIZE(int count)': (_m: Machine, n: number) => n + 1,
    ...writers('', ''),
    ...writers('Pretty', '  '),
  },
  constants: Object.fromEntries(PROBLEMS.map((name, i) => [`DeserializationError::${name}`, i])),
  code: 'typedef JsonDocument StaticJsonDocument; typedef JsonDocument DynamicJsonDocument; typedef JsonObject JsonObjectConst; typedef JsonArray JsonArrayConst; typedef JsonVariant JsonVariantConst; typedef JsonPair JsonPairConst;',
};

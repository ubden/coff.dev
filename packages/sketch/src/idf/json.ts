import { charsText } from '../compile.ts';
import { putChars, takes } from '../core.ts';
import { chars } from '../libraries/net-base.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { put } from './kit.ts';

/** cJSON.h, the component json: a text with names and values becomes a tree, and the other way round. */

const [FALSE, TRUE, NULL, NUMBER, STRING, ARRAY, OBJECT, RAW, LENT, FIXED] = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512];
const DEEPEST = 1000;
const [TOP, BOTTOM] = [2_147_483_647, -2_147_483_648];

/** The fields of a cJSON in their order. An address is a Ref or 0. */
type Link = Ref | 0;
type Node = [next: Link, prev: Link, child: Link, type: number, text: unknown, whole: number, number: number, name: unknown];
const [NEXT, PREV, CHILD, TYPE, TEXT, WHOLE, VALUE, NAME] = [0, 1, 2, 3, 4, 5, 6, 7] as const;
const node = (r: unknown): Node | undefined => (r instanceof Ref ? (r.at[r.i] as Node) : undefined);
const make = (type: number, text: unknown = 0, number = 0): Ref => new Ref([[0, 0, 0, type, text, whole(number), number, 0] satisfies Node], 0);
const whole = (n: number): number => (n >= TOP ? TOP : n <= BOTTOM ? BOTTOM : Math.trunc(n) || 0);
const kindOf = (r: unknown): number => (node(r)?.[TYPE] ?? 0) & 255;
const same = (a: unknown, b: unknown): boolean => a instanceof Ref && b instanceof Ref && a.at === b.at && a.i === b.i;

function* children(of: unknown): Generator<Ref> {
  for (let c = node(of)?.[CHILD]; c instanceof Ref; c = node(c)![NEXT]) yield c;
}
/** Puts it at the end. The first one knows the last one. */
function append(to: unknown, item: unknown): number {
  const [up, it] = [node(to), node(item)];
  if (!up || !it || same(to, item)) return 0;
  const first = up[CHILD];
  if (first instanceof Ref) {
    const last = node(first)![PREV] as Ref;
    node(last)![NEXT] = item as Ref;
    it[PREV] = last;
    node(first)![PREV] = item as Ref;
  } else {
    up[CHILD] = item as Ref;
    it[PREV] = item as Ref;
    it[NEXT] = 0;
  }
  return 1;
}
/** Takes it out of its list. */
function detach(from: unknown, item: unknown): unknown {
  const [up, it] = [node(from), node(item)];
  const first = up && node(up[CHILD]);
  if (!up || !it || !first) return 0;
  const { [NEXT]: next, [PREV]: prev } = it;
  if (it === first) {
    up[CHILD] = next;
    if (next) node(next)![PREV] = prev;
  } else {
    node(prev)![NEXT] = next;
    (next ? node(next)! : first)[PREV] = prev;
  }
  it[NEXT] = it[PREV] = 0;
  return item;
}
/** Puts another one into its place. */
function replace(from: unknown, item: unknown, by: unknown): number {
  const [up, it, fresh] = [node(from), node(item), node(by)];
  if (!up?.[CHILD] || !it || !fresh) return 0;
  if (it === fresh) return 1;
  const only = same(it[PREV], item);
  fresh[NEXT] = it[NEXT];
  fresh[PREV] = only ? (by as Ref) : it[PREV];
  if (same(up[CHILD], item)) up[CHILD] = by as Ref;
  else node(it[PREV])![NEXT] = by as Ref;
  const after = it[NEXT] ? node(it[NEXT])! : node(up[CHILD])!;
  if (!only) after[PREV] = by as Ref;
  it[NEXT] = it[PREV] = 0;
  return 1;
}
const nth = (of: unknown, at: number): Ref | 0 => {
  let n = at;
  if (n >= 0) for (const c of children(of)) if (!n--) return c;
  return 0;
};
/** Without `exact` big and small letters are the same. */
function named(m: Machine, of: unknown, name: unknown, exact = false): Ref | 0 {
  if (!(name instanceof Ref)) return 0;
  const words = charsText(m, name);
  for (const c of children(of)) {
    const own = node(c)![NAME];
    if (!(own instanceof Ref)) continue;
    const text = charsText(m, own);
    if (exact ? text === words : text.toLowerCase() === words.toLowerCase()) return c;
  }
  return 0;
}
/** Under a name in an object. */
function enter(m: Machine, to: unknown, name: unknown, item: unknown, type = 0): number {
  const it = node(item);
  if (!node(to) || !it || !(name instanceof Ref) || same(to, item)) return 0;
  it[NAME] = type & FIXED ? name : chars(charsText(m, name));
  it[TYPE] |= type;
  return append(to, item);
}

// From text

/** The place at which the last text stopped to make sense. */
const broken = new WeakMap<Machine, Ref>();
const ESCAPES: Record<string, string> = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\', '/': '/' };
const utf8 = (code: number): string => String.fromCharCode(...(code < 0x80 ? [code] : code < 0x800 ? [0xc0 | (code >> 6), 0x80 | (code & 63)] : code < 0x10000 ? [0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63)] : [0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63)]));

class Parser {
  at = 0;
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
  skip(): void {
    while (this.at < this.text.length && this.text.charCodeAt(this.at) <= 32) this.at++;
  }
  /** The words between two quotation marks, as bytes. */
  string(): string | undefined {
    const { text } = this;
    if (text[this.at] !== '"') return undefined;
    let out = '';
    let i = this.at + 1;
    for (; i < text.length && text[i] !== '"'; i++) {
      if (text[i] !== '\\') {
        out += text[i];
        continue;
      }
      const sign = text[++i] ?? '';
      if (sign !== 'u') {
        if (!(sign in ESCAPES)) return (this.at = i - 1), undefined;
        out += ESCAPES[sign];
        continue;
      }
      const four = (from: number): number => (/^[\da-f]{4}$/i.test(text.slice(from, from + 4)) ? parseInt(text.slice(from, from + 4), 16) : NaN);
      let code = four(i + 1);
      const from = i - 1;
      i += 4;
      if (code >= 0xd800 && code < 0xdc00) {
        const low = text.slice(i + 1, i + 3) === '\\u' ? four(i + 3) : NaN;
        code = low >= 0xdc00 && low < 0xe000 ? 0x10000 + ((code & 1023) << 10) + (low & 1023) : NaN;
        i += 6;
      } else if (code >= 0xdc00 && code < 0xe000) code = NaN;
      if (Number.isNaN(code)) return (this.at = from), undefined;
      out += utf8(code);
    }
    if (i >= text.length) return undefined;
    this.at = i + 1;
    return out;
  }
  value(depth = 0): Ref | undefined {
    const { text, at } = this;
    for (const [word, type] of [['null', NULL], ['false', FALSE], ['true', TRUE]] as const) {
      if (!text.startsWith(word, at)) continue;
      this.at += word.length;
      const it = make(type);
      if (type === TRUE) node(it)![WHOLE] = 1;
      return it;
    }
    const c = text[at];
    if (c === '"') {
      const words = this.string();
      return words === undefined ? undefined : make(STRING, chars(words));
    }
    if (c === '-' || (c !== undefined && c >= '0' && c <= '9')) {
      const digits = /^-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?/.exec(text.slice(at, at + 64))?.[0];
      if (!digits) return undefined;
      this.at += digits.length;
      return make(NUMBER, 0, Number(digits));
    }
    if ((c !== '[' && c !== '{') || depth >= DEEPEST) return undefined;
    const [it, end] = [make(c === '[' ? ARRAY : OBJECT), c === '[' ? ']' : '}'];
    this.at++;
    this.skip();
    if (text[this.at] === end) return this.at++, it;
    for (;;) {
      this.skip();
      let name: string | undefined;
      if (end === '}') {
        name = this.string();
        if (name === undefined) return undefined;
        this.skip();
        if (text[this.at] !== ':') return undefined;
        this.at++;
        this.skip();
      }
      const one = this.value(depth + 1);
      if (!one) return undefined;
      if (name !== undefined) node(one)![NAME] = chars(name);
      append(it, one);
      this.skip();
      if (text[this.at] === ',') this.at++;
      else if (text[this.at] === end) return this.at++, it;
      else return undefined;
    }
  }
}
function parse(m: Machine, from: unknown, most: number, end: unknown, whole: number): unknown {
  broken.delete(m);
  if (!(from instanceof Ref) || !most) return 0;
  const text = most === Infinity ? charsText(m, from) : String.fromCharCode(...(from.at.slice(from.i, from.i + most) as number[])).replace(/\0[^]*/, '');
  takes(m, text.length * 40 + 400, text.length * 3 + 100);
  const p = new Parser(text);
  if (text.startsWith('\xef\xbb\xbf')) p.at = 3;
  p.skip();
  const it = p.value();
  if (it && whole) p.skip();
  const place = new Ref(from.at, from.i + Math.min(p.at, Math.max(0, text.length - (it ? 0 : 1))));
  put(end, place);
  if (it && !(whole && p.at < text.length)) return it;
  broken.set(m, place);
  const near = text.slice(Math.max(0, p.at - 12), p.at + 12).replace(/[^ -~]/g, ' ').trim();
  m.world.note('cjson parse', text.trim() ? `cJSON_Parse metni okuyamadı ve NULL verdi. Yazım ${p.at + 1}. harfte bozuluyor${near ? `: ${near}` : ''}. Sonucu kullanmadan önce if (root == NULL) ile bak.` : 'cJSON_Parse boş bir metin aldı ve NULL verdi. Sonucu kullanmadan önce if (root == NULL) ile bak.', text.trim() ? `cJSON_Parse could not read the text and gave NULL. It goes wrong at letter ${p.at + 1}${near ? `: ${near}` : ''}. Look at the result with if (root == NULL) before you use it.` : 'cJSON_Parse got an empty text and gave NULL. Look at the result with if (root == NULL) before you use it.');
  return 0;
}

// To text

const quoted = (words: string): string => `"${words.replace(/["\\\0-\x1f]/g, (c) => ({ '"': '\\"', '\\': '\\\\', '\b': '\\b', '\f': '\\f', '\n': '\\n', '\r': '\\r', '\t': '\\t' })[c] ?? `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}"`;
/** As `%1.15g` writes it. */
function general(n: number, digits: number): string {
  const [front, power] = n.toExponential(digits - 1).split('e') as [string, string];
  const e = Number(power);
  const bare = (t: string): string => (t.includes('.') ? t.replace(/\.?0+$/, '') : t);
  return e < -4 || e >= digits ? `${bare(front)}e${e < 0 ? '-' : '+'}${String(Math.abs(e)).padStart(2, '0')}` : bare(n.toFixed(Math.max(0, digits - 1 - e)));
}
const near = (a: number, b: number): boolean => Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * Number.EPSILON;
function numberText(it: Node): string {
  const n = it[VALUE];
  if (!Number.isFinite(n)) return 'null';
  if (n === it[WHOLE]) return String(it[WHOLE]);
  const short = general(n, 15);
  return near(Number(short), n) ? short : general(n, 17);
}
function print(m: Machine, r: unknown, nice: boolean, depth = 0): string | undefined {
  const it = node(r);
  if (!it || depth > DEEPEST) return undefined;
  const [line, tab] = nice ? ['\n', '\t'] : ['', ''];
  const inner = (c: Ref): string | undefined => print(m, c, nice, depth + 1);
  switch (it[TYPE] & 255) {
    case NULL:
      return 'null';
    case FALSE:
      return 'false';
    case TRUE:
      return 'true';
    case NUMBER:
      return numberText(it);
    case RAW:
      return it[TEXT] instanceof Ref ? charsText(m, it[TEXT] as Ref) : undefined;
    case STRING:
      return quoted(charsText(m, it[TEXT] as Ref));
    case ARRAY: {
      const all = [...children(r)].map(inner);
      return all.includes(undefined) ? undefined : `[${all.join(nice ? ', ' : ',')}]`;
    }
    case OBJECT: {
      const all = [...children(r)].map((c) => {
        const text = inner(c);
        return text === undefined ? undefined : `${tab.repeat(depth + 1)}${quoted(charsText(m, node(c)![NAME] as Ref))}:${tab}${text}`;
      });
      return all.includes(undefined) ? undefined : `{${line}${all.join(`,${line}`)}${all.length ? line : ''}${tab.repeat(depth)}}`;
    }
    default:
      return undefined;
  }
}
const printed = (nice: boolean) => (m: Machine, r: unknown): unknown => {
  const text = print(m, r, nice);
  if (text === undefined) return 0;
  takes(m, text.length * 40 + 400, text.length * 3 + 100);
  return chars(text);
};

// The rest

function copy(m: Machine, r: unknown, deep: number, depth = 0): Ref | 0 {
  const it = node(r);
  if (!it || depth > DEEPEST) return 0;
  const fresh = make(it[TYPE] & ~LENT, it[TEXT] instanceof Ref ? chars(charsText(m, it[TEXT] as Ref)) : 0, it[VALUE]);
  const twin = node(fresh)!;
  twin[WHOLE] = it[WHOLE];
  twin[NAME] = it[NAME] instanceof Ref ? (it[TYPE] & FIXED ? it[NAME] : chars(charsText(m, it[NAME] as Ref))) : 0;
  if (deep) for (const c of children(r)) append(fresh, copy(m, c, deep, depth + 1));
  return fresh;
}
function alike(m: Machine, a: unknown, b: unknown, exact: boolean): boolean {
  const [x, y] = [node(a), node(b)];
  const kind = kindOf(a);
  if (!x || !y || kind !== kindOf(b)) return false;
  if (x === y || kind === FALSE || kind === TRUE || kind === NULL) return true;
  if (kind === NUMBER) return near(x[VALUE], y[VALUE]);
  if (kind === STRING || kind === RAW) return charsText(m, x[TEXT] as Ref) === charsText(m, y[TEXT] as Ref);
  const [left, right] = [[...children(a)], [...children(b)]];
  if (kind === ARRAY) return left.length === right.length && left.every((c, i) => alike(m, c, right[i], exact));
  const within = (some: Ref[], of: unknown): boolean => some.every((c) => alike(m, c, named(m, of, node(c)![NAME], exact), exact));
  return kind === OBJECT && within(left, b) && within(right, a);
}
/** It is a copy of the item: the tree it stands in must not be used through it. */
const lent = (r: unknown): Ref | 0 => {
  const it = node(r);
  if (!it) return 0;
  const fresh = new Ref([[...it] as Node], 0);
  const twin = node(fresh)!;
  twin[NAME] = twin[NEXT] = twin[PREV] = 0;
  twin[TYPE] = it[TYPE] | LENT;
  return fresh;
};
const list = (from: unknown, count: number, each: (v: unknown) => Ref): Ref | 0 => {
  if (!(from instanceof Ref) || count < 0) return 0;
  const all = make(ARRAY);
  for (let i = 0; i < count; i++) append(all, each(from.at[from.i + i]));
  return all;
};
const is = (...kinds: number[]) => (_m: Machine, r: unknown): number => Number(kinds.includes(kindOf(r)) && node(r) !== undefined);
const copied = (m: Machine, text: unknown): unknown => (text instanceof Ref ? chars(charsText(m, text)) : 0);
const added = (type: (m: Machine, value: never) => Ref) => (m: Machine, to: unknown, name: unknown, value: never): unknown => {
  const item = type(m, value);
  return enter(m, to, name, item) ? item : 0;
};
const bool = (on: unknown): Ref => make(on ? TRUE : FALSE);

const FUNCTIONS: Functions = {
  'cJSON* cJSON_Parse(const char* text)': (m: Machine, text: unknown) => parse(m, text, Infinity, 0, 0),
  'cJSON* cJSON_ParseWithLength(const char* text, size_t count)': (m: Machine, text: unknown, count: number) => parse(m, text, count, 0, 0),
  'cJSON* cJSON_ParseWithOpts(const char* text, const char** end, int whole)': (m: Machine, text: unknown, end: unknown, whole: number) => parse(m, text, Infinity, end, whole),
  'cJSON* cJSON_ParseWithLengthOpts(const char* text, size_t count, const char** end, int whole)': (m: Machine, text: unknown, count: number, end: unknown, whole: number) => parse(m, text, count, end, whole),
  'const char* cJSON_GetErrorPtr()': (m: Machine) => broken.get(m) ?? 0,
  'const char* cJSON_Version()': () => chars('1.7.19'),
  'char* cJSON_Print(const cJSON* item)': printed(true),
  'char* cJSON_PrintUnformatted(const cJSON* item)': printed(false),
  'char* cJSON_PrintBuffered(const cJSON* item, int room, int nice)': (m: Machine, r: unknown, _room: number, nice: number) => printed(!!nice)(m, r),
  'int cJSON_PrintPreallocated(cJSON* item, char* to, int room, int nice)': (m: Machine, r: unknown, to: unknown, room: number, nice: number) => {
    const text = print(m, r, !!nice);
    if (text === undefined || !(to instanceof Ref) || text.length + 1 > room) return 0;
    putChars(m, to, text, room);
    return 1;
  },
  'void cJSON_Delete(cJSON* item)': (m: Machine) => takes(m, 200, 60),
  'void cJSON_free(void* place)': () => undefined,
  'void cJSON_Minify(char* text)': (m: Machine, at: unknown) => {
    if (!(at instanceof Ref)) return;
    const text = charsText(m, at).replace(/"(?:\\[^]|[^"\\])*"|\/\/[^\n]*|\/\*[^]*?\*\/|[ \t\r\n]+/g, (t) => (t.startsWith('"') ? t : ''));
    putChars(m, at, text);
  },

  'int cJSON_GetArraySize(const cJSON* list)': (_m: Machine, r: unknown) => [...children(r)].length,
  'cJSON* cJSON_GetArrayItem(const cJSON* list, int at)': (_m: Machine, r: unknown, at: number) => nth(r, at),
  'cJSON* cJSON_GetObjectItem(const cJSON* object, const char* name)': (m: Machine, r: unknown, name: unknown) => named(m, r, name),
  'cJSON* cJSON_GetObjectItemCaseSensitive(const cJSON* object, const char* name)': (m: Machine, r: unknown, name: unknown) => named(m, r, name, true),
  'int cJSON_HasObjectItem(const cJSON* object, const char* name)': (m: Machine, r: unknown, name: unknown) => Number(named(m, r, name) !== 0),
  'char* cJSON_GetStringValue(const cJSON* item)': (_m: Machine, r: unknown) => (kindOf(r) === STRING ? node(r)![TEXT] : 0),
  'double cJSON_GetNumberValue(const cJSON* item)': (_m: Machine, r: unknown) => (kindOf(r) === NUMBER ? node(r)![VALUE] : NaN),
  'int cJSON_IsInvalid(const cJSON* item)': is(0),
  'int cJSON_IsFalse(const cJSON* item)': is(FALSE),
  'int cJSON_IsTrue(const cJSON* item)': is(TRUE),
  'int cJSON_IsBool(const cJSON* item)': is(FALSE, TRUE),
  'int cJSON_IsNull(const cJSON* item)': is(NULL),
  'int cJSON_IsNumber(const cJSON* item)': is(NUMBER),
  'int cJSON_IsString(const cJSON* item)': is(STRING),
  'int cJSON_IsArray(const cJSON* item)': is(ARRAY),
  'int cJSON_IsObject(const cJSON* item)': is(OBJECT),
  'int cJSON_IsRaw(const cJSON* item)': is(RAW),

  'cJSON* cJSON_CreateNull()': () => make(NULL),
  'cJSON* cJSON_CreateTrue()': () => make(TRUE),
  'cJSON* cJSON_CreateFalse()': () => make(FALSE),
  'cJSON* cJSON_CreateBool(int on)': (_m: Machine, on: number) => bool(on),
  'cJSON* cJSON_CreateNumber(double n)': (_m: Machine, n: number) => make(NUMBER, 0, n),
  'cJSON* cJSON_CreateString(const char* text)': (m: Machine, text: unknown) => make(STRING, copied(m, text)),
  'cJSON* cJSON_CreateRaw(const char* text)': (m: Machine, text: unknown) => make(RAW, copied(m, text)),
  'cJSON* cJSON_CreateArray()': () => make(ARRAY),
  'cJSON* cJSON_CreateObject()': () => make(OBJECT),
  'cJSON* cJSON_CreateStringReference(const char* text)': (_m: Machine, text: unknown) => make(STRING | LENT, text),
  'cJSON* cJSON_CreateObjectReference(const cJSON* child)': (_m: Machine, child: unknown) => {
    const it = make(OBJECT | LENT);
    node(it)![CHILD] = child as Link;
    return it;
  },
  'cJSON* cJSON_CreateArrayReference(const cJSON* child)': (_m: Machine, child: unknown) => {
    const it = make(ARRAY | LENT);
    node(it)![CHILD] = child as Link;
    return it;
  },
  'cJSON* cJSON_CreateIntArray(const int* from, int count)': (_m: Machine, from: unknown, count: number) => list(from, count, (v) => make(NUMBER, 0, v as number)),
  'cJSON* cJSON_CreateFloatArray(const float* from, int count)': (_m: Machine, from: unknown, count: number) => list(from, count, (v) => make(NUMBER, 0, v as number)),
  'cJSON* cJSON_CreateDoubleArray(const double* from, int count)': (_m: Machine, from: unknown, count: number) => list(from, count, (v) => make(NUMBER, 0, v as number)),
  'cJSON* cJSON_CreateStringArray(const char** from, int count)': (m: Machine, from: unknown, count: number) => list(from, count, (v) => make(STRING, copied(m, v))),

  'int cJSON_AddItemToArray(cJSON* list, cJSON* item)': (_m: Machine, r: unknown, item: unknown) => append(r, item),
  'int cJSON_AddItemToObject(cJSON* object, const char* name, cJSON* item)': enter,
  'int cJSON_AddItemToObjectCS(cJSON* object, const char* name, cJSON* item)': (m: Machine, r: unknown, name: unknown, item: unknown) => enter(m, r, name, item, FIXED),
  'int cJSON_AddItemReferenceToArray(cJSON* list, cJSON* item)': (_m: Machine, r: unknown, item: unknown) => append(r, lent(item)),
  'int cJSON_AddItemReferenceToObject(cJSON* object, const char* name, cJSON* item)': (m: Machine, r: unknown, name: unknown, item: unknown) => enter(m, r, name, lent(item)),
  'cJSON* cJSON_AddNullToObject(cJSON* object, const char* name)': added(() => make(NULL)),
  'cJSON* cJSON_AddTrueToObject(cJSON* object, const char* name)': added(() => make(TRUE)),
  'cJSON* cJSON_AddFalseToObject(cJSON* object, const char* name)': added(() => make(FALSE)),
  'cJSON* cJSON_AddBoolToObject(cJSON* object, const char* name, int on)': added((_m, on: number) => bool(on)),
  'cJSON* cJSON_AddNumberToObject(cJSON* object, const char* name, double n)': added((_m, n: number) => make(NUMBER, 0, n)),
  'cJSON* cJSON_AddStringToObject(cJSON* object, const char* name, const char* text)': added((m, text: unknown) => make(STRING, copied(m, text))),
  'cJSON* cJSON_AddRawToObject(cJSON* object, const char* name, const char* text)': added((m, text: unknown) => make(RAW, copied(m, text))),
  'cJSON* cJSON_AddObjectToObject(cJSON* object, const char* name)': added(() => make(OBJECT)),
  'cJSON* cJSON_AddArrayToObject(cJSON* object, const char* name)': added(() => make(ARRAY)),

  'cJSON* cJSON_DetachItemViaPointer(cJSON* from, cJSON* item)': (_m: Machine, r: unknown, item: unknown) => detach(r, item),
  'cJSON* cJSON_DetachItemFromArray(cJSON* list, int at)': (_m: Machine, r: unknown, at: number) => detach(r, nth(r, at)),
  'cJSON* cJSON_DetachItemFromObject(cJSON* object, const char* name)': (m: Machine, r: unknown, name: unknown) => detach(r, named(m, r, name)),
  'cJSON* cJSON_DetachItemFromObjectCaseSensitive(cJSON* object, const char* name)': (m: Machine, r: unknown, name: unknown) => detach(r, named(m, r, name, true)),
  'void cJSON_DeleteItemFromArray(cJSON* list, int at)': (_m: Machine, r: unknown, at: number) => void detach(r, nth(r, at)),
  'void cJSON_DeleteItemFromObject(cJSON* object, const char* name)': (m: Machine, r: unknown, name: unknown) => void detach(r, named(m, r, name)),
  'void cJSON_DeleteItemFromObjectCaseSensitive(cJSON* object, const char* name)': (m: Machine, r: unknown, name: unknown) => void detach(r, named(m, r, name, true)),
  'int cJSON_InsertItemInArray(cJSON* list, int at, cJSON* item)': (_m: Machine, r: unknown, at: number, item: unknown) => {
    const [after, it] = [nth(r, at), node(item)];
    if (at < 0 || !it) return 0;
    if (!after) return append(r, item);
    const old = node(after)!;
    const first = same(node(r)![CHILD], after);
    it[NEXT] = after;
    it[PREV] = old[PREV];
    if (first) node(r)![CHILD] = item as Ref;
    else node(old[PREV])![NEXT] = item as Ref;
    old[PREV] = item as Ref;
    return 1;
  },
  'int cJSON_ReplaceItemViaPointer(cJSON* from, cJSON* item, cJSON* by)': (_m: Machine, r: unknown, item: unknown, by: unknown) => replace(r, item, by),
  'int cJSON_ReplaceItemInArray(cJSON* list, int at, cJSON* by)': (_m: Machine, r: unknown, at: number, by: unknown) => replace(r, nth(r, at), by),
  'int cJSON_ReplaceItemInObject(cJSON* object, const char* name, cJSON* by)': (m: Machine, r: unknown, name: unknown, by: unknown) => (node(by) && name instanceof Ref ? ((node(by)![NAME] = copied(m, name)), replace(r, named(m, r, name), by)) : 0),
  'int cJSON_ReplaceItemInObjectCaseSensitive(cJSON* object, const char* name, cJSON* by)': (m: Machine, r: unknown, name: unknown, by: unknown) => (node(by) && name instanceof Ref ? ((node(by)![NAME] = copied(m, name)), replace(r, named(m, r, name, true), by)) : 0),
  'cJSON* cJSON_Duplicate(const cJSON* item, int deep)': copy,
  'int cJSON_Compare(const cJSON* a, const cJSON* b, int exact)': (m: Machine, a: unknown, b: unknown, exact: number) => Number(alike(m, a, b, !!exact)),
  'double cJSON_SetNumberHelper(cJSON* item, double n)': (_m: Machine, r: unknown, n: number) => {
    const it = node(r);
    if (it) [it[WHOLE], it[VALUE]] = [whole(n), n];
    return n;
  },
  'char* cJSON_SetValuestring(cJSON* item, const char* text)': (m: Machine, r: unknown, text: unknown) => {
    const it = node(r);
    if (!it || !(it[TYPE] & STRING) || it[TYPE] & LENT || !(text instanceof Ref)) return 0;
    return (it[TEXT] = copied(m, text));
  },
};

export const CJSON: Library = {
  functions: FUNCTIONS,
  constants: { cJSON_Invalid: 0, cJSON_False: FALSE, cJSON_True: TRUE, cJSON_NULL: NULL, cJSON_Number: NUMBER, cJSON_String: STRING, cJSON_Array: ARRAY, cJSON_Object: OBJECT, cJSON_Raw: RAW, cJSON_IsReference: LENT, cJSON_StringIsConst: FIXED, CJSON_VERSION_MAJOR: 1, CJSON_VERSION_MINOR: 7, CJSON_VERSION_PATCH: 19, CJSON_NESTING_LIMIT: DEEPEST },
  code: `struct cJSON { cJSON *next; cJSON *prev; cJSON *child; int type; char *valuestring; int valueint; double valuedouble; char *string; };
typedef int cJSON_bool;`,
};

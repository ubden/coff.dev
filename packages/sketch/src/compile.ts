import type { Text } from '@coff/catalog';
import { decimals } from './decimals.ts';
import { isPrint, noStream, printTo, withBases } from './bases.ts';
import { exactly, long } from './exact.ts';
import { fileOf, placed } from './files.ts';
import { fromBytes, lex, toBytes, type Lexed, type Token } from './lex.ts';
import { findKind, keepKind, seenAs, united } from './libraries/radio-bytes.ts';
import { HOMES, STD } from './libraries/std.ts';
import { signature, standIn, typeOf, type LibClass, type Library, type Signature } from './library.ts';
import { shape } from './memory.ts';
import { copy, FnRef, Kind, Op, Ref, wrap, type Chip, type Code, type FnInfo, type Machine, type Native } from './machine.ts';
import { missing, parse, takings, type Home, type Program, type Taking } from './parse.ts';
import { closest, fail, SketchError, written, type Problem, type Spot } from './problem.ts';
import { stay } from './sleep.ts';
import { facing, serves } from './stream.ts';
import { ANY, BOOL, CORE_FIELD, coreOf, isA, isChars, isNum, isText, isWhole, line, methodsOf, MORE, route, ownName, sameType, sizeOf, spaceOf, spacesOf, STRING, tailOf, typeName, VOID, type Arg, type Decl, type Expr, type Fn, type Num, type Route, type Sizes, type Stmt, type Struct, type Template, type Type, type Veil } from './types.ts';
import { join, type More } from './units.ts';

export interface Setting {
  sizes: Sizes;
  /** Headers by name. The one without a name is always there. */
  libraries: Record<string, Library>;
  /** The kind of chip, for libraries that not every board has. */
  family?: Chip['family'];
  /** Libraries that the core of this board includes by itself. */
  always?: Library[];
  /** Names the board gives a number: A0, LED_BUILTIN. */
  names?: Record<string, number>;
  /** What `#ifdef` can ask for. */
  macros?: Record<string, string>;
  /** What to say about names that this board does not have. */
  hints?: Record<string, Text>;
  /** The function that such a program begins with, and ends with. Without it that is setup, and loop again and again. */
  entry?: string;
  /** What comes after the end of that function. Without it the program is over. */
  over?: Native;
  /** Names that the libraries have but that such a program does not know, and what it has in their place. */
  away?: Record<string, Text>;
  /** The main file is written in C. */
  plain?: boolean;
  /** The files of the program lie in main/ and components/, as in a project of ESP-IDF. */
  folders?: boolean;
  /** What becomes of the words of the program before they are read, and what there is to say about it. */
  words?: (tokens: readonly Token[], say: (hint: Problem) => void) => Token[];
}

export interface Compiled {
  code: Code;
  warnings: Problem[];
  /** Bytes that the variables outside of the functions take. */
  bytes: number;
  /** Variables outside of the functions whose values can be shown while the program runs. */
  variables: Variable[];
  /** Lines at which a statement starts, where the program can stop. */
  lines: ReadonlySet<number>;
  /** Names of its files. The first one is the program itself and has none. */
  files: readonly string[];
}

export interface Variable {
  name: string;
  slot: number;
  type: Type;
}

/** An object for which something runs when it goes. `unsure`: it may never have come, then its place holds a zero. */
interface Mortal {
  slot: number;
  type: Type;
  unsure?: boolean;
}

interface Var {
  /** `taken`: a lambda took it along from the function around it. */
  where: 'local' | 'global' | 'taken';
  slot: number;
  type: Type;
  isConst?: boolean | undefined;
  /** Known before the program runs. */
  value?: number;
  /** Only its value is known here, not where it lies. */
  bare?: boolean;
  veil?: Veil | undefined;
}

/** What the function that is being written can see around itself. */
interface Around {
  fn: Fn | undefined;
  scopes: Map<string, Var>[];
  /** For a lambda: the function it stands in. */
  around: Around | undefined;
  taken: Taken | undefined;
}

/** What a lambda takes along. It lies in one list, which waits in the first free place of the lambda. */
interface Taken {
  how: Taking;
  slot: number;
  /** In the order of the list. The object of the class is called `this`. */
  list: { name: string; ref: boolean; v: Var }[];
}

/** Where a value lies. `at`: its list and its index are on the stack. */
type Place = { k: 'local' | 'global'; slot: number; type: Type } | { k: 'at'; type: Type } | ({ k: 'register' } & Register);
/** A number inside of the chip. */
interface Register {
  name: string;
  type: Type;
  how: NonNullable<Library['registers']>;
}

const WRAPS = [Op.I8, Op.U8, Op.I16, Op.U16, Op.I32, Op.U32];
const kindOf = (t: Num): number => (t.size === 1 ? 0 : t.size === 2 ? 2 : 4) + (t.signed ? 0 : 1);

/** The method by which a class that prints is known. */
const PRINT = 'size_t print(any value)';
// Texts out of numbers, as the class String makes them.
const wholeText: Native = (_m, v: number) => String(v);
const charText: Native = (_m, v: number) => String.fromCharCode(v & 255);
const floatText: Native = (_m, v: number) => decimals(v, 2);
const lettersIn: Native = (_m, text: string) => text.length;
const letterAt: Native = (m, text: string, i: number) => (m.world.chip.kind === 'avr' ? (text.charCodeAt(i) << 24) >> 24 : text.charCodeAt(i));
/** Text up to the zero at its end. */
export function charsText(m: Machine, r: unknown): string {
  if (!(r instanceof Ref)) {
    if (r === 0) return '';
    throw new Error('no text');
  }
  // The address of a whole text in a list of texts is the address of its first letter.
  const row = r.at[r.i];
  let [out, { at, i }] = ['', Array.isArray(row) && typeof row[0] === 'number' ? { at: row as unknown[], i: 0 } : r];
  for (; ; i++) {
    const c = at[i];
    if (typeof c !== 'number') return m.stop('Metnin sonundaki sıfır yok. Listede harflerden bir fazla yer olmalı.', 'The text has no zero at its end. The list needs one place more than there are characters.');
    if (c === 0) return out;
    out += String.fromCharCode(c & 255);
  }
}
/** What the board does between two rounds of loop(). */
const between: Native = (m) => {
  m.time += m.world.chip.kind === 'avr' ? 0.4 : 2;
  m.anew();
};
const boxed: Native = (_m, v: unknown) => new Ref([v], 0);
/** Lays a fresh value at an address. */
const putHere: Native = (_m, r: Ref, v: unknown) => ((r.at[r.i] = v), r);
/** How many items lie behind an address. */
const behind: Native = (_m, r: Ref) => r.at.length - r.i;
/** Keeps the first bits of a number. */
const cutTo = (bits: number, signed: boolean) => (v: number): number => (!bits ? 0 : signed ? (v << (32 - bits)) >> (32 - bits) : bits > 31 ? v >>> 0 : (v & (2 ** bits - 1)) >>> 0);
const bitsOf = (bits: number, signed: boolean): Native => {
  const cut = cutTo(bits, signed);
  return (_m, v: number) => cut(v);
};
/** Print and Stream: a function that asks for one of them takes everything that text goes into, or that bytes come out of. */
const takesAll = (t: Type): boolean => t.k === 'lib' && (t.name === 'Print' || t.name === 'Stream');
/** The function that this object brings for a virtual one. */
const brought = (slot: object, kind: number, name: string): Native => (m: Machine, self: unknown[]) => {
  const own = (Array.isArray(self) ? self[kind] : undefined) as Kind | undefined;
  if (!(own instanceof Kind)) return m.stop(`"${name}" çağrıldı ama burada bir nesne yok. Adres boş (nullptr) olabilir.`, `"${name}" was called, but there is no object here. The address may be empty (nullptr).`);
  return own.table.get(slot) ?? m.stop(`"${name}" bu sınıfta yazılmamış (= 0).`, `"${name}" is not written in this class (= 0).`);
};
/** The object of a library inside of one of a class that is built on it, or the address of it. */
const theCore: Native = (_m, v: unknown[] | Ref) => (v instanceof Ref ? new Ref(v.at[v.i] as unknown[], 0) : v[0]);
const held: Native = (_m, v: unknown) => new Ref([v], 0);
const toFlag: Native = (_m, v: { truth?: () => boolean }) => (v?.truth ? Number(v.truth()) : 1);
const stringAt: Native = (m, s: string, i: number) => (i < 0 || i >= s.length ? 0 : m.world.chip.kind === 'avr' ? signedChar(s.charCodeAt(i)) : s.charCodeAt(i));
/** The machine works with 32 bits here. Numbers of 64 bits take the long way: as whole numbers without a limit. */
const big = (v: number): bigint => BigInt(Number.isFinite(v) ? Math.trunc(v) : 0);
const wide = (fit: typeof BigInt.asIntN): Record<string, Native> => {
  // They only look at their numbers, so a loop that waits can still be seen as one.
  const both = (of: (a: bigint, b: bigint) => bigint): ((m: Machine, a: number, b: number) => number) => (m, a, b) => (m.same(), long(fit(64, of(fit(64, exactly(a) ?? big(a)), exactly(b) ?? big(b)))));
  /** Most results are small enough, and only a large one needs all its digits. */
  const sum = (fast: (a: number, b: number) => number, all: (a: bigint, b: bigint) => bigint): Native => {
    const slow = both(all);
    return (m, a: number, b: number) => {
      const v = fast(a, b);
      if (Math.abs(v) > Number.MAX_SAFE_INTEGER) return slow(m, a, b);
      m.same();
      return v;
    };
  };
  return { '*': sum((a, b) => a * b, (a, b) => a * b), '+': sum((a, b) => a + b, (a, b) => a + b), '-': sum((a, b) => a - b, (a, b) => a - b), '&': both((a, b) => a & b), '|': both((a, b) => a | b), '^': both((a, b) => a ^ b), '<<': both((a, b) => a << (b & 63n)), '>>': both((a, b) => a >> (b & 63n)) };
};
const WIDE = { signed: wide(BigInt.asIntN), whole: wide(BigInt.asUintN) };
const stringPut: Native = (_m, r: Ref, i: number, c: number) => {
  const s = r.at[r.i] as string;
  if (i >= 0 && i < s.length) r.at[r.i] = s.slice(0, i) + String.fromCharCode(c & 255) + s.slice(i + 1);
};
const signedChar = (c: number) => (c << 24) >> 24;

/** The types of what a function takes, for libraries that call it back. */
export const paramsOf = new WeakMap<FnInfo, Type[]>();

/** Lambdas that took something along. Each one is a function of its own, with the same code as the others from its place. */
interface Bundle {
  held: unknown[];
  /** The function that made it, while variables of this function are in use. */
  maker?: unknown;
}
const bundles = new WeakMap<Machine, { of: Map<number, Bundle>; used: Map<number, number[]> }>();
/** Numbers of the copies of a lambda. Every start of the program takes the same ones again. */
const copies = new WeakMap<FnInfo[], Map<number, number[]>>();
/** So many different ones of a lambda can be in use. Then the oldest one makes room. */
const BUNDLES = 500;
const inner = (m: Machine) => m as unknown as { fn: number; fp: number; stack: unknown[]; frames: { fp: number }[] };
/** The call in which the function runs whose variable lies here. */
const ownerOf = (m: Machine, place: number): unknown => {
  const { frames } = inner(m);
  let [depth, { fp }] = [frames.length, inner(m)];
  while (depth > 0 && place < fp) fp = frames[--depth]!.fp;
  return frames[depth - 1];
};

/** Ties what a lambda takes along to it. */
const bundle: Native = (m: Machine, f: FnRef, ...held: unknown[]) => {
  let all = bundles.get(m);
  if (!all) bundles.set(m, (all = { of: new Map(), used: new Map() }));
  let used = all.used.get(f.fn);
  if (!used) all.used.set(f.fn, (used = []));
  const same = (a: unknown, b: unknown) => a === b || (a instanceof Ref && b instanceof Ref && a.at === b.at && a.i === b.i);
  const { stack } = inner(m);
  const highest = Math.max(-1, ...held.map((h) => (h instanceof Ref && h.at === stack ? h.i : -1)));
  const maker = highest < 0 ? undefined : ownerOf(m, highest);
  for (const id of used) {
    const one = all.of.get(id)!;
    if (one.maker === maker && held.every((h, i) => same(h, one.held[i]))) return new FnRef(id);
  }
  const { functions } = m.code;
  let pool = copies.get(functions);
  if (!pool) copies.set(functions, (pool = new Map()));
  let mine = pool.get(f.fn);
  if (!mine) pool.set(f.fn, (mine = []));
  let id = used.length < BUNDLES ? mine[used.length] : used.shift();
  if (id === undefined) {
    const info = functions[f.fn]!;
    const twin = { ...info };
    paramsOf.set(twin, paramsOf.get(info)!);
    mine.push((id = functions.push(twin) - 1));
  }
  used.push(id);
  all.of.set(id, { held, maker });
  return new FnRef(id);
};
/** What the lambda that starts here has taken along. */
const unbundle: Native = (m: Machine) => {
  const { fn, frames } = inner(m);
  const one = bundles.get(m)?.of.get(fn);
  if (one?.maker && !frames.includes(one.maker as { fp: number })) m.stop('Bu işlev [&] ile bir fonksiyonun değişkenini kullanıyor, ama o fonksiyon çoktan bitti ve değişkeni artık yok. Değişkeni en üste, fonksiyonların dışına taşı ya da [=] ile kopyasını al.', 'This function uses a variable of another function through [&], but that function has ended and its variable is gone. Move the variable to the top, outside of all functions, or take a copy with [=].');
  return one?.held ?? [];
};

/** Real libraries that are not here yet and are called almost like one that is. Nobody who writes them has made a mistake. */
const OTHERS = new Set(['Adafruit_GPS.h', 'ESPUI.h', 'MQTT.h', 'SevenSeg.h', 'TM1637.h', 'WebSocketServer.h']);

/** The words of the libraries, which are the same each time. Of the board they see only what its chip can do. */
const WORDS = new Map<string, Lexed>();
function library(code: string, macros: Record<string, string> = {}): Lexed {
  const can = Object.entries(macros).filter(([name]) => name.startsWith('CONFIG_') || name.startsWith('SOC_'));
  const key = `${can.join(' ')}\n${code}`;
  const known = WORDS.get(key);
  if (known) return known;
  if (WORDS.size > 15) WORDS.clear();
  const words = lex(code, Object.fromEntries(can));
  WORDS.set(key, words);
  return words;
}

/** What the Arduino core brings, apart from the names that C itself has. */
const PLAIN_C = /^(INT_M|UINT_M|mem|str|is[a-z]|to(upper|lower)$|a(bs|cos|sin|tan2?|to[fil])$|(sin|cos|tan|exp|log|log10|pow|sqrt|sq|floor|ceil|trunc|fabs|fmod|l?round|hypot|cbrt)f?$|s?n?printf|sscanf|rand$|srand$|malloc|calloc|free$|realloc|qsort|NAN$|INFINITY$|M_PI$|size_t|u?int\d)/;

/** Reads a program with all that belongs to it. A mistake says in which file it stands. */
export function compile(source: string, setting: Setting, more: More = {}): Compiled {
  const files: string[] = [];
  try {
    const all = compiled(source, setting, more, files);
    return { ...all, warnings: all.warnings.map((w) => placed({ ...w, text: { tr: written(w.text.tr), en: written(w.text.en) } }, files)) };
  } catch (e) {
    if (e instanceof SketchError && files.length) throw new SketchError(placed(e.problem, files), e.problem.text.tr, e.problem.text.en);
    throw e;
  }
}

function compiled(source: string, setting: Setting, more: More, files: string[]): Compiled {
  const { sizes, libraries } = setting;
  const standard = { avr: '201103L', esp32: '202100L' }[setting.family as string] ?? '201703L';
  const lexed = join(source, more, { __cplusplus: standard, ...setting.macros }, (name) => name in libraries, files, setting.plain, setting.folders);

  // The libraries
  const used: Library[] = [libraries['']!, ...(setting.always ?? [])];
  const seen = new Set(['']);
  const hints: Problem[] = [];
  const include = (name: string, at: Spot | undefined, quoted = false): void => {
    if (seen.has(name)) return;
    seen.add(name);
    const lib = libraries[name];
    if (!lib) {
      if (!at) throw new Error(`a library needs the unknown "${name}"`);
      if (/\.pio\.h$/.test(name)) return fail(at, `"${name}" dosyasını pioasm üretir. İçindekileri kopyala ve bu satırın yerine yapıştır.`, `pioasm makes the file "${name}". Copy what is in it and put it in place of this line.`);
      if (/^M5(Atom|StickC|StickCPlus|Core2|CoreS3|CoreInk|Cardputer|Dial|Paper|Tough|Station|Stamp\w*|Capsule)\.h$/.test(name)) return fail(at, `"${name}" burada yok. <M5Unified.h> bütün M5Stack kartlarında çalışır: M5.begin();, M5.Display ve M5.BtnA orada da var.`, `"${name}" is not here. <M5Unified.h> works on every board of M5Stack: M5.begin();, M5.Display and M5.BtnA exist there too.`);
      const near = OTHERS.has(name) ? undefined : closest(name, Object.keys(libraries));
      if (near) fail(at, `"${name}" bulunamadı. "${near}" mi demek istedin?`, `"${name}" was not found. Did you mean "${near}"?`);
      if (quoted && !OTHERS.has(name)) fail(at, `"${name}" adında bir dosya yok. Adını kontrol et, dosyayı ekle ya da bir kütüphaneyse onu projeye ekle.`, `There is no file "${name}". Check the name, add the file, or if it is a library, add it to the project.`);
      return fail(at, `"${name}" kütüphanesi burada henüz yok. Dosyaları sende varsa projeye kütüphane olarak ekle.`, `The library "${name}" is not here yet. If you have its files, add it to the project as a library.`);
    }
    const why = at && lib.lacks?.(setting.macros ?? {}, seen);
    const use = why && (lib.mine ? lexed.tokens.find((t) => t.kind === 'name' && lib.mine!.test(t.text)) : at);
    if (why && use) fail(use, why.tr, why.en);
    const other = standIn(name, lib, setting.family, setting.macros);
    // An empty name: this board has no radio, and no other library helps.
    if (other === '' && at && name in STD) fail(at, `Bu kartın derleyicisinde C++ kitaplığının "${name}" bölümü yok. Dizi (int liste[10];) kullan ya da ESP32 gibi büyük bir kart seç.`, `The compiler for this board comes without "${name}" of the C++ library. Use a plain list (int list[10];) or choose a larger board such as an ESP32.`);
    if (other === '' && at) {
      // Some of the other boards do have WiFi, but the library was made for the chips of Espressif.
      const why = setting.family === 'avr' ? { tr: ": kartın WiFi'si yok", en: ': it has no WiFi' } : { tr: '', en: '' };
      fail(at, `"${name}" bu kartta çalışmaz${why.tr}. ESP32 ya da ESP8266 taşıyan bir kart seç.`, `"${name}" does not work on this board${why.en}. Choose a board with an ESP32 or ESP8266.`);
    }
    // A library that needs WiFi gets the one of this board.
    if (other && !at && !libraries[other]?.needs?.includes(name)) return include(other, undefined);
    if (other && at) fail(at, `Bu kartta "${name}" kütüphanesi yok. Yerine "${other}" yaz.`, `This board has no library "${name}". Write "${other}" instead.`);
    for (const n of lib.needs ?? []) include(n, undefined);
    used.push(lib);
  };
  for (const { name, at, quoted } of lexed.includes) include(name, at, quoted);
  for (const { homes } of [libraries['']!, ...(setting.always ?? [])]) if (homes) for (const t of lexed.tokens) if (t.kind === 'name' && Object.hasOwn(homes, t.text)) include(homes[t.text]!, undefined);
  if (libraries['vector']) {
    // Other headers often bring them along, so the program may work without this line.
    const { tokens } = lexed;
    const at = (i: number): string => tokens[i]?.text ?? '';
    const open = tokens.some((t, i) => t.text === 'using' && at(i + 1) === 'namespace' && at(i + 2) === 'std');
    const wrote = lexed.includes.some(({ name }) => name in STD);
    tokens.forEach((t, i) => {
      const home = t.kind === 'name' && Object.hasOwn(HOMES, t.text) ? HOMES[t.text]! : undefined;
      if (!home || seen.has(home)) return;
      const full = at(i - 1) === '::' && at(i - 2) === 'std' && !(/^(min|max)$/.test(t.text) && at(i + 2) !== '{');
      const bare = open && at(i - 1) !== '.' && (t.text === 'string' ? tokens[i + 1]?.kind === 'name' : at(i + 1) === '<' && KINDS.test(at(i + 2)));
      if (!full && !bare) return;
      include(home, setting.family === 'avr' ? { line: t.line, col: t.col, length: t.length } : undefined);
      // `Arduino.h` of the larger boards comes with these.
      if (!wrote && !/^(algorithm|functional|utility|initializer_list)$/.test(home)) hints.push({ line: t.line, col: t.col, length: t.length, text: { tr: `En üste #include <${home}> yaz: "${t.text}" oradan gelir.`, en: `Write #include <${home}> at the top: "${t.text}" comes from there.` } });
    });
  }
  // Every unit only knows the libraries that it includes itself.
  const homes = new Map<string, Home[]>();
  if (lexed.units.length > 1) {
    const place = new Map(used.map((lib, i) => [lib, -1 - i]));
    const brings = (name: string, into: Set<number>): void => {
      const lib = libraries[(libraries[name] && standIn(name, libraries[name], setting.family, setting.macros)) || name] ?? {};
      const number = place.get(lib);
      if (number !== undefined && into.has(number)) return;
      if (number !== undefined) into.add(number);
      for (const n of lib.needs ?? []) brings(n, into);
    };
    for (const [i, unit] of lexed.units.entries()) {
      const all = new Set(unit.files);
      for (const { name } of unit.includes) brings(name, all);
      // The IDE puts Arduino.h into the sketch by itself. Most libraries bring it along too.
      if (!i || unit.includes.some(({ name }) => !C_HEADERS.has(name) && !(name in STD))) for (const lib of [libraries['']!, ...(setting.always ?? [])]) all.add(place.get(lib)!);
      unit.files = all;
    }
    for (const lib of used) {
      const core = lib === libraries[''] || setting.always?.includes(lib);
      const names = [...Object.keys(lib.functions ?? {}).map((t) => /([\w:]+)\(/.exec(t)?.[1] ?? ''), ...[lib.classes, lib.objects, lib.constants, lib.registers?.types].flatMap((o) => Object.keys(o ?? {})), ...(core ? ['byte', 'word', 'boolean', 'String'] : [])];
      for (const name of core ? [...names, ...Object.keys(setting.names ?? {})] : names) if (name && !(core && PLAIN_C.test(name))) homes.set(name, [...(homes.get(name) ?? []), { file: place.get(lib)!, unit: -1, n: 0, line: 0 }]);
    }
  }
  const classes = new Map<string, LibClass>();
  for (const lib of used) for (const [name, c] of Object.entries(lib.classes ?? {})) classes.set(name, c);
  // What a library adds to everything that takes text, whichever library brought that.
  for (const { printing } of used) if (printing) for (const [name, c] of classes) if (c.methods?.[PRINT]) classes.set(name, { ...c, methods: { ...c.methods, ...printing(c.methods[PRINT]!) } });

  // A type from an older version of a library. Without it nothing that follows can be read.
  for (const t of lexed.tokens) if (t.kind === 'name' && t.text.endsWith('_t') && Object.hasOwn(setting.hints ?? {}, t.text)) fail(t, setting.hints![t.text]!.tr, setting.hints![t.text]!.en);
  // A name that the board has, and that does not do what people expect.
  const odd = lexed.tokens.find((t) => t.kind === 'name' && Object.hasOwn(setting.hints ?? {}, t.text) && Object.hasOwn(setting.names ?? {}, t.text));
  if (odd) hints.push({ line: odd.line, col: odd.col, length: odd.length, text: setting.hints![odd.text]! });
  if (setting.words) lexed.tokens = setting.words(lexed.tokens, (hint) => hints.push(hint));
  const bases = withBases(lexed.tokens);
  const code = [...used.map((lib) => lib.code ?? ''), bases.code].join('\n').trim();
  // A String is a type of the language here; the library only brings its methods.
  const program = parse(bases.code ? { ...lexed, tokens: bases.tokens } : lexed, sizes, [...classes.keys()].filter((name) => name !== 'String'), code ? library(code, setting.macros) : undefined, homes, new Set([...classes].flatMap(([name, c]) => (c.base ? [name] : []))), setting.away);
  program.warnings.push(...hints);
  return { ...new Compiler(program, setting, used, classes, more.whole ? lexed.names.length : lexed.foreign).all(), files: lexed.names };
}

/** Headers of C, which bring nothing of Arduino. */
const C_HEADERS = new Set(['math.h', 'string.h', 'stdio.h', 'stdlib.h', 'stdint.h', 'stdbool.h', 'limits.h', 'float.h', 'stddef.h', 'inttypes.h', 'ctype.h', 'avr/pgmspace.h', 'avr/io.h', 'avr/interrupt.h']);

/** An object of a library that is made when the program first asks for it. */
const once = (type: Type, make: () => unknown): { type: Type; value: unknown } => {
  let made: { value: unknown } | undefined;
  return {
    type,
    get value() {
      return (made ??= { value: make() }).value;
    },
  };
};

/** Has this library something with such a name? */
export const brings = (l: Library, name: string): boolean => !!(l.functions && Object.keys(l.functions).some((s) => s.includes(` ${name}(`))) || [l.classes, l.objects, l.constants].some((o) => o && name in o);

const canShow = (t: Type): boolean => isNum(t) || t.k === 'string' || (t.k === 'array' && canShow(t.of));

/** The value of a variable as the program would write it. */
export function showVariable(machine: Machine, v: Variable): string {
  const show = (value: unknown, t: Type): string => {
    if (t.k === 'string') return JSON.stringify(fromBytes(String(value)));
    if (t.k === 'array') {
      const list = value as unknown[];
      if (!Array.isArray(list)) return '';
      if (isNum(t.of) && t.of.name === 'char') return JSON.stringify(fromBytes(list.slice(0, list.indexOf(0) < 0 ? undefined : list.indexOf(0)).map((c) => String.fromCharCode(Number(c) & 255)).join('')));
      return `{${list.slice(0, 12).map((x) => show(x, t.of)).join(', ')}${list.length > 12 ? ', …' : ''}}`;
    }
    if (isNum(t)) {
      if (t.name === 'bool') return value ? 'true' : 'false';
      if (t.name === 'char' && Number(value) > 31 && Number(value) < 127) return `'${String.fromCharCode(Number(value))}'`;
      if (t.float) return Number.isInteger(value) ? (value as number).toFixed(1) : String(Number((value as number).toPrecision(6)));
    }
    return String(value);
  };
  return show(machine.globals[v.slot], v.type);
}

class Compiler {
  private readonly program: Program;
  private readonly setting: Setting;
  private readonly used: Library[];
  private readonly sizes: Sizes;
  private readonly warnings: Problem[];
  private readonly ops: number[] = [];
  private readonly spots: number[] = [];
  private readonly consts: unknown[] = [];
  private readonly constPlaces = new Map<unknown, number>();
  private readonly texts = new Map<string, Ref>();
  private readonly functions: FnInfo[] = [];
  private readonly numbers = new Map<Fn, number>();
  private readonly waiting: Fn[] = [];
  private readonly natives: Native[] = [];
  private readonly nativePlaces = new Map<Native, number>();
  private readonly libFunctions = new Map<string, Signature[]>();
  private readonly aliases = new Map<string, string>();
  private readonly methods = new Map<string, Map<string, Signature[]>>();
  private readonly makers = new Map<string, Signature[]>();
  private readonly libFields = new Map<string, Map<string, { type: Type; native: Native }>>();
  private readonly libNames = new Map<string, { type: Type; value: unknown }>();
  /** More general classes that an object of a class also passes for. */
  private readonly above = new Map<string, readonly string[]>();
  private readonly registers = new Map<string, Register>();
  private readonly typesOf = new Map<Expr, Type>();
  private readonly lines = new Set<number>();
  private globals = 0;
  private bytes = 0;
  private scopes: Map<string, Var>[] = [new Map()];
  private locals = 0;
  private most = 0;
  private fn: Fn | undefined;
  private around: Around | undefined;
  private taken: Taken | undefined;
  private breaks: number[][] = [];
  private continues: number[][] = [];
  /** Objects of the function that is being written for which something runs when they go, in the order in which they came. */
  private mortals: Mortal[] = [];
  /** Those without a name, which only live until their statement ends. */
  private temps: Mortal[] = [];
  /** How many of them were there before each of the loops around. */
  private breakMarks: number[] = [];
  /** Places in this function that a goto leads to, and those that want to go there. */
  private marks = new Map<string, { to: number; alive: number }>();
  private leaps: { name: string; at: Spot; from: number; alive: readonly Mortal[] }[] = [];
  /** Variables that are there now, with the word of the program that begins them. */
  private born_: { name: string; from: number; started: boolean }[] = [];
  private continueMarks: number[] = [];
  /** Jumps to the end of a function that has more to do there. */
  private last: number[] | undefined;
  /** The namespace around a value outside of all functions. */
  private spaceOf = '';
  /** Variables outside of the functions. Templates may bring more of them while the functions are written. */
  private readonly later: [Decl, Var][] = [];
  private declared = 0;
  private at: Spot = { line: 1, col: 1, length: 1 };
  /** The variable outside of all functions whose value is being written. */
  private by: Decl | undefined;
  /** From this file on they belong to libraries of the person. */
  private readonly foreign: number;
  private readonly split: boolean;

  constructor(program: Program, setting: Setting, used: Library[], classes: Map<string, LibClass>, foreign: number) {
    this.program = program;
    this.foreign = foreign;
    this.split = program.units.length > 1;
    this.setting = setting;
    this.used = used;
    this.sizes = setting.sizes;
    this.warnings = program.warnings;
    const { types } = program;
    const most = 2 ** (this.sizes.int * 8 - 1);
    for (const [name, type, value] of [['INT_MAX', 'int', most - 1], ['INT_MIN', 'int', -most], ['UINT_MAX', 'unsigned int', most * 2 - 1]] as const) this.libNames.set(name, { type: types.get(type)!, value });
    for (const [name, value] of Object.entries(setting.names ?? {})) this.libNames.set(name, { type: types.get('uint8_t')!, value });
    for (const lib of used) {
      for (const [struct, names] of Object.entries(lib.aliases ?? {})) for (const [second, first] of Object.entries(names)) this.aliases.set(`${struct}.${second}`, first);
      for (const [text, native] of Object.entries(lib.functions ?? {})) this.enlist(this.libFunctions, signature(text, native, types));
      for (const [name, c] of Object.entries(lib.constants ?? {})) this.libNames.set(name, typeof c === 'number' ? { type: types.get('int')!, value: c } : { type: types.get(c[0])!, value: c[1] });
      for (const [name, [cls, make]] of Object.entries(lib.objects ?? {})) this.libNames.set(name, once(types.get(cls) ?? { k: 'lib', name: cls }, make));
      for (const [name, type] of Object.entries(lib.registers?.types ?? {})) this.registers.set(name, { name, type: types.get(type)!, how: lib.registers! });
    }
    for (const [name, c] of classes) {
      this.makers.set(name, Object.entries(c.make).map(([text, native]) => signature(text, native, types)));
      const list = new Map<string, Signature[]>();
      for (const [text, native] of Object.entries(c.methods)) this.enlist(list, signature(text, native, types));
      this.methods.set(name, list);
      if (c.is) this.above.set(name, c.is);
      this.libFields.set(name, new Map(Object.entries(c.fields ?? {}).map(([text, read]) => [/\w+$/.exec(text)![0], { type: typeOf(text.replace(/\s*\w+$/, ''), types), native: (m, self: never) => read(self, m) }])));
    }
  }

  private enlist(map: Map<string, Signature[]>, s: Signature): void {
    const list = map.get(s.name);
    if (list) list.push(s);
    else map.set(s.name, [s]);
  }

  /** The main part: starting values, setup once, loop for ever. */
  all(): Omit<Compiled, 'files'> {
    const { program } = this;
    const { entry } = this.setting;
    const parts = entry ? [entry] : ['setup', 'loop'];
    // Books about the registers of the small chips write the main function themselves. It takes the place of the one that calls setup() and loop().
    const main = entry ? undefined : program.functions.find((f) => f.name === 'main' && f.body);
    const [bare, over] = main ? ['coff_bare_', 'coff_over_'].map((name) => this.libFunctions.get(name)?.[0]?.native) : [];
    if (main && !bare && !program.functions.some((f) => f.name === 'setup')) fail(main.at, 'Bu kartta main() fonksiyonunu kart paketi yazar. Başta bir kez çalışacakları "void setup()", hep tekrarlanacakları "void loop()" içine koy.', 'On this board the board package brings the main() function. Put what runs once at the start into "void setup()" and what repeats into "void loop()".');
    for (const need of bare ? [] : parts) {
      if (program.functions.some((f) => f.name === need && !f.params.length)) continue;
      const near = program.functions.find((f) => f.name.toLowerCase() === need || closest(f.name, [need]));
      const at: Spot = near?.at ?? { line: 1, col: 1, length: 1 };
      if (near && near.name !== need) fail(at, `Bu fonksiyonun adı "${need}" olmalı.`, `The name of this function should be "${need}".`);
      fail(at, `Programda "void ${need}()" fonksiyonu yok. Boş da olsa yazılmalı.`, `The program has no "void ${need}()". It has to be there, even if it is empty.`);
    }
    // What only templates bring starts first, and is written last.
    const first = this.jump(Op.JMP);
    this.land(first);
    // A library may have parts that cannot be read here. That only matters to those who use them.
    const mine = (f: Fn): boolean => fileOf(f.at.line) < this.foreign;
    for (const f of program.functions) if (mine(f) && (f.body || !f.lacks)) this.number(f);
    // Functions of classes are looked at even if nobody calls them. Those of templates only wait for their types.
    for (const c of program.structs) if (!c.made && !c.outer?.made) for (const f of [...c.methods, ...c.makers, ...(c.ender ? [c.ender] : [])]) if (f.body && !f.lacks && mine(f)) this.number(f);
    this.late();
    let done = 0;
    const start = () => {
      for (; done < this.later.length; done++) {
        const [d, v] = this.later[done]!;
        this.at = d.at;
        this.spaceOf = d.space ?? '';
        this.by = d;
        this.scopes = [this.scopes[0]!];
        this.full(() => this.begin(d, v));
        this.spaceOf = '';
        this.by = undefined;
        if (d.stays) {
          this.push(v.slot);
          this.push(Number(d.stays === 'restart'));
          this.native(stay, 2, true);
        }
      }
    };
    start();
    if (main && bare && over) {
      this.native(bare, 0, true);
      this.emit(Op.CALL, this.number(main));
      if (this.functions[this.number(main)]!.gives) this.emit(Op.POP);
      const end = this.ops.length;
      this.native(over, 0, true);
      this.emit(Op.JMP, end);
    } else for (const name of parts) {
      const again = this.ops.length;
      const id = this.number(program.functions.find((f) => f.name === name && !f.params.length)!);
      this.emit(Op.CALL, id);
      if (this.functions[id]!.gives) this.emit(Op.POP);
      if (name !== 'loop') continue;
      this.native(between, 0, true);
      // A function with this name runs after each loop when something came over the serial line. The other lines have one each.
      const there = this.methods.get('HardwareSerial')?.get('available')?.[0];
      for (const n of ['', 1, 2, 3]) {
        const heard = program.functions.find((f) => f.name === `serialEvent${n}` && !f.params.length);
        const line = this.libNames.get(`Serial${n}`);
        if (!heard || !line || !there) continue;
        this.push(line.value);
        this.native(there.native, 1);
        const nothing = this.jump(Op.JZ);
        this.emit(Op.CALL, this.number(heard));
        if (this.functions[this.number(heard)]!.gives) this.emit(Op.POP);
        this.land(nothing);
      }
      this.emit(Op.JMP, again);
    }
    if (this.setting.over) this.native(this.setting.over, 0, true);
    if (entry) this.emit(Op.END);
    let locals = this.most;
    // Functions of classes and lambdas join the list while others are written.
    const writeAll = () => {
      for (let f = this.waiting.shift(); f; f = this.waiting.shift()) if (!vague(f)) this.write(f);
    };
    writeAll();
    while (done < this.later.length) {
      const back = this.ops[first]!;
      this.land(first);
      this.locals = this.most = locals;
      start();
      this.emit(Op.JMP, back);
      locals = this.most;
      writeAll();
    }
    if (entry) this.emit(Op.END);
    return {
      code: { ops: Int32Array.from(this.ops), spots: Float64Array.from(this.spots), consts: this.consts, functions: this.functions, natives: this.natives, globals: this.globals, locals },
      warnings: this.warnings.sort((a, b) => a.line - b.line),
      bytes: this.bytes,
      lines: this.lines,
      variables: this.later.flatMap(([d, v]) => (v.isConst || !canShow(v.type) ? [] : [{ name: written(d.name), slot: v.slot, type: v.type }])),
    };
  }

  /** Makes room for the variables that nobody has seen yet. */
  private late(): void {
    const { globals } = this.program;
    while (this.declared < globals.length) {
      const d = globals[this.declared++]!;
      this.later.push([d, this.declareGlobal(d)]);
    }
  }

  // Writing instructions

  private emit(...words: number[]): void {
    const spot = this.at.line * 65536 + Math.min(65535, this.at.col);
    for (const w of words) {
      this.ops.push(w);
      this.spots.push(spot);
    }
  }

  private constant(v: unknown): number {
    let place = this.constPlaces.get(v);
    if (place === undefined) this.constPlaces.set(v, (place = this.consts.push(v) - 1));
    return place;
  }

  private push(v: unknown): void {
    if (typeof v === 'number' && Number.isInteger(v) && Math.abs(v) < 2 ** 31 && !Object.is(v, -0)) this.emit(Op.INT, v);
    else this.emit(Op.CONST, this.constant(v));
  }

  private native(f: Native, count: number, drop = false): void {
    let place = this.nativePlaces.get(f);
    if (place === undefined) this.nativePlaces.set(f, (place = this.natives.push(f) - 1));
    this.emit(drop ? Op.NATIVEV : Op.NATIVE, place, count);
  }

  /** A jump whose goal is not known yet. */
  private jump(op: number): number {
    this.emit(op, 0);
    return this.ops.length - 1;
  }

  private land(...from: number[]): void {
    for (const f of from) this.ops[f] = this.ops.length;
  }

  private slot(): number {
    const s = this.locals++;
    this.most = Math.max(this.most, this.locals);
    return s;
  }

  private at_<T>(at: Spot, work: () => T): T {
    const before = this.at;
    this.at = at;
    const out = work();
    this.at = before;
    return out;
  }

  private warn(at: Spot, tr: string, en: string): void {
    if (!at.line) return;
    if (this.warnings.some((w) => w.line === at.line && w.col === at.col && w.text.en === en)) return;
    this.warnings.push({ line: at.line, col: at.col, length: at.length, text: { tr, en } });
  }

  // Names

  /** The full names that a name can stand for, the nearest first. */
  private *ways(name: string): Iterable<string> {
    const { opened, brought } = this.program;
    const { unit } = this;
    const own = unit === undefined ? '' : `@${unit}::`;
    const files = unit === undefined ? undefined : this.program.units[unit]?.files;
    const heads = (long: string): string[] => (files && this.program.headers.get(long)?.filter((f) => files.has(f)).map((f) => `@h${f}::${long}`)) || [];
    for (let s = this.space.replace(/^@h?\d+(::|$)/, ''); s; s = s.slice(0, Math.max(0, s.lastIndexOf('::')))) {
      if (own) yield `${own}${s}::${name}`;
      yield* heads(`${s}::${name}`);
      yield `${s}::${name}`;
    }
    if (own) yield own + name;
    yield* heads(name);
    yield name;
    for (const s of opened) if (this.sees(`using ${s}`)) yield `${s}::${name}`;
    const far = this.sees(`using ${name}`) ? brought.get(name) : undefined;
    if (far) yield far;
  }
  /** Where the function or the value that is being written stands. */
  private get here(): Fn['at'] | undefined {
    const at = this.fn?.at ?? this.by?.at;
    return at?.line ? at : undefined;
  }
  /** The unit that is being written, when there are several of them. */
  private get unit(): number | undefined {
    return this.split && this.here ? (this.here.unit ?? 0) : undefined;
  }
  /** Is this name of a library known here? */
  private brings(name: string): boolean {
    return this.sees(name) && !(this.here && this.setting.away && Object.hasOwn(this.setting.away, name));
  }
  /** Is this name known here? It has to stand in this unit before it is used, or in a header that the unit includes. */
  private sees(name: string): boolean {
    const { here } = this;
    const list = here && this.program.homes.get(name);
    if (!list) return true;
    const unit = here.unit ?? 0;
    return list.some((h) => (h.unit === unit ? h.always || h.n <= (here.n ?? Infinity) : !!this.program.units[unit]?.files.has(h.file)));
  }
  private get space(): string {
    return this.fn ? (this.fn.space ?? '') : this.spaceOf;
  }
  private seek<T>(name: string, get: (full: string) => T | undefined): T | undefined {
    for (const n of this.ways(name)) {
      const v = get(n);
      if (v !== undefined && this.sees(n)) return v;
    }
    return undefined;
  }
  /** `Lamp::count` may lie in a class that Lamp is built on, or be written with another name of Lamp. */
  private inClass<T>(name: string, get: (full: string) => T | undefined): T | undefined {
    const cut = name.lastIndexOf('::');
    const cls = cut < 0 ? this.kin : this.classOf(name.slice(0, cut));
    // `Kind::Big` in the class that has the enum
    const whole = cut < 0 || !cls;
    const of = cls ?? this.kin;
    if (!of) return undefined;
    for (const c of line(of)) {
      const v = get(`${c.name}::${whole ? name : name.slice(cut + 2)}`);
      if (v !== undefined) return v;
    }
    return undefined;
  }
  private classOf(name: string): Struct | undefined {
    const get = (n: string) => this.program.types.get(n);
    let t: Type | undefined;
    for (const c of this.kin ? line(this.kin) : []) t ??= get(`${c.name}::${name}`);
    t ??= this.seek(name, get) ?? this.program.structs.find((c) => c.name === name);
    return t?.k === 'struct' ? t : undefined;
  }

  private find(name: string): Var | undefined {
    const near = name.includes('::') ? undefined : this.near(name);
    if (near) return near;
    if (this.field(name)) return undefined;
    // What belongs to the class as a whole comes before what stands outside of it.
    const get = (n: string) => this.scopes[0]!.get(n);
    const v = this.inClass(name, get) ?? this.seek(name, get);
    if (v?.veil) this.open_(v.veil, name.split('::').at(-1)!, this.at);
    return v;
  }

  /** A variable of the function that is being written, or one of the function around a lambda. */
  private near(name: string): Var | undefined {
    for (let i = this.scopes.length - 1; i > 0; i--) {
      const v = this.scopes[i]!.get(name);
      if (v) return v;
    }
    const { around, taken } = this;
    if (!around || !taken) return undefined;
    const old = taken.list.find((t) => t.name === name);
    if (old) return old.v;
    const v = this.from(around, () => this.near(name));
    // Static variables lie with the global ones and need no brackets.
    if (!v || v.where === 'global') return v;
    const itself = taken.how.names.get(name) ?? (taken.how.all && taken.how.all === '&');
    if (itself === undefined) {
      if (v.value !== undefined) return { ...v, bare: true };
      return fail(this.at, `"${name}" dıştaki fonksiyonun değişkeni. İşlevin köşeli parantezine yaz: [&${name}] ya da kopyası için [${name}]`, `"${name}" belongs to the function around this one. Write it into the square brackets: [&${name}], or [${name}] for a copy.`);
    }
    const type = v.type.k === 'ref' ? v.type.to : v.type;
    const mine: Var = { where: 'taken', slot: taken.list.length, type: itself ? { k: 'ref', to: type } : type, isConst: v.isConst, ...(v.value !== undefined && { value: v.value }) };
    taken.list.push({ name, ref: itself, v: mine });
    return mine;
  }

  /** Works something out with the eyes of the function around a lambda. */
  private from<T>(there: Around, work: () => T): T {
    const here: Around = { fn: this.fn, scopes: this.scopes, around: this.around, taken: this.taken };
    Object.assign(this, there);
    const out = work();
    Object.assign(this, here);
    return out;
  }

  /** The class whose names count here. */
  private get kin(): Struct | undefined {
    return this.fn?.of ?? this.fn?.within ?? (this.around && this.from(this.around, () => this.kin));
  }

  /** `private:` and `protected:` */
  private open_(veil: Veil | undefined, name: string, at: Spot): void {
    if (!veil || veil.of.friends?.includes('*') || `${this.space}::`.startsWith(`${veil.of.name}::`)) return;
    for (let k = this.kin; k; k = k.outer) {
      if (k.name === veil.of.name || (veil.how === 'protected' && isA(k, veil.of)) || veil.of.friends?.includes(ownName(k))) return;
    }
    const where = veil.how === 'private' ? { tr: 'yalnız bu sınıfın içinde kullanılır', en: 'only the class itself may use it' } : { tr: 'yalnız bu sınıfın ve ondan türeyenlerin içinde kullanılır', en: 'only the class and those built on it may use it' };
    fail(at, `"${name}", "${veil.of.name}" içinde ${veil.how}: ${where.tr}. Dışarıdan kullanmak için public: altına yaz.`, `"${name}" is ${veil.how} in "${veil.of.name}": ${where.en}. Write it below public: to use it from outside.`);
  }

  /** The class whose object is at hand: that of a method, or what a lambda in a method took along. */
  private get home(): Struct | undefined {
    if (this.fn?.of || !this.around || !this.taken) return this.fn?.of;
    const { self, all } = this.taken.how;
    return self || all ? this.from(this.around, () => this.home) : undefined;
  }

  /** Puts the object of the class on the stack. */
  private self(): void {
    if (this.fn!.of) return this.emit(Op.LOAD, 0);
    const { list, slot } = this.taken!;
    let i = list.findIndex((t) => t.name === 'this');
    if (i < 0) i = list.push({ name: 'this', ref: false, v: { where: 'taken', slot: list.length, type: VOID } }) - 1;
    this.emit(Op.LOAD, slot, Op.FIELD, i);
  }

  /** Functions of the program with this name. */
  private mine(name: string): Fn[] {
    const get = (n: string) => {
      const list = this.program.functions.filter((f) => f.name === n);
      return list.length ? list : undefined;
    };
    return this.inClass(name, get) ?? this.seek(name, get) ?? [];
  }

  /** A number with a name of its own. `Lamp::ON` is found under `ON` when an enum stands inside of a class. */
  private named(name: string): { value: number; type: Type } | undefined {
    const get = (n: string) => this.program.names.get(n);
    return this.seek(name, get) ?? this.inClass(name, get) ?? (name.includes('::') ? get(name.replace(/^\w+::/, '')) : undefined);
  }

  private field(name: string): Route | undefined {
    const { home } = this;
    const way = home && route(home, name);
    if (way) this.open_(way.list.fields[way.i]!.veil, name, this.at);
    return way;
  }

  /** Templates of a class with this name. */
  private drawnOf(t: Struct, name: string): Template[] {
    return t.templates || t.base ? line(t).flatMap((c) => c.templates?.filter((x) => x.name === name) ?? []) : [];
  }
  private drawn(name: string): Template[] {
    return this.program.templates.size ? (this.seek(name, (n) => this.program.templates.get(n)) ?? []) : [];
  }

  /** The function that a template gives for these values. `given`: types that the program names itself. */
  private draw(t: Template, args: Expr[] | undefined, given: Arg[] = []): Fn | undefined {
    const found = new Map<string, Arg>();
    const many = t.params.at(-1)?.pack ? t.params.at(-1)!.name : undefined;
    const rest: Arg[] = many === undefined ? [] : given.slice(t.params.length - 1);
    given.forEach((a, i) => t.params[i] && t.params[i].name !== many && found.set(t.params[i].name, a));
    if (args) {
      const { types, least, pack } = t.shape();
      const count = pack ? types.length - 1 : types.length;
      if ((args.length > count && !pack) || args.length < (least < 0 ? count : least)) return undefined;
      const fixed = new Set(found.keys());
      for (const [i, a] of args.entries()) {
        if (i < count) {
          if (!this.match(types[i]!, a, found, fixed)) return undefined;
          continue;
        }
        const own = rest[i - count];
        const one = new Map(own === undefined ? found : [...found, [many!, own] as const]);
        if (!this.match(types[count]!, a, one, own === undefined ? fixed : new Set([...fixed, many!]))) return undefined;
        const got = one.get(many!);
        if (got === undefined) return undefined;
        rest[i - count] = got;
      }
    }
    const fn = t.make(found, rest);
    this.late();
    if (!fn || !args) return fn;
    // `T&&` takes everything in a template.
    const { types } = t.shape();
    fn.params.forEach((p, i) => {
      const s = types[Math.min(i, types.length - 1)]!;
      if (s.k === 'ref' && s.gone && s.to.k === 'hole' && !s.to.of && p.type.k === 'ref') p.type = { k: 'ref', to: p.type.to };
    });
    return fn;
  }

  /** Fills the holes in a type from the value that comes there. */
  private match(shape: Type, e: Expr, found: Map<string, Arg>, fixed: ReadonlySet<string>): boolean {
    if (e.k === 'list') {
      // `largest({3, 9, 4})`
      const own = plainOf(shape);
      const item = own.k === 'hole' && isRow(own.of) ? own.args![0]! : undefined;
      return item === undefined || typeof item === 'number' || e.items.every((x) => this.match(item, x, found, fixed));
    }
    const set = (name: string, v: Arg): boolean => {
      const old = found.get(name);
      if (old === undefined) found.set(name, v);
      return old === undefined || fixed.has(name) || (typeof old === 'number' || typeof v === 'number' ? old === v : sameType(old, v));
    };
    const meet = (s: Type, t: Type): boolean => {
      if (t.k === 'ref') t = t.to;
      if (s.k === 'hole') {
        if (!s.of) return set(s.name, t);
        const own = t.k === 'struct' ? line(t).find((c) => c.made?.from === s.of) : undefined;
        return !!own && s.args!.every((a, i) => {
          const b = own.made!.args[i]!;
          return typeof a === 'number' ? a === b : a.k === 'hole' && typeof b === 'number' ? set(a.name, b) : typeof b !== 'number' && meet(a, b);
        });
      }
      if (s.k === 'array') return t.k === 'array' && (s.hole ? set(s.hole, t.n) : s.n === t.n) && meet(s.of, t.of);
      if (s.k === 'ptr') return t.k === 'ptr' ? meet(s.to, t.to) : t.k !== 'array' || meet(s.to, t.of);
      if (s.k === 'fn' && t.k === 'fn') return meet(s.ret, t.ret) && s.params.every((p, i) => !t.params[i] || meet(p, t.params[i]));
      return true;
    };
    const t = this.typeOf(e);
    if (shape.k !== 'ref') return meet(shape, this.decayed(t));
    return meet(shape.to, t.k === 'array' ? t : this.decayed(t));
  }

  /** The best of these functions for the values. */
  private chosen(list: Fn[], drawn: Template[], args: Expr[], given?: Arg[]): Fn | undefined {
    // One that takes any number of values only comes when no other one fits as well.
    const all = given ? [] : list.map((fn) => ({ fn, many: false }));
    for (const t of drawn) {
      const fn = this.draw(t, args, given);
      if (fn) all.push({ fn, many: t.shape().pack });
    }
    return this.choose(all.sort((a, b) => Number(a.many) - Number(b.many)).map(({ fn: f }) => {
      const open = f.params.at(-1)?.name === MORE;
      return { item: f, params: f.params.slice(0, open ? -1 : undefined).map((p) => p.type), least: f.params.findIndex((p) => p.init), open };
    }), args);
  }
  private suits(list: Fn[], drawn: Template[], args: Expr[]): boolean {
    return (list.length > 0 || drawn.length > 0) && !!this.chosen(list, drawn, args);
  }

  private unknown(name: string, at: Spot, isCall: boolean): never {
    const cls = this.home ? undefined : this.kin;
    if (this.around && cls && (route(cls, name) || methodsOf(cls, name).length)) fail(at, `"${name}" bu sınıfa ait. İşlevin köşeli parantezine this yaz: [this]`, `"${name}" belongs to this class. Write this into the square brackets: [this]`);
    const { family } = this.setting;
    const announced = this.program.externs.get(name) ?? (isCall ? [...this.program.promised.values()].find((f) => f.name === name)?.at : undefined);
    if (announced && this.sees(name)) {
      const extra = isCall ? { tr: '', en: '' } : { tr: ' Başında static ya da const varsa öteki dosyalar onu göremez.', en: ' With static or const in front the other files cannot see it.' };
      fail(at, `"${name}" tanıtılmış ama hiçbir dosyada yazılmamış.${extra.tr}`, `"${name}" is announced, but no file defines it.${extra.en}`);
    }
    const other = this.here && this.setting.away && Object.hasOwn(this.setting.away, name) ? this.setting.away[name] : undefined;
    if (other) fail(at, other.tr, other.en);
    const far = missing(this.program, name, { ...at, unit: this.here?.unit ?? 0, n: this.here?.n ?? -1 }, [...new Set([...this.ways(name)])]);
    if (far) fail(at, far.tr, far.en);
    const core = this.split && !this.sees(name) && (this.libFunctions.has(name) || this.libNames.has(name));
    if (core) {
      const where = this.program.fileNames[this.program.units[this.here?.unit ?? 0]!.file] || 'program';
      const [header] = Object.entries(this.setting.libraries).find(([h, l]) => h && this.used.includes(l) && l !== this.setting.libraries[''] && brings(l, name)) ?? ['Arduino.h'];
      fail(at, `"${name}" için ${where} dosyasının en üstüne #include <${header}> yaz.`, `Write #include <${header}> at the top of ${where} to use "${name}".`);
    }
    const lib = Object.entries(this.setting.libraries).find(([header, l]) => header && !this.used.includes(l) && !(family && l.instead?.[family] !== undefined) && brings(l, name));
    if (lib) fail(at, `"${name}" için programın en üstüne #include <${lib[0]}> yaz.`, `Write #include <${lib[0]}> at the top of the program to use "${name}".`);
    const names = function* (this: Compiler) {
      for (const s of this.scopes) yield* s.keys();
      yield* this.program.functions.map((f) => f.name).filter((n) => !n.startsWith('@'));
      yield* this.libFunctions.keys();
      yield* this.libNames.keys();
      yield* this.registers.keys();
      yield* this.program.names.keys();
      yield* this.program.templates.keys();
      for (const c of this.home ? line(this.home) : []) yield* [...c.fields, ...c.methods].map((f) => f.name);
      yield* ['if', 'while', 'for', 'true', 'false', 'return'];
    }.call(this);
    if (name.startsWith('CONFIG_')) fail(at, `"${name}" projenin ayarlarından gelir (menuconfig). "sdkconfig.defaults" adında bir dosya ekle ve içine ${name}=5 gibi bir satır yaz. Metin tırnak içinde durur.`, `"${name}" comes from the settings of the project (menuconfig). Add a file "sdkconfig.defaults" with a line such as ${name}=5. A text stands in quotes.`);
    if (name === 'LED_BUILTIN') fail(at, 'Bu kartta LED_BUILTIN adı yok. Yakmak istediğin LED hangi pindeyse onun numarasını yaz, örneğin 2.', 'This board has no name LED_BUILTIN. Write the number of the pin your LED is on, for example 2.');
    if (name.startsWith('KeyboardLayout_')) fail(at, 'Coff yalnız Amerikan klavyesini tanır: Keyboard.begin(); yaz. Bilgisayarın klavyesini "Bilgisayar" sekmesinde değiştirebilirsin.', 'Coff only knows the American keyboard: write Keyboard.begin(). The keyboard of the computer can be changed in the tab "Computer".');
    const hint = this.setting.hints?.[name];
    if (hint) fail(at, hint.tr, hint.en);
    const near = closest(name, names);
    if (near) fail(at, `"${name}" bilinmiyor. "${near}" mi demek istedin?${near.toLowerCase() === name.toLowerCase() ? ' Büyük ve küçük harf fark eder.' : ''}`, `"${name}" is unknown. Did you mean "${near}"?${near.toLowerCase() === name.toLowerCase() ? ' Upper and lower case matter.' : ''}`);
    if (isCall) fail(at, `"${name}" adında bir fonksiyon yok.`, `There is no function named "${name}".`);
    if (name === MORE) fail(at, 'va_start yalnız "..." ile biten bir fonksiyonun içinde çalışır: void yaz(const char *kalip, ...)', 'va_start only works inside of a function that ends with "...": void say(const char *pattern, ...)');
    return fail(at, `"${name}" bilinmiyor. Değişkense önce tanımlanmalı: int ${name} = 0;`, `"${name}" is unknown. A variable has to be declared first: int ${name} = 0;`);
  }

  // Types

  private get int(): Num {
    return this.program.types.get('int') as Num;
  }

  private basic(name: string): Num {
    return this.program.types.get(name) as Num;
  }

  /** Small numbers count as int in every calculation. */
  private grown(t: Num): Num {
    if (t.float) return t;
    if (t.bits !== undefined) return t.bits < this.sizes.int * 8 || t.signed ? this.int : this.grown(this.decayed(t) as Num);
    if (t.size < this.sizes.int || (t.size === this.sizes.int && t.signed)) return t.size === 4 && t.name === 'long' ? t : this.int;
    return t;
  }

  /** The type in which two numbers meet. */
  private common(a: Num, b: Num): Num {
    if (a.float || b.float) return a.float && b.float ? (b.size > a.size ? b : a) : a.float ? a : b;
    const [x, y] = [this.grown(a), this.grown(b)];
    if (x.size !== y.size) return x.size > y.size ? x : y;
    return x.signed ? y : x;
  }

  /** What a list turns into when it is handed on. */
  private decayed(t: Type): Type {
    if (t.k === 'array') return { k: 'ptr', to: t.of };
    if (!isNum(t) || t.bits === undefined) return t;
    const { bits: _bits, ...whole } = t;
    return whole;
  }

  private typeOf(e: Expr): Type {
    let t = this.typesOf.get(e);
    if (!t) {
      t = this.work(e);
      if (t.k === 'ref') t = t.to;
      this.typesOf.set(e, t);
    }
    return t;
  }

  private work(e: Expr): Type {
    const own = this.meant(e);
    if (own) return this.typeOf(own);
    switch (e.k) {
      case 'num':
        return e.type;
      case 'text':
        return { k: 'ptr', to: this.basic('char') };
      case 'null':
        return { k: 'ptr', to: VOID };
      case 'this':
        if (!this.home) return fail(e.at, this.around && this.kin ? 'İşlevin köşeli parantezine this yaz: [this]' : '"this" yalnız bir sınıfın içinde olur.', this.around && this.kin ? 'Write this into the square brackets: [this]' : '"this" only works inside of a class.');
        return { k: 'ptr', to: this.home };
      case 'name': {
        const v = this.find(e.name);
        if (v) return v.type;
        const f = this.field(e.name);
        if (f) return f.list.fields[f.i]!.type;
        const own = this.named(e.name);
        if (own) return own.type;
        const fn = this.fnOf(e);
        if (fn) return { k: 'fn', ret: fn.ret, params: fn.params.map((p) => p.type), ...(fn.of && { self: fn.of }) };
        const lib = this.brings(e.name) ? (this.libNames.get(e.name) ?? this.registers.get(e.name)) : undefined;
        if (lib) return lib.type;
        if (this.libFunctions.has(e.name) && this.brings(e.name)) fail(e.at, `"${e.name}" bir fonksiyon: parantezleri eksik.`, `"${e.name}" is a function: its brackets are missing.`);
        return this.unknown(e.name, e.at, false);
      }
      case 'unary': {
        if (e.op === '&') {
          const t = this.typeOf(e.of);
          return t.k === 'fn' ? t : { k: 'ptr', to: t };
        }
        const t = this.typeOf(e.of);
        if (e.op === '*') {
          if (t.k === 'ptr') return t.to;
          if (t.k === 'array') return t.of;
          if (t.k === 'fn') return t;
          return fail(e.at, `"*" bir adres ister, bu ${named(t).tr}.`, `"*" needs an address, but this is ${named(t).en}.`);
        }
        if (e.op === '!') return BOOL;
        if (e.op === '++' || e.op === '--') return t;
        if (!isNum(t)) return fail(e.at, `"${e.op}" sayılarla çalışır, bu ${named(t).tr}.`, `"${e.op}" works with numbers, but this is ${named(t).en}.`);
        return this.grown(t);
      }
      case 'post':
        return this.typeOf(e.of);
      case 'binary':
        return this.binaryType(e);
      case 'assign':
        return this.typeOf(e.to);
      case 'choose': {
        const [a, b] = [this.decayed(this.typeOf(e.yes)), this.decayed(this.typeOf(e.no))];
        if (sameType(a, b)) return a;
        if (a.k === 'ptr' && b.k === 'ptr' && isA(a.to, b.to)) return b;
        if (isNum(a) && isNum(b)) return this.common(a, b);
        if (isText(a) && isText(b)) return STRING;
        if (e.yes.k === 'null') return b;
        return a;
      }
      case 'call':
        return this.callType(e);
      case 'member': {
        const shared = this.shared_(e);
        if (shared) return this.typeOf(shared);
        const own = this.libField(e);
        if (own) return own.type;
        const { list, i } = this.member(e);
        return list.fields[i]!.type;
      }
      case 'index': {
        const own = this.indexed(e);
        if (own) return this.typeOf(own);
        const t = this.typeOf(e.of);
        if (t.k === 'array') return t.of;
        if (t.k === 'ptr') return t.to;
        if (t.k === 'string') return this.basic('char');
        return fail(e.at, `Köşeli parantez listelerle çalışır, bu ${named(t).tr}.`, `Square brackets work with lists, but this is ${named(t).en}.`);
      }
      case 'cast':
        return e.like ? this.decayed(this.typeOf(e.like)) : e.to.k === 'auto' ? this.typeOf(e.args[0]!) : e.to;
      case 'size':
        return this.basic('size_t');
      case 'list':
        return fail(e.at, '{ } ile verilen değerler burada olmaz.', 'Values in { } cannot stand here.');
      case 'lambda':
        if (vague(e.fn)) return this.vaguely(e);
        // Written right here, while the variables around it are known. The rest jumps over it.
        this.aside(e.fn);
        return { k: 'fn', ret: e.fn.ret, params: e.fn.params.map((p) => p.type) };
      case 'make':
        return { k: 'ptr', to: e.type };
      case 'free':
        return VOID;
      case 'bound': {
        const t = this.typeOf(e.fn);
        return t.k === 'fn' && t.self ? { k: 'fn', ret: t.ret, params: t.params } : fail(e.at, `Bunun sağında bir sınıfın fonksiyonunun adresi olmalı: ${e.arrow ? 'lamba->*is' : 'lamba.*is'}`, `The address of a function of a class has to stand on the right of this: ${e.arrow ? 'lamp->*job' : 'lamp.*job'}`);
      }
    }
  }

  /** The function that a name alone stands for. */
  private fnOf(e: Extract<Expr, { k: 'name' }>): Fn | undefined {
    if (!e.given) {
      const own = this.mine(e.name)[0];
      if (own) return own;
      // `&Lamp::on`
      const cut = e.name.lastIndexOf('::');
      const cls = cut < 0 ? undefined : this.classOf(e.name.slice(0, cut));
      const fn = cls && methodsOf(cls, e.name.slice(cut + 2))[0];
      return fn?.slot ? this.chosenLater(fn) : fn;
    }
    for (const t of this.drawn(e.name)) {
      const fn = this.draw(t, undefined, e.given);
      if (fn) return fn;
    }
    return undefined;
  }

  /** Calls a virtual function by its name, so that every object takes its own. */
  private chosenLater(fn: Fn): Fn {
    let way = this.laters.get(fn);
    if (!way) {
      const { at } = fn;
      const e: Expr = { k: 'call', of: { k: 'name', name: fn.name, at }, args: fn.params.map((p) => ({ k: 'name', name: p.name, at })), at };
      this.laters.set(fn, (way = { ...fn, name: `${fn.name} `, body: fn.ret.k === 'void' ? { k: 'expr', e, at } : { k: 'return', e, at } }));
      delete way.slot;
      delete way.lacks;
    }
    return way;
  }
  private readonly laters = new Map<Fn, Fn>();

  private binaryType(e: Extract<Expr, { k: 'binary' }>): Type {
    if (e.op === ',') return this.typeOf(e.b);
    const [a, b] = [this.typeOf(e.a), this.typeOf(e.b)];
    const own = this.operator(e, a);
    // `doc["name"] | "nobody"` gives a text.
    if (own) return own.ret.k === 'any' ? this.decayed(b) : own.ret;
    if (['==', '!=', '<', '>', '<=', '>=', '&&', '||'].includes(e.op)) return BOOL;
    if (isNum(a) && isNum(b)) {
      if (e.op === '<<' || e.op === '>>') return this.grown(a);
      return this.common(a, b);
    }
    if (e.op === '+' && (a.k === 'string' || b.k === 'string')) return STRING;
    const [x, y] = [this.decayed(a), this.decayed(b)];
    if (e.op === '+' && isText(x) && isText(y)) return fail(e.at, 'İki metin böyle toplanmaz. İlkini String("…") içine yaz.', 'Two texts cannot be added like this. Put the first one into String("…").');
    if ((e.op === '+' || e.op === '-') && x.k === 'ptr' && isWhole(y)) return x;
    if (e.op === '+' && y.k === 'ptr' && isWhole(x)) return y;
    if (e.op === '-' && x.k === 'ptr' && y.k === 'ptr') return this.int;
    const wrong = isNum(a) ? b : a;
    if (this.open(a) || this.open(b)) this.saySo(e.at);
    return fail(e.at, `"${e.op}" ${named(a).tr} ile ${named(b).tr} arasında çalışmaz.${wrong.k === 'string' ? ' Sayıya çevirmek için .toInt() yaz.' : ''}`, `"${e.op}" does not work between ${named(a).en} and ${named(b).en}.${wrong.k === 'string' ? ' Write .toInt() to get a number.' : ''}`);
  }

  /**
   * What an expression with a sign really says when the program gave this sign a meaning of its own:
   * `a + b` is `a.operator+(b)` or `operator+(a, b)` then.
   */
  private meant(e: Expr): Expr | undefined {
    if (!this.program.operators.size || !['binary', 'assign', 'unary', 'post', 'index'].includes(e.k)) return undefined;
    let found = this.meanings.get(e);
    if (found === undefined) {
      this.meanings.set(e, null);
      this.meanings.set(e, (found = this.meaning(e) ?? null));
    }
    return found ?? undefined;
  }
  private readonly meanings = new Map<Expr, Expr | null>();

  private meaning(e: Expr): Expr | undefined {
    const { at } = e;
    const zero: Expr = { k: 'num', value: 0, type: this.int, at };
    switch (e.k) {
      case 'binary': {
        if (e.op === ',') return undefined;
        const own = this.signed(e.op, at, [e.a, e.b]);
        if (own) return own;
        // An object that turns into a number counts as one here.
        const plain = (x: Expr): Expr | undefined => {
          const t = this.typeOf(x);
          const way = t.k === 'struct' ? line(t).flatMap((c) => c.methods).find((f) => f.turns) : undefined;
          return way && { k: 'cast', to: way.ret, args: [x], at: x.at };
        };
        const [a, b] = [plain(e.a), plain(e.b)];
        return a || b ? { ...e, a: a ?? e.a, b: b ?? e.b } : undefined;
      }
      case 'assign': {
        const t = this.typeOf(e.to);
        // The usual `=` of a class hides the ones of the class below.
        if (!e.op && (t.k !== 'struct' || !(t.methods.some((f) => f.name === 'operator=') || t.templates?.some((f) => f.name === 'operator=')))) return undefined;
        return this.signed(`${e.op}=`, at, [e.to, e.from]);
      }
      case 'unary':
        return e.op === '&' ? undefined : this.signed(e.op, at, [e.of]);
      case 'post':
        return this.signed(e.op, at, [e.of, zero]);
      case 'index':
        return this.typeOf(e.of).k === 'struct' ? this.signed('[]', at, [e.of, e.i]) : undefined;
    }
    return undefined;
  }

  /** The call behind a sign, if the program has a function for these values. */
  private signed(op: string, at: Expr['at'], args: [Expr, ...Expr[]]): Expr | undefined {
    if (!this.program.operators.has(op)) return undefined;
    const [first, ...rest] = args;
    const name = `operator${op}`;
    const t = this.typeOf(first);
    const kinds = args.map((a) => (a.k === 'list' ? undefined : this.typeOf(a)));
    const enums = kinds.some((k) => k && isNum(k) && k.own);
    // Objects that turn into numbers can also meet as numbers. Then the way with less turning wins.
    const plain = args.length > 1 && kinds.every((k) => k && (isNum(k) || this.turn(k, this.basic('double')))) ? kinds.reduce((sum, k) => sum + (!isNum(k!) ? 5 : k.own ? 1 : 0), 0) : Infinity;
    const wins = (fn: Fn | undefined, values: Expr[]): boolean => !!fn && fn.params.reduce((sum, p, i) => sum + (values[i] ? (this.fits(values[i], p.type) ?? 0) : 0), 0) < plain;
    if (t.k === 'struct' && wins(this.chosen(methodsOf(t, name), this.drawnOf(t, name), rest), rest)) return { k: 'call', of: { k: 'member', of: first, name, arrow: false, at }, args: rest, at };
    // Between numbers and addresses a sign always means what it means.
    if (!enums && kinds.every((k) => !k || isNum(k) || k.k === 'ptr' || k.k === 'array')) return undefined;
    // Those that stand next to the class count too: `a + b` finds `std::operator+`.
    const homes = kinds.flatMap((k) => (k?.k === 'struct' && spacesOf(k).length ? [[...spacesOf(k), name].join('::')] : []));
    const from = [name, ...homes].find((n) => wins(this.chosen(this.mine(n), this.drawn(n), args), args));
    return from === undefined ? undefined : { k: 'call', of: { k: 'name', name: from, at }, args, at };
  }

  /** What turns an object into this type: its `operator float()`. */
  private turn(from: Type, to: Type): Fn | undefined {
    if (from.k !== 'struct') return undefined;
    const list = line(from).flatMap((c) => c.methods.filter((f) => f.turns));
    const same = list.find((f) => sameType(f.ret, to));
    if (same) return same;
    if (isNum(to)) return list.find((f) => isNum(f.ret) && (f.ret.name !== 'bool' || to.name === 'bool')) ?? (to.name === 'bool' ? list.find((f) => f.ret.k === 'ptr') : undefined);
    return isText(to) ? list.find((f) => (to.k === 'string' ? isText(f.ret) : isChars(f.ret))) : undefined;
  }

  /** `now + span` between objects of a library, `red + blue` between its structs. */
  private operator(e: Extract<Expr, { k: 'binary' }>, a: Type): Signature | undefined {
    if (a.k === 'struct') return this.pick(this.libFunctions.get(`operator${e.op}`) ?? [], [e.a, e.b]);
    const list = a.k === 'lib' ? this.methods.get(a.name)?.get(`operator${e.op}`) : undefined;
    return list && this.pick(list, [e.b]);
  }

  /** What turns an object of a library into this type: `int x = doc["x"];`. The class has a method with a name of ours for it. */
  private turned(from: Type, to: Type): Signature | undefined {
    if (from.k !== 'lib') return undefined;
    const way = isNum(to) ? (to.name === 'bool' ? 'as_bool' : 'as_number') : to.k === 'string' ? 'as_text' : isChars(to) ? 'as_chars' : to.k === 'lib' && to.name !== from.name ? `as_${to.name}` : '';
    return this.methods.get(from.name)?.get(way)?.[0];
  }

  /** The value could be a number or a text, and nobody but the person knows which one. */
  private open(t: Type): boolean {
    return t.k === 'lib' && ['as_text', 'as_number'].every((way) => this.methods.get(t.name)?.has(way));
  }
  private saySo(at: Spot): never {
    return fail(at, 'Bu değer sayı da olabilir metin de. Hangisi olduğunu yaz: .as<int>(), .as<float>() ya da .as<const char*>()', 'This value could be a number or a text. Say which one: .as<int>(), .as<float>() or .as<const char*>()');
  }

  /** `lamp.count` where the count belongs to the class as a whole. */
  private shared_(e: Extract<Expr, { k: 'member' }>): Expr | undefined {
    let t = this.typeOf(e.of);
    if (e.name.startsWith(' ')) return this.part(e, t);
    if (t.k === 'ptr') t = t.to;
    if (t.k !== 'struct' || route(t, e.name)) return undefined;
    const name = line(t).map((c) => `${c.name}::${e.name}`).find((n) => this.scopes[0]!.has(n));
    return name ? { k: 'name', name, at: e.at } : undefined;
  }

  /** `auto [a, b] = pair;`: the first, the second … part of a value. */
  private part(e: Extract<Expr, { k: 'member' }>, t: Type): Expr {
    const old = this.parts.get(e);
    if (old) return old;
    const n = Number(e.name);
    const { at } = e;
    // `std::array` is a struct around a list.
    const [first, more] = t.k === 'struct' ? t.fields : [];
    const [list, of]: [Type, Expr] = first?.type.k === 'array' && !more && t.k === 'struct' && t.name.startsWith('std::') ? [first.type, { k: 'member', of: e.of, name: first.name, arrow: false, at }] : [t, e.of];
    const names = t.k === 'struct' ? t.fields.filter((f) => !f.name.startsWith(' ')) : [];
    if (list.k === 'array' ? n >= list.n : !names[n]) fail(at, `Bu değerin ${list.k === 'array' ? list.n : names.length} parçası var, köşeli parantezde daha çok ad yazıyor.`, `This value has ${list.k === 'array' ? list.n : names.length} parts, but there are more names between the square brackets.`);
    const out: Expr = list.k === 'array' ? { k: 'index', of, i: { k: 'num', value: n, type: this.int, at }, at } : { k: 'member', of: e.of, name: names[n]!.name, arrow: false, at };
    this.parts.set(e, out);
    return out;
  }
  private readonly parts = new Map<Expr, Expr>();

  /** `receiver.command`, a value that a class of a library shows. */
  private libField(e: Extract<Expr, { k: 'member' }>): { type: Type; native: Native } | undefined {
    const t = this.typeOf(e.of);
    const of = e.arrow && t.k === 'ptr' ? t.to : t;
    return of.k === 'lib' ? this.libFields.get(of.name)?.get(e.name) : undefined;
  }

  private member(e: Extract<Expr, { k: 'member' }>): Route {
    this.point(e);
    let t = this.typeOf(e.of);
    if (e.arrow) {
      if (t.k !== 'ptr') fail(e.at, `Burada "->" yerine "." yazılır.`, `Write "." instead of "->" here.`);
      t = t.to;
    } else if (t.k === 'ptr' && (t.to.k === 'struct' || t.to.k === 'lib')) fail(e.at, `Bu bir adres: "." yerine "->" yaz.`, `This is an address: write "->" instead of ".".`);
    if (t.k !== 'struct') return fail(e.at, `${sentence(named(t).tr)}, içinde "${e.name}" yok.`, `This is ${named(t).en} and has no "${e.name}".`);
    const name = this.aliases.get(`${t.name}.${e.name}`) ?? e.name;
    const way = route(t, name);
    if (way) {
      this.open_(way.list.fields[way.i]!.veil, e.name, e.at);
      return way;
    }
    if (methodsOf(t, e.name).length) fail(e.at, `"${e.name}" bir fonksiyon: parantezleri eksik.`, `"${e.name}" is a function: its brackets are missing.`);
    const near = closest(e.name, line(t).flatMap((c) => [...c.fields, ...c.methods]).map((f) => f.name));
    return fail(e.at, `"${t.name}" içinde "${e.name}" yok.${near ? ` "${near}" mi demek istedin?` : ''}`, `"${t.name}" has no "${e.name}".${near ? ` Did you mean "${near}"?` : ''}`);
  }

  /** `guard->on()`, where the guard is an object that leads to another one. */
  private point(e: Extract<Expr, { k: 'member' }>): void {
    if (!e.arrow || !this.program.operators.has('->')) return;
    const t = this.typeOf(e.of);
    if (t.k === 'struct' && methodsOf(t, 'operator->').length) e.of = { k: 'call', of: { k: 'member', of: e.of, name: 'operator->', arrow: false, at: e.at }, args: [], at: e.at };
  }

  // Values

  /** What `sizeof` looks at. In `Lamp *lamp = malloc(sizeof *lamp);` the name on the left counts already, because only its type is needed. */
  private measured(e: Expr): Type {
    const { born } = this;
    if (!born || this.near(born.name)) return this.typeOf(e);
    const scope = this.scopes.at(-1)!;
    scope.set(born.name, born.v);
    try {
      return this.typeOf(e);
    } finally {
      scope.delete(born.name);
    }
  }
  /** The variable whose starting value is being worked out. */
  private born: { name: string; v: Var } | undefined;

  /** A number that is known before the program runs. */
  private known(e: Expr): number | undefined {
    if (e.k === 'num') return e.value;
    if (e.k === 'name') {
      const v = this.find(e.name);
      if (v) return v.value;
      if (this.field(e.name)) return undefined;
      const own = this.named(e.name)?.value;
      if (own !== undefined) return own;
      const lib = this.brings(e.name) ? this.libNames.get(e.name)?.value : undefined;
      return typeof lib === 'number' ? lib : undefined;
    }
    // A text in quotes is a list of letters with a zero at its end, and no pointer yet.
    if (e.k === 'size') return e.of?.k === 'text' ? e.of.bytes.length + 1 : sizeOf(e.type ?? this.measured(e.of!), this.sizes);
    if (e.k === 'unary' && (e.op === '-' || e.op === '~' || e.op === '+') && !this.meant(e)) {
      const v = this.known(e.of);
      const t = v === undefined ? undefined : this.typeOf(e);
      return t && isNum(t) ? fit(e.op === '-' ? 0 - v! : e.op === '~' ? ~v! : v!, t) : undefined;
    }
    if (e.k !== 'binary' || !['+', '-', '*', '/', '%', '<<', '&', '|'].includes(e.op) || this.meant(e)) return undefined;
    const [a, b] = [this.known(e.a), this.known(e.b)];
    if (a === undefined || b === undefined) return undefined;
    const t = this.typeOf(e);
    if (!isNum(t) || t.size === 8) return undefined;
    if ((e.op === '/' || e.op === '%') && b === 0) {
      if (!t.float) fail(e.at, 'Bir sayı sıfıra bölünemez.', 'A number cannot be divided by zero.');
      return undefined;
    }
    if (e.op === '/' && !t.float) this.halves(e, a, b);
    if (!t.float && e.op !== '<<') {
      // What is too large for an int is lost without a word on the real chip as well.
      const exact = { '+': a + b, '-': a - b, '*': a * b }[e.op];
      if (exact !== undefined && t.signed && fit(exact, t) !== exact) this.warn(e.at, `Sonuç (${exact}) ${typeName(t)} türüne sığmıyor ve ${fit(exact, t)} oluyor. Sayılardan birinin sonuna L yaz.`, `The result (${exact}) does not fit into ${typeName(t)} and becomes ${fit(exact, t)}. Write an L behind one of the numbers.`);
    }
    const [x, y] = [fit(a, t), fit(b, t)];
    if (t.size === 4 && e.op === '*' && !t.float) return fit(Math.imul(x, y), t);
    return fit({ '+': x + y, '-': x - y, '*': x * y, '/': t.float ? x / y : Math.trunc(x / y), '%': x % y, '<<': b > 31 ? 0 : a << b, '&': x & y, '|': x | y }[e.op]!, t);
  }

  /** Puts a value on the stack. */
  private value(e: Expr): Type {
    return this.at_(e.at, () => this.values(e));
  }

  private values(e: Expr): Type {
    const type = this.typeOf(e);
    const known = this.known(e);
    if (known !== undefined) {
      this.push(known);
      return type;
    }
    const own = this.meant(e);
    if (own) return this.value(own);
    if (isGone(e)) return this.value((e as Extract<Expr, { k: 'cast' }>).args[0]!);
    switch (e.k) {
      case 'text':
        this.push(this.text(e.bytes));
        return type;
      case 'null':
        this.push(0);
        return type;
      case 'this':
        // The struct itself lies in the first place. Its address has to outlive the function.
        this.self();
        this.native(boxed, 1);
        return type;
      case 'name': {
        const v = this.find(e.name);
        if (v || this.field(e.name)) return this.load(this.place(e));
        const fn = this.fnOf(e);
        const register = this.registers.get(e.name);
        if (fn) this.push(this.fnRef(fn));
        else if (register) this.load({ k: 'register', ...register });
        else this.push(this.libNames.get(e.name)!.value);
        return type;
      }
      case 'member':
        if (this.shared_(e)) return this.value(this.shared_(e)!);
        if (this.libField(e)) {
          this.owner(e);
          this.native(this.libField(e)!.native, 1);
        } else {
          const way = this.member(e);
          this.owner(e);
          for (const n of [...way.via, way.i]) this.emit(Op.FIELD, n);
          if (way.list.fields[way.i]!.type.k === 'ref') this.emit(Op.OPEN, Op.GET);
        }
        return type;
      case 'index':
        if (this.typeOf(e.of).k === 'string') {
          this.value(e.of);
          this.whole(e.i);
          this.native(stringAt, 2);
          return type;
        }
        if (this.indexed(e)) return this.value(this.indexed(e)!);
        return this.load(this.place(e));
      case 'unary':
        return this.unary(e, type);
      case 'post': {
        this.step(e.of, e.op === '++' ? 1 : -1, 'old', e.at);
        return type;
      }
      case 'binary':
        return this.binary(e, type);
      case 'assign':
        this.assign(e, true);
        return type;
      case 'choose': {
        // One of two objects, not a copy of it.
        if (type.k === 'struct' && this.eitherPlace(e)) return this.load(this.place(e));
        this.truth(e.test);
        const no = this.jump(Op.JZ);
        const yes = this.unsure(() => this.into(e.yes, type));
        const end = this.jump(Op.JMP);
        this.land(no);
        const other = this.unsure(() => this.into(e.no, type));
        this.never(yes);
        if (!other.length) this.land(end);
        else {
          const past = this.jump(Op.JMP);
          this.land(end);
          this.never(other);
          this.land(past);
        }
        return type;
      }
      case 'call':
        this.call(e, false);
        return type;
      case 'cast':
        this.cast(e, type);
        return type;
      case 'lambda':
        this.lambda(e);
        return type;
      case 'free':
        this.free(e);
        return type;
      case 'make': {
        if (e.n) {
          const n = this.known(e.n);
          if (n === undefined) {
            const one = this.factory(e.type, e.at);
            const most = Math.floor((this.sizes.int === 2 ? 8_192 : 300_000) / sizeOf(e.type, this.sizes));
            this.whole(e.n);
            this.native((m: Machine, count: number) => (count < 0 || count > most ? m.stop(`Bu liste için yer yok: ${count} öğe isteniyor.`, `There is no room for this list: ${count} items are asked for.`) : new Ref(Array.from({ length: count }, () => one(m)), 0)), 1);
            if (this.lively(e.type)) this.eachOf(() => {
              this.wake(e.type, e.at);
              this.emit(Op.POP);
            });
            return type;
          }
          const list = e.args[0];
          if (list?.k === 'list') this.filled({ k: 'array', of: e.type, n }, list);
          else this.fresh({ k: 'array', of: e.type, n }, e.at);
          this.push(0);
          this.emit(Op.MAKEREF);
        } else if (e.here) {
          this.value(e.here);
          const [one] = e.args;
          if (one?.k === 'list' && e.args.length === 1) this.filled(e.type, one);
          else if (one && e.args.length === 1 && sameType(this.typeOf(one), e.type)) this.into(one, e.type);
          else this.create(e.type, e.args, e.at);
          this.native(putHere, 2);
        } else {
          this.emit(Op.MAKE, this.constant(() => [0]));
          this.emit(Op.DUP);
          this.push(0);
          if (e.args[0]?.k === 'list' && e.args.length === 1) this.filled(e.type, e.args[0]);
          else this.create(e.type, e.args, e.at);
          this.emit(Op.SET);
          this.push(0);
          this.emit(Op.MAKEREF);
        }
        return type;
      }
    }
    throw new Error(`no value for ${e.k}`);
  }

  private text(bytes: string): Ref {
    let r = this.texts.get(bytes);
    if (!r) this.texts.set(bytes, (r = new Ref([...Array.from(bytes, (c) => this.char(c.charCodeAt(0))), 0], 0)));
    return r;
  }

  private char(c: number): number {
    return this.sizes.charSigned ? signedChar(c) : c;
  }

  private fnRef(fn: Fn): FnRef {
    const id = this.number(fn);
    return (this.refs[id] ??= new FnRef(id));
  }
  private readonly refs: FnRef[] = [];

  // Objects that go

  /** Runs something when an object of this type goes. */
  private dies(t: Type): boolean {
    if (t.k === 'array') return this.dies(t.of);
    if (t.k !== 'struct') return false;
    let known = this.dying.get(t);
    if (known === undefined) this.dying.set(t, (known = line(t).some((c) => c.ender && !(c.ender.body && nothing(c.ender.body))) || t.fields.some((f) => this.dies(f.type))));
    return known;
  }
  private readonly dying = new Map<Struct, boolean>();

  /** What runs when an object of this class goes. */
  private enderOf(t: Struct): Fn {
    if (t.ender) return t.ender;
    let quiet = this.quietEnds.get(t);
    if (!quiet) this.quietEnds.set(t, (quiet = { ...this.still(t), name: `~${t.name}`, role: 'ender' }));
    return quiet;
  }
  private readonly quietEnds = new Map<Struct, Fn>();
  /** A function of a class that nobody has written. */
  private still(t: Struct): Fn {
    const { at } = this.program.functions[0]!;
    return { name: t.name, at, ret: VOID, params: [], of: t, body: { k: 'empty', at }, space: spaceOf(t) };
  }

  /** Ends the object on the stack. */
  private endValue(t: Type): void {
    if (t.k === 'array') {
      for (let i = t.n - 1; i >= 0; i--) {
        this.emit(Op.DUP, Op.FIELD, i);
        this.endValue(t.of);
      }
      this.emit(Op.POP);
    } else this.emit(Op.CALL, this.number(this.enderOf(t as Struct)));
  }

  /** Ends all objects from this one on, the last one first. */
  private endFrom(list: readonly Mortal[], from: number, except = -1): void {
    for (let i = list.length - 1; i >= from; i--) {
      const { slot, type, unsure } = list[i]!;
      if (slot === except) continue;
      let past: number | undefined;
      if (unsure) {
        this.emit(Op.LOAD, slot);
        past = this.jump(Op.JZ);
      }
      this.emit(Op.LOAD, slot);
      this.endValue(type);
      if (past !== undefined) this.land(past);
    }
  }
  private finish(from: number): void {
    this.endFrom(this.mortals, from);
    this.mortals.length = from;
  }

  /** One whole expression. What it made on its way goes at its end. */
  private full(work: () => void): void {
    const before = this.temps;
    this.temps = [];
    work();
    this.endFrom(this.temps, 0);
    this.temps = before;
  }

  /** Remembers the object on the stack when nobody else will: `Guard().check()`. */
  private guest(e: Expr, t: Type): void {
    if (this.dies(t) && !this.hasPlace(e)) this.remember(t);
  }
  private remember(t: Type): void {
    const slot = this.slot();
    this.emit(Op.DUP, Op.STORE, slot);
    this.temps.push({ slot, type: t });
  }

  /** Something that may not happen. Gives the objects that come only then. */
  private unsure(work: () => void): Mortal[] {
    const from = this.temps.length;
    work();
    const list = this.temps.slice(from);
    for (const t of list) t.unsure = true;
    return list;
  }
  /** It did not happen. */
  private never(list: readonly Mortal[]): void {
    for (const { slot } of list) {
      this.push(0);
      this.emit(Op.STORE, slot);
    }
  }

  /** `delete lamp;` */
  private free(e: Extract<Expr, { k: 'free' }>): void {
    const t = this.decayed(this.typeOf(e.of));
    if (e.here) {
      const own = t.k === 'ptr' ? t.to : t;
      this.value(e.of);
      if (!this.dies(own)) return this.emit(Op.POP);
      if (t.k === 'ptr') this.emit(Op.OPEN, Op.GET);
      return this.endValue(own);
    }
    if (t.k !== 'ptr') return fail(e.of.at, `"delete" bir adres ister, bu ${named(t).tr}.`, `"delete" needs an address, but this is ${named(t).en}.`);
    this.value(e.of);
    const { to } = t;
    const slot = to.k === 'struct' ? line(to).find((c) => c.ender?.slot)?.ender!.slot : undefined;
    if (to.k !== 'struct' || (!slot && !this.dies(to))) return this.emit(Op.POP);
    // An address that leads nowhere is fine.
    const held = this.slot();
    this.emit(Op.DUP, Op.STORE, held);
    const past = this.jump(Op.JZ);
    this.emit(Op.LOAD, held);
    const end = () => {
      if (!slot || to.kind === undefined) return this.endValue(to);
      this.emit(Op.DUP);
      this.native(this.wayTo(slot, to.kind, `~${to.name}`), 1);
      this.emit(Op.SWAP);
      this.emit(Op.CALLV, 1);
    };
    if (e.all) {
      this.eachOf(end, true);
      this.emit(Op.POP);
    } else {
      this.emit(Op.OPEN, Op.GET);
      end();
    }
    this.land(past);
  }

  // Classes with virtual functions

  private wayTo(slot: object, kind: number, name: string): Native {
    let way = this.waysTo.get(slot);
    if (!way) this.waysTo.set(slot, (way = brought(slot, kind, name)));
    return way;
  }
  private readonly waysTo = new Map<object, Native>();

  /** The functions that an object of this class brings, by what was promised. */
  private promisesOf(t: Struct): Map<object, Fn> {
    const out = new Map<object, Fn>();
    for (const c of line(t)) for (const f of c.methods) if (f.slot && !out.has(f.slot)) out.set(f.slot, f);
    return out;
  }
  private kindFor(t: Struct): Kind {
    let kind = this.kinds.get(t);
    if (kind) return kind;
    this.kinds.set(t, (kind = new Kind(t.name, new Set(line(t).map((c) => c.name)))));
    for (const [slot, fn] of this.promisesOf(t)) if (fn.body || fn.lacks !== 'pure') kind.table.set(slot, this.fnRef(fn));
    const end = line(t).find((c) => c.ender?.slot)?.ender!.slot;
    if (end) kind.table.set(end, this.fnRef(this.enderOf(t)));
    return kind;
  }
  private readonly kinds = new Map<Struct, Kind>();
  /** Tells the object in the first place which class it is of from now on. */
  private become(t: Struct): void {
    if (t.kind === undefined) return;
    this.emit(Op.LOAD, 0);
    this.push(t.kind);
    this.push(this.kindFor(t));
    this.emit(Op.SET);
  }

  // Copies

  /** The constructor that makes a second one. `gone`: the one for values that nobody needs any more. */
  private copier(t: Struct, gone = false): Fn | undefined {
    return t.makers.find(({ params: [p, ...rest] }) => p?.type.k === 'ref' && !!p.type.gone === gone && sameType(p.type.to, t) && rest.every((x) => x.init));
  }
  /** Is there more to do than to copy the fields as they are? */
  private copies(t: Type): boolean {
    if (t.k !== 'struct') return false;
    let known = this.copying.get(t);
    if (known === undefined) this.copying.set(t, (known = !!this.copier(t) || !!this.copier(t, true) || (!!t.base && this.copies(t.base)) || t.fields.some((f) => this.copies(f.type))));
    return known;
  }
  private readonly copying = new Map<Struct, boolean>();
  private copierOf(t: Struct): Fn {
    const own = this.copier(t);
    if (own) return own;
    let quiet = this.quietCopies.get(t);
    if (!quiet) {
      const still = this.still(t);
      this.quietCopies.set(t, (quiet = { ...still, params: [{ name: ' other', type: { k: 'ref', to: t }, at: still.at }] }));
    }
    return quiet;
  }
  private readonly quietCopies = new Map<Struct, Fn>();

  /** Makes a second one of the struct on the stack. A fresh one that belongs to nobody stays as it is. */
  private second(t: Struct, e: Expr): void {
    if (!this.hasPlace(e)) return this.dies(t) || this.copies(t) ? undefined : this.emit(Op.COPY);
    if (!this.copies(t)) return this.emit(Op.COPY);
    this.native(boxed, 1);
    this.copied(t, isGone(e));
  }
  /** The same from its address. */
  private copied(t: Struct, gone: boolean): void {
    const maker = (gone && this.copier(t, true)) || this.copierOf(t);
    const slot = this.slot();
    this.emit(Op.STORE, slot);
    this.emit(Op.MAKE, this.constant(this.factory(t, this.at)));
    this.emit(Op.DUP, Op.LOAD, slot);
    this.hand(maker, [], 1);
    this.emit(Op.CALL, this.number(maker));
  }
  /** The fields of a copy, when nobody has written how it is made. */
  private copyFields(t: Struct): void {
    const source = () => this.emit(Op.LOAD, 1, Op.OPEN, Op.GET);
    if (t.base) {
      this.emit(Op.LOAD, 0, Op.LOAD, 1);
      this.emit(Op.CALL, this.number(this.copierOf(t.base)));
    }
    t.fields.forEach((f, i) => {
      if (i < (t.from ?? 0) || i === t.kind) return;
      this.emit(Op.LOAD, 0);
      this.push(i);
      source();
      if (this.copies(f.type)) {
        this.push(i);
        this.emit(Op.MAKEREF);
        this.copied(f.type as Struct, false);
      } else this.emit(Op.FIELD, i, Op.COPY);
      this.emit(Op.SET);
    });
    this.become(t);
  }

  /** Does something for each object behind the address on the stack, from the first to the last. The address stays. */
  private eachOf(work: () => void, back = false): void {
    const [ref, i] = [this.slot(), this.slot()];
    this.emit(Op.DUP, Op.STORE, ref);
    if (back) {
      this.emit(Op.LOAD, ref);
      this.native(behind, 1);
      this.push(-1);
      this.emit(Op.ADD);
    } else this.push(0);
    this.emit(Op.STORE, i);
    const again = this.ops.length;
    this.emit(Op.LOAD, i);
    if (back) {
      this.push(0);
      this.emit(Op.GE);
    } else {
      this.emit(Op.LOAD, ref);
      this.native(behind, 1);
      this.emit(Op.LT);
    }
    const end = this.jump(Op.JZ);
    this.emit(Op.LOAD, ref, Op.OPEN, Op.LOAD, i, Op.ADD, Op.GET);
    work();
    this.emit(Op.INCL, i, back ? -1 : 1, 4);
    this.emit(Op.JMP, again);
    this.land(end);
  }

  /** Puts the struct on the stack that `x.name` or `x->name` belongs to. */
  private owner(e: Extract<Expr, { k: 'member' }>): void {
    this.point(e);
    const t = this.value(e.of);
    if (!e.arrow) return this.guest(e.of, t);
    this.emit(Op.OPEN);
    this.emit(Op.GET);
  }

  /** `EEPROM[5]`: a library object with square brackets of its own. */
  private indexed(e: Extract<Expr, { k: 'index' }>): Expr | undefined {
    const t = this.typeOf(e.of);
    // `palette[3]`: a struct that comes with a library.
    if (t.k === 'struct' && this.pick(this.libFunctions.get('operator[]') ?? [], [e.of, e.i])) return { k: 'call', of: { k: 'name', name: 'operator[]', at: e.at }, args: [e.of, e.i], at: e.at };
    if (t.k !== 'lib' || !this.methods.get(t.name)?.has('operator[]')) return undefined;
    return { k: 'call', of: { k: 'member', of: e.of, name: 'operator[]', arrow: false, at: e.at }, args: [e.i], at: e.at };
  }

  /** The place where the value of an expression lies. Undefined for a value that lies nowhere. */
  private tryPlace(e: Expr): Place | undefined {
    const meant = this.meant(e);
    if (meant) return this.tryPlace(meant);
    if (e.k === 'name') {
      const v = this.find(e.name);
      if (v?.bare) return undefined;
      if (v?.where === 'taken') {
        this.emit(Op.LOAD, this.taken!.slot);
        this.push(v.slot);
        if (v.type.k !== 'ref') return { k: 'at', type: v.type };
        this.emit(Op.GET, Op.OPEN);
        return { k: 'at', type: v.type.to };
      }
      if (v) {
        if (v.type.k !== 'ref') return { k: v.where as 'local' | 'global', slot: v.slot, type: v.type };
        this.emit(v.where === 'local' ? Op.LOAD : Op.GLOAD, v.slot);
        this.emit(Op.OPEN);
        return { k: 'at', type: v.type.to };
      }
      const f = this.field(e.name);
      if (!f) {
        const register = this.fnOf(e) ? undefined : this.registers.get(e.name);
        return register && { k: 'register', ...register };
      }
      this.self();
      return this.reach(f);
    }
    if (e.k === 'member') {
      const shared = this.shared_(e);
      if (shared) return this.tryPlace(shared);
      if (this.libField(e)) return undefined;
      const way = this.member(e);
      this.owner(e);
      return this.reach(way);
    }
    if (e.k === 'index') {
      const own = this.indexed(e);
      if (own) return this.tryPlace(own);
      const t = this.typeOf(e.of);
      if (t.k === 'string') return undefined;
      this.value(e.of);
      if (t.k === 'ptr') {
        this.emit(Op.OPEN);
        this.whole(e.i);
        this.emit(Op.ADD);
        return { k: 'at', type: t.to };
      }
      this.whole(e.i);
      return { k: 'at', type: (t as { of: Type }).of };
    }
    if (e.k === 'unary' && e.op === '*') {
      const t = this.typeOf(e.of);
      if (t.k === 'fn') return undefined;
      this.into(e.of, this.decayed(t));
      this.emit(Op.OPEN);
      return { k: 'at', type: (this.decayed(t) as { to: Type }).to };
    }
    if (e.k === 'unary' && (e.op === '++' || e.op === '--')) {
      this.step(e.of, e.op === '++' ? 1 : -1, 'none', e.at);
      return this.tryPlace(e.of);
    }
    if (e.k === 'cast' && e.literal) {
      this.cast(e, e.to);
      this.native((_m, made: unknown) => new Ref([made], 0), 1);
      this.emit(Op.OPEN);
      return { k: 'at', type: e.to };
    }
    if (isGone(e) || (e.k === 'cast' && e.to.k === 'ref')) {
      const p = this.tryPlace((e as Extract<Expr, { k: 'cast' }>).args[0]!);
      return p && { ...p, type: this.typeOf(e) };
    }
    if (e.k === 'call' && this.callRet(e).k === 'ref') {
      this.call(e, false, true);
      this.emit(Op.OPEN);
      return { k: 'at', type: this.typeOf(e) };
    }
    if (e.k === 'choose' && this.eitherPlace(e)) {
      this.truth(e.test);
      const no = this.jump(Op.JZ);
      this.unsure(() => this.address(this.place(e.yes)));
      const end = this.jump(Op.JMP);
      this.land(no);
      this.unsure(() => this.address(this.place(e.no)));
      this.land(end);
      this.emit(Op.OPEN);
      return { k: 'at', type: this.typeOf(e.yes) };
    }
    return undefined;
  }
  /** `(day ? sun : moon) = 5` */
  private eitherPlace(e: Extract<Expr, { k: 'choose' }>): boolean {
    return this.hasPlace(e.yes) && this.hasPlace(e.no) && sameType(this.typeOf(e.yes), this.typeOf(e.no));
  }

  /** The place of a field of the object on the stack. */
  private reach({ via, list, i }: Route): Place {
    for (const n of via) this.emit(Op.FIELD, n);
    this.push(i);
    const { type } = list.fields[i]!;
    if (type.k !== 'ref') return { k: 'at', type };
    this.emit(Op.GET, Op.OPEN);
    return { k: 'at', type: type.to };
  }

  private hasPlace(e: Expr): boolean {
    const meant = this.meant(e);
    if (meant) return this.hasPlace(meant);
    if (e.k === 'name') {
      const v = this.find(e.name);
      return v ? !v.bare : !!this.field(e.name) || (this.registers.has(e.name) && !this.fnOf(e));
    }
    if (e.k === 'member') return !this.libField(e);
    if (e.k === 'index') return this.indexed(e) ? this.hasPlace(this.indexed(e)!) : this.typeOf(e.of).k !== 'string';
    if (e.k === 'unary') return e.op === '*' ? this.typeOf(e.of).k !== 'fn' : e.op === '++' || e.op === '--';
    if (e.k === 'cast' && e.literal) return true;
    if (isGone(e) || (e.k === 'cast' && e.to.k === 'ref')) return this.hasPlace((e as Extract<Expr, { k: 'cast' }>).args[0]!);
    if (e.k === 'choose') return this.eitherPlace(e);
    return e.k === 'call' && this.callRet(e).k === 'ref';
  }

  private place(e: Expr): Place {
    const p = this.at_(e.at, () => this.tryPlace(e));
    if (p) return p;
    return fail(e.at, 'Buraya değer verilemez: solda bir değişken olmalı.', 'Nothing can be stored here: a variable has to stand on the left.');
  }

  /** Values declared with `const` stay as they are. */
  private writable(e: Expr): void {
    const own = e.k === 'name' && !this.find(e.name) && this.fn?.of && this.fn.still ? this.field(e.name) : undefined;
    if (own && e.k === 'name' && !own.list.fields[own.i]!.loose && own.list.fields[own.i]!.type.k !== 'ref') fail(e.at, `"${this.fn!.name}" fonksiyonunun sonunda const yazıyor: "${e.name}" değerini değiştiremez.`, `The function "${this.fn!.name}" ends with const: it cannot change "${e.name}".`);
    if (e.k === 'member' && !e.arrow && e.of.k === 'name' && this.find(e.of.name)?.isConst && plainOf(this.typeOf(e.of)).k === 'struct') {
      const way = this.member(e);
      if (!way.list.fields[way.i]!.loose) this.writable(e.of);
    }
    if (e.k === 'name') {
      const v = this.find(e.name);
      if (v?.where === 'taken' && v.type.k !== 'ref' && !v.isConst && !this.taken!.how.mutable) fail(e.at, `İşlev "${e.name}" değişkeninin yalnız kopyasını aldı, o değişmez. Kendisini almak için köşeli paranteze [&${e.name}] yaz.`, `This function took only a copy of "${e.name}", which cannot change. Write [&${e.name}] into the square brackets to take the variable itself.`);
      if (v?.isConst && v.type.k !== 'ptr') fail(e.at, `"${e.name}" bir sabit (const), değeri değiştirilemez.`, `"${e.name}" is a constant (const), its value cannot change.`);
      if (!v && !this.field(e.name) && (this.named(e.name) || this.libNames.has(e.name))) fail(e.at, `"${e.name}" bir sabit, değeri değiştirilemez.`, `"${e.name}" is a constant, its value cannot change.`);
    } else if (e.k === 'index' && e.of.k === 'name' && this.find(e.of.name)?.isConst && this.find(e.of.name)!.type.k === 'array') this.writable(e.of);
    else if (e.k === 'num') fail(e.at, 'Solda bir sayı var. Değer soldaki değişkene verilir: x = 5;', 'There is a number on the left. A value goes into the variable on the left: x = 5;');
  }

  private load(p: Place): Type {
    if (p.k === 'at') this.emit(Op.GET);
    else if (p.k === 'register') {
      this.push(p.name);
      this.native(p.how.read, 1);
    } else this.emit(p.k === 'local' ? Op.LOAD : Op.GLOAD, p.slot);
    return p.type;
  }

  private store(p: Place, keep = false): void {
    if (p.k === 'at') return this.emit(keep ? Op.SETK : Op.SET);
    if (keep) this.emit(Op.DUP);
    if (p.k === 'register') {
      this.push(p.name);
      return this.native(p.how.write, 2, true);
    }
    this.emit(p.k === 'local' ? Op.STORE : Op.GSTORE, p.slot);
  }

  private address(p: Place): void {
    if (p.k === 'at') this.emit(Op.MAKEREF);
    else if (p.k === 'register') {
      this.push(p.name);
      this.native(p.how.at, 1);
    } else this.emit(p.k === 'local' ? Op.REF : Op.GREF, p.slot);
  }

  /** A whole number, for an index or a shift. */
  private whole(e: Expr): void {
    const t = this.value(e);
    if (!isNum(t)) fail(e.at, `Burada bir tam sayı gerekiyor, bu ${named(t).tr}.`, `A whole number is needed here, but this is ${named(t).en}.`);
    if (t.float) this.emit(Op.TRUNC);
  }

  /** Yes or no. */
  private truth(e: Expr): void {
    const t = this.value(e);
    if (t.k === 'lib') return this.flag(t.name);
    const way = this.turn(t, BOOL);
    if (way) return this.turnBy(way, t, e);
    if (isNum(t) || t.k === 'ptr' || t.k === 'fn') return;
    if (t.k === 'array') return;
    if (t.k === 'string' && t.flash) return this.native((_m, words: unknown) => Number(words !== 0), 1);
    fail(e.at, `Koşul için sayı ya da true/false gerekir, bu ${named(t).tr}.${t.k === 'string' ? ' Uzunluğuna bakmak için .length() yaz.' : ''}`, `A condition needs a number or true/false, but this is ${named(t).en}.${t.k === 'string' ? ' Write .length() to look at its length.' : ''}`);
  }

  /** Turns the object on the stack into something else with a function of its class. */
  private turnBy(way: Fn, from: Type, e: Expr): void {
    this.guest(e, from);
    this.emit(Op.CALL, this.number(way));
    if (way.ret.k === 'ref') this.emit(Op.OPEN, Op.GET);
  }

  /** Whether an object of a library stands for yes: `if (client)`. The object says so, or its class has a method for it. */
  private flag(name: string): void {
    const own = this.methods.get(name)?.get('truth')?.[0]?.native;
    this.native(own ? (m, v: { truth?: () => boolean }) => Number(v?.truth ? v.truth() : own(m, v as never)) : toFlag, 1);
  }

  /** Puts a value on the stack as the given type. */
  private into(e: Expr, to: Type): void {
    if (to.k === 'ref') return this.reference(e, to.to);
    if (e.k === 'list') return this.at_(e.at, () => this.filled(to, e));
    if (to.k === 'struct') {
      const from = this.typeOf(e);
      if (!isA(from, to) && !this.turn(from, to) && this.fits(e, to) !== undefined) return this.create(to, [e], e.at);
    }
    // Written numbers change their type right here.
    const known = isNum(to) ? this.known(e) : undefined;
    if (known !== undefined && isNum(to)) {
      const from = this.typeOf(e) as Num;
      const v = to.name === 'bool' ? Number(!!known) : fit(from.float && !to.float ? Math.trunc(known) : known, to);
      if (!to.float && to.name !== 'bool' && Math.abs(v - known) >= 1 && !(known >= 0 && known < 2 ** (to.size * 8) && (to.size < 4 || (!from.signed && !from.float && from.size === 4))) && !(known < 0 && !to.signed)) this.warn(e.at, `${known} sayısı ${typeName(to)} türüne sığmıyor ve ${v} oluyor.`, `The number ${known} does not fit into ${typeName(to)} and becomes ${v}.`);
      return this.push(v);
    }
    const from = this.value(e);
    this.at_(e.at, () => this.convert(from, to, e));
  }

  /** An address for a variable with `&`. A value without a place gets one. */
  private reference(e: Expr, to: Type, among = this.temps): void {
    if (e.k !== 'list' && this.hasPlace(e)) {
      const from = this.typeOf(e);
      if (sameType(from, to) || isA(from, to) || (from.k === 'array' && to.k === 'array')) return this.address(this.place(e));
    }
    const slot = this.slot();
    if (e.k !== 'list' && !sameType(this.typeOf(e), to) && isA(this.typeOf(e), to)) {
      // A fresh object of a class that is built on this one.
      const t = this.value(e);
      this.emit(Op.STORE, slot);
      if (this.dies(t)) among.push({ slot, type: t });
      return this.emit(Op.REF, slot);
    }
    this.into(e, to);
    // An object of a library stays where it is, also after the function with this line has ended: `M5GFX &Display = M5.Display;` in a class.
    if (to.k === 'lib' && !this.dies(to)) return this.native(held, 1);
    this.emit(Op.STORE, slot);
    if (this.dies(to)) among.push({ slot, type: to });
    this.emit(Op.REF, slot);
  }

  private serving(from: Type, to: Type): boolean {
    const core = coreOf(from);
    if (core) return to.k === 'lib' && (core.name === to.name || this.serving(core, to));
    if (from.k === 'struct') return to.k === 'lib' && to.name === 'Print' && isPrint(from);
    return from.k === 'lib' && to.k === 'lib' && from.name !== to.name && (this.isAlso(from, to) || (takesAll(to) && serves(this.methods.get(from.name), to.name)));
  }
  private isAlso(from: Type, to: Type): boolean {
    return from.k === 'lib' && to.k === 'lib' && !!this.above.get(from.name)?.includes(to.name);
  }
  /** Makes what lies on the stack fit for a function that wants a Print or a Stream. */
  private face(from: Type, to: Type): void {
    const core = coreOf(from);
    if (core && this.serving(from, to)) {
      this.native(theCore, 1);
      return this.face(core, to);
    }
    if (this.isAlso(from, to)) return;
    const native = !this.serving(from, to) ? undefined : from.k === 'lib' ? facing(this.methods.get(from.name)!) : from.k === 'struct' ? printTo(from) : undefined;
    if (native) this.native(native, 1);
  }

  private convert(from: Type, to: Type, e: Expr): void {
    if (isNum(from) && isNum(to)) return this.number_(from, to);
    const way = this.turned(from, to);
    if (way) {
      this.native(way.native, 1);
      if (isNum(to) && isNum(way.ret)) this.number_(way.ret, to);
      return;
    }
    if (from.k === 'struct' && !isA(from, to)) {
      const own = this.turn(from, to);
      if (own) {
        this.turnBy(own, from, e);
        const got = own.ret.k === 'ref' ? own.ret.to : own.ret;
        return sameType(got, to) ? undefined : this.convert(got, to, e);
      }
    }
    if (to.k === 'string') {
      if (from.k === 'string') return;
      if (to.flash && (e.k === 'null' || (isNum(from) && this.known(e) === 0))) return;
      if (to.flash) fail(e.at, 'Burada flash bellekteki bir metin gerekiyor. Metni F("...") içine yaz.', 'A text in flash memory is needed here. Put it into F("...").');
      if (isChars(from)) {
        if (from.k === 'array') this.decay();
        return this.native(charsText, 1);
      }
      if (isNum(from) && from.name === 'char') fail(e.at, `Tek tırnak içindeki bir harf (char) kendiliğinden String olmaz. Çift tırnak kullan: "a". Değişkeni String(…) içine yaz.`, 'A single character (char) does not turn into a String by itself. Use double quotes: "a". Put a variable into String(…).');
      if (isNum(from)) fail(e.at, `Bir sayı kendiliğinden metin olmaz. String(…) içine yaz.`, 'A number does not turn into a text by itself. Put it into String(…).');
    }
    if (to.k === 'ptr') {
      // `&list` as void*: the same address as that of its first item.
      if (to.to.k === 'void' && from.k === 'ptr' && from.to.k === 'array') {
        this.emit(Op.OPEN, Op.GET);
        return this.decay();
      }
      if (from.k === 'array' && (sameType(from.of, to.to) || to.to.k === 'void' || alike(from.of, to.to))) return this.decay(), to.to.k === 'void' ? this.native(keepKind(from.of), 1) : undefined;
      if (from.k === 'ptr' && this.serving(from.to, to.to)) return this.face(from.to, to.to);
      if (from.k === 'ptr' && from.to.k === 'void' && to.to.k === 'struct') return this.shaped(to.to, e.at);
      if (from.k === 'ptr' && to.to.k === 'void' && e.k !== 'null') return from.to.k === 'void' ? undefined : this.native(keepKind(from.to), 1);
      if (from.k === 'ptr' && from.to.k === 'void' && isNum(to.to) && e.k !== 'null') return this.native(findKind(to.to), 1);
      if (from.k === 'ptr' && (sameType(from.to, to.to) || isA(from.to, to.to) || from.to.k === 'void' || alike(from.to, to.to))) return;
      if (from.k === 'string' && isChars(to)) fail(e.at, 'Burada char* gerekiyor. String için sonuna .c_str() yaz.', 'A char* is needed here. Write .c_str() behind the String.');
      if (isNum(from) && this.known(e) === 0) return;
    }
    if (to.k === 'struct' && from.k === 'struct') {
      if (from.name === to.name) return this.second(to, e);
      if (isA(from, to)) {
        // Only the part of the class below goes along.
        this.guest(e, from);
        const [n, kind] = [to.fields.length, to.kind === undefined ? undefined : this.kindFor(to)];
        return this.native((_m, v: unknown[]) => {
          const out = v.slice(0, n || 1).map(copy);
          if (kind) out[to.kind!] = kind;
          return out;
        }, 1);
      }
    }
    if (to.k === 'lib' && from.k === 'lib' && (from.name === to.name || this.serving(from, to))) {
      if (from.name !== to.name) return this.face(from, to);
      // Two variables share one object, unless the class says how to make a second one: an address is a value.
      const second = this.methods.get(to.name)?.get(`as_${to.name}`)?.[0];
      if (second && this.hasPlace(e)) this.native(second.native, 1);
      return;
    }
    if (to.k === 'lib' && this.serving(from, to)) return this.face(from, to);
    if (to.k === 'fn' && from.k === 'fn') {
      const other = ({ params, ret }: typeof from): boolean => to.ret.k !== 'auto' && ret.k !== 'auto' && params.length > 0 && (params.length !== to.params.length || params.some((p, i) => (isNum(p) && to.params[i]!.k === 'ptr') || (p.k === 'ptr' && isNum(to.params[i]!))));
      if (e.k !== 'cast' && !from.open && !to.open && !from.self && !to.self && other(from)) fail(e.at, `Burada şöyle bir fonksiyon gerekiyor: ${typeName(to)}. Bu ise ${typeName(from)}.`, `A function like this is needed here: ${typeName(to)}. This one is ${typeName(from)}.`);
      return;
    }
    if (to.k === 'fn' && (from.k === 'ptr' ? e.k === 'null' : isNum(from) && this.known(e) === 0)) return;
    if (to.k === 'array' && from.k === 'array' && sameType(from.of, to.of)) fail(e.at, 'Bir liste "=" ile kopyalanmaz. Öğeleri bir döngüyle tek tek kopyala.', 'A list is not copied with "=". Copy its items one by one in a loop.');
    if (isNum(to) && to.name === 'bool' && (from.k === 'ptr' || from.k === 'fn')) return this.emit(Op.BOOL);
    if (isNum(to) && to.name === 'bool' && from.k === 'lib') return this.flag(from.name);
    if (to.k === 'struct') {
      const maker = to.makers.find((m) => m.params.length && m.params.slice(1).every((p) => p.init) && !m.lacks);
      if (maker) return this.makeFrom(to, maker, from, e);
    }
    if (from.k === 'void') fail(e.at, 'Bu fonksiyon değer vermiyor (void), burada değer gerekiyor.', 'This function gives nothing back (void), but a value is needed here.');
    const no = noStream(from, typeName(to));
    if (no) fail(e.at, no.tr, no.en);
    fail(e.at, `Burada ${named(to).tr} gerekiyor, bu ${named(from).tr}.${from.k === 'string' && isNum(to) ? ' Sayıya çevirmek için .toInt() ya da .toFloat() yaz.' : ''}`, `This should be ${named(to).en}, but it is ${named(from).en}.${from.k === 'string' && isNum(to) ? ' Write .toInt() or .toFloat() to get a number.' : ''}`);
  }

  private decay(): void {
    this.push(0);
    this.emit(Op.MAKEREF);
  }

  /** A struct made from one value, which lies on the stack already. */
  private makeFrom(to: Struct, maker: Fn, from: Type, e: Expr): void {
    const slot = this.slot();
    const { type } = maker.params[0]!;
    this.convert(from, type.k === 'ref' ? type.to : type, e);
    this.emit(Op.STORE, slot);
    this.emit(Op.MAKE, this.constant(this.factory(to, e.at)));
    this.emit(Op.DUP);
    this.emit(type.k === 'ref' ? Op.REF : Op.LOAD, slot);
    this.hand(maker, [], 1);
    this.emit(Op.CALL, this.number(maker));
  }

  private number_(from: Num, to: Num): void {
    if (to.name === 'bool' && !to.own) {
      if (from.name !== 'bool') this.emit(Op.BOOL);
      return;
    }
    if (to.float) {
      if (to.size === 4 && !(from.float && from.size === 4) && (from.float || from.size >= 4)) this.emit(Op.F32);
      return;
    }
    if (from.float) this.emit(Op.TRUNC);
    // Nothing to do when every value fits.
    else if (to.bits !== undefined) return this.wrap(to);
    else if (from.size < to.size && (to.signed || !from.signed)) return;
    else if (from.size === to.size && from.signed === to.signed) return;
    this.wrap(to);
  }

  private wrap(t: Num): void {
    if (t.bits !== undefined) {
      const key = t.signed ? t.bits : -1 - t.bits;
      let cut = this.cuts.get(key);
      if (!cut) this.cuts.set(key, (cut = bitsOf(t.bits, t.signed)));
      this.native(cut, 1);
    } else if (t.float) {
      if (t.size === 4) this.emit(Op.F32);
    } else this.emit(t.size === 8 ? Op.W64 : WRAPS[kindOf(t)]!);
  }

  private readonly cuts = new Map<number, Native>();

  /** Turns what lies on the stack into a text. */
  private toText(t: Type, at: Spot): void {
    if (t.k === 'string') return;
    if (isChars(t)) {
      if (t.k === 'array') this.decay();
      return this.native(charsText, 1);
    }
    if (this.open(t)) this.saySo(at);
    const words = this.turned(t, STRING);
    if (words) return this.native(words.native, 1);
    if (!isNum(t)) fail(at, `${sentence(named(t).tr)} ve metne çevrilemez.`, `This is ${named(t).en} and cannot turn into a text.`);
    this.native(t.float ? floatText : t.name === 'char' ? charText : wholeText, 1);
  }

  private unary(e: Extract<Expr, { k: 'unary' }>, type: Type): Type {
    switch (e.op) {
      case '&': {
        const t = this.typeOf(e.of);
        if (t.k === 'fn') this.value(e.of);
        else if (this.hasPlace(e.of)) this.address(this.place(e.of));
        else if (t.k === 'lib') this.reference(e.of, t);
        else if (t.k === 'struct' && e.of.k === 'name') this.push(new Ref([this.libNames.get(e.of.name)!.value], 0));
        else fail(e.at, '"&" bir değişkenin adresini verir, burada değişken yok.', '"&" gives the address of a variable, but there is none here.');
        return type;
      }
      case '*':
        if (type.k === 'fn') return this.value(e.of);
        return this.load(this.place(e));
      case '!':
        this.truth(e.of);
        this.emit(Op.NOT);
        return type;
      case '++':
      case '--':
        this.step(e.of, e.op === '++' ? 1 : -1, 'new', e.at);
        return type;
    }
    this.value(e.of);
    if (e.op === '-') this.emit(Op.NEG);
    if (e.op === '~') {
      if ((type as Num).float) fail(e.at, '"~" yalnız tam sayılarla çalışır.', '"~" only works with whole numbers.');
      if ((type as Num).size === 8) {
        this.push(-1);
        this.native(WIDE[(type as Num).signed ? 'signed' : 'whole']['^']!, 2);
        return type;
      }
      this.emit(Op.INV);
    }
    if (e.op !== '+') this.wrap(type as Num);
    return type;
  }

  /** x++ and its relatives. `leave` says which value stays on the stack. */
  private step(of: Expr, by: number, leave: 'old' | 'new' | 'none', at: Spot): void {
    const t = this.typeOf(of);
    this.writable(of);
    if (!isNum(t) && t.k !== 'ptr') fail(at, `"${by > 0 ? '++' : '--'}" sayılarla çalışır, bu ${named(t).tr}.`, `"${by > 0 ? '++' : '--'}" works with numbers, but this is ${named(t).en}.`);
    const p = this.place(of);
    if (p.k === 'local' && leave === 'none' && isWhole(t) && t.size < 8 && t.name !== 'bool') return this.emit(Op.INCL, p.slot, by, kindOf(t));
    if (p.k === 'at') this.emit(Op.DUP2);
    this.load(p);
    let old: number | undefined;
    if (leave === 'old') {
      if (p.k === 'at') this.emit(Op.DUP, Op.STORE, (old = this.slot()));
      else this.emit(Op.DUP);
    }
    this.push(by);
    if (t.k === 'ptr') this.emit(Op.MOVE);
    else {
      this.emit(Op.ADD);
      if (t.name === 'bool') this.emit(Op.BOOL);
      else this.wrap(t);
    }
    this.store(p, leave === 'new');
    if (old !== undefined) this.emit(Op.LOAD, old);
  }

  private binary(e: Extract<Expr, { k: 'binary' }>, type: Type): Type {
    const { op } = e;
    if (op === ',') {
      this.drop(e.a);
      return this.value(e.b);
    }
    const own = this.operator(e, this.typeOf(e.a));
    if (own) {
      const both = own.params.length > 1;
      if (!both) this.value(e.a);
      this.callNative(own, both ? [e.a, e.b] : [e.b], false, both ? 0 : 1);
      return type;
    }
    if (op === '&&' || op === '||') {
      this.truth(e.a);
      const short = this.jump(op === '&&' ? Op.JZ : Op.JNZ);
      const list = this.unsure(() => this.truth(e.b));
      this.emit(Op.BOOL);
      const end = this.jump(Op.JMP);
      this.land(short);
      this.never(list);
      this.push(op === '&&' ? 0 : 1);
      this.land(end);
      return type;
    }
    const [a, b] = [this.typeOf(e.a), this.typeOf(e.b)];
    const compares: Record<string, number> = { '==': Op.EQ, '!=': Op.NE, '<': Op.LT, '>': Op.GT, '<=': Op.LE, '>=': Op.GE };
    const flash = a.k === 'string' && a.flash && e.b.k === 'null' ? e.a : b.k === 'string' && b.flash && e.a.k === 'null' ? e.b : undefined;
    if (flash && (op === '==' || op === '!=')) {
      this.truth(flash);
      if (op === '==') this.emit(Op.NOT);
      return type;
    }
    if (a.k === 'string' || b.k === 'string') {
      if (!(op in compares) && op !== '+') this.binaryType(e);
      if (op !== '+' && !(isText(a) && isText(b))) fail(e.at, `Metin ile sayı karşılaştırılamaz. Metni .toInt() ile sayıya çevir.`, 'A text cannot be compared with a number. Turn the text into a number with .toInt().');
      this.toText(this.value(e.a), e.a.at);
      this.toText(this.value(e.b), e.b.at);
      this.emit(op === '+' ? Op.ADD : compares[op]!);
      return type;
    }
    if (op in compares) {
      if (isNum(a) && isNum(b)) {
        const c = this.common(a, b);
        this.into(e.a, c);
        this.into(e.b, c);
        this.emit(compares[op]!);
        return type;
      }
      const [x, y] = [this.decayed(a), this.decayed(b)];
      // The bases of events in ESP-IDF are told apart by their address, `base == WIFI_EVENT`.
      const event = [e.a, e.b].some((side) => side.k === 'name' && /^[A-Z\d_]*EVENT[A-Z\d_]*$/.test(side.name));
      if (isChars(x) && isChars(y) && !event) this.warn(e.at, 'char metinleri "==" ile karşılaştırılmaz: yalnız adreslerine bakar. strcmp(a, b) == 0 yaz ya da String kullan.', 'char texts are not compared with "==": it only looks at their addresses. Write strcmp(a, b) == 0 or use String.');
      if ((x.k === 'ptr' || x.k === 'fn') && (y.k === 'ptr' || y.k === 'fn' || (isNum(y) && this.known(e.b) === 0)) && (op === '==' || op === '!=')) {
        this.into(e.a, x);
        y.k === 'ptr' ? this.into(e.b, y) : this.value(e.b);
        this.emit(Op.SAME);
        if (op === '!=') this.emit(Op.NOT);
        return type;
      }
      if (x.k === 'ptr' && y.k === 'ptr') {
        this.into(e.a, x);
        this.into(e.b, y);
        this.emit(Op.APART);
        this.push(0);
        this.emit(compares[op]!);
        return type;
      }
      const own = a.k === 'struct' && sameType(a, b) ? ownName(a) : undefined;
      return fail(e.at, `${sentence(named(a).tr)} ile ${named(b).tr} karşılaştırılamaz.${own ? ` Sınıfın içine bool operator${op}(const ${own}& other) const { … } yaz.` : ''}`, `${sentence(named(a).en)} and ${named(b).en} cannot be compared.${own ? ` Write bool operator${op}(const ${own}& other) const { … } inside of the class.` : ''}`);
    }
    if (isNum(a) && isNum(b)) {
      this.calculate(op, a, b, type as Num, e.at, () => this.value(e.a), () => this.value(e.b));
      return type;
    }
    // Addresses
    const [x, y] = [this.decayed(a), this.decayed(b)];
    if (isChars(x) && isWhole(y) && e.a.k === 'text') this.warn(e.at, 'Bu, metnin arkasına sayı eklemez. String("…") + sayı yaz.', 'This does not add a number to the end of the text. Write String("…") + number.');
    if (x.k === 'ptr' && y.k === 'ptr') {
      this.into(e.a, x);
      this.into(e.b, y);
      this.emit(Op.APART);
      return type;
    }
    const [ref, n] = x.k === 'ptr' ? [e.a, e.b] : [e.b, e.a];
    this.into(ref, type);
    this.whole(n);
    if (op === '-') this.emit(Op.NEG);
    this.emit(Op.MOVE);
    return type;
  }

  /** a op b, where the values come from two pieces of code. */
  private calculate(op: string, a: Num, b: Num, to: Num, at: Spot, left: () => void, right: () => void): void {
    if (to.float && ['%', '&', '|', '^', '<<', '>>'].includes(op)) fail(at, `"${op}" yalnız tam sayılarla çalışır.${op === '%' ? ' Ondalıklı sayılar için fmod(a, b) yaz.' : ''}`, `"${op}" only works with whole numbers.${op === '%' ? ' Write fmod(a, b) for numbers with a point.' : ''}`);
    if (op === '<<' || op === '>>') {
      if (a.float || b.float) fail(at, `"${op}" yalnız tam sayılarla çalışır.`, `"${op}" only works with whole numbers.`);
      left();
      right();
      if (to.size === 8) return this.native(WIDE[to.signed ? 'signed' : 'whole'][op]!, 2);
      this.emit(op === '<<' ? Op.SHL : to.signed ? Op.SHR : Op.USHR);
      return this.wrap(to);
    }
    left();
    this.number_(a, to);
    right();
    this.number_(b, to);
    if (to.size === 8 && !to.float && '&|^*+-'.includes(op)) return this.native(WIDE[to.signed ? 'signed' : 'whole'][op]!, 2);
    if (op === '/') {
      this.emit(to.float ? Op.DIV : Op.IDIV);
    } else if (op === '%') this.emit(Op.MOD);
    else if (op === '*' && !to.float && to.size === 4) this.emit(Op.MUL32);
    else this.emit({ '+': Op.ADD, '-': Op.SUB, '*': Op.MUL, '&': Op.AND, '|': Op.OR, '^': Op.XOR }[op]!);
    if (op !== '%' || to.float) this.wrap(to);
  }

  /** `1 / 2` is 0, which surprises everybody once. */
  private halves(e: Expr, a: number, b: number): void {
    if (a !== 0 && Math.abs(a) < Math.abs(b)) this.warn(e.at, `Tam sayılarda ${a} / ${b} sıfır eder. Ondalıklı sonuç için ${a}.0 / ${b} yaz.`, `With whole numbers ${a} / ${b} is zero. Write ${a}.0 / ${b} for a result with a point.`);
  }

  private assign(e: Extract<Expr, { k: 'assign' }>, keep: boolean): void {
    this.at_(e.at, () => {
      const to = this.typeOf(e.to);
      this.writable(e.to);
      // One character of a String
      if (e.to.k === 'index' && this.typeOf(e.to.of).k === 'string') {
        if (e.op) fail(e.at, `Bir String'in tek harfi "${e.op}=" ile değiştirilemez.`, `One character of a String cannot change with "${e.op}=".`);
        this.reference(e.to.of, STRING);
        this.whole(e.to.i);
        this.into(e.from, this.basic('char'));
        this.native(stringPut, 3, true);
        if (keep) this.value(e.to);
        return;
      }
      if (to.k === 'array') fail(e.to.at, e.from.k === 'list' ? 'Bir listeye { } yalnız tanımlarken verilir.' : e.from.k === 'text' ? 'Bir char listesine sonradan metin verilmez. strcpy(…) ya da String kullan.' : 'Bir liste "=" ile kopyalanmaz. Öğeleri bir döngüyle tek tek kopyala.', e.from.k === 'list' ? 'A list takes { } only where it is declared.' : e.from.k === 'text' ? 'A list of characters takes no text later on. Use strcpy(…) or String.' : 'A list is not copied with "=". Copy its items one by one in a loop.');
      if (to.k === 'struct') {
        if (e.op) {
          const own = this.pick(this.libFunctions.get(`operator${e.op}=`) ?? [], [e.to, e.from]);
          if (!own) return fail(e.at, `"${e.op}=" bir "${to.name}" ile çalışmaz.`, `"${e.op}=" does not work with a "${to.name}".`);
          this.callNative(own, [e.to, e.from], true);
          if (keep) this.value(e.to);
          return;
        }
        this.value(e.to);
        if (keep) this.emit(Op.DUP);
        if (e.from.k !== 'list' && isA(this.typeOf(e.from), to)) this.guest(e.from, this.value(e.from));
        else {
          this.into(e.from, to);
          if (this.dies(to)) this.remember(to);
        }
        this.emit(Op.INTO);
        return;
      }
      // `doc["count"] = 5`: the class does it. A variable only gets to know another object.
      if (to.k === 'lib' && !(this.hasPlace(e.to) && sameType(this.typeOf(e.from), to))) {
        const own = this.pick(this.methods.get(to.name)?.get(`operator${e.op}=`) ?? [], [e.from]);
        if (own) {
          this.value(e.to);
          this.callNative(own, [e.from], true, 1);
          if (keep) this.value(e.to);
          return;
        }
      }
      // `sum += next()`: what the right side changes comes first.
      let ready: number | undefined;
      if (e.op && isNum(to) && stirs(e.from)) {
        this.value(e.from);
        this.emit(Op.STORE, (ready = this.slot()));
      }
      const p = this.place(e.to);
      if (!e.op) {
        // The String of the ESP8266 takes numbers and single letters too. The ones of the other boards do not.
        if (to.k === 'string' && this.setting.family === 'esp8266' && isNum(this.typeOf(e.from))) this.value({ k: 'cast', to, args: [e.from], at: e.from.at });
        else this.into(e.from, to);
        return this.store(p, keep);
      }
      if (p.k === 'at') this.emit(Op.DUP2);
      if (to.k === 'string') {
        if (e.op !== '+') fail(e.at, `"${e.op}=" metinlerle çalışmaz.`, `"${e.op}=" does not work with texts.`);
        this.load(p);
        this.toText(this.value(e.from), e.from.at);
        this.emit(Op.ADD);
        return this.store(p, keep);
      }
      if (to.k === 'ptr' && (e.op === '+' || e.op === '-')) {
        this.load(p);
        this.whole(e.from);
        if (e.op === '-') this.emit(Op.NEG);
        this.emit(Op.MOVE);
        return this.store(p, keep);
      }
      const from = this.typeOf(e.from);
      if (!isNum(to) || !isNum(from)) return fail(e.at, `"${e.op}=" ${named(to).tr} ile ${named(from).tr} arasında çalışmaz.`, `"${e.op}=" does not work between ${named(to).en} and ${named(from).en}.`);
      const meet = e.op === '<<' || e.op === '>>' ? this.grown(to) : this.common(to, from);
      this.calculate(e.op, to, from, meet, e.at, () => this.load(p), () => (ready === undefined ? this.value(e.from) : this.emit(Op.LOAD, ready)));
      this.number_(meet, to);
      this.store(p, keep);
    });
  }

  private cast(e: Extract<Expr, { k: 'cast' }>, to: Type): void {
    if (e.literal) {
      const [init] = e.args;
      return init!.k === 'text' && to.k === 'array' ? this.chars(to, init!) : this.into(init!, to);
    }
    if (to.k === 'struct' || to.k === 'lib') {
      const from = e.args.length === 1 && e.args[0]!.k !== 'list' ? this.typeOf(e.args[0]!) : undefined;
      if (from && sameType(from, to)) return to.k === 'struct' && (this.dies(to) || this.copies(to)) ? this.into(e.args[0]!, to) : void this.value(e.args[0]!);
      if (from && this.turned(from, to)) return this.into(e.args[0]!, to);
      if (e.braces && to.k === 'struct' && (itemOf(to) || this.rowMaker(to, e.args))) return this.filled(to, { k: 'list', items: e.args, at: e.at });
      return this.create(to, e.args, e.at);
    }
    let [a, ...rest] = e.args;
    if (e.tried && a) {
      // dynamic_cast looks at the object.
      const t = this.typeOf(a);
      this.value(a);
      const [own, goal] = [t.k === 'ptr' ? t.to : t, to.k === 'ptr' ? to.to : to];
      if (own.k !== 'struct' || own.kind === undefined || goal.k !== 'struct' || to.k !== 'ptr') return fail(e.at, 'dynamic_cast yalnız "virtual" fonksiyonu olan sınıfların adresleriyle çalışır.', 'dynamic_cast only works with addresses of classes that have a "virtual" function.');
      const [{ kind }, { name }] = [own as { kind: number }, goal];
      return this.native((_m, ref: unknown) => (ref instanceof Ref && ((ref.at[ref.i] as unknown[])[kind] as Kind).line.has(name) ? ref : 0), 1);
    }
    // `(byte *)(void *)&value`: the step in the middle would only hide what lies there.
    if (to.k === 'ptr' && to.to.k !== 'void') while (a?.k === 'cast' && a.to.k === 'ptr' && a.to.to.k === 'void' && a.args[0] && this.decayed(this.typeOf(a.args[0])).k === 'ptr') a = a.args[0];
    if (to.k === 'string') {
      if (!a) return this.push('');
      const t = this.typeOf(a);
      if (rest.length && isNum(t)) {
        this.value(a);
        this.whole(rest[0]!);
        return this.native(t.float ? (_m: Machine, v: number, n: number) => decimals(v, n) : baseText(t), 2);
      }
      return this.toText(this.value(a), a.at);
    }
    if (!a) return this.push(0);
    if (rest.length && isNum(to)) fail(rest[0]!.at, 'Burada tek değer olur.', 'Only one value fits here.');
    const t = this.typeOf(a);
    // `(PGM_P)text`: its letters, one after the other.
    if (t.k === 'string' && t.flash && isChars(to)) return void (this.value(a), this.native((_m, words: string | 0) => (words === 0 ? 0 : new Ref([...Array.from(words, (c) => c.charCodeAt(0)), 0], 0)), 1));
    if (isNum(to) && isNum(t)) return this.into(a, to);
    if (to.k === 'void') return this.drop(a);
    if (to.k === 'ptr' && (t.k === 'ptr' || t.k === 'array')) {
      const inner = this.decayed(t) as { to: Type };
      if (!sameType(inner.to, to.to) && !isA(inner.to, to.to) && !isA(to.to, inner.to) && inner.to.k !== 'void' && to.to.k !== 'void' && !alike(inner.to, to.to) && !this.serving(inner.to, to.to)) {
        this.into(a, inner as Type);
        // A struct and its first field lie at the same address.
        if (begins(inner.to, to.to)) return this.native((_m, ref: unknown) => (ref instanceof Ref ? new Ref(ref.at[ref.i] as unknown[], 0) : ref), 1);
        if (begins(to.to, inner.to)) return this.native((_m, ref: unknown) => (ref instanceof Ref ? new Ref([ref.at], 0) : ref), 1);
        // Lists hold whole items here, so the bytes of a longer number are taken apart when somebody looks at them.
        return this.native((m: Machine, ref: unknown) => (ref instanceof Ref ? seenAs(m, ref, inner.to, to.to) : ref), 1);
      }
      this.into(a, this.decayed(t));
      if (inner.to.k === 'void' && to.to.k === 'struct') this.shaped(to.to, e.at);
      else if (inner.to.k === 'void' && isNum(to.to) && a.k !== 'null') this.native(findKind(to.to), 1);
      return;
    }
    if (to.k === 'ref' || to.k === 'auto') return this.into(a, to.k === 'ref' ? to.to : t);
    // A number that travels as an address: `(void *)3` for a task, `(uint8_t *)10` in the EEPROM.
    if (to.k === 'ptr' && isNum(t) && !t.float) return void this.value(a);
    if (isNum(to) && t.k === 'ptr' && t.to.k === 'void') {
      this.value(a);
      return this.native((m, v: unknown) => (typeof v === 'number' ? fit(v, to) : m.stop('Adresler burada sayı olarak kullanılamaz.', 'Addresses cannot be used as numbers here.')), 1);
    }
    if (isNum(to) && t.k === 'ptr') fail(e.at, 'Adresler burada sayı olarak kullanılamaz.', 'Addresses cannot be used as numbers here.');
    this.into(a, to);
  }

  // Making things

  /** Fresh memory becomes what its address stands for: `(State *)malloc(sizeof(State))`. */
  private shaped(t: Struct, at: Spot): void {
    // Nobody makes an object of a class with an unwritten function, so this address leads to one of its kind already.
    if (!t.fields.length || [...this.promisesOf(t).values()].some((f) => f.lacks === 'pure')) return;
    const [make, size] = [this.factory(t, at), sizeOf(t, this.sizes)];
    const open = tailOf(t, this.sizes);
    const tail = open && { ...open, make: this.factory(open.of, at) };
    // `void *data` may also lead to a list of bytes that came from somewhere.
    const look = findKind(t);
    this.native((m, ref: unknown) => {
      const seen = look(m, ref);
      return seen === ref ? shape(m, ref, size, make, tail) : seen;
    }, 1);
  }

  /** A value that nobody has set yet. */
  private factory(t: Type, at: Spot): (m: Machine) => unknown {
    if (t.k === 'array') {
      const one = this.factory(t.of, at);
      const { n } = t;
      return (m) => Array.from({ length: n }, () => one(m));
    }
    if (t.k === 'struct') {
      if (!t.fields.length && !this.program.structs.includes(t)) fail(at, `"${t.name}" henüz tanımlanmadı.`, `"${t.name}" is not described yet.`);
      const open = [...this.promisesOf(t).values()].find((f) => f.lacks === 'pure');
      if (open) fail(at, `"${t.name}" sınıfından nesne yapılamaz: "${open.name}" fonksiyonunun içi yazılmamış (= 0). Ondan türeyen ve onu yazan bir sınıf kullan.`, `Nothing can be made of the class "${t.name}": its function "${open.name}" is not written (= 0). Use a class that is built on it and writes it.`);
      if (t.union) return (m) => united(m, t);
      const all = t.fields.map((f) => this.factory(f.type, at));
      return (m) => (all.length ? all.map((f) => f(m)) : [0]);
    }
    if (t.k === 'string') return () => '';
    if (t.k === 'lib') {
      const list = this.makersOf(t.name, at);
      const maker = list.find((s) => s.params.every((p) => p.init !== undefined));
      if (!maker) {
        const s = list[0]!;
        fail(at, `"${t.name}" başlarken değer ister: ${t.name} ad${s.text}`, `"${t.name}" needs values to start with: ${t.name} name${s.text}`);
      }
      const make = maker.native as unknown as (m: Machine, ...v: unknown[]) => unknown;
      const values = maker.params.map((p) => p.init);
      return (m) => make(m, ...values);
    }
    return () => 0;
  }

  /** The ways to start an object of this class. Some classes have none: only the library itself makes them. */
  private makersOf(name: string, at: Spot): Signature[] {
    const list = this.makers.get(name) ?? [];
    if (list.length) return list;
    const [ready, another] = [...this.libNames].flatMap(([word, { type }]) => (type.k === 'lib' && type.name === name ? [word] : []));
    if (ready && !another) return fail(at, `"${name}" nesnesi zaten hazır, adı ${ready}. Bu satırı sil, ${ready} adını kullan.`, `There is a "${name}" already, its name is ${ready}. Delete this line and use ${ready}.`);
    return fail(at, `Bir "${name}" nesnesini program yapamaz. Onu kütüphanenin kendisi verir.`, `A program cannot make a "${name}". The library itself gives it to you.`);
  }

  /** Does something have to run when a value of this type is made? */
  private lively(t: Type): boolean {
    if (t.k === 'array') return this.lively(t.of);
    return t.k === 'struct' && (t.makers.length > 0 || t.kind !== undefined || t.fields.some((f) => f.init || this.lively(f.type)) || (!!t.base && this.lively(t.base)));
  }

  /** Puts a fresh value on the stack. */
  private fresh(t: Type, at: Spot): void {
    if (isNum(t) || t.k === 'ptr' || t.k === 'fn') return this.push(0);
    if (t.k === 'string') return this.push('');
    this.emit(Op.MAKE, this.constant(this.factory(t, at)));
    if (this.lively(t)) this.wake(t, at);
  }

  /** Runs the constructors of the fresh value on the stack, which stays there. */
  private wake(t: Type, at: Spot): void {
    if (t.k === 'array') {
      if (!this.lively(t.of)) return;
      for (let i = 0; i < t.n; i++) {
        this.emit(Op.DUP, Op.FIELD, i);
        this.wake(t.of, at);
        this.emit(Op.POP);
      }
      return;
    }
    if (t.k !== 'struct' || !this.lively(t)) return;
    this.emit(Op.DUP);
    const maker = this.maker(t, [], at);
    this.hand(maker, []);
    this.emit(Op.CALL, this.number(maker));
  }

  /** The constructor for these values. One without values comes from nowhere if the class has none. */
  private maker(t: Struct, args: Expr[], at: Spot): Fn {
    if (!t.makers.length && !args.length) {
      let quiet = this.quiet.get(t);
      if (!quiet) this.quiet.set(t, (quiet = { ...this.still(t), role: 'maker' }));
      return quiet;
    }
    const maker = this.chosen(t.makers, makersOf(t), args);
    if (maker) {
      this.open_(maker.veil, `${t.name}()`, at);
      return maker;
    }
    const first = t.makers[0] ?? { params: [] as Fn['params'] };
    return fail(at, `"${t.name}" bu değerlerle başlatılamaz. Beklenen: ${t.name}(${first.params.map((p) => `${typeName(p.type)} ${p.name}`).join(', ')})`, `"${t.name}" cannot start with these values. Expected: ${t.name}(${first.params.map((p) => `${typeName(p.type)} ${p.name}`).join(', ')})`);
  }

  /** The constructor that takes a `std::initializer_list`, when all of these values fit into one. */
  private rowMaker(t: Struct, items: readonly Expr[]): Fn | undefined {
    if (!items.length) return undefined;
    return t.makers.find((m) => {
      const [first, ...rest] = m.params;
      const item = first && itemOf(plainOf(first.type));
      return item && rest.every((p) => p.init) && items.every((x) => this.fits(x, item) !== undefined);
    });
  }

  /** Constructors of classes that have none but whose fields start with a value. */
  private readonly quiet = new Map<Struct, Fn>();

  /** Makes a struct or an object of a library from values. */
  private create(t: Type, args: Expr[], at: Spot, names?: (string | undefined)[]): void {
    if (t.k === 'struct') {
      if (args.length === 1 && args[0]!.k !== 'list' && isA(this.typeOf(args[0]!), t)) return this.into(args[0]!, t);
      this.emit(Op.MAKE, this.constant(this.factory(t, at)));
      if (!t.makers.length && args.length) return this.fields(t, args, at, names);
      const maker = this.maker(t, args, at);
      this.emit(Op.DUP);
      this.hand(maker, args);
      return this.emit(Op.CALL, this.number(maker));
    }
    if (t.k === 'lib') {
      const list = this.makersOf(t.name, at);
      const s = this.pick(list, args);
      if (!s) return fail(at, `"${t.name}" bu değerlerle başlatılamaz. Doğrusu: ${list.map((x) => t.name + x.text).join(' ya da ')}`, `"${t.name}" cannot start with these values. It is written: ${list.map((x) => t.name + x.text).join(' or ')}`);
      return this.callNative(s, args, false);
    }
    if (t.k === 'array' && args[0]?.k !== 'list') return args.length === 1 && args[0]!.k === 'text' ? this.chars(t, args[0]!) : this.filled(t, { k: 'list', items: args, at: at as Extract<Expr, { k: 'list' }>['at'] });
    if (args.length > 1) fail(at, 'Burada tek değer olur.', 'Only one value fits here.');
    if (args.length) this.into(args[0]!, t);
    else this.fresh(t, at);
  }

  /** `{"apple", 5}` and `{.price = 5}` */
  private fields(t: Struct, items: Expr[], at: Spot, names?: (string | undefined)[]): void {
    let open = t.fields.flatMap((f, i) => (f.name.startsWith(' ') ? [] : [i]));
    const [first] = items;
    if (t.base && first?.k === 'list') {
      // `{{1, 2}, 3}`: the first list is for the class below.
      this.fields(t.base, first.items, first.at, first.names);
      open = open.filter((i) => i >= t.from!);
      items = items.slice(1);
    }
    names = names?.map((n) => (n && this.aliases.get(`${t.name}.${n}`)) ?? n);
    if (names?.some((n) => n && !t.fields.some((f) => f.name === n))) [items, names] = deeper(t, items, names);
    if (!names?.length && items.some((x) => x.k !== 'list')) items = this.gathered(t, open, items);
    if (items.length > open.length) fail(items[open.length]!.at, `"${t.name}" ${open.length} değer alır.`, `"${t.name}" takes ${open.length} values.`);
    const given = new Map<number, Expr>();
    let next = 0;
    items.forEach((item, k) => {
      const name = names?.[k];
      if (name) next = open.findIndex((i) => t.fields[i]!.name === name);
      if (next < 0) fail(item.at, `"${t.name}" içinde "${name}" yok.`, `"${t.name}" has no "${name}".`);
      if (next >= open.length) fail(item.at, `"${t.name}" ${open.length} değer alır.`, `"${t.name}" takes ${open.length} values.`);
      given.set(open[next++]!, item);
    });
    if (t.kind !== undefined) {
      this.emit(Op.DUP);
      this.push(t.kind);
      this.push(this.kindFor(t));
      this.emit(Op.SET);
    }
    for (const i of open) {
      const f = t.fields[i]!;
      const own = given.get(i);
      const item = own ?? f.init;
      if (!item && !this.lively(f.type)) continue;
      this.emit(Op.DUP);
      this.push(i);
      const put = () => {
        if (!item) this.fresh(f.type, at);
        else if (item.k === 'text' && f.type.k === 'array') this.chars(f.type, item);
        else this.into(item, f.type);
      };
      if (own) put();
      else this.among(t, undefined, put);
      this.emit(Op.SET);
    }
  }

  /** `struct Line { int from[2]; int to[2]; } a = {1, 2, 3, 4};`: the inner brackets may be left out. */
  private gathered(t: Struct, open: readonly number[], items: readonly Expr[]): Expr[] {
    const rest = [...items];
    const next = (type: Type): Expr => {
      const [first] = rest;
      const inside = type.k === 'array' ? Array.from({ length: type.n }, () => type.of) : type.k === 'struct' && !type.makers.length && !type.base ? type.fields.map((f) => f.type) : [];
      if (!first || first.k === 'list' || !inside.length || (first.k === 'text' && type.k === 'array') || this.fits(first, type) !== undefined) return rest.shift()!;
      const part: Expr[] = [];
      for (const one of inside) if (rest.length) part.push(next(one));
      return { k: 'list', items: part, at: first.at };
    };
    const out: Expr[] = [];
    for (const i of open) if (rest.length) out.push(next(t.fields[i]!.type));
    return [...out, ...rest];
  }

  /** The value of `{1, 2, 3}` for this type. */
  private filled(t: Type, e: Extract<Expr, { k: 'list' }>): void {
    if (t.k === 'array') {
      // `struct lamp lamps[4] = {0};`: here too the inner brackets may be left out.
      if (t.of.k === 'struct' && e.items.some((x) => x.k !== 'list')) e = { ...e, items: this.gathered({ ...t.of, fields: Array.from({ length: t.n }, () => ({ name: '', type: t.of })) }, [...Array(t.n).keys()], e.items) };
      if (e.items.length > t.n) fail(e.items[t.n]!.at, `Liste ${t.n} öğelik, burada ${e.items.length} değer var.`, `The list has room for ${t.n} items, but there are ${e.items.length} values.`);
      const plain = this.plain(t, e);
      if (plain) return this.emit(Op.MAKE, this.constant(() => copy(plain)));
      this.emit(Op.MAKE, this.constant(this.factory({ ...t, of: t.of.k === 'lib' ? this.int : t.of }, e.at)));
      for (let i = 0; i < t.n; i++) {
        const item = e.items[i];
        if (!item && !this.lively(t.of) && t.of.k !== 'lib') break;
        this.emit(Op.DUP);
        this.push(i);
        if (!item) this.fresh(t.of, e.at);
        else if (item.k === 'text' && t.of.k === 'array') this.chars(t.of, item);
        else this.into(item, t.of);
        this.emit(Op.SET);
      }
      return;
    }
    if (t.k === 'struct') {
      const item = itemOf(t);
      if (item) {
        // The values lie in a list of their own, and this one says where.
        const row: Type = { k: 'array', of: item, n: e.items.length };
        this.emit(Op.MAKE, this.constant(this.factory(t, e.at)), Op.DUP);
        this.push(0);
        this.filled(row, e);
        if (this.dies(item)) this.remember(row);
        this.push(0);
        this.emit(Op.MAKEREF, Op.SET, Op.DUP);
        this.push(1);
        this.push(e.items.length);
        return this.emit(Op.SET);
      }
      const maker = this.rowMaker(t, e.items);
      if (!maker) return this.create(t, e.items, e.at, e.names);
      this.emit(Op.MAKE, this.constant(this.factory(t, e.at)), Op.DUP);
      this.hand(maker, [e]);
      return this.emit(Op.CALL, this.number(maker));
    }
    if (t.k === 'lib') return this.create(t, e.items, e.at);
    if (e.items.length > 1) fail(e.items[1]!.at, 'Burada tek değer olur.', 'Only one value fits here.');
    if (e.items[0]) this.into(e.items[0], t);
    else this.fresh(t, e.at);
  }

  /** A list of numbers that are all known. */
  private plain(t: Type & { k: 'array' }, e: Extract<Expr, { k: 'list' }>): unknown[] | undefined {
    const { of } = t;
    const out: unknown[] = [];
    for (const item of e.items) {
      if (of.k === 'array' && item.k === 'list') {
        const inner = item.items.length <= of.n ? this.plain(of, item) : undefined;
        if (!inner) return undefined;
        out.push(inner);
      } else if (isNum(of) && item.k !== 'list') {
        const v = this.known(item);
        if (v === undefined) return undefined;
        const from = this.typeOf(item) as Num;
        out.push(of.name === 'bool' ? Number(!!v) : fit(from.float && !of.float ? Math.trunc(v) : v, of));
      } else return undefined;
    }
    const rest = of.k === 'array' ? () => zeros(of) : () => 0;
    while (out.length < t.n) out.push(rest());
    return out;
  }

  /** A list of characters with a text in it. */
  private chars(t: Type & { k: 'array' }, e: Extract<Expr, { k: 'text' }>): void {
    if (e.bytes.length + 1 > t.n) fail(e.at, `Metin ${e.bytes.length} bayt ve sonuna bir sıfır gelir: liste en az ${e.bytes.length + 1} öğelik olmalı.`, `The text has ${e.bytes.length} bytes and a zero at its end: the list needs at least ${e.bytes.length + 1} places.`);
    const list = Array.from({ length: t.n }, (_, i) => (i < e.bytes.length ? this.char(e.bytes.charCodeAt(i)) : 0));
    this.emit(Op.MAKE, this.constant(() => list.slice()));
  }

  /** The starting value of a variable. */
  private begin(d: Decl, v: Var): void {
    const t = v.type;
    if (t.k === 'ref') {
      if (!d.init) return fail(d.at, `"${d.name}" bir "&" değişkeni, hemen bir değişkene bağlanmalı.`, `"${d.name}" is declared with "&" and has to be tied to a variable at once.`);
      // An object without a name lives as long as the variable that is tied to it.
      this.reference(d.init, t.to, v.where === 'local' ? this.mortals : []);
    } else if (d.args) {
      if (t.k === 'struct' || t.k === 'lib') this.create(t, d.args, d.at);
      // `String s(3.14, 1);` is the same as `String s = String(3.14, 1);`.
      else if (t.k === 'string' && d.args.length && d.args.length < 3) this.value({ k: 'cast', to: t, args: d.args, at: d.at });
      else if (d.args.length === 1) this.into(d.args[0]!, t);
      else fail(d.at, `"${d.name}" tek değer alır.`, `"${d.name}" takes one value.`);
    } else if (!d.init) {
      this.fresh(t, d.at);
    } else if (d.init.k === 'text' && t.k === 'array') this.chars(t, d.init);
    else if (d.parts && t.k === 'array') {
      this.value(d.init);
      this.emit(Op.COPY);
    } else this.into(d.init, t);
    this.emit(v.where === 'local' ? Op.STORE : Op.GSTORE, v.slot);
  }

  private variable(d: Decl, where: Var['where'], slot: number): Var {
    let { type } = d;
    const inner = type.k === 'ref' || type.k === 'ptr' ? type.to : type;
    if (inner.k === 'auto') {
      if (!d.init || d.init.k === 'list') return fail(d.at, '"auto" için hemen bir değer gerekir: auto x = 5;', '"auto" needs a value at once: auto x = 5;');
      const from = d.parts ? this.typeOf(d.init) : this.decayed(this.typeOf(d.init));
      type = type.k === 'ref' ? { k: 'ref', to: this.typeOf(d.init) } : from;
    }
    const v: Var = { where, slot, type, isConst: d.isConst };
    const first = d.init ?? d.args?.[0];
    if (d.isConst && isNum(type) && first && first.k !== 'list') {
      const value = this.known(first);
      const from = value === undefined ? undefined : (this.typeOf(first) as Num);
      if (value !== undefined) v.value = type.name === 'bool' ? Number(!!value) : fit(from!.float && !type.float ? Math.trunc(value) : value, type);
    }
    return v;
  }

  private declareGlobal(d: Decl): Var {
    return this.at_(d.at, () => {
      if (this.program.functions.some((f) => f.name === d.name)) fail(d.at, `"${d.name}" hem bir değişkenin hem bir fonksiyonun adı.`, `"${d.name}" names both a variable and a function.`);
      const v: Var = { ...this.variable(d, 'global', this.globals++), veil: d.veil };
      this.scopes[0]!.set(d.name, v);
      if (!(v.isConst && (v.value !== undefined || this.sizes.int === 4))) this.bytes += sizeOf(v.type, this.sizes);
      return v;
    });
  }

  // Calls

  /** How well a value fits a parameter. 0 is perfect, undefined not at all. */
  private fits(e: Expr, to: Type): number | undefined {
    if (to.k === 'any') return e.k !== 'list' && this.open(this.typeOf(e)) ? undefined : 6;
    if (to.k === 'ref') {
      const stays = e.k !== 'list' && this.hasPlace(e) && !isGone(e);
      if (to.gone && stays) return undefined;
      const inner = this.fits(e, to.to);
      return inner === undefined ? undefined : inner + (stays || to.gone ? 0 : 0.5);
    }
    if (e.k === 'list' && to.k === 'struct') {
      const item = itemOf(to);
      if (item) return e.items.every((x) => this.fits(x, item) !== undefined) ? 1 : undefined;
      if (this.rowMaker(to, e.items)) return 1;
    }
    if (e.k === 'list' && to.k === 'struct') return (to.makers.length ? !e.items.length || this.chosen(to.makers, [], e.items) : e.items.length <= to.fields.length) ? 1 : undefined;
    if (e.k === 'list') return to.k === 'array' || to.k === 'struct' || to.k === 'lib' || to.k === 'ptr' ? 1 : e.items.length === 1 ? 2 : undefined;
    const from = this.typeOf(e);
    if (this.turned(from, to) || (from.k === 'struct' && !isA(from, to) && this.turn(from, to))) return 5;
    if (isNum(to)) {
      if (from.k === 'lib' && to.name === 'bool') return 5;
      if ((from.k === 'ptr' || from.k === 'fn') && to.name === 'bool') return 5;
      if (!isNum(from)) return undefined;
      if (sameType(from, to)) return from.name === 'long' || to.name === 'long' ? Number(from.name !== to.name) / 100 : 0;
      if (to.own) return 4;
      if (!!from.float !== !!to.float) return to.float ? 3 : 4;
      const grown = this.grown(from);
      if (sameType(grown, to)) return 1;
      return from.size <= to.size ? (from.signed === to.signed ? 1.5 : 2) : 3;
    }
    if (to.k === 'string') return from.k === 'string' ? (from.flash === to.flash ? 0 : 1) : e.k === 'null' ? (to.flash ? 1 : undefined) : isChars(from) && !to.flash ? 1 : undefined;
    if (to.k === 'ptr') {
      if (e.k === 'null') return 1;
      const x = this.decayed(from);
      if (x.k !== 'ptr') return isNum(from) && this.known(e) === 0 ? 5 : undefined;
      return sameType(x.to, to.to) ? 0 : isA(x.to, to.to) ? 0.5 : to.to.k === 'void' || x.to.k === 'void' ? 3 : alike(x.to, to.to) || this.serving(x.to, to.to) ? 2 : undefined;
    }
    if (to.k === 'fn') return from.k === 'fn' ? 0 : e.k === 'null' ? 1 : isNum(from) && this.known(e) === 0 ? 5 : undefined;
    if (to.k === 'lib') {
      const x = from.k === 'ptr' ? from.to : from;
      return x.k === 'lib' && x.name === to.name ? 0 : this.serving(x, to) ? 1 : undefined;
    }
    if (sameType(from, to)) return 0;
    if (to.k !== 'struct') return undefined;
    if (isA(from, to)) return 0.5;
    if (from.k === 'struct' && makersOf(to).length && this.chosen([], makersOf(to), [e])) return 4.5;
    if (from.k === 'struct') return to.makers.some((m) => m.params[0] && m.params.slice(1).every((p) => p.init) && !sameType(plainOf(m.params[0].type), to) && isA(from, plainOf(m.params[0].type))) ? 4 : undefined;
    const ways = to.makers.flatMap((m) => {
      const [p, ...rest] = m.params;
      if (!p || !rest.every((x) => x.init) || plainOf(p.type).k === 'struct') return [];
      return this.fits(e, p.type) ?? [];
    });
    return ways.length ? 4 + Math.min(...ways) / 10 : undefined;
  }

  private choose<T>(list: { item: T; params: Type[]; least: number; open?: boolean | undefined }[], args: Expr[]): T | undefined {
    let [best, least] = [undefined as T | undefined, Infinity];
    for (const { item, params, least: need, open } of list) {
      if (args.length < (need < 0 ? params.length : need) || (args.length > params.length && !open)) continue;
      let sum = 0;
      for (let i = 0; i < Math.min(args.length, params.length); i++) {
        const one = this.fits(args[i]!, params[i]!);
        if (one === undefined) {
          sum = Infinity;
          break;
        }
        sum += one + (i < args.length ? 0 : 0.1);
      }
      if (sum < least) [best, least] = [item, sum];
    }
    return best;
  }

  private pick(list: Signature[], args: Expr[]): Signature | undefined {
    return this.choose(list.map((s) => ({ item: s, params: s.params.map((p) => p.type), least: s.params.findIndex((p) => p.init !== undefined), open: s.open })), args);
  }

  /** What a call is about. */
  private callee(e: Extract<Expr, { k: 'call' }>): { k: 'own'; fn: Fn; self?: Expr | 'this'; direct?: boolean } | { k: 'lib'; s: Signature; self?: Expr } | { k: 'string'; s: Signature; self: Expr } | { k: 'value'; type: Type & { k: 'fn' } } {
    const known = this.callees.get(e);
    if (known) return known as never;
    const found = this.findCallee(e);
    this.callees.set(e, found);
    return found as never;
  }
  private readonly callees = new Map<Expr, unknown>();

  private findCallee(e: Extract<Expr, { k: 'call' }>): unknown {
    const { of, args } = e;
    const own = (list: Fn[], drawn: Template[], self?: Expr | 'this', direct = false): unknown => {
      const fn = this.chosen(list, drawn, args, of.k === 'name' || of.k === 'member' ? of.given : undefined);
      if (fn) {
        this.open_(fn.veil, fn.name.split('::').at(-1)!, of.at);
        return { k: 'own', fn, ...(fn.of && self && { self }), ...(direct && { direct }) };
      }
      const name = of.k === 'name' || of.k === 'member' ? of.name : 'operator()';
      const float = args.some((a) => a.k !== 'list' && (this.typeOf(a) as Num).float);
      if (!list.length && drawn.some((d) => d.shape().types.length === args.length)) fail(of.at, `"${name}" bir şablon ve türü bu değerlerden anlaşılmıyor. Kendin yaz: ${name}<${float ? 'float' : 'int'}>(${args.length ? '…' : ''})`, `"${name}" is a template, and its type does not follow from these values. Write it yourself: ${name}<${float ? 'float' : 'int'}>(${args.length ? '…' : ''})`);
      return this.wrongArgs(of.at, name, [...list.map((f) => f.params.map((p) => (p.name === MORE ? MORE : `${typeName(p.type)} ${p.name}`))), ...drawn.map((d) => d.shape().types.map(typeName))], args);
    };
    /** An object that can be called: `average(3)`. */
    const called = (t: Type): unknown => (t.k === 'struct' && this.program.operators.has('()') && (methodsOf(t, 'operator()').length || this.drawnOf(t, 'operator()').length) ? own(methodsOf(t, 'operator()'), this.drawnOf(t, 'operator()'), of) : undefined);
    if (of.k === 'member') {
      this.point(of);
      let t = this.typeOf(of.of);
      if (of.arrow && t.k === 'ptr') t = t.to;
      else if (!of.arrow && t.k === 'ptr' && (t.to.k === 'struct' || t.to.k === 'lib')) fail(of.at, 'Bu bir adres: "." yerine "->" yaz.', 'This is an address: write "->" instead of ".".');
      if (t.k === 'struct') {
        const cut = of.name.lastIndexOf('::');
        const cls = cut < 0 ? t : (this.classOf(of.name.slice(0, cut)) ?? t);
        const name = of.name.slice(cut < 0 ? 0 : cut + 2);
        const [list, drawn] = [methodsOf(cls, name), this.drawnOf(cls, name)];
        const still = line(cls).map((c) => this.program.functions.filter((f) => f.name === `${c.name}::${name}`)).find((l) => l.length) ?? [];
        if (list.length || drawn.length || still.length) return own([...list, ...still], drawn, of.of, cut >= 0);
        if (coreOf(cls) && !route(t, name)) return this.findCallee({ ...e, of: { ...of, name, of: { k: 'member', of: of.of, name: CORE_FIELD, arrow: of.arrow, at: of.at }, arrow: false } });
        const field = this.typeOf(of);
        if (field.k === 'fn') return { k: 'value', type: this.meet(field, args) };
        return called(field) ?? fail(of.at, `"${of.name}" bir fonksiyon değil.`, `"${of.name}" is not a function.`);
      }
      const table = t.k === 'lib' ? this.methods.get(t.name) : t.k === 'string' ? this.methods.get('String') : undefined;
      if (!table) return fail(of.at, `${sentence(named(t).tr)}, "${of.name}" komutu yok.`, `This is ${named(t).en} and has no "${of.name}".`);
      const list = table.get(of.name);
      if (!list) {
        const near = closest(of.name, table.keys());
        // The name that stands in the program. Nobody wrote "HardwareSerial".
        const owner = of.of.k === 'name' ? of.of.name : typeName(t);
        return fail(of.at, `"${owner}" içinde "${of.name}" ${near ? `yok. "${near}" mi demek istedin?` : 'burada yok.'}`, `"${owner}" has no "${of.name}" here.${near ? ` Did you mean "${near}"?` : ''}`);
      }
      const s = this.pick(list, args);
      if (!s) return this.wrongArgs(of.at, of.name, list.map((x) => x.params.map((p) => p.name)), args);
      return { k: t.k === 'string' ? 'string' : 'lib', s, self: of.of };
    }
    if (of.k !== 'name') {
      const t = this.typeOf(of);
      return t.k === 'fn' ? { k: 'value', type: this.meet(t, args) } : (called(t) ?? fail(of.at, 'Bu bir fonksiyon değil.', 'This is not a function.'));
    }
    // Inside of a class its own function comes before a variable outside that has the same name.
    const hidden = this.home && (methodsOf(this.home, of.name).length || this.drawnOf(this.home, of.name).length) && !this.near(of.name);
    const v = hidden ? undefined : this.find(of.name);
    const vt = v && (v.type.k === 'ref' ? v.type.to : v.type);
    if (vt) return vt.k === 'fn' ? { k: 'value', type: this.meet(vt, args) } : (called(vt) ?? fail(of.at, `"${of.name}" bir değişken, fonksiyon gibi çağrılamaz.`, `"${of.name}" is a variable and cannot be called like a function.`));
    const { home } = this;
    if (home) {
      // `Animal::speak()`: the one of the class below, whatever the object brings itself.
      const cut = of.name.lastIndexOf('::');
      const cls = cut < 0 ? home : this.classOf(of.name.slice(0, cut));
      if (cls && isA(home, cls)) {
        const name = of.name.slice(cut < 0 ? 0 : cut + 2);
        const [mine, drawn] = [methodsOf(cls, name), this.drawnOf(cls, name)];
        if (mine.length || drawn.length) return own([...mine, ...(line(cls).map((c) => this.program.functions.filter((f) => f.name === `${c.name}::${name}`)).find((l) => l.length) ?? [])], drawn, 'this', cut >= 0);
        const core = coreOf(cls);
        if (core && this.methods.get(core.name)?.has(name) && !route(cls, name)) return this.findCallee({ ...e, of: { k: 'member', of: { k: 'member', of: { k: 'this', at: of.at }, name: CORE_FIELD, arrow: true, at: of.at }, name, arrow: false, at: of.at } });
        const field = cut < 0 ? this.field(name) : undefined;
        const type = field && plainOf(field.list.fields[field.i]!.type);
        if (type) return type.k === 'fn' ? { k: 'value', type: this.meet(type, args) } : (called(type) ?? fail(of.at, `"${name}" bir fonksiyon değil.`, `"${name}" is not a function.`));
      }
    }
    const [list, drawn] = [this.mine(of.name), this.drawn(of.name)];
    if (list.length || drawn.length) {
      // The libraries may have one with this name for other values.
      const lib = this.brings(of.name) ? this.libFunctions.get(of.name) : undefined;
      const s = lib && !this.suits(list, drawn, args) ? this.pick(lib, args) : undefined;
      return s ? { k: 'lib', s } : own(list, drawn);
    }
    const libs = this.brings(of.name) ? this.libFunctions.get(of.name) : undefined;
    if (!libs) return this.unknown(of.name, of.at, true);
    const s = this.pick(libs, args);
    return s ? { k: 'lib', s } : this.wrongArgs(of.at, of.name, libs.map((x) => x.params.map((p) => p.name)), args);
  }

  private wrongArgs(at: Spot, name: string, lists: string[][], args: Expr[]): never {
    // A mistake inside of a value is the better message.
    for (const a of args) if (a.k !== 'list' && this.open(this.typeOf(a))) this.saySo(a.at);
    args.forEach((a, i) => {
      const no = a.k !== 'list' && lists.map((l) => noStream(this.typeOf(a), l[i] ?? '')).find(Boolean);
      if (no) fail(a.at, no.tr, no.en);
    });
    const ways = [...new Set(lists.map((l) => `${name}(${l.join(', ')})`))].slice(0, 3);
    const count = lists.every((l) => l.length !== args.length);
    const tr = `${ways.length > 1 ? 'Şöyle yazılır' : 'Doğrusu'}: ${ways.join(' ya da ')}`;
    const en = `It is written: ${ways.join(' or ')}`;
    if (count) return fail(at, `"${name}" fonksiyonuna ${args.length || 'hiç'} değer ${args.length ? 'verilmiş, sayısı tutmuyor' : 'verilmemiş'}. ${tr}`, `"${name}" got ${args.length || 'no'} value${args.length === 1 ? '' : 's'}, which does not fit. ${en}`);
    return fail(at, `"${name}" fonksiyonuna verilen değerlerin türü uymuyor. ${tr}`, `The values for "${name}" have the wrong type. ${en}`);
  }

  private callRet(e: Extract<Expr, { k: 'call' }>): Type {
    const c = this.callee(e);
    if (c.k === 'own') {
      this.settle(c.fn);
      return c.fn.ret;
    }
    return c.k === 'value' ? c.type.ret : c.s.ret;
  }

  private callType(e: Extract<Expr, { k: 'call' }>): Type {
    const c = this.callee(e);
    // `abs`, `min` and the like give what they get.
    if (c.k !== 'own' && c.k !== 'value' && c.s.ret.k === 'any') {
      const list = e.args.map((a) => this.typeOf(a));
      if (!list.every(isNum)) return list.find((t) => !isNum(t))!;
      return list.reduce((a, b) => this.common(a as Num, b as Num), list.length === 1 ? this.grown(list[0] as Num) : list[0]!);
    }
    return this.callRet(e);
  }

  /** Puts the values for a function on the stack. What the caller leaves out is worked out with the names of the function. */
  private hand(fn: Fn, args: readonly Expr[], from = 0): void {
    fn.params.forEach((p, i) => {
      if (i < from) return;
      if (p.name === MORE) {
        const more = args.slice(i);
        for (const a of more) this.typed(a);
        const count = 2 * more.length;
        this.native((_m: Machine, ...values: unknown[]) => new Ref([values.slice(0, count), 0], 0), count);
      } else if (args[i]) this.give(args[i], p.type);
      else this.among(fn.of ?? fn.within, fn.space, () => this.give(p.init!, p.type), fn.at);
    });
  }
  private give(e: Expr, to: Type): void {
    this.into(e, to);
    // It goes when the statement with the call is over.
    if (this.dies(to)) this.remember(to);
  }

  /** Works something out with the names that count in a class, not with those of the function that is being written. */
  private among(cls: Struct | undefined, space: string | undefined, work: () => void, from?: Fn['at']): void {
    if (!cls && !space) return work();
    const { fn, scopes, around, taken } = this;
    this.fn = { name: '', at: from ?? (this.at as Fn['at']), ret: VOID, params: [], ...(cls && { within: cls }), space: space ?? (cls ? spaceOf(cls) : '') };
    this.scopes = [scopes[0]!];
    this.around = this.taken = undefined;
    work();
    Object.assign(this, { fn, scopes, around, taken });
  }

  /** `address`: a function that gives a reference leaves it as it is. */
  private call(e: Extract<Expr, { k: 'call' }>, drop: boolean, address = false): void {
    this.at_(e.at, () => {
      const c = this.callee(e);
      if (c.k === 'own') {
        let on: Type | undefined;
        if (c.self === 'this') {
          this.self();
          on = this.home;
        } else if (c.self) {
          on = this.value(c.self);
          if (on.k === 'ptr') {
            this.emit(Op.OPEN, Op.GET);
            on = on.to;
          } else this.guest(c.self, on);
        }
        const kind = c.fn.slot && !c.direct && on?.k === 'struct' ? on.kind : undefined;
        if (kind !== undefined) {
          this.emit(Op.DUP);
          this.native(this.wayTo(c.fn.slot!, kind, c.fn.name), 1);
          this.emit(Op.SWAP);
        }
        this.hand(c.fn, e.args);
        if (kind !== undefined) this.emit(Op.CALLV, c.fn.params.length + 1);
        else this.emit(Op.CALL, this.number(c.fn));
        if (kind !== undefined ? c.fn.ret.k !== 'void' : this.functions[this.number(c.fn)]!.gives) {
          if (drop) this.lose(c.fn.ret);
          else if (c.fn.ret.k === 'ref' && !address) this.emit(Op.OPEN, Op.GET);
        }
        return;
      }
      if (c.k === 'value') {
        const { of } = e;
        this.value(of.k === 'bound' ? of.fn : of);
        if (of.k === 'bound') {
          // Its object is the first value.
          const t = this.value(of.of);
          if (of.arrow) this.emit(Op.OPEN, Op.GET);
          else this.guest(of.of, t);
        }
        if (e.args.length !== c.type.params.length) this.wrongArgs(e.at, e.of.k === 'name' ? e.of.name : '…', [c.type.params.map(typeName)], e.args);
        c.type.params.forEach((type, i) => this.give(e.args[i]!, type));
        this.emit(Op.CALLV, e.args.length + (of.k === 'bound' ? 1 : 0));
        if (c.type.ret.k !== 'void' && c.type.ret.k !== 'auto') {
          if (drop) this.lose(c.type.ret);
          else if (c.type.ret.k === 'ref' && !address) this.emit(Op.OPEN, Op.GET);
        }
        return;
      }
      if (c.k === 'string') this.reference(c.self, STRING);
      else if (c.self) {
        const t = this.value(c.self);
        if (t.k === 'ptr') this.emit(Op.OPEN, Op.GET);
      }
      const type = this.typeOf(e);
      this.callNative(c.s, e.args, drop, c.self ? 1 : 0, c.s.ret.k === 'any' ? type : undefined);
      if (c.s.ret.k === 'ref' && !drop && !address) this.emit(Op.OPEN, Op.GET);
    });
  }

  /** Nobody wants what lies on the stack. */
  private lose(t: Type): void {
    if (this.dies(t)) this.endValue(t);
    else this.emit(Op.POP);
  }

  /** Puts a value on the stack for a function that takes anything. An object of the program goes as the number or text that it turns into. */
  private anything(a: Expr): Type {
    const t = this.value(a);
    const way = t.k === 'struct' ? line(t).flatMap((c) => c.methods).find((f) => f.turns) : undefined;
    if (!way) return t;
    this.turnBy(way, t, a);
    return plainOf(way.ret);
  }

  /** Puts a value on the stack and its type behind it. */
  private typed(a: Expr): void {
    const t = this.value(a);
    if (this.open(t)) this.saySo(a.at);
    if (t.k === 'array') this.decay();
    const d = this.decayed(t);
    // printf cannot see what kind of bytes an address leads to: "%s" takes a `uint8_t*` as well.
    this.push(this.shared(d.k === 'ptr' && isNum(d.to) && d.to.size === 1 ? { k: 'ptr', to: this.basic('char') } : d));
  }

  /** `more`: values that lie on the stack already. `as`: the type in which the values meet. */
  private callNative(s: Signature, args: Expr[], drop: boolean, more = 0, as?: Type): void {
    let n = more;
    s.params.forEach((p, i) => {
      const a = args[i];
      if (!a) {
        this.push(p.init);
        n++;
        if (p.type.k === 'any') {
          this.push(typeof p.init === 'string' ? STRING : this.int);
          n++;
        }
        return;
      }
      if (as) this.into(a, as);
      else if (p.type.k === 'any') {
        // memcpy((void *)&data, ...): the step over void* would only hide what lies there.
        let seen = a;
        while (seen.k === 'cast' && seen.to.k === 'ptr' && seen.to.to.k === 'void' && seen.args[0] && this.decayed(this.typeOf(seen.args[0])).k === 'ptr') seen = seen.args[0];
        let t = this.anything(seen);
        const words = this.open(t) ? undefined : this.turned(t, STRING);
        if (words) {
          this.native(words.native, 1);
          t = STRING;
        }
        if (t.k === 'array') this.decay();
        if (t.k === 'void') fail(a.at, 'Bu fonksiyon değer vermiyor (void), burada değer gerekiyor.', 'This function gives nothing back (void), but a value is needed here.');
        this.push(this.shared(this.decayed(t)));
        n++;
      } else if (p.type.k === 'lib') {
        const t = this.value(a);
        if (t.k === 'ptr') this.emit(Op.OPEN, Op.GET);
        this.face(t.k === 'ptr' || t.k === 'ref' ? t.to : t, p.type);
      } else this.into(a, p.type);
      n++;
    });
    // `Serial.printf("%d", x)`: each value travels with its type.
    for (const a of args.slice(s.params.length)) {
      this.typed(a);
      n += 2;
    }
    if (as && isNum(as)) {
      this.native(s.native, n, drop);
      if (!drop) this.wrap(as);
      return;
    }
    const gives = s.ret.k !== 'void' || s.name === '';
    this.native(s.native, n, drop || !gives);
  }

  /** One object for each type, so that the list of constants stays short. */
  private shared(t: Type): Type {
    const name = `${t.k} ${typeName(t)}`;
    let one = this.sharedTypes.get(name);
    if (!one) this.sharedTypes.set(name, (one = t));
    return one;
  }
  private readonly sharedTypes = new Map<string, Type>();

  // Functions and statements

  private number(fn: Fn): number {
    // The names of functions are kept in another way in C than in C++, so that the two do not find each other.
    if (this.split && fn.at.line && this.unit !== undefined && !this.program.plain.has(fn.name) && !fn.name.startsWith('@')) {
      const [there, here] = [this.program.units[fn.at.unit ?? 0]!, this.program.units[this.unit]!];
      const file = this.program.fileNames[there.file] || 'program';
      const cpp = file.replace(/\.c$/i, '.cpp');
      if (there.c && !here.c && fileOf(fn.at.line) === there.file) fail(this.at, `"${fn.name}" bir C dosyasında (${file}) yazılmış. Ön bildiriminin başına extern "C" yaz ya da dosyanın adını ${cpp} yap.`, `"${fn.name}" is written in a file in C (${file}). Write extern "C" in front of its announcement, or call the file ${cpp}.`);
      if (here.c && !there.c) fail(this.at, `"${fn.name}" C++ ile yazılmış, C dosyası (${this.program.fileNames[here.file]}) onu bulamaz. O dosyanın adını .cpp ile bitir.`, `"${fn.name}" is written in C++, and the file in C (${this.program.fileNames[here.file]}) cannot find it. Let the name of that file end with .cpp.`);
    }
    let id = this.numbers.get(fn);
    if (id === undefined) {
      if (!fn.at.line) this.wanted.set(fn, this.at.line ? this.at : (this.wanted.get(this.fn!) ?? this.at));
      if (fn.lacks === 'none') return fail(this.at, `"${fn.name}" burada kullanılamaz: "= delete" ile yasaklanmış.`, `"${fn.name}" cannot be used here: it is forbidden with "= delete".`);
      if (!fn.body) return fail(fn.at, `"${fn.name}" fonksiyonunun içi yazılmamış.`, `The function "${fn.name}" has no body.`);
      id = this.functions.push({ name: fn.name.startsWith('[') ? 'işlev' : written(fn.name), start: 0, params: fn.params.length + (fn.of ? 1 : 0), locals: 0, gives: fn.ret.k !== 'void' && fn.ret.k !== 'auto' }) - 1;
      this.numbers.set(fn, id);
      paramsOf.set(this.functions[id]!, fn.params.map((p) => p.type));
      this.waiting.push(fn);
    }
    return id;
  }

  /** The type of what a function gives back can be left to its `return`. Then it is written right here, and the rest jumps over it. */
  private settle(fn: Fn): void {
    if (fn.ret.k === 'auto' && fn.body) this.aside(fn);
  }

  /** Writes a function in the middle of another one. */
  private aside(fn: Fn): void {
    if (this.written.has(fn)) return;
    this.number(fn);
    const { scopes, locals, most, breaks, continues, at, fn: outer, around, taken, mortals, temps, breakMarks, continueMarks, last, marks, leaps, born_ } = this;
    this.breaks = [];
    this.continues = [];
    const past = this.jump(Op.JMP);
    this.write(fn);
    this.land(past);
    Object.assign(this, { scopes, locals, most, breaks, continues, at, fn: outer, around, taken, mortals, temps, breakMarks, continueMarks, last, marks, leaps, born_ });
  }

  /** `[](auto a, auto b) { … }`: it is written when somebody calls it. What it takes along is settled now. */
  private vaguely(e: Extract<Expr, { k: 'lambda' }>): Type {
    const { fn } = e;
    const how = takings.get(fn)!;
    const around: Around = { fn: this.fn, scopes: this.scopes.map((m, i) => (i ? new Map(m) : m)), around: this.around, taken: this.taken };
    this.arounds.set(fn, around);
    const taken: Taken = { how, slot: -1, list: [] };
    this.takes.set(fn, taken);
    this.autos.set(fn, new Set(fn.params.flatMap((p, i) => (plainOf(p.type).k === 'auto' ? [i] : []))));
    const own = new Set(fn.params.map((p) => p.name));
    const used = new Set<string>();
    const walk = (x: unknown): void => {
      if (Array.isArray(x)) return x.forEach(walk);
      // Types have no place in the program and are left out.
      if (!x || typeof x !== 'object' || !('at' in x)) return;
      const { k, name } = x as { k?: string; name?: string };
      if (k === 'name') used.add(name!);
      else if (k === undefined && name) own.add(name);
      Object.values(x).forEach(walk);
    };
    walk(fn.body);
    if ((how.self || how.all) && this.home) taken.list.push({ name: 'this', ref: false, v: { where: 'taken', slot: 0, type: VOID } });
    this.from({ fn, scopes: [this.scopes[0]!], around, taken }, () => {
      for (const name of used) if (!own.has(name)) this.near(name);
    });
    return { k: 'fn', ret: fn.ret, params: fn.params.map((p) => p.type), open: fn };
  }
  private readonly arounds = new Map<Fn, Around>();

  /** Gives a lambda with `auto` the types of these values. */
  private meet(t: Type & { k: 'fn' }, args: readonly Expr[]): Type & { k: 'fn' } {
    const fn = t.open;
    if (!fn || args.length !== fn.params.length) return t;
    const first = !this.written.has(fn);
    fn.params.forEach((p, i) => {
      const a = args[i]!;
      const from = plainOf(p.type).k === 'auto' || !first ? (p.type.k === 'ref' ? this.typeOf(a) : this.decayed(this.typeOf(a))) : undefined;
      if (first && from) p.type = p.type.k === 'ref' ? { ...p.type, to: from } : from;
      else if (from && this.autos.get(fn)?.has(i) && !sameType(from, plainOf(p.type))) fail(a.at, `Bu işlevin "auto ${p.name}" değeri ilk çağrıda ${typeName(plainOf(p.type))} türündeydi, burada ${typeName(from)}. Burada tek türle çalışır: iki ayrı işlev yaz.`, `The value "auto ${p.name}" of this function was ${typeName(plainOf(p.type))} in its first call and is ${typeName(from)} here. It works with one type only so far: write two functions.`);
    });
    if (first) {
      this.aside(fn);
      Object.assign(t, { ret: fn.ret, params: fn.params.map((p) => p.type) });
    }
    return t;
  }
  private readonly autos = new Map<Fn, Set<number>>();

  /** The value of a lambda. What it takes along is tied to it now. */
  private lambda(e: Extract<Expr, { k: 'lambda' }>): void {
    this.push(this.fnRef(e.fn));
    const list = this.takes.get(e.fn)?.list ?? [];
    if (!list.length) return;
    for (const t of list) {
      const name: Expr = { k: 'name', name: t.name, at: e.at };
      if (t.name === 'this') this.self();
      else if (t.ref) this.reference(name, this.typeOf(name));
      else {
        const type = this.value(name);
        if (type.k === 'struct' || type.k === 'array') this.emit(Op.COPY);
      }
    }
    this.native(bundle, list.length + 1);
  }
  private readonly takes = new Map<Fn, Taken>();
  private readonly written = new Set<Fn>();

  /** Functions of the libraries that are written in C++, with the place where the program needs them first. */
  private readonly wanted = new Map<Fn, Spot>();
  private write(fn: Fn): void {
    if (this.written.has(fn)) return;
    this.written.add(fn);
    if (fn.broken) throw fn.broken;
    const from = this.wanted.get(fn);
    if (!from) return this.writing(fn);
    try {
      this.writing(fn);
    } catch (e) {
      if (e instanceof SketchError && !e.problem.line) Object.assign(e.problem, { line: from.line, col: from.col, length: from.length });
      throw e;
    }
  }
  private writing(fn: Fn): void {
    const info = this.functions[this.numbers.get(fn)!]!;
    info.start = this.ops.length;
    this.at = fn.at;
    const how = takings.get(fn);
    this.around = how && (this.arounds.get(fn) ?? { fn: this.fn, scopes: this.scopes, around: this.around, taken: this.taken });
    this.taken = undefined;
    this.fn = fn;
    this.mortals = [];
    this.temps = [];
    this.breakMarks = [];
    this.continueMarks = [];
    this.marks = new Map();
    this.leaps = [];
    this.born_ = [];
    this.last = fn.role === 'ender' ? [] : undefined;
    this.locals = this.most = 0;
    const scope = new Map<string, Var>();
    this.scopes = [this.scopes[0]!, scope];
    if (fn.of) this.slot();
    for (const p of fn.params) {
      const twin = scope.has(p.name) && p.name;
      if (twin) fail(p.at, `"${p.name}" adı iki kez kullanılmış.`, `The name "${p.name}" is used twice.`);
      scope.set(p.name, { where: 'local', slot: this.slot(), type: p.type, isConst: p.isConst });
    }
    if (how) {
      const slot = this.slot();
      this.takes.set(fn, (this.taken = { how, slot, list: this.takes.get(fn)?.list ?? [] }));
      if (how.all || how.self || how.names.size) {
        this.native(unbundle, 0);
        this.emit(Op.STORE, slot);
      }
    }
    if (fn.of && this.quietCopies.get(fn.of) === fn) this.copyFields(fn.of);
    else if (fn.of && fn.role === 'maker') this.startFields(fn);
    else if (fn.of && fn.role === 'ender') this.become(fn.of);
    this.statement(fn.body!);
    if (!info.gives) this.finish(0);
    if (fn.ret.k === 'auto') fn.ret = VOID;
    if (info.gives) {
      if (!ends(fn.body!)) {
        this.warn(fn.at, `"${fn.name}" değer vermeli (${typeName(fn.ret)}) ama bir yolda "return" yok.`, `"${fn.name}" should give a value back (${typeName(fn.ret)}), but one way through it has no "return".`);
        this.fresh(fn.ret.k === 'ref' ? this.int : fn.ret, fn.at);
        this.emit(Op.RETV);
      }
    } else {
      if (this.last) {
        this.land(...this.last);
        this.last = undefined;
        this.endFields(fn.of!);
      }
      this.emit(Op.RET);
    }
    this.leap();
    info.locals = this.most;
    this.fn = this.around = this.taken = undefined;
    this.scopes = [this.scopes[0]!];
  }

  /** `goto`: the way there is known when the whole function is written. What does not live at the other end goes first. */
  private leap(): void {
    for (const { name, at, from, alive } of this.leaps) {
      const mark = this.marks.get(name);
      if (!mark) {
        const near = closest(name, this.marks.keys());
        fail(at, `Bu fonksiyonda "${name}:" diye bir yer yok.${near ? ` "${near}" mi demek istedin?` : ''} "goto" yalnız kendi fonksiyonunun içinde bir yere gidebilir.`, `This function has no place "${name}:".${near ? ` Did you mean "${near}"?` : ''} "goto" only leads to a place in its own function.`);
      }
      this.land(from);
      this.endFrom(alive, mark.alive);
      this.emit(Op.JMP, mark.to);
    }
  }

  /** What a constructor does before its own words: first the class below, then the fields. */
  private startFields(fn: Fn): void {
    const t = fn.of!;
    const { fields } = t;
    const below = [...(t.base ? [t.base] : []), ...(t.more ?? [])];
    for (const s of fn.starts ?? []) if (s.name !== t.name && !below.some((b) => b.name === s.name) && !fields.some((f) => f.name === s.name)) fail(s.at, `"${t.name}" içinde "${s.name}" yok.`, `"${t.name}" has no "${s.name}".`);
    const start = (cls: Struct, args: Expr[], at: Spot) =>
      this.at_(at, () =>
        this.full(() => {
          this.emit(Op.LOAD, 0);
          if (!cls.makers.length && args.length) {
            this.fields(cls, args, at);
            return this.emit(Op.POP);
          }
          const maker = this.maker(cls, args, at);
          this.hand(maker, args);
          this.emit(Op.CALL, this.number(maker));
        }),
      );
    // `Lamp() : Lamp(13) {}`: another constructor does the work.
    const other = fn.starts?.find((s) => s.name === t.name);
    if (other) return start(t, other.args, other.at);
    for (const b of below) {
      const own = fn.starts?.find((s) => s.name === b.name);
      if (own || this.lively(b)) start(b, own?.args ?? [], own?.at ?? fn.at);
    }
    this.become(t);
    fields.forEach((f, i) => {
      const own = fn.starts?.find((s) => s.name === f.name);
      if ((i < (t.from ?? 0) && !(own && !t.base)) || i === t.kind) return;
      if (!own && !f.init && !this.lively(f.type)) return;
      this.full(() => {
        this.emit(Op.LOAD, 0);
        this.push(i);
        if (own) this.create(f.type, own.args, own.at);
        else if (f.init) f.init.k === 'text' && f.type.k === 'array' ? this.chars(f.type, f.init) : this.into(f.init, f.type);
        else this.fresh(f.type, fn.at);
        this.emit(Op.SET);
      });
    });
  }

  /** What is left when the words of a destructor are over: the fields go, then the class below. */
  private endFields(t: Struct): void {
    for (let i = t.fields.length - 1; i >= (t.from ?? 0); i--) {
      const { type } = t.fields[i]!;
      if (!this.dies(type)) continue;
      this.emit(Op.LOAD, 0, Op.FIELD, i);
      this.endValue(type);
    }
    for (const b of [...(t.more ?? []), ...(t.base ? [t.base] : [])])
      if (this.dies(b)) {
        this.emit(Op.LOAD, 0);
        this.endValue(b);
      }
  }

  /** Works something out only for what it does. */
  private drop(e: Expr): void {
    this.at_(e.at, () => {
      const own = this.meant(e);
      if (own) return this.drop(own);
      if (e.k === 'free') return this.free(e);
      if (e.k === 'assign') return this.assign(e, false);
      if (e.k === 'call') return this.call(e, true);
      if (e.k === 'post') return this.step(e.of, e.op === '++' ? 1 : -1, 'none', e.at);
      if (e.k === 'unary' && (e.op === '++' || e.op === '--')) return this.step(e.of, e.op === '++' ? 1 : -1, 'none', e.at);
      if (e.k === 'binary' && e.op === ',') {
        this.drop(e.a);
        return this.drop(e.b);
      }
      if (e.k === 'choose') {
        this.truth(e.test);
        const no = this.jump(Op.JZ);
        const yes = this.unsure(() => this.drop(e.yes));
        const end = this.jump(Op.JMP);
        this.land(no);
        const other = this.unsure(() => this.drop(e.no));
        this.never(yes);
        const past = this.jump(Op.JMP);
        this.land(end);
        this.never(other);
        return this.land(past);
      }
      if (e.k === 'name' && this.typeOf(e).k === 'fn') this.warn(e.at, `"${e.name}" çağrılmıyor: parantezleri eksik. ${e.name}(); yaz.`, `"${e.name}" is not called: its brackets are missing. Write ${e.name}();`);
      const t = this.value(e);
      if (t.k === 'void') return;
      if (this.dies(t) && !this.hasPlace(e)) this.endValue(t);
      else this.emit(Op.POP);
    });
  }

  private block(list: Stmt[]): void {
    this.scopes.push(new Map());
    const [before, from, born] = [this.locals, this.mortals.length, this.born_.length];
    for (const s of list) this.statement(s);
    this.finish(from);
    this.locals = before;
    this.born_.length = born;
    this.scopes.pop();
  }

  private statement(s: Stmt): void {
    this.at = s.at;
    // Inside of a library nobody stops: it is not there to be looked at line by line.
    if (s.k !== 'block' && s.k !== 'empty' && s.at.line && fileOf(s.at.line) < this.foreign) {
      this.emit(Op.LINE, s.at.line);
      this.lines.add(s.at.line);
    }
    switch (s.k) {
      case 'empty':
        return;
      case 'expr':
        return this.full(() => this.drop(s.e));
      case 'block':
        return this.block(s.list);
      case 'decl':
        for (const d of s.list) this.declareLocal(d);
        return;
      case 'if': {
        this.full(() => this.truth(s.test));
        const no = this.jump(Op.JZ);
        this.block([s.yes]);
        if (!s.no) return this.land(no);
        const end = this.jump(Op.JMP);
        this.land(no);
        this.block([s.no]);
        return this.land(end);
      }
      case 'while': {
        const again = this.ops.length;
        if (this.known(s.test) && nothing(s.body)) this.native(rest, 0, true);
        this.full(() => this.truth(s.test));
        const end = this.jump(Op.JZ);
        this.loop(s.body, () => this.emit(Op.JMP, again), () => again);
        this.land(end);
        return this.leave();
      }
      case 'do': {
        const again = this.ops.length;
        this.loop(s.body, () => {
          this.at = s.test.at;
          this.full(() => this.truth(s.test));
          const end = this.jump(Op.JZ);
          this.emit(Op.JMP, again);
          this.land(end);
        });
        return this.leave();
      }
      case 'for': {
        this.scopes.push(new Map());
        const [before, from] = [this.locals, this.mortals.length];
        const { first, test, step } = s;
        if (first?.k === 'decl') for (const d of first.list) this.declareLocal(d);
        else if (first?.k === 'expr') this.full(() => this.drop(first.e));
        const again = this.ops.length;
        if ((!s.test || this.known(s.test)) && !s.step && nothing(s.body)) this.native(rest, 0, true);
        const end = test && (this.full(() => this.truth(test)), this.jump(Op.JZ));
        this.loop(s.body, () => {
          this.at = s.at;
          if (step) this.full(() => this.drop(step));
          this.emit(Op.JMP, again);
        });
        if (end !== undefined) this.land(end);
        this.leave();
        this.finish(from);
        this.locals = before;
        this.scopes.pop();
        return;
      }
      case 'each':
        return this.each(s);
      case 'switch':
        return this.choice(s);
      case 'break':
        if (!this.breaks.length) fail(s.at, '"break" yalnız döngülerde ve "switch" içinde olur.', '"break" only works in loops and in "switch".');
        this.endFrom(this.mortals, this.breakMarks.at(-1)!);
        this.breaks.at(-1)!.push(this.jump(Op.JMP));
        return;
      case 'continue':
        if (!this.continues.length) fail(s.at, '"continue" yalnız döngülerde olur.', '"continue" only works in loops.');
        this.endFrom(this.mortals, this.continueMarks.at(-1)!);
        this.continues.at(-1)!.push(this.jump(Op.JMP));
        return;
      case 'goto':
        this.leaps.push({ name: s.name, at: s.at, from: this.jump(Op.JMP), alive: [...this.mortals] });
        return;
      case 'label': {
        if (this.marks.has(s.name)) fail(s.at, `"${s.name}:" bu fonksiyonda iki kez var.`, `"${s.name}:" is twice in this function.`);
        // Whoever comes here from above has not seen the variables in between, and in C++ they would be without a value.
        for (const l of this.leaps) {
          const missed = l.name === s.name && !this.setting.plain && this.born_.find((v) => v.started && v.from > l.from);
          if (missed) fail(l.at, `Bu "goto", "${missed.name}" değişkeninin ilk değerinin üstünden atlıyor. Değişkeni "goto" satırından önce tanımla.`, `This "goto" jumps over the starting value of "${missed.name}". Declare the variable before the "goto".`);
        }
        this.marks.set(s.name, { to: this.ops.length, alive: this.mortals.length });
        return;
      }
      case 'return': {
        const { ret } = this.fn!;
        const { e } = s;
        const leave = (op: number, except?: number): void => {
          this.endFrom(this.mortals, 0, except);
          if (this.last) this.last.push(this.jump(Op.JMP));
          else this.emit(op);
        };
        const give = (of: Expr, t: Type): void => {
          // A variable of its own goes out as it is, without a copy.
          const v = of.k === 'name' && t.k === 'struct' && (this.dies(t) || this.copies(t)) ? this.near(of.name) : undefined;
          const moves = v?.where === 'local' && sameType(v.type, t) && v.slot >= this.functions[this.numbers.get(this.fn!)!]!.params;
          this.full(() => (moves ? void this.value(of) : this.into(of, t)));
          leave(Op.RETV, moves ? v.slot : undefined);
        };
        if (ret.k === 'auto' && e) {
          const t = this.decayed(this.typeOf(e));
          this.fn!.ret = t;
          if (t.k !== 'void') {
            this.functions[this.numbers.get(this.fn!)!]!.gives = true;
            return give(e, t);
          }
          this.full(() => this.drop(e));
          return leave(Op.RET);
        }
        if (e && ret.k === 'void') {
          if (this.typeOf(e).k !== 'void') fail(e.at, `"${this.fn!.name}" void türünde: değer veremez. Değer verecekse türünü yaz: int ${this.fn!.name}(…)`, `"${this.fn!.name}" is void and cannot give a value back. If it should, write its type: int ${this.fn!.name}(…)`);
          this.full(() => this.drop(e));
          return leave(Op.RET);
        }
        if (!e) {
          if (ret.k !== 'void' && ret.k !== 'auto') fail(s.at, `"return" bir değer vermeli (${typeName(ret)}).`, `"return" has to give a value back (${typeName(ret)}).`);
          return leave(Op.RET);
        }
        return give(e, ret);
      }
    }
  }

  private declareLocal(d: Decl): void {
    this.at_(d.at, () => {
      const scope = this.scopes.at(-1)!;
      if (scope.has(d.name)) fail(d.at, `"${d.name}" burada zaten tanımlı. Yalnız değerini değiştirmek için başına tür yazma: ${d.name} = …;`, `"${d.name}" is declared here already. To change its value, leave out the type: ${d.name} = …;`);
      if (d.isStatic) {
        const flag = this.globals++;
        const v = this.variable(d, 'global', this.globals++);
        this.bytes += sizeOf(v.type, this.sizes);
        this.emit(Op.ONCE, flag, 0);
        const past = this.ops.length - 1;
        scope.set(d.name, v);
        this.full(() => this.begin(d, v));
        return this.land(past);
      }
      const v = this.variable(d, 'local', this.slot());
      if (d.type.k === 'array' && sizeOf(v.type, this.sizes) > 60_000) fail(d.at, 'Bu liste kartın belleğine sığmaz.', 'This list does not fit into the memory of the board.');
      // The name counts only after its own starting value: `int x = x;` means the outer one here.
      const hidden = d.init || d.args ? undefined : scope.set(d.name, v);
      const { born } = this;
      this.born = { name: d.name, v };
      this.full(() => this.begin(d, v));
      this.born = born;
      if (!hidden) scope.set(d.name, v);
      if (this.dies(v.type)) this.mortals.push({ slot: v.slot, type: v.type });
      this.born_.push({ name: d.name, from: this.ops.length, started: !!(d.init || d.args) });
    });
  }

  /** The body of a loop. `next` writes what comes after it, `continue` goes there. `held`: an object that is a new one in each round. */
  private loop(body: Stmt, next: () => void, back?: () => number, held?: Mortal): void {
    const from = this.mortals.length;
    this.breaks.push([]);
    this.continues.push([]);
    this.breakMarks.push(from);
    this.continueMarks.push(from);
    if (held) this.mortals.push(held);
    this.block([body]);
    this.finish(from);
    this.continueMarks.pop();
    const list = this.continues.pop()!;
    if (back) for (const c of list) this.ops[c] = back();
    else this.land(...list);
    next();
  }

  private leave(): void {
    this.breakMarks.pop();
    this.land(...this.breaks.pop()!);
  }

  private each(s: Extract<Stmt, { k: 'each' }>): void {
    const wanted = s.item.type.k === 'ref' ? s.item.type.to : s.item.type;
    // `for (int pin : {2, 3, 4})`
    if (s.list.k === 'list' && this.setting.family === 'avr') fail(s.list.at, 'Bu kartın derleyicisi döngüde süslü parantezli liste tanımaz. Listeyi önce bir diziye koy: int list[] = {1, 2, 3};', 'The compiler of this board knows no list in braces in a loop. Put it into an array first: int list[] = {1, 2, 3};');
    const t: Type = s.list.k !== 'list' ? this.typeOf(s.list) : !s.list.items.length ? fail(s.list.at, 'Bu liste boş.', 'This list is empty.') : { k: 'array', n: s.list.items.length, of: wanted.k === 'auto' ? this.decayed(this.typeOf(s.list.items[0]!)) : wanted };
    if (t.k === 'struct' && methodsOf(t, 'begin').length + this.drawnOf(t, 'begin').length) return this.walk(s);
    // `for (JsonObject one : list)`: the class says how many there are and gives each one.
    const own = t.k === 'lib' ? this.methods.get(t.name) : undefined;
    // `for (char c : text)`: a String gives its letters, one after the other.
    const [size, item] = t.k === 'string' ? [lettersIn, { native: letterAt, ret: this.basic('char') }] : [own?.get('size')?.[0]?.native, own?.get('item_')?.[0]];
    const of = t.k === 'array' ? t.of : size && item ? item.ret : undefined;
    if (!of) return fail(s.list.at, `Böyle bir döngü yalnız listelerle çalışır, bu ${named(t).tr}.`, `Such a loop only works with lists, but this is ${named(t).en}.`);
    this.scopes.push(new Map());
    const [before, from] = [this.locals, this.mortals.length];
    const [list, i] = [this.slot(), this.slot()];
    if (s.list.k === 'list') this.filled(t, s.list);
    else this.value(s.list);
    this.emit(Op.STORE, list);
    this.push(0);
    this.emit(Op.STORE, i);
    const again = this.ops.length;
    this.emit(Op.LOAD, i);
    if (t.k === 'array') this.push(t.n);
    else {
      this.emit(Op.LOAD, list);
      this.native(size!, 1);
    }
    this.emit(Op.LT);
    const end = this.jump(Op.JZ);
    const isRef = s.item.type.k === 'ref' && t.k === 'array';
    const given = s.item.type.k === 'ref' ? s.item.type.to : s.item.type;
    const type = given.k === 'auto' ? of : given;
    const v: Var = { where: 'local', slot: this.slot(), type: isRef ? { k: 'ref', to: type } : type };
    this.emit(Op.LOAD, list, Op.LOAD, i);
    if (isRef) this.emit(Op.MAKEREF);
    else {
      if (t.k === 'array') this.emit(Op.GET);
      else this.native(item!.native, 2);
      this.convert(of, type, s.list);
    }
    this.emit(Op.STORE, v.slot);
    this.scopes.at(-1)!.set(s.item.name, v);
    this.loop(s.body, () => {
      this.emit(Op.INCL, i, 1, 4);
      this.emit(Op.JMP, again);
    }, undefined, this.dies(v.type) ? { slot: v.slot, type: v.type } : undefined);
    this.land(end);
    this.leave();
    this.finish(from);
    this.locals = before;
    this.scopes.pop();
  }

  /** A loop over an object of the program that says with begin() and end() what lies in it. */
  private walk(s: Extract<Stmt, { k: 'each' }>): void {
    const { at } = s;
    const name = (n: string): Expr => ({ k: 'name', name: n, at });
    const ask = (what: string): Expr => ({ k: 'call', of: { k: 'member', of: name(' all'), name: what, arrow: false, at }, args: [], at });
    const decl = (n: string, type: Type, init: Expr): Decl => ({ name: n, type, init, at, isStatic: false, isConst: false });
    const auto: Type = { k: 'auto' };
    this.statement({
      k: 'block', at, end: at,
      list: [
        { k: 'decl', at, list: [decl(' all', { k: 'ref', to: auto }, s.list), decl(' now', auto, ask('begin')), decl(' end', auto, ask('end'))] },
        {
          k: 'for', at,
          test: { k: 'binary', op: '!=', a: name(' now'), b: name(' end'), at },
          step: { k: 'unary', op: '++', of: name(' now'), at },
          body: { k: 'block', at, end: at, list: [{ k: 'decl', at, list: [{ ...decl(s.item.name, s.item.type, { k: 'unary', op: '*', of: name(' now'), at }), at: s.item.at }] }, s.body] },
        },
      ],
    });
  }

  private choice(s: Extract<Stmt, { k: 'switch' }>): void {
    const t = this.typeOf(s.of);
    if (!isWhole(t)) fail(s.of.at, `"switch" yalnız tam sayı ve tek harfle çalışır, bu ${named(t).tr}. "if … else if" kullan.`, `"switch" only works with whole numbers and single characters, but this is ${named(t).en}. Use "if … else if".`);
    const [before, from] = [this.locals, this.mortals.length];
    const held = this.slot();
    this.full(() => {
      this.value(s.of);
      this.emit(Op.STORE, held);
    });
    const meets: number[] = [];
    const taken = new Set<number>();
    for (const c of s.cases) {
      if (!c.test) {
        meets.push(-1);
        continue;
      }
      const v = this.known(c.test);
      if (v === undefined) fail(c.test.at, '"case" için sabit bir sayı ya da tek harf gerekir.', 'A "case" needs a fixed number or a single character.');
      if (c.last) {
        const last = this.known(c.last);
        if (last === undefined || last < v) fail(c.last.at, '"..." iki sabit sayının arasına yazılır ve küçük olan önce gelir: case 1 ... 5:', '"..." stands between two fixed numbers, and the smaller one comes first: case 1 ... 5:');
        this.emit(Op.LOAD, held);
        this.push(v);
        this.emit(Op.GE);
        const below = this.jump(Op.JZ);
        this.emit(Op.LOAD, held);
        this.push(last);
        this.emit(Op.LE);
        meets.push(this.jump(Op.JNZ));
        this.land(below);
        continue;
      }
      if (taken.has(v)) fail(c.test.at, 'Bu "case" iki kez yazılmış.', 'This "case" is written twice.');
      taken.add(v);
      this.emit(Op.LOAD, held);
      this.push(v);
      this.emit(Op.EQ);
      meets.push(this.jump(Op.JNZ));
    }
    const none = this.jump(Op.JMP);
    this.breaks.push([]);
    this.breakMarks.push(from);
    this.scopes.push(new Map());
    let hasDefault = false;
    s.cases.forEach((c, i) => {
      if (meets[i] === -1) {
        this.land(none);
        hasDefault = true;
      } else this.land(meets[i]!);
      for (const one of c.body) this.statement(one);
    });
    this.scopes.pop();
    this.finish(from);
    if (!hasDefault) this.land(none);
    this.leave();
    this.locals = before;
  }
}

/** What is left of a number in a variable of this type. */
function fit(v: number, t: Num): number {
  if (t.float) return t.size === 4 ? Math.fround(v) : v;
  if (t.bits !== undefined) return cutTo(t.bits, t.signed)(v);
  if (t.size === 8) return Math.trunc(v);
  return wrap(v >= 2 ** 53 || v <= -(2 ** 53) ? 0 : v, kindOf(t));
}

/** What a type begins with, to tell `list<int> a` from `list < 4`. */
const KINDS = /^(const|bool|char|byte|word|short|int|long|unsigned|signed|float|double|String|string|std|vector|pair|\w+_t)$/;
/** `std::initializer_list<T>`, and what lies in one of these types. */
const isRow = (shape: object | undefined): boolean => (shape as { name?: string } | undefined)?.name === 'std::initializer_list';
const itemOf = (t: Type): Type | undefined => (t.k === 'struct' && isRow(t.made?.from) ? (t.made!.args[0] as Type) : undefined);
/** Its constructors that are templates. */
const makersOf = (t: Struct): Template[] => t.templates?.filter((x) => x.maker) ?? [];
/** Some of what it takes is not known yet. */
const vague = (fn: Fn): boolean => fn.params.some((p) => plainOf(p.type).k === 'auto');

/** `std::move(x)`: nobody needs the value any more. */
const isGone = (e: Expr): boolean => e.k === 'cast' && !!e.gone;
const plainOf = (t: Type): Type => (t.k === 'ref' ? t.to : t);

/** Working this out may change variables. */
function stirs(e: Expr): boolean {
  switch (e.k) {
    case 'call': case 'post': case 'assign': return true;
    case 'unary': return e.op === '++' || e.op === '--' || stirs(e.of);
    case 'binary': return stirs(e.a) || stirs(e.b);
    case 'choose': return stirs(e.test) || stirs(e.yes) || stirs(e.no);
    case 'index': return stirs(e.of) || stirs(e.i);
    case 'member': return stirs(e.of);
    case 'cast': return e.args.some(stirs);
    case 'make': case 'free': return true;
  }
  return false;
}

const zeros = (t: Type): unknown => (t.k === 'array' ? Array.from({ length: t.n }, () => zeros(t.of)) : 0);

/** char, signed char and byte may stand for each other behind an address. */
const alike = (a: Type, b: Type): boolean => (isNum(a) && isNum(b) && a.size === b.size && !!a.float === !!b.float);

const baseText = (t: Num): Native => (_m: Machine, v: number, base: number) => (v < 0 && base !== 10 ? v + 2 ** (Math.max(4, t.size) * 8) : v).toString(Math.max(2, Math.min(36, base)));

/** Every way through this statement ends in a return, or never ends. */
function ends(s: Stmt): boolean {
  switch (s.k) {
    case 'return': return true;
    case 'goto': return true;
    case 'block': return s.list.some(ends);
    case 'if': return !!s.no && ends(s.yes) && ends(s.no);
    case 'while': return s.test.k === 'num' && !!s.test.value;
    case 'for': return !s.test;
    case 'switch': return s.cases.some((c) => !c.test) && !!s.cases.at(-1)?.body.some(ends) && !s.cases.some((c) => c.body.some(function out(b: Stmt): boolean { return b.k === 'break' || (b.k === 'block' && b.list.some(out)) || (b.k === 'if' && (out(b.yes) || (!!b.no && out(b.no)))); }));
  }
  return false;
}

const nothing = (s: Stmt): boolean => s.k === 'empty' || (s.k === 'block' && s.list.every(nothing));
/** `while (1);` stays here for ever. Going round and round would only cost computing time. */
const rest = (m: Machine): number => (m.spin(), 0);

const sentence = (s: string) => s.charAt(0).toLocaleUpperCase('tr') + s.slice(1);

const begins = (t: Type, by: Type): boolean => t.k === 'struct' && !t.union && by.k === 'struct' && !!t.fields[0] && sameType(t.fields[0].type, by);
/** `{.tx_data = {1, 2}}` where tx_data lies in a nameless union of the struct: the values go into a list for that union. */
function deeper(t: Struct, items: readonly Expr[], names: readonly (string | undefined)[]): [Expr[], (string | undefined)[]] {
  const [all, called]: [Expr[], (string | undefined)[]] = [[], []];
  const lists = new Map<number, Extract<Expr, { k: 'list' }>>();
  items.forEach((item, k) => {
    const way = names[k] && route(t, names[k])?.via[0];
    let list = typeof way === 'number' ? lists.get(way) : undefined;
    if (typeof way === 'number' && !list) {
      lists.set(way, (list = { k: 'list', items: [], names: [], at: item.at }));
      called[all.length] = t.fields[way]!.name;
      all.push(list);
    }
    if (list) (list.names![list.items.length] = names[k]), list.items.push(item);
    else (called[all.length] = names[k]), all.push(item);
  });
  return [all, called];
}

/** A type in plain words. */
function named(t: Type): Text {
  if (t.k === 'num') {
    if (t.own) return { tr: `bir "${t.own}" değeri`, en: `a value of "${t.own}"` };
    if (t.name === 'bool') return { tr: 'true/false', en: 'true/false' };
    if (t.name === 'char') return { tr: 'bir harf (char)', en: 'a character (char)' };
    return t.float ? { tr: `ondalıklı bir sayı (${t.name})`, en: `a number with a point (${t.name})` } : { tr: `bir tam sayı (${t.name})`, en: `a whole number (${t.name})` };
  }
  if (t.k === 'string') return { tr: 'bir metin (String)', en: 'a text (String)' };
  if (isChars(t)) return { tr: 'bir metin (char*)', en: 'a text (char*)' };
  if (t.k === 'array') return { tr: `bir liste (${typeName(t)})`, en: `a list (${typeName(t)})` };
  if (t.k === 'ptr') return { tr: `bir adres (${typeName(t)})`, en: `an address (${typeName(t)})` };
  if (t.k === 'void') return { tr: 'boş (void)', en: 'nothing (void)' };
  if (t.k === 'fn') return { tr: 'bir fonksiyon', en: 'a function' };
  if (t.k === 'struct') return { tr: `bir "${t.name}" nesnesi`, en: `an object of "${t.name}"` };
  return { tr: `bir ${typeName(t)}`, en: `a ${typeName(t)}` };
}

export { ANY, toBytes };

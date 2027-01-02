import type { Text } from '@coff/catalog';
import { kindOf } from '@coff/project';
import { fileOf, lineIn } from './files.ts';
import type { Lexed, Token } from './lex.ts';
import { spread, type Pack } from './packs.ts';
import { fail, SketchError, type Problem, type Spot } from './problem.ts';
import { BOOL, basicTypes, CORE_FIELD, coreOf, isChars, isNum, isWhole, line, methodsOf, MORE, ownName, placed, sizeOf, spaceOf, spacesOf, typeName, VOID, type Arg, type Decl, type Expr, type Fn, type Lib, type Num, type Param, type Sizes, type Stmt, type Struct, type Template, type Type, type Veil } from './types.ts';
import type { Joined, Unit } from './units.ts';

/** A place where a name is written down for the first time in a file. */
export interface Home {
  /** Less than nothing: a library that is built in. */
  file: number;
  unit: number;
  /** Its place among the words. What stands before it does not know the name yet. */
  n: number;
  /** The Arduino IDE names the functions of a sketch at its top by itself. */
  always?: boolean;
  what?: 'function' | 'variable' | 'type';
  line: number;
}

export interface Program {
  functions: Fn[];
  structs: Struct[];
  /** Variables outside of the functions, in order. */
  globals: Decl[];
  /** Names of enums with their numbers. */
  names: Map<string, { value: number; type: Num }>;
  types: Map<string, Type>;
  warnings: Problem[];
  /** Functions that are made for each type on their own. */
  templates: Map<string, Template[]>;
  /** Namespaces whose names count everywhere: `using namespace std;` */
  opened: string[];
  /** `using motor::turn;`: the full name behind a short one. */
  brought: Map<string, string>;
  /** Signs that got a meaning of their own: `operator+`. */
  operators: Set<string>;
  /** Where the names outside of all functions come from. */
  homes: Map<string, Home[]>;
  /** The parts of the program that are read each on their own, and the names of its files. */
  units: Unit[];
  fileNames: readonly string[];
  /** `extern int speed;`: variables that some file has. */
  externs: Map<string, Token>;
  /** Functions that are only named, with what they take. */
  promised: Map<string, Fn>;
  /** Functions named inside of `extern "C"`. */
  plain: Set<string>;
  /** Constants that stand in headers, by their full names: the files that have them. Each unit has its own, but one is enough here, called `@h3::LED`. */
  headers: Map<string, number[]>;
}

/** A line as a sentence names it, with its file when that is another one. */
export function nth(at: { line: number }, first: { line: number }, names: readonly string[]): { tr: string; en: string } {
  const [line, file] = [lineIn(first.line), names[fileOf(first.line)]];
  if (fileOf(first.line) === fileOf(at.line)) return { tr: `${line}. satırda`, en: `in line ${line}` };
  return file ? { tr: `${file} dosyasında, ${line}. satırda`, en: `in ${file}, line ${line}` } : { tr: `programın ${line}. satırında`, en: `in line ${line} of the program` };
}

/** A class that is made for each type on its own. */
interface Shape {
  /** As it is written, and with its namespaces. */
  own: string;
  name: string;
  at?: Token;
  params: Hole[];
  words: Token[];
  there: There;
  made: Map<string, Struct>;
  /** `using Four = Ring<T, 4>`: only a name for another type. */
  alias?: boolean;
  /** Its functions that stand outside of it. */
  later: { params: Hole[]; words: Token[] }[];
}
/** What a template leaves open. */
interface Hole {
  name: string;
  /** The type of a number. Undefined: it stands for a type. */
  value?: Num;
  init?: Token[];
  /** `typename... Args`: any number of them. It is the last one. */
  pack?: boolean;
}
/** The names that count at a place because of what stands around it. */
interface There {
  spaces: string[];
  bound: ReadonlyMap<string, Type>;
  given: ReadonlyMap<string, { value: number; type: Num }>;
}

/** Words that change nothing here. */
const IGNORED = new Set(['volatile', 'inline', 'register', 'mutable', 'PROGMEM', 'U8X8_PROGMEM', 'IRAM_ATTR', 'ICACHE_RAM_ATTR', 'DRAM_ATTR', 'ARDUINO_ISR_ATTR', 'RTC_DATA_ATTR', 'RTC_NOINIT_ATTR', 'RTC_FAST_ATTR', 'RTC_SLOW_ATTR', 'WORD_ALIGNED_ATTR', 'DMA_ATTR', 'ISR_ATTR', 'EEMEM', 'explicit', 'noexcept', 'override', 'final', 'typename']);
/** The name of the function it stands in, for messages. */
const OWN_NAME = /^__(func__|FUNCTION__|PRETTY_FUNCTION__)$/;
const NOT_YET = new Set(['try', 'throw', 'decltype', 'concept', 'co_await']);
/** Functions of a library that a program may write anew, as ESP-IDF allows it. */
const WEAK = new Set(['sntp_sync_time']);
const WORDS = new Set(['if', 'else', 'while', 'do', 'for', 'switch', 'case', 'default', 'break', 'continue', 'return', 'struct', 'class', 'enum', 'typedef', 'using', 'sizeof', 'new', 'delete', 'this', 'true', 'false', 'nullptr', 'NULL', 'const', 'constexpr', 'static', 'extern', 'unsigned', 'signed', 'public', 'private', 'protected', 'template', 'typename', 'namespace', 'virtual', 'operator', 'union', 'friend', 'asm', 'dynamic_cast', ...NOT_YET]);
const RANK: Record<string, number> = { '||': 3, '&&': 4, '|': 5, '^': 6, '&': 7, '==': 8, '!=': 8, '<': 9, '>': 9, '<=': 9, '>=': 9, '<<': 10, '>>': 10, '+': 11, '-': 11, '*': 12, '/': 12, '%': 12 };
const ASSIGN = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=']);
/** Functions of libraries that take values between < and >. */
const POINTED = new Set(['addLeds']);
/** Functions of libraries that take a type between < and >: `doc["a"].is<int>()` is `is_int()` here, `as<int>()` a change of type. */
const TYPED = new Set(['as', 'is', 'to', 'add', 'createNestedArray']);
/** What `std::` only puts another name on. */
const STANDARD = new Set(['min', 'max', 'abs', 'fabs', 'round', 'floor', 'ceil', 'trunc', 'pow', 'sqrt', 'exp', 'log', 'log10', 'sin', 'cos', 'tan', 'atan', 'atan2', 'fmod', 'isnan', 'isinf', 'move', 'strlen', 'strcmp', 'memcpy', 'memset', 'forward', 'strncmp', 'strcpy', 'strncpy', 'strcat', 'strchr', 'strstr', 'atoi', 'atol', 'atof', 'rand', 'srand', 'printf', 'sprintf', 'snprintf', 'sscanf', 'toupper', 'tolower', 'isdigit', 'isalpha', 'isalnum', 'isspace', 'isupper', 'islower', 'qsort', 'bsearch', 'malloc', 'free', 'hypot', 'cbrt', 'asin', 'acos', 'tanh']);

/** The square brackets of a lambda: what it takes along from the function around it. */
export interface Taking {
  /** `&`: everything it uses, as it is. `=`: a copy of everything it uses. */
  all?: '&' | '=';
  /** By name. True: the variable itself, false: a copy. */
  names: Map<string, boolean>;
  /** The object whose method it stands in. */
  self: boolean;
  /** Its copies may change. */
  mutable: boolean;
}
export const takings = new WeakMap<Fn, Taking>();
/** Names of types that nothing else can ever have. */
const BUILT_IN = new Set(['void', 'bool', 'char', 'short', 'int', 'long', 'float', 'double', 'auto', 'wchar_t']);
/** Classes made from one template. More of them mean that it makes itself again and again. */
const MOST = 500;

/** Reads the words of a program. `libs` are the classes that its libraries bring, `before` is what they bring in C++, `homes` says which library has which name. `strange`: names that the program itself does not know, and what it has in their place. */
export function parse(lexed: Lexed | Joined, sizes: Sizes, libs: Iterable<string>, before?: Lexed, homes: Map<string, Home[]> = new Map(), bases: ReadonlySet<string> = new Set(), strange: Record<string, Text> = {}): Program {
  const { units, names: fileNames, foreign } = 'units' in lexed ? lexed : { units: [], names: [''], foreign: Infinity };
  /** Several units: what one of them has for itself gets its number in front, `@1::speed`. */
  const split = units.length > 1;
  let tokens = before ? [...before.tokens.slice(0, -1).map((t) => ({ ...t, line: 0 })), ...lexed.tokens] : lexed.tokens;
  const types = basicTypes(sizes);
  for (const name of libs) types.set(name, { k: 'lib', name } satisfies Lib);
  const all = tokens;
  const INT = types.get('int') as Num;
  const program: Program = { functions: [], structs: [], globals: [], names: new Map(), types, warnings: [], templates: new Map(), opened: [], brought: new Map(), operators: new Set(), homes, units, fileNames, externs: new Map(), promised: new Map(), plain: new Set(), headers: new Map() };
  /** What is known about the variables so far, for sizes of lists. */
  /** `room`: the length of a list whose length is only known when the program is there. */
  const scopes: Map<string, { type: Type; value?: number; room?: Expr }>[] = [new Map()];
  /** While a variable inside of a function is read: its list may be as long as the program works out. */
  let open: { room?: Expr } | undefined;
  let i = 0;
  let inside: Fn | undefined;
  let nameless = 0;
  /** The namespaces around, from the outside in. */
  let spaces: string[] = [];
  /** The classes around, from the outside in. */
  let owners: Struct[] = [];
  /** Who may use what is described now: `private:` */
  let veil: Veil['how'] | undefined;
  const allSpaces = new Set<string>(['std']);
  /** What the holes of a template are filled with. */
  let bound: ReadonlyMap<string, Type> = new Map();
  let given: ReadonlyMap<string, { value: number; type: Num }> = new Map();
  /** Numbers that stay open while only the types of a template are read. */
  let gaps: ReadonlySet<string> = new Set();
  const shapes = new Map<string, Shape>();
  /** Functions named in advance, for their default values. */
  const { promised } = program;
  /** So deep in a namespace without a name, whose things are only for this unit, and in `extern "C"`. */
  let [closed, plainC] = [0, 0];
  /** What is there only once in the whole program. In a header that two units include, it is there twice. */
  const strong: { at: Token; name: string; what: 'function' | 'variable' }[] = [];
  /** Where the classes are described. */
  const described = new Map<Struct, Token>();

  /** The full names that a name can stand for, the nearest first. */
  const ways = function* (name: string): Iterable<string> {
    const t = cur();
    const own = split && t.line ? `@${t.unit ?? 0}::` : '';
    const open = around();
    for (let k = owners.length; k > 0; k--) for (const c of line(owners[k - 1]!)) yield `${c.name}::${name}`;
    for (let k = open.length; k >= 0; k--) {
      const long = [...open.slice(0, k), name].join('::');
      if (own) yield own + long;
      if (own && program.headers.size) for (const f of program.headers.get(long) ?? []) if (units[t.unit ?? 0]!.files.has(f)) yield `@h${f}::${long}`;
      yield long;
    }
    for (const s of program.opened) if (sees(`using ${s}`)) yield `${s}::${name}`;
    const far = sees(`using ${name}`) ? program.brought.get(name) : undefined;
    if (far) yield far;
  };
  /** The namespaces around, without the number of the unit. */
  const around = (): string[] => (spaces[0]?.startsWith('@') ? spaces.slice(1) : spaces);
  /** Does the unit that is being read know this name? It has to be written in it, or in a header it includes. */
  const sees = (name: string): boolean => {
    const t = cur();
    const list = split && t.line ? homes.get(name) : undefined;
    return !list || list.some((h) => units[t.unit ?? 0]!.files.has(h.file));
  };
  const say = (name: string, at: Token, what: Home['what'], always = false): void => {
    if (!at.line) return;
    const one: Home = { file: fileOf(at.line), unit: at.unit ?? 0, n: at.n ?? 0, line: at.line, ...(what && { what }), ...(always && { always }) };
    const list = homes.get(name);
    if (list) list.push(one);
    else homes.set(name, [one]);
  };
  /** The name of something that only its unit knows. `one`: the same for every unit that includes it. */
  const inner = (name: string, at: Token, yes: boolean, one = true): string => {
    if (!yes || !split || !at.line) return name;
    const file = fileOf(at.line);
    if (!one || !file || ['source', 'sketch'].includes(kindOf(fileNames[file]!))) return `@${at.unit ?? 0}::${name}`;
    const list = program.headers.get(name);
    if (!list) program.headers.set(name, [file]);
    else if (!list.includes(file)) list.push(file);
    return `@h${file}::${name}`;
  };
  /** Types in a .cpp file are for this file alone, whatever others call theirs. */
  const apart_ = (at: Token): boolean => closed > 0 || ((at.unit ?? 0) > 0 && units[at.unit!]!.file === fileOf(at.line));
  const seek = <T>(map: ReadonlyMap<string, T>, name: string): T | undefined => {
    if (!split && !owners.length && !spaces.length && !program.opened.length && !program.brought.size) return map.get(name);
    for (const n of ways(name)) {
      const v = map.get(n);
      if (v !== undefined && sees(n)) return v;
    }
    return undefined;
  };
  /** The same thing is there a second time. */
  const twice = (at: Token, first: Token, name: string, tr: string, en: string): never => {
    const file = fileNames[fileOf(at.line)];
    if (at.line === first.line && at.col === first.col && file) {
      if (kindOf(file) === 'header') return fail(at, `"${file}" iki kez eklendi, bu yüzden "${name}" iki kez var. Dosyanın en üstüne #pragma once yaz.`, `"${file}" was included twice, so "${name}" is there twice. Write #pragma once at the top of the file.`);
      return fail(at, `"${file}" zaten programın bir parçası. #include ile bir kez daha ekleme, onun yerine başlığını (.h) ekle.`, `"${file}" is a part of the program already. Do not #include it once more, include its header (.h).`);
    }
    if (!first.line && at.line) return fail(at, `"${name}" adı bir kütüphanede zaten var. Kendi yazdığına başka bir ad ver.`, `A library already brings the name "${name}". Give yours another name.`);
    const where = nth(at, first, fileNames);
    const other = (at.unit ?? 0) !== (first.unit ?? 0);
    return fail(at, `${tr} İlki ${where.tr}.${other ? ' Yalnız bu dosyada kullanılacaksa başına static yaz, değilse birini sil.' : ''}`, `${en} The first one is ${where.en}.${other ? ' Write static in front if only this file uses it, or delete one of them.' : ''}`);
  };
  const look = (name: string): Type | undefined => {
    const own = bound.get(name) ?? seek(types, name);
    const cut = own ? -1 : name.lastIndexOf('::');
    if (cut < 0) return own;
    // `Lamp::Mode` may come from a class that Lamp is built on.
    const of = look(name.slice(0, cut));
    return of?.k === 'struct' ? within(of, name.slice(cut + 2)) : undefined;
  };
  /** A type that stands in a class. */
  const within = (of: Struct, name: string): Type | undefined => {
    for (const c of line(of)) if (types.has(`${c.name}::${name}`)) return types.get(`${c.name}::${name}`);
    return undefined;
  };
  const full = (name: string): string => [...around(), name].join('::');
  /** The name of a type that is described here. */
  const typeFull = (name: string, at = cur()): string => (owners.length ? `${owners.at(-1)!.name}::${name}` : inner(full(name), at, apart_(at)));
  /** Where a function that is written here looks for names. */
  const space = (of?: Struct): { space?: string } => {
    const name = of ? spaceOf(of) : spaces.join('::');
    return name ? { space: name } : {};
  };

  const cur = () => tokens[i]!;
  const peek = (n = 1) => tokens[Math.min(i + n, tokens.length - 1)]!;
  const is = (text: string, n = 0) => {
    const t = peek(n);
    return t.text === text && t.kind !== 'text' && t.kind !== 'char';
  };
  const take = () => tokens[i++]!;
  const eat = (text: string): boolean => is(text) && !!take();
  const warn = (at: Token, tr: string, en: string) => program.warnings.push({ line: at.line, col: at.col, length: at.length, text: { tr, en } });
  const shown = (t: Token) => (t.kind === 'end' ? '' : t.kind === 'text' ? '"…"' : t.text);

  const want = (text: string): Token => {
    if (is(text)) return take();
    const t = cur();
    if (text === ';') return semicolon();
    return fail(t, t.kind === 'end' ? `Program burada bitiyor ama "${text}" gerekiyor.` : `Burada "${text}" gerekiyor, "${shown(t)}" yazıyor.`, t.kind === 'end' ? `The program ends here, but a "${text}" is needed.` : `A "${text}" is needed here, not "${shown(t)}".`);
  };
  const semicolon = (): Token => {
    if (is(';')) return take();
    const t = cur();
    const last = tokens[i - 1]!;
    if (t.line === last.line && t.kind === 'op' && !'})'.includes(t.text)) fail(t, `Burada "${t.text}" olmaz. Bir işaret eksik ya da fazla.`, `"${t.text}" cannot stand here. A sign is missing or there is one too many.`);
    return fail(t.after!, 'Buranın sonunda noktalı virgül (;) eksik.', 'A semicolon (;) is missing here.');
  };
  const notYet = (t: Token): never => {
    const name = t.text === 'std' ? `std::${tokens[tokens.indexOf(t) + 2]?.text ?? ''}` : t.text;
    return fail(t, `"${name}" gerçek kartta çalışır ama burada henüz çalışmıyor.`, `"${name}" works on a real board but not here yet.`);
  };

  // Constants

  const known = (name: string) => {
    for (let s = scopes.length - 1; s > 0; s--) if (scopes[s]!.has(name)) return scopes[s]!.get(name);
    return seek(scopes[0]!, name);
  };
  const typeOf = (e: Expr): Type | undefined => {
    if (e.k === 'name') return known(e.name)?.type;
    if (e.k === 'index') {
      const t = typeOf(e.of);
      return t?.k === 'array' ? t.of : t?.k === 'ptr' ? t.to : undefined;
    }
    if (e.k === 'unary' && e.op === '*') {
      const t = typeOf(e.of);
      return t?.k === 'array' ? t.of : t?.k === 'ptr' ? t.to : undefined;
    }
    return undefined;
  };
  /** The number an expression always has, if it is known before the program runs. */
  const fold = (e: Expr): number | undefined => {
    if (e.k === 'num') return e.value;
    if (e.k === 'name') return seek(program.names, e.name)?.value ?? known(e.name)?.value;
    if (e.k === 'size') {
      if (e.of?.k === 'text') return e.of.bytes.length + 1;
      const t = e.type ?? (e.of && typeOf(e.of));
      return t && sizeOf(t, sizes);
    }
    if (e.k === 'unary') {
      const v = fold(e.of);
      if (v === undefined) return undefined;
      return e.op === '-' ? -v : e.op === '+' ? v : e.op === '~' ? ~v : e.op === '!' ? Number(!v) : undefined;
    }
    if (e.k === 'cast' && e.args.length === 1 && isNum(e.to)) {
      const v = fold(e.args[0]!);
      return v === undefined || e.to.float ? v : Math.trunc(v);
    }
    if (e.k === 'choose') {
      const v = fold(e.test);
      return v === undefined ? undefined : fold(v ? e.yes : e.no);
    }
    if (e.k === 'call' && e.of.k === 'name') return worked(e.of.name, e.args);
    if (e.k !== 'binary') return undefined;
    const [a, b] = [fold(e.a), fold(e.b)];
    if (a === undefined || b === undefined) return undefined;
    const real = (x: Expr): boolean => (x.k === 'num' ? !!x.type.float : x.k === 'binary' ? real(x.a) || real(x.b) : x.k === 'unary' ? real(x.of) : false);
    switch (e.op) {
      case '+': return a + b;
      case '-': return a - b;
      case '*': return a * b;
      case '/': return b === 0 ? undefined : real(e) ? a / b : Math.trunc(a / b);
      case '%': return b === 0 ? undefined : a % b;
      case '<<': return a << b;
      case '>>': return a >> b;
      case '&': return a & b;
      case '|': return a | b;
      case '^': return a ^ b;
      case '==': return Number(a === b);
      case '!=': return Number(a !== b);
      case '<': return Number(a < b);
      case '>': return Number(a > b);
      case '<=': return Number(a <= b);
      case '>=': return Number(a >= b);
      case '&&': return Number(a && b ? 1 : 0);
      case '||': return Number(a || b ? 1 : 0);
    }
    return undefined;
  };

  /** `int list[square(3)]`: what a function of one line gives. */
  const worked = (name: string, args: readonly Expr[]): number | undefined => {
    const fn = program.functions.find((f) => f.params.length === args.length && [...ways(name)].includes(f.name));
    const [line, more] = fn?.body?.k === 'block' ? fn.body.list : [];
    const values = args.map(fold);
    if (!fn || more || line?.k !== 'return' || !line.e || values.includes(undefined) || scopes.length > 200) return undefined;
    scopes.push(new Map(fn.params.map((p, k) => [p.name, { type: p.type, value: values[k]! }])));
    const value = fold(line.e);
    scopes.pop();
    return value;
  };

  // Types

  /** `MFRC522::MIFARE_Key`: the name before `::` only says where the type comes from. `Robot::Robot(` is no type. */
  const scoped = (n = 0): boolean => peek(n).kind === 'name' && is('::', n + 1) && !!look(peek(n + 2).text) && !is('(', n + 3);

  /** The place of the `>` that closes the `<` here. 0: it is no such bracket. */
  const closing = (n: number): number => {
    for (let k = n, depth = 0; ; k++) {
      const t = peek(k);
      if (t.kind === 'end' || (t.kind === 'op' && [';', '{', '}'].includes(t.text))) return 0;
      if (t.kind !== 'op') continue;
      if (t.text === '<') depth++;
      if (t.text === '>') depth--;
      if (t.text === '>>') depth -= 2;
      if (depth <= 0) return k;
    }
  };

  /** Names of types that stand inside of class templates. */
  const kinds = new Set<string>();
  /** The type whose name starts here: `Lamp`, `motor::Speed`, `Ring<int, 8>`. `count`: so many words belong to it. */
  const typeAt = (n = 0): { count: number; type?: Type; shape?: Shape } | undefined => {
    if (peek(n).kind !== 'name') return undefined;
    let found: { count: number; type?: Type; shape?: Shape } | undefined;
    for (let [k, name] = [n, '']; ; k += 2) {
      name += peek(k).text;
      const shape = shapes.size && is('<', k + 1) ? seek(shapes, name) : undefined;
      let end = shape && closing(k + 1);
      if (shape && end) {
        // `std::vector<int>::iterator`
        while (is('::', end + 1) && kinds.has(peek(end + 2).text) && !is('(', end + 3)) end += 2;
        return { count: end - n + 1, shape };
      }
      const type = look(name);
      // `uint8_t byte = 0;` hides the type with this name.
      if (type && k === n && !/^[A-Z]/.test(name) && scopes.some((s) => s.has(name))) return undefined;
      if (type) found = { count: k - n + 1, type };
      if (!is('::', k + 1) || peek(k + 2).kind !== 'name') return found;
      name += '::';
    }
  };
  /** Reads such a name. A class of a template is made here. */
  const typeHere = (found: NonNullable<ReturnType<typeof typeAt>>): Type => {
    if (!found.shape) {
      i += found.count;
      return found.type!;
    }
    while (!is('<')) take();
    let type = instance(found.shape, angles(found.shape.params));
    // `Ring<int>::Node`
    for (let next: Type | undefined; type.k === 'struct' && is('::') && (next = within(type, peek().text)); type = next) i += 2;
    return type;
  };

  const typeStart = (n = 0): boolean => {
    const t = peek(n);
    if (t.kind !== 'name') return false;
    const own = typeAt(n);
    if ((!own || is('::', n + own.count)) && scoped(n)) return typeStart(n + 2);
    if (t.text === 'std' && is('::', n + 1) && is('function', n + 2)) return is('<', n + 3);
    if (['const', 'constexpr', 'static', 'unsigned', 'signed', 'struct', 'enum', 'class', 'extern', 'union'].includes(t.text) || IGNORED.has(t.text)) return true;
    if (!own) return false;
    const end = n + own.count;
    // `void (*done)(int)`
    if (is('(', end) && is('*', end + 1)) return (peek(end + 2).kind === 'name' && (is(')', end + 3) || is('[', end + 3))) || is(')', end + 2);
    if (is('(', end) && into(end)) return true;
    // `int (&list)[N]`
    if (is('(', end) && is('&', end + 1) && (is(')', end + 2) ? is('[', end + 3) : is(')', end + 3) && is('[', end + 4))) return true;
    // `int(x)` is a value, `Servo::` belongs to a name.
    return !is('(', end) && !is('::', end) && !is('.', end);
  };

  /** `(Lamp::*what)`: the address of a function of a class. `n`: where its bracket stands. */
  const into = (n = 0): ReturnType<typeof typeAt> => {
    const found = is('(', n) ? typeAt(n + 1) : undefined;
    return found && is('::', n + 1 + found.count) && is('*', n + 2 + found.count) ? found : undefined;
  };
  /** Reads it up to the name. */
  const intoHere = (found: NonNullable<ReturnType<typeof typeAt>>): Struct => {
    const at = take();
    const type = typeHere(found);
    i += 2;
    return type.k === 'struct' ? type : fail(at, `"${typeName(type)}" bir sınıf değil.`, `"${typeName(type)}" is not a class.`);
  };

  // Templates

  /** Reads other words than the ones of the program, with the names that count there. */
  const elsewhere = <T>(words: Token[], there: There, work: () => T): T => {
    const kept = { tokens, i, inside, open, spaces, owners, veil, bound, given, gaps, inner: scopes.splice(1) };
    [tokens, i, inside, open, spaces, owners, veil, bound, given, gaps] = [words, 0, undefined, undefined, [...there.spaces], [], undefined, there.bound, there.given, new Set()];
    const out = work();
    ({ tokens, i, inside, open, spaces, owners, veil, bound, given, gaps } = kept);
    scopes.length = 1;
    scopes.push(...kept.inner);
    return out;
  };
  const here = (): There => ({ spaces: [...spaces], bound, given });
  /** The same place with the holes of a template filled in. */
  const filled = (there: There, params: readonly Hole[], args: readonly Arg[]): There => {
    const [types_, numbers] = [new Map(there.bound), new Map(there.given)];
    const fill = (name: string, a: Arg, value: Num | undefined) => {
      if (typeof a !== 'number') types_.set(name, a);
      else numbers.set(name, { value: a, type: value! });
    };
    params.forEach((p, n) => {
      if (p.pack) args.slice(n).forEach((a, k) => fill(`${p.name}#${k + 1}`, a, p.value));
      else fill(p.name, args[n]!, p.value);
    });
    return { spaces: there.spaces, bound: types_, given: numbers };
  };
  /** The words of a template with its pack written out for so many types or numbers. */
  const unpacked = (words: Token[], params: readonly Hole[], count: number): Token[] => {
    const last = params.at(-1);
    return last?.pack ? spread(words, new Map<string, Pack>([[last.name, { size: count - params.length + 1, types: !last.value }]])) : words;
  };
  /** The words from one place to another, as a program of their own. */
  const cut = (from: number, to: number): Token[] => {
    const last = tokens[to - 1] ?? tokens[from]!;
    return [...tokens.slice(from, to), { kind: 'end', text: '', line: last.line, col: last.col, length: 1, after: last }];
  };
  /** `Ring<Ring<int>>`: the two signs at the end close one bracket each. */
  const closeAngle = (): void => {
    apart();
    want('>');
  };
  const apart = (): void => {
    if (!is('>>')) return;
    const t = cur();
    tokens.splice(i, 1, { ...t, text: '>', length: 1 }, { ...t, text: '>', length: 1, col: t.col + 1 });
  };
  const angles = (params: readonly Hole[]): Arg[] => {
    const at = want('<');
    const args: Arg[] = [];
    while (!is('>') && !is('>>')) {
      if (args.length) want(',');
      const p = params[args.length] ?? (params.at(-1)?.pack ? params.at(-1) : undefined);
      if (!p) return fail(at, `Burada en çok ${params.length} değer olur.`, `No more than ${params.length} value${params.length === 1 ? '' : 's'} fit${params.length === 1 ? 's' : ''} here.`);
      if (!p.value) {
        const type = stars(base().type);
        args.push(is('(') ? { k: 'fn', ret: type, params: paramList().map((x) => x.type) } : type);
        continue;
      }
      const e = binary(RANK['>>']!);
      const v = fold(e);
      if (v === undefined && e.k === 'name' && gaps.has(e.name)) args.push({ k: 'hole', name: e.name });
      else if (v === undefined) return fail(e.at, `"${p.name}" için önceden belli bir sayı gerekiyor.`, `"${p.name}" needs a number that is known in advance.`);
      else args.push(p.value.name === 'bool' ? Number(!!v) : v);
    }
    closeAngle();
    return args;
  };
  /** Adds the default values of what is missing. Undefined: one has none. */
  const complete = (params: readonly Hole[], args: readonly (Arg | undefined)[], there: There): Arg[] | undefined => {
    const out: Arg[] = [];
    for (const [n, p] of params.entries()) {
      if (p.pack) return [...out, ...args.slice(n).filter((a) => a !== undefined)];
      const a = args[n];
      if (a !== undefined) out.push(a);
      else if (!p.init) return undefined;
      else out.push(elsewhere(p.init, filled(there, params.slice(0, n), out), () => (p.value ? (fold(expression()) ?? 0) : stars(base().type))));
    }
    return out;
  };
  const argName = (a: Arg): string => (typeof a === 'number' ? String(a) : typeName(a));
  /** The class that a template gives for these types. */
  const instance = (shape: Shape, some: Arg[]): Type => {
    if (some.some((a) => typeof a !== 'number' && a.k === 'hole')) return { k: 'hole', name: `${shape.own}<${some.map(argName).join(', ')}>`, of: shape, args: some };
    const at = tokens[i - 1]!;
    const args = complete(shape.params, some, shape.there);
    if (!args) return fail(at, `"${shape.own}" ${shape.params.length} değer ister: ${shape.own}<${shape.params.map((p) => p.name).join(', ')}>`, `"${shape.own}" needs ${shape.params.length} values: ${shape.own}<${shape.params.map((p) => p.name).join(', ')}>`);
    if (shape.alias) return elsewhere(unpacked(shape.words, shape.params, args.length), filled(shape.there, shape.params, args), () => stars(base().type));
    const key = args.map(argName).join(', ');
    const old = shape.made.get(key);
    if (old) return old;
    if (shape.made.size > MOST) return fail(at, `"${shape.own}" kendini durmadan yeniden kuruyor.`, `"${shape.own}" makes itself again and again.`);
    if (!shape.words.length) return fail(at, `"${shape.own}" henüz tanımlanmadı.`, `"${shape.own}" is not described yet.`);
    const me: Struct = { k: 'struct', name: `${shape.name}<${key}>`, fields: [], methods: [], makers: [], made: { from: shape, args } };
    shape.made.set(key, me);
    const there = filled(shape.there, shape.params, args);
    elsewhere(unpacked(shape.words, shape.params, args.length), { ...there, bound: new Map([...there.bound, [shape.own, me]]) }, () => struct(me));
    for (const l of shape.later) bring(shape, me, l);
    return me;
  };
  /** A function of the class that stands outside of it, for one of the classes that were made. */
  const bring = (shape: Shape, me: Struct, { params, words }: Shape['later'][number]): void => {
    elsewhere(unpacked(words, params, me.made!.args.length), filled(shape.there, params, me.made!.args), outside);
  };

  /** From behind the word `template` on. `of`: it stands in a class. */
  const template = (of?: Struct): void => {
    const start = take();
    want('<');
    const params: Hole[] = [];
    while (!is('>')) {
      if (params.length) want(',');
      let value: Num | undefined;
      if (is('typename') || is('class')) take();
      else {
        const { type } = base();
        if (!isNum(type)) return fail(start, 'Bir şablonun değeri tam sayı ya da tür olur.', 'What a template takes is a type or a whole number.');
        value = type;
      }
      const pack = eat('...');
      const name = cur().kind === 'name' ? take().text : ` ${params.length}`;
      if (pack && !is('>')) return fail(cur(), `"${name}" burada en sonda durmalı.`, `"${name}" has to be the last one here.`);
      let init: Token[] | undefined;
      if (eat('=')) {
        const from = i;
        for (let depth = 0; depth > 0 || !(is(',') || is('>') || is('>>')); take()) {
          if (cur().kind === 'end') return fail(start, 'Bu şablonun ">" işareti eksik.', 'The ">" of this template is missing.');
          if (is('<') || is('(')) depth++;
          apart();
          if (is('>') || is(')')) depth--;
        }
        init = cut(from, i);
      }
      params.push({ name, ...(value && { value }), ...(init && { init }), ...(pack && { pack }) });
    }
    take();
    while (IGNORED.has(cur().text)) take();
    if (is('template')) notYet(cur());
    if (is('using')) {
      take();
      const own = nameToken(['bir tür', 'type']).text;
      want('=');
      const from = i;
      while (!is(';')) if (take().kind === 'end') semicolon();
      const name = typeFull(own, start);
      say(name, start, 'type');
      shapes.set(name, { own, name, params, words: cut(from, i), there: here(), made: new Map(), later: [], alias: true });
      return void semicolon();
    }
    if (is('struct') || is('class') || is('union')) return classTemplate(params);
    functionTemplate(params, of);
  };
  const classTemplate = (params: Hole[]): void => {
    const begin = i;
    take();
    const at = nameToken(['bir sınıf', 'class']);
    const own = at.text;
    const name = typeFull(own, at);
    let shape = shapes.get(name);
    if (!params.length && shape && is('<')) {
      // `template <> class Box<bool> { … }`: what this one looks like.
      const from = i;
      const args = angles(shape.params);
      const key = args.map(argName).join(', ');
      tokens.splice(from, i - from);
      i = begin;
      const me: Struct = { k: 'struct', name: `${name}<${key}>`, fields: [], methods: [], makers: [], made: { from: shape, args } };
      shape.made.set(key, me);
      const kept = bound;
      bound = new Map([...bound, [own, me]]);
      struct(me);
      bound = kept;
      return void semicolon();
    }
    if (is('<')) return fail(cur(), 'Bir şablonun yalnız bazı türler için başka yazılması burada henüz çalışmıyor.', 'Writing a template anew for some of its types only does not work here yet.');
    say(name, at, 'type');
    if (shape?.words.length) twice(at, shape.at!, own, `"${own}" şablonu iki kez yazılmış.`, `The template "${own}" is written twice.`);
    if (!shape) shapes.set(name, (shape = { own, name, params, words: [], there: here(), made: new Map(), later: [] }));
    shape.at = at;
    if (eat(';')) return;
    shape.params = params.map((p, n) => (p.init || !shape.params[n]?.init ? p : { ...p, init: shape.params[n].init }));
    while (!is('{')) if (take().kind === 'end') return fail(tokens[begin]!, 'Bu sınıfın "{" işareti eksik.', 'The "{" of this class is missing.');
    skipBlock();
    shape.words = cut(begin, i);
    shape.words.forEach((t, n, all) => {
      if (n > 2 && ((t.text === '=' && all[n - 2]!.text === 'using') || ['struct', 'class', 'enum', 'union'].includes(all[n - 2]!.text) && t.text === '{')) kinds.add(all[n - 1]!.text);
      if (t.text === 'typedef') kinds.add(all[all.findIndex((x, m) => m > n && x.text === ';') - 1]!.text);
    });
    semicolon();
  };
  /** Something of a class template that stands outside of the class. */
  const later = (shape: Shape, params: Hole[], words: Token[]): void => {
    const one = { params, words };
    shape.later.push(one);
    for (const me of shape.made.values()) bring(shape, me, one);
  };
  const functionTemplate = (params: Hole[], of?: Struct): void => {
    const begin = i;
    // The name stands in front of the first bracket that is not inside of < >.
    let [at, bracket] = [-1, 0];
    let shape: Shape | undefined;
    for (let k = 0; ; k++) {
      const t = peek(k);
      if (shape && (is(';', k) || is('=', k) || is('{', k))) {
        // `template <typename T> int Ring<T>::made = 0;`
        while (!is(';')) if (take().kind === 'end') semicolon();
        take();
        return later(shape, params, cut(begin, i));
      }
      if (t.kind === 'end' || is(';', k) || is('{', k)) return fail(tokens[begin]!, 'Şablondan sonra bir sınıf ya da fonksiyon gelir.', 'A class or a function follows after a template.');
      if (is('operator', k)) {
        at = k;
        bracket = is('(', k + 1) ? k + 3 : is('[', k + 1) ? k + 3 : k + 2;
        break;
      }
      if (is('(', k)) {
        [at, bracket] = [k - 1, k];
        break;
      }
      const end = is('<', k + 1) ? closing(k + 1) : 0;
      if (!end) continue;
      const found = t.kind === 'name' ? seek(shapes, t.text) : undefined;
      if (found && is('::', end + 1)) shape = found;
      if (!params.length && is('(', end + 1)) {
        // `template <> void show<bool>(bool v)`: one more function with this name.
        tokens.splice(begin + k + 1, end - k);
        return of ? undefined : outside();
      }
      k = end;
    }
    i = begin + bracket;
    skipBrackets();
    while (!is('{') && !is(';')) if (take().kind === 'end') return fail(tokens[begin]!, 'Bu fonksiyonun "{" işareti eksik.', 'The "{" of this function is missing.');
    // Only its name so far. The whole comes later.
    if (eat(';')) return;
    skipBlock();
    const words = cut(begin, i);
    if (shape) return later(shape, params, words);
    const there = here();
    const isOperator = words[at]!.text === 'operator';
    const own = isOperator ? `operator${words[at + 1]!.text}${words[at + 1]!.text === '(' ? ')' : words[at + 1]!.text === '[' ? ']' : ''}` : words[at]!.text;
    if (isOperator) program.operators.add(own.slice(8));
    const maker = !!of && own === ownName(of) && words.slice(0, at).every((t) => IGNORED.has(t.text));
    const made = new Map<string, Fn>();
    let types_: ReturnType<Template['shape']> | undefined;
    const rest = params.at(-1)?.pack ? params.at(-1)! : undefined;
    /** Its last value stands for any number: `Args... args)`. */
    const many = (): boolean => {
      let k = bracket;
      for (let depth = 0; ; k++) if (words[k]!.kind === 'op' && '()'.includes(words[k]!.text) && (depth += words[k]!.text === '(' ? 1 : -1) === 0) break;
      const dots = words[k - 1]!.kind === 'name' ? k - 2 : k - 1;
      return !!rest && words[dots]!.text === '...' && !['(', ','].includes(words[dots - 1]!.text);
    };
    const long = of ? own : inner(full(own), words[at]!, apart_(words[at]!));
    if (!of) say(long, words[at]!, 'function');
    const one: Template = {
      name: long,
      ...(maker && { maker }),
      params: params.map((p) => ({ name: p.name, value: !!p.value, ...(p.pack && { pack: true }) })),
      shape: () =>
        (types_ ??= elsewhere(rest ? spread(words, new Map([[rest.name, { size: 1, types: !rest.value }]]), true) : words, { ...there, bound: new Map([...there.bound, ...params.filter((p) => !p.value).map((p): [string, Type] => [p.name, { k: 'hole', name: p.name }])]) }, () => {
          gaps = new Set(params.filter((p) => p.value).map((p) => p.name));
          i = tokens.indexOf(words[bracket]!);
          const list = paramList();
          return { types: list.map((p) => p.type), least: list.findIndex((p) => p.init), pack: many() };
        })),
      make: (args, more = []) => {
        const all = complete(params, [...params.filter((p) => !p.pack).map((p) => args.get(p.name)), ...more], there);
        if (!all) return undefined;
        const key = all.map(argName).join(', ');
        let fn = made.get(key);
        if (fn) return fn;
        if (made.size > MOST) return fail(words[at]!, `"${own}" kendini durmadan yeniden kuruyor.`, `"${own}" makes itself again and again.`);
        return elsewhere(unpacked(words, params, all.length), filled(there, params, all), () => {
          const { type, isStatic } = maker ? { type: VOID, isStatic: false } : base();
          const ret = stars(type);
          i = tokens.indexOf(words[bracket]!);
          const place = words[at]!;
          fn = functionHead(maker ? of.name : `${own}<${key}>`, place, ret, isStatic ? undefined : of);
          if (maker) fn.role = 'maker';
          if (of && isStatic) fn.within = of;
          // It may call itself.
          made.set(key, fn);
          return functionTail(fn);
        });
      },
    };
    if (of) (of.templates ??= []).push(one);
    else {
      const list = program.templates.get(one.name);
      if (list) list.push(one);
      else program.templates.set(one.name, [one]);
    }
  };
  /** Goes over everything between { and }. */
  const skipBlock = (): void => {
    const at = cur();
    for (let depth = 0; ; ) {
      const t = take();
      if (t.kind === 'end') return fail(at, 'Bu "{" kapanmıyor.', 'This "{" is never closed.');
      if (t.kind !== 'op') continue;
      if (t.text === '{') depth++;
      if (t.text === '}' && --depth === 0) return;
    }
  };

  /** What stands before the names: `const unsigned long`. */
  /** `uint8_t final;`: a word that means nothing here can still be the name of something. */
  const named = (): boolean => [';', ',', '=', '['].some((s) => is(s, 1));

  const base = (): { type: Type; isStatic: boolean; isConst: boolean; isExtern: boolean } => {
    let [isStatic, isConst, isExtern, sign] = [false, false, false, undefined as Token | undefined];
    let type: Type | undefined;
    let own: ReturnType<typeof typeAt>;
    const words: string[] = [];
    for (;;) {
      const t = cur();
      if (t.kind !== 'name') break;
      if (NOT_YET.has(t.text)) notYet(t);
      if (t.text === '__attribute__') {
        if (tight() && type?.k === 'struct') type.packed = true;
      } else if (IGNORED.has(t.text) && !(type && named())) take();
      else if (t.text === 'const' || t.text === 'constexpr') isConst = !!take();
      else if (t.text === 'static') isStatic = !!take();
      else if (t.text === 'extern') isExtern = !!take();
      else if (t.text === 'unsigned' || t.text === 'signed') sign = take();
      else if (t.text === 'struct' || t.text === 'class' || t.text === 'union') {
        if (type) break;
        type = struct();
      } else if (t.text === 'enum') {
        if (type) break;
        type = enumeration();
      } else if (!type && ['short', 'long', 'int', 'char', 'double'].includes(t.text) && !(words.includes('int') && t.text === 'int')) words.push(take().text);
      else if (!type && !words.length && !sign && t.text === 'std' && is('::', 1) && is('function', 2)) {
        // `std::function<void(int)>` holds a function like `void (*)(int)`.
        i += 4;
        const ret = stars(base().type);
        type = { k: 'fn', ret, params: paramList().map((p) => p.type) };
        closeAngle();
      } else if (!type && !words.length && !sign && (own = typeAt()) && !is('::', own.count)) {
        type = typeHere(own);
        // `StaticJsonDocument<200>`: the size does not matter here.
        if (type.k === 'lib' && is('<')) {
          const end = closing(0);
          if (!end) fail(t, `"${t.text}<" kapanmıyor: ">" eksik.`, `"${t.text}<" is never closed: a ">" is missing.`);
          i += end + 1;
        }
      } else if (!type && !words.length && !sign && scoped()) {
        take();
        take();
      } else break;
    }
    if (words.length || sign) {
      const long = words.filter((w) => w === 'long').length;
      const name = words.includes('char') ? 'char' : words.includes('short') ? 'short' : words.includes('double') ? 'double' : long > 1 ? 'long long' : long ? 'long' : 'int';
      type = types.get(sign ? (sign.text === 'unsigned' ? `unsigned ${name}` : name === 'char' ? 'signed char' : name) : name)!;
    }
    if (!type) {
      const t = cur();
      return fail(t, `Burada bir tür adı gerekiyor (int, float, bool…), "${shown(t)}" yazıyor.`, `The name of a type is needed here (int, float, bool…), not "${shown(t)}".`);
    }
    return { type, isStatic, isConst, isExtern };
  };

  const stars = (type: Type): Type => {
    for (;;) {
      if (eat('*')) type = type.k === 'string' && type.flash ? type : { k: 'ptr', to: type };
      else if (eat('&')) type = { k: 'ref', to: type };
      else if (eat('&&')) type = { k: 'ref', to: type, gone: true };
      else if (is('const') || (IGNORED.has(cur().text) && !named())) take();
      else return type;
    }
  };

  /** `__attribute__((packed))`: the fields of a struct lie without gaps. */
  const tight = (): boolean => {
    const from = i;
    take();
    skipBrackets();
    return tokens.slice(from, i).some((t) => /^(__)?packed(__)?$/.test(t.text));
  };
  const skipBrackets = (): void => {
    for (let depth = 0; ; ) {
      const t = take();
      if (t.kind === 'end') return;
      if (t.text === '(') depth++;
      if (t.text === ')' && --depth === 0) return;
    }
  };

  /** `inside`: a name that only counts in the function that follows. */
  const nameToken = (what: [string, string], inside = scopes.length > 1): Token => {
    const t = cur();
    if (t.kind === 'name' && !WORDS.has(t.text) && !(BUILT_IN.has(t.text) || (types.has(t.text) && !inside && !/^[A-Z]/.test(t.text)))) return take();
    if (t.kind === 'name') return fail(t, `"${t.text}" dilin kendi sözcüğü, ${what[0]} adı olamaz.`, `"${t.text}" is a word of the language and cannot name a ${what[1]}.`);
    return fail(t, `Burada ${what[0]} adı gerekiyor, "${shown(t)}" yazıyor.`, `The name of a ${what[1]} is needed here, not "${shown(t)}".`);
  };

  const dimension = (type: Type, list?: () => number | undefined): Type => {
    if (!is('[')) return type;
    const at = take();
    let n: number | undefined;
    if (is(']')) n = -1;
    else {
      const e = expression();
      n = fold(e);
      if (n === undefined && e.k === 'name' && gaps.has(e.name)) {
        want(']');
        return { k: 'array', of: dimension(type, list), n: 0, hole: e.name };
      }
      if (n === undefined && open && !open.room) {
        open.room = e;
        n = 0;
      }
      if (n === undefined) fail(e.at, 'Listenin boyu önceden belli olmalı: bir sayı ya da "const int" ile verilen bir ad yaz.', 'The length of a list has to be known in advance: write a number or a name declared with "const int".');
      if (n < 0 || !Number.isInteger(n)) fail(e.at, 'Listenin boyu artı bir tam sayı olmalı.', 'The length of a list has to be a positive whole number.');
    }
    want(']');
    const of = dimension(type, list);
    if (of.k === 'void') fail(at, '"void" türünden liste olmaz.', 'There are no lists of type "void".');
    return { k: 'array', of, n };
  };

  /** Fills in the length of `int a[] = {1, 2, 3}`. */
  /** `char title[] = { "Hello" };` says the same as without the brackets. */
  const plain = (type: Type, init: Expr | undefined): Expr | undefined => (type.k === 'array' && init?.k === 'list' && init.items.length === 1 && init.items[0]!.k === 'text' && isNum(type.of) && type.of.size === 1 ? init.items[0] : init);

  const sized = (type: Type, init: Expr | undefined, at: Token): Type => {
    if (type.k !== 'array' || type.n >= 0) return type;
    if (init?.k === 'list') return { ...type, n: init.items.length };
    if (init?.k === 'text') return { ...type, n: init.bytes.length + 1 };
    return fail(at, `"${at.text}" listesinin boyu belli değil. Köşeli parantezin içine kaç öğe olacağını yaz.`, `The length of the list "${at.text}" is unknown. Write the number of items between the square brackets.`);
  };

  /** `free`: a lambda, whose values may be `auto`. `more`: it may end with "..." */
  const paramList = (free = false, more = false): Param[] => {
    want('(');
    const list: Param[] = [];
    if (is('void') && is(')', 1)) take();
    while (!is(')')) {
      if (list.length) want(',');
      if (is('...')) {
        const at = cur();
        if (!more || !list.length) fail(at, 'Kaç değer alacağı belli olmayan bir fonksiyon (…) burada yalnız kendi adıyla ve en az bir belli değerle yazılır: void yaz(const char *kalip, ...)', 'A function that takes any number of values (…) needs a name of its own here and at least one value in front: void say(const char *pattern, ...)');
        take();
        list.push({ name: MORE, type: { k: 'ptr', to: { k: 'void' } }, at });
        break;
      }
      if (!typeStart()) {
        const t = cur();
        if (t.kind === 'name' && peek().kind === 'name') unknownType(t);
        fail(t, `Her değişkenin önüne türü yazılır: (int ${t.kind === 'name' ? t.text : 'sayi'})`, `Every variable needs its type in front: (int ${t.kind === 'name' ? t.text : 'number'})`);
      }
      const at = cur();
      const { type, isConst } = base();
      if (type.k === 'auto' && !free) fail(at, 'Bir fonksiyonun değişkeninde "auto" burada henüz çalışmıyor. Türünü yaz: int', '"auto" for the variable of a function does not work here yet. Write its type: int');
      list.push({ ...param(stars(type)), ...(isConst && { isConst }) });
    }
    want(')');
    return list;
  };
  const param = (type: Type): Param => {
    let at = cur();
    const filledIn = (name: string, t: Type): Param => {
      const init = eat('=') ? single() : undefined;
      return { name, type: t, at, ...(init && { init }) };
    };
    const member = into();
    if (member) {
      const self = intoHere(member);
      at = cur();
      const name = cur().kind === 'name' ? take().text : '';
      want(')');
      const params = paramList().map((p) => p.type);
      if (is('const')) take();
      return filledIn(name, { k: 'fn', ret: type, params, self });
    }
    // `void (*done)(int)`
    if (is('(') && is('*', 1)) {
      take();
      take();
      at = cur();
      const name = cur().kind === 'name' ? take().text : '';
      want(')');
      if (is('[')) return filledIn(name, { k: 'ptr', to: dimension(type) });
      return filledIn(name, { k: 'fn', ret: type, params: paramList().map((p) => p.type) });
    }
    // `int (&list)[N]`: a list with its length
    if (is('(') && is('&', 1)) {
      i += 2;
      at = cur();
      const name = cur().kind === 'name' ? take().text : '';
      want(')');
      return { name, type: { k: 'ref', to: dimension(type) }, at };
    }
    const name = cur().kind === 'name' ? nameToken(['bir değişken', 'variable'], true).text : '';
    const t = dimension(type);
    return filledIn(name, t.k === 'array' ? { k: 'ptr', to: t.of } : t);
  };

  const unknownType = (t: Token): never => {
    if (Object.hasOwn(strange, t.text)) return fail(t, strange[t.text]!.tr, strange[t.text]!.en);
    if (seek(shapes, t.text)) return fail(t, `"${t.text}" bir şablon, türü eksik: ${t.text}<int>`, `"${t.text}" is a template and lacks its type: ${t.text}<int>`);
    const away = types.has(t.text) || shapes.has(t.text) ? missing(program, t.text, t) : undefined;
    if (away) return fail(t, away.tr, away.en);
    const near = [...types.keys()].find((k) => !k.startsWith('@') && (k.toLowerCase() === t.text.toLowerCase() || k.endsWith(`::${t.text}`)));
    if (near) return fail(t, `"${t.text}" bilinmiyor. "${near}" mi demek istedin?`, `"${t.text}" is unknown. Did you mean "${near}"?`);
    return fail(t, `"${t.text}" adında bir tür bilinmiyor. Kütüphanesi en üste #include ile eklenmemiş olabilir.`, `There is no type named "${t.text}". Its library may be missing: add it at the top with #include.`);
  };

  const enumeration = (): Type => {
    take();
    const strict = eat('class') || eat('struct');
    const at = cur();
    const own = at.kind === 'name' ? take().text : `enum ${++nameless}`;
    const name = own.includes(' ') ? own : typeFull(own, at);
    if (eat(':')) base();
    if (!is('{')) {
      const old = look(own);
      return old ?? unknownType(tokens[i - 1]!);
    }
    take();
    const type: Num = { ...INT, own: name };
    if (!own.includes(' ')) types.set(name, type);
    if (!own.includes(' ') && !owners.length && scopes.length === 1) say(name, at, 'type');
    let next = 0;
    while (!is('}')) {
      const t = nameToken(['bir değer', 'value']);
      if (eat('=')) {
        const e = single();
        const v = fold(e);
        if (v === undefined) fail(e.at, 'Buraya bir sayı yazılmalı.', 'A number is needed here.');
        next = v;
      }
      const one = { value: next, type };
      program.names.set(`${name}::${t.text}`, one);
      if (!strict) program.names.set(typeFull(t.text, t), one);
      if (!strict && !owners.length && scopes.length === 1) say(typeFull(t.text, t), t, 'variable');
      next++;
      if (!is('}')) want(',');
    }
    take();
    return type;
  };

  /** `made`: the class of a template, which has its full name already. */
  const struct = (made?: Struct): Type => {
    const { text: word, tight: under } = take();
    const union = word === 'union';
    const kept_ = veil;
    let packed = !!under;
    while (cur().text === '__attribute__') packed = tight() || packed;
    const at = cur();
    // `class Outer::Inner { … }`: announced inside of the other class, described outside of it.
    const far = !made && is('::', 1) ? typeAt() : undefined;
    const outer = far?.type?.k === 'struct' ? far.type : undefined;
    if (outer) i += far!.count;
    const own = outer ? ownName(outer) : at.kind === 'name' ? take().text : '';
    /** It stands outside of everything, where others can see it. */
    const free = !made && !outer && !!own && !owners.length && scopes.length === 1;
    const said = free ? look(own) : undefined;
    // `class Lamp;` in a header, and the class itself in a .cpp file
    const name = made?.name ?? outer?.name ?? (said?.k === 'struct' && !program.structs.includes(said) ? said.name : own ? typeFull(own, at) : `struct ${++nameless}`);
    if (is('final')) take();
    const old = outer ?? (own && !made ? look(own) : undefined);
    const around = owners.length ? { outer: owners.at(-1)! } : {};
    if (!is('{') && !is(':')) {
      if (old) return old;
      // `typedef struct lamp lamp_t;` gives it a second name before it is described, as programs in C do.
      if (is(';') || tokens[i - 3]?.text === 'typedef') {
        // Announced now, described later.
        const early: Struct = { k: 'struct', name, fields: [], methods: [], makers: [], ...around };
        types.set(name, early);
        if (free) say(name, at, 'type');
        return early;
      }
      // `struct lamp *next;`: the address of something that is described later. It stands outside, even when a struct names it first.
      if (own && is('*')) {
        const early: Struct = { k: 'struct', name: full(own), fields: [], methods: [], makers: [] };
        types.set(early.name, early);
        return early;
      }
      return unknownType(at);
    }
    const early = outer ?? types.get(name);
    const me: Struct = made ?? (early?.k === 'struct' && !program.structs.includes(early) ? early : { k: 'struct', name, fields: [], methods: [], makers: [], ...around });
    if (free && early?.k === 'struct' && early !== me && described.get(early)?.line) twice(at, described.get(early)!, own, `"${own}" iki kez yazılmış.`, `"${own}" is written twice.`);
    described.set(me, at);
    if (union) me.union = true;
    if (packed) me.packed = true;
    if (!made) types.set(name, me);
    if (free) say(name, at, 'type');
    if (eat(':')) below(me);
    program.structs.push(me);
    const brace = want('{');
    owners.push(me);
    veil = word === 'class' ? 'private' : undefined;
    // Fixed numbers of the class count for the lengths of its lists.
    scopes.push(new Map());
    while (!is('}')) {
      if (cur().kind === 'end') fail(brace, 'Bu "{" kapanmıyor.', 'This "{" is never closed.');
      const [lists, now, loose] = [[me.fields, me.methods, me.makers, program.globals, program.functions], veil, is('mutable')];
      const before = lists.map((l) => l.length);
      member(me, own);
      type One = { name: string; of?: Struct; loose?: boolean; veil?: Veil };
      const [fields, ...rest] = lists.map((l, k) => l.slice(before[k]) as One[]);
      if (loose) for (const f of fields!) f.loose = true;
      if (now) for (const x of [...fields!, ...rest.flat().filter((f) => f.of === me || f.name.startsWith(`${me.name}::`))]) x.veil ??= { how: now, of: me };
    }
    take();
    scopes.pop();
    owners.pop();
    veil = kept_;
    // The first virtual function brings a field that says what an object is.
    if (me.kind === undefined && (me.ender?.slot || me.methods.some((f) => f.slot))) {
      me.kind = me.from ?? 0;
      me.fields.splice(me.kind, 0, { name: ' kind', type: { k: 'ptr', to: VOID } });
    }
    for (const g of program.globals) if (g.name.startsWith(`${name}::`)) note(g);
    return me;
  };
  /** `class Dog : public Animal` */
  const below = (me: Struct): void => {
    const all: Struct[] = [];
    do {
      while (['public', 'private', 'protected', 'virtual'].includes(cur().text)) take();
      const at = cur();
      const known = at.kind !== 'name' || is('::', 1) || !!typeAt();
      const type = known ? base().type : undefined;
      if (!type) return fail(at, `"${at.text}" adında bir sınıf burada yok. Kendi sınıflarını, Print ve Stream sınıflarını temel alabilirsin; kütüphanelerin öteki sınıfları henüz olmuyor.`, `There is no class "${at.text}" here. You can build on classes of your own, on Print and on Stream; other classes of the libraries do not work for that yet.`);
      if (type.k === 'lib' && bases.has(type.name) && !all.length && !is(',')) {
        // `class LGFX : public lgfx::LGFX_Device`: it has such an object as its first field, and the functions of that one for its own.
        [me.fields, me.from] = [[{ name: CORE_FIELD, type }], 1];
        return;
      }
      if (type.k === 'lib') fail(at, `Bir sınıfı kütüphanenin "${type.name}" sınıfı üzerine kurmak burada henüz çalışmıyor. Print ve Stream olur.`, `Building a class on "${type.name}" of a library does not work here yet. Print and Stream do.`);
      if (type.k !== 'struct') return fail(at, `"${at.text}" bir sınıf değil.`, `"${at.text}" is not a class.`);
      if (!program.structs.includes(type)) fail(at, `"${type.name}" henüz tanımlanmadı.`, `"${type.name}" is not described yet.`);
      all.push(type);
    } while (eat(','));
    const first = all.find((b) => b.fields.some((f) => f.name !== ' kind')) ?? all.find((b) => b.fields.length) ?? all[0]!;
    me.base = first;
    me.fields = [...first.fields];
    me.from = me.fields.length;
    if (first.kind !== undefined) me.kind = first.kind;
    const more = all.filter((b) => b !== first);
    if (!more.length) return;
    if (more.some((b) => b.fields.some((f) => f.name !== ' kind') || (b.kind !== undefined && b.kind !== first.kind))) fail(cur(), 'Alanları olan iki sınıftan birden türetmek burada henüz çalışmıyor.', 'Building a class on two others that both have fields does not work here yet.');
    me.more = more;
  };
  const sameParams = (a: Fn, b: Fn): boolean => a.params.length === b.params.length && a.params.every((p, n) => typeName(p.type) === typeName(b.params[n]!.type));
  /** One thing in a class: a field, a function, a type. */
  const member = (me: Struct, own: string): void => {
    if (eat(';')) return;
    if ((is('public') || is('private') || is('protected')) && is(':', 1)) {
      const how = take().text;
      veil = how === 'public' ? undefined : (how as Veil['how']);
      return void take();
    }
    if (is('template')) {
      const end = is('<', 1) ? closing(1) : 0;
      if (!end || !is('friend', end + 1)) return template(me);
      (me.friends ??= []).push('*');
      while (!is(';')) if (take().kind === 'end') semicolon();
      return void take();
    }
    if (is('static_assert')) return promise();
    if (is('typedef')) return alias();
    if (is('using')) {
      // `using Animal::Animal;`: the constructors of the class below count here too.
      const from = ownerAt(1);
      if (!from) return alias();
      i += from.n;
      const what = is('operator') ? operatorName().text : take().text;
      if (what === ownName(from.owner))
        for (const m of from.owner.makers) me.makers.push({ ...m, of: me, body: { k: 'empty', at: m.at }, starts: [{ name: from.owner.name, args: m.params.map((p) => ({ k: 'name', name: p.name, at: p.at })), at: m.at }] });
      else for (const f of methodsOf(from.owner, what)) if (!me.methods.some((x) => x.name === what && sameParams(x, f))) me.methods.push(f);
      return void semicolon();
    }
    if (is('friend')) {
      take();
      const word = is('class') || is('struct') ? peek() : cur();
      me.friends ??= [];
      if (word !== cur() || is(';', 1)) {
        // `friend class Radio;`
        while (!is(';')) if (take().kind === 'end') semicolon();
        me.friends.push(word.kind === 'name' && tokens[i - 1] === word ? word.text : '*');
        return void take();
      }
      if (is('template')) me.friends.push('*');
      outside(me);
      return;
    }
    let virtual = false;
    while (is('virtual') || (IGNORED.has(cur().text) && !named())) if (take().text === 'virtual') virtual = true;
    const above = line(me).slice(1);
    const take_ = (fn: Fn, twin: object | undefined): void => {
      if (virtual || twin) fn.slot = twin ?? {};
      if (overrides.has(fn) && !twin) fail(fn.at, `"override" yazıyor ama "${me.base?.name ?? own}" sınıfında böyle bir virtual "${fn.name}" yok.`, `It says "override", but "${me.base?.name ?? own}" has no such virtual "${fn.name}".`);
    };
    if (is('~')) {
      take();
      const at = take();
      if (at.text !== own) fail(at, `Burada ~${own} yazmalı.`, `This should be ~${own}.`);
      const fn = functionRest(`~${own}`, at, VOID, me);
      fn.role = 'ender';
      take_(fn, above.find((c) => c.ender?.slot)?.ender!.slot);
      me.ender = fn;
      return;
    }
    if (own && is('constexpr') && is(own, 1) && is('(', 2)) take();
    if (own && is(own) && is('(', 1)) {
      const t = take();
      const fn = functionRest(me.name, t, VOID, me);
      fn.role = 'maker';
      // A copy as usual needs no words.
      if (fn.lacks !== 'usual' || !fn.params.length) me.makers.push(fn);
      return;
    }
    if (is('operator')) {
      const at = take();
      const to = stars(base().type);
      const fn = functionRest(`operator ${typeName(to)}`, at, to, me);
      fn.turns = true;
      program.operators.add(' ');
      me.methods.push(fn);
      return;
    }
    const first = cur();
    const { type, isStatic, isConst } = base();
    if (is(';')) {
      take();
      // `union { struct { byte r, g, b; }; byte all[3]; };`: the fields of a nameless struct count as if they stood here.
      if (type.k === 'struct' && type.name.startsWith('struct ') && ['struct', 'class', 'union'].includes(first.text)) me.fields.push({ name: `#${me.fields.length}`, type });
      return;
    }
    do {
      const whole = stars(type);
      if (is(':')) {
        // `byte : 4;`: nobody uses these bits.
        me.fields.push({ name: ` ${me.fields.length}`, type: bitsOf(whole) });
        continue;
      }
      const d = is('operator') ? { at: operatorName(), type: whole } : declarator(whole);
      if (is('(') && !('isFn' in d && d.isFn)) {
        if (isStatic) {
          const fn = functionRest(`${me.name}::${d.at.text}`, d.at, whole);
          fn.within = me;
          program.functions.push(fn);
          return;
        }
        const fn = functionRest(d.at.text, d.at, whole, me);
        if (fn.lacks === 'usual') return;
        take_(fn, above.flatMap((c) => c.methods).find((f) => f.slot && f.name === fn.name && sameParams(f, fn))?.slot);
        me.methods.push(fn);
        return;
      }
      const part = is(':') ? bitsOf(d.type) : d.type;
      let init: Expr | undefined;
      if (eat('=')) init = value();
      else if (is('{')) init = list();
      // `static const int PINS[];` gets its length where its values are.
      // `uint8_t data[];` at the end of a struct takes up whatever memory was asked for beyond it.
      const rest = part.k === 'array' && part.n < 0 && !init && is(';') && is('}', 1);
      const t = isStatic && !init ? part : rest ? { ...part, n: 0 } : sized(part, init, d.at);
      if (isStatic) {
        const shared: Decl = { name: d.at.text, type: t, at: d.at, ...(init && { init }), isStatic: false, isConst, space: me.name };
        note(shared);
        program.globals.push({ ...shared, name: `${me.name}::${d.at.text}` });
        continue;
      }
      if (me.fields.some((f, n) => n >= (me.from ?? 0) && f.name === d.at.text)) fail(d.at, `"${d.at.text}" bu sınıfta zaten var.`, `"${d.at.text}" is in this class already.`);
      me.fields.push({ name: d.at.text, type: t, ...(init && { init }) });
    } while (eat(','));
    semicolon();
  };
  /** Functions that say "override". */
  const overrides = new Set<Fn>();
  const bitsOf = (type: Type): Type => {
    const at = want(':');
    const bits = fold(choose());
    if (!isWhole(type) || bits === undefined || bits < 0 || bits > type.size * 8) return fail(at, 'İki noktadan sonra bit sayısı gelir ve türe sığmalıdır: byte mod : 3;', 'The number of bits follows after the colon and has to fit into the type: byte mode : 3;');
    return { ...type, bits };
  };
  /** `operator+`, `operator[]` and the like, as one word. */
  const operatorName = (): Token => {
    const at = take();
    const sign = take();
    if (sign.kind !== 'op') return notYet(sign);
    if (sign.text === '(') want(')');
    if (sign.text === '[') want(']');
    const text = sign.text + (sign.text === '(' ? ')' : sign.text === '[' ? ']' : '');
    program.operators.add(text);
    return { ...at, text: `operator${text}` };
  };
  /** `Lamp::` in front of the name of a function. `n`: where that name stands. */
  const ownerAt = (n = 0): { owner: Struct; n: number } | undefined => {
    const found = typeAt(n);
    if (!found || !is('::', n + found.count) || (found.type && found.type.k !== 'struct')) return undefined;
    if (found.type) return { owner: found.type as Struct, n: n + found.count + 1 };
    const [kept, before] = [i, tokens.length];
    i += n;
    const type = typeHere(found);
    // Two signs may have been taken apart.
    const end = i - kept + 1;
    i = kept;
    return type.k === 'struct' && before <= tokens.length ? { owner: type, n: end } : undefined;
  };
  /** `static_assert(sizeof(int) == 2, "…");` */
  const promise = (): void => {
    const at = take();
    want('(');
    const v = fold(single());
    const words = eat(',') && cur().kind === 'text' ? take().bytes! : '';
    want(')');
    semicolon();
    if (v === 0) fail(at, `static_assert tutmuyor${words && `: ${words}`}.`, `This static_assert does not hold${words && `: ${words}`}.`);
  };

  /** A name with what belongs to it: `pins[4]`, `(*done)(int)`. */
  const declarator = (type: Type): { at: Token; type: Type; isFn?: boolean } => {
    const member = into();
    if (member || (is('(') && is('*', 1))) {
      const self = member && intoHere(member);
      if (!self) i += 2;
      const at = nameToken(['bir değişken', 'variable']);
      const outer = dimension(INT);
      want(')');
      // `int (*row)[3]`: the address of a list
      if (!self && is('[')) return { at, type: { k: 'ptr', to: dimension(type) } };
      const fn: Type = { k: 'fn', ret: type, params: paramList().map((p) => p.type), ...(self && { self }) };
      if (self && is('const')) take();
      const wrap = (t: Type): Type => (t.k === 'array' ? { ...t, of: wrap(t.of) } : fn);
      return { at, type: wrap(outer), isFn: true };
    }
    const at = nameToken(['bir değişken', 'variable']);
    const whole = dimension(type);
    // `const byte heart[] PROGMEM = { … }`
    while (IGNORED.has(cur().text)) take();
    return { at, type: whole };
  };

  /** From the bracket of the parameters to the end of a function. */
  const functionRest = (name: string, at: Token, ret: Type, of?: Struct): Fn => functionTail(functionHead(name, at, ret, of));
  const functionHead = (name: string, at: Token, ret: Type, of?: Struct): Fn => ({ name, at, ret, params: paramList(false, true), ...(of && { of }), ...space(of) });
  const functionTail = (fn: Fn): Fn => {
    const { at, of } = fn;
    while (is('const') || is('&') || cur().text === '__attribute__' || IGNORED.has(cur().text)) {
      const word = take().text;
      if (word === '__attribute__') skipBrackets();
      if (word === 'override') overrides.add(fn);
      if (word === 'const') fn.still = true;
    }
    // `auto half(int x) -> float`
    if (is('->') && peek().text === 'decltype') {
      // What it says is what the function gives back anyway.
      i += 2;
      skipBrackets();
      fn.ret = { k: 'auto' };
    } else if (eat('->')) fn.ret = stars(base().type);
    if (eat(':')) {
      fn.starts = [];
      do {
        // `Lamp::Lamp(5)` in the list of Lamp is the same as `Lamp(5)`.
        if (of && is('::', 1) && cur().text === ownName(of) && peek(2).text === ownName(of)) i += 2;
        const t = cur();
        const below_ = of && !of.fields.some((f) => f.name === t.text) ? typeAt() : undefined;
        const kin = below_ ? typeHere(below_) : undefined;
        const name = kin?.k === 'struct' ? kin.name : kin && of && typeName(kin) === typeName(coreOf(of) ?? VOID) ? CORE_FIELD : nameToken(['bir alan', 'field']).text;
        const round = is('(');
        if (!round && !is('{')) want('(');
        take();
        const args: Expr[] = [];
        while (!is(round ? ')' : '}')) {
          if (args.length) want(',');
          args.push(value());
        }
        take();
        fn.starts.push({ name, args, at: t });
      } while (eat(','));
    }
    if (is('=') && ['default', 'delete', '0'].includes(peek().text)) {
      take();
      const how = take().text;
      semicolon();
      fn.lacks = how === '0' ? 'pure' : how === 'delete' ? 'none' : 'usual';
      if (how === 'default') fn.body = { k: 'empty', at };
      return fn;
    }
    if (!is('{')) {
      if (!fn.starts) {
        semicolon();
        return fn;
      }
      want('{');
    }
    const outer = inside;
    inside = fn;
    scopes.push(new Map(fn.params.map((p) => [p.name, { type: p.type }])));
    if (fileOf(cur().line) >= foreign) loosely(fn);
    else fn.body = block();
    scopes.pop();
    inside = outer;
    return fn;
  };
  /** Reads the body of a function of a library. When that fails, only those who call it get to know. */
  const loosely = (fn: Fn): void => {
    const kept = { tokens, i, open, spaces, owners, veil, bound, given, gaps, closed, plainC };
    const [depth, around] = [scopes.length, inside];
    try {
      fn.body = block();
    } catch (e) {
      if (!(e instanceof SketchError)) throw e;
      ({ tokens, i, open, spaces, owners, veil, bound, given, gaps, closed, plainC } = kept);
      scopes.length = depth;
      inside = around;
      fn.body = { k: 'empty', at: cur() };
      fn.broken = e;
      skipBlock();
    }
  };

  // Expressions

  const placeIn = (): number => {
    const e = expression();
    const n = fold(e);
    if (n === undefined || n < 0 || n > 65535 || !Number.isInteger(n)) return fail(e.at, 'Listedeki yer önceden belli olan bir sayı olmalı.', 'The place in the list has to be a number that is known in advance.');
    return n;
  };
  /** `['A'] = 0x77` in a list, as C knows it: the place that the value goes to. `[0 ... 3] = 1` gives it to several. A lambda begins in the same way. */
  const slot = (): readonly [number, number] | undefined => {
    let k = 1;
    while (!is(']', k) && !is(',', k) && peek(k).kind !== 'end') k++;
    if (!is('=', k + 1)) return undefined;
    take();
    const from = placeIn();
    const to = eat('...') ? placeIn() : from;
    want(']');
    want('=');
    return [from, to];
  };
  /** `.flags.up = 1` in a list: a field of a field. All that go into the same one make a list together. */
  const deeper = (items: Expr[], names: (string | undefined)[], at: Token): void => {
    take();
    const name = take().text;
    const old = names.indexOf(name);
    let inner = items[old];
    if (inner?.k !== 'list') {
      names[items.length] = name;
      items.push((inner = { k: 'list', items: [], names: [], at }));
    }
    const fields = (inner.names ??= []);
    if (is('.', 2)) return deeper(inner.items, fields, at);
    take();
    fields[inner.items.length] = take().text;
    want('=');
    inner.items.push(value());
  };
  const list = (): Expr => {
    const at = want('{');
    const items: Expr[] = [];
    const names: (string | undefined)[] = [];
    while (!is('}')) {
      if (items.length) want(',');
      if (is('}')) break;
      // `.x = 5`
      if (is('.') && peek().kind === 'name' && is('=', 2)) {
        names[items.length] = peek().text;
        i += 3;
      } else if (is('.') && peek().kind === 'name' && is('.', 2)) {
        deeper(items, names, at);
        continue;
      }
      const place = is('[') ? slot() : undefined;
      const one = value();
      if (!place || (place[0] === items.length && place[1] === place[0])) items.push(one);
      else {
        // Places that nobody names are 0.
        while (items.length < place[0]) items.push({ k: 'list', items: [], at });
        for (let n = place[0]; n <= place[1]; n++) items[n] = one;
      }
    }
    take();
    return { k: 'list', items, at, ...(names.length && { names }) };
  };
  const value = (): Expr => (is('{') ? list() : single());

  /** Everything, including commas. */
  const expression = (): Expr => {
    let a = single();
    while (is(',')) {
      const at = take();
      a = { k: 'binary', op: ',', a, b: single(), at };
    }
    return a;
  };

  /** Everything up to a comma. */
  const single = (): Expr => {
    const a = choose();
    const t = cur();
    if (t.kind !== 'op' || !ASSIGN.has(t.text)) return a;
    take();
    return { k: 'assign', op: t.text.slice(0, -1), to: a, from: value(), at: t };
  };

  const choose = (): Expr => {
    const test = binary(0);
    if (!is('?')) return test;
    const at = take();
    const yes = single();
    want(':');
    return { k: 'choose', test, yes, no: single(), at };
  };

  const binary = (least: number): Expr => {
    let a = unary();
    for (;;) {
      const t = cur();
      if ((is('.') || is('->')) && is('*', 1)) {
        // `(lamp.*what)()`
        i += 2;
        a = { k: 'bound', of: a, fn: unary(), arrow: t.text === '->', at: t };
        continue;
      }
      const rank = t.kind === 'op' ? RANK[t.text] : undefined;
      if (!rank || rank <= least) return a;
      take();
      const b = binary(rank);
      a = { k: 'binary', op: t.text, a, b, at: t };
    }
  };

  /** `(int (*)(const void*, const void*))compare`: the address of a function as another kind of function. */
  const toCast = (type: Type): Type => {
    if (!is('(') || !is('*', 1) || !is(')', 2)) return type;
    for (let i = 0; i < 3; i++) take();
    return { k: 'fn', ret: type, params: paramList().map((p) => p.type) };
  };

  const unary = (): Expr => {
    const t = cur();
    if (t.kind === 'op') {
      if (['-', '+', '!', '~', '*', '&', '++', '--'].includes(t.text)) {
        take();
        const of = unary();
        if (t.text === '-' && of.k === 'num' && of.value !== 0) return { ...of, value: -of.value, at: t };
        return { k: 'unary', op: t.text, of, at: t };
      }
      if (t.text === '(' && /^(typeof|__typeof__|decltype)$/.test(peek().text) && is('(', 2)) {
        // `(typeof(data))malloc(20)`: the type of something else, which does not run.
        i += 3;
        const like = expression();
        want(')');
        want(')');
        return { k: 'cast', to: { k: 'auto' }, like, args: [unary()], at: t };
      }
      if (t.text === '(' && castAhead()) {
        take();
        const type = toCast(dimension(stars(base().type)));
        want(')');
        if (is('{')) {
          const init = plain(type, list());
          return postfix({ k: 'cast', to: sized(type, init, t), args: [init!], literal: true, at: t });
        }
        return { k: 'cast', to: type, args: [unary()], at: t };
      }
    }
    if (t.text === 'offsetof' && t.kind === 'name' && is('(', 1)) {
      take();
      take();
      let inside: Type = stars(base().type);
      let at = 0;
      want(',');
      do {
        const field = take();
        const place = inside.k === 'struct' ? inside.fields.findIndex((f) => f.name === field.text) : -1;
        if (inside.k !== 'struct' || place < 0) fail(field, `offsetof için böyle bir alan yok: "${field.text}". Önce yapının adı, sonra alanın adı yazılır.`, `There is no such field for offsetof: "${field.text}". First comes the name of the struct, then the name of the field.`);
        at += placed(inside, sizes).spots[place]!.at;
        inside = inside.fields[place]!.type;
      } while (eat('.'));
      want(')');
      return { k: 'num', value: at, type: types.get('size_t') as Num, at: t };
    }
    // The second value only says where the open end begins: that is known here.
    if (t.text === 'va_start' && t.kind === 'name' && is('(', 1)) {
      take();
      take();
      const list = single();
      if (eat(',')) single();
      want(')');
      return { k: 'call', of: { k: 'name', name: t.text, at: t }, args: [list, { k: 'name', name: MORE, at: t }], at: t };
    }
    if (t.text === 'va_arg' && t.kind === 'name' && is('(', 1)) {
      take();
      take();
      const from = single();
      want(',');
      const type = stars(base().type);
      want(')');
      return postfix({ k: 'unary', op: '*', of: { k: 'cast', to: { k: 'ptr', to: type }, args: [{ k: 'call', of: { k: 'name', name: '__va_next', at: t }, args: [from], at: t }], at: t }, at: t });
    }
    if (t.text === 'sizeof' && t.kind === 'name') {
      take();
      if (is('(') && typeAhead(1)) {
        take();
        const type = dimension(stars(base().type));
        want(')');
        return { k: 'size', type, at: t };
      }
      const of = unary();
      const room = of.k === 'name' ? known(of.name)?.room : undefined;
      if (room) return { k: 'binary', op: '*', a: room, b: { k: 'size', of: { k: 'unary', op: '*', of, at: t }, at: t }, at: t };
      return { k: 'size', of, at: t };
    }
    if (t.text === 'new' && t.kind === 'name') {
      take();
      let here: Expr | undefined;
      if (is('(') && !typeAhead(1)) {
        take();
        here = expression();
        want(')');
      }
      const type = stars(base().type);
      if (eat('[')) {
        const n = expression();
        want(']');
        if (eat('(')) want(')');
        return { k: 'make', type, n, args: is('{') ? [list()] : [], at: t };
      }
      return { k: 'make', type, args: is('(') ? callArgs() : is('{') ? [list()] : [], ...(here && { here }), at: t };
    }
    if (t.text === 'delete' && t.kind === 'name') {
      // What nobody uses any more goes by itself here.
      take();
      const all = eat('[');
      if (all) want(']');
      return { k: 'free', of: unary(), all, at: t };
    }
    return postfix(primary());
  };

  /** A type stands here, and nothing but a type up to the bracket. */
  const typeAhead = (n: number): boolean => {
    const word = (k: number): number => (peek(k).kind !== 'name' ? 0 : ['const', 'unsigned', 'signed', 'struct', 'volatile'].includes(peek(k).text) ? 1 : (typeAt(k)?.count ?? 0));
    if (!word(n)) return false;
    for (let k = n; ; ) {
      const u = peek(k);
      const more = word(k);
      if (more) k += more;
      else if (u.kind === 'op' && (u.text === '*' || u.text === '&')) k++;
      else return u.kind === 'op' && (u.text === ')' || (u.text === '[' && k > n) || (u.text === '(' && ['*', ')', '('].every((sign, i) => peek(k + 1 + i).text === sign)));
    }
  };
  const castAhead = () => typeAhead(1);

  const callArgs = (): Expr[] => {
    want('(');
    const args: Expr[] = [];
    while (!is(')')) {
      if (args.length && !eat(',')) {
        const t = cur();
        fail(t.kind === 'op' && t.text !== ';' ? t : t.after!, t.text === ';' || t.kind === 'end' ? 'Kapatan parantez ")" eksik.' : 'Değerlerin arasına virgül (,) konur. Virgül ya da kapatan parantez eksik.', t.text === ';' || t.kind === 'end' ? 'The closing bracket ")" is missing.' : 'Values are separated by commas (,). A comma or a closing bracket is missing.');
      }
      args.push(value());
    }
    take();
    return args;
  };

  const postfix = (e: Expr): Expr => {
    for (;;) {
      const t = cur();
      if (t.kind !== 'op') return e;
      if (t.text === '(') e = { k: 'call', of: e, args: callArgs(), at: e.k === 'member' ? e.at : e.at };
      else if (t.text === '[') {
        take();
        const at = expression();
        want(']');
        e = { k: 'index', of: e, i: at, at: t };
      } else if (t.text === '.' || t.text === '->') {
        if (is('*', 1)) return e;
        take();
        if (eat('~')) {
          // `lamp.~Lamp()`
          base();
          want('(');
          want(')');
          e = { k: 'free', of: e, all: false, here: true, at: t };
          continue;
        }
        const name = cur();
        if (name.kind !== 'name') fail(name, `"${t.text}" işaretinden sonra bir ad gelir.`, `A name follows after "${t.text}".`);
        const word = () => (is('operator') ? operatorName() : take()).text;
        let full = word();
        // `lamp.Switch::on()`: the one of the class below
        while (eat('::')) full += `::${word()}`;
        e = { k: 'member', of: e, name: full, arrow: t.text === '->', at: name };
        if (POINTED.has(name.text) && is('<')) {
          take();
          const extra: Expr[] = [];
          while (!is('>')) {
            if (extra.length) want(',');
            extra.push(binary(RANK['>']!));
          }
          take();
          e = { k: 'call', of: e, args: [...extra, ...callArgs()], at: name };
        } else if (is('<') && is('(', closing(0) + 1) && closing(0) && program.structs.some((c) => c.templates?.some((x) => x.name === name.text))) {
          const { params } = program.structs.flatMap((c) => c.templates ?? []).find((x) => x.name === name.text)!;
          e = { ...e, given: angles(params.map((p) => ({ name: p.name, ...(p.value && { value: INT }), ...(p.pack && { pack: true }) }))) } as Expr;
        } else if (TYPED.has(name.text) && is('<') && typeStart(1)) {
          take();
          const type = stars(base().type);
          want('>');
          const args = callArgs();
          if (name.text === 'as' && type.k !== 'string') e = { k: 'cast', to: type, args: [e.of], at: name };
          else e = { k: 'call', of: { ...e, name: `${name.text}_${plainName(type)}` }, args, at: name };
        }
      } else if (t.text === '++' || t.text === '--') {
        take();
        e = { k: 'post', op: t.text, of: e, at: t };
      } else return e;
    }
  };

  const primary = (): Expr => {
    const t = cur();
    if (t.kind === 'number') {
      take();
      const [value, s] = [t.value!, t.suffix ?? ''];
      if (t.float || (s === 'f' && !/^0x/i.test(t.text))) return { k: 'num', value: s.includes('f') || sizes.double === 4 ? Math.fround(value) : value, type: types.get(s.includes('f') ? 'float' : 'double') as Num, at: t };
      const name = numberType(value, s, /^0[xXbB]?[\da-fA-F]/.test(t.text) && t.text.length > 1);
      return { k: 'num', value, type: types.get(name) as Num, at: t };
    }
    if (t.kind === 'char') {
      take();
      const type = types.get('char') as Num;
      return { k: 'num', value: type.signed && t.value! > 127 ? t.value! - 256 : t.value!, type, at: t };
    }
    if (t.kind === 'text') {
      let bytes = '';
      while (cur().kind === 'text') bytes += take().bytes!;
      return { k: 'text', bytes, at: t };
    }
    if (t.text === '(') {
      take();
      if (is('{')) fail(cur(), 'Parantezin içinde { } ile yazılan satırlar yalnız GCC\'ye özgüdür ve burada yok. Bu satırları bir fonksiyona koy.', 'Lines with { } inside of brackets only exist in GCC and are not here. Put these lines into a function.');
      const e = expression();
      if (!is(')')) fail(cur().after!, 'Kapatan parantez ")" eksik.', 'The closing bracket ")" is missing.');
      take();
      return e;
    }
    // `::delay(5)`: the one outside of all namespaces
    if (t.text === '::' && t.kind === 'op' && peek().kind === 'name') {
      take();
      return primary();
    }
    if (t.text === '[') return lambda();
    if (t.text === '{') return list();
    if (t.kind === 'name') {
      if (NOT_YET.has(t.text)) notYet(t);
      if (t.text === 'true' || t.text === 'false') {
        take();
        return { k: 'num', value: t.text === 'true' ? 1 : 0, type: BOOL, at: t };
      }
      if (t.text === 'nullptr' || t.text === 'NULL') {
        take();
        return { k: 'null', at: t };
      }
      if (t.text === 'this') {
        take();
        return { k: 'this', at: t };
      }
      if (/^(static|reinterpret|const|dynamic)_cast$/.test(t.text)) {
        take();
        want('<');
        const type = toCast(stars(base().type));
        closeAngle();
        want('(');
        const e = expression();
        want(')');
        return { k: 'cast', to: type, args: [e], at: t, ...(t.text === 'dynamic_cast' && { tried: true }) };
      }
      if (inside && OWN_NAME.test(t.text)) {
        take();
        const name = inside.name.split('::').at(-1)!;
        const whole = `${typeName(inside.ret)} ${inside.of ? `${ownName(inside.of)}::` : ''}${name}(${inside.params.map((p) => typeName(p.type)).join(', ')})`;
        return { k: 'text', bytes: t.text === '__PRETTY_FUNCTION__' ? whole : name, at: t };
      }
      const number = given.get(t.text);
      if (number && !is('::', 1)) {
        take();
        return { k: 'num', value: number.value, type: number.type, at: t };
      }
      const own = typeAt();
      // `Bounce2::Button()` makes a new one.
      if ((!own || is('::', own.count)) && is('::', 1) && look(peek(2).text) && is('(', 3) && !(own?.type?.k === 'struct' && ownName(own.type) === peek(2).text)) {
        take();
        take();
        return primary();
      }
      if (is('typename')) {
        take();
        return primary();
      }
      if (t.text === 'unsigned' || (own && (is('(', own.count) || is('{', own.count)))) {
        const type = base().type;
        const braces = is('{');
        const args = braces ? (list() as Extract<Expr, { k: 'list' }>).items : callArgs();
        // word(high, low) puts two bytes together. Arduino.h makes `word(…)` a call of this function.
        if (t.text === 'word' && args.length === 2) return { k: 'call', of: { k: 'name', name: 'makeWord', at: t }, args, at: t };
        // sys/stat.h has a struct and a function with one name. Only the function takes a path and an address.
        if (t.text === 'stat' && args.length === 2 && type.k === 'struct' && type.fields.some((f) => f.name === 'st_size')) return { k: 'call', of: { k: 'name', name: 'stat', at: t }, args, at: t };
        return { k: 'cast', to: type, args, at: t, ...(braces && { braces }) };
      }
      // B00001111 is a number with its bits written out.
      if (/^B[01]{1,8}$/.test(t.text) && !known(t.text)) {
        take();
        return { k: 'num', value: parseInt(t.text.slice(1), 2), type: INT, at: t };
      }
      if (WORDS.has(t.text)) fail(t, `"${t.text}" burada olmaz.`, `"${t.text}" cannot stand here.`);
      if (t.text === 'std' && is('::', 1) && STANDARD.has(peek(2).text) && !(is('move', 2) && !is('(', 3)) && !(program.templates.has(`std::${peek(2).text}`) && is('{', 4))) {
        i += 2;
        // `std::move(x)` only says that nobody needs x any more.
        if (is('move')) {
          take();
          return { k: 'cast', to: { k: 'auto' }, args: [primary()], gone: true, at: t };
        }
        // `std::forward<Args>(args)` hands on what came as it came.
        if (is('forward')) {
          take();
          if (is('<')) i += closing(0) + 1;
        }
        return primary();
      }
      // `textdatum_t::top_left` after `typedef lgfx::textdatum_t textdatum_t;`: an enum with a second name.
      const value = own?.type && isNum(own.type) && own.type.own && is('::', own.count) ? `${own.type.own}::${peek(own.count + 1).text}` : '';
      if (program.names.has(value)) {
        i += own!.count + 2;
        return { k: 'name', name: value, at: t };
      }
      // `Ring<int, 8>::size`
      const far = own?.shape && is('::', own.count) ? typeHere(own) : undefined;
      let name = far?.k === 'struct' ? far.name : take().text;
      while (is('::') && peek().kind === 'name') {
        take();
        name += `::${is('operator') ? operatorName().text : take().text}`;
      }
      if (name.startsWith('std::') && ![program.functions, program.globals].some((l) => l.some((x) => x.name === name)) && !program.templates.has(name) && !program.names.has(name)) notYet(t);
      if (is('<') && program.templates.size && closing(0) && ['(', ')', ',', ';', '}'].includes(peek(closing(0) + 1).text)) {
        const drawn = seek(program.templates, name)?.[0];
        if (drawn) return { k: 'name', name, given: angles(drawn.params.map((p) => ({ name: p.name, ...(p.value && { value: INT }), ...(p.pack && { pack: true }) }))), at: t };
      }
      return { k: 'name', name, at: t };
    }
    const last = tokens[i - 1];
    const what = last && last.line === t.line ? ` ("${shown(last)}" işaretinden sonra)` : '';
    return fail(t, t.kind === 'end' ? 'Program burada yarım kalıyor.' : `Burada bir değer gerekiyor${what}, "${shown(t)}" yazıyor.`, t.kind === 'end' ? 'The program breaks off here.' : `A value is needed here, not "${shown(t)}".`);
  };

  /** The kind of a type in one word, for functions that take a type between < and >. */
  const plainName = (t: Type): string => (isNum(t) ? (t.name === 'bool' ? 'bool' : t.float ? 'float' : 'int') : t.k === 'string' || isChars(t) ? 'text' : typeName(t).replace(/\W/g, ''));

  /** The smallest type that a written number fits in. */
  const numberType = (value: number, suffix: string, coded: boolean): string => {
    const u = suffix.includes('u');
    const l = suffix.split('l').length - 1;
    const wide = 2 ** (sizes.int * 8);
    if (!l && value < wide / 2 && !u) return 'int';
    if (!l && value < wide && (u || coded)) return 'unsigned int';
    if (l < 2 && value < 2 ** 31 && !u) return 'long';
    if (l < 2 && value < 2 ** 32 && (u || coded)) return 'unsigned long';
    return u ? 'unsigned long long' : 'long long';
  };

  const lambda = (): Expr => {
    const at = take();
    const taking: Taking = { names: new Map(), self: false, mutable: false };
    for (let first = true; !is(']'); first = false) {
      if (!first) want(',');
      const t = cur();
      if (first && (is('&') || is('=')) && (is(']', 1) || is(',', 1))) taking.all = take().text as '&' | '=';
      else if (eat('this')) taking.self = true;
      else {
        const itself = eat('&');
        const name = nameToken(['bir değişken', 'variable']);
        if (is('=')) notYet(cur());
        taking.names.set(name.text, itself);
      }
      if (cur().kind === 'end') fail(t, 'Kapatan köşeli parantez "]" eksik.', 'The closing square bracket "]" is missing.');
    }
    take();
    const list = is('(') ? paramList(true) : [];
    while (IGNORED.has(cur().text)) if (take().text === 'mutable') taking.mutable = true;
    const ret = eat('->') ? stars(base().type) : ({ k: 'auto' } as Type);
    const fn: Fn = { name: `[${at.line}]`, at, ret, params: list, ...space(owners.at(-1)) };
    takings.set(fn, taking);
    const outer = inside;
    inside = fn;
    scopes.push(new Map(list.map((p) => [p.name, { type: p.type }])));
    fn.body = block();
    scopes.pop();
    inside = outer;
    return { k: 'lambda', fn, at };
  };

  // Statements

  const block = (): Stmt & { k: 'block' } => {
    const at = want('{');
    scopes.push(new Map());
    const list: Stmt[] = [];
    while (!is('}')) {
      if (cur().kind === 'end') fail(at, 'Bu "{" kapanmıyor.', 'This "{" is never closed.');
      list.push(statement());
    }
    scopes.pop();
    return { k: 'block', list, at, end: take() };
  };

  /** Notes a variable, so that later sizes can count on it. */
  const note = (d: Decl): void => {
    const value = d.isConst && d.init && isNum(d.type) ? fold(d.init) : undefined;
    scopes.at(-1)!.set(d.name, { type: d.type, ...(value !== undefined && { value: isWhole(d.type) ? Math.trunc(value) : value }) });
  };

  /** `auto &[key, value] = entry;`: a variable for the whole, and one for each part of it. */
  const taken = (type: Type, isStatic: boolean): Decl[] => {
    const at = take();
    const names: Token[] = [];
    do names.push(nameToken(['bir değişken', 'variable']));
    while (eat(','));
    want(']');
    let init: Expr | undefined;
    if (eat('=')) init = value();
    else if (is('(') || is('{')) init = is('{') ? list() : callArgs()[0]!;
    else if (!is(':')) want('=');
    const whole: Decl = { name: ` ${at.line}:${at.col}`, type, at, ...(init && { init }), isStatic, isConst: false, parts: names.length };
    const parts = names.map((name, n): Decl => ({ name: name.text, type: { k: 'ref', to: { k: 'auto' } }, at: name, init: { k: 'member', of: { k: 'name', name: whole.name, at }, name: ` ${n}`, arrow: false, at: name }, isStatic, isConst: false }));
    parts.forEach(note);
    return [whole, ...parts];
  };

  const declaration = (): Decl[] => {
    const first = cur();
    const { type, isStatic, isConst } = base();
    const out: Decl[] = [];
    if (is(';')) return out;
    do {
      const full = stars(type);
      if (is('[') && (full.k === 'ref' ? full.to : full).k === 'auto') {
        out.push(...taken(full, isStatic));
        continue;
      }
      open = isStatic ? undefined : {};
      const { at, type: t } = declarator(full);
      const { room } = open ?? {};
      open = undefined;
      if (room && t.k === 'array') {
        // `char words[length + 1];`: made when the program comes by, and used through its address.
        if (is('=') || is('{')) fail(cur(), 'Boyu program çalışırken belli olan bir liste burada değer alamaz. Değerleri sonra bir döngüyle ver.', 'A list whose length is only known while the program runs cannot get its values here. Set them in a loop.');
        const d: Decl = { name: at.text, type: { k: 'ptr', to: t.of }, at, init: { k: 'make', type: t.of, n: room, args: [], at }, isStatic, isConst: false };
        note(d);
        scopes.at(-1)!.get(d.name)!.room = room;
        out.push(d);
        continue;
      }
      if (is('(') && t === full) {
        // `int add(int a) {` in the middle of a function.
        if (is(')', 1) || typeStart(1)) {
          let k = 0;
          for (let depth = 0; ; k++) {
            if (is('(', k)) depth++;
            if (is(')', k) && --depth === 0) break;
            if (peek(k).kind === 'end') break;
          }
          if (is('{', k + 1)) fail(at, `"${at.text}" bir fonksiyonun içinde başlıyor. Ondan önceki fonksiyonun sonunda "}" eksik olabilir.`, `"${at.text}" starts inside of another function. The function before it may lack its "}".`);
          if (is(')', 1)) fail(cur(), `"${at.text}" bir değişkense parantezleri sil.`, `If "${at.text}" is a variable, remove the brackets.`);
        }
        const args = callArgs();
        const d: Decl = { name: at.text, type: t, at, ...(t.k === 'ref' && args.length === 1 ? { init: args[0]! } : { args }), isStatic, isConst };
        note(d);
        out.push(d);
        continue;
      }
      let init: Expr | undefined;
      if (eat('=')) init = value();
      else if (is('{')) init = list();
      init = plain(t, init);
      const d: Decl = { name: at.text, type: sized(t, init, at), at, ...(init && { init }), isStatic, isConst };
      if (d.type.k === 'void') fail(first, `"${at.text}" değişkeninin türü "void" olamaz.`, `The variable "${at.text}" cannot have the type "void".`);
      note(d);
      out.push(d);
    } while (eat(','));
    return out;
  };

  const condition = (what: string): Expr => {
    if (!is('(')) fail(cur(), `"${what}" sözcüğünden sonra parantez gelir: ${what} (…)`, `A bracket follows after "${what}": ${what} (…)`);
    take();
    // Compilers take a second pair of brackets for "I mean it": `while ((entry = readdir(folder)))`.
    const meant = is('(');
    const e = expression();
    if (!is(')')) fail(cur().after!, 'Kapatan parantez ")" eksik.', 'The closing bracket ")" is missing.');
    take();
    if (e.k === 'assign' && !e.op && !meant) warn(e.at, 'Tek "=" değer verir, karşılaştırmaz. Karşılaştırmak için "==" yaz.', 'A single "=" sets a value. Write "==" to compare.');
    return e;
  };
  /** `if (x);` does nothing, which is nearly never wanted. */
  const body = (what: string): Stmt => {
    if (is(';') && what !== 'while' && what !== 'for' && peek().text === '{') warn(cur(), `Bu noktalı virgül "${what}" satırını burada bitiriyor; altındaki bölüm her zaman çalışır.`, `This semicolon ends the "${what}" here; the block below always runs.`);
    scopes.push(new Map());
    const s = statement();
    scopes.pop();
    return s;
  };

  const statement = (): Stmt => {
    const at = cur();
    if (at.kind === 'op') {
      if (at.text === '{') return block();
      if (at.text === ';') return { k: 'empty', at: take() };
    }
    if (at.kind === 'name') {
      switch (at.text) {
        case 'if': {
          take();
          eat('constexpr');
          if (is('(') && typeStart(1)) return declared(at);
          const test = condition('if');
          if (is('then')) fail(cur(), 'Burada "then" yazılmaz, sil.', 'There is no "then" in this language, remove it.');
          const yes = body('if');
          if (!is('else')) return { k: 'if', test, yes, at };
          take();
          if (is('(')) fail(cur(), '"else" koşul almaz. Koşul için "else if (…)" yaz.', '"else" takes no condition. Write "else if (…)".');
          return { k: 'if', test, yes, no: body('else'), at };
        }
        case 'else':
          return fail(at, 'Bu "else" için bir "if" yok. Araya fazladan ";" ya da "}" girmiş olabilir.', 'This "else" has no "if". There may be a ";" or "}" too many before it.');
        case 'while': {
          take();
          if (is('(') && typeStart(1)) return declaredAgain(at);
          const test = condition('while');
          return { k: 'while', test, body: body('while'), at };
        }
        case 'do': {
          take();
          const inner = body('do');
          if (!is('while')) fail(cur(), '"do { … }" bölümünden sonra "while (…);" gelir.', '"while (…);" follows after "do { … }".');
          take();
          const test = condition('while');
          semicolon();
          return { k: 'do', test, body: inner, at };
        }
        case 'for':
          return loop();
        case 'switch':
          return choice();
        case 'break':
        case 'continue':
          take();
          semicolon();
          return { k: at.text, at } as Stmt;
        case 'goto': {
          take();
          const name = cur().kind === 'name' ? take().text : fail(cur(), '"goto" sözcüğünden sonra gidilecek yerin adı gelir: goto son;', 'After "goto" comes the name of the place to go to: goto done;');
          semicolon();
          return { k: 'goto', name, at };
        }
        case 'return': {
          take();
          if (eat(';')) return { k: 'return', at };
          const e = value();
          semicolon();
          return { k: 'return', e, at };
        }
        case 'case':
        case 'default':
          return fail(at, `"${at.text}" yalnız "switch" bölümünün içinde olur.`, `"${at.text}" only works inside of a "switch".`);
        case 'typedef':
        case 'using':
          alias();
          return { k: 'empty', at };
        case 'static_assert':
          promise();
          return { k: 'empty', at };
        case 'asm':
        case '__asm__':
          take();
          while (['volatile', '__volatile__'].includes(cur().text)) take();
          // "nop" only lets a moment pass, and without words it only keeps the compiler from tidying up.
          if (!is('(') || peek().kind !== 'text' || !/^(\s|nop|;)*$/i.test(peek().bytes!)) notYet(at);
          skipBrackets();
          semicolon();
          return { k: 'empty', at };
      }
      if (typeStart()) {
        const list = declaration();
        semicolon();
        return { k: 'decl', list, at };
      }
      // `again:` is a place for a goto.
      if (peek().text === ':' && !WORDS.has(at.text)) {
        i += 2;
        return { k: 'label', name: at.text, at };
      }
      // Two names in a row: the first one was meant to be a type.
      if (peek().kind === 'name' && !WORDS.has(at.text) && peek().line === at.line) unknownType(at);
    }
    const e = expression();
    if (e.k === 'binary' && e.op === '==') warn(e.at, '"==" karşılaştırır ve sonucu burada kullanılmıyor. Değer vermek için "=" yaz.', '"==" compares, and nothing uses the result. Write "=" to set a value.');
    semicolon();
    return { k: 'expr', e, at };
  };

  /** `if (Dog* dog = find()) …`, also with a condition of its own after a semicolon. */
  const declared = (at: Token): Stmt => {
    want('(');
    scopes.push(new Map());
    const list = declaration();
    const test: Expr = eat(';') ? expression() : { k: 'name', name: list.at(-1)!.name, at: list.at(-1)!.at };
    want(')');
    const yes = body('if');
    const no = eat('else') ? body('else') : undefined;
    scopes.pop();
    return { k: 'block', list: [{ k: 'decl', list, at }, { k: 'if', test, yes, ...(no && { no }), at }], at, end: at };
  };

  /** `while (int got = f())`: the name is made anew in every round. */
  const declaredAgain = (at: Token): Stmt => {
    want('(');
    scopes.push(new Map());
    const list = declaration();
    const name: Expr = { k: 'name', name: list.at(-1)!.name, at: list.at(-1)!.at };
    want(')');
    const inner = body('while');
    scopes.pop();
    const round: Stmt = { k: 'if', test: name, yes: inner, no: { k: 'break', at }, at };
    return { k: 'while', test: { k: 'num', value: 1, type: BOOL, at }, body: { k: 'block', list: [{ k: 'decl', list, at }, round], at, end: at }, at };
  };

  const loop = (): Stmt => {
    const at = take();
    want('(');
    scopes.push(new Map());
    let first: Stmt | undefined;
    const start = cur();
    if (!is(';')) {
      if (typeStart()) {
        const list = declaration();
        if (list.length === (list[0]?.parts ?? 0) + 1 && is(':')) {
          take();
          const of = is('{') ? value() : expression();
          want(')');
          const inner = body('for');
          scopes.pop();
          const [item, ...parts] = list as [Decl, ...Decl[]];
          return { k: 'each', item, list: of, body: parts.length ? { k: 'block', list: [{ k: 'decl', list: parts, at }, inner], at, end: at } : inner, at };
        }
        first = { k: 'decl', list, at: start };
      } else first = { k: 'expr', e: expression(), at: start };
    }
    if (is(',')) fail(cur(), 'for bölümleri noktalı virgülle ayrılır: for (int i = 0; i < 5; i++)', 'The parts of a for are separated by semicolons: for (int i = 0; i < 5; i++)');
    if (!is(';')) fail(cur().after!, 'for üç bölümlüdür ve noktalı virgülle ayrılır: for (int i = 0; i < 5; i++)', 'A for has three parts with semicolons between them: for (int i = 0; i < 5; i++)');
    take();
    const test = is(';') ? undefined : expression();
    if (!is(';')) fail(cur().after!, 'for üç bölümlüdür ve noktalı virgülle ayrılır: for (int i = 0; i < 5; i++)', 'A for has three parts with semicolons between them: for (int i = 0; i < 5; i++)');
    take();
    const step = is(')') ? undefined : expression();
    want(')');
    if (is(';') && peek().text === '{') warn(cur(), 'Bu noktalı virgül döngüyü burada bitiriyor; altındaki bölüm yalnız bir kez çalışır.', 'This semicolon ends the loop here; the block below runs only once.');
    const inner = body('for');
    scopes.pop();
    return { k: 'for', ...(first && { first }), ...(test && { test }), ...(step && { step }), body: inner, at };
  };

  const choice = (of?: Expr): Stmt => {
    const at = of ? cur() : take();
    if (!of && is('(') && typeStart(1)) {
      // `switch (int key = read(); key)`
      const scope = take();
      scopes.push(new Map());
      const list = declaration();
      const test: Expr = eat(';') ? expression() : { k: 'name', name: list.at(-1)!.name, at: list.at(-1)!.at };
      want(')');
      const inner = choice(test);
      scopes.pop();
      return { k: 'block', list: [{ k: 'decl', list, at }, inner], at, end: scope };
    }
    of ??= condition('switch');
    want('{');
    scopes.push(new Map());
    const cases: Extract<Stmt, { k: 'switch' }>['cases'] = [];
    while (!is('}')) {
      const t = cur();
      if (is('case')) {
        take();
        const test = choose();
        // `case 1 ... 5:`, as GCC takes it.
        const last = eat('...') ? choose() : undefined;
        if (!is(':')) fail(cur().after!, '"case" satırı iki noktayla biter: case 1:', 'A "case" line ends with a colon: case 1:');
        take();
        cases.push({ test, ...(last && { last }), at: t, body: [] });
      } else if (is('default')) {
        take();
        want(':');
        cases.push({ at: t, body: [] });
      } else if (!cases.length) fail(t, 'switch bölümü "case" ile başlar.', 'A switch starts with a "case".');
      else cases.at(-1)!.body.push(statement());
    }
    take();
    scopes.pop();
    return { k: 'switch', of, cases, at };
  };

  const alias = (): void => {
    const name_ = (at: Token, type: Type): void => {
      const name = typeFull(at.text, at);
      types.set(name, type);
      if (!owners.length && scopes.length === 1) say(name, at, 'type');
    };
    const start = cur();
    if (take().text === 'using') {
      if (eat('namespace')) {
        let name = take().text;
        while (eat('::')) name += `::${take().text}`;
        const whole = [...ways(name)].find((n) => allSpaces.has(n)) ?? name;
        if (!program.opened.includes(whole)) program.opened.push(whole);
        say(`using ${whole}`, start, undefined);
        return void semicolon();
      }
      if (is('::', 1)) {
        // `using motor::turn;`
        let name = take().text;
        while (eat('::')) name += `::${take().text}`;
        const type = look(name);
        if (!type) say(`using ${name.split('::').at(-1)!}`, start, undefined);
        if (type) types.set(typeFull(name.split('::').at(-1)!), type);
        else program.brought.set(name.split('::').at(-1)!, [...ways(name)].find((n) => program.functions.some((f) => f.name === n) || program.globals.some((g) => g.name === n) || program.templates.has(n) || program.names.has(n)) ?? name);
        return void semicolon();
      }
      const name = nameToken(['bir tür', 'type']);
      want('=');
      const type = stars(base().type);
      name_(name, is('(') ? (is('*', 1) ? param(type).type : { k: 'fn', ret: type, params: paramList().map((p) => p.type) }) : dimension(type));
    } else {
      const { type } = base();
      // `typedef struct Data { … } Data;` only says its name once more, and so do two headers that both name the same number.
      if (is(';', 1) && cur().kind === 'name' && (type.k === 'struct' ? cur().text === type.name : look(cur().text) === type)) take();
      else {
        const d = declarator(stars(type));
        name_(d.at, d.type);
        if (type.k === 'struct' && type.name.startsWith('struct ')) type.name = typeFull(d.at.text, d.at);
      }
    }
    semicolon();
  };

  // The program

  /** Goes into a class for something of it that stands outside. Gives the way back. */
  const into_ = (cls: Struct): (() => void) => {
    const kept = { spaces, owners };
    spaces = spacesOf(cls);
    owners = [];
    for (let c: Struct | undefined = cls; c; c = c.outer) owners.unshift(c);
    return () => void ({ spaces, owners } = kept);
  };
  /** `namespace motor { … }` */
  const namespace = (): void => {
    const at = take();
    const parts: string[] = [];
    while (cur().kind === 'name') {
      parts.push(take().text);
      if (!eat('::')) break;
    }
    if (eat('=')) {
      let name = take().text;
      while (eat('::')) name += `::${take().text}`;
      return fail(at, `Ad alanına ikinci bir ad vermek burada henüz çalışmıyor. "${name}" yaz.`, `A second name for a namespace does not work here yet. Write "${name}".`);
    }
    want('{');
    const before = spaces;
    if (!parts.length) closed++;
    for (const p of parts) {
      spaces = [...spaces, p];
      allSpaces.add(spaces.join('::'));
    }
    while (!is('}')) {
      if (cur().kind === 'end') fail(at, 'Bu ad alanının "}" işareti eksik.', 'The "}" of this namespace is missing.');
      outside();
    }
    take();
    if (!parts.length) closed--;
    spaces = before;
  };

  /** One thing outside of all functions. `friend`: the class that names it as a friend. */
  function outside(friend?: Struct): void {
    const at = cur();
    const from = i;
    /** `inline`: every unit may have one of its own. */
    const loose_ = () => tokens.slice(from, i).some((t) => t.kind === 'name' && (t.text === 'inline' || t.text === 'constexpr' || t.text === 'static'));
    const once = (at: Token, name: string, what: 'function' | 'variable') => void (at.line && tokens === all && strong.push({ at, name, what }));
    if (eat(';')) return;
    if (at.kind === 'name' && NOT_YET.has(at.text)) notYet(at);
    if (at.kind === 'name' && (at.text === 'typedef' || at.text === 'using')) return alias();
    if (is('template')) return template();
    if (is('namespace') || (is('inline') && is('namespace', 1))) {
      eat('inline');
      return namespace();
    }
    if (is('static_assert')) return promise();
    if (is('extern') && peek().kind === 'text') {
      // `extern "C" { … }`
      i += 2;
      plainC++;
      if (eat('{')) {
        while (!is('}')) {
          if (cur().kind === 'end') fail(at, 'Bu "{" kapanmıyor.', 'This "{" is never closed.');
          outside();
        }
        take();
      } else outside();
      return void plainC--;
    }
    while (is('inline') || is('constexpr')) if (ownerAt(1)) take();
    else break;
    // Blinker::Blinker(int p) : pin(p) { … }
    const owner = ownerAt();
    if (owner) {
      const { owner: cls, n } = owner;
      const [isMaker, isEnder, turns] = [is(ownName(cls), n) && is('(', n + 1), is('~', n), is('operator', n)];
      if (isMaker || isEnder || turns) {
        i += n;
        const back = into_(cls);
        if (isEnder) take();
        const word = take();
        if (!loose_()) once(word, `${ownName(cls)}::${word.text}`, 'function');
        if (turns) {
          const to = stars(base().type);
          define(cls, cls.methods, functionRest(`operator ${typeName(to)}`, word, to, cls)).turns = true;
        } else if (isEnder) {
          if (!cls.ender) fail(word, `"${cls.name}" sınıfında ~${ownName(cls)} yok. Sınıfın içine de yazılmalı.`, `The class "${cls.name}" has no ~${ownName(cls)}. It has to be named inside of the class too.`);
          const { slot } = cls.ender!;
          cls.ender = { ...functionRest(`~${word.text}`, word, VOID, cls), role: 'ender', ...(slot && { slot }) };
        } else define(cls, cls.makers, functionRest(cls.name, word, VOID, cls)).role = 'maker';
        return back();
      }
    }
    if (!typeStart()) {
      if (at.kind === 'name' && peek().kind === 'name' && peek().line === at.line && !WORDS.has(at.text)) unknownType(at);
      if (at.text === '}') fail(at, 'Fazladan bir "}" var.', 'There is one "}" too many.');
      if (at.kind === 'name' && is('(', 1)) {
        let k = 1;
        for (let depth = 0; peek(k).kind !== 'end'; k++) {
          if (is('(', k)) depth++;
          if (is(')', k) && --depth === 0) break;
        }
        if (is('{', k + 1)) fail(at, `Fonksiyonun önünde türü eksik. Değer vermiyorsa: void ${at.text}(…)`, `The function lacks its type. If it gives nothing back: void ${at.text}(…)`);
      }
      fail(at, 'Bu satır bir fonksiyonun dışında kalmış. Komutlar setup() ya da loop() gibi bir fonksiyonun { } parantezleri arasında durur.', 'This line stands outside of any function. Commands belong between the { } of a function such as setup() or loop().');
    }
    const begin = i;
    const { type, isStatic, isConst, isExtern } = base();
    // The next thing starts in a new line right after a class.
    if (type.k === 'struct' && tokens[i - 1]!.text === '}' && cur().line !== tokens[i - 1]!.line && typeStart()) semicolon();
    const memory = tokens.slice(begin, i).find((t) => /^RTC_\w+_ATTR$/.test(t.text))?.text;
    const stays = memory && (memory === 'RTC_NOINIT_ATTR' ? ('restart' as const) : ('sleep' as const));
    if (eat(';')) return;
    do {
      const whole = stars(type);
      const own = ownerAt();
      if (own) {
        i += own.n;
        const cls = own.owner;
        const back = into_(cls);
        const name = is('operator') ? operatorName() : nameToken(['bir fonksiyon', 'function']);
        const long = `${cls.name}::${name.text}`;
        // `int Counter::total = 0;`
        const shared = program.globals.find((g) => g.name === long);
        const only = !loose_();
        if (shared && !is('(')) {
          if (only) once(name, `${ownName(cls)}::${name.text}`, 'variable');
          const long_ = dimension(whole);
          const init = eat('=') ? value() : is('{') ? list() : undefined;
          if (init) shared.init = init;
          if (shared.type.k === 'array' && shared.type.n < 0) shared.type = sized(long_, init, name);
          back();
          continue;
        }
        const fn = functionRest(name.text, name, whole, cls);
        back();
        if (only) once(name, `${ownName(cls)}::${name.text}`, 'function');
        const fixed = program.functions.findIndex((f) => f.name === long && sameParams(f, fn));
        const loose = fixed >= 0 ? fixed : program.functions.findIndex((f) => f.name === long && !f.body && f.params.length === fn.params.length);
        if (loose < 0) return void define(cls, cls.methods, fn);
        inherit(program.functions[loose]!, fn);
        const { of: _of, ...rest } = fn;
        program.functions[loose] = { ...rest, name: long, within: cls };
        return;
      }
      const kept = spaces;
      // `void motor::turn() { … }`: a function of a namespace that stands outside of it.
      while (cur().kind === 'name' && is('::', 1) && allSpaces.has(full(cur().text))) {
        spaces = [...spaces, take().text];
        take();
      }
      const d = is('operator') ? { at: operatorName(), type: whole } : declarator(whole);
      const long = full(d.at.text);
      /** Only this unit knows it. */
      const hidden = isStatic || closed > 0;
      let name = inner(long, d.at, hidden, !isStatic || tokens.slice(begin, i).some((t) => t.text === 'const' || t.text === 'constexpr'));
      if (is('(') && d.type === whole && (is(')', 1) || typeStart(1) || (is('void', 1) && is(')', 2)))) {
        const only = !friend && !loose_() && !hidden;
        // The Arduino IDE names the functions of a sketch at its top, so they may be used before they are written.
        const { file } = units[d.at.unit ?? 0] ?? { file: 0 };
        say(name, d.at, 'function', !!d.at.line && (d.at.unit ?? 0) === 0 && (fileOf(d.at.line) === file || kindOf(fileNames[fileOf(d.at.line)]!) === 'sketch'));
        if (plainC) program.plain.add(name);
        const fn = functionRest(name, d.at, whole);
        spaces = kept;
        if (friend) fn.within = friend;
        const key = `${name}(${fn.params.map((p) => typeName(p.type)).join(', ')})`;
        if (!fn.body) {
          if (!promised.has(key)) promised.set(key, fn);
          return;
        }
        const early = promised.get(key);
        if (early) inherit(early, fn);
        const twin = program.functions.find((f) => f.name === fn.name && f.body && sameParams(f, fn));
        if (twin && !twin.at.line && fn.at.line && WEAK.has(fn.name)) program.functions.splice(program.functions.indexOf(twin), 1);
        else if (twin) twice(fn.at, twin.at, fn.name, `"${fn.name}" fonksiyonu iki kez yazılmış.`, `The function "${fn.name}" is written twice.`);
        if (only) once(d.at, name, 'function');
        program.functions.push(fn);
        return;
      }
      if (is('(') && peek(1).kind === 'name' && peek(2).kind === 'name') unknownType(peek(1));
      let decl: Decl;
      const more = { isStatic, isConst, ...(stays && { stays }), ...space() };
      // A constant is for its own unit too, unless a header says that all may use it. `const char* name` is no constant: it can point at another text.
      const fixed = isConst && (d.type.k !== 'ptr' && !(d.type.k === 'array' && d.type.of.k === 'ptr') || tokens[tokens.indexOf(d.at) - 1]?.text === 'const');
      if (!hidden && fixed && !isExtern && !(program.externs.has(long) && sees(long))) name = inner(long, d.at, true);
      const only = !hidden && !fixed && !loose_();
      if (is('(')) decl = { name, type: d.type, at: d.at, args: callArgs(), ...more };
      else {
        let init: Expr | undefined;
        if (eat('=')) init = value();
        else if (is('{')) init = list();
        init = plain(d.type, init);
        spaces = kept;
        if (isExtern && !init) {
          say(name, d.at, 'variable');
          program.externs.set(name, d.at);
          if (!scopes[0]!.has(name)) scopes[0]!.set(name, { type: d.type });
          continue;
        }
        decl = { name, type: sized(d.type, init, d.at), at: d.at, ...(init && { init }), ...more };
      }
      spaces = kept;
      if (decl.type.k === 'void') fail(d.at, `"${d.at.text}" değişkeninin türü "void" olamaz.`, `The variable "${d.at.text}" cannot have the type "void".`);
      const twin = program.globals.find((g) => g.name === decl.name);
      if (twin) twice(d.at, twin.at, decl.name, `"${decl.name}" iki kez tanımlanmış.`, `"${decl.name}" is declared twice.`);
      if (only) once(d.at, name, 'variable');
      say(name, d.at, 'variable');
      note(decl);
      program.globals.push(decl);
    } while (eat(','));
    semicolon();
  }

  const libraries = before ? before.tokens.length - 1 : 0;
  while (i < libraries) outside();
  // The libraries need these types again afterwards.
  const lost = Object.keys(strange).flatMap((name) => (types.has(name) ? [[name, types.get(name)!] as const] : []));
  for (const [name] of lost) types.delete(name);
  while (cur().kind !== 'end') outside();
  for (const [name, type] of lost) if (!types.has(name)) types.set(name, type);
  for (const { at, name, what } of split ? strong : []) {
    const file = fileOf(at.line);
    const both = kindOf(fileNames[file] ?? '') === 'header' ? units.filter((u) => u.files.has(file)) : [];
    if (both.length < 2) continue;
    const [own, one, two] = [fileNames[file]!, ...both.map((u) => fileNames[u.file] || 'program')] as [string, string, string];
    const source = own.replace(/\.\w+$/, '.cpp');
    if (what === 'variable') fail(at, `"${name}" bir başlık dosyasında tanımlanmış ve bu dosyayı hem ${one} hem ${two} ekliyor. Böylece iki tane olur ve kart programı kabul etmez. Burada yalnız "extern" ile tanıt, tanımını (değeriyle birlikte) ${source} dosyasına yaz.`, `"${name}" is defined in a header that both ${one} and ${two} include. That makes two of them, and the board does not take the program. Only announce it here with "extern", and define it with its value in ${source}.`);
    fail(at, `"${name}" fonksiyonu bir başlık dosyasında yazılmış ve bu dosyayı hem ${one} hem ${two} ekliyor. Böylece iki tane olur ve kart programı kabul etmez. Başına "inline" yaz ya da içini ${source} dosyasına taşı.`, `The function "${name}" is written in a header that both ${one} and ${two} include. That makes two of them, and the board does not take the program. Write "inline" in front of it, or move its body to ${source}.`);
  }
  return program;

  /** Default values stand only where a function is named first. */
  function inherit(early: Fn, fn: Fn): void {
    fn.params.forEach((p, k) => {
      const init = early.params[k]?.init;
      if (init && !p.init) p.init = init;
    });
    // A friend of a class stays one.
    if (early.within && !fn.of) fn.within ??= early.within;
  }

  /** Puts the body of a method that stands outside of its class into the class. */
  function define(owner: Struct, among: Fn[], fn: Fn): Fn {
    const exact = among.findIndex((f) => !f.body && f.name === fn.name && sameParams(f, fn));
    const n = exact >= 0 ? exact : among.findIndex((f) => !f.body && f.name === fn.name && f.params.length === fn.params.length);
    if (n < 0) return fail(fn.at, `"${owner.name}" sınıfında böyle bir "${fn.name}" yok. Sınıfın içine de yazılmalı.`, `The class "${owner.name}" has no such "${fn.name}". It has to be named inside of the class too.`);
    const early = among[n]!;
    inherit(early, fn);
    if (early.slot) fn.slot = early.slot;
    among[n] = fn;
    return fn;
  }
}

/** Why a name that some file has is unknown here, and what helps. Undefined when no file has it. */
export function missing({ homes, fileNames, units }: Pick<Program, 'homes' | 'fileNames' | 'units'>, name: string, at: Spot & { unit?: number; n?: number }, long: readonly string[] = [name]): { tr: string; en: string } | undefined {
  const [found, list] = long.map((n) => [n, homes.get(n)] as const).find(([, l]) => l?.some((h) => h.file >= 0)) ?? [];
  if (!list || found === undefined) return undefined;
  const unit = at.unit ?? 0;
  const n = ('n' in at && at.n) || -1;
  const own = fileNames[units[unit]?.file ?? 0] || 'program';
  const later = list.find((h) => h.unit === unit && h.n > n && (unit === 0 || h.file === units[unit]?.file));
  if (later) {
    const where = nth(at, later, fileNames);
    const isFn = later.what === 'function';
    return {
      tr: `"${name}" burada henüz bilinmiyor: ${where.tr} yazılmış. ${isFn ? `Onu yukarı taşı ya da en üste ön bildirimini yaz: void ${name}();` : 'Tanımını bu yerden yukarı taşı.'}`,
      en: `"${name}" is not known here yet: it is written ${where.en}. ${isFn ? `Move it up, or announce it at the top: void ${name}();` : 'Move it above this place.'}`,
    };
  }
  const header = list.find((h) => h.file >= 0 && kindOf(fileNames[h.file] ?? '') === 'header');
  if (header) return { tr: `"${name}" için ${own} dosyasının en üstüne #include "${fileNames[header.file]}" yaz.`, en: `Write #include "${fileNames[header.file]}" at the top of ${own} to use "${name}".` };
  const there = list.find((h) => h.file >= 0)!;
  const place = fileNames[there.file] || 'program';
  const how = there.what === 'type' ? { tr: 'Tanımını bir başlık dosyasına (.h) taşı ve iki dosyada da #include ile ekle.', en: 'Move it into a header (.h) and #include that in both files.' } : there.what === 'function' ? { tr: `Bu dosyanın en üstüne ön bildirimini yaz, örneğin: void ${name}();`, en: `Announce it at the top of this file, for example: void ${name}();` } : { tr: `Bu dosyanın en üstüne tanıtımını yaz, örneğin: extern int ${name};`, en: `Announce it at the top of this file, for example: extern int ${name};` };
  return { tr: `"${name}" ${place} dosyasında yazılmış, ${own} dosyası onu bilmiyor. ${how.tr}`, en: `"${name}" is written in ${place}, and ${own} does not know it. ${how.en}` };
}

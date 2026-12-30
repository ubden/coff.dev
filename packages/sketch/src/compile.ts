import type { Text } from '@coff/catalog';
import { fromBytes, lex, toBytes } from './lex.ts';
import { seenAs } from './libraries/radio-bytes.ts';
import { signature, typeOf, type LibClass, type Library, type Signature } from './library.ts';
import { copy, FnRef, Op, Ref, wrap, type Chip, type Code, type FnInfo, type Machine, type Native } from './machine.ts';
import { parse, takings, type Program, type Taking } from './parse.ts';
import { closest, fail, type Problem, type Spot } from './problem.ts';
import { stay } from './sleep.ts';
import { facing, serves } from './stream.ts';
import { ANY, BOOL, isChars, isNum, isText, isWhole, sameType, sizeOf, STRING, typeName, VOID, type Decl, type Expr, type Fn, type Num, type Sizes, type Stmt, type Struct, type Type } from './types.ts';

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
}

export interface Variable {
  name: string;
  slot: number;
  type: Type;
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
type Place = { k: 'local' | 'global'; slot: number; type: Type } | { k: 'at'; type: Type };

const WRAPS = [Op.I8, Op.U8, Op.I16, Op.U16, Op.I32, Op.U32];
const kindOf = (t: Num): number => (t.size === 1 ? 0 : t.size === 2 ? 2 : 4) + (t.signed ? 0 : 1);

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
  let [out, i] = ['', r.i];
  for (; ; i++) {
    const c = r.at[i];
    if (typeof c !== 'number') return m.stop('Metnin sonundaki sıfır yok. Listede harflerden bir fazla yer olmalı.', 'The text has no zero at its end. The list needs one place more than there are characters.');
    if (c === 0) return out;
    out += String.fromCharCode(c & 255);
  }
}
/** What the board does between two rounds of loop(). */
const between: Native = (m) => void (m.time += m.world.chip.kind === 'avr' ? 0.4 : 2);
const boxed: Native = (_m, v: unknown) => new Ref([v], 0);
/** `Print` and `Stream` stand for everything that takes and gives text: a screen, a line, a connection. */
/** Print and Stream: a function that asks for one of them takes everything that text goes into, or that bytes come out of. */
const takesAll = (t: Type): boolean => t.k === 'lib' && (t.name === 'Print' || t.name === 'Stream');
const toFlag: Native = (_m, v: { truth?: () => boolean }) => (v?.truth ? Number(v.truth()) : 1);
const stringAt: Native = (_m, s: string, i: number) => (i >= 0 && i < s.length ? signedChar(s.charCodeAt(i)) : 0);
/** The machine works with 32 bits here. Numbers of 64 bits take the long way: as whole numbers without a limit. */
const big = (v: number): bigint => BigInt(Number.isFinite(v) ? Math.trunc(v) : 0);
const wide = (fit: typeof BigInt.asIntN): Record<string, Native> => {
  const both = (of: (a: bigint, b: bigint) => bigint): Native => (_m, a: number, b: number) => Number(fit(64, of(fit(64, big(a)), big(b))));
  return { '&': both((a, b) => a & b), '|': both((a, b) => a | b), '^': both((a, b) => a ^ b), '<<': both((a, b) => a << (b & 63n)), '>>': both((a, b) => a >> (b & 63n)) };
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

export function decimals(v: number, digits: number): string {
  if (Number.isNaN(v)) return 'nan';
  if (!Number.isFinite(v)) return v < 0 ? '-inf' : 'inf';
  return v.toFixed(Math.max(0, Math.min(20, digits)));
}

/** Real libraries that are not here yet and are called almost like one that is. Nobody who writes them has made a mistake. */
const OTHERS = new Set(['Adafruit_GPS.h', 'ESPUI.h', 'MQTT.h', 'WebSocketServer.h']);

export function compile(source: string, setting: Setting): Compiled {
  const { sizes, libraries } = setting;
  const lexed = lex(source, setting.macros);

  // The libraries
  const used: Library[] = [libraries['']!, ...(setting.always ?? [])];
  const seen = new Set(['']);
  const include = (name: string, at: Spot | undefined): void => {
    if (seen.has(name)) return;
    seen.add(name);
    const lib = libraries[name];
    if (!lib) {
      if (!at) throw new Error(`a library needs the unknown "${name}"`);
      const near = OTHERS.has(name) ? undefined : closest(name, Object.keys(libraries));
      if (near) fail(at, `"${name}" bulunamadı. "${near}" mi demek istedin?`, `"${name}" was not found. Did you mean "${near}"?`);
      return fail(at, `"${name}" kütüphanesi burada henüz yok. Program gerçek kartta çalışır.`, `The library "${name}" is not here yet. The program works on a real board.`);
    }
    const other = setting.family && lib.instead?.[setting.family];
    // An empty name: this board has no radio, and no other library helps.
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
  for (const { name, at } of lexed.includes) include(name, at);
  const classes = new Map<string, LibClass>();
  for (const lib of used) for (const [name, c] of Object.entries(lib.classes ?? {})) classes.set(name, c);

  const code = used.map((lib) => lib.code ?? '').join('\n').trim();
  // A String is a type of the language here; the library only brings its methods.
  const program = parse(lexed, sizes, [...classes.keys()].filter((name) => name !== 'String'), code ? lex(code) : undefined);
  return new Compiler(program, setting, used, classes).all();
}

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
  private at: Spot = { line: 1, col: 1, length: 1 };

  constructor(program: Program, setting: Setting, used: Library[], classes: Map<string, LibClass>) {
    this.program = program;
    this.setting = setting;
    this.used = used;
    this.sizes = setting.sizes;
    this.warnings = program.warnings;
    const { types } = program;
    for (const [name, value] of Object.entries(setting.names ?? {})) this.libNames.set(name, { type: types.get('uint8_t')!, value });
    for (const lib of used) {
      for (const [struct, names] of Object.entries(lib.aliases ?? {})) for (const [second, first] of Object.entries(names)) this.aliases.set(`${struct}.${second}`, first);
      for (const [text, native] of Object.entries(lib.functions ?? {})) this.enlist(this.libFunctions, signature(text, native, types));
      for (const [name, c] of Object.entries(lib.constants ?? {})) this.libNames.set(name, typeof c === 'number' ? { type: types.get('int')!, value: c } : { type: types.get(c[0])!, value: c[1] });
      for (const [name, [cls, make]] of Object.entries(lib.objects ?? {})) this.libNames.set(name, once(types.get(cls) ?? { k: 'lib', name: cls }, make));
    }
    for (const [name, c] of classes) {
      this.makers.set(name, Object.entries(c.make).map(([text, native]) => signature(text, native, types)));
      const list = new Map<string, Signature[]>();
      for (const [text, native] of Object.entries(c.methods)) this.enlist(list, signature(text, native, types));
      this.methods.set(name, list);
      this.libFields.set(name, new Map(Object.entries(c.fields ?? {}).map(([text, read]) => [/\w+$/.exec(text)![0], { type: typeOf(text.replace(/\s*\w+$/, ''), types), native: (_m, self: never) => read(self) }])));
    }
  }

  private enlist(map: Map<string, Signature[]>, s: Signature): void {
    const list = map.get(s.name);
    if (list) list.push(s);
    else map.set(s.name, [s]);
  }

  /** The main part: starting values, setup once, loop for ever. */
  all(): Compiled {
    const { program } = this;
    for (const need of ['setup', 'loop']) {
      if (program.functions.some((f) => f.name === need && !f.params.length)) continue;
      const near = program.functions.find((f) => f.name.toLowerCase() === need || closest(f.name, [need]));
      const at: Spot = near?.at ?? { line: 1, col: 1, length: 1 };
      if (near && near.name !== need) fail(at, `Bu fonksiyonun adı "${need}" olmalı.`, `The name of this function should be "${need}".`);
      fail(at, `Programda "void ${need}()" fonksiyonu yok. Boş da olsa yazılmalı.`, `The program has no "void ${need}()". It has to be there, even if it is empty.`);
    }
    for (const f of program.functions) this.number(f);
    const later = this.program.globals.map((d) => [d, this.declareGlobal(d)] as const);
    for (const [d, v] of later) {
      this.at = d.at;
      this.begin(d, v);
      if (d.stays) {
        this.push(v.slot);
        this.native(stay, 1, true);
      }
    }
    for (const name of ['setup', 'loop']) {
      const again = this.ops.length;
      const id = this.number(program.functions.find((f) => f.name === name && !f.params.length)!);
      this.emit(Op.CALL, id);
      if (this.functions[id]!.gives) this.emit(Op.POP);
      if (name !== 'loop') continue;
      this.native(between, 0, true);
      // A function with this name runs after each loop when something came over the serial line.
      const heard = program.functions.find((f) => f.name === 'serialEvent' && !f.params.length);
      const [line, there] = [this.libNames.get('Serial'), this.methods.get('HardwareSerial')?.get('available')?.[0]];
      if (heard && line && there) {
        this.push(line.value);
        this.native(there.native, 1);
        const nothing = this.jump(Op.JZ);
        this.emit(Op.CALL, this.number(heard));
        if (this.functions[this.number(heard)]!.gives) this.emit(Op.POP);
        this.land(nothing);
      }
      this.emit(Op.JMP, again);
    }
    const locals = this.most;
    // Functions of classes and lambdas join the list while others are written.
    for (let f = this.waiting.shift(); f; f = this.waiting.shift()) this.write(f);
    return {
      code: { ops: Int32Array.from(this.ops), spots: Int32Array.from(this.spots), consts: this.consts, functions: this.functions, natives: this.natives, globals: this.globals, locals },
      warnings: this.warnings.sort((a, b) => a.line - b.line),
      bytes: this.bytes,
      lines: this.lines,
      variables: later.flatMap(([d, v]) => (v.isConst || !canShow(v.type) ? [] : [{ name: d.name, slot: v.slot, type: v.type }])),
    };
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
    if (this.warnings.some((w) => w.line === at.line && w.col === at.col && w.text.en === en)) return;
    this.warnings.push({ line: at.line, col: at.col, length: at.length, text: { tr, en } });
  }

  // Names

  private find(name: string): Var | undefined {
    const near = this.near(name) ?? this.scopes[0]!.get(name);
    if (near) return near;
    // What belongs to the class as a whole
    const cls = this.kin;
    return cls && !name.includes('::') ? this.scopes[0]!.get(`${cls.name}::${name}`) : undefined;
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
    const cls = this.kin;
    const inner = cls ? this.program.functions.filter((f) => f.name === `${cls.name}::${name}`) : [];
    return inner.length ? inner : this.program.functions.filter((f) => f.name === name);
  }

  /** A number with a name of its own. `Lamp::ON` is found under `ON` when an enum stands inside of a class. */
  private named(name: string): { value: number; type: Type } | undefined {
    const { names } = this.program;
    return names.get(name) ?? (name.includes('::') ? names.get(name.replace(/^\w+::/, '')) : undefined);
  }

  private field(name: string): number {
    return this.home?.fields.findIndex((f) => f.name === name) ?? -1;
  }

  private unknown(name: string, at: Spot, isCall: boolean): never {
    const cls = this.home ? undefined : this.kin;
    if (this.around && cls && [...cls.fields, ...cls.methods].some((f) => f.name === name)) fail(at, `"${name}" bu sınıfa ait. İşlevin köşeli parantezine this yaz: [this]`, `"${name}" belongs to this class. Write this into the square brackets: [this]`);
    const { family } = this.setting;
    const lib = Object.entries(this.setting.libraries).find(([header, l]) => header && !this.used.includes(l) && !(family && l.instead?.[family] !== undefined) && (l.functions && Object.keys(l.functions).some((s) => s.includes(` ${name}(`)) || (l.classes && name in l.classes) || (l.objects && name in l.objects) || (l.constants && name in l.constants)));
    if (lib) fail(at, `"${name}" için programın en üstüne #include <${lib[0]}> yaz.`, `Write #include <${lib[0]}> at the top of the program to use "${name}".`);
    const names = function* (this: Compiler) {
      for (const s of this.scopes) yield* s.keys();
      yield* this.program.functions.map((f) => f.name);
      yield* this.libFunctions.keys();
      yield* this.libNames.keys();
      yield* this.program.names.keys();
      yield* this.home?.fields.map((f) => f.name) ?? [];
      yield* this.home?.methods.map((f) => f.name) ?? [];
      yield* ['if', 'while', 'for', 'true', 'false', 'return'];
    }.call(this);
    if (name === 'LED_BUILTIN') fail(at, 'Bu kartta LED_BUILTIN adı yok. Yakmak istediğin LED hangi pindeyse onun numarasını yaz, örneğin 2.', 'This board has no name LED_BUILTIN. Write the number of the pin your LED is on, for example 2.');
    const hint = this.setting.hints?.[name];
    if (hint) fail(at, hint.tr, hint.en);
    const near = closest(name, names);
    if (near) fail(at, `"${name}" bilinmiyor. "${near}" mi demek istedin?${near.toLowerCase() === name.toLowerCase() ? ' Büyük ve küçük harf fark eder.' : ''}`, `"${name}" is unknown. Did you mean "${near}"?${near.toLowerCase() === name.toLowerCase() ? ' Upper and lower case matter.' : ''}`);
    if (isCall) fail(at, `"${name}" adında bir fonksiyon yok.`, `There is no function named "${name}".`);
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
    return t.k === 'array' ? { k: 'ptr', to: t.of } : t;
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
        if (f >= 0) return this.home!.fields[f]!.type;
        const own = this.named(e.name);
        if (own) return own.type;
        const fn = this.mine(e.name)[0];
        if (fn) return { k: 'fn', ret: fn.ret, params: fn.params.map((p) => p.type) };
        const lib = this.libNames.get(e.name);
        if (lib) return lib.type;
        if (this.libFunctions.has(e.name)) fail(e.at, `"${e.name}" bir fonksiyon: parantezleri eksik.`, `"${e.name}" is a function: its brackets are missing.`);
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
        return e.to.k === 'auto' ? this.typeOf(e.args[0]!) : e.to;
      case 'size':
        return this.basic('size_t');
      case 'list':
        return fail(e.at, '{ } ile verilen değerler burada olmaz.', 'Values in { } cannot stand here.');
      case 'lambda':
        // Written right here, while the variables around it are known. The rest jumps over it.
        this.aside(e.fn);
        return { k: 'fn', ret: e.fn.ret, params: e.fn.params.map((p) => p.type) };
      case 'make':
        return { k: 'ptr', to: e.type };
    }
  }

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
    return t.k === 'lib' && !!this.methods.get(t.name)?.has('as_text');
  }
  private saySo(at: Spot): never {
    return fail(at, 'Bu değer sayı da olabilir metin de. Hangisi olduğunu yaz: .as<int>(), .as<float>() ya da .as<const char*>()', 'This value could be a number or a text. Say which one: .as<int>(), .as<float>() or .as<const char*>()');
  }

  /** `lamp.count` where the count belongs to the class as a whole. */
  private shared_(e: Extract<Expr, { k: 'member' }>): Expr | undefined {
    let t = this.typeOf(e.of);
    if (t.k === 'ptr') t = t.to;
    if (t.k !== 'struct' || t.fields.some((f) => f.name === e.name)) return undefined;
    const name = `${t.name}::${e.name}`;
    return this.scopes[0]!.has(name) ? { k: 'name', name, at: e.at } : undefined;
  }

  /** `receiver.command`, a value that a class of a library shows. */
  private libField(e: Extract<Expr, { k: 'member' }>): { type: Type; native: Native } | undefined {
    const t = this.typeOf(e.of);
    const of = e.arrow && t.k === 'ptr' ? t.to : t;
    return of.k === 'lib' ? this.libFields.get(of.name)?.get(e.name) : undefined;
  }

  private member(e: Extract<Expr, { k: 'member' }>): { list: Struct; i: number } {
    let t = this.typeOf(e.of);
    if (e.arrow) {
      if (t.k !== 'ptr') fail(e.at, `Burada "->" yerine "." yazılır.`, `Write "." instead of "->" here.`);
      t = t.to;
    } else if (t.k === 'ptr' && (t.to.k === 'struct' || t.to.k === 'lib')) fail(e.at, `Bu bir adres: "." yerine "->" yaz.`, `This is an address: write "->" instead of ".".`);
    if (t.k !== 'struct') return fail(e.at, `${sentence(named(t).tr)}, içinde "${e.name}" yok.`, `This is ${named(t).en} and has no "${e.name}".`);
    const name = this.aliases.get(`${t.name}.${e.name}`) ?? e.name;
    const i = t.fields.findIndex((f) => f.name === name);
    if (i >= 0) return { list: t, i };
    if (t.methods.some((f) => f.name === e.name)) fail(e.at, `"${e.name}" bir fonksiyon: parantezleri eksik.`, `"${e.name}" is a function: its brackets are missing.`);
    const near = closest(e.name, [...t.fields.map((f) => f.name), ...t.methods.map((f) => f.name)]);
    return fail(e.at, `"${t.name}" içinde "${e.name}" yok.${near ? ` "${near}" mi demek istedin?` : ''}`, `"${t.name}" has no "${e.name}".${near ? ` Did you mean "${near}"?` : ''}`);
  }

  // Values

  /** A number that is known before the program runs. */
  private known(e: Expr): number | undefined {
    if (e.k === 'num') return e.value;
    if (e.k === 'name') {
      const v = this.find(e.name);
      if (v) return v.value;
      if (this.field(e.name) >= 0) return undefined;
      const own = this.named(e.name)?.value;
      if (own !== undefined) return own;
      const lib = this.libNames.get(e.name)?.value;
      return typeof lib === 'number' ? lib : undefined;
    }
    if (e.k === 'size') return sizeOf(e.type ?? this.typeOf(e.of!), this.sizes);
    if (e.k === 'unary' && (e.op === '-' || e.op === '~' || e.op === '+')) {
      const v = this.known(e.of);
      const t = v === undefined ? undefined : this.typeOf(e);
      return t && isNum(t) ? fit(e.op === '-' ? 0 - v! : e.op === '~' ? ~v! : v!, t) : undefined;
    }
    if (e.k !== 'binary' || !['+', '-', '*', '/', '%', '<<', '&', '|'].includes(e.op)) return undefined;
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
        if (v || this.field(e.name) >= 0) return this.load(this.place(e));
        const fn = this.mine(e.name)[0];
        if (fn) this.push(this.fnRef(fn));
        else this.push(this.libNames.get(e.name)!.value);
        return type;
      }
      case 'member':
        if (this.shared_(e)) return this.value(this.shared_(e)!);
        this.owner(e);
        if (this.libField(e)) this.native(this.libField(e)!.native, 1);
        else this.emit(Op.FIELD, this.member(e).i);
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
        this.truth(e.test);
        const no = this.jump(Op.JZ);
        this.into(e.yes, type);
        const end = this.jump(Op.JMP);
        this.land(no);
        this.into(e.no, type);
        this.land(end);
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
      case 'make': {
        if (e.n) {
          const n = this.known(e.n);
          if (n === undefined) {
            if (this.lively(e.type)) fail(e.n.at, 'Bu türden kaç tane yapılacağı önceden belli olmalı: sabit bir sayı yaz.', 'The number of objects of this kind has to be known in advance: write a fixed number.');
            const one = this.factory(e.type, e.at);
            const most = Math.floor((this.sizes.int === 2 ? 8_192 : 300_000) / sizeOf(e.type, this.sizes));
            this.whole(e.n);
            this.native((m: Machine, count: number) => (count < 0 || count > most ? m.stop(`Bu liste için yer yok: ${count} öğe isteniyor.`, `There is no room for this list: ${count} items are asked for.`) : new Ref(Array.from({ length: count }, () => one(m)), 0)), 1);
            return type;
          }
          this.fresh({ k: 'array', of: e.type, n }, e.at);
          this.push(0);
          this.emit(Op.MAKEREF);
        } else {
          this.emit(Op.MAKE, this.constant(() => [0]));
          this.emit(Op.DUP);
          this.push(0);
          this.create(e.type, e.args, e.at);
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

  /** Puts the struct on the stack that `x.name` or `x->name` belongs to. */
  private owner(e: Extract<Expr, { k: 'member' }>): void {
    this.value(e.of);
    if (!e.arrow) return;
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
      if (f < 0) return undefined;
      this.self();
      this.push(f);
      return { k: 'at', type: this.home!.fields[f]!.type };
    }
    if (e.k === 'member') {
      const shared = this.shared_(e);
      if (shared) return this.tryPlace(shared);
      if (this.libField(e)) return undefined;
      const { list, i } = this.member(e);
      this.owner(e);
      this.push(i);
      return { k: 'at', type: list.fields[i]!.type };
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
    if (e.k === 'call' && this.callRet(e).k === 'ref') {
      this.call(e, false, true);
      this.emit(Op.OPEN);
      return { k: 'at', type: this.typeOf(e) };
    }
    return undefined;
  }

  private hasPlace(e: Expr): boolean {
    if (e.k === 'name') {
      const v = this.find(e.name);
      return v ? !v.bare : this.field(e.name) >= 0;
    }
    if (e.k === 'member') return !this.libField(e);
    if (e.k === 'index') return this.indexed(e) ? this.hasPlace(this.indexed(e)!) : this.typeOf(e.of).k !== 'string';
    if (e.k === 'unary') return e.op === '*' ? this.typeOf(e.of).k !== 'fn' : e.op === '++' || e.op === '--';
    return e.k === 'call' && this.callRet(e).k === 'ref';
  }

  private place(e: Expr): Place {
    const p = this.at_(e.at, () => this.tryPlace(e));
    if (p) return p;
    return fail(e.at, 'Buraya değer verilemez: solda bir değişken olmalı.', 'Nothing can be stored here: a variable has to stand on the left.');
  }

  /** Values declared with `const` stay as they are. */
  private writable(e: Expr): void {
    if (e.k === 'name') {
      const v = this.find(e.name);
      if (v?.where === 'taken' && v.type.k !== 'ref' && !v.isConst && !this.taken!.how.mutable) fail(e.at, `İşlev "${e.name}" değişkeninin yalnız kopyasını aldı, o değişmez. Kendisini almak için köşeli paranteze [&${e.name}] yaz.`, `This function took only a copy of "${e.name}", which cannot change. Write [&${e.name}] into the square brackets to take the variable itself.`);
      if (v?.isConst && v.type.k !== 'ptr') fail(e.at, `"${e.name}" bir sabit (const), değeri değiştirilemez.`, `"${e.name}" is a constant (const), its value cannot change.`);
      if (!v && this.field(e.name) < 0 && (this.program.names.has(e.name) || this.libNames.has(e.name))) fail(e.at, `"${e.name}" bir sabit, değeri değiştirilemez.`, `"${e.name}" is a constant, its value cannot change.`);
    } else if (e.k === 'index' && e.of.k === 'name' && this.find(e.of.name)?.isConst && this.find(e.of.name)!.type.k === 'array') this.writable(e.of);
    else if (e.k === 'num') fail(e.at, 'Solda bir sayı var. Değer soldaki değişkene verilir: x = 5;', 'There is a number on the left. A value goes into the variable on the left: x = 5;');
  }

  private load(p: Place): Type {
    if (p.k === 'at') this.emit(Op.GET);
    else this.emit(p.k === 'local' ? Op.LOAD : Op.GLOAD, p.slot);
    return p.type;
  }

  private store(p: Place, keep = false): void {
    if (p.k === 'at') return this.emit(keep ? Op.SETK : Op.SET);
    if (keep) this.emit(Op.DUP);
    this.emit(p.k === 'local' ? Op.STORE : Op.GSTORE, p.slot);
  }

  private address(p: Place): void {
    if (p.k === 'at') this.emit(Op.MAKEREF);
    else this.emit(p.k === 'local' ? Op.REF : Op.GREF, p.slot);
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
    if (isNum(t) || t.k === 'ptr' || t.k === 'fn') return;
    if (t.k === 'array') return;
    fail(e.at, `Koşul için sayı ya da true/false gerekir, bu ${named(t).tr}.${t.k === 'string' ? ' Uzunluğuna bakmak için .length() yaz.' : ''}`, `A condition needs a number or true/false, but this is ${named(t).en}.${t.k === 'string' ? ' Write .length() to look at its length.' : ''}`);
  }

  /** Whether an object of a library stands for yes: `if (client)`. The object says so, or its class has a method for it. */
  private flag(name: string): void {
    const own = this.methods.get(name)?.get('truth')?.[0]?.native;
    this.native(own ? (m, v: { truth?: () => boolean }) => Number(v?.truth ? v.truth() : own(m, v as never)) : toFlag, 1);
  }

  /** Puts a value on the stack as the given type. */
  private into(e: Expr, to: Type): void {
    if (e.k === 'list') return this.at_(e.at, () => this.filled(to, e));
    if (to.k === 'ref') return this.reference(e, to.to);
    // Written numbers change their type right here.
    const known = isNum(to) ? this.known(e) : undefined;
    if (known !== undefined && isNum(to)) {
      const from = this.typeOf(e) as Num;
      const v = to.name === 'bool' ? Number(!!known) : fit(from.float && !to.float ? Math.trunc(known) : known, to);
      if (!to.float && to.name !== 'bool' && Math.abs(v - known) >= 1 && !(known >= 0 && known < 2 ** (to.size * 8) && to.size < 4) && !(known < 0 && !to.signed)) this.warn(e.at, `${known} sayısı ${typeName(to)} türüne sığmıyor ve ${v} oluyor.`, `The number ${known} does not fit into ${typeName(to)} and becomes ${v}.`);
      return this.push(v);
    }
    const from = this.value(e);
    this.at_(e.at, () => this.convert(from, to, e));
  }

  /** An address for a variable with `&`. A value without a place gets one. */
  private reference(e: Expr, to: Type): void {
    const from = this.typeOf(e);
    if (this.hasPlace(e) && (sameType(from, to) || (from.k === 'array' && to.k === 'array'))) return this.address(this.place(e));
    const slot = this.slot();
    this.into(e, to);
    this.emit(Op.STORE, slot);
    this.emit(Op.REF, slot);
  }

  private serving(from: Type, to: Type): boolean {
    return from.k === 'lib' && to.k === 'lib' && from.name !== to.name && takesAll(to) && serves(this.methods.get(from.name), to.name);
  }
  /** Makes what lies on the stack fit for a function that wants a Print or a Stream. */
  private face(from: Type, to: Type): void {
    const native = this.serving(from, to) && from.k === 'lib' ? facing(this.methods.get(from.name)!) : undefined;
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
    if (to.k === 'string') {
      if (from.k === 'string') return;
      if (isChars(from)) {
        if (from.k === 'array') this.decay();
        return this.native(charsText, 1);
      }
      if (isNum(from) && from.name === 'char') fail(e.at, `Tek tırnak içindeki bir harf (char) kendiliğinden String olmaz. Çift tırnak kullan: "a". Değişkeni String(…) içine yaz.`, 'A single character (char) does not turn into a String by itself. Use double quotes: "a". Put a variable into String(…).');
      if (isNum(from)) fail(e.at, `Bir sayı kendiliğinden metin olmaz. String(…) içine yaz.`, 'A number does not turn into a text by itself. Put it into String(…).');
    }
    if (to.k === 'ptr') {
      if (from.k === 'array' && (sameType(from.of, to.to) || to.to.k === 'void' || alike(from.of, to.to))) return this.decay();
      if (from.k === 'ptr' && this.serving(from.to, to.to)) return this.face(from.to, to.to);
      if (from.k === 'ptr' && (sameType(from.to, to.to) || to.to.k === 'void' || from.to.k === 'void' || alike(from.to, to.to))) return;
      if (from.k === 'string' && isChars(to)) fail(e.at, 'Burada char* gerekiyor. String için sonuna .c_str() yaz.', 'A char* is needed here. Write .c_str() behind the String.');
      if (isNum(from) && this.known(e) === 0) return;
    }
    if (to.k === 'struct' && from.k === 'struct' && from.name === to.name) return this.emit(Op.COPY);
    if (to.k === 'lib' && from.k === 'lib' && (from.name === to.name || this.serving(from, to))) {
      if (from.name !== to.name) return this.face(from, to);
      // Two variables share one object, unless the class says how to make a second one: an address is a value.
      const second = this.methods.get(to.name)?.get(`as_${to.name}`)?.[0];
      if (second && this.hasPlace(e)) this.native(second.native, 1);
      return;
    }
    if (to.k === 'fn' && from.k === 'fn') return;
    if (to.k === 'fn' && from.k === 'ptr' && e.k === 'null') return;
    if (to.k === 'array' && from.k === 'array' && sameType(from.of, to.of)) fail(e.at, 'Bir liste "=" ile kopyalanmaz. Öğeleri bir döngüyle tek tek kopyala.', 'A list is not copied with "=". Copy its items one by one in a loop.');
    if (isNum(to) && to.name === 'bool' && (from.k === 'ptr' || from.k === 'fn')) return this.emit(Op.BOOL);
    if (isNum(to) && to.name === 'bool' && from.k === 'lib') return this.flag(from.name);
    if (to.k === 'struct') {
      const maker = to.makers.find((m) => m.params.length === 1);
      if (maker) return this.makeFrom(to, maker, from, e);
    }
    if (from.k === 'void') fail(e.at, 'Bu fonksiyon değer vermiyor (void), burada değer gerekiyor.', 'This function gives nothing back (void), but a value is needed here.');
    fail(e.at, `Burada ${named(to).tr} gerekiyor, bu ${named(from).tr}.${from.k === 'string' && isNum(to) ? ' Sayıya çevirmek için .toInt() ya da .toFloat() yaz.' : ''}`, `This should be ${named(to).en}, but it is ${named(from).en}.${from.k === 'string' && isNum(to) ? ' Write .toInt() or .toFloat() to get a number.' : ''}`);
  }

  private decay(): void {
    this.push(0);
    this.emit(Op.MAKEREF);
  }

  /** A struct made from one value, which lies on the stack already. */
  private makeFrom(to: Struct, maker: Fn, from: Type, e: Expr): void {
    const slot = this.slot();
    this.convert(from, maker.params[0]!.type, e);
    this.emit(Op.STORE, slot);
    this.emit(Op.MAKE, this.constant(this.factory(to, e.at)));
    this.emit(Op.DUP);
    this.emit(Op.LOAD, slot);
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
    else if (from.size < to.size && (to.signed || !from.signed)) return;
    else if (from.size === to.size && from.signed === to.signed) return;
    this.wrap(to);
  }

  private wrap(t: Num): void {
    if (t.float) {
      if (t.size === 4) this.emit(Op.F32);
    } else this.emit(t.size === 8 ? Op.W64 : WRAPS[kindOf(t)]!);
  }

  /** Turns what lies on the stack into a text. */
  private toText(t: Type, at: Spot): void {
    if (t.k === 'string') return;
    if (isChars(t)) {
      if (t.k === 'array') this.decay();
      return this.native(charsText, 1);
    }
    if (this.open(t)) this.saySo(at);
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
      this.truth(e.b);
      this.emit(Op.BOOL);
      const end = this.jump(Op.JMP);
      this.land(short);
      this.push(op === '&&' ? 0 : 1);
      this.land(end);
      return type;
    }
    const [a, b] = [this.typeOf(e.a), this.typeOf(e.b)];
    const compares: Record<string, number> = { '==': Op.EQ, '!=': Op.NE, '<': Op.LT, '>': Op.GT, '<=': Op.LE, '>=': Op.GE };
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
      if (isChars(x) && isChars(y)) this.warn(e.at, 'char metinleri "==" ile karşılaştırılmaz: yalnız adreslerine bakar. strcmp(a, b) == 0 yaz ya da String kullan.', 'char texts are not compared with "==": it only looks at their addresses. Write strcmp(a, b) == 0 or use String.');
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
      return fail(e.at, `${sentence(named(a).tr)} ile ${named(b).tr} karşılaştırılamaz.`, `${sentence(named(a).en)} and ${named(b).en} cannot be compared.`);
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
    if (to.size === 8 && '&|^'.includes(op)) return this.native(WIDE[to.signed ? 'signed' : 'whole'][op]!, 2);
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
        this.into(e.from, to);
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
    if (to.k === 'struct' || to.k === 'lib') {
      const from = e.args.length === 1 && e.args[0]!.k !== 'list' ? this.typeOf(e.args[0]!) : undefined;
      if (from && sameType(from, to)) return void this.value(e.args[0]!);
      if (from && this.turned(from, to)) return this.into(e.args[0]!, to);
      return this.create(to, e.args, e.at);
    }
    let [a, ...rest] = e.args;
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
    const t = this.typeOf(a);
    if (isNum(to) && isNum(t)) return this.into(a, to);
    if (to.k === 'void') return this.drop(a);
    if (to.k === 'ptr' && (t.k === 'ptr' || t.k === 'array')) {
      const inner = this.decayed(t) as { to: Type };
      if (!sameType(inner.to, to.to) && inner.to.k !== 'void' && to.to.k !== 'void' && !alike(inner.to, to.to) && !this.serving(inner.to, to.to)) {
        this.into(a, inner as Type);
        // Lists hold whole items here, so the bytes of a longer number are taken apart when somebody looks at them.
        return this.native((m: Machine, ref: unknown) => (ref instanceof Ref ? seenAs(m, ref, inner.to, to.to) : ref), 1);
      }
      return this.into(a, this.decayed(t));
    }
    if (isNum(to) && t.k === 'ptr') fail(e.at, 'Adresler burada sayı olarak kullanılamaz.', 'Addresses cannot be used as numbers here.');
    this.into(a, to);
  }

  // Making things

  /** A value that nobody has set yet. */
  private factory(t: Type, at: Spot): (m: Machine) => unknown {
    if (t.k === 'array') {
      const one = this.factory(t.of, at);
      const { n } = t;
      return (m) => Array.from({ length: n }, () => one(m));
    }
    if (t.k === 'struct') {
      if (!t.fields.length && !this.program.structs.includes(t)) fail(at, `"${t.name}" henüz tanımlanmadı.`, `"${t.name}" is not described yet.`);
      const all = t.fields.map((f) => this.factory(f.type, at));
      return (m) => (all.length ? all.map((f) => f(m)) : [0]);
    }
    if (t.k === 'string') return () => '';
    if (t.k === 'lib') {
      const maker = this.makers.get(t.name)!.find((s) => s.params.every((p) => p.init !== undefined));
      if (!maker) {
        const s = this.makers.get(t.name)![0]!;
        fail(at, `"${t.name}" başlarken değer ister: ${t.name} ad${s.text}`, `"${t.name}" needs values to start with: ${t.name} name${s.text}`);
      }
      const make = maker.native as unknown as (m: Machine, ...v: unknown[]) => unknown;
      const values = maker.params.map((p) => p.init);
      return (m) => make(m, ...values);
    }
    return () => 0;
  }

  /** Does something have to run when a value of this type is made? */
  private lively(t: Type): boolean {
    if (t.k === 'array') return this.lively(t.of);
    return t.k === 'struct' && (t.makers.length > 0 || t.fields.some((f) => f.init || this.lively(f.type)));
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
    this.pass(maker.params.map((p) => ({ type: p.type, ...(p.init && { init: p.init }) })), []);
    this.emit(Op.CALL, this.number(maker));
  }

  /** The constructor for these values. One without values comes from nowhere if the class has none. */
  private maker(t: Struct, args: Expr[], at: Spot): Fn {
    if (!t.makers.length && !args.length) {
      let quiet = this.quiet.get(t);
      if (!quiet) this.quiet.set(t, (quiet = { name: t.name, at: this.program.functions[0]!.at, ret: VOID, params: [], of: t, body: { k: 'empty', at: this.program.functions[0]!.at } }));
      return quiet;
    }
    const maker = this.choose(t.makers.map((m) => ({ item: m, params: m.params.map((p) => p.type), least: m.params.findIndex((p) => p.init) })), args);
    if (maker) return maker;
    const first = t.makers[0] ?? { params: [] as Fn['params'] };
    return fail(at, `"${t.name}" bu değerlerle başlatılamaz. Beklenen: ${t.name}(${first.params.map((p) => `${typeName(p.type)} ${p.name}`).join(', ')})`, `"${t.name}" cannot start with these values. Expected: ${t.name}(${first.params.map((p) => `${typeName(p.type)} ${p.name}`).join(', ')})`);
  }

  /** Constructors of classes that have none but whose fields start with a value. */
  private readonly quiet = new Map<Struct, Fn>();

  /** Makes a struct or an object of a library from values. */
  private create(t: Type, args: Expr[], at: Spot): void {
    if (t.k === 'struct') {
      this.emit(Op.MAKE, this.constant(this.factory(t, at)));
      if (!t.makers.length && args.length) return this.fields(t, args, at);
      const maker = this.maker(t, args, at);
      this.emit(Op.DUP);
      this.pass(maker.params.map((p) => ({ type: p.type, ...(p.init && { init: p.init }) })), args);
      return this.emit(Op.CALL, this.number(maker));
    }
    if (t.k === 'lib') {
      const list = this.makers.get(t.name)!;
      const s = this.pick(list, args);
      if (!s) return fail(at, `"${t.name}" bu değerlerle başlatılamaz. Doğrusu: ${list.map((x) => t.name + x.text).join(' ya da ')}`, `"${t.name}" cannot start with these values. It is written: ${list.map((x) => t.name + x.text).join(' or ')}`);
      return this.callNative(s, args, false);
    }
    if (args.length > 1) fail(at, 'Burada tek değer olur.', 'Only one value fits here.');
    if (args.length) this.into(args[0]!, t);
    else this.fresh(t, at);
  }

  /** `{"apple", 5}` */
  private fields(t: Struct, items: Expr[], at: Spot): void {
    if (items.length > t.fields.length) fail(items[t.fields.length]!.at, `"${t.name}" ${t.fields.length} değer alır.`, `"${t.name}" takes ${t.fields.length} values.`);
    t.fields.forEach((f, i) => {
      const item = items[i] ?? f.init;
      if (!item && !this.lively(f.type)) return;
      this.emit(Op.DUP);
      this.push(i);
      if (!item) this.fresh(f.type, at);
      else if (item.k === 'text' && f.type.k === 'array') this.chars(f.type, item);
      else this.into(item, f.type);
      this.emit(Op.SET);
    });
  }

  /** The value of `{1, 2, 3}` for this type. */
  private filled(t: Type, e: Extract<Expr, { k: 'list' }>): void {
    if (t.k === 'array') {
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
    if (t.k === 'struct') return this.create(t, e.items, e.at);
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
      this.reference(d.init, t.to);
    } else if (d.args) {
      if (t.k === 'struct' || t.k === 'lib') this.create(t, d.args, d.at);
      else if (d.args.length === 1) this.into(d.args[0]!, t);
      else fail(d.at, `"${d.name}" tek değer alır.`, `"${d.name}" takes one value.`);
    } else if (!d.init) {
      this.fresh(t, d.at);
    } else if (d.init.k === 'text' && t.k === 'array') this.chars(t, d.init);
    else this.into(d.init, t);
    this.emit(v.where === 'local' ? Op.STORE : Op.GSTORE, v.slot);
  }

  private variable(d: Decl, where: Var['where'], slot: number): Var {
    let { type } = d;
    const inner = type.k === 'ref' || type.k === 'ptr' ? type.to : type;
    if (inner.k === 'auto') {
      if (!d.init || d.init.k === 'list') return fail(d.at, '"auto" için hemen bir değer gerekir: auto x = 5;', '"auto" needs a value at once: auto x = 5;');
      const from = this.decayed(this.typeOf(d.init));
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
      const v = this.variable(d, 'global', this.globals++);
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
      const inner = this.fits(e, to.to);
      return inner === undefined ? undefined : inner + (this.hasPlace(e) ? 0 : 0.5);
    }
    if (e.k === 'list') return to.k === 'array' || to.k === 'struct' || to.k === 'lib' || to.k === 'ptr' ? 1 : e.items.length === 1 ? 2 : undefined;
    const from = this.typeOf(e);
    if (this.turned(from, to)) return 5;
    if (isNum(to)) {
      if (from.k === 'lib' && to.name === 'bool') return 5;
      if ((from.k === 'ptr' || from.k === 'fn') && to.name === 'bool') return 5;
      if (!isNum(from)) return undefined;
      if (sameType(from, to)) return 0;
      if (!!from.float !== !!to.float) return to.float ? 3 : 4;
      const grown = this.grown(from);
      if (sameType(grown, to)) return 1;
      return from.size <= to.size ? (from.signed === to.signed ? 1.5 : 2) : 3;
    }
    if (to.k === 'string') return from.k === 'string' ? 0 : isChars(from) ? 1 : undefined;
    if (to.k === 'ptr') {
      if (e.k === 'null') return 1;
      const x = this.decayed(from);
      if (x.k !== 'ptr') return isNum(from) && this.known(e) === 0 ? 5 : undefined;
      return sameType(x.to, to.to) ? 0 : to.to.k === 'void' || x.to.k === 'void' ? 3 : alike(x.to, to.to) || this.serving(x.to, to.to) ? 2 : undefined;
    }
    if (to.k === 'fn') return from.k === 'fn' ? 0 : e.k === 'null' ? 1 : undefined;
    if (to.k === 'lib') {
      const x = from.k === 'ptr' ? from.to : from;
      return x.k !== 'lib' ? undefined : x.name === to.name ? 0 : this.serving(x, to) ? 1 : undefined;
    }
    if (sameType(from, to)) return 0;
    return to.k === 'struct' && to.makers.some((m) => m.params.length === 1 && this.fits(e, m.params[0]!.type) === 0) ? 4 : undefined;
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
  private callee(e: Extract<Expr, { k: 'call' }>): { k: 'own'; fn: Fn; self?: Expr | 'this' } | { k: 'lib'; s: Signature; self?: Expr } | { k: 'string'; s: Signature; self: Expr } | { k: 'value'; type: Type & { k: 'fn' } } {
    const known = this.callees.get(e);
    if (known) return known as never;
    const found = this.findCallee(e);
    this.callees.set(e, found);
    return found as never;
  }
  private readonly callees = new Map<Expr, unknown>();

  private findCallee(e: Extract<Expr, { k: 'call' }>): unknown {
    const { of, args } = e;
    const own = (list: Fn[]) => this.choose(list.map((f) => ({ item: f, params: f.params.map((p) => p.type), least: f.params.findIndex((p) => p.init) })), args);
    if (of.k === 'member') {
      let t = this.typeOf(of.of);
      if (of.arrow && t.k === 'ptr') t = t.to;
      else if (!of.arrow && t.k === 'ptr' && (t.to.k === 'struct' || t.to.k === 'lib')) fail(of.at, 'Bu bir adres: "." yerine "->" yaz.', 'This is an address: write "->" instead of ".".');
      if (t.k === 'struct') {
        const list = t.methods.filter((f) => f.name === of.name);
        const still = list.length ? [] : this.program.functions.filter((f) => f.name === `${t.name}::${of.name}`);
        if (still.length) {
          const fn = own(still);
          return fn ? { k: 'own', fn } : this.wrongArgs(of.at, of.name, still.map((f) => f.params.map((p) => `${typeName(p.type)} ${p.name}`)), args);
        }
        if (!list.length) {
          const { list: s, i } = this.member(of);
          const field = s.fields[i]!.type;
          if (field.k === 'fn') return { k: 'value', type: field };
          fail(of.at, `"${of.name}" bir fonksiyon değil.`, `"${of.name}" is not a function.`);
        }
        const fn = own(list);
        return fn ? { k: 'own', fn, self: of.of } : this.wrongArgs(of.at, of.name, list.map((f) => f.params.map((p) => `${typeName(p.type)} ${p.name}`)), args);
      }
      const table = t.k === 'lib' ? this.methods.get(t.name) : t.k === 'string' ? this.methods.get('String') : undefined;
      if (!table) return fail(of.at, `${sentence(named(t).tr)}, "${of.name}" komutu yok.`, `This is ${named(t).en} and has no "${of.name}".`);
      const list = table.get(of.name);
      if (!list) {
        const near = closest(of.name, table.keys());
        return fail(of.at, `"${typeName(t)}" içinde "${of.name}" ${near ? `yok. "${near}" mi demek istedin?` : 'burada yok.'}`, `"${typeName(t)}" has no "${of.name}" here.${near ? ` Did you mean "${near}"?` : ''}`);
      }
      const s = this.pick(list, args);
      if (!s) return this.wrongArgs(of.at, of.name, list.map((x) => x.params.map((p) => p.name)), args);
      return { k: t.k === 'string' ? 'string' : 'lib', s, self: of.of };
    }
    if (of.k !== 'name') {
      const t = this.typeOf(of);
      return t.k === 'fn' ? { k: 'value', type: t } : fail(of.at, 'Bu bir fonksiyon değil.', 'This is not a function.');
    }
    const v = this.find(of.name);
    const vt = v && (v.type.k === 'ref' ? v.type.to : v.type);
    if (vt) return vt.k === 'fn' ? { k: 'value', type: vt } : fail(of.at, `"${of.name}" bir değişken, fonksiyon gibi çağrılamaz.`, `"${of.name}" is a variable and cannot be called like a function.`);
    const mine = this.home?.methods.filter((f) => f.name === of.name) ?? [];
    if (mine.length) {
      const fn = own(mine);
      return fn ? { k: 'own', fn, self: 'this' } : this.wrongArgs(of.at, of.name, mine.map((f) => f.params.map((p) => `${typeName(p.type)} ${p.name}`)), args);
    }
    const list = this.mine(of.name);
    if (list.length) {
      const fn = own(list);
      return fn ? { k: 'own', fn } : this.wrongArgs(of.at, of.name, list.map((f) => f.params.map((p) => `${typeName(p.type)} ${p.name}`)), args);
    }
    const libs = this.libFunctions.get(of.name);
    if (!libs) return this.unknown(of.name, of.at, true);
    const s = this.pick(libs, args);
    return s ? { k: 'lib', s } : this.wrongArgs(of.at, of.name, libs.map((x) => x.params.map((p) => p.name)), args);
  }

  private wrongArgs(at: Spot, name: string, lists: string[][], args: Expr[]): never {
    // A mistake inside of a value is the better message.
    for (const a of args) if (a.k !== 'list' && this.open(this.typeOf(a))) this.saySo(a.at);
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

  private pass(params: { type: Type; init?: Expr }[], args: Expr[]): void {
    params.forEach((p, i) => this.into(args[i] ?? p.init!, p.type));
  }

  /** `address`: a function that gives a reference leaves it as it is. */
  private call(e: Extract<Expr, { k: 'call' }>, drop: boolean, address = false): void {
    this.at_(e.at, () => {
      const c = this.callee(e);
      if (c.k === 'own') {
        if (c.self === 'this') this.self();
        else if (c.self) {
          const t = this.value(c.self);
          if (t.k === 'ptr') this.emit(Op.OPEN, Op.GET);
        }
        this.pass(c.fn.params.map((p) => ({ type: p.type, ...(p.init && { init: p.init }) })), e.args);
        const id = this.number(c.fn);
        this.emit(Op.CALL, id);
        if (this.functions[id]!.gives) {
          if (drop) this.emit(Op.POP);
          else if (c.fn.ret.k === 'ref' && !address) this.emit(Op.OPEN, Op.GET);
        }
        return;
      }
      if (c.k === 'value') {
        this.value(e.of);
        if (e.args.length !== c.type.params.length) this.wrongArgs(e.at, e.of.k === 'name' ? e.of.name : '…', [c.type.params.map(typeName)], e.args);
        this.pass(c.type.params.map((type) => ({ type })), e.args);
        this.emit(Op.CALLV, e.args.length);
        if (c.type.ret.k !== 'void' && c.type.ret.k !== 'auto' && drop) this.emit(Op.POP);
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
        const t = this.value(a);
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
      const t = this.value(a);
      if (this.open(t)) this.saySo(a.at);
      if (t.k === 'array') this.decay();
      const d = this.decayed(t);
      // printf cannot see what kind of bytes an address leads to: "%s" takes a `uint8_t*` as well.
      this.push(this.shared(d.k === 'ptr' && isNum(d.to) && d.to.size === 1 ? { k: 'ptr', to: this.basic('char') } : d));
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
    let id = this.numbers.get(fn);
    if (id === undefined) {
      if (!fn.body) return fail(fn.at, `"${fn.name}" fonksiyonunun içi yazılmamış.`, `The function "${fn.name}" has no body.`);
      id = this.functions.push({ name: fn.name.startsWith('[') ? 'işlev' : fn.name, start: 0, params: fn.params.length + (fn.of ? 1 : 0), locals: 0, gives: fn.ret.k !== 'void' && fn.ret.k !== 'auto' }) - 1;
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
    const { scopes, locals, most, breaks, continues, at, fn: outer, around, taken } = this;
    this.breaks = [];
    this.continues = [];
    const past = this.jump(Op.JMP);
    this.write(fn);
    this.land(past);
    Object.assign(this, { scopes, locals, most, breaks, continues, at, fn: outer, around, taken });
  }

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

  private write(fn: Fn): void {
    if (this.written.has(fn)) return;
    this.written.add(fn);
    const info = this.functions[this.numbers.get(fn)!]!;
    info.start = this.ops.length;
    this.at = fn.at;
    const how = takings.get(fn);
    this.around = how && { fn: this.fn, scopes: this.scopes, around: this.around, taken: this.taken };
    this.taken = undefined;
    this.fn = fn;
    this.locals = this.most = 0;
    const scope = new Map<string, Var>();
    this.scopes = [this.scopes[0]!, scope];
    if (fn.of) this.slot();
    for (const p of fn.params) {
      const twin = scope.has(p.name) && p.name;
      if (twin) fail(p.at, `"${p.name}" adı iki kez kullanılmış.`, `The name "${p.name}" is used twice.`);
      scope.set(p.name, { where: 'local', slot: this.slot(), type: p.type });
    }
    if (how) {
      const slot = this.slot();
      this.takes.set(fn, (this.taken = { how, slot, list: [] }));
      if (how.all || how.self || how.names.size) {
        this.native(unbundle, 0);
        this.emit(Op.STORE, slot);
      }
    }
    if (fn.of && (fn.of.makers.includes(fn) || this.quiet.get(fn.of) === fn)) this.startFields(fn);
    this.statement(fn.body!);
    if (fn.ret.k === 'auto') fn.ret = VOID;
    if (info.gives) {
      if (!ends(fn.body!)) {
        this.warn(fn.at, `"${fn.name}" değer vermeli (${typeName(fn.ret)}) ama bir yolda "return" yok.`, `"${fn.name}" should give a value back (${typeName(fn.ret)}), but one way through it has no "return".`);
        this.fresh(fn.ret.k === 'ref' ? this.int : fn.ret, fn.at);
        this.emit(Op.RETV);
      }
    } else this.emit(Op.RET);
    info.locals = this.most;
    this.fn = this.around = this.taken = undefined;
    this.scopes = [this.scopes[0]!];
  }

  private startFields(fn: Fn): void {
    const { fields } = fn.of!;
    for (const s of fn.starts ?? []) if (!fields.some((f) => f.name === s.name)) fail(s.at, `"${fn.of!.name}" içinde "${s.name}" yok.`, `"${fn.of!.name}" has no "${s.name}".`);
    fields.forEach((f, i) => {
      const start = fn.starts?.find((s) => s.name === f.name);
      if (!start && !f.init && !this.lively(f.type)) return;
      this.emit(Op.LOAD, 0);
      this.push(i);
      if (start) this.create(f.type, start.args, start.at);
      else if (f.init) f.init.k === 'text' && f.type.k === 'array' ? this.chars(f.type, f.init) : this.into(f.init, f.type);
      else this.fresh(f.type, fn.at);
      this.emit(Op.SET);
    });
  }

  /** Works something out only for what it does. */
  private drop(e: Expr): void {
    this.at_(e.at, () => {
      if (e.k === 'assign') return this.assign(e, false);
      if (e.k === 'call') return this.call(e, true);
      if (e.k === 'post') return this.step(e.of, e.op === '++' ? 1 : -1, 'none', e.at);
      if (e.k === 'unary' && (e.op === '++' || e.op === '--')) return this.step(e.of, e.op === '++' ? 1 : -1, 'none', e.at);
      if (e.k === 'binary' && e.op === ',') {
        this.drop(e.a);
        return this.drop(e.b);
      }
      if (e.k === 'name' && this.typeOf(e).k === 'fn') this.warn(e.at, `"${e.name}" çağrılmıyor: parantezleri eksik. ${e.name}(); yaz.`, `"${e.name}" is not called: its brackets are missing. Write ${e.name}();`);
      const t = this.value(e);
      if (t.k !== 'void') this.emit(Op.POP);
    });
  }

  private block(list: Stmt[]): void {
    this.scopes.push(new Map());
    const before = this.locals;
    for (const s of list) this.statement(s);
    this.locals = before;
    this.scopes.pop();
  }

  private statement(s: Stmt): void {
    this.at = s.at;
    if (s.k !== 'block' && s.k !== 'empty') {
      this.emit(Op.LINE, s.at.line);
      this.lines.add(s.at.line);
    }
    switch (s.k) {
      case 'empty':
        return;
      case 'expr':
        return this.drop(s.e);
      case 'block':
        return this.block(s.list);
      case 'decl':
        for (const d of s.list) this.declareLocal(d);
        return;
      case 'if': {
        this.truth(s.test);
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
        this.truth(s.test);
        const end = this.jump(Op.JZ);
        this.loop(s.body, () => this.emit(Op.JMP, again), () => again);
        this.land(end);
        return this.leave();
      }
      case 'do': {
        const again = this.ops.length;
        this.loop(s.body, () => {
          this.at = s.test.at;
          this.truth(s.test);
          const end = this.jump(Op.JZ);
          this.emit(Op.JMP, again);
          this.land(end);
        });
        return this.leave();
      }
      case 'for': {
        this.scopes.push(new Map());
        const before = this.locals;
        if (s.first?.k === 'decl') for (const d of s.first.list) this.declareLocal(d);
        else if (s.first?.k === 'expr') this.drop(s.first.e);
        const again = this.ops.length;
        if ((!s.test || this.known(s.test)) && !s.step && nothing(s.body)) this.native(rest, 0, true);
        const end = s.test && (this.truth(s.test), this.jump(Op.JZ));
        this.loop(s.body, () => {
          this.at = s.at;
          if (s.step) this.drop(s.step);
          this.emit(Op.JMP, again);
        });
        if (end !== undefined) this.land(end);
        this.leave();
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
        this.breaks.at(-1)!.push(this.jump(Op.JMP));
        return;
      case 'continue':
        if (!this.continues.length) fail(s.at, '"continue" yalnız döngülerde olur.', '"continue" only works in loops.');
        this.continues.at(-1)!.push(this.jump(Op.JMP));
        return;
      case 'return': {
        const { ret } = this.fn!;
        if (ret.k === 'auto' && s.e) {
          const t = this.decayed(this.typeOf(s.e));
          this.fn!.ret = t;
          if (t.k !== 'void') {
            this.functions[this.numbers.get(this.fn!)!]!.gives = true;
            this.into(s.e, t);
            return this.emit(Op.RETV);
          }
          this.drop(s.e);
          return this.emit(Op.RET);
        }
        if (s.e && ret.k === 'void') {
          if (this.typeOf(s.e).k !== 'void') fail(s.e.at, `"${this.fn!.name}" void türünde: değer veremez. Değer verecekse türünü yaz: int ${this.fn!.name}(…)`, `"${this.fn!.name}" is void and cannot give a value back. If it should, write its type: int ${this.fn!.name}(…)`);
          this.drop(s.e);
          return this.emit(Op.RET);
        }
        if (!s.e) {
          if (ret.k !== 'void' && ret.k !== 'auto') fail(s.at, `"return" bir değer vermeli (${typeName(ret)}).`, `"return" has to give a value back (${typeName(ret)}).`);
          return this.emit(Op.RET);
        }
        this.into(s.e, ret);
        return this.emit(Op.RETV);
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
        this.begin(d, v);
        return this.land(past);
      }
      const v = this.variable(d, 'local', this.slot());
      if (d.type.k === 'array' && sizeOf(v.type, this.sizes) > 60_000) fail(d.at, 'Bu liste kartın belleğine sığmaz.', 'This list does not fit into the memory of the board.');
      // The name counts only after its own starting value: `int x = x;` means the outer one here.
      const hidden = d.init || d.args ? undefined : scope.set(d.name, v);
      this.begin(d, v);
      if (!hidden) scope.set(d.name, v);
    });
  }

  /** The body of a loop. `next` writes what comes after it, `continue` goes there. */
  private loop(body: Stmt, next: () => void, back?: () => number): void {
    this.breaks.push([]);
    this.continues.push([]);
    this.block([body]);
    const list = this.continues.pop()!;
    if (back) for (const c of list) this.ops[c] = back();
    else this.land(...list);
    next();
  }

  private leave(): void {
    this.land(...this.breaks.pop()!);
  }

  private each(s: Extract<Stmt, { k: 'each' }>): void {
    const t = this.typeOf(s.list);
    // `for (JsonObject one : list)`: the class says how many there are and gives each one.
    const own = t.k === 'lib' ? this.methods.get(t.name) : undefined;
    // `for (char c : text)`: a String gives its letters, one after the other.
    const [size, item] = t.k === 'string' ? [lettersIn, { native: letterAt, ret: this.basic('char') }] : [own?.get('size')?.[0]?.native, own?.get('item_')?.[0]];
    const of = t.k === 'array' ? t.of : size && item ? item.ret : undefined;
    if (!of) return fail(s.list.at, `Böyle bir döngü yalnız listelerle çalışır, bu ${named(t).tr}.`, `Such a loop only works with lists, but this is ${named(t).en}.`);
    this.scopes.push(new Map());
    const before = this.locals;
    const [list, i] = [this.slot(), this.slot()];
    this.value(s.list);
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
    });
    this.land(end);
    this.leave();
    this.locals = before;
    this.scopes.pop();
  }

  private choice(s: Extract<Stmt, { k: 'switch' }>): void {
    const t = this.typeOf(s.of);
    if (!isWhole(t)) fail(s.of.at, `"switch" yalnız tam sayı ve tek harfle çalışır, bu ${named(t).tr}. "if … else if" kullan.`, `"switch" only works with whole numbers and single characters, but this is ${named(t).en}. Use "if … else if".`);
    const before = this.locals;
    const held = this.slot();
    this.value(s.of);
    this.emit(Op.STORE, held);
    const meets: number[] = [];
    const taken = new Set<number>();
    for (const c of s.cases) {
      if (!c.test) {
        meets.push(-1);
        continue;
      }
      const v = this.known(c.test);
      if (v === undefined) fail(c.test.at, '"case" için sabit bir sayı ya da tek harf gerekir.', 'A "case" needs a fixed number or a single character.');
      if (taken.has(v)) fail(c.test.at, 'Bu "case" iki kez yazılmış.', 'This "case" is written twice.');
      taken.add(v);
      this.emit(Op.LOAD, held);
      this.push(v);
      this.emit(Op.EQ);
      meets.push(this.jump(Op.JNZ));
    }
    const none = this.jump(Op.JMP);
    this.breaks.push([]);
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
    if (!hasDefault) this.land(none);
    this.leave();
    this.locals = before;
  }
}

/** What is left of a number in a variable of this type. */
function fit(v: number, t: Num): number {
  if (t.float) return t.size === 4 ? Math.fround(v) : v;
  if (t.size === 8) return Math.trunc(v);
  return wrap(v >= 2 ** 53 || v <= -(2 ** 53) ? 0 : v, kindOf(t));
}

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
const rest = (m: Machine): number => (m.rest(), 0);

const sentence = (s: string) => s.charAt(0).toLocaleUpperCase('tr') + s.slice(1);

/** A type in plain words. */
function named(t: Type): Text {
  if (t.k === 'num') {
    if (t.own) return { tr: `bir ${t.own}`, en: `a ${t.own}` };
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
  return { tr: `bir ${typeName(t)}`, en: `a ${typeName(t)}` };
}

export { ANY, toBytes };

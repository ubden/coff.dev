import type { Item } from '@coff/catalog';
import { boardOf } from '../board.ts';
import type { More } from '../units.ts';
import type { Word, Words } from '../words.ts';
import './builtins.ts';
import './linux/index.ts';
import './modules/index.ts';
import { filesOf } from './files.ts';
import { KEYWORDS } from './lex.ts';
import { libraries as librariesOf } from './native.ts';
import { LESS } from './microbit/core.ts';
import type { Runner } from './runner.ts';
import { FEW_TEXTS } from './modules/files.ts';
import { ASSEMBLER } from './modules/rp2-asm.ts';
import * as V from './value.ts';
import { BUILTINS, BUILTINS_3, Class, Field, Fn, Instance, Module, Native, StaticMethod, type Value } from './value.ts';

/** The words that belong to the language itself: if, def, True. */
export const PYTHON_KEYWORDS: ReadonlySet<string> = KEYWORDS;

/** `beep(ms, times=1, /)` without the signs that only we need. */
const plain = (name: string, way: string): string => name + way.slice(way.indexOf('(')).replace(/, \/|\/, |\//g, '').replace(/(\w+)=\.\.\./g, '$1');

function word(name: string, v: Value): Word {
  if (v instanceof StaticMethod) v = v.fn;
  if (v instanceof Native) return { name, kind: 'function', ways: [plain(name, v.way.text)] };
  if (v instanceof Class) return { name, kind: 'class', ways: v.way && v.make ? [plain(name, v.way.text)] : [] };
  return { name, kind: v instanceof Field ? 'object' : 'constant', ways: [] };
}

type Members = Map<string, Word>;
const listed = (map: Iterable<readonly [string, Value]>): Members => new Map([...map].filter(([k]) => !k.startsWith('_')).map(([k, v]) => [k, word(k, v)]));

/** What an object of a class can do, with what comes from the classes above. */
const methods = new Map<Class, Members>();
/** The same in Python 3, where the types of the language can do more. */
const methods3 = new Map<Class, Members>();
function membersOf(cls: Class, three = false): Members {
  const all = three ? methods3 : methods;
  let list = all.get(cls);
  if (!list) all.set(cls, (list = new Map([...cls.order].reverse().flatMap((c) => [...listed(c.attrs), ...(three && c.more ? listed(c.more) : [])]))));
  return list;
}

/** Kinds of values that can be told from how they begin: `x = [`. */
const STARTS: [RegExp, Class][] = [
  [/^f?["']/, V.STR], [/^\[/, V.LIST], [/^\{\s*\}|^\{[^:{}]*:/, V.DICT], [/^\{/, V.SET], [/^b["']/, V.BYTES],
];

/** What stands behind the name of a class itself: `Pin.OUT`. */
const fixed = (cls: Class): Members =>
  new Map([...cls.order].reverse().flatMap((c) => [...listed([...c.attrs].filter(([, v]) => !(v instanceof Native || v instanceof Field || v instanceof Fn)))]));

/** What a module has. `display` of a micro:bit is no value: it is there to do something with it. */
const brought = (map: ReadonlyMap<string, Value>): Members => new Map([...listed(map)].map(([k, w]) => [k, (map.get(k) instanceof Instance || map.get(k) instanceof Module) && /^\p{Ll}/u.test(k) ? { ...w, kind: 'object' } : w]));

/** What an import brings. */
interface Contents {
  words: Members;
  /** What the object has that `name(...)` makes. */
  makes(name: string): Members | undefined;
  /** What stands behind the dot of the name itself. */
  behind(name: string): Members | undefined;
  /** It makes up names while it runs. */
  loose?: boolean;
}
const contentsOf = (values: ReadonlyMap<string, Value>, three: boolean): Contents => {
  const cls = (name: string): Class | undefined => {
    const v = values.get(name);
    return v instanceof Class ? v : undefined;
  };
  return {
    words: brought(values),
    makes: (name) => (cls(name) ? membersOf(cls(name)!, three) : undefined),
    behind: (name) => {
      const v = values.get(name);
      // Objects that are ready: `display` and `button_a` of a micro:bit.
      return v instanceof Class ? fixed(v) : v instanceof Instance ? membersOf(v.cls, three) : v instanceof Module ? listed([...v.cells].flatMap(([k, c]) => (c.v === undefined ? [] : [[k, c.v] as const]))) : undefined;
    },
  };
};
/** Both together, for a library that is written partly in TypeScript and partly in Python. */
const joined = (a: Contents, b: Contents): Contents => ({ words: new Map([...a.words, ...b.words]), makes: (name) => b.makes(name) ?? a.makes(name), behind: (name) => b.behind(name) ?? a.behind(name) });
/** The same for a library that is a program in Python itself. */
const programs = new Map<string, Contents>();
function contentsOfProgram(source: string): Contents {
  let there = programs.get(source);
  if (!there) {
    const { all, makes, members } = read(source);
    const open = <T>(map: ReadonlyMap<string, T>): Map<string, T> => new Map([...map].filter(([k]) => !k.startsWith('_')));
    const words: Members = new Map(given(source).map((name) => [name, { name, kind: 'constant', ways: [] }]));
    programs.set(source, (there = { words: open(new Map([...words, ...all])), makes: (name) => makes.has(name) ? open(makes.get(name)!) : undefined, behind: (name) => members.has(name) ? open(members.get(name)!) : undefined }));
  }
  return there;
}

/**
 * Names for a Python program that is being written. It does not have to be complete.
 * `item`: the board, because not every chip has the same modules and constants. `more`: the other files of the program.
 */
export function wordsForPython(source: string, item?: Item, more?: More): Words {
  const chip = item && boardOf(item, 'python')?.chip;
  // To know what to offer, a module needs nothing of the program but its chip.
  const board = chip && ({ world: { chip, item } } as unknown as Runner);
  const three = chip?.family === 'linux';
  /** The modules of a micro:bit begin to work as soon as they are opened for a board. */
  const school = chip?.family === 'microbit';
  const can = (cls: Class): Members => (school ? new Map([...membersOf(cls)].filter(([k]) => !LESS.has(k))) : membersOf(cls, three));
  const builtin: ReadonlyMap<string, Value> = three ? new Map([...new Map([...BUILTINS, ...BUILTINS_3])].filter(([, v]) => v !== undefined)) : BUILTINS;
  const known = [...librariesOf(chip?.family)].filter(([, lib]) => !chip || !lib.families || lib.families.includes(chip.family));
  const files = more && filesOf('', more);
  /** Modules of the person, by the names that an import gives them. */
  const mine = new Map(files?.paths.flatMap((p, i) => (i && p.endsWith('.py') && p !== 'boot.py' ? [[p.replace(/^lib\//, '').replace(/\/__init__\.py$|\.py$/, '').replaceAll('/', '.'), files.texts[i]!] as const] : [])));
  const folders = new Set(files?.paths.flatMap((p) => (p.endsWith('/__init__.py') ? [p.replace(/^lib\//, '').slice(0, -12).replaceAll('/', '.')] : [])));
  const opened = new Map<string, Contents>();
  /** What a module of the person brings, also what it takes over from others: `from .lamp import Lamp`. */
  const openMine = (name: string, source: string): Contents => {
    const there = opened.get(name);
    if (there) return there;
    const bare = bareOf(source);
    const own = contentsOfProgram(bare);
    // Modules may ask for each other.
    opened.set(name, own);
    const words: Members = new Map();
    const makes = new Map<string, Members | undefined>();
    const behind = new Map<string, Members | undefined>();
    for (const [, dots, path, many, line] of bare.matchAll(/^[ \t]*from[ \t]+(\.*)[ \t]*([\w.]*)[ \t]+import[ \t]+(?:\(([^)]*)\)|([^\n;]+))/gm)) {
      const at = dots ? name.split('.').slice(0, (folders.has(name) ? 1 : 0) - dots.length || undefined) : [];
      const from = open([...at, ...(path ? [path] : [])].join('.'));
      if (!from) continue;
      for (const part of line?.trim() === '*' ? from.words.keys() : (many ?? line!).split(',')) {
        const [old = '', , as = old] = part.trim().split(/\s+/);
        const w = from.words.get(old);
        if (!w) continue;
        words.set(as, { ...w, name: as, ways: w.ways.map((way) => as + way.slice(old.length)) });
        makes.set(as, from.makes(old));
        behind.set(as, from.behind(old));
      }
    }
    const all: Contents = { words: new Map([...own.words, ...words]), makes: (n) => own.makes(n) ?? makes.get(n), behind: (n) => own.behind(n) ?? behind.get(n), loose: /^def[ \t]+__getattr__\b|\b(?:globals|setattr|exec)[ \t]*\(/m.test(bare) };
    opened.set(name, all);
    return all;
  };
  const open = (name: string): Contents | undefined => {
    const own = mine.get(name);
    if (own !== undefined) return openMine(name, own);
    const lib = known.find(([n]) => n === name)?.[1];
    if (lib?.source && !three) return contentsOfProgram(lib.source);
    try {
      const own = lib && contentsOf(lib.open(three || school ? undefined : board), three);
      return own && lib.source ? joined(own, contentsOfProgram(lib.source)) : own;
    } catch {
      // Such as network on a board without a radio.
      return undefined;
    }
  };
  /** What `from name import` can bring: also the modules in a folder, such as Image in PIL. */
  const inside = (name: string): Members | undefined => {
    const lib = open(name);
    const below = [...mine.keys(), ...known.map(([n]) => n)].flatMap((n) => (n.startsWith(`${name}.`) ? [n.slice(name.length + 1).split('.')[0]!] : []));
    return lib || below.length ? new Map([...below.map((n): [string, Word] => [n, { name: n, kind: 'object', ways: [] }]), ...(lib?.words ?? [])]) : undefined;
  };
  const all = new Map<string, Word>();
  const members: Words['members'] = new Map();
  for (const [name, v] of builtin) if (!name.startsWith('_')) all.set(name, word(name, v));

  // What stands in quotes and behind a # is no name.
  const bare = bareOf(source);
  const classes = new Map<string, () => Members | undefined>();
  const libraries = new Map<string, Contents>();
  const loose = new Set<string>();
  for (const [name, v] of builtin) if (v instanceof Class) classes.set(name, () => can(v));
  for (const m of bare.matchAll(/^[ \t]*import[ \t]+([^\n;]+)/gm)) {
    for (const part of m[1]!.split(',')) {
      const [path, , as] = part.trim().split(/\s+/) as [string, string?, string?];
      const lib = open(path);
      if (!lib) continue;
      const name = as ?? path.split('.')[0]!;
      all.set(name, { name, kind: 'object', ways: [] });
      // `import urllib.request` brings the name urllib, and request stands behind its dot.
      const below = !as && path.includes('.');
      const top = below ? open(name) : lib;
      if (below) members.set(path.split('.').at(-1)!, lib.words);
      members.set(name, (below && inside(name)) || lib.words);
      if (top) libraries.set(name, top);
      if (lib.loose || top?.loose) loose.add(name);
      for (const k of lib.words.keys()) {
        const more = members.has(k) ? undefined : lib.behind(k);
        if (more) members.set(k, more);
      }
    }
  }
  for (const m of bare.matchAll(/^[ \t]*from[ \t]+([\w.]+)[ \t]+import[ \t]+(\([^)]*|[^\n;]+)/gm)) {
    const lib = open(m[1]!);
    const words = inside(m[1]!);
    if (!words) continue;
    if (lib?.loose) loose.add(m[1]!);
    const parts = m[2]!.trim() === '*' ? [...(lib?.words.keys() ?? [])] : m[2]!.replace('(', '').split(',');
    for (const part of parts) {
      const [name, , as] = part.trim().split(/\s+/) as [string, string?, string?];
      const w = words.get(name);
      if (!w) continue;
      all.set(as ?? name, as ? { ...w, name: as, ways: w.ways.map((way) => as + way.slice(name.length)) } : w);
      const module = lib?.words.has(name) ? undefined : open(`${m[1]}.${name}`);
      if (module) libraries.set(as ?? name, module);
      classes.set(as ?? name, () => lib?.makes(name));
      const more = module?.words ?? lib?.behind(name);
      if (more) members.set(as ?? name, more);
    }
  }

  // A function under it is written in the words of the PIO.
  if (/@(?:rp2\.)?asm_pio\b/.test(bare)) for (const [name, v] of ASSEMBLER) all.set(name, word(name, v));

  // Objects: `led = Pin(...)`, `led = machine.Pin(...)`, `names = []`.
  for (const m of bare.matchAll(/^[ \t]*(?:self\.)?([\p{L}_][\p{L}\p{N}_]*)[ \t]*=[ \t]*((?:([\p{L}_][\p{L}\p{N}_]*)\.)?([\p{L}_][\p{L}\p{N}_]*)\(|[fb]?["'[{][^\n]*)/gmu)) {
    const start = m[4] ? undefined : STARTS.find(([re]) => re.test(m[2]!))?.[1];
    const made = m[4] ? (m[3] ? libraries.get(m[3])?.makes(m[4]) : classes.get(m[4])?.()) : start && can(start);
    if (made) members.set(m[1]!, made);
  }
  // What a list is made of: `leds = [Pin(n, Pin.OUT) for n in PINS]`, `rooms.append(Room())`. It stands behind `leds[0].` and behind the name of `for led in leds:`.
  // Only for what is offered: a list may hold other things too, so nothing is called wrong because of it.
  const made = new Map<string, Members>();
  const pieces = (of: (name: string) => Members | undefined, only?: ReadonlySet<string>): void => {
    for (const m of bare.matchAll(/([\p{L}_][\p{L}\p{N}_]*)[ \t]*(?:=[ \t]*[[(]\s*|\.append\([ \t]*)(?:([\p{L}_][\p{L}\p{N}_]*)\.)?([\p{L}_][\p{L}\p{N}_]*)\(/gu)) {
      const piece = m[2] ? libraries.get(m[2])?.makes(m[3]!) : of(m[3]!);
      if (piece && (!only || only.has(m[3]!))) made.set(`${m[1]}[]`, piece);
    }
  };
  pieces((name) => classes.get(name)?.());
  for (const m of bare.matchAll(/([\p{L}_][\p{L}\p{N}_]*)[ \t]*=[ \t]*[[(]\s*["']/gu)) made.set(`${m[1]}[]`, can(V.STR));
  // `LAMP = pin0`: another name for something that is ready.
  if (school) for (const m of bare.matchAll(/^[ \t]*([\p{L}_][\p{L}\p{N}_]*)[ \t]*=[ \t]*(?:microbit\.)?(\w+)[ \t]*$/gmu)) if (!members.has(m[1]!) && members.has(m[2]!)) members.set(m[1]!, members.get(m[2]!)!);
  const file = school ? FEW_TEXTS : (librariesOf(chip?.family).get('io')!.open().get(three ? 'TextIOWrapper' : 'StringIO') as Class);
  for (const m of bare.matchAll(/\bopen\([^\n]*\)[ \t]+as[ \t]+([\p{L}_][\p{L}\p{N}_]*)|([\p{L}_][\p{L}\p{N}_]*)[ \t]*=[ \t]*open\(/gu)) members.set((m[1] ?? m[2])!, new Map([...membersOf(file)].filter(([k]) => k !== 'getvalue')));

  const own = read(bare, (name) => classes.get(name)?.());
  for (const [name, w] of own.all) all.set(name, w);
  for (const [name, list] of own.members) members.set(name, list);
  if (own.classes.length === 1) members.set('self', own.makes.get(own.classes[0]!)!);
  pieces((name) => own.makes.get(name), new Set(own.classes));
  for (const m of bare.matchAll(/\bfor[ \t]+([\p{L}\p{N}_, \t]+?)[ \t]+in[ \t]+(?:(enumerate|zip)\([ \t]*)?((?:self\.)?[\p{L}_][\p{L}\p{N}_]*(?:[ \t]*,[ \t]*[\p{L}_][\p{L}\p{N}_]*)*)[ \t]*\)?[ \t]*(?::|\n|$|\])/gu)) {
    const names = m[1]!.split(',').map((n) => n.trim());
    const lists = m[3]!.split(',').map((n) => n.trim().replace('self.', ''));
    if (m[2] === 'enumerate') names.shift();
    for (const [i, name] of names.entries()) {
      const list = lists[i] === undefined ? undefined : made.get(`${lists[i]}[]`);
      if (list) made.set(name, list);
    }
  }
  /** What stands in front of the dot: a piece of a list, or `self`. With several classes that is the one that the line stands in. */
  const behind = (before: string): Members | undefined => {
    const [, whole, at] = /([\p{L}_][\p{L}\p{N}_]*)(\[[^[\]]*\])?\.$/u.exec(before) ?? [];
    if (!whole) return undefined;
    if (at) return made.get(`${whole}[]`);
    if (whole !== 'self') return members.has(whole) ? undefined : made.get(whole);
    if (own.classes.length < 2) return undefined;
    const name = [...before.matchAll(/^[ \t]*class[ \t]+([\p{L}\p{N}_]+)/gmu)].at(-1)?.[1];
    return name === undefined ? undefined : own.makes.get(name);
  };
  for (const [name] of [...mine, ...known]) if (!all.has(name)) all.set(name, { name, kind: 'object', ways: [`import ${name}`] });
  for (const [name] of bare.matchAll(/[\p{L}_][\p{L}\p{N}_]*/gu)) if (!all.has(name) && !KEYWORDS.has(name)) all.set(name, { name, kind: 'own', ways: [] });
  return { all, members, inside, loose, behind };
}

/** Without comments, and with every text empty. */
const bareOf = (source: string): string => source.replace(/("""|''')[\s\S]*?(?:\1|$)|#[^\n]*|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?/g, (t) => (t[0] === '#' ? '' : t[0]! + t[0]!));

/** From the bracket that opens the parameters up to the one that closes them, or up to the end of the line. */
function brackets(line: string, from: number): string {
  let deep = 0;
  for (let i = from; i < line.length; i++) {
    if ('([{'.includes(line[i]!)) deep++;
    else if (')]}'.includes(line[i]!) && --deep === 0) return line.slice(from, i + 1);
  }
  return `${line.slice(from)})`;
}

/** Names that a file has besides its functions and classes: `RED, GREEN = 1, 2`, and what it imports itself. */
function given(bare: string): string[] {
  const out: string[] = [];
  /** How far the function or the class is indented whose lines are being read. */
  let hidden = Infinity;
  // What stands in brackets is one line for Python too.
  for (const line of bare.replace(/\([^()]*\)/g, (t) => t.replaceAll('\n', ' ')).split('\n')) {
    if (!line.trim()) continue;
    const indent = line.length - line.trimStart().length;
    const [, shared] = /^\s*global\s+(.+)/.exec(line) ?? [];
    if (shared) out.push(...shared.split(','));
    if (indent > hidden) continue;
    hidden = /^\s*(?:async\s+)?(?:def|class)\b/.test(line) ? indent : Infinity;
    const [, brought] = /^\s*(?:from\s+[\w.]+\s+)?import\s+(.+)/.exec(line) ?? [];
    if (brought) out.push(...brought.replace(/[()]/g, '').split(',').map((part) => part.trim().split(/\s+as\s+/).at(-1)!.split('.')[0]!));
    else {
      // `for a, b in`, `with open() as a`, `if (a := 1)`
      for (const [, many, one, two] of line.matchAll(/\bfor\s+([^:]+?)\s+in\b|\bas\s+([\p{L}_][\p{L}\p{N}_]*)|(?<=\()\s*([\p{L}_][\p{L}\p{N}_]*)\s*:=/gu)) out.push(...(many ?? one ?? two!).replace(/[()]/g, '').split(','));
      // `a = b = 1`, `a, b = 1, 2`, `a: int = 1`, `else: a = 1`, `a = 1; b = 2`
      for (const step of line.replace(/^\s*(?:if|elif|else|try|except|finally|for|while|with)\b[^:]*:/, '').split(';')) {
        for (const target of step.split(/(?<![=!<>+\-*/%&|^@:])=(?!=)/).slice(0, -1)) out.push(...target.replace(/:.*/, '').split(','));
      }
    }
  }
  return out.map((name) => name.trim()).filter((name) => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(name));
}

/**
 * Functions, classes and objects that a program makes. `other` knows what comes from somewhere else: the class
 * above one of its classes may be in a library.
 */
function read(bare: string, other: (name: string) => Members | undefined = () => undefined): { all: Members; classes: string[]; makes: Map<string, Members>; members: Map<string, Members> } {
  const all: Members = new Map();
  const classes: string[] = [];
  const makes = new Map<string, Members>();
  const members = new Map<string, Members>();
  let inside: { name: string; indent: number; body?: number; list: Members } | undefined;
  /** What stands above a function: `@property`. */
  let mark = '';
  for (const line of bare.split('\n')) {
    if (!line.trim()) continue;
    const indent = line.length - line.trimStart().length;
    if (inside && indent <= inside.indent) inside = undefined;
    if (inside) inside.body ??= indent;
    if (line.trimStart().startsWith('@')) {
      mark = line.trim();
      continue;
    }
    const c = /^\s*class\s+([\p{L}\p{N}_]+)(?:\s*\(\s*([\p{L}\p{N}_]+))?/u.exec(line);
    const d = /^\s*(?:async\s+)?def\s+([\p{L}\p{N}_]+)\s*\(/u.exec(line);
    const alias = /^\s*([\p{L}\p{N}_]+)\s*=(?!=)\s*(?:(?:[\p{L}\p{N}_]+\.)?([\p{L}\p{N}_]+)\s*$)?/u.exec(line);
    if (c) {
      const [, name, above = ''] = c as unknown as [string, string, string?];
      inside = { name, indent, list: new Map(makes.get(above) ?? other(above)) };
      classes.push(name);
      makes.set(name, inside.list);
      all.set(name, { name, kind: 'class', ways: (all.get(above)?.ways ?? []).map((way) => name + way.slice(way.indexOf('('))) });
    } else if (d) {
      const name = d[1]!;
      const way = brackets(line, d[0].length - 1);
      if (inside) {
        const short = way.replace(/^\(\s*self\s*,?\s*/, '(');
        if (name === '__init__') all.set(inside.name, { name: inside.name, kind: 'class', ways: [inside.name + short] });
        else if (mark === '@property') inside.list.set(name, { name, kind: 'object', ways: [] });
        else if (!name.startsWith('_') && !/^@.*\.(setter|deleter)$/.test(mark)) inside.list.set(name, { name, kind: 'function', ways: [name + short] });
      } else {
        all.set(name, { name, kind: 'function', ways: [name + way] });
        // `def lamp(pin) -> Lamp:`
        const gives = /->\s*([\p{L}\p{N}_]+)/u.exec(line)?.[1];
        if (gives && makes.has(gives)) makes.set(name, makes.get(gives)!);
      }
    } else if (alias?.[2]) {
      // `stop = off` gives something a second name.
      const [, name, old] = alias as unknown as [string, string, string];
      const from = inside && indent === inside.body ? inside.list : indent === 0 ? all : undefined;
      const same = from?.get(old);
      if (same && !name.startsWith('_') && (from !== all || !all.has(name))) from!.set(name, { ...same, name, ways: same.ways.map((way) => name + way.slice(way.indexOf('('))) });
      if (from === all && makes.has(old)) makes.set(name, makes.get(old)!);
    }
    mark = '';
    if (inside) for (const m of line.matchAll(/\bself\.([\p{L}_][\p{L}\p{N}_]*)\s*=(?!=)/gu)) if (!inside.list.has(m[1]!)) inside.list.set(m[1]!, { name: m[1]!, kind: 'own', ways: [] });
  }
  for (const m of bare.matchAll(/([\p{L}_][\p{L}\p{N}_]*)[ \t]*=[ \t]*([\p{L}_][\p{L}\p{N}_]*)\(/gu)) {
    const list = makes.get(m[2]!);
    if (!list) continue;
    members.set(m[1]!, list);
    if (!all.has(m[1]!)) all.set(m[1]!, { name: m[1]!, kind: 'object', ways: [] });
  }
  return { all, classes, makes, members };
}

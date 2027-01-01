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
import type { Runner } from './runner.ts';
import { ASSEMBLER } from './modules/rp2-asm.ts';
import * as V from './value.ts';
import { BUILTINS, BUILTINS_3, Class, Field, Fn, Native, StaticMethod, type Value } from './value.ts';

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
const listed = (map: Iterable<[string, Value]>): Members => new Map([...map].filter(([k]) => !k.startsWith('_')).map(([k, v]) => [k, word(k, v)]));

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

/** What an import brings. */
interface Contents {
  words: Members;
  /** What the object has that `name(...)` makes. */
  makes(name: string): Members | undefined;
  /** What stands behind the dot of the name itself. */
  behind(name: string): Members | undefined;
}
const contentsOf = (values: ReadonlyMap<string, Value>, three: boolean): Contents => {
  const cls = (name: string): Class | undefined => {
    const v = values.get(name);
    return v instanceof Class ? v : undefined;
  };
  return {
    words: listed(values),
    makes: (name) => (cls(name) ? membersOf(cls(name)!, three) : undefined),
    behind: (name) => (cls(name) ? fixed(cls(name)!) : undefined),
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
    programs.set(source, (there = { words: open(all), makes: (name) => makes.has(name) ? open(makes.get(name)!) : undefined, behind: (name) => members.has(name) ? open(members.get(name)!) : undefined }));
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
  const builtin: ReadonlyMap<string, Value> = three ? new Map([...new Map([...BUILTINS, ...BUILTINS_3])].filter(([, v]) => v !== undefined)) : BUILTINS;
  const known = [...librariesOf(chip?.family)].filter(([, lib]) => !chip || !lib.families || lib.families.includes(chip.family));
  const files = more && filesOf('', more);
  /** Modules of the person, by the names that an import gives them. */
  const mine = new Map(files?.paths.flatMap((p, i) => (i && p.endsWith('.py') && p !== 'boot.py' ? [[p.replace(/^lib\//, '').replace(/\/__init__\.py$|\.py$/, '').replaceAll('/', '.'), files.texts[i]!] as const] : [])));
  const open = (name: string): Contents | undefined => {
    const own = mine.get(name);
    if (own !== undefined) return contentsOfProgram(bareOf(own));
    const lib = known.find(([n]) => n === name)?.[1];
    if (lib?.source && !three) return contentsOfProgram(lib.source);
    try {
      const own = lib && contentsOf(lib.open(three ? undefined : board), three);
      return own && lib.source ? joined(own, contentsOfProgram(lib.source)) : own;
    } catch {
      // Such as network on a board without a radio.
      return undefined;
    }
  };
  const all = new Map<string, Word>();
  const members: Words['members'] = new Map();
  for (const [name, v] of builtin) if (!name.startsWith('_')) all.set(name, word(name, v));

  // What stands in quotes and behind a # is no name.
  const bare = bareOf(source);
  const classes = new Map<string, () => Members | undefined>();
  const libraries = new Map<string, Contents>();
  for (const [name, v] of builtin) if (v instanceof Class) classes.set(name, () => membersOf(v, three));
  for (const m of bare.matchAll(/^[ \t]*import[ \t]+([^\n;]+)/gm)) {
    for (const part of m[1]!.split(',')) {
      const [path, , as] = part.trim().split(/\s+/) as [string, string?, string?];
      const lib = open(path);
      if (!lib) continue;
      const name = as ?? path.split('.')[0]!;
      all.set(name, { name, kind: 'object', ways: [] });
      members.set(name, lib.words);
      libraries.set(name, lib);
      for (const k of lib.words.keys()) {
        const more = members.has(k) ? undefined : lib.behind(k);
        if (more) members.set(k, more);
      }
    }
  }
  for (const m of bare.matchAll(/^[ \t]*from[ \t]+([\w.]+)[ \t]+import[ \t]+\(?([^\n;)]+)/gm)) {
    const lib = open(m[1]!);
    if (!lib) continue;
    const parts = m[2]!.trim() === '*' ? [...lib.words.keys()] : m[2]!.split(',');
    for (const part of parts) {
      const [name, , as] = part.trim().split(/\s+/) as [string, string?, string?];
      const w = lib.words.get(name);
      if (!w) continue;
      all.set(as ?? name, as ? { ...w, name: as, ways: w.ways.map((way) => as + way.slice(name.length)) } : w);
      classes.set(as ?? name, () => lib.makes(name));
      const more = lib.behind(name);
      if (more) members.set(as ?? name, more);
    }
  }

  // A function under it is written in the words of the PIO.
  if (/@(?:rp2\.)?asm_pio\b/.test(bare)) for (const [name, v] of ASSEMBLER) all.set(name, word(name, v));

  // Objects: `led = Pin(...)`, `led = machine.Pin(...)`, `names = []`.
  for (const m of bare.matchAll(/^[ \t]*(?:self\.)?([\p{L}_][\p{L}\p{N}_]*)[ \t]*=[ \t]*((?:([\p{L}_][\p{L}\p{N}_]*)\.)?([\p{L}_][\p{L}\p{N}_]*)\(|[fb]?["'[{][^\n]*)/gmu)) {
    const start = m[4] ? undefined : STARTS.find(([re]) => re.test(m[2]!))?.[1];
    const made = m[4] ? (m[3] ? libraries.get(m[3])?.makes(m[4]) : classes.get(m[4])?.()) : start && membersOf(start, three);
    if (made) members.set(m[1]!, made);
  }
  const file = librariesOf(chip?.family).get('io')!.open().get(three ? 'TextIOWrapper' : 'StringIO') as Class;
  for (const m of bare.matchAll(/\bopen\([^\n]*\)[ \t]+as[ \t]+([\p{L}_][\p{L}\p{N}_]*)|([\p{L}_][\p{L}\p{N}_]*)[ \t]*=[ \t]*open\(/gu)) members.set((m[1] ?? m[2])!, new Map([...membersOf(file)].filter(([k]) => k !== 'getvalue')));

  const own = read(bare, (name) => classes.get(name)?.());
  for (const [name, w] of own.all) all.set(name, w);
  for (const [name, list] of own.members) members.set(name, list);
  if (own.classes.length === 1) members.set('self', own.makes.get(own.classes[0]!)!);
  for (const [name] of [...mine, ...known]) if (!all.has(name)) all.set(name, { name, kind: 'object', ways: [`import ${name}`] });
  for (const [name] of bare.matchAll(/[\p{L}_][\p{L}\p{N}_]*/gu)) if (!all.has(name) && !KEYWORDS.has(name)) all.set(name, { name, kind: 'own', ways: [] });
  return { all, members, inside: (module) => open(module)?.words };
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

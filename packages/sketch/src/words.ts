import type { Item } from '@coff/catalog';
import { boardOf } from './board.ts';
import type { Functions, Library } from './library.ts';
import { MACROS } from './macros.ts';
import { outline } from './outline.ts';
import { namedIn, reached, type Around, type Named } from './reach.ts';
import { LIBRARIES } from './rig.ts';
import { inner, plainC } from './words-c.ts';

/** A name a program can use, for suggestions and help. */
export interface Word {
  name: string;
  kind: 'function' | 'class' | 'constant' | 'object' | 'own';
  /** How it is written: `int analogRead(uint8_t pin)`. More than one when it can be called in different ways. */
  ways: string[];
}

export interface Words {
  all: Map<string, Word>;
  /** What can stand behind the dot of an object. */
  members: Map<string, Map<string, Word>>;
  /** What can stand behind the dot, the arrow or the `::` at the end of a text, when it is clear what stands in front of it: `lamps[2].`, `this->`. */
  behind?: (before: string) => ReadonlyMap<string, Word> | undefined;
  /** What a module of Python brings, also one that the program does not import yet. */
  inside?: (module: string) => ReadonlyMap<string, Word> | undefined;
  /** Modules that make up names while the program runs, so that nobody can say that one is missing. */
  loose?: ReadonlySet<string>;
}

const functions = (list: Functions | undefined, into: Map<string, Word>): Map<string, Word> => {
  for (const text of Object.keys(list ?? {})) {
    const name = /(\w+)\s*\(/.exec(text)?.[1];
    // What ends in this way is only for the library itself, and the others make a number or a text of an object without being called.
    if (!name || name.endsWith('_') || name === 'truth' || /\bas_(?:[a-z]+|IPAddress|WiFiClient)\(\)$/.test(text)) continue;
    // `doc["a"].as<JsonObject>()`
    const turns = /^(\w+) (as|to|is)_(text|[A-Z]\w*)\(\)$|^(bool) (is)_([a-z]\w*)\(\)$/.exec(text);
    if (turns && name !== 'is_ready') {
      const to = `${turns[2] ?? turns[5]}<${(turns[3] ?? turns[6]!).replace('text', 'String')}>`;
      into.set(to, { name: to, kind: 'function', ways: [`${turns[1] ?? turns[4]} ${to}()`] });
      continue;
    }
    const known = into.get(name);
    // Texts and functions have names of their own in the libraries here.
    const way = text.replace(/\btext\b/g, 'String').replace(/\bfunction\b/g, 'void (*)()').replace(/\bany\b/g, 'value').replace('value value', 'value');
    if (known) known.ways.push(way);
    else into.set(name, { name, kind: 'function', ways: [way] });
  }
  return into;
};

/** What stands in a library that is written in C++: its classes with what they can do, its objects with their class, and its constants. */
interface Written {
  objects: [name: string, cls: string][];
  classes: Map<string, Map<string, Word>>;
  constants: string[];
}
const WRITTEN = new Map<string, Written>();
function written(code: string): Written {
  let all = WRITTEN.get(code);
  if (all) return all;
  WRITTEN.set(code, (all = { classes: new Map(), objects: [...code.matchAll(/^(\w+) (\w*[A-Za-z\d]);$/gm)].map((m) => [m[2]!, m[1]!]), constants: [...code.matchAll(/^(?:#define|(?:static )?const \w+) (\w*[A-Za-z\d])\b(?!\()/gm)].map((m) => m[1]!) }));
  for (const [, name, base, body] of code.matchAll(/^(?:template <(?:[^<>]|<[^<>]*>)*> )?class (\w+)(?: : public (\w+))?[^\n;]*\{\n([\s\S]*?)^\}/gm)) {
    const can = new Map(all.classes.get(base ?? ''));
    for (const [, type, method, takes] of body!.matchAll(/^  (?:static |virtual )*(?!operator\b)([\w:<>][\w:<>,* &]*?[ *&])(\w*[A-Za-z\d])\(([^)]*)\)/gm)) {
      // `explicit operator bool()` is no function to call.
      if (/\boperator\b/.test(type!)) continue;
      const way = `${type}${method}(${takes})`;
      const known = can.get(method!);
      if (known?.kind === 'function' && !known.ways.includes(way)) can.set(method!, { ...known, ways: [...known.ways, way] });
      else can.set(method!, { name: method!, kind: 'function', ways: [way] });
    }
    all.classes.set(name!, can);
  }
  for (const [, from, to] of code.matchAll(/\btypedef (\w+) (\w+);/g)) if (all.classes.has(from!)) all.classes.set(to!, all.classes.get(from!)!);
  return all;
}

/** What the program names itself: how its functions are called and what its classes can do. */
function ownWords(sources: readonly string[], all: Map<string, Word>, methods: Map<string, Map<string, Word>>): void {
  // Each on its own: a bracket that is still missing in one of them must not swallow the others.
  const found = sources.flatMap(outline);
  for (const { name, way, kind, of, from } of found) {
    if (of || (kind !== 'function' && kind !== 'class')) continue;
    const known = all.get(name);
    if (known && known.kind !== 'own' && !(kind === 'class' && known.kind === 'class' && !known.ways.length)) continue;
    const ways = kind === 'class' ? found.filter((f) => f.of === name && f.name === name && !f.closed).map((f) => f.way) : [...(known?.ways ?? []).filter((w) => w !== way), way];
    all.set(name, { name, kind: kind === 'class' ? 'class' : 'own', ways: [...new Set(ways)] });
    if (kind === 'class' && !methods.has(name)) methods.set(name, new Map(from ? methods.get(from) : []));
  }
  for (const { name, way, kind, of, closed } of found) {
    const list = of === undefined || closed || name === of || /^~|^operator/.test(name) ? undefined : methods.get(of);
    if (!list || (list.has(name) && list.get(name)!.kind !== 'own')) continue;
    const ways = kind === 'function' ? [...new Set([...(list.get(name)?.ways ?? []), way])] : [];
    list.set(name, { name, kind: 'own', ways });
  }
}

const NAMED = new Map<string, Named>();
const named = (code: string): Named => {
  let n = NAMED.get(code);
  if (!n) NAMED.set(code, (n = namedIn(code)));
  return n;
};

/** Finds what stands in front of a dot, and what it can do. */
function behindOf(program: string, others: readonly string[], used: readonly Library[], all: ReadonlyMap<string, Word>, methods: ReadonlyMap<string, ReadonlyMap<string, Word>>): NonNullable<Words['behind']> {
  let around: Around | undefined;
  /** The type in front of the name, as it stands in the way it is written. */
  const typeIn = (word: Word | undefined): string | undefined => {
    const way = word?.ways.find((w) => w.includes('('));
    const at = way?.search(new RegExp(`\\b${word!.name}\\(`)) ?? -1;
    return at > 0 ? way!.slice(0, at).trim() : undefined;
  };
  const objects = (name: string): string | undefined => {
    for (const lib of used) {
      const cls = lib.objects?.[name]?.[0] ?? written(lib.code ?? '').objects.find(([n]) => n === name)?.[1];
      if (cls) return cls;
    }
    return undefined;
  };
  return (before) => {
    around ??= {
      named: [...[program, ...others].map(namedIn), ...used.flatMap((lib) => (lib.code ? [named(lib.code)] : []))],
      calls: (name) => typeIn(all.get(name)),
      asks: (cls, name) => typeIn(methods.get(cls)?.get(name)),
      object: objects,
      isClass: (name) => methods.has(name) || all.get(name)?.kind === 'class',
    };
    const found = reached(before, around);
    if (!found) return undefined;
    const list = new Map<string, Word>();
    let cls = found.cls;
    for (let n = 0; cls !== undefined && n < 6; n++) {
      const no = around.named.findIndex((a) => a.classes.has(cls!));
      const made = around.named[no]?.classes.get(cls);
      for (const [name, type] of made?.fields ?? []) {
        if (name.endsWith('_') ? !found.inside : made!.closed.has(name) && !found.inside) continue;
        if (!list.has(name)) list.set(name, { name, kind: no <= others.length ? 'own' : 'constant', ways: [`${type} ${name}`] });
      }
      for (const [name, word] of methods.get(cls) ?? []) if (!list.has(name) && name !== cls) list.set(name, word);
      if (found.inside) for (const name of made?.closed ?? []) if (!list.has(name)) list.set(name, { name, kind: 'own', ways: [`${made!.gives.get(name) ?? ''} ${name}()`.trim()] });
      cls = made?.from?.split('::').at(-1);
    }
    return list;
  };
}

/** Names for a program that is being written. It does not have to be complete. `others`: the texts of its other files. */
export function wordsFor(item: Item, program: string, others: readonly string[] = []): Words {
  const source = [program, ...others].join('\n');
  const board = boardOf(item);
  const used: Library[] = [LIBRARIES['']!, ...(board?.always ?? [])];
  const seen = new Set(['']);
  const include = (name: string): void => {
    const lib = LIBRARIES[name];
    if (!lib || seen.has(name)) return;
    seen.add(name);
    lib.needs?.forEach(include);
    used.push(lib);
  };
  for (const m of source.matchAll(/^\s*#\s*include\s*[<"]([^>"\n]+)[>"]/gm)) include(m[1]!);
  for (const { homes } of board?.always ?? []) if (homes) for (const [word] of source.matchAll(/[A-Za-z_]\w*/g)) if (Object.hasOwn(homes, word)) include(homes[word]!);

  const all = new Map<string, Word>();
  const members: Words['members'] = new Map();
  const methods = new Map<string, Map<string, Word>>();
  for (const name of Object.keys(board?.names ?? {})) all.set(name, { name, kind: 'constant', ways: [] });
  for (const lib of used) {
    functions(lib.functions, all);
    for (const name of Object.keys(lib.constants ?? {})) all.set(name, { name, kind: 'constant', ways: [] });
    for (const name of Object.keys(lib.registers?.types ?? {})) all.set(name, { name, kind: 'constant', ways: [] });
    for (const [name, c] of Object.entries(lib.classes ?? {})) {
      all.set(name, { name, kind: 'class', ways: Object.keys(c.make).map((m) => `${name}${m}`) });
      methods.set(name, functions(c.methods, new Map()));
    }
    const { classes, constants, objects } = written(lib.code ?? '');
    for (const name of constants) all.set(name, { name, kind: 'constant', ways: [] });
    for (const [name, can] of classes) {
      if (name.endsWith('_')) continue;
      all.set(name, { name, kind: 'class', ways: [] });
      methods.set(name, can);
      // For what belongs to the class itself: BLEDevice::init
      members.set(name, can);
    }
    const plain = plainC(lib.code ?? '');
    for (const [name, way] of plain.functions) {
      const known = all.get(name);
      if (!known) all.set(name, { name, kind: 'function', ways: [way] });
      else if (known.kind === 'function' && !known.ways.includes(way)) known.ways.push(way);
    }
    for (const [name, fields] of plain.structs) {
      if (classes.has(name)) continue;
      if (!name.includes('.') && !inner(name)) all.set(name, { name, kind: 'class', ways: [] });
      methods.set(name, fields);
      members.set(name, fields);
    }
    for (const [name, cls] of objects) {
      if (!classes.has(cls)) continue;
      all.set(name, { name, kind: 'object', ways: [] });
      members.set(name, classes.get(cls)!);
    }
    for (const [name, [cls]] of Object.entries(lib.objects ?? {})) {
      all.set(name, { name, kind: 'object', ways: [] });
      const list = methods.get(cls);
      if (list) members.set(name, list);
    }
  }
  for (const way of Object.keys(MACROS).filter((m) => m.startsWith('bit'))) {
    const name = way.slice(0, way.indexOf('('));
    all.set(name, { name, kind: 'function', ways: [way.replace('v', 'value').replace('n', 'bit').replace(' b)', ' on)')] });
  }
  // The names of the program itself, without its comments and texts.
  const bare = source.replace(/\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?/g, ' ').replace(/^\s*#\s*include[^\n]*/gm, '');
  ownWords([...others, program], all, methods);
  for (const [name] of bare.matchAll(/[A-Za-z_]\w*/g)) if (!all.has(name)) all.set(name, { name, kind: 'own', ways: [] });
  for (const m of bare.matchAll(/\b([A-Za-z_]\w*)(?:\s*[&*]\s*|\s+)([A-Za-z_]\w*)\s*[;({=,[)]/g)) {
    const list = methods.get(m[1]!);
    if (list) members.set(m[2]!, list);
  }
  return { all, members, behind: behindOf(program, others, used, all, methods) };
}

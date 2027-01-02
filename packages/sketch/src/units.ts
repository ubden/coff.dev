import { byFileName, isBuilt, kindOf, layoutOf, type Options, type OwnLibrary, type ProgramFile } from '@coff/project';
import { fileOf, MOST_FILES, reach, wayFrom } from './files.ts';
import { lex, type Lexed, type Shelf, type Token } from './lex.ts';
import { closest, fail, type Spot } from './problem.ts';

/** What belongs to a program besides its main file. */
export interface More {
  /** The other files of the board. */
  files?: readonly ProgramFile[] | undefined;
  /** Libraries of the person. Those for the other language are passed over. */
  libraries?: readonly OwnLibrary[] | undefined;
  /** What is set for the board, see options.ts. */
  options?: Options | undefined;
  /** Reads the functions of libraries as well that nobody calls, to find out what in them does not work here. */
  whole?: boolean;
  /** When the program is built, in seconds since 1970, for a run that has to go the same way every day. Its day and hour are those of Greenwich. */
  now?: number | undefined;
}

/** A part of the program that the compiler reads on its own: the sketch with all its tabs, or one .cpp file. It only knows what is written in it and in the headers it includes. */
export interface Unit {
  /** Its own file. The first unit is the sketch. */
  file: number;
  /** All files it is made of. */
  files: ReadonlySet<number>;
  /** Headers in it that are none of the person's files. */
  includes: Lexed['includes'];
  /** A .c file, which other rules count for. */
  c: boolean;
}

export interface Joined extends Lexed {
  units: Unit[];
  /** Names of all files, the program itself first. Those of libraries start with `libraries/`. */
  names: string[];
  /** From this file on they belong to libraries. */
  foreign: number;
}

interface Shelved {
  name: string;
  text: string;
  library?: OwnLibrary;
}

/** What the files of a library are called in a program. */
export const LIBRARY_FOLDER = 'libraries/';

/** Where a word stands, as one number. */
const spotOf = (t: Spot): number => t.line * 65536 + Math.min(65535, t.col);

/** Reads a program with all its files. `builtIn`: headers that are there without them. `names` gets the names of the files as they come, so that a mistake can name its own. `plain`: the program itself is C. `folders`: the files lie in main/ and components/, as in a project of ESP-IDF. */
export function join(code: string, more: More, macros: Record<string, string>, builtIn: (name: string) => boolean, names: string[] = [], plain = false, folders = false): Joined {
  const own = [...(more.files ?? [])].filter((f) => kindOf(f.name) !== 'python').sort(byFileName);
  const libraries = (more.libraries ?? []).filter((l) => l.language !== 'python');
  names.push('');
  if (!own.length && !libraries.length) {
    const lexed = lex(code, plain ? without(macros, '__cplusplus') : macros, { text: () => code, name: () => '', find: () => undefined, foreign: () => false, has: builtIn });
    return { ...lexed, units: [{ file: 0, files: lexed.files, includes: lexed.includes, c: plain }], names, foreign: 1 };
  }

  const shelf: Shelved[] = [{ name: '', text: code }, ...own.slice(0, MOST_FILES - 1)];
  const foreign = shelf.length;
  names.push(...own.slice(0, MOST_FILES - 1).map((f) => f.name));
  const place = new Map(shelf.map((f, i) => [f.name, i]));
  /** Libraries whose headers somebody asked for, with their folders. */
  const used = new Map<OwnLibrary, ReturnType<typeof layoutOf>>();
  const layouts = new Map(libraries.map((l) => [l, layoutOf(l)]));
  const use = (library: OwnLibrary): void => {
    if (used.has(library)) return;
    used.set(library, layouts.get(library)!);
    for (const f of library.files) {
      if (kindOf(f.name) === 'other' || /^examples\//.test(f.name) || shelf.length >= MOST_FILES) continue;
      const name = `${LIBRARY_FOLDER}${library.name}/${f.name}`;
      names.push(name);
      place.set(name, shelf.push({ name, text: f.text, library }) - 1);
    }
  };
  /** A header in the folders that a library shows to others. */
  const shown = (library: OwnLibrary, name: string): number | undefined => {
    const { root } = layouts.get(library)!;
    const found = [root, ...(root ? [] : ['utility/'])].map((r) => reach(`${r}x`, name)).find((n) => n !== undefined && library.files.some((f) => f.name === n));
    if (found === undefined) return undefined;
    use(library);
    return place.get(`${LIBRARY_FOLDER}${library.name}/${found}`);
  };

  const finder: Shelf = {
    text: (file) => shelf[file]!.text,
    name: (file) => shelf[file]!.name,
    foreign: (file) => file >= foreign,
    has: (name, quoted, from) => !!(quoted && place.get(reach(shelf[from]!.name, name) ?? '')) || builtIn(name) || [...used.keys()].some((l) => shown(l, name) !== undefined),
    find: (name, quoted, from, at) => {
      const { name: here, library } = shelf[from]!;
      const near = quoted ? reach(here, name) : undefined;
      const beside = near === undefined ? undefined : place.get(near);
      if (beside) return beside;
      // ESP-IDF looks into main/ and into the folders that a component shows to others.
      const part = folders ? own.findIndex((f) => /^(?:main\/(?:include\/)?|components\/[^/]+\/(?:include\/)?)/.exec(f.name)?.[0].length === f.name.length - name.length && f.name.endsWith(name)) : -1;
      if (part >= 0) return part + 1;
      const inside = library && shown(library, name);
      if (inside !== undefined) return inside;
      if (builtIn(name)) return undefined;
      const found = libraries.filter((l) => l !== library && layouts.get(l)!.headers.length > 0).sort((a, b) => score(b, name) - score(a, name)).map((l) => [l, shown(l, name)] as const).find(([, n]) => n !== undefined);
      if (found) return found[1];
      if (library) return undefined;
      // It is not there. Often only a small thing is wrong with its name.
      if (!quoted && place.has(name)) fail(at, `Kendi dosyan tırnakla eklenir: #include "${name}"`, `A file of your own is included with quotes: #include "${name}"`);
      const twin = near === undefined ? undefined : own.find((f) => f.name.toLowerCase() === near.toLowerCase());
      if (twin) fail(at, `"${name}" bulunamadı. Dosyanın adı "${twin.name}". Büyük ve küçük harf de aynı olmalı.`, `"${name}" was not found. The file is called "${twin.name}". Upper and lower case have to match too.`);
      const end = `/${name.toLowerCase().replace(/^(\.\.?\/)+/, '')}`;
      const other = quoted ? own.find((f) => `/${f.name.toLowerCase()}`.endsWith(end)) : undefined;
      if (other) fail(at, `"${name}" ${here.includes('/') ? 'bu dosyanın klasöründe' : 'programın yanında'} yok, başka bir klasörde var. Şöyle yaz: #include "${wayFrom(here, other.name)}"`, `"${name}" does not lie ${here.includes('/') ? 'in the folder of this file' : 'beside the program'}, but in another folder. Write it like this: #include "${wayFrom(here, other.name)}"`);
      const close = quoted ? closest(name, own.map((f) => f.name)) : undefined;
      if (close) fail(at, `"${name}" bulunamadı. "${close}" mi demek istedin?`, `"${name}" was not found. Did you mean "${close}"?`);
      return undefined;
    },
  };

  const compiled = (name: string): boolean => kindOf(name) === 'source' && isBuilt(name, folders);
  const units: Unit[] = [];
  const tokens: Token[] = [];
  const known = new Set<string>();
  const includes: Lexed['includes'] = [];
  const files = new Set<number>();
  /** Words of headers that stand in the program already. */
  const there = new Set<number>();
  let last: Token | undefined;
  const add = (first: number[]): void => {
    const file = first[0]!;
    const c = file ? /\.c$/i.test(shelf[file]!.name) : plain;
    const lexed = lex(shelf[file]!.text, c ? without(macros, '__cplusplus') : macros, finder, first);
    const mine = new Set(first);
    const unit = units.push({ file, files: lexed.files, includes: lexed.includes, c }) - 1;
    const words = lexed.tokens.slice(0, -1);
    const kept = unit ? fresh(words, mine, there) : words;
    if (kept[0] && last) kept[0].after = { line: last.line, col: last.col + last.length, length: 1 };
    for (const t of words) if (!mine.has(fileOf(t.line))) there.add(spotOf(t));
    for (const t of kept) {
      t.unit = unit;
      t.n = tokens.push(t) - 1;
    }
    last = kept.at(-1) ?? last;
    includes.push(...lexed.includes);
    for (const m of lexed.macros) known.add(m);
    for (const f of lexed.files) files.add(f);
  };

  add([0, ...own.flatMap((f, i) => (kindOf(f.name) === 'sketch' && isBuilt(f.name) ? [i + 1] : []))]);
  for (const [i, f] of own.entries()) if (compiled(f.name)) add([i + 1]);
  // A library may bring further ones along.
  for (const [library, { sources }] of used) for (const s of sources) if (place.has(`${LIBRARY_FOLDER}${library.name}/${s}`)) add([place.get(`${LIBRARY_FOLDER}${library.name}/${s}`)!]);

  const end: Spot = last ? { line: last.line, col: last.col + last.length, length: 1 } : { line: 1, col: 1, length: 1 };
  tokens.push({ kind: 'end', text: '', ...end, after: end });
  return { tokens, includes, macros: known, files, units, names, foreign };
}

const without = (macros: Record<string, string>, name: string): Record<string, string> => Object.fromEntries(Object.entries(macros).filter(([n]) => n !== name));

/** How well the name of a library goes with a header, for the case that several of them have it. */
function score({ name }: OwnLibrary, header: string): number {
  const [a, b] = [name.replace(/ /g, '_').toLowerCase(), header.replace(/\.\w+$/, '').toLowerCase()];
  return a === b ? 3 : a.startsWith(b) || a.endsWith(b) ? 2 : a.includes(b) ? 1 : 0;
}

/**
 * The words of a further unit without those of headers that stand in the program already: everything is one program here, and a class can be in it only once.
 * What a header calls `static` is another variable in every unit, and stays.
 */
function fresh(words: Token[], mine: ReadonlySet<number>, there: ReadonlySet<number>): Token[] {
  const out: Token[] = [];
  /** Brackets that are open, and whether they only hold declarations. */
  const open: boolean[] = [];
  const turn = (t: Token, i: number): void => {
    if (t.kind !== 'op') return;
    if ('([{'.includes(t.text)) open.push(t.text === '{' && (words[i - 1]?.kind === 'text' || [1, 2].some((n) => words[i - n]?.text === 'namespace')));
    else if (')]}'.includes(t.text)) open.pop();
  };
  for (let i = 0; i < words.length; i++) {
    const t = words[i]!;
    if (mine.has(fileOf(t.line)) || !open.every((o) => o) || !there.has(spotOf(t))) {
      turn(t, i);
      out.push(t);
      continue;
    }
    // One declaration: up to its semicolon, or up to the end of its block.
    let [end, depth, round] = [i, 0, false];
    for (; end < words.length - 1; end++) {
      const w = words[end]!;
      if (w.kind !== 'op') continue;
      if (w.text === '(' && !depth) round = true;
      if ('([{'.includes(w.text)) depth++;
      else if (')]}'.includes(w.text)) depth--;
      if (depth < 0) break;
      if (!depth && (w.text === ';' || (w.text === '}' && words[end + 1]!.text !== ';' && (round || words[i]!.text !== 'static')))) break;
    }
    // The closing sign of a namespace whose beginning was not known yet.
    if (depth < 0) {
      if (end === i) turn(t, i);
      out.push(...(end === i ? [t] : []));
      i = Math.max(i, end - 1);
      continue;
    }
    const item = words.slice(i, end + 1);
    const head = item.slice(0, Math.max(1, item.findIndex((w) => w.kind === 'op'))).map((w) => w.text);
    if (head.includes('static') && !head.includes('const') && !head.includes('constexpr')) out.push(...item);
    i = end;
  }
  return out;
}

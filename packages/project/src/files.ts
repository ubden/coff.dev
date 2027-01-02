import type { Item, Text } from '@coff/catalog';
import type { Placed } from './project.ts';

/** A file next to the program of a board, or one of a library. */
export interface ProgramFile {
  /** With the folders it lies in: `Motor.h`, `src/tones/Tones.cpp`, `lib/sensor.py`. */
  name: string;
  text: string;
}

/** A library that is not built in. It belongs to the project. */
export interface OwnLibrary {
  name: string;
  /** Modules for MicroPython. Without it, it is one for Arduino. */
  language?: 'python';
  /** Named as in the folder of the library: `library.properties`, `src/Knob.h`. */
  files: ProgramFile[];
}

/** So much fits. It is far more than people need, and keeps a damaged or hostile file from filling the memory. Sizes in letters. */
export const FILE_ROOM = { files: 120, parts: 400, libraries: 40, file: 1_500_000, all: 6_000_000, letters: 63, depth: 8 } as const;

/** What the program of a board is called among its files. */
export const MAIN_FILE = { arduino: 'program.ino', python: 'main.py', assembly: 'program.S', compiled: 'program.hex' } as const;
/** `idf`: the program is one for ESP-IDF. */
export const mainOf = (language: string | undefined, idf = false): string => (idf && !(language && language !== 'arduino') ? 'main.c' : language !== undefined && Object.hasOwn(MAIN_FILE, language) ? MAIN_FILE[language as keyof typeof MAIN_FILE] : MAIN_FILE.arduino);

/** What the program of a board is written in where it is no Arduino sketch. `assembly`: for the chip itself. `compiled`: machine code that was made elsewhere, as Intel HEX. */
export const OTHER_LANGUAGES = ['python', 'assembly', 'compiled'] as const;
export type OtherLanguage = (typeof OTHER_LANGUAGES)[number];

/** Whether it is a computer with Linux: a Raspberry Pi. It runs Python 3 and no Arduino sketches. */
export const runsLinux = (item: Pick<Item, 'kind' | 'chip'> | undefined): boolean => item?.kind === 'board' && /^(BCM|RP3A0)/.test(item.chip ?? '');
/** The language of the program on a board. A Raspberry Pi knows Python only, so a project does not have to say it. */
export const languageOf = (item: Pick<Item, 'kind' | 'chip'> | undefined, language: 'arduino' | OtherLanguage | undefined): 'arduino' | OtherLanguage => (runsLinux(item) ? 'python' : (language ?? 'arduino'));

/** Names that Windows keeps for itself, whatever stands behind the point. */
const TAKEN = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
const PART = /^[\p{L}\p{N}_][\p{L}\p{M}\p{N}_.+()@ -]*$/u;

/** Folders that tools make for themselves. Nothing in them belongs to a project. */
export const MADE_BY_TOOLS = /^(node_modules|build|__pycache__)$/i;

/** A name that every computer accepts and that stays inside of its folder. */
export const isPath = (name: unknown, depth: number = FILE_ROOM.depth): name is string =>
  typeof name === 'string' && name.split('/').length <= depth && name.split('/').every((p) => p.length <= FILE_ROOM.letters && PART.test(p) && !/[. ]$/.test(p) && !TAKEN.test(p));

export type FileKind = 'sketch' | 'source' | 'header' | 'python' | 'assembly' | 'other';
export const kindOf = (name: string): FileKind => (/\.(ino|pde)$/i.test(name) ? 'sketch' : /\.(cpp|c)$/i.test(name) ? 'source' : /\.(h|hh|hpp|tpp|ipp)$/i.test(name) ? 'header' : /\.py$/i.test(name) ? 'python' : /\.(s|asm|inc)$/i.test(name) ? 'assembly' : 'other');

/** Whether the Arduino IDE builds a file of a sketch. An .ino file has to lie beside the program, a .cpp file there or in `src`. Headers are read by the files that include them. `idf`: a project of ESP-IDF has them in `main` and `components` too. */
export const isBuilt = (name: string, idf = false): boolean => (kindOf(name) === 'sketch' ? !name.includes('/') : kindOf(name) !== 'source' || !name.includes('/') || name.startsWith('src/') || (idf && /^(main|components)\//.test(name)));

/** In the order in which the Arduino IDE shows and joins the files of a sketch. */
export const byFileName = (a: { name: string }, b: { name: string }): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** What is wrong with the name of a new file, or nothing. `others`: the names that are there. */
export function wrongName(name: string, language: string | undefined, others: readonly string[]): Text | undefined {
  if (!name) return { tr: 'Dosyanın bir adı olmalı.', en: 'The file needs a name.' };
  if (name.split('/').some((p) => TAKEN.test(p))) return { tr: 'Windows bu adı kendine ayırır. Başka bir ad seç.', en: 'Windows keeps this name for itself. Choose another one.' };
  const parts = name.split('/');
  const tools = parts.slice(0, -1).find((p) => MADE_BY_TOOLS.test(p));
  if (tools) return { tr: `"${tools}" klasörünü başka araçlar kendileri için açar. Başka bir klasör adı seç.`, en: `Other tools make the folder "${tools}" for themselves. Choose another name for the folder.` };
  if (parts.length > FILE_ROOM.depth) return { tr: `En çok ${FILE_ROOM.depth - 1} klasör iç içe olabilir.`, en: `Folders can be at most ${FILE_ROOM.depth - 1} deep.` };
  if (parts.some((p) => p.length > FILE_ROOM.letters)) return { tr: `Bu ad çok uzun. En çok ${FILE_ROOM.letters} harf olabilir.`, en: `This name is too long. It can have up to ${FILE_ROOM.letters} letters.` };
  if (!isPath(name)) return { tr: 'Bu ad olmaz. Harf, rakam, nokta, alt çizgi ve kısa çizgi kullan. Ad harf, rakam ya da alt çizgiyle başlar.', en: 'This name does not work. Use letters, digits, points, underscores and dashes. It starts with a letter, a digit or an underscore.' };
  const low = name.toLowerCase();
  // Such a file would lie beside the program and nothing would ever read it.
  const kind = kindOf(name);
  if (language === 'python' ? kind === 'sketch' || kind === 'source' || kind === 'header' : kind === 'python') {
    const [tr, en] = language === 'python' ? ['Bu kartın programı Python. Dosyanın adı .py ile bitmeli.', 'The program of this board is in Python. The name of the file has to end in .py.'] : ['Bu kartın programı Arduino dilinde. Bir .py dosyası ona eklenemez. .h, .cpp ya da .ino kullan.', 'The program of this board is in the Arduino language. A .py file cannot be a part of it. Use .h, .cpp or .ino.'];
    return { tr, en };
  }
  if (low.startsWith('libraries/')) return { tr: '"libraries" klasörü kütüphanelerin yeridir. Başka bir klasör adı seç.', en: 'The folder "libraries" is the place of the libraries. Choose another name for the folder.' };
  // On most computers these two would be the same file.
  const twin = [mainOf(language), ...others].find((o) => o.toLowerCase() === low);
  if (twin) return { tr: `"${twin}" adında bir dosya zaten var.`, en: `There is a file "${twin}" already.` };
  if (others.some((o) => o.toLowerCase().startsWith(`${low}/`)) || others.some((o) => low.startsWith(`${o.toLowerCase()}/`))) return { tr: 'Bu adda bir klasör ya da dosya zaten var.', en: 'There is a folder or a file with this name already.' };
  return undefined;
}

/** The same board with these files next to its program. */
export function withFiles(placed: Placed, files: readonly ProgramFile[]): Placed {
  const { files: _, ...rest } = placed;
  return files.length ? { ...rest, files: [...files].sort(byFileName) } : rest;
}

/** Reads files out of something that may come from anywhere. Throws an Error when it is no list of files. */
export function readFiles(data: unknown, most: number = FILE_ROOM.files): ProgramFile[] {
  if (!Array.isArray(data) || data.length > most) throw new Error('structure');
  const seen = new Set<string>();
  let all = 0;
  return data.map((f: unknown) => {
    const { name, text } = (f ?? {}) as Partial<ProgramFile>;
    if (!isPath(name) || typeof text !== 'string' || text.length > FILE_ROOM.file || (all += text.length) > FILE_ROOM.all) throw new Error('structure');
    const low = name.toLowerCase();
    if (seen.has(low)) throw new Error('structure');
    seen.add(low);
    return { name, text };
  });
}

export function readLibraries(data: unknown): OwnLibrary[] {
  if (!Array.isArray(data) || data.length > FILE_ROOM.libraries) throw new Error('structure');
  const names = new Set<string>();
  return data.map((l: unknown) => {
    const { name, language, files } = (l ?? {}) as Partial<OwnLibrary>;
    if (!isPath(name) || name.includes('/') || names.has(name.toLowerCase()) || (language !== undefined && language !== 'python')) throw new Error('structure');
    names.add(name.toLowerCase());
    return { name, ...(language && { language }), files: readFiles(files, FILE_ROOM.parts) };
  });
}

/** The files of all libraries with the names that they have in the folder of a project, for somebody who reads them: the examples come last. */
export const filesOf = (libraries: readonly OwnLibrary[] | undefined): ProgramFile[] => (libraries ?? []).flatMap((l) => [false, true].flatMap((shows) => l.files.filter((f) => f.name.startsWith('examples/') === shows)).map((f) => ({ name: `libraries/${l.name}/${f.name}`, text: f.text })));

// Libraries

export interface LibraryFacts {
  name?: string;
  version?: string;
  /** One sentence about it, as its author wrote it. */
  about?: string;
  /** Kinds of chips it was made for. Empty: all of them. */
  chips: string[];
  /** Headers that a program should include. */
  includes?: string[];
}

/** What `library.properties` says. */
export function factsOf(library: Pick<OwnLibrary, 'files'>): LibraryFacts {
  const text = library.files.find((f) => f.name === 'library.properties')?.text ?? '';
  const all = new Map(text.split(/\r?\n/).flatMap((l) => (/^\s*#/.test(l) || !l.includes('=') ? [] : [[l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()] as const])));
  const list = (key: string) => (all.get(key) ?? '').split(',').map((w) => w.trim()).filter(Boolean);
  const chips = list('architectures');
  const [name, version, about] = ['name', 'version', 'sentence'].map((k) => all.get(k)?.slice(0, 300));
  const includes = list('includes');
  return { ...(name && { name }), ...(version && { version }), ...(about && { about }), chips: chips.includes('*') ? [] : chips, ...(includes.length && { includes }) };
}

/** Where the code of a library lies: with `src` that folder and all below it, otherwise the folder itself and `utility`. */
export function layoutOf(library: OwnLibrary): { root: string; headers: string[]; sources: string[] } {
  const names = library.files.map((f) => f.name);
  if (library.language === 'python') return { root: '', headers: [], sources: names.filter((n) => kindOf(n) === 'python' && !n.startsWith('examples/')) };
  const deep = names.includes('library.properties') && names.some((n) => n.startsWith('src/'));
  const root = deep ? 'src/' : '';
  const code = deep ? names.filter((n) => n.startsWith('src/')) : names.filter((n) => /^(utility\/)?[^/]+$/.test(n));
  return { root, headers: code.filter((n) => kindOf(n) === 'header' && !n.slice(root.length).includes('/')).sort(), sources: code.filter((n) => kindOf(n) === 'source').sort() };
}

/** What a program writes at its top to use a library: names of headers, or of modules. */
export function headsOf(library: OwnLibrary): string[] {
  // A folder without an `__init__.py` only holds modules, as `umqtt` does.
  if (library.language === 'python') return [...new Set(layoutOf(library).sources.filter((n) => !n.includes('/') || n.endsWith('/__init__.py') || !library.files.some((f) => f.name === `${n.split('/')[0]}/__init__.py`)).map((n) => n.replace(/\/__init__\.py$|\.py$/, '').replaceAll('/', '.')))].filter((n) => !n.includes('.') || !library.files.some((f) => f.name === `${n.split('.')[0]}/__init__.py`)).sort();
  const { root, headers } = layoutOf(library);
  const { includes } = factsOf(library);
  const there = headers.map((h) => h.slice(root.length));
  return includes?.filter((h) => there.includes(h)).length ? includes.filter((h) => there.includes(h)) : there.filter((h) => /\.(h|hpp|hh)$/i.test(h));
}

export interface LibraryExample {
  name: string;
  code: string;
  files: ProgramFile[];
}

/** The sketches in its folder `examples`. */
export function examplesOf(library: OwnLibrary): LibraryExample[] {
  const inside = library.files.filter((f) => f.name.startsWith('examples/'));
  if (library.language === 'python') return inside.filter((f) => kindOf(f.name) === 'python').map((f) => ({ name: f.name.slice(9, -3), code: f.text, files: [] }));
  return inside.flatMap((f) => {
    const [, folder, own] = /^(.*\/)([^/]+)\.(?:ino|pde)$/i.exec(f.name) ?? [];
    // The program has the name of its folder. The others are its tabs.
    if (!folder || !folder.endsWith(`/${own}/`)) return [];
    return [{ name: folder.slice(9, -1), code: f.text, files: inside.filter((o) => o !== f && o.name.startsWith(folder)).map((o) => ({ name: o.name.slice(folder.length), text: o.text })).sort(byFileName) }];
  });
}

/** Does this code ask for one of the headers or modules of the library? */
const asks = (text: string, library: OwnLibrary): boolean => {
  if (library.language === 'python') return headsOf(library).some((n) => new RegExp(`^[ \\t]*(?:import|from)[ \\t][^#\\n]*(?<![\\w.])${n.replaceAll('.', '\\.')}(?!\\w)`, 'm').test(text));
  const { root, headers } = layoutOf(library);
  return [...text.matchAll(/^[ \t]*#[ \t]*include[ \t]*[<"]([^>"\n]+)[>"]/gm)].some((m) => headers.includes(root + m[1]!) || library.files.some((f) => f.name === root + m[1]!));
};

/** The libraries that these programs use, with those that they use themselves. */
export function librariesFor(items: readonly Placed[], libraries: readonly OwnLibrary[] = []): OwnLibrary[] {
  const used = new Set<OwnLibrary>();
  const see = (text: string): void => {
    for (const l of libraries) {
      if (used.has(l) || !asks(text, l)) continue;
      used.add(l);
      for (const n of layoutOf(l).sources.concat(l.files.filter((f) => kindOf(f.name) === 'header').map((f) => f.name))) see(l.files.find((f) => f.name === n)!.text);
    }
  };
  for (const { code = '', files = [] } of items) for (const text of [code, ...files.map((f) => f.text)]) see(text);
  return libraries.filter((l) => used.has(l));
}

/** Files that a library keeps in a project. Pictures, tests and papers stay outside. */
const KEPT = /^(library\.properties|keywords\.txt|(LICEN[CS]E|COPYING|NOTICE)[^/]*)$/i;
/** Which files of a folder or an archive are worth reading for a library. Some have thousands of pages and pictures around it. */
export const belongsToLibrary = (name: string): boolean => isPath(name) && (kindOf(name) !== 'other' || KEPT.test(name.split('/').at(-1)!)) && !/(^|\/)(node_modules|build|__pycache__)\//i.test(name);
const TESTS = /^(setup|conftest|main|boot|manifest|test\w*|\w+_test)\.py$/i;

/** Finds the libraries in the files of an archive or a folder. `called`: the name of that archive. */
export function findLibraries(files: readonly ProgramFile[], called: string): OwnLibrary[] | { tr: string; en: string } {
  const folderOf = (name: string) => name.slice(0, name.lastIndexOf('/') + 1);
  const least = (list: string[]) => list.filter((f) => f.split('/').length === Math.min(...list.map((x) => x.split('/').length)));
  const plain = files.filter((f) => !/(^|\/)(examples?|tests?|extras|docs?)\//i.test(f.name));
  const marked = least(plain.filter((f) => f.name.split('/').at(-1) === 'library.properties').map((f) => folderOf(f.name)));
  // Old libraries have no such file. Their headers lie in the folder itself.
  const headers = marked.length ? [] : least(plain.filter((f) => kindOf(f.name) === 'header').map((f) => folderOf(f.name)));
  // Without that file the Arduino IDE does not look into `src`: https://arduino.github.io/arduino-cli/latest/library-specification/
  const inside = headers.length ? /(?:^|\/)(src|include)\/$/.exec(headers[0]!)?.[1] : undefined;
  if (inside) return { tr: `Bu kütüphanenin kodu ${inside} klasöründe ama library.properties dosyası yok. Arduino IDE de onu böyle açmaz. Klasörün içine, içinde name=${called} satırı olan bir library.properties dosyası koy${inside === 'src' ? '' : ' ve bütün kodu src klasörüne taşı'}.`, en: `The code of this library is in the folder ${inside}, but it has no library.properties. The Arduino IDE does not take it like this either. Put a file library.properties with the line name=${called} into its folder${inside === 'src' ? '' : ' and move all of its code to the folder src'}.` };
  const roots = marked.length ? marked : [...new Set(headers)].slice(0, 1);
  const cut = (root: string) => files.filter((f) => f.name.startsWith(root)).map((f) => ({ name: f.name.slice(root.length), text: f.text }));
  const clean = (name: string): string => name.replace(/-(main|master)$/i, '').normalize('NFC').replace(/[^\p{L}\p{M}\p{N}_.+()@ -]+/gu, ' ').replace(/^[^\p{L}\p{N}_]+|[. ]+$/gu, '').slice(0, FILE_ROOM.letters).trim();
  const nameFor = (root: string): string => clean(root.split('/').at(-2) ?? '') || clean(called) || 'library';
  const out: OwnLibrary[] = [];
  for (const root of roots.slice(0, FILE_ROOM.libraries)) {
    const all = cut(root);
    const lib: OwnLibrary = { name: nameFor(root), files: all };
    lib.name = clean(factsOf(lib).name ?? '') || lib.name;
    const { headers: tops, sources, root: from } = layoutOf(lib);
    const code = new Set([...tops, ...sources]);
    lib.files = all.filter((f) => KEPT.test(f.name) || code.has(f.name) || (kindOf(f.name) !== 'other' && f.name.startsWith(from || 'utility/')) || (f.name.startsWith('examples/') && ['sketch', 'source', 'header'].includes(kindOf(f.name)))).sort(byFileName);
    if (tops.length) out.push(lib);
  }
  if (out.length) return out;

  const scripts = plain.filter((f) => kindOf(f.name) === 'python' && !TESTS.test(f.name.split('/').at(-1)!));
  if (scripts.length) {
    // `sensor-main/sensor/__init__.py`: the folder around a package is not part of its name.
    const packages = scripts.filter((f) => f.name.endsWith('/__init__.py')).map((f) => folderOf(f.name));
    const tops = packages.filter((p) => !packages.some((o) => o !== p && p.startsWith(o)));
    const root = tops.length ? folderOf(tops[0]!.slice(0, -1)) : least(scripts.map((f) => folderOf(f.name)))[0]!;
    const mine = scripts.filter((f) => f.name.startsWith(root) && (tops.some((p) => f.name.startsWith(p)) || folderOf(f.name) === root));
    const shown = files.filter((f) => /(^|\/)examples?\/[^/]+\.py$/i.test(f.name)).map((f) => ({ name: `examples/${f.name.split('/').at(-1)!}`, text: f.text }));
    const license = files.filter((f) => folderOf(f.name).length <= root.length && KEPT.test(f.name.split('/').at(-1)!)).slice(0, 1).map((f) => ({ name: f.name.split('/').at(-1)!, text: f.text }));
    const one = mine.length === 1 ? mine[0]!.name.slice(root.length).replace(/\/__init__\.py$|\.py$/, '') : tops.length === 1 ? tops[0]!.slice(root.length, -1) : '';
    const list = [...mine.map((f) => ({ name: f.name.slice(root.length), text: f.text })), ...shown, ...license];
    return [{ name: clean(one) || nameFor(root), language: 'python', files: list.filter((f, i) => list.findIndex((o) => o.name.toLowerCase() === f.name.toLowerCase()) === i).sort(byFileName) }];
  }
  if (files.some((f) => kindOf(f.name) === 'sketch')) return { tr: 'Bu bir kütüphane değil, bir program: içinde .ino dosyası var ama başlık dosyası (.h) yok.', en: 'This is a program and no library: it has an .ino file but no header (.h).' };
  return { tr: 'Burada kütüphane bulunamadı. Bir Arduino kütüphanesinde en az bir başlık dosyası (.h), bir MicroPython kütüphanesinde bir .py dosyası olur.', en: 'There is no library in here. One for Arduino has at least one header (.h), one for MicroPython a .py file.' };
}

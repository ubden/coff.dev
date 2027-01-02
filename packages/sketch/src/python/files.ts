import { byFileName, kindOf } from '@coff/project';
import { FILE, fileOf, MOST_FILES } from '../files.ts';
import { SketchError, type Problem, type Spot } from '../problem.ts';
import { LIBRARY_FOLDER, type More } from '../units.ts';
import { check, every } from './check.ts';
import type { Code } from './code.ts';
import { compileProgram } from './compile.ts';
import { absolute, isInside, moduleIn } from './disk.ts';
import { libraries as librariesFor } from './native.ts';
import { parse } from './parse.ts';
import type { Stat } from './tree.ts';

/** The files of a program in Python, as they lie on the board. */
export interface Files {
  /** Names for the person: the program itself has none, those of libraries start with `libraries/`. */
  names: string[];
  /** Where they lie on the board, in the same order. */
  paths: string[];
  texts: string[];
  /** From this file on they belong to libraries. */
  foreign: number;
  /** What has been read already, by the number of the file. */
  codes: Map<number, Code>;
}

/** Puts the files of a program next to each other. On a Raspberry Pi a library lies beside the program, on a small board in `lib`. */
export function filesOf(source: string, more: More, family?: string): Files {
  const lib = family === 'linux' ? '' : 'lib/';
  const own = [...(more.files ?? [])].filter((f) => !['sketch', 'source', 'header'].includes(kindOf(f.name))).sort(byFileName);
  const libraries = (more.libraries ?? []).filter((l) => l.language === 'python').flatMap((l) => l.files.filter((f) => kindOf(f.name) === 'python' && !f.name.startsWith('examples/')).map((f) => ({ name: `${LIBRARY_FOLDER}${l.name}/${f.name}`, path: lib + f.name, text: f.text })));
  // A file that lies in `lib` by itself is the newer one.
  const all = [...own.map((f) => ({ ...f, path: f.name })), ...libraries.filter((f, i) => !own.some((o) => o.name === f.path) && libraries.findIndex((o) => o.path === f.path) === i)].slice(0, MOST_FILES - 1);
  return { names: ['', ...all.map((f) => f.name)], paths: ['main.py', ...all.map((f) => f.path)], texts: [source, ...all.map((f) => clean(f.text))], foreign: 1 + Math.min(all.length, own.length), codes: new Map() };
}
/** The same line ends everywhere, whatever the computer has written. */
export const clean = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/^\ufeff/, '');

/**
 * Reads all files that the program comes to by itself: a mistake in one of them is better known before it runs.
 * What only a `try` asks for, or what the program writes while it runs, is read when it is needed.
 */
export function readAll(files: Files, family: string): { body: Stat[]; warnings: Problem[]; lines: Set<number> } {
  const { paths, texts, codes } = files;
  const number = new Map(paths.map((p, i) => [p, i]));
  const folders = new Set(paths.flatMap((p) => p.split('/').slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join('/'))));
  const library = librariesFor(family);
  const three = family === 'linux';
  /** A program that changes `sys.path` may find its modules in any folder. */
  const places = ['lib', ...(texts.slice(0, files.foreign).some((t) => t.includes('sys.path')) ? folders : [])];
  const find = (name: string): { path: string; folder?: string } | undefined => {
    if (isInside(name, three)) return undefined;
    const at = (folder: string) => moduleIn(name, folder, (p) => number.has(p), (p) => folders.has(p), three);
    const lib = library.get(name);
    const builtIn = lib && (!lib.families || lib.families.includes(family));
    const first = at('');
    if (builtIn) return three && first && !number.has(first.path) ? undefined : first;
    return first ?? places.map(at).find((f) => f);
  };
  const lines = new Set<number>();
  const warnings: Problem[] = [];
  const boot = family === 'linux' || family === 'microbit' ? undefined : number.get('boot.py');
  /** The program and boot.py, which share their variables. */
  const pair = new Map<number, Stat[]>();
  const checks: (() => Problem[])[] = [];
  const read = (i: number, module: string, isPackage: boolean, soft: boolean): Stat[] => {
    if (codes.has(i)) return [];
    let body: Stat[];
    try {
      body = parse(texts[i]!, i * FILE + 1);
      codes.set(i, compileProgram(body, paths[i]!));
    } catch (e) {
      if (soft && e instanceof SketchError) return [];
      throw e;
    }
    const maybe = new Set<unknown>();
    every(body, (s) => s.k === 'try' && every(s.body, (n) => maybe.add(n)));
    const after: [name: string, at: { path: string; folder?: string }, soft: boolean][] = [];
    const known = (path: string, names: readonly string[] = [], unsure = false): boolean => {
      const full = absolute(path, module, isPackage);
      if (full === undefined) return false;
      const parts = full.split('.');
      let found = false;
      for (const [n] of parts.entries()) {
        const name = parts.slice(0, n + 1).join('.');
        const there = find(name);
        found = !!there || (n > 0 && library.has(name));
        if (there) after.push([name, there, unsure]);
      }
      if (found) for (const name of names) if (find(`${full}.${name}`)) after.push([`${full}.${name}`, find(`${full}.${name}`)!, unsure]);
      return found;
    };
    const unread = (path: string, at: Spot): void => {
      if (i >= files.foreign || !isInside(path, three) || !number.has(`${path}.py`)) return;
      warnings.push({ line: at.line, col: at.col, length: at.length, text: { tr: `${path}.py dosyan hiç okunmaz. ${path} modülü Python'ın kendi içindedir ve her zaman o açılır. Kendi dosyana başka bir ad ver.`, en: `Your file ${path}.py is never read. The module ${path} is a part of Python itself and always comes first. Give your file another name.` } });
    };
    every(body, (s) => {
      if (s.k === 'import') for (const { path, at } of s.names) (known(path, [], maybe.has(s)), unread(path, at));
      if (s.k === 'from') unread(s.path, s.at);
      if (s.k === 'from') known(s.path, s.names === '*' ? [] : s.names.map((n) => n.name), maybe.has(s));
    });
    if (i < files.foreign) {
      for (const n of codes.get(i)!.lines) lines.add(n);
      const other = boot === undefined ? undefined : i === 0 ? boot : i === boot ? 0 : undefined;
      if (other !== undefined) pair.set(i, body);
      checks.push(() => check(body, codes.get(i)!, family, (path) => (find(absolute(path, module, isPackage)?.split('.')[0] ?? '') ? known(path) : undefined), pair.get(other!), codes.get(other!)));
    }
    for (const [name, { path, folder }, unsure] of after) if (number.has(path)) read(number.get(path)!, name, !!folder, unsure || soft);
    return body;
  };
  const body = read(0, '__main__', false, false);
  if (boot) read(boot, '__main__', false, false);
  for (const c of checks) warnings.push(...c());
  // Those of the program first, then file by file.
  warnings.sort((a, b) => fileOf(a.line) - fileOf(b.line));
  return { body, warnings, lines };
}

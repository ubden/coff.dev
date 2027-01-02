import { byFileName, isPath, kindOf, librariesFor, withFiles, type Options, type OwnLibrary, type Placed, type ProgramFile, type Project } from '@coff/project';
import { LIBRARY_FOLDER, lineOf, outline, outlineOfPython, reach, wayFrom, type More, type Named, type Program } from '@coff/sketch';

// A program of several files, as the code window works with it.

/** One file of the program of a board: nothing for the program itself, `Lamp.h` for one beside it, `libraries/Knob/src/Knob.cpp` for one of a library. */
export type OpenFile = string | undefined;

/** What belongs to a program besides its text. */
export const moreOf = (project: Project, placed: Placed | undefined): More => ({ files: placed?.files, libraries: project.libraries, options: placed?.options });

const NONE: readonly never[] = [];
const sameFiles = (a: readonly ProgramFile[] = NONE, b: readonly ProgramFile[] = NONE): boolean => a === b || (a.length === b.length && a.every((f, i) => f === b[i] || (f.name === b[i]!.name && f.text === b[i]!.text)));
const sameOptions = (a: Options = {}, b: Options = {}): boolean => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k]);
/** Would both make the same program? A library that it does not ask for changes nothing. */
export function sameMore(a: More, b: More, placed: Placed): boolean {
  const [x, y] = a.libraries === b.libraries ? [NONE, NONE] : [librariesFor([placed], a.libraries), librariesFor([placed], b.libraries)];
  return sameOptions(a.options, b.options) && sameFiles(a.files, b.files) && (x === y || (x.length === y.length && x.every((l, i) => l === y[i] || (l.name === y[i]!.name && sameFiles(l.files, y[i]!.files)))));
}

/** The library that a file belongs to, and what the file is called in it. */
export function libraryOf(file: OpenFile, libraries: readonly OwnLibrary[] = NONE): { library: OwnLibrary; name: string } | undefined {
  if (!file?.startsWith(LIBRARY_FOLDER)) return undefined;
  const inside = file.slice(LIBRARY_FOLDER.length);
  const at = inside.indexOf('/');
  const library = libraries.find((l) => l.name === inside.slice(0, at));
  return library && { library, name: inside.slice(at + 1) };
}

/** The text of a file beside the program. Undefined when it is not there any more. */
export function textOf(file: string, { files = NONE, libraries = NONE }: More): string | undefined {
  const own = libraryOf(file, libraries);
  return (own ? own.library.files : files).find((f) => f.name === (own?.name ?? file))?.text;
}

/** A program with another text in one of its files. */
export function withFile<T extends { code: string; more: More }>(program: T, file: OpenFile, text: string): T {
  if (file === undefined) return { ...program, code: text };
  const { files = NONE, libraries } = program.more;
  const own = libraryOf(file, libraries);
  return { ...program, more: own ? { files, libraries: libraries!.map((l) => (l === own.library ? { ...l, files: replaced(l.files, own.name, text) } : l)) } : { files: replaced(files, file, text), libraries } };
}

const changed = (project: Project, uid: string, change: (placed: Placed) => Placed): Project => ({ ...project, items: project.items.map((i) => (i.uid === uid ? change(i) : i)) });
const replaced = (files: readonly ProgramFile[], name: string, text: string): ProgramFile[] => files.map((f) => (f.name === name ? { name, text } : f));

/** The project with another text in one of the files of a board. */
export function withText(project: Project, uid: string, file: OpenFile, text: string): Project {
  if (file === undefined) return changed(project, uid, (p) => ({ ...p, code: text }));
  const own = libraryOf(file, project.libraries);
  if (own) return { ...project, libraries: project.libraries!.map((l) => (l === own.library ? { ...l, files: replaced(l.files, own.name, text) } : l)) };
  return changed(project, uid, (p) => withFiles(p, replaced(p.files ?? [], file, text)));
}

/** With more files. One that is there already gets the new text. */
export const withMore = (project: Project, uid: string, files: readonly ProgramFile[]): Project =>
  changed(project, uid, (p) => withFiles(p, [...(p.files ?? []).filter((f) => !files.some((n) => n.name === f.name)), ...files]));

export const withoutFile = (project: Project, uid: string, name: string): Project => changed(project, uid, (p) => withFiles(p, (p.files ?? []).filter((f) => f.name !== name)));

/** A file under another name. Lines that include it follow. */
export function renamed(project: Project, uid: string, from: string, to: string): Project {
  // A file in a folder looks beside itself first: in src/Lamp.cpp "Lamp.h" means src/Lamp.h.
  const follow = (text: string, file = ''): string => (kindOf(from) === 'header' ? text.replace(/^([ \t]*#[ \t]*include[ \t]*")([^"\n]+)(")/gm, (line, a: string, name: string, b: string) => (reach(file, name) === from ? a + wayFrom(file, to) + b : line)) : text);
  return changed(project, uid, (p) => withFiles({ ...p, ...(p.code !== undefined && { code: follow(p.code) }) }, (p.files ?? []).map((f) => ({ name: f.name === from ? to : f.name, text: follow(f.text, f.name) }))));
}

/** `Motor` becomes `Motor.ino`, as the Arduino IDE does it, and in MicroPython `Motor.py`. A file that had a name before stays what it was: `was`. */
export const fullName = (typed: string, python: boolean, was = ''): string => {
  const name = typed.trim().replaceAll('\\', '/').normalize('NFC');
  return /\.[^./]+$/.test(name) || !name ? name : `${name}${/\.[^./]+$/.exec(was)?.[0] ?? (python ? '.py' : '.ino')}`;
};

/** What stands in a new file, so that nobody has to know its first lines by heart. */
export function firstLines(name: string, files: readonly ProgramFile[] = NONE): string {
  const kind = kindOf(name);
  if (kind === 'header') return '#pragma once\n\n';
  const head = kind === 'source' && files.find((f) => kindOf(f.name) === 'header' && f.name.replace(/\.\w+$/, '') === name.replace(/\.\w+$/, ''));
  return kind === 'source' ? `#include ${head ? `"${head.name.split('/').at(-1)}"` : '<Arduino.h>'}\n\n` : '';
}

/** The lines of a file that do something, as an editor counts them. */
export function linesOf(program: Program, file: OpenFile, lines: Iterable<number> = program.lines): number[] {
  const first = lineOf(program.files, file, 0);
  return first === undefined ? [] : [...lines].filter((l) => l > first && l < first + 2 ** 20).map((l) => l - first);
}

/** A place in one of the files. */
export interface Spot {
  file: OpenFile;
  at: number;
  /** Letters from there on. */
  length: number;
}

/** All files that a person can look into, the program itself first. Those of libraries come last. */
export function allFiles(code: string, more: More, python: boolean): { file: OpenFile; text: string }[] {
  const mine = (more.files ?? []).map((f) => ({ file: f.name, text: f.text }));
  const libraries = (more.libraries ?? []).filter((l) => (l.language === 'python') === python).flatMap((l) => l.files.filter((f) => !f.name.startsWith('examples/') && kindOf(f.name) !== 'other').map((f) => ({ file: `${LIBRARY_FOLDER}${l.name}/${f.name}`, text: f.text })));
  return [{ file: undefined, text: code }, ...mine, ...libraries];
}

/** Which names stand around a word: `left` in `left.go()`, and the file that a line brings in. */
function wordAt(source: string, at: number): { word: string; owner?: string; path?: string } | undefined {
  const from = at && source.lastIndexOf('\n', at - 1) + 1;
  const end = source.indexOf('\n', at);
  const line = source.slice(from, end < 0 ? undefined : end);
  const path = /^\s*#\s*include\s*[<"]([^>"]+)[>"]/.exec(line)?.[1];
  if (path) return { word: '', path };
  const before = /[\p{L}\p{N}_]*$/u.exec(line.slice(0, at - from))![0];
  const word = before + /^[\p{L}\p{N}_]*/u.exec(line.slice(at - from))![0];
  if (!/^[\p{L}_]/u.test(word)) return undefined;
  const owner = /([\p{L}\p{N}_]+)\s*(?:\.|->|::)\s*$/u.exec(line.slice(0, at - from - before.length))?.[1];
  return { word, ...(owner && { owner }) };
}

/**
 * Where a name of the program is written: the function with its body before the line that only announces it, a member of the right class,
 * and for a name in an include line the file itself. Undefined for a command of the board.
 */
export function whereIs(source: string, at: number, file: OpenFile, code: string, more: More, python: boolean): Spot | undefined {
  const found = wordAt(source, at);
  if (!found) return undefined;
  const files = allFiles(code, more, python).map((f) => (f.file === file ? { file, text: source } : f));
  const top = (f: OpenFile): Spot => ({ file: f, at: 0, length: 0 });
  if (found.path) {
    const { path } = found;
    const beside = reach(file ?? '', path);
    const near = files.find((f) => f.file === beside) ?? files.find((f) => f.file === path) ?? files.find((f) => f.file?.endsWith(`/${path}`));
    return near && top(near.file);
  }
  const { word, owner } = found;
  const named = files.flatMap(({ file: f, text }) => (python ? outlineOfPython : outline)(text).map((n): Named & { file: OpenFile } => ({ ...n, file: f })));
  // The class of the object in front of the dot.
  const made = owner && new RegExp(python ? `(?<![\\p{L}\\p{N}_])${owner}\\s*=\\s*(?:[\\p{L}\\p{N}_]+\\.)?([\\p{L}\\p{N}_]+)\\s*\\(` : `\\b(\\w+)\\s*[&*]?\\s+(?:\\w+(?:\\s*\\([^;]*\\))?\\s*,\\s*)*${owner}\\s*[;({=,[)]`, 'u');
  const cls = made && [source, ...files.map((f) => f.text)].map((t) => made.exec(t)?.[1]).find((c) => named.some((n) => n.kind === 'class' && n.name === c));
  const score = (n: Named & { file: OpenFile }): number =>
    (n.whole ? 0 : 8) + (n.kind === 'class' || !(n.of !== undefined && n.of === n.name) ? 0 : 4) + (owner ? (n.of === (cls ?? owner) ? 0 : n.of ? 2 : 32) : n.of ? 16 : 0) + (n.file === file ? 0 : n.file?.startsWith(LIBRARY_FOLDER) ? 2 : 1);
  const best = named.filter((n) => n.name === word).sort((a, b) => score(a) - score(b))[0];
  if (best) return { file: best.file, at: best.at, length: best.name.length };
  if (!python) return undefined;
  // `import scale`: the module itself.
  const module = files.find((f) => f.file !== undefined && new RegExp(`(?:^|/)${word}(?:/__init__)?\\.py$`).test(f.file));
  return module && top(module.file);
}

export interface Hit extends Spot {
  line: number;
  /** The line it stands in, and where in it. */
  text: string;
  from: number;
}

/** Searches every file of a program. `most`: more places than that help nobody. */
export function findAll(files: readonly { file: OpenFile; text: string }[], words: string, exact: boolean, most = 200): Hit[] {
  const out: Hit[] = [];
  if (!words) return out;
  const wanted = new RegExp(words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), exact ? 'g' : 'gi');
  for (const { file, text } of files) {
    let [line, start] = [1, 0];
    for (const m of text.matchAll(wanted)) {
      for (let end; (end = text.indexOf('\n', start)) >= 0 && end < m.index; start = end + 1) line++;
      const end = text.indexOf('\n', start);
      out.push({ file, at: m.index, length: m[0].length, line, text: text.slice(start, end < 0 ? undefined : end), from: m.index - start });
      if (out.length >= most) return out;
    }
  }
  return out;
}

/** The files that a person picked from the computer, ready to lie next to a program. Those with a name that does not work are left out. */
export const asFiles = (picked: readonly { name: string; text: string }[]): ProgramFile[] => picked.filter((f) => isPath(f.name)).map((f) => ({ name: f.name, text: f.text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') })).sort(byFileName);

import type { Item, Text } from '@coff/catalog';
import { belongsToLibrary, FILE_ROOM, findLibraries, isZip, readLibraries, textsOf, unzip, type OwnLibrary, type Project } from '@coff/project';
import { build, type Language, type Problem } from '@coff/sketch';
import type { Edit } from './code/types.ts';
import { folderName, looseIn } from './folder.ts';
import { FILES } from './texts-files.ts';

/** The libraries in what a person picked: archives and .py files, or one folder. */
export async function pickedLibraries(files: ArrayLike<File>): Promise<OwnLibrary[] | Text> {
  const all: OwnLibrary[] = [];
  try {
    const folder = folderName(files);
    const packs = folder ? [{ called: folder, loose: await looseIn(Array.from(files), belongsToLibrary) }] : await Promise.all(Array.from(files).slice(0, FILE_ROOM.libraries).map(async (f) => {
      if (f.size > FILE_ROOM.all * 4) throw new Error('too big');
      const data = new Uint8Array(await f.arrayBuffer());
      return { called: f.name.replace(/\.(zip|py)$/i, ''), loose: isZip(data) ? await unzip(data, belongsToLibrary) : [{ name: f.name.normalize('NFC'), data }] };
    }));
    for (const { called, loose } of packs) {
      const found = findLibraries(textsOf(loose), called);
      if (!Array.isArray(found)) return found;
      all.push(...found);
    }
    // The same gate as for a project that comes from somewhere.
    return readLibraries(all);
  } catch {
    return FILES.broken;
  }
}

const sameName = (a: { name: string }, b: { name: string }): boolean => a.name.toLowerCase() === b.name.toLowerCase();

/** The project with these libraries. One with the same name makes room for the new one. Undefined: they do not fit. */
export function withLibraries(project: Project, added: readonly OwnLibrary[]): Project | undefined {
  const libraries = [...(project.libraries ?? []).filter((l) => !added.some((a) => sameName(a, l))), ...added];
  const size = libraries.reduce((sum, l) => sum + l.files.reduce((n, f) => n + f.text.length, 0), 0);
  return libraries.length > FILE_ROOM.libraries || size > FILE_ROOM.all ? undefined : { ...project, libraries };
}

export function withoutLibrary(project: Project, name: string): Project {
  const { libraries = [], ...rest } = project;
  const left = libraries.filter((l) => !sameName(l, { name }));
  return left.length ? { ...rest, libraries: left } : rest;
}

export const lineFor = (head: string, language: Language): string => (language === 'python' ? `import ${head}` : `#include <${head}>`);
const alone = (head: string, language: Language): string => (language === 'python' ? `import ${head}\n` : `${lineFor(head, language)}\nvoid setup() {}\nvoid loop() {}\n`);

/** What keeps a program on this board from using a header or module, in the words of the program itself. `partly`: the rest of the library works. */
export function hindrance(heads: readonly string[], item: Item, language: Language, libraries?: readonly OwnLibrary[]): (Problem & { partly?: true }) | undefined {
  for (const whole of libraries?.length ? [false, true] : [false])
    for (const head of heads) {
      const built = build(alone(head, language), item, language, { libraries, whole });
      // A Python program starts all the same, and stops at a module that the board does not have.
      const problem = built.problem ?? (language === 'python' && !libraries ? built.program?.warnings[0] : undefined);
      if (problem) return whole ? { ...problem, partly: true } : problem;
    }
  return undefined;
}

/** Writes the line for a header or module at the top of a program. Undefined: it is there. */
export function bringIn(source: string, head: string, language: Language): Edit | undefined {
  const python = language === 'python';
  const name = head.replace(/[.+/]/g, '\\$&');
  if (new RegExp(python ? `^[ \\t]*(?:import|from)[ \\t]+(?:[\\w.]+[ \\t]*,[ \\t]*)*${name}(?![\\w.])` : `^[ \\t]*#[ \\t]*include[ \\t]*[<"]${name}[>"]`, 'm').test(source)) return undefined;
  const last = [...source.matchAll(python ? /^(?:import|from)[ \t][^\n]*\n?/gm : /^[ \t]*#[ \t]*include[^\n]*\n?/gm)].at(-1);
  // Without one it goes below the words that tell what the program does.
  const top = last ? last.index + last[0].length : (python ? /^(?:[ \t]*(?:#[^\n]*|"""[\s\S]*?""")?\n)*/ : /^(?:[ \t]*(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)?[ \t]*\n)*/).exec(source)![0].length;
  const line = lineFor(head, language);
  return { changes: [{ from: top, to: top, insert: last ? (last[0].endsWith('\n') ? `${line}\n` : `\n${line}`) : `${line}\n${top < source.length ? '\n' : ''}` }] };
}

// ---- the list for other projects

const NAME = 'libraries';
let store: Promise<IDBDatabase | undefined> | undefined;
const openStore = (): Promise<IDBDatabase | undefined> =>
  (store ??= new Promise((done) => {
    try {
      const asked = indexedDB.open('coff-libraries', 1);
      asked.onupgradeneeded = () => asked.result.createObjectStore(NAME);
      asked.onerror = asked.onblocked = () => done(undefined);
      asked.onsuccess = () => done(asked.result);
    } catch {
      // Some browsers forbid it in a private window. Then a library stays with its project.
      done(undefined);
    }
  }));

/** The libraries that a person added at some time, by name. */
export async function keptLibraries(): Promise<OwnLibrary[]> {
  const db = await openStore();
  if (!db) return [];
  return new Promise((done) => {
    const asked = db.transaction(NAME).objectStore(NAME).getAll();
    asked.onsuccess = () => {
      try {
        done((asked.result as unknown[]).flatMap((l) => readLibraries([l])));
      } catch {
        done([]);
      }
    };
    asked.onerror = () => done([]);
  });
}

export async function keepLibraries(libraries: readonly OwnLibrary[]): Promise<void> {
  const db = await openStore();
  if (!db) return;
  const all = db.transaction(NAME, 'readwrite').objectStore(NAME);
  for (const l of libraries) all.put(l, l.name.toLowerCase());
  // A full disk only means that it is not in the list.
  await new Promise<void>((done) => (all.transaction.oncomplete = all.transaction.onabort = () => done()));
}

export async function forgetLibrary(name: string): Promise<void> {
  const db = await openStore();
  db?.transaction(NAME, 'readwrite').objectStore(NAME).delete(name.toLowerCase());
}

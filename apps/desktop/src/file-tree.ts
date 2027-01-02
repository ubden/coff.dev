import type { Text } from '@coff/catalog';
import { kindOf, wrongName, type Project } from '@coff/project';
import { reach, wayFrom } from '@coff/sketch';
import { renamed, withoutFile } from './program.ts';

// The files of a program as a tree. A folder is only a part of the names of its files, so an empty one lives in the window and not in the project.

export interface Row {
  /** `src/Lamp.h`, or `src` for the folder. */
  path: string;
  name: string;
  depth: number;
  folder: boolean;
  /** Nothing lies in it. */
  empty?: boolean;
  /** For a folder: what lies in it is shown. */
  open?: boolean;
}

export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const inside = (path: string, folder: string): boolean => !folder || path.startsWith(`${folder}/`);

/** Every folder of these files, with those around it. */
export function foldersOf(names: readonly string[], empty: readonly string[] = []): string[] {
  const all = new Set<string>();
  for (const name of [...names.map(folderOf), ...empty]) for (let f = name; f; f = folderOf(f)) all.add(f);
  return [...all].sort();
}

/** The rows that can be seen, folders before files. `shut`: folders that are closed. */
export function rowsOf(names: readonly string[], empty: readonly string[], shut: ReadonlySet<string>): Row[] {
  const folders = foldersOf(names, empty);
  const below = (folder: string, depth: number): Row[] => [
    ...folders
      .filter((f) => folderOf(f) === folder && f !== folder)
      .flatMap((f): Row[] => {
        const open = !shut.has(f);
        const bare = !names.some((n) => inside(n, f)) && !folders.some((o) => inside(o, f));
        return [{ path: f, name: f.slice(folder ? folder.length + 1 : 0), depth, folder: true, open, ...(bare && { empty: true }) }, ...(open ? below(f, depth + 1) : [])];
      }),
    ...names.filter((n) => folderOf(n) === folder).map((n) => ({ path: n, name: n.slice(folder ? folder.length + 1 : 0), depth, folder: false })),
  ];
  return below('', 0);
}

/** A file or a folder under another name, as pairs of old and new names. */
function pairs(names: readonly string[], from: string, to: string): [string, string][] {
  return names.includes(from) ? [[from, to]] : names.filter((n) => inside(n, from)).map((n) => [n, to + n.slice(from.length)]);
}

/** Why there cannot be a folder with this name, or nothing. It has to be one that a file could lie in. */
export const noFolder = (names: readonly string[], folder: string, language: string | undefined): Text | undefined =>
  !folder || folder.endsWith('/') ? { tr: 'Klasörün bir adı olmalı.', en: 'The folder needs a name.' } : wrongName(`${folder}/${language === 'python' ? 'a.py' : 'a.h'}`, language, names.filter((n) => !inside(n, folder)));

/** Why a file or a folder cannot get this name, or nothing. */
export function noMove(names: readonly string[], from: string, to: string, language: string | undefined): Text | undefined {
  if (!names.includes(from) && inside(to, from)) return { tr: 'Bir klasör kendi içine taşınamaz.', en: 'A folder cannot be moved into itself.' };
  const list = pairs(names, from, to);
  // An empty folder has no file whose name could be looked at.
  if (!list.length) return noFolder(names, to, language);
  const others = names.filter((n) => !list.some(([old]) => old === n));
  for (const [, name] of list) {
    const wrong = wrongName(name, language, others);
    if (wrong) return wrong;
  }
  return undefined;
}

/** One file in another place. What it brings in is still found from there, and the others still find it. */
function movedFile(project: Project, uid: string, from: string, to: string): Project {
  const files = project.items.find((i) => i.uid === uid)?.files ?? [];
  const next = renamed(project, uid, from, to);
  if (folderOf(from) === folderOf(to) || !['sketch', 'source', 'header'].includes(kindOf(from))) return next;
  const there = new Set(files.map((f) => f.name));
  const follow = (text: string): string =>
    text.replace(/^([ \t]*#[ \t]*include[ \t]*")([^"\n]+)(")/gm, (line, a: string, name: string, b: string) => {
      const meant = reach(from, name);
      return meant !== undefined && meant !== from && there.has(meant) ? a + wayFrom(to, meant) + b : line;
    });
  return { ...next, items: next.items.map((i) => (i.uid === uid ? { ...i, files: i.files!.map((f) => (f.name === to ? { name: to, text: follow(f.text) } : f)) } : i)) };
}

/** A file or a whole folder under another name or in another folder. */
export function moved(project: Project, uid: string, from: string, to: string): Project {
  const names = (project.items.find((i) => i.uid === uid)?.files ?? []).map((f) => f.name);
  return pairs(names, from, to).reduce((p, [old, name]) => (old === name ? p : movedFile(p, uid, old, name)), project);
}

/** Without a file, or without everything in a folder. */
export const withoutPath = (project: Project, uid: string, path: string): Project => {
  const names = (project.items.find((i) => i.uid === uid)?.files ?? []).map((f) => f.name);
  return pairs(names, path, path).reduce((p, [name]) => withoutFile(p, uid, name), project);
};

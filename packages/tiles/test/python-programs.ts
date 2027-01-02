import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Item } from '@coff/catalog';
import type { Lesson } from '@coff/project';
import { boardOf, build, runsLinux } from '@coff/sketch';
import type { Field, Speech, Tile, Tree } from '../src/index.ts';

/** The Python programs of the lessons, for the tests. */

const root = join(import.meta.dirname, '../../..');

export interface PythonProgram {
  name: string;
  text: string;
  speech: Speech;
  /** What is wrong with it on the board of its lesson. */
  trouble: (text: string) => string | undefined;
}

const items = new Map<string, Item | undefined>();
export function load(id: string): Item | undefined {
  if (!items.has(id)) {
    const file = [`boards/${id}/board.json`, `parts/${id}/part.json`].map((f) => join(root, f)).find(existsSync);
    items.set(id, file ? (JSON.parse(readFileSync(file, 'utf8')) as Item) : undefined);
  }
  return items.get(id);
}
const speechOf = (board: Item): Speech => (runsLinux(board) ? 'pi' : boardOf(board, 'python')?.chip.family === 'microbit' ? 'microbit' : 'python');

/** Every Python program of every lesson with its further files. `langs`: in these languages. */
export function pythonPrograms(langs: readonly ('tr' | 'en')[] = ['tr', 'en']): PythonProgram[] {
  return readdirSync(join(root, 'content/lessons')).flatMap((f) => {
    const lesson = JSON.parse(readFileSync(join(root, 'content/lessons', f), 'utf8')) as Lesson;
    const out: PythonProgram[] = [];
    const one = (name: string, text: string, item: Item, more: Parameters<typeof build>[3]): void => void out.push({ name, text, speech: speechOf(item), trouble: (t) => build(t, item, 'python', more).problem?.text.en });
    for (const p of lesson.project.items) {
      const item = load(p.item);
      if (item?.kind !== 'board') continue;
      const { libraries } = lesson.project;
      if (p.code && p.language === 'python') one(`${lesson.id}, ${p.uid}`, p.code, item, { files: p.files, libraries, options: p.options });
      else if (!p.code && lesson.code && lesson.language === 'python')
        for (const lang of langs) {
          const files = lesson.files?.[lang];
          one(`${lesson.id} (${lang})`, lesson.code[lang], item, { files, libraries, options: p.options });
          for (const file of files ?? []) if (file.name.endsWith('.py')) out.push({ name: `${lesson.id}/${file.name} (${lang})`, text: file.text, speech: speechOf(item), trouble: () => undefined });
        }
    }
    return out;
  });
}

const valuesOf = (tile: Tile): Tile[] => Object.values(tile.fields).flatMap((f: Field) => [f, ...(f.list ?? [])].flatMap((x) => (x.tile ? [x.tile] : [])));

/** How many lines have a block of their own, and how many stand in a grey one. Empty lines and comments do not count. */
export function linesOf(tree: Tree): { all: number; grey: number } {
  const { text } = tree;
  const grey = new Set<number>();
  const lineAt = (at: number): number => text.slice(0, at).split('\n').length - 1;
  const look = (t: Tile): void => {
    if (t.kind === 'raw' || t.kind === 'raw-mouth') for (let l = lineAt(t.from); l <= lineAt(Math.max(t.from, (t.mouth ? t.mouth.head : t.to) - 1)); l++) grey.add(l);
    for (const x of [...valuesOf(t), ...(t.mouth?.tiles ?? []), ...(t.arms ?? [])]) look(x);
  };
  tree.top.tiles.forEach(look);
  const isCode = (l: string): boolean => !!l.trim() && !l.trim().startsWith('#');
  const lines = text.split('\n');
  return { all: lines.filter(isCode).length, grey: [...grey].filter((l) => isCode(lines[l] ?? '')).length };
}

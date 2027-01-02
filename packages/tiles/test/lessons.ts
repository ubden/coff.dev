import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Item } from '@coff/catalog';
import type { Lesson } from '@coff/project';
import { build } from '@coff/sketch';
import type { Done, Field, Mouth, Refused, Tile, Tree } from '../src/index.ts';

/** The programs of the lessons, and what the tests ask of them. */

const root = join(import.meta.dirname, '../../..');

export interface Program {
  name: string;
  text: string;
  /** What is wrong with it on the board of its lesson. */
  trouble: (text: string) => unknown;
}

const items = new Map<string, Item>();
function load(id: string): Item | undefined {
  const file = [`boards/${id}/board.json`, `parts/${id}/part.json`].map((f) => join(root, f)).find(existsSync);
  if (file && !items.has(id)) items.set(id, JSON.parse(readFileSync(file, 'utf8')) as Item);
  return items.get(id);
}

/** Every Arduino program of every lesson, in both languages, with its further files and those of the other boards. */
export function programs(): Program[] {
  return readdirSync(join(root, 'content/lessons')).flatMap((f) => {
    const lesson = JSON.parse(readFileSync(join(root, 'content/lessons', f), 'utf8')) as Lesson;
    const board = lesson.project.items.map((p) => ({ p, item: load(p.item) })).find((x) => x.item?.kind === 'board');
    const out: Program[] = [];
    if (lesson.code && board && (lesson.language ?? 'arduino') === 'arduino') {
      for (const lang of ['tr', 'en'] as const) {
        const more = { files: lesson.files?.[lang], libraries: lesson.project.libraries, options: board.p.options };
        out.push({ name: `${lesson.id} (${lang})`, text: lesson.code[lang], trouble: (text) => build(text, board.item!, 'arduino', more).problem?.text.en });
        for (const file of lesson.files?.[lang] ?? []) if (/\.(?:ino|h|cpp)$/.test(file.name)) out.push({ name: `${lesson.id}/${file.name} (${lang})`, text: file.text, trouble: () => undefined });
      }
    }
    for (const p of lesson.project.items) if (p.code && (p.language ?? 'arduino') === 'arduino') out.push({ name: `${lesson.id}, ${p.uid}`, text: p.code, trouble: (text) => build(text, load(p.item)!, 'arduino', { files: p.files, libraries: lesson.project.libraries, options: p.options }).problem?.text.en });
    return out;
  });
}

const fieldsOf = (tile: Tile): Field[] => Object.values(tile.fields).flatMap((f) => [f, ...(f.list ?? [])]);

/** Says what is wrong with the places in a tree. Nothing of the program may be lost or belong to two blocks. */
export function faults(tree: Tree): string[] {
  const { text } = tree;
  const out: string[] = [];
  const say = (t: Tile, what: string): void => void out.push(`${t.id} ${t.kind}: ${what}`);
  const mouth = (m: Mouth, owner: Tile | undefined): void => {
    let past = m.from;
    for (const t of m.tiles) {
      const gap = text.slice(past, t.outer.from);
      // A comment behind the first bracket belongs to the block around it.
      const own = (owner?.notes ?? []).reduce((g, n) => (n.from >= past && n.to <= t.outer.from ? g.replace(text.slice(n.from, n.to), '') : g), gap);
      if (t.outer.from < past) say(t, 'stands on the one in front of it');
      if (own.trim()) say(t, `nobody has ${JSON.stringify(own.trim())}`);
      past = t.outer.to;
      tile(t);
    }
    if (m.style !== 'bare') {
      const rest = (owner?.notes ?? []).reduce((g, n) => (n.from >= past && n.to <= m.to ? g.replace(text.slice(n.from, n.to), '') : g), text.slice(past, m.to));
      if (rest.trim()) out.push(`${owner?.id ?? 'top'}: nobody has ${JSON.stringify(rest.trim())}`);
    }
  };
  const tile = (t: Tile): void => {
    if (!tree.kinds.has(t.kind)) say(t, 'has no kind');
    if (t.from > t.to || t.outer.from > t.from || t.outer.to < t.to || t.to > text.length) say(t, 'has odd places');
    for (const f of fieldsOf(t)) {
      if (f.from < t.from || f.to > t.to || f.from > f.to) say(t, 'has a field outside');
      if (f.tile) {
        if (f.tile.from !== f.from || f.tile.to !== f.to) say(t, 'has a value that does not fill its field');
        tile(f.tile);
      }
    }
    if (t.mouth) mouth(t.mouth, t);
    for (const a of t.arms ?? []) tile(a);
  };
  mouth(tree.top, undefined);
  return out;
}

/** What a step did, or a failed test with the reason. */
export function done(result: Done | Refused): Done {
  if (result.why) throw new Error(result.why.en);
  return result;
}

/** The changes alone must lead to the new text, for that is all the editor is told. */
export function carriedOut(text: string, { changes }: Done): string {
  return [...changes].reverse().reduce((t, c) => t.slice(0, c.from) + c.insert + t.slice(c.to), text);
}

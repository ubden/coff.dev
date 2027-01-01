import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isOwn, type Item } from '@coff/catalog';
import { chipItem, type End, type Lesson, type Placed, type Project } from '@coff/project';
import type { More } from '@coff/sketch';
import type { Edit, Place } from '../src/code/types.ts';

const root = resolve(import.meta.dirname, '../../..');
const read = (path: string) => JSON.parse(readFileSync(resolve(root, path), 'utf8'));
const kept = new Map<string, Item>();
export function itemOf(id: string): Item {
  if (!kept.has(id)) kept.set(id, read([`boards/${id}/board.json`, `parts/${id}/part.json`].find((f) => existsSync(resolve(root, f)))!) as Item);
  return kept.get(id)!;
}

export const LESSONS = readdirSync(resolve(root, 'content/lessons')).map((f) => f.replace('.json', ''));

/** The desk of a lesson with its program, once for each board that runs it. A board can bring a program of its own instead. */
export function lesson(id: string): { places: Place[]; place: Place; code: { tr: string; en: string } | undefined; more: More } {
  const { project, code, language, files } = read(`content/lessons/${id}.json`) as Lesson;
  const places = placesOf(project, language).filter((p) => p.board.code === undefined);
  return { places, place: places[0]!, code, more: { files: files?.en, libraries: project.libraries } };
}

/** The boards of a lesson that bring a program of their own. */
export function ownPlaces(id: string): Place[] {
  const { project } = read(`content/lessons/${id}.json`) as Lesson;
  return placesOf(project).flatMap((p) => (p.board.code === undefined ? [] : [{ ...p, language: p.board.language ?? 'arduino' }]));
}

export function placesOf(project: Project, language: Place['language'] = 'arduino'): Place[] {
  const items = new Map<string, Item>(project.items.map(({ item }) => [item, isOwn(item) ? chipItem(item.slice(4), project.chips![item.slice(4)]!).item! : itemOf(item)]));
  return project.items.filter((i) => items.get(i.item)!.kind === 'board').map((board) => ({ project, items, board, item: items.get(board.item)!, language }));
}

/** A small desk: parts by name and the wires between them. The board is called `board`. */
export function desk(board: string, parts: Record<string, string>, wires: [string, string][], language: Place['language'] = 'arduino'): Place {
  const end = (s: string): End => [s.slice(0, s.indexOf('.')), s.slice(s.indexOf('.') + 1)];
  const items = [['board', board], ...Object.entries(parts)].map(([uid, item], i): Placed => ({ uid: uid!, item: item!, at: [i * 200, 0], rot: 0 }));
  return placesOf({ format: 1, name: 'Desk', items, wires: wires.map(([from, to], i) => ({ id: `w${i}`, from: end(from), to: end(to), color: 'yellow' })) }, language)[0]!;
}

/** The same desk with other wires. */
export const rewired = (place: Place, change: (wires: Project['wires']) => Project['wires']): Place => ({ ...place, project: { ...place.project, wires: change(place.project.wires) } });

export function apply(source: string, { changes }: Edit): string {
  let [out, done] = ['', 0];
  for (const c of changes) {
    if (c.from < done) throw new Error('changes stand on top of each other');
    out += source.slice(done, c.from) + c.insert;
    done = c.to;
  }
  return out + source.slice(done);
}

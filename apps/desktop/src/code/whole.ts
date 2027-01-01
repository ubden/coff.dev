import type { Item } from '@coff/catalog';
import { kindOf, type Placed } from '@coff/project';
import { moveProgram, type Moved } from '@coff/sketch';
import { moreOf, type OpenFile } from '../program.ts';
import type { Edit, Place } from './types.ts';

// What compares a program with the wires reads it as plain words. For that, all its files stand one behind the other.

const reads = (name: string, python: boolean): boolean => (kindOf(name) === 'python') === python && kindOf(name) !== 'other';

export interface Whole {
  text: string;
  /** Where the open file begins in it. */
  start: number;
  /** The file that a place in it belongs to. */
  split: (at: number) => { file: OpenFile; at: number };
  /** An edit of the whole text as one of a single file, if it is no more than that. */
  editOf: (edit: Edit) => { file: OpenFile; edit: Edit } | undefined;
}

/** `source`: the file that is open, as it stands in the editor. */
export function wholeOf(source: string, { project, board, language, file }: Place): Whole {
  const python = language === 'python';
  const files = (moreOf(project, board).files ?? []).filter((f) => reads(f.name, python));
  const parts = [{ file: undefined as OpenFile, text: file === undefined ? source : (board.code ?? '') }, ...files.map((f) => ({ file: f.name as OpenFile, text: f.name === file ? source : f.text }))];
  let [text, start] = ['', 0];
  const places = parts.map((p, i) => {
    if (i) text += '\n';
    const at = text.length;
    text += p.text;
    if (p.file === file) start = at;
    return { file: p.file, at, end: text.length };
  });
  const split = (at: number) => {
    const p = places.findLast((x) => x.at <= at) ?? places[0]!;
    return { file: p.file, at: at - p.at };
  };
  // A file of a library is not among them, and stays alone.
  if (!parts.some((p) => p.file === file)) return { text: source, start: 0, split: (at) => ({ file, at }), editOf: (edit) => ({ file, edit }) };
  return {
    text,
    start,
    split,
    editOf: (edit) => {
      const all = edit.changes.map((c) => ({ from: split(c.from), to: split(c.to), insert: c.insert }));
      const own = all[0]?.from.file;
      if (all.some((c) => c.from.file !== own || c.to.file !== own)) return undefined;
      const { cursor: _, ...rest } = edit;
      return { file: own, edit: { ...rest, changes: all.map((c) => ({ from: c.from.at, to: c.to.at, insert: c.insert })) } };
    },
  };
}

/** Writes all files of a program for another board. */
export function moveFiles(placed: Placed, from: Item, to: Item, pins: readonly (readonly [string, string])[], lang: 'tr' | 'en', language?: 'python'): { placed: Placed; left: (Moved['left'][number] & { file?: string })[] } {
  const files = (placed.files ?? []).filter((f) => reads(f.name, language === 'python'));
  // A comment that nobody writes stands between them, so that they can be told apart afterwards.
  const border = (i: number) => `\n${language === 'python' ? '#' : '//'}\u0001${i}\u0001\n`;
  const { code, left } = moveProgram([placed.code ?? '', ...files.map((f) => f.text)].reduce((all, text, i) => all + border(i) + text), from, to, pins, lang, language);
  const parts = files.length ? code.split(/\n(?:#|\/\/)\u0001\d+\u0001\n/) : [code];
  if (parts.length !== files.length + 1) return { placed, left: [] };
  const starts = parts.reduce<number[]>((all, p) => [...all, all.at(-1)! + p.split('\n').length + 1], [0]);
  const texts = new Map(files.map((f, i) => [f.name, parts[i + 1]!]));
  return {
    placed: { ...placed, code: parts[0]!, ...(placed.files && { files: placed.files.map((f) => ({ name: f.name, text: texts.get(f.name) ?? f.text })) }) },
    left: left.map((l) => {
      const i = Math.max(0, starts.findLastIndex((s) => s < l.line));
      return { ...l, line: l.line - starts[i]!, ...(i && i <= files.length && { file: files[i - 1]!.name }) };
    }),
  };
}

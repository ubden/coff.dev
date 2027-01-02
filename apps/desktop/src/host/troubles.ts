import { LIBRARY_FOLDER } from '@coff/sketch';
import type { Lang } from '@coff/catalog';
import { languageOf, programFolders, programName, type Items, type Places, type Project } from '@coff/project';
import type { Trouble } from '../../../vscode/src/talk.ts';
import { findIn } from '../code/find-in.ts';
import { moreOf, textOf } from '../program.ts';

const placeIn = (text: string, at: number): [line: number, column: number] => {
  const before = text.slice(0, at);
  const start = before.lastIndexOf('\n') + 1;
  return [before.split('\n').length - 1, before.length - start];
};

/** What is wrong in all programs of the circuit, at its place in their files. */
export function troublesIn(project: Project, items: Items, places: Places, others: readonly string[], links: typeof import('../code/links.ts') | undefined, lang: Lang): Trouble[] {
  const folders = programFolders(project, places, others);
  return project.items.flatMap((board) => {
    const [item, folder] = [items.get(board.item), folders.get(board.uid)];
    const language = languageOf(item, board.language);
    if (!item || folder === undefined || board.code === undefined || language === 'compiled') return [];
    const more = moreOf(project, board);
    return findIn(board.code, { project, items, board, item, language }, undefined, links).findings.map(({ file, from, to, level, text }): Trouble => {
      const words = (file === undefined ? board.code : textOf(file, more)) ?? '';
      const name = file === undefined ? `${folder}/${programName(board, folder, (id) => items.get(id), places)}` : file.startsWith(LIBRARY_FOLDER) ? file : `${folder}/${file}`;
      return { file: name, from: placeIn(words, from), to: placeIn(words, to), level, text: text[lang] };
    });
  });
}

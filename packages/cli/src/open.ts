import { projectInPage } from '../../canvas/src/page.ts';
import { circuitOf, Wrong, type Opened as Circuit } from '@coff/assistant';
import type { Lang } from '@coff/catalog';
import { fromWokwi, readProject, readWokwi, wokwiItems, type Check, type Lesson, type Placed, type Project } from '@coff/project';
import { runsSketches } from '@coff/sketch';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import type { Shelf } from './shelf.ts';

export interface Opened extends Circuit {
  /** What was left out while reading. */
  notes: string[];
}

export const read = (path: string, lang: Lang): string => {
  try {
    return readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
  } catch {
    throw new Wrong(lang === 'tr' ? `${path} okunamıyor` : `cannot read ${path}`);
  }
};

const EXAMPLE = /^example:([a-z0-9-]+)$/;

/** Opens a circuit: a .coff file, a page saved by the app, a diagram.json of Wokwi, or an example of ours as `example:alarm`. `words`: which of its two programs an example gets. */
export function open(path: string, shelf: Shelf, lang: Lang, words = lang): Opened {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const example = EXAMPLE.exec(path)?.[1];
  if (example !== undefined && !existsSync(shelf.file('content/lessons', `${example}.json`))) throw new Wrong(t(`"${example}" adında bir örnek yok`, `there is no example "${example}"`));
  const file = example === undefined ? path : shelf.file('content/lessons', `${example}.json`);
  const text = read(file, lang);

  const diagram = readWokwi(text);
  if (diagram) return fromDiagram(diagram, file, shelf, lang);
  const inPage = projectInPage(text);
  let project: Project;
  let check: Check[] | undefined;
  try {
    const data = JSON.parse(inPage ?? text) as Partial<Lesson>;
    if (data?.project && data.steps) {
      project = circuitOf({ ...(data as Lesson), project: readProject(JSON.stringify(data.project)) }, (p) => runs(p, shelf), words);
      check = data.check;
    } else project = readProject(inPage ?? text);
  } catch {
    throw new Wrong(t(`${path} bir devre dosyası değil`, `${path} is no circuit`));
  }
  const items = shelf.take(project.items.map((p) => p.item));
  const missing = [...new Set(project.items.map((p) => p.item).filter((id) => !items.has(id)))];
  if (missing.length) throw new Wrong(t(`katalogda olmayan parçalar: ${missing.join(', ')}`, `parts that are not in the catalogue: ${missing.join(', ')}`));
  return { project, items, check, notes: [] };
}

const runs = (p: Placed, shelf: Shelf): boolean => {
  const item = shelf.get(p.item);
  return !!item && runsSketches(item);
};

function fromDiagram(diagram: NonNullable<ReturnType<typeof readWokwi>>, file: string, shelf: Shelf, lang: Lang): Opened {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const items = shelf.take(wokwiItems(diagram));
  const { project, unknown, lost } = fromWokwi(diagram, items, '');
  const notes: string[] = [];
  if (unknown.length) notes.push(t(`tanınmayan parçalar atlandı: ${unknown.join(', ')}`, `left out, not known here: ${unknown.join(', ')}`));
  if (lost) notes.push(t(`${lost} bağlantı kayboldu`, `${lost} connections were lost`));
  const board = project.items.find((p) => runs(p, shelf));
  const folder = dirname(file);
  // A folder from somebody else may hold a link to a file that is none of its business.
  const own = (name: string): boolean => {
    try {
      return dirname(realpathSync(join(folder, name))) === realpathSync(folder);
    } catch {
      return false;
    }
  };
  const names = readdirSync(folder).filter((name) => (extname(name) === '.ino' || name === 'main.py') && own(name));
  const program = names.find((name) => extname(name) === '.ino') ?? names[0];
  if (board && program) Object.assign(board, { code: read(join(folder, program), lang), ...(program.endsWith('.py') && { language: 'python' }) });
  return { project, items, notes };
}

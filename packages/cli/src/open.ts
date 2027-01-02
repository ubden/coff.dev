import { projectInPage } from '../../canvas/src/page.ts';
import { circuitOf, Wrong, type Opened as Circuit } from '@coff/assistant';
import { isOwn, OWN, type Lang, type Text } from '@coff/catalog';
import { BrokenChip, CIRCUIT_FILE, fromFolder, fromWokwiFolder, isWokwiFile, leftOut, lostEnds, readProject, readWokwi, readWokwiFolder, wokwiFolderItems, type Check, type Lesson, type Placed, type Project } from '@coff/project';
import { LIBRARIES, runsSketches, speaksPython, withChips } from '@coff/sketch';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { filesIn, isFolder } from './folder.ts';
import type { Shelf } from './shelf.ts';

export interface Opened extends Circuit {
  /** Tests that came with a project of Wokwi, each with the name of its file. */
  tests?: { name: string; file: string; checks: Check[]; notes: string[] }[] | undefined;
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
/** The two files that make a folder a circuit, ours first. */
export const IN_FOLDER = [CIRCUIT_FILE, 'diagram.json'] as const;

/** Opens a circuit: a .coff file, the folder of a project, a page saved by the app, a diagram.json of Wokwi, or an example of ours as `example:alarm`. `words`: which of its two programs an example gets. */
export function open(path: string, shelf: Shelf, lang: Lang, words = lang): Opened {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const example = EXAMPLE.exec(path)?.[1];
  // Never taken for a path: `example:a/../x` would lead somewhere else.
  if (path.startsWith('example:') && (example === undefined || !existsSync(shelf.file('content/lessons', `${example}.json`)))) throw new Wrong(t(`"${path.slice(8)}" adında bir örnek yok`, `there is no example "${path.slice(8)}"`));
  // A folder is opened by its name or by that of the circuit in it.
  const folder = example === undefined && isFolder(path);
  const inside = folder ? IN_FOLDER.find((name) => existsSync(join(path, name))) : undefined;
  if (folder && !inside) throw new Wrong(t(`${path} klasöründe devre yok: ${CIRCUIT_FILE} ya da diagram.json olmalı`, `there is no circuit in the folder ${path}: it needs a ${CIRCUIT_FILE} or a diagram.json`));
  const file = example !== undefined ? shelf.file('content/lessons', `${example}.json`) : inside ? join(path, inside) : path;
  const text = read(file, lang);

  const diagram = readWokwi(text);
  if (diagram) return fromDiagram(file, shelf, lang);
  const inPage = projectInPage(text);
  let project: Project;
  let check: Check[] | undefined;
  const broken: Text[] = [];
  try {
    const data = JSON.parse(inPage ?? text) as Partial<Lesson>;
    // An example keeps its circuit, its program in two languages and what it promises side by side.
    if (data?.project && data.steps) {
      project = circuitOf({ ...(data as Lesson), project: readProject(JSON.stringify(data.project)) }, (p) => runs(p, shelf), words);
      check = data.check;
    } else if (basename(file) === CIRCUIT_FILE && !inPage && (folder || (data as { items?: { folder?: unknown }[] }).items?.some((p) => p?.folder !== undefined))) project = fromFolder(filesIn(dirname(file), lang), broken);
    else project = readProject(inPage ?? text, broken);
  } catch (e) {
    if (e instanceof Wrong) throw e;
    if (e instanceof BrokenChip) throw new Wrong(`${path}: ${e.words()[lang]}`);
    throw new Wrong(t(`${path} bir devre dosyası değil`, `${path} is no circuit`));
  }
  const items = withChips(shelf.take(project.items.map((p) => p.item)), project, lang);
  const missing = [...new Set(project.items.map((p) => p.item).filter((id) => !items.has(id)))];
  const chips = missing.filter(isOwn).map((id) => id.slice(OWN.length));
  if (chips.length) throw new Wrong(t(`devrede kullanılan bu çipler dosyada yok: ${chips.join(', ')}`, `the circuit uses chips that are not in the file: ${chips.join(', ')}`));
  if (missing.length) throw new Wrong(t(`katalogda olmayan parçalar: ${missing.join(', ')}`, `parts that are not in the catalogue: ${missing.join(', ')}`));
  // A world of one's own is a program in JavaScript, and nothing of a file is run as that outside of its cage in the app.
  const world = project.drive?.world ? [t('devrenin kendi dünyası (JavaScript) yalnız uygulamada çalışır; burada sensörlere değeri sen ver', 'the world of this circuit (JavaScript) runs only in the app; here you give the sensors their values yourself')] : [];
  const place = project.scene ? [t('devrenin çalıştığı yer (sahne) yalnız uygulamada canlanır; burada sensörlere değeri sen ver', 'the place that this circuit works in (its scene) comes to life only in the app; here you give the sensors their values yourself')] : [];
  const lost = lostEnds(project, items).map((l) => l.text[lang]);
  return { project, items, check, notes: [...(broken.length ? [leftOut(broken)[lang]] : []), ...lost, ...world, ...place] };
}

const runs = (p: Placed, shelf: Shelf): boolean => {
  const item = shelf.get(p.item);
  return !!item && runsSketches(item);
};

/** A project of Wokwi: everything in the folder of its diagram.json. `only`: the one scenario that is wanted. */
function fromDiagram(file: string, shelf: Shelf, lang: Lang, only?: string): Opened {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const around = filesIn(dirname(file), lang, isWokwiFile).filter((f) => f.name !== 'diagram.json' && (only === undefined || !isScenario(f.name) || f.name === only));
  const folder = readWokwiFolder([{ name: 'diagram.json', data: readFileSync(file) }, ...around])!;
  const known = shelf.take(wokwiFolderItems(folder));
  const { project, unknown, lost, notes: told, hands, libraries, scenarios } = fromWokwiFolder(folder, known, '', { runs: runsSketches, speaks: speaksPython, headers: Object.keys(LIBRARIES) });
  const items = withChips(known, project, lang);
  const missing = libraries.filter((l) => l.state === 'missing');
  const notes = [
    ...(unknown.length ? [t(`tanınmayan parçalar atlandı: ${unknown.join(', ')}`, `left out, not known here: ${unknown.join(', ')}`)] : []),
    ...(lost ? [t(`${lost} bağlantı kayboldu`, lost === 1 ? '1 connection was lost' : `${lost} connections were lost`)] : []),
    ...(missing.length ? [t(`burada olmayan kütüphaneler: ${missing.map((l) => l.name).join(', ')}. "--library" ile ekleyebilirsin`, `libraries that are not here: ${missing.map((l) => l.name).join(', ')}. Add them with "--library"`)] : []),
    ...missing.flatMap((l) => (l.instead ? [`${l.name}: ${l.instead[lang]}`] : [])),
    ...told.map((n) => n[lang]),
  ];
  // What is wrong with a scenario belongs to that one alone, and is counted in its own steps.
  const tests = scenarios.map((s) => ({ name: s.name, file: s.file, checks: s.checks.map((c, i) => ({ name: `${t('adım', 'step')} ${s.places[i]}`, ...c })), notes: s.notes.map((n) => n[lang]) }));
  const readable = tests.filter((s) => s.checks.length);
  return { project, items, notes, hands, ...(tests.length && { tests }), ...(readable.length && { check: readable[0]!.checks }) };
}

const SCENARIO = /\.ya?ml$/i;

/** A scenario of Wokwi as a test: the diagram lies in the same folder. */
export function openScenario(path: string, shelf: Shelf, lang: Lang): Opened {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const diagram = join(dirname(path), 'diagram.json');
  if (!existsSync(diagram)) throw new Wrong(t(`${path} yanında diagram.json yok`, `there is no diagram.json next to ${path}`));
  read(path, lang);
  const opened = fromDiagram(diagram, shelf, lang, basename(path));
  const mine = opened.tests?.find((s) => s.file === basename(path));
  if (!mine) throw new Wrong(t(`${path} içinde "steps" yok`, `there are no "steps" in ${path}`));
  // A test that cannot be read must not pass.
  if (!mine.checks.length) throw new Wrong(mine.notes.join('\n'));
  return { ...opened, check: mine.checks, notes: [...opened.notes, ...mine.notes] };
}
export const isScenario = (path: string): boolean => SCENARIO.test(path);

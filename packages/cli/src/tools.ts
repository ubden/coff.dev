import { drawSheet, sheetSvg } from '../../canvas/src/sheet.ts';
import { sheetPage } from '../../canvas/src/page.ts';
import { change, enlarge, FILE, findExamples, noPart, PROMISED, runCircuit, specsFor, tellExamples, tellFaults, tellFound, tellItem, tellLibraries, tellProject, triesPromises, verdict, Wrong, WRITES, type Change, type ListedExample, type SharedName, type Spec } from '@coff/assistant';
import type { Fault, Item, Lang } from '@coff/catalog';
import { emptyProject, type Lesson } from '@coff/project';
import { withChips } from '@coff/sketch';
import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, parse, relative, resolve } from 'node:path';
import { CHIP_WISH, changeChip, type ChipWish } from './chip-tool.ts';
import { keep } from './folder.ts';
import { open, read, type Opened } from './open.ts';
import { toPng } from './png.ts';
import type { Shelf } from './shelf.ts';

export type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: 'image/png' };

/** A tool of the server. What it is called and what it takes is the same in the chat of the program, see specs.ts of `@coff/assistant`. */
export interface Tool extends Spec {
  run(given: Record<string, unknown>): Content[];
}

/** A drawing of the circuit: a page that shows where each pin goes for .html, a plain picture for .svg. */
export function draw({ project, items }: Opened, file: string, lang: Lang, dark = true): void {
  mkdirSync(dirname(resolve(file)), { recursive: true });
  if (/\.html?$/i.test(file)) writeFileSync(file, sheetPage(project, items, { lang, look: dark ? 'dark' : 'light', title: project.name || basename(file, extname(file)), brand: 'Coff.dev' }));
  else writeFileSync(file, sheetSvg(drawSheet(project, items, { lang, ground: dark ? 'dark' : 'white' })));
}

/** The examples, with what they are about. */
export function examples(shelf: Shelf, lang: Lang): ListedExample[] {
  const folder = shelf.file('content/lessons');
  return readdirSync(folder)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(read(join(folder, f), lang)) as Lesson)
    .sort((a, b) => a.order - b.order)
    .map(({ id, title, summary, project }) => ({ id, title, summary, parts: project.items.map((p) => p.item) }));
}

/** Also for a link that leads to nothing: writing to it would make the file at its other end. */
const isThere = (path: string): boolean => {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
};

/** The tools for assistants. Files stay inside `folder`. */
export function toolsOf(shelf: Shelf, folder: string, lang: Lang): Tool[] {
  const root = realpathSync(resolve(folder));
  /** A path that a request may use. Links that lead out of the folder do not count as inside. */
  const inside = (path: string, kinds?: RegExp): string => {
    const full = resolve(root, path);
    const outside = () => new Wrong(`${path} is outside of the folder ${root}`);
    // Another drive or another computer. Even to look whether something is there would call that computer and introduce the person to it.
    if (parse(full).root.toLowerCase() !== parse(root).root.toLowerCase()) throw outside();
    let real = full;
    let rest = '';
    while (!isThere(real)) {
      rest = join(basename(real), rest);
      real = dirname(real);
    }
    let way: string;
    try {
      way = relative(root, join(realpathSync(real), rest));
    } catch {
      throw outside();
    }
    if (/^\.\.(?:[\\/]|$)/.test(way) || isAbsolute(way)) throw outside();
    if (kinds && !kinds.test(full)) throw new Wrong(`${path}: a file of this kind is not written here`);
    return full;
  };
  const get = (file: unknown, words = lang): Opened => {
    const path = text(file, 'file');
    return open(path.startsWith('example:') ? path : inside(path), shelf, lang, words);
  };
  const text = (v: unknown, name: string): string => {
    if (typeof v !== 'string' || !v) throw new Wrong(`"${name}" has to be a text`);
    return v;
  };
  const say = (...lines: string[]): Content[] => [{ type: 'text', text: lines.join('\n') }];
  const specs = specsFor('files');
  const shared = (name: SharedName, run: Tool['run']): Tool => ({ ...specs[name], run });

  return [
    shared('find_parts', ({ words, kind, limit }) => {
      const found = shelf.search(text(words, 'words'), { lang, kind: kind as Item['kind'] | undefined });
      return say(tellFound(found, Number(limit ?? 15), lang));
    }),
    shared('describe_part', ({ id }) => {
      const item = shelf.get(text(id, 'id'));
      if (!item) throw new Wrong(noPart(String(id), shelf.near(String(id), lang)));
      return say(tellItem(item, lang));
    }),
    shared('read_circuit', ({ file }) => {
      const { project, items, notes } = get(file);
      return say(tellProject(project, items, lang), ...notes);
    }),
    shared('write_circuit', ({ file, ...wish }) => {
      const path = inside(text(file, 'file'), /\.coff$/i);
      const before = existsSync(path) ? open(path, shelf, lang).project : emptyProject(basename(path, extname(path)));
      const project = change(before, wish as Change, shelf, lang);
      keep(path, project);
      return say(`${relative(root, path)}: ${project.items.length} parts, ${project.wires.length} wires.`, verdict(project, withChips(shelf.take(project.items.map((p) => p.item)), project), lang));
    }),
    {
      name: 'write_chip',
      title: 'Make or change a chip',
      description: 'Puts a chip that is not in the catalogue into a .coff file, or changes one there: its pins, its look and a program in C that says how it behaves. After that write_circuit takes it as the part "own/<name>". If something is wrong, nothing is written and the answer names the line.',
      inputSchema: { type: 'object', properties: { file: { type: 'string', description: 'A .coff file inside the folder of the server' }, ...CHIP_WISH }, required: ['file', 'name'], additionalProperties: false },
      annotations: WRITES,
      run({ file, ...wish }) {
        const path = inside(text(file, 'file'), /\.coff$/i);
        const { project, told } = changeChip(existsSync(path) ? open(path, shelf, lang).project : emptyProject(basename(path, extname(path))), wish as unknown as ChipWish, lang);
        keep(path, project);
        return say(...told);
      },
    },
    shared('check_circuit', ({ file }) => {
      const { project, items } = get(file);
      return say(verdict(project, items, lang));
    }),
    shared('run_circuit', ({ file, ...how }) => {
      const { project, items, check, hands } = get(file, triesPromises(how) ? PROMISED : lang);
      const done = runCircuit({ ...how, project, items: [...items.values()], check, hands, lang });
      return [...say(done.text), ...done.displays.map((p): Content => ({ type: 'image', data: toPng(p, enlarge(p)).toString('base64'), mimeType: 'image/png' }))];
    }),
    {
      name: 'draw_circuit',
      title: 'Draw a circuit',
      description: 'Writes a drawing of the circuit for the person: .html is a page on which a click shows where a pin goes, .svg a plain picture.',
      inputSchema: { type: 'object', properties: { file: FILE, to: { type: 'string', description: 'File to write, .html or .svg' } }, required: ['file', 'to'], additionalProperties: false },
      annotations: WRITES,
      run({ file, to }) {
        const path = inside(text(to, 'to'), /\.(html?|svg)$/i);
        draw(get(file), path, lang);
        return say(`Written: ${relative(root, path)}`);
      },
    },
    shared('find_examples', ({ words }) => say(tellExamples(findExamples(examples(shelf, lang), String(words ?? '')), lang))),
    shared('explain_error', ({ message }) => say(tellFaults(JSON.parse(read(shelf.file('content/faults.json'), lang)) as Fault[], text(message, 'message'), lang))),
    shared('list_libraries', ({ words }) => say(tellLibraries(shelf.all, lang, String(words ?? '').trim()))),
  ];
}

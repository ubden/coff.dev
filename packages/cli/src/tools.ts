import { drawSheet, sheetSvg } from '../../canvas/src/sheet.ts';
import { sheetPage } from '../../canvas/src/page.ts';
import { findFaults, fold, mended, vocabularyOf, type Fault, type Item, type Lang } from '@coff/catalog';
import { checkProject, emptyProject, tellCircuit, writeProject, type Finding, type Lesson } from '@coff/project';
import { LIBRARIES, runsSketches } from '@coff/sketch';
import { existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { change, type Change } from './build.ts';
import { open, read, Wrong, type Opened } from './open.ts';
import type { Shelf } from './shelf.ts';
import { lineOf, tellItem, tellReport } from './tell.ts';
import { pictureOf, work } from './work.ts';

export type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: 'image/png' };

export interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[]; additionalProperties: false };
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint: false };
  run(given: Record<string, unknown>): Content[];
}

/** What stands in the way of a circuit, in the order in which it matters. */
export const tellFindings = (found: Finding[], lang: Lang): string[] => {
  const level = { danger: ['Tehlike', 'Danger'], caution: ['Dikkat', 'Caution'], info: ['Bilgi', 'Note'] } as const;
  return found.map((f) => `${level[f.level][lang === 'tr' ? 0 : 1]}: ${f.title[lang]}. ${f.text[lang]} [${f.pins.map((p) => p.join('.')).join(', ')}]`);
};

/** A drawing of the circuit: a page that shows where each pin goes for .html, a plain picture for .svg. */
export function draw({ project, items }: Opened, file: string, lang: Lang, dark = true): void {
  mkdirSync(dirname(resolve(file)), { recursive: true });
  if (/\.html?$/i.test(file)) writeFileSync(file, sheetPage(project, items, { lang, look: dark ? 'dark' : 'light', title: project.name || basename(file, extname(file)), brand: 'Coff.dev' }));
  else writeFileSync(file, sheetSvg(drawSheet(project, items, { lang, ground: dark ? 'dark' : 'white' })));
}

/** The examples, with what they are about. */
export function examples(shelf: Shelf, lang: Lang): Pick<Lesson, 'id' | 'title' | 'summary' | 'language' | 'project'>[] {
  const folder = shelf.file('content/lessons');
  return readdirSync(folder)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(read(join(folder, f), lang)) as Lesson)
    .sort((a, b) => a.order - b.order);
}

export const libraries = (): string[] => Object.keys(LIBRARIES).filter(Boolean).sort((a, b) => a.localeCompare(b));

const FILE = { type: 'string', description: 'Path of a circuit inside the folder of the server: a .coff file or a diagram.json of Wokwi. `example:<id>` opens an example.' };
const STEP = {
  type: 'object',
  description:
    'One step of a test. "hold": what hands do from now on, by part: true presses or flips, false lets go, 0 to 1 turns a knob or lights up an LDR, {"celsius": 30} or {"lux": 5} changes what is around a sensor; describe_part tells what a part understands. "send": typed into the serial window. "run": seconds that go by. After that: "said"/"unsaid": texts the program did or did not print since the last step; "lit": {"led": true, "strip.0": "#ff0000"}; "volts", "milliamps", "hertz": {"uno.D9": [least, most]}; "degrees", "rpm", "sounds" (Hz or false): {"motor": [least, most]}; "shows": text on a display; "changed": displays with another picture than before. "visit": {"address": "http://192.168.4.1/", "network": "Lamp", "password": "12345678"}: a phone joins the network (without one the WiFi at home) and opens the page, and "page" is text on it. "noted": words of a warning that belongs there.',
};

/** The tools for assistants. Files stay inside `folder`. */
export function toolsOf(shelf: Shelf, folder: string, lang: Lang): Tool[] {
  const root = realpathSync(resolve(folder));
  /** A path that a request may use. Links that lead out of the folder do not count as inside. */
  const inside = (path: string, kinds?: RegExp): string => {
    const full = resolve(root, path);
    let real = full;
    let rest = '';
    while (!existsSync(real)) {
      rest = join(basename(real), rest);
      real = dirname(real);
    }
    const way = relative(root, join(realpathSync(real), rest));
    if (way.startsWith('..') || isAbsolute(way)) throw new Wrong(`${path} is outside of the folder ${root}`);
    if (kinds && !kinds.test(full)) throw new Wrong(`${path}: a file of this kind is not written here`);
    return full;
  };
  const get = (file: unknown): Opened => {
    const path = text(file, 'file');
    return open(path.startsWith('example:') ? path : inside(path), shelf, lang);
  };
  const text = (v: unknown, name: string): string => {
    if (typeof v !== 'string' || !v) throw new Wrong(`"${name}" has to be a text`);
    return v;
  };
  const say = (...lines: string[]): Content[] => [{ type: 'text', text: lines.join('\n') }];
  const verdict = ({ project, items }: Opened): string[] => {
    const found = tellFindings(checkProject(project, items), lang);
    return found.length ? found : ['The check of the connections found no problem.'];
  };
  const LOOKS = { readOnlyHint: true, openWorldHint: false } as const;

  return [
    {
      name: 'find_parts',
      title: 'Search the catalogue',
      description: 'Finds boards and parts by name, model, chip or purpose, in English or Turkish. Gives their ids, which the other tools need.',
      inputSchema: { type: 'object', properties: { words: { type: 'string', description: 'For example "temperature sensor", "HC-SR04" or "esp32 display"' }, kind: { enum: ['board', 'part'] }, limit: { type: 'integer', minimum: 1, maximum: 100, default: 15 } }, required: ['words'], additionalProperties: false },
      annotations: LOOKS,
      run({ words, kind, limit }) {
        const { found, instead } = shelf.search(text(words, 'words'), { lang, kind: kind as Item['kind'] | undefined });
        const most = Number(limit ?? 15);
        return say(...(instead ? [`Nothing found for these words. Results for "${instead}":`] : []), ...(found.length ? found.slice(0, most).map((i) => lineOf(i, lang)) : ['Nothing found.']), ...(found.length > most ? [`${found.length - most} more.`] : []));
      },
    },
    {
      name: 'describe_part',
      title: 'Pins and limits of a part',
      description: 'Everything needed to wire a board or part right: pins and what they can do, limits with their conditions, settings, what can change around a sensor, and how to connect it. The values come from the documents of the makers.',
      inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'For example arduino/uno-r3' } }, required: ['id'], additionalProperties: false },
      annotations: LOOKS,
      run({ id }) {
        const item = shelf.get(text(id, 'id'));
        if (item) return say(tellItem(item, lang));
        const near = shelf.near(String(id), lang);
        throw new Wrong(`the catalogue has no "${String(id)}"${near.length ? `. Like it: ${near.join(', ')}` : ''}`);
      },
    },
    {
      name: 'read_circuit',
      title: 'Read a circuit',
      description: 'Tells a circuit in words: its parts with their short names, every connection, what the check found, and the programs.',
      inputSchema: { type: 'object', properties: { file: FILE }, required: ['file'], additionalProperties: false },
      annotations: LOOKS,
      run({ file }) {
        const opened = get(file);
        const { project, items } = opened;
        const names = project.items.map((p) => `- ${p.uid} = ${p.item}${p.props ? ` ${JSON.stringify(p.props)}` : ''}`);
        const wires = project.wires.map((w) => `- ${w.from.join('.')} – ${w.to.join('.')}`);
        return say(tellCircuit(project, items, lang).replace(/\n## [^\n]*\n$/, ''), '## Short names for the tools', ...names, '', '## Wires', ...(wires.length ? wires : ['none']), ...opened.notes);
      },
    },
    {
      name: 'write_circuit',
      title: 'Build or change a circuit',
      description:
        'Makes a new .coff file or changes one, and checks the connections. What is not named stays as it is. "parts": {"uno": "arduino/uno-r3", "r1": {"part": "generic/resistor", "props": {"ohms": 220}}, "led": "generic/led-5mm"}; a part that is there already can get other props, another name or program. "wires": [["uno.13", "r1.1"], ["r1.2", "led.A"], ["led.K", "uno.GND"]]. "program": Arduino C++ or, with "language": "python", MicroPython. A place on the desk is found by itself. If something is wrong with the request, nothing is written.',
      inputSchema: {
        type: 'object',
        properties: {
          file: { type: 'string', description: 'A .coff file inside the folder of the server' },
          name: { type: 'string', description: 'Title of the project' },
          parts: {
            type: 'object',
            additionalProperties: {
              anyOf: [
                { type: 'string' },
                {
                  type: 'object',
                  properties: {
                    part: { type: 'string' }, name: { type: 'string' }, props: { type: 'object' }, program: { type: 'string' }, language: { enum: ['arduino', 'python'] },
                    at: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: 'Millimetres on the desk' }, rot: { enum: [0, 90, 180, 270] },
                    seat: { type: 'string', description: 'Hole of a breadboard for the first leg, such as bb.e10' },
                  },
                  additionalProperties: false,
                },
              ],
            },
          },
          wires: { type: 'array', items: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 3 }, description: 'Each one [from, to] or [from, to, color]' },
          remove: { type: 'array', items: { type: 'string' }, description: 'Parts to take away, with their wires' },
          cut: { type: 'array', items: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 2 }, description: 'Wires to take away' },
        },
        required: ['file'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      run({ file, ...wish }) {
        const path = inside(text(file, 'file'), /\.coff$/i);
        const before = existsSync(path) ? open(path, shelf, lang).project : emptyProject(basename(path, extname(path)));
        const project = change(before, wish as Change, shelf, lang);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, writeProject(project));
        const opened = { project, items: shelf.take(project.items.map((p) => p.item)), notes: [] };
        return say(`${relative(root, path)}: ${project.items.length} parts, ${project.wires.length} wires.`, ...verdict(opened));
      },
    },
    {
      name: 'check_circuit',
      title: 'Check the connections',
      description: 'Looks for wiring mistakes without running anything: missing resistors, wrong voltage, shorted supplies, pins that cannot do what is asked of them.',
      inputSchema: { type: 'object', properties: { file: FILE }, required: ['file'], additionalProperties: false },
      annotations: LOOKS,
      run: ({ file }) => say(...verdict(get(file))),
    },
    {
      name: 'run_circuit',
      title: 'Run a circuit and its programs',
      description:
        'Switches the power on in the simulation, runs the programs and tells what happened: text on the serial port, lights, displays (as pictures), sounds, motors, overloaded parts and errors in the program with their line. Every call starts from the beginning. With "steps" it presses buttons, changes what is around sensors and checks what should happen.',
      inputSchema: {
        type: 'object',
        properties: {
          file: FILE,
          seconds: { type: 'number', minimum: 0, maximum: 120, description: 'How long it runs: 1 without steps; with steps this comes after the last one and is 0' },
          steps: { type: 'array', items: STEP },
          send: { type: 'string', description: 'Typed into the serial window at the start' },
          measure: { type: 'array', items: { type: 'string' }, description: 'Pins to measure, such as uno.D9: volts, current and how often it switches' },
        },
        required: ['file'],
        additionalProperties: false,
      },
      annotations: LOOKS,
      run({ file, seconds, steps, send, measure }) {
        if (seconds !== undefined && !(typeof seconds === 'number' && seconds >= 0 && seconds <= 120)) throw new Wrong('"seconds" goes from 0 to 120');
        if (Array.isArray(steps) && steps.some((s) => s && typeof s === 'object' && 'looks' in s)) throw new Wrong('"looks" only works on the command line');
        const opened = get(file);
        const done = work(opened, { lang, seconds, steps: steps ?? (seconds === undefined ? opened.check : []), send: send as string | undefined, measure: measure as string[] | undefined });
        const shown = opened.project.items.flatMap((p) => done.trial.rig.wiring.picture(p.uid) ?? []).slice(0, 4);
        const wrong = tellFindings(checkProject(opened.project, opened.items).filter((f) => f.level !== 'info'), lang);
        return [...say(tellReport(done, lang), ...(wrong.length ? ['', ...wrong] : [])), ...shown.map((p): Content => ({ type: 'image', data: pictureOf(p).toString('base64'), mimeType: 'image/png' }))];
      },
    },
    {
      name: 'draw_circuit',
      title: 'Draw a circuit',
      description: 'Writes a drawing of the circuit for the person: .html is a page on which a click shows where a pin goes, .svg a plain picture.',
      inputSchema: { type: 'object', properties: { file: FILE, to: { type: 'string', description: 'File to write, .html or .svg' } }, required: ['file', 'to'], additionalProperties: false },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      run({ file, to }) {
        const path = inside(text(to, 'to'), /\.(html?|svg)$/i);
        draw(get(file), path, lang);
        return say(`Written: ${relative(root, path)}`);
      },
    },
    {
      name: 'find_examples',
      title: 'Search the examples',
      description: 'Finds finished circuits with programs. `example:<id>` as a file opens one in the other tools. Without words it lists all of them.',
      inputSchema: { type: 'object', properties: { words: { type: 'string' } }, additionalProperties: false },
      annotations: LOOKS,
      run({ words }) {
        const all = examples(shelf, lang).map((l) => ({ l, said: [l.id, l.title.tr, l.title.en, l.summary.tr, l.summary.en, ...l.project.items.map((p) => p.item)].join(' ') }));
        const holding = (query: string) => all.filter(({ said }) => fold(query).split(/\s+/).every((w) => fold(said).includes(w))).map(({ l }) => l);
        const query = String(words ?? '').trim();
        let found = holding(query);
        const instead = found.length ? undefined : mended(query, vocabularyOf(all.map(({ said }) => said)), (w) => all.some(({ said }) => fold(said).includes(w)));
        if (instead) found = holding(instead);
        return say(...(instead && found.length ? [`Nothing found for these words. Results for "${instead}":`] : []), ...(found.length ? found.map((l) => `example:${l.id}  ${l.title[lang]}. ${l.summary[lang]}`) : ['Nothing found.']));
      },
    },
    {
      name: 'explain_error',
      title: 'Explain an error message',
      description: 'Looks up a message of the compiler, the upload or the running board in the fault dictionary: what it means and what to do.',
      inputSchema: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'], additionalProperties: false },
      annotations: LOOKS,
      run({ message }) {
        const found = findFaults(JSON.parse(read(shelf.file('content/faults.json'), lang)) as Fault[], text(message, 'message')).slice(0, 3);
        return say(...(found.length ? found.flatMap((f) => [`# ${f.title[lang]}`, f.meaning[lang], ...f.fix.map((x, i) => `${i + 1}. ${x[lang]}`), '']) : ['Nothing found.']));
      },
    },
    {
      name: 'list_libraries',
      title: 'Libraries for programs',
      description: 'The headers an Arduino program can include in the simulation, and the boards that run programs.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      annotations: LOOKS,
      run: () => say('# Headers', libraries().join(', '), '', '# Boards that run programs', shelf.all.filter(runsSketches).map((i) => i.id).join(', ')),
    },
  ];
}

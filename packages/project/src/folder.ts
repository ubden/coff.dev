import type { Item, Text } from '@coff/catalog';
import { byFileName, FILE_ROOM, isPath, kindOf, languageOf, MADE_BY_TOOLS, mainOf, withFiles, type OwnLibrary, type ProgramFile } from './files.ts';
import { idfFiles, idfMain, isIdf, MAIN, readIdf } from './idf-folder.ts';
import { BrokenChip, isChipName, type ChipFiles } from './own-form.ts';
import { isModelChip } from './spice-item.ts';
import { readProject, writeProject, type Placed, type Project } from './project.ts';
import { textOf, withoutFolder, type Loose } from './zip.ts';

// A project as a plain folder, so that every program is a file that other tools can open and that git can compare:
//
//   circuit.coff            the circuit, with the name of the folder of each program
//   uno/uno.ino, uno/Lamp.h the program of a board and its other files, a sketch folder for the Arduino IDE
//   pico/main.py            the same in MicroPython
//   esp32/main/main.c       a program for ESP-IDF, with the files that idf.py needs
//   libraries/Knob/...      libraries of the project
//   chips/counter/chip.c    chips of one's own, next to their chip.json
//   chips/bc337/model.lib   the same for the model of a maker

export const CIRCUIT_FILE = 'circuit.coff';
const [LIBRARIES, CHIPS] = ['libraries', 'chips'];

/** What the file of the circuit has in place of a program. */
type InFolder = Omit<Placed, 'code' | 'files'> & { folder?: string };
/** `saved`: the files that go with the circuit. The next time it is saved there, those of them that are gone from the project can go from the folder too. */
type CircuitFile = Omit<Project, 'items'> & { items: InFolder[]; saved?: string[] };

/** `Kontrol kartı` becomes `Kontrol-karti`: a name that the Arduino IDE takes for a sketch too. */
export const plain = (name: string): string =>
  name.replace(/ı/g, 'i').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9_]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');

/** Where the programs of a circuit lie, by the uid of the board. `main` is empty when there is none in the folder. */
export type Places = ReadonlyMap<string, { folder: string; main: string; language?: Placed['language'] }>;

/** Names of the folders for the programs of the boards, by uid. Those in `places` stay. `others`: names that lie there already and have nothing to do with the circuit. */
export function programFolders(project: Project, places: Places = new Map(), others: readonly string[] = []): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set([LIBRARIES, CHIPS, ...others.map((o) => o.toLowerCase())]);
  const runs = project.items.filter((p) => p.code !== undefined || p.files?.length);
  for (const { uid, language, files } of runs) {
    const { folder: was, main } = places.get(uid) ?? {};
    if (was === undefined || taken.has(was.toLowerCase())) continue;
    // A Python program becomes a sketch. In its folder there is a file already that has the name of the new one.
    if (!language && kindOf(main!) === 'python' && files?.some((f) => f.name.toLowerCase() === `${was}.ino`.toLowerCase())) continue;
    taken.add(was.toLowerCase());
    out.set(uid, was);
  }
  for (const p of runs) {
    if (out.has(p.uid)) continue;
    // Somebody may call a board "COM3" or "build", and no folder can have that name.
    const name = [p.name ?? '', p.item.split('/').at(-1)!, p.uid].map(plain).find((n) => belongsToProject(`${n}/x`)) ?? 'board';
    let free = name;
    // The program gets the name of the folder, so no other file in it may have that.
    for (let n = 2; taken.has(free.toLowerCase()) || p.files?.some((f) => f.name.toLowerCase() === `${free}.ino`.toLowerCase()); n++) free = `${name}-${n}`;
    taken.add(free.toLowerCase());
    out.set(p.uid, free);
  }
  return out;
}

/** What belongs to a circuit that lies in a folder. Nothing when the text is no circuit right now. */
export interface Around {
  /** Folders of the programs. */
  programs: string[];
  /** All folders that belong to it, with everything below them. */
  folders: string[];
  /** Names that a file next to the circuit may have. */
  beside: string[];
  /** Files that were written with it the last time. */
  saved: string[];
}

export function aroundCircuit(circuit: string): Around {
  let items: { uid?: unknown; folder?: unknown; code?: unknown }[] = [];
  let saved: unknown;
  try {
    const data = JSON.parse(circuit) as { items?: typeof items; saved?: unknown } | null;
    if (!Array.isArray(data?.items)) return { programs: [], folders: [], beside: [], saved: [] };
    items = data.items.filter((p) => typeof p === 'object' && p !== null);
    saved = data.saved;
  } catch {
    return { programs: [], folders: [], beside: [], saved: [] };
  }
  const own = items.flatMap(({ folder }) => (isPath(folder) && !folder.includes('/') ? [folder] : []));
  const lost = items.flatMap(({ uid, folder, code }) => (folder === undefined && code === undefined ? [`${uid as string}.ino`, `${uid as string}.py`] : []));
  return { programs: [...new Set(own)], folders: [...new Set([...own, LIBRARIES, CHIPS])], beside: lost.filter((name) => isPath(name) && !name.includes('/')), saved: Array.isArray(saved) ? saved.filter((f) => belongsToProject(f)) : [] };
}

/** The name of the program of a board in its folder. */
export function programName(p: Placed, folder: string, itemOf: (id: string) => Item | undefined, places: Places = new Map()): string {
  const language = languageOf(itemOf(p.item), p.language);
  if (language !== 'arduino') return mainOf(language);
  if (isIdf(p.code ?? '', p.files)) return idfMain(p.code ?? '', p.files);
  const was = places.get(p.uid);
  // Python for a board that this version does not know, and nobody said in which language the program is.
  const kept = was?.folder === folder && (kindOf(was.main) === 'sketch' || (kindOf(was.main) === 'python' && was.language === p.language));
  return kept && !p.files?.some((f) => f.name.toLowerCase() === was.main.toLowerCase()) ? was.main : `${folder}.ino`;
}

/** All files of the folder, by their names. `itemOf` finds the items: a Raspberry Pi takes Python without saying so. `places`: programs that lie somewhere already stay there. `others`: see `programFolders`. */
export function toFolder(project: Project, itemOf: (id: string) => Item | undefined = () => undefined, places: Places = new Map(), others: readonly string[] = []): Map<string, string> {
  const files = new Map<string, string>();
  const folders = programFolders(project, places, others);
  const { libraries = [], chips, ...rest } = project;
  const pictures = Object.fromEntries(Object.entries(chips ?? {}).flatMap(([name, { picture }]) => [[name, picture === undefined ? {} : { picture }]]));
  const items = project.items.map((p): InFolder => {
    const { code: _, files: __, ...placed } = p;
    const folder = folders.get(p.uid);
    return folder === undefined ? placed : { ...placed, folder };
  });
  files.set(CIRCUIT_FILE, '');
  for (const p of project.items) {
    const folder = folders.get(p.uid);
    if (folder === undefined) continue;
    if (languageOf(itemOf(p.item), p.language) === 'arduino' && isIdf(p.code ?? '', p.files)) {
      for (const [name, text] of idfFiles(folder, p.code ?? '', p.files ?? [])) files.set(`${folder}/${name}`, text);
      continue;
    }
    files.set(`${folder}/${programName(p, folder, itemOf, places)}`, p.code ?? '');
    for (const f of p.files ?? []) files.set(`${folder}/${f.name}`, f.text);
  }
  for (const l of libraries) for (const f of l.files) files.set(`${LIBRARIES}/${l.name}/${f.name}`, f.text);
  for (const [name, { description, program }] of Object.entries(chips ?? {})) {
    files.set(`${CHIPS}/${name}/chip.json`, description);
    files.set(`${CHIPS}/${name}/${isModelChip({ description }) ? 'model.lib' : 'chip.c'}`, program);
  }
  const saved = [...files.keys()].slice(1).sort();
  files.set(CIRCUIT_FILE, writeProject({ ...rest, items, ...(chips && { chips: pictures as unknown as Record<string, ChipFiles> }), ...(saved.length && { saved }) } as Project));
  return files;
}

/** Files that an earlier save put into the folder and that do not belong to the project any more. `before`: the text of the circuit that lies there. */
export function goneFiles(before: string, now: ReadonlyMap<string, string>): string[] {
  try {
    const { programs, saved } = aroundCircuit(before);
    // Many disks take Lamp.h and lamp.h for the same file.
    const kept = new Set([...now.keys()].map((f) => f.toLowerCase()));
    // A list from somebody else may name files that were never a part of the project.
    const ours = (f: string) => programs.some((folder) => f.startsWith(`${folder}/`)) || /^libraries\/[^/]+\/./.test(f) || /^chips\/[^/]+\/(chip\.json|chip\.c|model\.lib)$/.test(f);
    return saved.filter((f) => ours(f) && !kept.has(f.toLowerCase()));
  } catch {
    return [];
  }
}

/** Is this the folder of a project, perhaps inside of another one? */
export const isProjectFolder = (names: readonly string[]): boolean => names.some((n) => n === CIRCUIT_FILE || n.endsWith(`/${CIRCUIT_FILE}`));

/** Which files of a folder or an archive are worth reading for a project. A file of a program may be as deep as any other, and its own folder stands in front of it. */
export const belongsToProject = (name: unknown): name is string => isPath(name, FILE_ROOM.depth + 2) && !name.split('/').slice(0, -1).some((p) => MADE_BY_TOOLS.test(p));

/** Those of the files that are text, and no longer than a program can be. */
export const textsOf = (files: readonly Loose[]): ProgramFile[] =>
  files.flatMap((f) => {
    const text = f.data.length <= FILE_ROOM.file * 3 ? textOf(f.data, kindOf(f.name) !== 'other' || f.name.endsWith('library.properties')) : undefined;
    return text === undefined || text.length > FILE_ROOM.file ? [] : [{ name: f.name, text: text.replace(/^\uFEFF/, '') }];
  });

const hasSketch = (all: readonly ProgramFile[]): boolean => all.some((f) => kindOf(f.name) === 'sketch' && !f.name.includes('/'));
/** The program among the files of its folder. Somebody may have given the folder or the program another name since it was written. */
function mainIn(folder: string, all: readonly ProgramFile[], language: Placed['language']): ProgramFile | undefined {
  const sketches = all.filter((f) => kindOf(f.name) === 'sketch' && !f.name.includes('/')).sort(byFileName);
  return (language ? undefined : (sketches.find((f) => f.name === `${folder}.ino`) ?? sketches[0])) ?? (!language && isIdf('', all) ? all.find((f) => MAIN.test(f.name)) : all.find((f) => f.name === mainOf(language ?? 'python')));
}

/** Where the programs of this circuit lie now. `files`: those of its folder, the circuit among them. */
export const placesIn = (files: Named): Places => new Map([...programsIn(files)].map(([uid, { main, ...place }]) => [uid, { ...place, main: main ?? '' }]));

/** Names of the programs that the circuit speaks of and that are not there. */
export const lostPrograms = (files: Named): string[] => [...programsIn(files).values()].flatMap(({ folder, main, language }) => (main === undefined ? [`${folder}/${language ? mainOf(language) : `${folder}.ino`}`] : []));

type Named = readonly (readonly [name: string, text: string])[];
function programsIn(files: Named): Map<string, { folder: string; main: string | undefined; language: Placed['language'] }> {
  const out: ReturnType<typeof programsIn> = new Map();
  try {
    const { items } = JSON.parse(files.find(([name]) => name === CIRCUIT_FILE)?.[1] ?? '') as CircuitFile;
    for (const { uid, folder, language } of items) {
      if (!isPath(folder) || folder.includes('/')) continue;
      const all = files.flatMap(([name, text]) => (name.startsWith(`${folder}/`) ? [{ name: name.slice(folder.length + 1), text }] : []));
      // A program for ESP-IDF may have all of its files under names of its own.
      out.set(uid, { folder, main: mainIn(folder, all, language)?.name ?? (!language && isIdf('', all) ? '' : undefined), language });
    }
  } catch {
    // No circuit, no places.
  }
  return out;
}

/** Reads such a folder. Throws an Error when it has no circuit or something in it is broken. */
export function fromFolder(loose: readonly Loose[], broken?: Text[]): Project {
  const files = textsOf(withoutFolder(loose.filter((f) => belongsToProject(f.name)), /^circuit\.coff$/));
  const texts = new Map(files.map((f) => [f.name, f.text]));
  const data = JSON.parse(texts.get(CIRCUIT_FILE) ?? '') as CircuitFile;
  if (!Array.isArray(data?.items)) throw new Error('structure');
  const below = (folder: string): ProgramFile[] => files.filter((f) => f.name.startsWith(`${folder}/`)).map((f) => ({ name: f.name.slice(folder.length + 1), text: f.text }));
  const items = data.items.map((p): Placed => {
    if (typeof p !== 'object' || p === null) return p;
    if (p.folder === undefined) {
      // `coff init` once put each program next to the circuit, under the name of the board.
      const beside = 'code' in p ? undefined : files.find((f) => f.name === `${p.uid}.ino` || f.name === `${p.uid}.py`);
      return beside ? { ...p, code: beside.text, ...(kindOf(beside.name) === 'python' && { language: 'python' as const }) } : p;
    }
    const { folder, ...placed } = p;
    if (!isPath(folder) || folder.includes('/')) throw new Error('structure');
    const all = below(folder);
    const idf = p.language || hasSketch(all) ? undefined : readIdf(folder, all);
    if (idf) return withFiles({ ...placed, code: idf.code }, idf.files);
    const main = mainIn(folder, all, p.language);
    // Python that somebody wrote there by hand, without saying so in the circuit. A Raspberry Pi has no other language.
    const python = !p.language && main && kindOf(main.name) === 'python' && !/^raspberry-pi\/(?!pico)/.test(p.item);
    return withFiles({ ...placed, ...(python && { language: 'python' as const }), code: main?.text ?? '' }, all.filter((f) => f !== main));
  });
  const names = [...new Set(files.flatMap((f) => (f.name.startsWith(`${LIBRARIES}/`) && f.name.split('/').length > 2 ? [f.name.split('/')[1]!] : [])))].sort();
  const libraries = names.map((name): OwnLibrary => {
    const own = below(`${LIBRARIES}/${name}`);
    return { name, ...(!own.some((f) => ['header', 'source'].includes(kindOf(f.name))) && own.some((f) => kindOf(f.name) === 'python') && { language: 'python' as const }), files: own.sort(byFileName) };
  });
  // A chip that somebody put into the folder by hand is one too.
  const chipNames = new Set([...Object.keys(data.chips ?? {}), ...files.flatMap((f) => (f.name.startsWith(`${CHIPS}/`) && f.name.split('/').length === 3 && /\/(chip\.(json|c)|model\.lib)$/.test(f.name) ? [f.name.split('/')[1]!] : []))]);
  const chips = Object.fromEntries(
    [...chipNames].map((name) => {
      const chip = data.chips?.[name];
      const description = texts.get(`${CHIPS}/${name}/chip.json`) ?? chip?.description;
      const words = description !== undefined && isModelChip({ description }) ? 'model.lib' : 'chip.c';
      const program = texts.get(`${CHIPS}/${name}/${words}`) ?? chip?.program;
      const broken = (tr: string, en: string) => new BrokenChip(name, { line: 0, col: 1, length: 1, text: { tr, en } });
      if (!isChipName(name)) throw broken('Klasörün adında yalnız küçük harf (a-z), rakam ve - olabilir.', 'The name of its folder can only have small letters, digits and -.');
      for (const [file, text] of [['chip.json', description], [words, program]] as const) if (text === undefined) throw broken(`${CHIPS}/${name}/${file} dosyası eksik.`, `The file ${CHIPS}/${name}/${file} is missing.`);
      return [name, { ...chip, description, program }];
    }),
  );
  const { libraries: _, chips: __, saved: ___, ...rest } = data;
  // Whatever stands in there goes through the same gate as any other file.
  return readProject(JSON.stringify({ ...rest, items, ...(libraries.length && { libraries }), ...(Object.keys(chips).length && { chips }) }), broken);
}

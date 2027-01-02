import type { Item, Text } from '@coff/catalog';
import { byFileName, FILE_ROOM, isPath, kindOf, languageOf, mainOf, withFiles, type OwnLibrary, type ProgramFile } from './files.ts';
import { BrokenChip, isChipName, type ChipFiles } from './own-form.ts';
import { isModelChip } from './spice-item.ts';
import { readProject, writeProject, type Placed, type Project } from './project.ts';
import { textOf, withoutFolder, type Loose } from './zip.ts';

// A project as a plain folder, so that every program is a file that other tools can open and that git can compare:
//
//   circuit.coff            the circuit, with the name of the folder of each program
//   uno/uno.ino, uno/Lamp.h the program of a board and its other files, a sketch folder for the Arduino IDE
//   pico/main.py            the same in MicroPython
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

/** Names of the folders for the programs of the boards, by uid. */
export function programFolders(project: Project): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set([LIBRARIES, CHIPS]);
  for (const p of project.items) {
    if (p.code === undefined && !p.files?.length) continue;
    const name = plain(p.name ?? '') || plain(p.item.split('/').at(-1)!) || plain(p.uid) || 'board';
    let free = name;
    // The program gets the name of the folder, so no other file in it may have that.
    for (let n = 2; taken.has(free.toLowerCase()) || p.files?.some((f) => f.name.toLowerCase() === `${free}.ino`.toLowerCase()); n++) free = `${name}-${n}`;
    taken.add(free.toLowerCase());
    out.set(p.uid, free);
  }
  return out;
}

/** All files of the folder, by their names. `itemOf` finds the items: a Raspberry Pi takes Python without saying so. */
export function toFolder(project: Project, itemOf: (id: string) => Item | undefined = () => undefined): Map<string, string> {
  const files = new Map<string, string>();
  const folders = programFolders(project);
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
    const language = languageOf(itemOf(p.item), p.language);
    files.set(`${folder}/${language === 'arduino' ? `${folder}.ino` : mainOf(language)}`, p.code ?? '');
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
    const { saved, items } = JSON.parse(before) as { saved?: unknown; items?: { folder?: unknown }[] };
    // Many disks take Lamp.h and lamp.h for the same file.
    const kept = new Set([...now.keys()].map((f) => f.toLowerCase()));
    // A list from somebody else may name files that were never a part of the project.
    const ours = new Set<unknown>([LIBRARIES, CHIPS, ...(items ?? []).map((p) => p?.folder)]);
    return Array.isArray(saved) ? saved.filter((f): f is string => isPath(f) && f.includes('/') && ours.has(f.split('/')[0]) && !kept.has(f.toLowerCase())) : [];
  } catch {
    return [];
  }
}

/** Is this the folder of a project, perhaps inside of another one? */
export const isProjectFolder = (names: readonly string[]): boolean => names.some((n) => n === CIRCUIT_FILE || n.endsWith(`/${CIRCUIT_FILE}`));

/** Which files of a folder or an archive are worth reading for a project. */
export const belongsToProject = (name: string): boolean => isPath(name) && !/(^|\/)(node_modules|build|__pycache__)\//i.test(name);

/** Those of the files that are text, and no longer than a program can be. */
export const textsOf = (files: readonly Loose[]): ProgramFile[] =>
  files.flatMap((f) => {
    const text = f.data.length <= FILE_ROOM.file * 3 ? textOf(f.data, kindOf(f.name) !== 'other' || f.name.endsWith('library.properties')) : undefined;
    return text === undefined || text.length > FILE_ROOM.file ? [] : [{ name: f.name, text: text.replace(/^\uFEFF/, '') }];
  });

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
    const sketches = all.filter((f) => kindOf(f.name) === 'sketch' && !f.name.includes('/')).sort(byFileName);
    // Somebody may have given the folder or its program another name since then.
    const main = (p.language ? undefined : (sketches.find((f) => f.name === `${folder}.ino`) ?? sketches[0])) ?? all.find((f) => f.name === mainOf(p.language ?? 'python'));
    return withFiles({ ...placed, code: main?.text ?? '' }, all.filter((f) => f !== main));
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

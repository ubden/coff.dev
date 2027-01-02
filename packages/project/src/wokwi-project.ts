import type { Item, Text } from '@coff/catalog';
import { fitCard } from './card.ts';
import { byFileName, FILE_ROOM, findLibraries, isPath, kindOf, withFiles, type OwnLibrary, type ProgramFile } from './files.ts';
import { isIdf, readIdf } from './idf-folder.ts';
import { CHIP_ROOM, chipItem, chipName, type ChipFiles } from './own-form.ts';
import { fullChip } from './own-plain.ts';
import type { Items, Placed } from './project.ts';
import { stepsOf, type Scenario } from './wokwi-steps.ts';
import { readNames, readToml, whichLibraries, type LibraryState, type Tables } from './wokwi-files.ts';
import { fromWokwi, readWokwi, wokwiItems, type Brought, type WokwiDiagram } from './wokwi.ts';
import { textOf, type Loose } from './zip.ts';

/** The files of a project of Wokwi, looked through but not yet turned into one of ours. */
export interface WokwiFolder {
  diagram: WokwiDiagram;
  texts: ProgramFile[];
  files: readonly Loose[];
  toml: Tables;
}

export interface FolderBrought extends Brought {
  /** Libraries that the project names, and whether they are there. */
  libraries: LibraryState[];
  /** Their tests as ours, by the name of the file. */
  scenarios: Scenario[];
  /** Boards that got a program, by uid, with the name of its file. */
  programs: Map<string, string>;
}

/** Folders of other tools with nothing in them that people wrote. */
const SKIPPED = /(^|\/)(node_modules|\.git|\.pio|build|\.vscode|\.idea|__pycache__|target)\//i;
export const isWokwiFile = (name: string): boolean => !SKIPPED.test(name);

/** Finds a diagram among the files. Undefined: there is none, or it is broken. */
export function readWokwiFolder(files: readonly Loose[]): WokwiFolder | undefined {
  const mine = files.filter((f) => isWokwiFile(f.name));
  const texts = mine.slice(0, 1000).flatMap((f): ProgramFile[] => {
    const text = f.data.length <= FILE_ROOM.file ? textOf(f.data) : undefined;
    return text === undefined ? [] : [{ name: f.name, text: text.replace(/^\uFEFF/, '') }];
  });
  const diagram = readWokwi(texts.find((f) => f.name === 'diagram.json')?.text ?? '');
  return diagram && { diagram, texts, files: mine, toml: readToml(texts.find((f) => f.name === 'wokwi.toml')?.text ?? '') };
}

export const wokwiFolderItems = (folder: WokwiFolder): string[] => wokwiItems(folder.diagram);

/** A program with the files around it. */
interface Source {
  /** The file that begins, with its folders. */
  path: string;
  code: string;
  files: ProgramFile[];
  python: boolean;
}

const folderOf = (name: string): string => name.slice(0, name.lastIndexOf('/') + 1);
const baseOf = (name: string): string => name.slice(name.lastIndexOf('/') + 1).replace(/\.[^.]*$/, '');
/** What a program can include, beside itself. */
const goesAlong = (name: string): boolean => isPath(name) && ['source', 'header', 'python', 'sketch', 'assembly'].includes(kindOf(name));
/** Files that describe the project or are for its readers. */
const ABOUT = /(^|\/)(diagram\.json|wokwi\.toml|wokwi-project\.txt|libraries\.txt|platformio\.ini|package(-lock)?\.json|[^/]*\.(ya?ml|chip\.json|lock)|(readme|licen[cs]e|copying|changelog)[^/]*)$/i;
/** MicroPython has all files of the project on its disk, so a program there can open words.txt too. */
const onDisk = (name: string): boolean => isPath(name) && ['python', 'other'].includes(kindOf(name)) && !ABOUT.test(name) && !name.startsWith('sdcard/');

/** A project of ESP-IDF keeps what its tools read: CMakeLists.txt, Kconfig and the list of the components. */
const ofIdf = (name: string): boolean => isPath(name) && kindOf(name) !== 'python' && (!ABOUT.test(name) || /(^|\/)idf_component\.yml$/.test(name)) && !name.startsWith('sdcard/');

/** Every program among the files, the main one first. */
function sourcesIn(texts: readonly ProgramFile[], ids: ReadonlySet<string>): Source[] {
  const code = texts.filter((f) => !/(^|\/)(lib|libraries|examples?|tests?)\//i.test(f.name) && !/\.chip\.(c|json)$/i.test(f.name));
  const out: Source[] = [];
  const folders = [...new Set(code.map((f) => folderOf(f.name)))].sort((a, b) => a.split('/').length - b.split('/').length || (a < b ? -1 : 1));
  const cut = (f: ProgramFile, folder: string): ProgramFile => ({ name: f.name.slice(folder.length), text: f.text });
  for (const folder of folders) {
    const here = code.filter((f) => folderOf(f.name) === folder);
    const below = (own: ProgramFile, wanted = goesAlong): ProgramFile[] => {
      // Files that belong to another program further down stay with that one.
      const others = folders.filter((o) => o !== folder && o.startsWith(folder) && code.some((f) => folderOf(f.name) === o && (kindOf(f.name) === 'sketch' || /(^|\/)main\.(py|cpp)$/i.test(f.name))));
      return code.filter((f) => f !== own && f.name.startsWith(folder) && wanted(f.name.slice(folder.length)) && !others.some((o) => f.name.startsWith(o))).map((f) => cut(f, folder));
    };
    const sketches = here.filter((f) => kindOf(f.name) === 'sketch').sort(byFileName);
    const named = sketches.filter((f) => ids.has(baseOf(f.name).toLowerCase()));
    if (named.length > 1) {
      // One sketch for each board side by side: they are no tabs of each other.
      for (const f of named) out.push({ path: f.name, code: f.text, files: below(f).filter((o) => kindOf(o.name) !== 'sketch'), python: false });
      continue;
    }
    const last = folder.split('/').at(-2)?.toLowerCase();
    const main = sketches.find((f) => baseOf(f.name).toLowerCase() === 'sketch') ?? sketches.find((f) => baseOf(f.name).toLowerCase() === last) ?? sketches[0];
    if (main) out.push({ path: main.name, code: main.text, files: below(main).filter((f) => kindOf(f.name) !== 'python'), python: false });
    const python = here.find((f) => /(^|\/)main\.py$/i.test(f.name));
    if (python) out.push({ path: python.name, code: python.text, files: below(python, onDisk), python: true });
    // The way of PlatformIO: the program is a main.cpp in `src`, and headers may lie in `include`. That of ESP-IDF: it is in `main`.
    const cpp = here.find((f) => /(^|\/)main\.cpp$/i.test(f.name));
    const app = main || python ? undefined : here.find((f) => /\.(c|cpp)$/i.test(f.name) && isIdf(f.text));
    const around = folderOf(folder.slice(0, -1));
    if (app && /(^|\/)main\/$/.test(folder)) {
      out.push({ path: app.name, ...readIdf('', code.filter((f) => f.name.startsWith(around)).map((f) => cut(f, around)).filter((f) => ofIdf(f.name)))!, python: false });
    } else if (app || (cpp && !main && /\bsetup\s*\(/.test(cpp.text))) {
      const begins = app ?? cpp!;
      const headers = /(^|\/)src\/$/.test(folder) ? code.filter((f) => f.name.startsWith(`${around}include/`)).map((f) => cut(f, `${around}include/`)) : [];
      out.push({ path: begins.name, code: begins.text, files: [...below(begins), ...headers.filter((h) => goesAlong(h.name))].filter((f) => kindOf(f.name) !== 'python'), python: false });
    }
  }
  return out;
}

const word = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * Turns such a folder into a project. `runs` says which boards take a program here, `speaks` which of them take MicroPython,
 * `headers` are the libraries that are built in.
 */
export function fromWokwiFolder(folder: WokwiFolder, items: Items, name: string, { runs, speaks = () => true, headers = [] }: { runs: (item: Item) => boolean; speaks?: (item: Item) => boolean; headers?: readonly string[] }): FolderBrought {
  const { diagram, texts, toml } = folder;
  const notes: Text[] = [];
  const tell = (tr: string, en: string): void => void notes.push({ tr, en });

  // Chips that somebody wrote for this project.
  const chips: Record<string, ChipFiles> = {};
  const own = new Map<string, Item>();
  const broken = new Map<string, Text>();
  for (const type of new Set(diagram.parts.map((p) => p.type).filter((t) => t.startsWith('chip-')))) {
    const called = type.slice(5);
    const [plain, program] = ['json', 'c'].map((end) => texts.find((f) => f.name.toLowerCase().endsWith(`${called.toLowerCase()}.chip.${end}`) && baseOf(f.name).toLowerCase() === `${called.toLowerCase()}.chip`)?.text);
    if (plain === undefined || program === undefined) continue;
    if (Object.keys(chips).length >= CHIP_ROOM.chips) {
      broken.set(type, { tr: `Bir projede en çok ${CHIP_ROOM.chips} ayrı çip olabilir, bu yüzden ${called} gelmedi.`, en: `A project can have ${CHIP_ROOM.chips} different chips at most, so ${called} did not come along.` });
      continue;
    }
    const description = fullChip(plain);
    const short = chipName(called, Object.keys(chips));
    const { item, mistakes } = chipItem(short, { description, program });
    if (!item) {
      const { line, text } = mistakes.find((m) => !m.note)!;
      broken.set(type, { tr: `${called}.chip.json dosyasında bir yanlış var, bu yüzden çip gelmedi. Satır ${line}: ${text.tr}`, en: `There is a mistake in ${called}.chip.json, so the chip did not come along. Line ${line}: ${text.en}` });
      continue;
    }
    chips[short] = { description, program };
    own.set(type, item);
  }

  const brought = fromWokwi(diagram, items, name, own, broken);
  const { project } = brought;
  if (own.size) project.chips = chips;

  // Libraries that lie in the project itself.
  const packed = texts.filter((f) => /^(lib|libraries)\//i.test(f.name));
  const found = packed.length ? findLibraries(packed.map((f) => ({ name: f.name.replace(/^[^/]+\//, ''), text: f.text })), 'library') : [];
  const libraries: OwnLibrary[] = Array.isArray(found) ? found : [];
  if (libraries.length) project.libraries = libraries;

  // Which program is for which board.
  const itemOf = (p: Placed): Item | undefined => items.get(p.item) ?? own.get(p.item);
  const boards = diagram.parts.flatMap((p) => {
    const placed = project.items.find((i) => i.uid === brought.names.get(p.id));
    const item = placed && itemOf(placed);
    return item && runs(item) ? [{ id: p.id, placed: placed!, item }] : [];
  });
  const sources = sourcesIn(texts, new Set(boards.map((b) => b.id.toLowerCase())));
  const firmware = new Map((toml['mcu'] ?? []).map((m) => [word(m.part) || word(m.id), word(m.firmware)]));
  const chosen = new Map<string, Source>();
  for (const { id, placed } of boards) {
    const low = id.toLowerCase();
    const built = (firmware.get(id) ?? '').replaceAll('\\', '/').toLowerCase();
    const mine =
      sources.find((s) => baseOf(s.path).toLowerCase() === low || folderOf(s.path).toLowerCase().split('/').includes(low)) ??
      (built ? sources.find((s) => (folderOf(s.path) && built.includes(folderOf(s.path).toLowerCase().replace(/(^|\/)src\/$/, '$1'))) || built.split(/[/.]/).includes(baseOf(s.path).toLowerCase())) : undefined);
    if (mine) chosen.set(placed.uid, mine);
  }
  const main = sources[0];
  const first = boards[0];
  if (main && first && !chosen.has(first.placed.uid) && ![...chosen.values()].includes(main)) chosen.set(first.placed.uid, main);

  const programs = new Map<string, string>();
  for (const { id, placed, item } of boards) {
    const source = chosen.get(placed.uid);
    if (!source) {
      if (boards.length > 1 && chosen.size) tell(`"${id}" kartı için program bulunamadı. Programı, adı ${id} olan bir klasöre koyarsan o karta gider.`, `There is no program for the board "${id}". A program in a folder with the name ${id} goes to that board.`);
      continue;
    }
    if (source.python && !speaks(item)) {
      tell(`${item.name} MicroPython çalıştırmaz, bu yüzden ${source.path} yüklenmedi.`, `${item.name} does not run MicroPython, so ${source.path} was not taken.`);
      continue;
    }
    let all = source.code.length;
    const files = source.files.sort(byFileName).filter((f) => (all += f.text.length) <= FILE_ROOM.all).slice(0, FILE_ROOM.files);
    const at = project.items.indexOf(placed);
    const twins = new Set<string>();
    // Of two names that differ only in capital letters the first one stays.
    const next: Placed = withFiles({ ...placed, code: source.code, ...(source.python && { language: 'python' as const }) }, files.filter((f) => !twins.has(f.name.toLowerCase()) && twins.add(f.name.toLowerCase())));
    project.items[at] = next;
    programs.set(placed.uid, source.path);
  }
  if (boards.length && !programs.size) noProgram(texts, folder.files, tell);

  // The card of the other tool holds the files of the project.
  const cards = project.items.filter((p) => p.item === CARD_ITEM);
  const [set] = toml['sdcard'] ?? [];
  const shelf = word(set?.folder).replace(/^\.?\/|\/$/g, '') || 'sdcard';
  const inFolder = folder.files.filter((f) => f.name.startsWith(`${shelf}/`)).map((f) => ({ name: f.name.slice(shelf.length + 1), data: f.data }));
  if (cards.length) {
    const { files, over } = fitCard(inFolder.length ? inFolder : folder.files.filter((f) => f.name !== 'diagram.json'));
    for (const c of cards) if (files.length) c.stored = files;
    if (over) tell(`Hafıza kartına sığmayan ${over} dosya dışarıda kaldı. Projeyle birlikte en çok 400 KB saklanır.`, `${over === 1 ? '1 file' : `${over} files`} did not fit on the memory card. Up to 400 KB are kept with a project.`);
    if (word(set?.image)) tell(`Kartın görüntüsü ${word(set?.image)} kendiliğinden açılmadı. Kart penceresindeki "Görüntü aç" ile açabilirsin.`, `The image of the card ${word(set?.image)} was not opened by itself. You can open it with "Open an image" in the window of the card.`);
  }

  if (toml['net.forward']?.length) tell('wokwi.toml bir ağ kapısını dışarı açıyor. Burada kartın sayfalarını masadaki telefonla açarsın.', 'wokwi.toml opens a network port to the outside. Here you open the pages of a board with the phone on the desk.');
  if (word(toml['wokwi']?.[0]?.vcdFile)) tell('Mantık analizörünün kaydı için ölçüm penceresini kullan: pinleri seç ve VCD olarak kaydet.', 'For a recording of the logic analyser use the measuring window: choose the pins and save them as VCD.');

  const listed = readNames(texts.find((f) => f.name === 'libraries.txt')?.text ?? '');
  const states = whichLibraries(listed, headers, libraries.map((l) => l.name));
  const scenarios = texts.filter((f) => /\.ya?ml$/i.test(f.name) && !f.name.includes('/.') && /^\s*steps\s*:/m.test(f.text)).slice(0, 20).map((f) => stepsOf(f, diagram, brought, (uid) => { const p = project.items.find((i) => i.uid === uid); return p && itemOf(p); }));
  return { ...brought, notes: [...brought.notes, ...notes], libraries: states, scenarios, programs };
}

/** The slot for memory cards that stands for theirs. */
const CARD_ITEM = 'generic/microsd-module';

function noProgram(texts: readonly ProgramFile[], files: readonly Loose[], tell: (tr: string, en: string) => void): void {
  const has = (re: RegExp) => texts.some((f) => re.test(f.name));
  if (has(/\.rs$/i)) tell('Program Rust ile yazılmış. Burada Arduino (C++) ve MicroPython programları çalışır.', 'The program is written in Rust. Here run programs in Arduino (C++) and MicroPython.');
  else if (texts.some((f) => /\.c(pp)?$/i.test(f.name) && /pico\/stdlib\.h/.test(f.text))) tell('Program Pico SDK için yazılmış. Burada setup() ve loop() olan Arduino programları ile MicroPython programları çalışır.', 'The program is written for the Pico SDK. Here run Arduino programs with setup() and loop(), and MicroPython programs.');
  else if (files.some((f) => /\.(hex|elf|bin|uf2)$/i.test(f.name))) tell('Klasörde yalnızca derlenmiş bir program var. Burada programın kendisi çalışır: .ino ya da main.py dosyasını da ekle.', 'The folder has only a compiled program. Here the program itself runs: add its .ino or main.py too.');
  else if (has(/(^|\/)code\.py$/i)) tell('Program CircuitPython ile yazılmış. Burada MicroPython çalışır: programı ona göre değiştirip adını main.py yap.', 'The program is written in CircuitPython. Here runs MicroPython: change the program for it and name it main.py.');
  else tell('Programı bulunamadı. Devreyi açtın, programı koda yapıştır.', 'There is no program in it. The circuit is open, paste the program into the code.');
}


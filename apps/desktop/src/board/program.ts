import { bytesOf, writeHex, type EspFile } from '@coff/board-link';
import type { Item } from '@coff/catalog';
import { isIdf, programFolders, type Items, type Placed, type Project } from '@coff/project';
import { boardOf, languageOf, pythonFiles, readAssembly, readCompiled, runsLinux, speaksPython, type Board } from '@coff/sketch';

/** A board on the desk with its program, as the loading needs it. */
export interface DeskBoard {
  uid: string;
  /** Id in the catalogue. */
  id: string;
  name: string;
  chip: string;
  /** It runs Linux, so nothing is loaded onto it from here. */
  linux: boolean;
  /** It can run MicroPython. */
  speaks: boolean;
  /** The files that belong onto the board. Undefined: its program is not in Python. */
  python: EspFile[] | undefined;
  /** Its program stands on the desk as machine code already: it was written in assembly, or compiled before it came here. */
  built: { file: EspFile; /** It wants something in the EEPROM too. */ eeprom: boolean } | undefined;
  /** Its program begins with app_main(). The name of its folder, when the project is saved as one. */
  idf?: string;
}

/** Undefined as well when the program has a mistake. The editor says which one. */
function builtOf({ code = '', files = [], language }: Placed, item: Item, board: Board): DeskBoard['built'] {
  if (!code.trim() || (language !== 'assembly' && language !== 'compiled')) return undefined;
  try {
    const { load } = language === 'assembly' ? readAssembly(code, item, board, { files }) : readCompiled(code, item, board);
    // A boot loader alone does not go through a boot loader.
    return load.start || !load.flash.length ? undefined : { file: { name: 'program.hex', data: bytesOf(writeHex([{ at: 0, data: load.flash }])) }, eeprom: !!load.eeprom?.length };
  } catch {
    return undefined;
  }
}

/** What lies on the board when a program in Python is stored there: `main.py`, its other files, and libraries in `lib`. */
export function pythonOf(source: string, more: Parameters<typeof pythonFiles>[1], family: string): EspFile[] {
  const { paths, texts } = pythonFiles(source, more, family);
  const encoder = new TextEncoder();
  return paths.map((name, i) => ({ name, data: encoder.encode(texts[i]) }));
}

/** The boards of a project that can have a program. */
export function deskBoards(project: Project, items: Items): DeskBoard[] {
  const { items: placed, libraries } = project;
  return placed.flatMap((one) => {
    const { uid, item: id, code = '', files = [], language } = one;
    const item = items.get(id);
    const board = item?.kind === 'board' ? boardOf(item) : undefined;
    if (!item || !board) return [];
    const linux = runsLinux(item);
    const inPython = !linux && languageOf(item, language) === 'python' && !!code.trim();
    const idf = !language && board.chip.family === 'esp32' && isIdf(code, files) ? programFolders(project).get(uid) : undefined;
    return [{ uid, id, name: item.name, chip: item.chip ?? '', linux, speaks: !linux && speaksPython(item), python: inPython ? pythonOf(code, { files, libraries: libraries ?? [] }, board.chip.family) : undefined, built: builtOf(one, item, board), ...(idf !== undefined && { idf }) }];
  });
}

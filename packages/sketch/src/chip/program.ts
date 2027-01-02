import { titleOf, type Item, type Text } from '@coff/catalog';
import { kindOf, MAIN_FILE } from '@coff/project';
import { assemble, chipOf, dialect, Fault, plainName, planOf, readImage, readSaved, writeSaved, type Assembled, type ChipPlan, type Image, type Name } from '@coff/avr';
import type { Board } from '../board.ts';
import type { Engine, Program } from '../engine.ts';
import { FILE } from '../files.ts';
import type { World } from '../machine.ts';
import { SketchError, type Problem } from '../problem.ts';
import type { More } from '../units.ts';
import { ChipEngine, type Load } from './engine.ts';

/** Programs for the chip itself: written in assembly, or compiled by somebody else. */

/** What people see of a program that runs as machine code: its bytes, the names in it, and where each instruction comes from. */
export interface ChipProgram extends Program {
  readonly load: Load;
  readonly names: readonly Name[];
  /** Words at which an instruction begins, as far as that is known. */
  readonly code: ReadonlySet<number> | undefined;
  /** Bytes of the program memory and of the RAM that it takes. */
  readonly size: number;
  readonly ram: number;
  /** What the file said that was opened. */
  readonly image: Image | undefined;
}
export const isChipProgram = (program: Program | undefined): program is ChipProgram => program !== undefined && 'load' in program;

/** Whether machine code runs on this board: only the chips that are built here. */
export const speaksChip = (board: Board | undefined): boolean => !!board && planOf(board.chip.model) !== undefined;

/** Times a second that the clock of a board ticks: the crystal on it, or the clock inside the small chip. */
export const clockOf = ({ chip }: Board): number => (chip.model === 'attiny85' ? 16.5e6 : chip.volts < 4 ? 8e6 : 16e6);

const problem = (line: number, tr: string, en: string, col = 1, length = 1): Problem => ({ line, col, length, text: { tr, en } });

/** The plan of the chip, or a message that says which boards work. */
function planFor(item: Item, board: Board): ChipPlan {
  const plan = planOf(board.chip.model);
  if (plan) return plan;
  const { tr, en } = titleOf(item);
  const chip = item.chip ?? board.chip.model;
  throw new SketchError({ line: 1, col: 1, length: 1 }, `${tr} üzerindeki ${chip} çipi için makine kodu burada çalışmaz. Çalışan kartlar: Uno, Nano, Mega, Leonardo, Micro ve Digispark gibi ATmega328P, ATmega2560, ATmega32U4 ya da ATtiny85 taşıyanlar.`, `Machine code for the chip ${chip} of the ${en} does not run here. It runs on boards with an ATmega328P, ATmega2560, ATmega32U4 or ATtiny85, such as Uno, Nano, Mega, Leonardo, Micro and Digispark.`);
}

/** Files in assembly next to an Arduino sketch. The compiler would put them together with it, which does not happen here. */
export const strayAssembly = ({ files = [] }: More): Problem[] =>
  files.filter((f) => /\.s$/i.test(f.name)).map((f) => problem(1, `"${f.name}" assembly dilinde. Arduino programıyla birlikte burada çalışmaz, yalnız tek başına çalışır: programlama dili olarak Assembly seç.`, `"${f.name}" is written in assembly. It does not run together with an Arduino sketch here, only on its own: choose Assembly as the programming language.`));

/** Numbers that a program keeps in the RAM under a name. */
function values(names: readonly Name[], engine: Engine | undefined): { name: string; value: string }[] {
  const chip = engine instanceof ChipEngine ? engine.chip : undefined;
  return names
    .filter((n) => n.where === 'ram')
    .map(({ name, at, size = 1 }) => {
      if (!chip) return { name, value: '–' };
      const bytes = Array.from({ length: Math.min(size, 16) }, (_, i) => chip.glance(at + i));
      // Up to four bytes are one number, the lowest byte first. Everything longer is a row of them.
      const value = size <= 4 ? String(bytes.reduce((n, b, i) => n + b * 256 ** i, 0)) : `${bytes.join(', ')}${size > 16 ? ', …' : ''}`;
      return { name, value };
    });
}

/** Names of the RAM with the room up to the next one, because the assembler does not say how large each is. */
function sized(made: Assembled, plan: ChipPlan): Name[] {
  const ram = made.labels.filter((l) => l.where === 'ram');
  const end = plan.ram[0] + made.ram;
  return made.labels.map(({ name, at, where }) => ({ name, at, where, ...(where === 'ram' && { size: Math.max(1, (ram.find((l) => l.at > at)?.at ?? end) - at) }) }));
}

/** The files that a program takes in with .include, and those that these take in. */
function reached(main: string, files: ReadonlyMap<string, string>): Set<string> {
  const found = new Set<string>();
  const look = (code: string): void => {
    for (const [, name] of code.matchAll(/^[ \t]*[#.]include[ \t]+["<]([^">\n]+)[">]/gim)) {
      const key = [...files.keys()].find((f) => f.toLowerCase() === name!.toLowerCase());
      if (key === undefined || found.has(key)) continue;
      found.add(key);
      look(files.get(key)!);
    }
  };
  look(main);
  return found;
}

/** Reads a program in assembly. Mistakes come as a SketchError with the place of the first one. */
export function readAssembly(source: string, item: Item, board: Board, more: More = {}): ChipProgram {
  const plan = planFor(item, board);
  const hertz = clockOf(board);
  const own = (more.files ?? []).filter((f) => !['python', 'sketch'].includes(kindOf(f.name)));
  const names = ['', ...own.map((f) => f.name)];
  const made = assemble([{ name: MAIN_FILE.assembly, code: source }, ...own.map((f) => ({ name: f.name, code: f.text }))], plan, hertz);
  const place = (file: string, line: number): number => Math.max(0, file === MAIN_FILE.assembly ? 0 : names.indexOf(file)) * FILE + line;
  const warnings: Problem[] = [];
  for (const m of made.mistakes) {
    if (!m.soft) {
      const file = names.indexOf(m.file);
      throw new SketchError({ line: m.line, col: m.column + 1, length: 1, ...(file > 0 && { file: m.file }) }, m.tr, m.en);
    }
    warnings.push(problem(place(m.file, m.line), m.tr, m.en, m.column + 1));
  }
  const used = reached(source, new Map(own.map((f) => [f.name, f.text])));
  for (const f of own) if (/\.(s|asm)$/i.test(f.name) && !used.has(f.name)) warnings.push(problem(1, `"${f.name}" programa girmedi. Eklemek için şunu yaz: .include "${f.name}"`, `"${f.name}" is not part of the program. To add it write: .include "${f.name}"`));
  if (!made.code.size) throw new SketchError({ line: 1, col: 1, length: 1 }, 'Programda hiç komut yok. Çip boş bellekle bir şey yapamaz.', 'There is no instruction in the program. With an empty memory the chip has nothing to do.');
  if (made.size > plan.words * 2) throw new SketchError({ line: 1, col: 1, length: 1 }, `Program ${made.size} bayt, çipin belleği ise ${plan.words * 2} bayt.`, `The program has ${made.size} bytes, but the memory of the chip only ${plan.words * 2}.`);

  // A line can stand for several instructions, and a macro for the same lines at several places.
  const lines = new Map<number, number>();
  const places = new Map<number, number[]>();
  let before: number | undefined;
  for (const word of [...made.code].sort((a, b) => a - b)) {
    const from = made.lines.get(word);
    const line = from && from.file ? place(from.file, from.line) : undefined;
    if (line !== undefined) {
      lines.set(word, line);
      if (line !== before) places.set(line, [...(places.get(line) ?? []), word]);
    }
    before = line;
  }
  const load: Load = {
    plan,
    hertz,
    flash: made.flash,
    eeprom: made.eeprom.length ? made.eeprom : undefined,
    start: 0,
    line: (word) => lines.get(word) ?? lines.get(word - 1) ?? nearest(lines, word),
    places: (line) => places.get(line) ?? [],
  };
  const named = sized(made, plan);
  return program('assembly', source, load, { warnings, lines: new Set(places.keys()), files: names, names: named, code: made.code, size: made.size, ram: made.ram });
}
/** In the part that was added in front of `main`, and in data, the line before counts. */
function nearest(lines: ReadonlyMap<number, number>, word: number): number {
  for (let w = word; w >= 0; w--) {
    const line = lines.get(w);
    if (line !== undefined) return line;
  }
  return lines.values().next().value ?? 1;
}

/** A file with a compiled program as it is kept in a project. Throws a Fault that says what is wrong with it. */
export function savedFrom(name: string, bytes: Uint8Array): string {
  // The program.hex of a project that was saved as a folder has our own lines in front. They are kept.
  if (bytes[0] !== 59 || bytes.length > 8 << 20) return writeSaved(readImage(name, bytes), name);
  const { image, file } = readSaved(new TextDecoder().decode(bytes));
  return writeSaved(image, file || name);
}

/**
 * A program in assembly that becomes the one of a board. There it gets another name, so a file that only its ending .asm
 * marks as written for AVRASM2 has to say so itself. The line stands at the end, so that all others keep their numbers.
 */
export const ownAssembly = (name: string, code: string): string => (dialect({ name, code }) === dialect({ name: MAIN_FILE.assembly, code }) ? code : `${code.trimEnd()}\n\n.cseg\n`);

/** Where the machine code of a program stands: a line is the address in words, counted from 1. */
export const lineAt = (word: number): number => word + 1;
export const wordOf = (line: number): number => line - 1;

/** Reads a program that somebody else has compiled, as it is kept in a project. */
export function readCompiled(source: string, item: Item, board: Board): ChipProgram {
  const plan = planFor(item, board);
  let image: Image;
  try {
    ({ image } = readSaved(source));
  } catch (e) {
    if (e instanceof Fault) throw new SketchError({ line: 1, col: 1, length: 1 }, e.tr, e.en);
    throw e;
  }
  const { flash, marks } = image;
  const stop = misfit(image, plan);
  if (stop) throw new SketchError({ line: 1, col: 1, length: 1 }, stop.tr, stop.en);
  const names: Name[] = marks.map((m) => ({ ...m, name: plainName(m.name) }));
  // Nothing at the beginning, but something where a boot loader lives.
  const start = image.first >= plan.words * 2 - plan.bootMost && plan.bootMost ? image.first >> 1 : 0;
  const warnings: Problem[] = [];
  if (start) warnings.push(problem(1, 'Dosyada yalnız bir önyükleyici (bootloader) var. Çip doğrudan onunla başlar.', 'There is only a boot loader in the file. The chip begins with it directly.'));
  const load: Load = { plan, hertz: clockOf(board), flash, eeprom: image.eeprom, start, line: lineAt, places: (line) => [wordOf(line)] };
  const ram = names.reduce((n, m) => (m.where === 'ram' ? n + (m.size ?? 0) : n), 0);
  const lines = new Set<number>();
  for (let w = image.first >> 1; w < flash.length >> 1; w++) lines.add(lineAt(w));
  return program('compiled', source, load, { warnings, lines, files: [''], names, code: undefined, size: image.size, ram, image });
}
/** Programs for these run on the chip next to them as well: the same one under another name, or one with less memory. */
const SAME: Readonly<Record<string, string>> = { atmega328: 'atmega328p', attiny25: 'attiny85', attiny45: 'attiny85' };
/** Why a file cannot run on this chip. */
export function misfit(image: Pick<Image, 'flash' | 'chip' | 'first'>, plan: ChipPlan): Text | undefined {
  const named = image.chip && (SAME[image.chip] ?? image.chip);
  const other = named ? (named === plan.id ? undefined : (planOf(named)?.title ?? named)) : [chipOf(image)].find((c) => c && c !== plan)?.title;
  if (image.flash.length > plan.words * 2) return { tr: `Program ${plan.title} için fazla büyük: çipte ${plan.words * 2} bayt var, dosya ${image.flash.length} bayta kadar yazmak istiyor.${other ? ` Dosya ${other} için derlenmiş.` : ''}`, en: `The program is too large for the ${plan.title}: the chip has ${plan.words * 2} bytes, but the file wants to write up to byte ${image.flash.length}.${other ? ` The file was compiled for the ${other}.` : ''}` };
  if (!other) return undefined;
  return { tr: `Bu dosya ${other} çipi için derlenmiş, kartta ise ${plan.title} var. Kesme tablosu ve pinler başka yerde olduğu için çalışmaz. Programı bu kart için derle ya da ${other} taşıyan bir kart seç.`, en: `This file was compiled for the chip ${other}, but the board has an ${plan.title}. It cannot work, because the table of the interrupts and the pins are at other places. Compile the program for this board, or choose a board with an ${other}.` };
}

function program(language: 'assembly' | 'compiled', source: string, load: Load, more: Pick<ChipProgram, 'warnings' | 'lines' | 'files' | 'names' | 'code' | 'size' | 'ram'> & { image?: Image }): ChipProgram {
  return {
    language,
    source,
    load,
    ...more,
    image: more.image,
    start: (world: World) => new ChipEngine(load, world),
    values: (engine?: Engine) => values(more.names, engine),
  };
}

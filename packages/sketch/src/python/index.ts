import type { Item, Text } from '@coff/catalog';
import { boardOf } from '../board.ts';
import type { Program } from '../engine.ts';
import { placed } from '../files.ts';
import type { Chip } from '../machine.ts';
import { SketchError } from '../problem.ts';
import type { More } from '../units.ts';
import './builtins.ts';
import './modules/index.ts';
import './linux/index.ts';
import './microbit/index.ts';
import { variables } from './check.ts';
import { clean, filesOf, readAll } from './files.ts';
import { parse } from './parse.ts';
import { Runner } from './runner.ts';
import { caller, repr, str } from './show.ts';
import { Bound, Class, era, Fn, Module, Native, type Value } from './value.ts';

export { Disk, diskAt } from './disk.ts';
export { PYTHON_KEYWORDS, wordsForPython } from './words.ts';

/** Chips that MicroPython is made for and that we run it on, and the computers that run Python 3. */
const FAMILIES = new Set(['rp2040', 'esp32', 'esp8266', 'linux', 'microbit']);

/** Boards that run MicroPython or Python 3. */
export const speaksPython = (item: Item): boolean => FAMILIES.has(boardOf(item, 'python')?.chip.family ?? '');

/** Letters of a value that are shown. */
const LONG = 200;

/** Reads or looks at something as the Python of this chip does. */
function as<T>(chip: Pick<Chip, 'family'>, work: () => T): T {
  const { three, school } = era;
  era.three = chip.family === 'linux';
  era.school = chip.family === 'microbit';
  try {
    return work();
  } finally {
    Object.assign(era, { three, school });
  }
}

/** Reads a program for the chip of a board, in MicroPython or, for a Raspberry Pi, in Python 3. `more`: its modules and other files, and the libraries of the project. */
export const readPython = (source: string, chip: Chip, more: More = {}): Program => as(chip, () => read(source, chip, more));

/** What keeps this from being a program at all, whatever it asks of its board: a bracket too many, or an `else` without its `if`. `family`: of the chip, as each has its own Python. */
export function misspelled(source: string, family: Chip['family']): Text | undefined {
  try {
    as({ family }, () => parse(clean(source)));
  } catch (e) {
    if (e instanceof SketchError) return e.problem.text;
    throw e;
  }
  return undefined;
}

function read(source: string, chip: Chip, more: More): Program {
  source = clean(source);
  const files = filesOf(source, more, chip.family);
  const { body, warnings, lines } = ((): ReturnType<typeof readAll> => {
    try {
      return readAll(files, chip.family);
    } catch (e) {
      if (!(e instanceof SketchError)) throw e;
      throw new SketchError(placed(e.problem, files.names), e.problem.text.tr, e.problem.text.en);
    }
  })();
  const code = files.codes.get(0)!;
  const names = variables(body);
  return {
    language: 'python',
    source,
    warnings: warnings.map((w) => placed(w, files.names)),
    lines,
    files: files.names,
    start: (world) => as(chip, () => new Runner(code, source, world, files)),
    values: (engine, halted) => {
      if (!(engine instanceof Runner)) return names.map((name) => ({ name, value: '–' }));
      // A bus or a timer needs its board to say what it is.
      Object.assign(caller, { machine: engine, family: chip.family, call: (fn: Value, args: Value[]) => engine.glance(fn, args) });
      try {
        return as(chip, () => {
          const seen = new Map<string, Value>();
          // The nearest variable with a name is the one that the program means: that of the function, then that of its file.
          if (halted) for (const [k, v] of engine.locals?.pairs().map((p) => p.items) ?? []) seen.set(str(k), v);
          for (const m of new Set([halted ? engine.here : engine.main, engine.main])) for (const [k, c] of m.cells) if (!seen.has(k)) seen.set(k, c.v);
          return [...seen].filter(([k, v]) => v !== undefined && !k.startsWith('__') && !isTool(v)).map(([name, v]) => ({ name, value: shown(v) }));
        });
      } finally {
        Object.assign(caller, { machine: undefined, family: undefined, call: undefined });
      }
    },
  };
}

/** Functions, classes and modules are no variables for those who look at them. */
const isTool = (v: Value): boolean => v instanceof Fn || v instanceof Native || v instanceof Bound || v instanceof Class || v instanceof Module;

function shown(v: Value): string {
  let words = '...';
  try {
    words = repr(v);
  } catch {
    // A list that holds itself has no end.
  }
  return words.length > LONG ? `${words.slice(0, LONG)}…` : words;
}

import type { Item } from '@coff/catalog';
import { boardOf } from '../board.ts';
import type { Program } from '../engine.ts';
import type { Chip } from '../machine.ts';
import './builtins.ts';
import './modules/index.ts';
import { check, variables } from './check.ts';
import { compileProgram } from './compile.ts';
import { parse } from './parse.ts';
import { Runner } from './runner.ts';
import { caller, repr } from './show.ts';
import { Bound, Class, Fn, Module, Native, type Value } from './value.ts';

export { Disk, diskAt } from './disk.ts';
export { PYTHON_KEYWORDS, wordsForPython } from './words.ts';

/** Chips that MicroPython is made for and that we run it on. */
const FAMILIES = new Set(['rp2040', 'esp32', 'esp8266']);

/** Boards on which MicroPython can be put. */
export const speaksPython = (item: Item): boolean => FAMILIES.has(boardOf(item)?.chip.family ?? '');

/** Letters of a value that are shown. */
const LONG = 200;

/** Reads a MicroPython program for the chip of a board. */
export function readPython(source: string, chip: Chip): Program {
  // The same line ends everywhere, whatever the computer has written.
  source = source.replace(/\r\n?/g, '\n').replace(/^\ufeff/, '');
  const body = parse(source);
  const code = compileProgram(body, 'main.py');
  const names = variables(body);
  return {
    language: 'python',
    source,
    warnings: check(body, code, chip.family),
    lines: code.lines,
    start: (world) => new Runner(code, source, world),
    values: (engine) => {
      if (!(engine instanceof Runner)) return names.map((name) => ({ name, value: '–' }));
      // A bus or a timer needs its board to say what it is.
      Object.assign(caller, { machine: engine, family: chip.family });
      try {
        return [...engine.main.cells].filter(([k, c]) => c.v !== undefined && !k.startsWith('__') && !isTool(c.v)).map(([name, c]) => ({ name, value: shown(c.v) }));
      } finally {
        Object.assign(caller, { machine: undefined, family: undefined });
      }
    },
  };
}

/** Functions, classes and modules are no variables for those who look at them. */
const isTool = (v: Value): boolean => v instanceof Fn || v instanceof Native || v instanceof Bound || v instanceof Class || v instanceof Module;

function shown(v: Value): string {
  const words = repr(v);
  return words.length > LONG ? `${words.slice(0, LONG)}…` : words;
}

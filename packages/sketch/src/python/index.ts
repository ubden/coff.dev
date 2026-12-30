import type { Item } from '@coff/catalog';
import type { Program } from '../engine.ts';
import type { Chip } from '../machine.ts';
import { fail } from '../problem.ts';

/** Boards on which MicroPython can be put. */
export const speaksPython = (_item: Item): boolean => false;

/** Reads a MicroPython program for the chip of a board. */
export function readPython(_source: string, _chip: Chip): Program {
  return fail({ line: 1, col: 0, length: 1 }, 'MicroPython burada henüz çalışmıyor.', 'MicroPython does not run here yet.');
}

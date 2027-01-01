import { compile } from '../compile.ts';
import type { Code } from '../machine.ts';
import { SketchError, type Problem } from '../problem.ts';
import { CHIP_HINTS, chipLibraries } from './api.ts';

/** A chip has a 32 bit processor that works with whole and real numbers of the usual sizes. */
const SIZES = { int: 4, double: 8, charSigned: true } as const;

export type BuiltChip = { code: Code; warnings: Problem[]; problem?: undefined } | { code?: undefined; warnings: Problem[]; problem: Problem };

const known = new Map<string, BuiltChip>();

/** Reads the program of a chip. */
export function readProgram(source: string): BuiltChip {
  let built = known.get(source);
  if (!built) {
    try {
      const { code, warnings } = compile(source, { sizes: SIZES, libraries: chipLibraries(), entry: 'chip_init', hints: CHIP_HINTS });
      built = { code, warnings };
    } catch (e) {
      if (!(e instanceof SketchError)) throw e;
      const { tr, en } = e.problem.text;
      // A chip has no setup() and no loop().
      built = { problem: { ...e.problem, text: { tr: tr.replace('setup() ya da loop()', 'chip_init()'), en: en.replace('setup() or loop()', 'chip_init()') } }, warnings: [] };
    }
    // While somebody writes a program every letter makes a new one.
    if (known.size > 40) known.delete(known.keys().next().value!);
    known.set(source, built);
  }
  return built;
}

import type { Spot } from './problem.ts';

/** Every line knows its file: those of the second file of a program are counted from here, those of the third from twice as much. */
export const FILE = 2 ** 20;
/** So many files fit, with the machine working on whole numbers of 32 bits. */
export const MOST_FILES = 2000;

export const fileOf = (line: number): number => Math.floor(line / FILE);
export const lineIn = (line: number): number => line % FILE;

/** The same place as people read it: the line in its file, and the name of this file unless it is the program itself. `files`: their names, the program first. */
export function placed<T extends Spot>(at: T, files: readonly string[]): T & { file?: string } {
  const file = files[fileOf(at.line)];
  return at.line < FILE || file === undefined ? at : { ...at, line: lineIn(at.line), file };
}

/** The number that a line of a file has in a program. Undefined when it is not made of this file. */
export function lineOf(files: readonly string[], file: string | undefined, line: number): number | undefined {
  const n = file === undefined ? 0 : files.indexOf(file, 1);
  return n < 0 ? undefined : n * FILE + line;
}

/** `src/tones/../Tones.h` seen from the folder of a file. Undefined when it leads out of everything. */
export function reach(from: string, name: string): string | undefined {
  const out = from.split('/').slice(0, -1);
  for (const p of name.split('/')) {
    if (p === '..') {
      if (!out.length) return undefined;
      out.pop();
    } else if (p && p !== '.') out.push(p);
  }
  return out.join('/');
}

/** The other way round: what one file has to write to get another one. From src/Lamp.cpp to pins.h it is `../pins.h`. */
export function wayFrom(from: string, to: string): string {
  const [here, there] = [from.split('/').slice(0, -1), to.split('/')];
  let same = 0;
  while (same < here.length && same < there.length - 1 && here[same] === there[same]) same++;
  return [...here.slice(same).map(() => '..'), ...there.slice(same)].join('/');
}

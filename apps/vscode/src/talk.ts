// What the window with a circuit and the editor around it say to each other.

/** Names and texts of files, the circuit among them. Names count from the folder of the circuit, lines end with \n. */
export type Texts = [name: string, text: string][];

/** A mistake in a program, at its place in the file. Lines and columns count from 0. */
export interface Trouble {
  file: string;
  from: [line: number, column: number];
  to: [line: number, column: number];
  /** wrong: the program does not run. odd: it runs, but probably not as it was meant. */
  level: 'wrong' | 'odd';
  text: string;
}

export type FromPage =
  /** The window is there and wants the files. */
  | { type: 'ready' }
  /** The circuit was changed in the window. `on`: number of the files that it knew. `files`: all of them, as they should be now. */
  | { type: 'write'; on: number; files: Texts }
  | { type: 'troubles'; list: Trouble[] }
  /** A file for the person: a picture, a table, a project as an archive. */
  | { type: 'save'; name: string; bytes: Uint8Array };

/** What lies in the folder of a circuit. */
export interface Around {
  files: Texts;
  /** Names of everything else there: no program may get one of these. */
  others: string[];
  /** Programs that the circuit names and that are not there or cannot be read. Until they are, nothing is written. */
  lost: string[];
}

export type ToPage =
  /** What lies in the folder now. Every change there makes a new number. */
  | ({ type: 'files'; at: number } & Around)
  | { type: 'written'; at: number }
  /** Nothing was written. `newer`: the files were changed meanwhile, and what they are now is on its way. `disk`: it did not work. */
  | { type: 'refused'; why: 'newer' | 'disk' }
  | { type: 'look'; look: Look };

export type Look = 'light' | 'dark';

/** What the window finds as `coffHost` when it starts. */
export interface Start {
  /** The same each time for the same circuit. */
  id: string;
  /** The file, without its folder. */
  name: string;
  lang: 'tr' | 'en';
  look: Look;
}

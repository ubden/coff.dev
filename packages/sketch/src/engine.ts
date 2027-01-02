import type { OtherLanguage } from '@coff/project';
import type { Board } from './board.ts';
import type { World } from './machine.ts';
import type { Problem } from './problem.ts';

/** Languages in which a board can be programmed. The last two are for the chip itself: what a person writes in assembly, and what was compiled elsewhere. */
export type Language = 'arduino' | OtherLanguage;

/** A program at work on the chip of a board. */
export interface Engine {
  /** Microseconds since it started. */
  readonly time: number;
  /** Why it had to stop. */
  readonly problem?: Problem | undefined;
  /** It stands in front of a line until somebody lets it go on. */
  readonly halted: boolean;
  /** The line it works on. Those of further files are counted on, see `placed()`. */
  readonly line: number;
  /** Lines in front of which it stops. */
  stops: ReadonlySet<number>;
  /** The program came to its end and nothing of it goes on, as it is on a computer. */
  readonly over?: boolean;
  /** Goes on until this moment, at most for `work` milliseconds of computing. */
  run(until: number, work?: number): void;
  /** Goes on after a stop. `step`: only up to the next line. */
  goOn(step?: boolean): void;
  /** Where it is now. */
  spot(): { line: number; col: number; length: number };
  /** Does nothing more, because the board is about to start again. */
  rest(): void;
  /** After a mistake that ended the program, the board may still answer to what is typed. True: it does so now. */
  wake?(): boolean;
  /** What the key Tab adds to a line that is typed. Undefined: the board does not wait for one. */
  goesOn?(line: string): GoesOn | undefined;
}

/** How a line goes on that somebody types: the line with what was added to it, or the words that it could be. */
export interface GoesOn {
  line: string;
  choices: string[];
}

/** A program that was read and can be started as often as one likes. */
export interface Program {
  readonly language: Language;
  /** What the person wrote. */
  readonly source: string;
  readonly warnings: readonly Problem[];
  /** Lines at which it can stop. */
  readonly lines: ReadonlySet<number>;
  /** Names of the files it is made of. The first one is `source` and has none. */
  readonly files: readonly string[];
  /** The board as it was set when the program was read. Nothing: as it is. */
  readonly board?: Board | undefined;
  start(world: World): Engine;
  /** Its variables and what is in them now. Without an engine only their names. `halted`: the time stands still, so those of the function at work can be looked at too. */
  values(engine?: Engine, halted?: boolean): { name: string; value: string }[];
}

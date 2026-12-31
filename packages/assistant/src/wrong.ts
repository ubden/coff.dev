import type { Text } from '@coff/catalog';

/** Something the person or the model has to put right: a file that is not there, a word nobody knows. */
export class Wrong extends Error {
  /** What the person reads in the chat, where the usual line would tell too little. */
  readonly line: Text | undefined;

  constructor(message: string, line?: Text) {
    super(message);
    this.line = line;
  }
}

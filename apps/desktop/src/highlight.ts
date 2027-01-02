import { highlight, type Ink, type Piece } from '@coff/project';

export { highlight, type Ink, type Piece };

/** What a program is written in, as far as its colours go. False: an Arduino sketch. */
export type Written = Parameters<typeof highlight>[1];

let last: { source: string; written: Written; pieces: Piece[] } | undefined;

/** The same for the program that is being written: after each key several parts of the editor ask for it. */
export function piecesOf(source: string, written: Written): Piece[] {
  if (last?.source !== source || last.written !== written) last = { source, written, pieces: highlight(source, written) };
  return last.pieces;
}

/** `int analogRead(uint8_t pin)` as a person needs it: `analogRead(pin)`. */
export const plainWay = (way: string): string => way.replace(/^(?:const )?[\w ]+?[ *&]+(?=\w+(?:<\w+>)?\()/, '').replace(/([(,]\s*)(?:const )?[\w ]+?[ *&]+(?=\w+\s*[,)=])/g, '$1').replace(/\s*=\s*[^,)]+/g, '');

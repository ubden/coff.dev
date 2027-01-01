import { highlight, type Ink, type Piece } from '@coff/project';

export { highlight, type Ink, type Piece };

let last: { source: string; python: boolean; pieces: Piece[] } | undefined;

/** The same for the program that is being written: after each key several parts of the editor ask for it. */
export function piecesOf(source: string, python: boolean): Piece[] {
  if (last?.source !== source || last.python !== python) last = { source, python, pieces: highlight(source, python) };
  return last.pieces;
}

/** `int analogRead(uint8_t pin)` as a person needs it: `analogRead(pin)`. */
export const plainWay = (way: string): string => way.replace(/^(?:const )?[\w ]+?[ *&]+(?=\w+\()/, '').replace(/([(,]\s*)(?:const )?[\w ]+?[ *&]+(?=\w+\s*[,)=])/g, '$1').replace(/\s*=\s*[^,)]+/g, '');

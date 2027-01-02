import type { End } from '@coff/project';
import { boardOf, numberOfPort } from '@coff/sketch';
import { portAt } from './asm-words.ts';
import type { Place } from './types.ts';

/** The pin of the board that a word such as PB5 means, to light it up in the drawing. */
export function pinOfPort(source: string, at: number, { board: placed, item }: Place): End[] {
  const [port, board] = [portAt(source, at), boardOf(item)];
  const pin = port && board ? numberOfPort(board, port) : undefined;
  return pin === undefined ? [] : (board!.ids.get(pin) ?? []).slice(0, 1).map((id): End => [placed.uid, id]);
}

import type { Board } from '../board.ts';
import { PLANS } from '../avr-plans.ts';

/** What the chip calls a pin of the board, such as PB5 for D13. Undefined: the pin does not belong to one of these chips. */
export function portOf(board: Board, pin: number): string | undefined {
  for (const [letter, pins] of Object.entries(PLANS[board.chip.model]?.ports ?? {})) {
    const bit = pins.indexOf(pin);
    if (bit >= 0) return `P${letter}${bit}`;
  }
  return undefined;
}

/** The number on the board for a pin of the chip: 13 for PB5 on an Uno. */
export const numberOfPort = (board: Board, port: string): number | undefined => PLANS[board.chip.model]?.ports[port[1] ?? '']?.[Number(port[2])];

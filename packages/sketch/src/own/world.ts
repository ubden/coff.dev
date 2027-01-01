import type { Chip, World } from '../machine.ts';
import type { Runner } from './run.ts';

/** The world of a chip of one's own: it has no pins with numbers and no libraries of a board, only what `runner` does for it. */
export interface ChipWorld extends World {
  readonly runner: Runner;
}

const CHIP: Chip = { kind: 'fast', family: 'other', model: 'chip', pins: new Map(), volts: 5, adcBits: 12, adcVolts: 5, lines: {}, uarts: [] };
const nothing = (): void => undefined;

export function chipWorld(runner: Runner): ChipWorld {
  let seed = 1;
  return {
    runner,
    chip: CHIP,
    uid: '',
    inbox: [],
    talks: [],
    // Nobody asks for these: the functions that would do so are not known in a program for a chip.
    bus: undefined as never,
    net: undefined as never,
    sync: nothing,
    drive: nothing,
    restart: nothing,
    level: () => 0,
    volts: () => undefined,
    touched: () => false,
    print: (bytes) => runner.print(bytes),
    chance: () => (seed = (seed * 48271) % 2147483647) / 2147483647,
    note: (key, tr, en) => runner.note(key, tr, en),
  };
}

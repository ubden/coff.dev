import { memory } from '../../core.ts';
import { Pio } from '../../pio/pio.ts';
import type { Runner } from '../runner.ts';
import { Instance, type Class } from '../value.ts';
import { CLOCK, clockOf, core } from './board.ts';

/** The PIOs of the board that a program runs on. */
export const pioOf = (m: Runner): Pio =>
  m.keep('pio', () => {
    const { mode } = memory(core(m));
    const pio = new Pio(m.world, () => CLOCK(m), {
      has: (n) => mode.has(n),
      pull: (n) => (mode.get(n) === 'up' ? 'up' : mode.get(n) === 'down' ? 'down' : undefined),
      free: (n) => mode.delete(n),
    });
    clockOf(m).told.push(() => pio.paced(m.time));
    return pio;
  });

/** A state machine as a program has it. Its queues are at an address of their own, which a DMA can use. */
export class Machine extends Instance {
  readonly n: number;
  /** Address of its first instruction. */
  start = 0;
  constructor(cls: Class, n: number) {
    super(cls);
    this.n = n;
  }
}

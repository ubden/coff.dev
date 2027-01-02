import type { Saving } from '@coff/world3d';
import { FEW } from './thrift.ts';

/** So much quicker has an easier drawing to be. If it is not, something else is slow: the program, or another window. */
const BETTER = 1.15;

/** Tries an easier drawing when this computer is slow, and keeps it only when it helps. */
export class Easing {
  /** How much is left out. */
  now: Saving;
  private readonly set: (saving: Saving) => void;
  private readonly tell: (saving: Saving, before: number) => void;
  /** Slow looks one after the other. */
  private slow = 0;
  /** What is tried out: pictures a second before it, and whether a look has gone by since. */
  private trial: { before: number; seen: boolean } | undefined;
  private done = false;

  /** `tell` is called when something helped. */
  constructor(now: Saving, set: (saving: Saving) => void, tell: (saving: Saving, before: number) => void) {
    [this.now, this.set, this.tell] = [now, set, tell];
  }

  /** Everything stays as it is from now on. */
  stop(): void {
    this.done = true;
  }

  /** One more look at how many pictures a second there are. */
  look(rate: number): void {
    if (this.done) return;
    const { trial } = this;
    if (trial && !trial.seen) return void (trial.seen = true);
    if (trial) {
      this.trial = undefined;
      if (rate >= trial.before * BETTER) return this.tell(this.now, trial.before);
      this.set((this.now = (this.now - 1) as Saving));
      return this.stop();
    }
    this.slow = rate < FEW ? this.slow + 1 : 0;
    if (this.slow < 2 || this.now === 2) return;
    this.slow = 0;
    this.trial = { before: rate, seen: false };
    this.set((this.now = (this.now + 1) as Saving));
  }
}

import type { Cpu } from './cpu.ts';

/** Something in the chip that does things at moments of its own. */
export interface Part {
  /** The cycle at which it wants to do something. Infinity: nothing is due. */
  due: number;
  /** The same as a microsecond, for what does not go by the clock of the program. */
  at?: number;
  /** It is time. */
  act(): void;
  /** As after a reset. */
  reset(): void;
}

/** A flag that can interrupt the program. */
export class Flag {
  up = false;
  on = false;
  /** Others that wait for it, such as the converter. */
  heard: (() => void) | undefined;
  /** Whoever raises it comes up to now first. */
  sync: (() => void) | undefined;
  /** It was cleared or let through, so the one who raises it has to think about its next moment. */
  told: (() => void) | undefined;
  private readonly cpu: Cpu;
  private readonly vector: number;
  /** Entering the interrupt clears it. Others stay up as long as their reason lasts. */
  private readonly once: boolean;

  constructor(cpu: Cpu, vector: number, once = true) {
    this.cpu = cpu;
    this.vector = vector;
    this.once = once;
  }
  private ask(): void {
    if (this.vector > 0) this.cpu.ask(this.vector, this.up && this.on);
  }
  raise(): void {
    if (this.up) return;
    this.up = true;
    this.ask();
    this.heard?.();
  }
  clear(): void {
    if (!this.up) return;
    this.up = false;
    this.ask();
    this.told?.();
  }
  set(up: boolean): void {
    if (up) this.raise();
    else this.clear();
  }
  allow(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    this.ask();
    this.told?.();
  }
  /** The program has jumped to its function. */
  taken(): void {
    if (this.once) this.clear();
    this.took?.();
  }
  took: (() => void) | undefined;
  reset(): void {
    this.up = this.on = false;
    this.ask();
  }
  /** Somebody has to know at once when it goes up. */
  get wanted(): boolean {
    return !this.up && (this.on || !!this.heard);
  }
}

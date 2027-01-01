import type { PinHand } from '@coff/project';
import type { World } from './machine.ts';

/** A part of the chip that works next to the program, such as a state machine of a Pico or the pulses of an ESP32. */
export interface Worker {
  /** Microsecond at which it does something by itself. Infinity: it waits for the program. */
  readonly next: number;
  /** Works on up to this microsecond. What happens right at it stays for later. */
  go(until: number): void;
}

/** Microseconds between two looks at a circuit that never stands still, such as one with a capacitor that fills. */
const LOOKS = [1, 20] as const;

/**
 * Everything in the chip that works next to the program. The program runs ahead of the circuit; whenever the circuit
 * catches up, this comes first and changes the pins at its own moments, which are much closer together than the lines
 * of a program. All times are microseconds of the program.
 */
export class Beside {
  private readonly world: World;
  private readonly workers: Worker[] = [];
  /** It is at work, so the circuit must not run up to the moment of the program now. */
  busy = false;
  /** Counts the looks at the circuit. Between two of them every pin reads the same. */
  looks = 0;
  /** The moment up to which that lasts. */
  calm = -Infinity;
  /** The moment of the last look, or of the change that came after it. */
  since = 0;
  private pace: number = LOOKS[0];
  private changed = -1;
  /** Up to here everything has worked. */
  private done = 0;
  private readonly levels = new Map<number, 0 | 1>();
  /** Pins that somebody has read. */
  private readonly watched = new Set<number>();

  constructor(world: World) {
    this.world = world;
  }

  add(worker: Worker): void {
    this.workers.push(worker);
  }
  drop(worker: Worker): void {
    const i = this.workers.indexOf(worker);
    if (i >= 0) this.workers.splice(i, 1);
  }

  /** The microsecond at which the first of them does something. */
  get next(): number {
    if (!this.busy) this.hear();
    let next = Infinity;
    for (const w of this.workers) next = Math.min(next, w.next);
    return next;
  }

  /** Several boards take turns: this one is over with the first change of a pin, which another board may be waiting for. */
  private turn = false;
  private told: number | undefined;
  /** Whoever works now has to stop. */
  get over(): boolean {
    return this.turn && this.told !== undefined;
  }

  /** Lets everything work up to this moment, in the right order. `turn`: only up to the next change of a pin. */
  run(until: number, turn = false): void {
    if (this.busy || (!turn && this.world.together?.(until))) return;
    this.busy = true;
    this.turn = turn;
    this.told = undefined;
    this.hear();
    try {
      for (;;) {
        let first: Worker | undefined;
        let [at, second] = [until, until];
        for (const w of this.workers) {
          const { next } = w;
          if (next < at) [first, second, at] = [w, at, next];
          else if (next < second) second = next;
        }
        if (!first) break;
        // Two that are due at the same moment would wait for each other.
        first.go(Math.max(second, at + 1e-4));
        if (this.over) break;
      }
    } finally {
      this.busy = false;
      this.done = Math.max(this.done, this.over ? this.told! : until);
      this.changed = this.world.changed ?? -1;
    }
  }

  /** The program, a person, another board or a part has changed something in the meantime: not before the moment up to which the circuit has come. */
  private hear(): void {
    const { changed } = this.world;
    if (changed === this.changed) return;
    this.stale(Math.max(this.done, this.world.circuit ?? 0));
    this.changed = changed ?? -1;
  }

  /** What was read from the pins does not count any more, from this moment on. */
  stale(time: number): void {
    this.calm = time;
    this.since = time;
    this.pace = LOOKS[0];
  }

  drive(pin: number, hand: PinHand | undefined, time: number): void {
    this.stale(time);
    this.told = time;
    this.world.drive(pin, hand, time);
  }

  /** Lets the circuit come up to this moment and finds out for how long the pins stay as they are. */
  look(time: number): void {
    const next = this.world.quiet?.(time) ?? Infinity;
    this.since = time;
    this.looks++;
    this.levels.clear();
    // Closer than two billionths of a second the circuit takes for the same moment. A change right now is not one that goes on.
    if (next >= time - 1e-3) this.calm = Math.max(next, time + 2e-3);
    else {
      this.calm = time + this.pace;
      this.pace = Math.min(LOOKS[1], this.pace * 1.5);
    }
  }

  level(pin: number, time: number): 0 | 1 {
    if (time >= this.calm) this.look(time);
    if (!this.watched.has(pin)) {
      this.watched.add(pin);
      this.world.bus.watch?.(pin);
    }
    let now = this.levels.get(pin);
    if (now === undefined) this.levels.set(pin, (now = this.world.level(pin)));
    return now;
  }
}

/** What works next to the program on this board. */
export const beside = (world: World): Beside => (world.beside ??= new Beside(world));

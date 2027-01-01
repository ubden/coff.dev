import { digital, memory, mode, pulse, write } from '../../core.ts';
import { core } from '../modules/board.ts';
import { call, got, wait, type Steps } from '../later.ts';
import { func } from '../native.ts';
import type { Runner } from '../runner.ts';
import { Module, Raised, type Class, type Value } from '../value.ts';
import { ending, trace } from './trace.ts';
import { beside } from './work.ts';

/** The 40 pins of a Raspberry Pi. Every library that moves one goes through here. */

/** Pins of the header that are no 3.3 V, 5 V or ground, with the number of the chip. The same on all boards with 40 pins. */
export const HEADER: ReadonlyMap<number, number> = new Map([[3, 2], [5, 3], [7, 4], [8, 14], [10, 15], [11, 17], [12, 18], [13, 27], [15, 22], [16, 23], [18, 24], [19, 10], [21, 9], [22, 25], [23, 11], [24, 8], [26, 7], [27, 0], [28, 1], [29, 5], [31, 6], [32, 12], [33, 13], [35, 19], [36, 16], [37, 26], [38, 20], [40, 21]]);
export const headerOf = (n: number): number | undefined => [...HEADER].find(([, gpio]) => gpio === n)?.[0];
/** GPIO2 and GPIO3 have a resistor of 1.8 kΩ to 3.3 V on the board. It is stronger than those inside of the chip, and nothing switches it off. */
export const FIXED = (n: number): boolean => n === 2 || n === 3;
/** Pins with PWM made by the chip. */
export const WAVES: readonly number[] = [12, 13, 18, 19];

export type Pull = 'up' | 'down' | 'off';
export class Line {
  readonly n: number;
  /** What the program made of it. Before that it is an input. */
  way: 'in' | 'out' | 'I2C' | 'SPI' | 'SERIAL' | undefined;
  /** What it gives as an output, and the pulses if it gives some. */
  out: 0 | 1 = 0;
  wave: { duty: number; hertz: number } | undefined;
  /** What uses it now, for libraries that do not share their pins. */
  owner: Value;
  constructor(n: number) {
    this.n = n;
  }
  get name(): string {
    return `GPIO${this.n}`;
  }
  input(m: Runner, pull: Pull): void {
    this.way = 'in';
    this.wave = undefined;
    mode(core(m), this.n, FIXED(this.n) || pull === 'up' ? 'up' : pull === 'down' ? 'down' : 'in');
  }
  output(m: Runner, v: 0 | 1): void {
    this.way = 'out';
    this.out = v;
    this.wave = undefined;
    memory(core(m)).high.set(this.n, v);
    mode(core(m), this.n, 'out');
  }
  set(m: Runner, v: 0 | 1): void {
    this.out = v;
    this.wave = undefined;
    write(core(m), this.n, v);
  }
  /** Only pulls down or lets go, as wires do that several parts share. */
  drain(m: Runner, v: 0 | 1): void {
    this.out = v;
    m.world.drive(this.n, v ? (FIXED(this.n) ? 'up' : undefined) : 'low');
  }
  /** Pulses without an end. `duty`: the part of the time at 1. */
  pulse(m: Runner, duty: number, hertz: number): void {
    this.wave = { duty, hertz };
    this.out = duty > 0 ? 1 : 0;
    pulse(core(m), this.n, duty, hertz);
  }
  get(m: Runner): 0 | 1 {
    return digital(core(m), this.n) ? 1 : 0;
  }
  /** As before the program: nothing holds it. */
  free(m: Runner): void {
    this.input(m, 'off');
    this.way = undefined;
  }
}
export const lineAt = (m: Runner, n: number): Line => {
  const all = m.keep('lines', () => new Map<number, Line>());
  let l = all.get(n);
  if (!l) all.set(n, (l = new Line(n)));
  return l;
};

/** What a person sees who asks for a pin of the header that is none for signals. */
export const POWER: Record<number, string> = { 1: '3V3', 2: '5V', 4: '5V', 6: 'GND', 9: 'GND', 14: 'GND', 17: '3V3', 20: 'GND', 25: 'GND', 30: 'GND', 34: 'GND', 39: 'GND' };

// ---- changes of a pin

type Tell = (level: 0 | 1, time: number) => void;
interface Ear {
  n: number;
  last: 0 | 1;
  tell: Tell;
}
/** Looks at the pins that somebody wants to hear about, as the kernel does. */
class Ears {
  readonly list = new Set<Ear>();
  readonly look = (m: Runner): void => {
    for (const ear of this.list) {
      const now = m.world.level(ear.n);
      if (now === ear.last) continue;
      ear.last = now;
      ear.tell(now, m.time);
    }
  };
}
/** Calls `tell` after every change of a pin, until the function that comes back is called. */
export function hear(m: Runner, n: number, tell: Tell): () => void {
  const ears = m.keep(Ears, () => new Ears());
  const ear: Ear = { n, last: m.world.level(n), tell };
  ears.list.add(ear);
  m.watchers.add(ears.look);
  return () => {
    ears.list.delete(ear);
    if (!ears.list.size) m.watchers.delete(ears.look);
  };
}

/** A thread that calls functions of the program one after the other. A library starts it when it needs it for the first time. */
export class Caller {
  private readonly jobs: { fn: Value; args: Value[] }[] = [];
  private going = false;
  /** What happens to a mistake in such a function: true when the thread goes on. */
  private readonly missed: (m: Runner, e: Raised) => boolean;
  constructor(missed: (m: Runner, e: Raised) => boolean) {
    this.missed = missed;
  }
  add(m: Runner, fn: Value, ...args: Value[]): void {
    this.jobs.push({ fn, args });
    if (this.going) return;
    this.going = true;
    const { jobs, missed } = this;
    beside(m, func('events()', function* (): Steps {
      for (;;) {
        yield* wait(Infinity, () => (jobs.length ? true : undefined));
        const job = jobs.shift()!;
        try {
          yield* call(job.fn, ...job.args);
        } catch (e) {
          if (!(e instanceof Raised)) throw e;
          if (!missed(m, e)) return null;
        }
      }
    }), true);
  }
}
/** Prints a mistake in a function that a library has called, and says it to the person. */
export function mishap(m: Runner, e: Raised, head: string, tr: string, en: string): void {
  m.print(`${head}${trace(m, e.exc)}`);
  const { line } = m;
  const at = e.exc.trace.find((p) => p.file === 'main.py')?.spot.line ?? line;
  const last = trace(m, e.exc).trimEnd().split('\n').at(-1)!;
  m.world.note(`mishap ${at}`, `${at}. satırda bir hata oldu: ${last}. ${tr}`, `A mistake in line ${at}: ${last}. ${en}`);
}

/** Said at the end of a program that still waits for something in the background. */
export const waiting = (m: Runner, look: () => string | undefined): void => void ending(m).waiting.push(look);

/** `warnings.warn`, for libraries that are written in TypeScript. */
export function* warn(m: Runner, words: string, category: Class): Steps {
  const module = (yield* got(m.import('warnings'))) as Module;
  return yield* call(module.get('warn')!, words, category);
}

import { memory, takes } from '../core.ts';
import type { LibClass, Library } from '../library.ts';
import { FnRef, type Machine } from '../machine.ts';
import { background, forget } from './tools-help.ts';

/** Calls a function again and again while the program does something else. For ESP32 and ESP8266. */
class Ticker {
  private readonly places = new WeakMap<Machine, number>();

  start(m: Machine, ms: number, again: boolean, run: unknown, values: unknown[]): void {
    this.stop(m);
    if (!(run instanceof FnRef)) return;
    takes(m, 0, 10);
    const period = Math.max(1, ms) * 1000;
    let due = m.time + period;
    const place = background(m, () => {
      if (m.time < due) return;
      m.call(run, ...values);
      due = again ? Math.max(due + period, m.time) : Infinity;
      if (!again) forget(m, place);
    });
    this.places.set(m, place);
  }

  stop(m: Machine): void {
    forget(m, this.places.get(m));
    this.places.delete(m);
  }
  active = (m: Machine): boolean => this.places.has(m) && memory(m).interrupts.has(this.places.get(m)!);
}

const ways: [name: string, unit: string, ms: number, again: boolean][] = [
  ['attach', 'float seconds', 1000, true], ['attach_ms', 'uint32_t ms', 1, true], ['once', 'float seconds', 1000, false], ['once_ms', 'uint32_t ms', 1, false],
];
const methods: LibClass['methods'] = {
  ...Object.fromEntries(ways.flatMap(([name, unit, ms, again]) => [
    [`void ${name}(${unit}, function run)`, (m: Machine, t: Ticker, time: number, run: unknown) => t.start(m, time * ms, again, run, [])],
    // The value comes with its type, which the function does not take.
    [`void ${name}(${unit}, function run, any value)`, (m: Machine, t: Ticker, time: number, run: unknown, value: unknown) => t.start(m, time * ms, again, run, [value])],
  ])),
  'void detach()': (m: Machine, t: Ticker) => t.stop(m),
  'bool active()': (m: Machine, t: Ticker) => Number(t.active(m)),
};

export const TICKER: Library = { classes: { Ticker: { make: { '()': () => new Ticker() }, methods } } };

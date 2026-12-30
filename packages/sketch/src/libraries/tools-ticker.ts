import { memory, takes } from '../core.ts';
import type { LibClass, Library } from '../library.ts';
import { FnRef, type Machine } from '../machine.ts';

/** Calls a function again and again while the program does something else. For ESP32 and ESP8266. */
class Ticker {
  private readonly slots = new WeakMap<Machine, number>();

  start(m: Machine, ms: number, again: boolean, run: unknown, values: unknown[]): void {
    this.stop(m);
    if (!(run instanceof FnRef)) return;
    takes(m, 0, 10);
    const { interrupts } = memory(m);
    const period = Math.max(1, ms) * 1000;
    let due = m.time + period;
    // It takes a place among the pins that can interrupt the program, with a number that no pin has.
    // Whoever looks at the "level" of this place looks at the clock.
    let slot = -1;
    while (interrupts.has(slot)) slot--;
    interrupts.set(slot, {
      fn: run,
      mode: 0,
      get last() {
        if (m.time >= due) {
          m.call(run, ...values);
          due = again ? Math.max(due + period, m.time) : Infinity;
          if (!again) interrupts.delete(slot);
        }
        return 0 as const;
      },
      set last(_) {},
    });
    this.slots.set(m, slot);
    m.world.watching = true;
  }

  stop(m: Machine): void {
    const slot = this.slots.get(m);
    if (slot === undefined) return;
    memory(m).interrupts.delete(slot);
    this.slots.delete(m);
  }
  active = (m: Machine): boolean => memory(m).interrupts.has(this.slots.get(m) ?? 0);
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

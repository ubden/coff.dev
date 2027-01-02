import { onlyListens } from '../core.ts';
import { background, forget } from '../libraries/tools-help.ts';
import { Ref, type Machine } from '../machine.ts';
import { crew, ticksOver } from '../tasks.ts';
import type { Type } from '../types.ts';
import { log, thingOf } from './kit.ts';
import { appOf, ERRORS } from './mode.ts';

/** What the drivers of ESP-IDF have in common: handles, refusals with their lines in the log, waiting, and work beside the program. */

export const VOID_PTR: Type = { k: 'ptr', to: { k: 'void' } };

/** The object of this kind behind a handle. Without one the real chip reads from a wild address. */
export function held<T extends object>(m: Machine, h: unknown, kind: abstract new (...values: never[]) => T, maker: string): T {
  return thingOf(h, kind) ?? m.stop(`Bu tutamaç (handle) daha boş: önce ${maker}(…) çalışmalı ve ESP_OK vermeli. Gerçek kart burada hata verip yeniden başlar.`, `This handle is still empty: ${maker}(…) has to run first and give ESP_OK. A real board stops here with an error and starts again.`);
}
/** The fields of the struct at an address. NULL has none. */
export const fields = <T extends readonly unknown[] = number[]>(v: unknown): T => (v instanceof Ref ? (v.at[v.i] as unknown as T) : ([] as unknown as T));

/** A driver says no: the line in the log as the real one writes it, a sentence for people, and the error number. `where`: function and line, as `spi_bus_add_device(407)`. */
export function refuse(m: Machine, tag: string, where: string, text: string, code: number, tr = '', en = ''): number {
  log(m, 1, tag, where ? `${where}: ${text}` : text);
  if (tr) m.world.note(`${tag} ${text}`, tr, en);
  return code;
}

/** A pin that can give something out. Says why not. */
export function givesOut(m: Machine, pin: number): boolean {
  if (pin >= 0 && !onlyListens(m, pin) && (m.world.chip.pins.has(pin) || pin < 49)) return true;
  m.world.note(`idf out ${pin}`, `${pin} numaralı pin bu çipte çıkış olamaz. Başka bir pin seç.`, `Pin ${pin} cannot be an output on this chip. Choose another pin.`);
  return false;
}

/** A number out of the settings of the project (menuconfig), or the one that stands there from the start. */
export const setting = (m: Machine, name: string, otherwise: number): number => Number(appOf(m)?.set[name] ?? NaN) || otherwise;

/** Goes on beside the program from time to time, as long as `look` gives true. */
export class Beat {
  private place: number | undefined;
  private readonly m: Machine;
  private readonly look: () => boolean;
  constructor(m: Machine, look: () => boolean) {
    [this.m, this.look] = [m, look];
  }
  go(): void {
    this.place ??= background(this.m, () => {
      if (!this.look()) this.stop();
    });
  }
  stop(): void {
    if (this.place !== undefined) forget(this.m, this.place);
    this.place = undefined;
  }
}

/** Waits until `test` gives a number, at most for so many ticks. `next`: the moment at which it is worth to look again. */
export function patient(m: Machine, ticks: number, test: () => number | undefined, late: number | (() => number), next: () => number = () => m.time + 100): number {
  const now = test();
  if (now !== undefined) return now;
  const over = () => (typeof late === 'number' ? late : late());
  if (!ticks) return over();
  crew(m);
  m.wait = {
    until: ticksOver(m, ticks),
    get each() {
      return Math.max(0.2, next() - m.time);
    },
    test,
    get late() {
      return over();
    },
  };
  return 0;
}
/** The same with milliseconds, where -1 is without an end. */
export const patientMs = (m: Machine, ms: number, test: () => number | undefined, late: number | (() => number), next?: () => number): number => patient(m, ms < 0 ? 4294967295 : Math.ceil((ms * (appOf(m)?.hertz ?? 1000)) / 1000), test, late, next);
/** Work of a driver that takes its time. It yields the microseconds that go by, or what it waits for together with the moment at which it is worth to look again. */
export type Work = Generator<number | readonly [test: () => boolean, next: () => number], number>;
/** Lets such work run, and gives its last word to the program. */
export function play(m: Machine, work: Work): number {
  let due = m.time;
  let hold: readonly [() => boolean, () => number] | undefined;
  const step = (): number | undefined => {
    while (hold ? hold[0]() : m.time >= due) {
      const { done, value } = work.next();
      if (done) return value as number;
      if (typeof value === 'number') [due, hold] = [m.time + value, undefined];
      else hold = value as typeof hold;
    }
    return undefined;
  };
  const now = step();
  if (now !== undefined) return now;
  m.wait = {
    until: Infinity,
    get each() {
      return Math.max(0.2, Math.min(1e5, (hold ? hold[1]() : due) - m.time));
    },
    test: step,
  };
  return 0;
}
/** As vTaskDelay(pdMS_TO_TICKS(ms)) lets time go by. */
export const naps = (m: Machine, ms: number): number => ticksOver(m, Math.floor((ms * (appOf(m)?.hertz ?? 1000)) / 1000)) - m.time;

/** In the whole chip there is only one of each thing of this kind. */
export function perChip<T extends object>(make: (m: Machine) => T): (m: Machine) => T {
  const all = new WeakMap<Machine, T>();
  return (m) => {
    let one = all.get(m);
    if (!one) all.set(m, (one = make(m)));
    return one;
  };
}
/** Is it one of these chips? `esp32` is only the first one. */
export const isChip = (m: Machine, ...names: string[]): boolean => names.includes(m.world.chip.model.replace('-', ''));
export { ERRORS, log, thingOf };
export { handleOf as handle } from './kit.ts';

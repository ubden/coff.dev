import type { Machine, Native, World } from './machine.ts';

/** What a chip still knows when it wakes up: variables with RTC_DATA_ATTR by their place, and why it woke up. */
interface Night {
  values: Map<number, unknown>;
  cause: number;
  /** When the clock of the chip began. */
  born: number;
  /** The start that it ends with. */
  start: number;
}
const nights = new WeakMap<World, Night>();
/** Variables of the running program that stay through the night. */
const staying = new WeakMap<Machine, Set<number>>();
/** Those that outlive a restart as well, because nothing gives them a starting value. */
const fixed = new WeakMap<Machine, Set<number>>();
const valuesOf = (m: Machine, which: WeakMap<Machine, Set<number>>): Map<number, unknown> => new Map([...(which.get(m) ?? [])].map((place) => [place, m.globals[place]]));

/** The night before this start. Only the first program after it knows about it, not the one after a press of the button. */
function lastNight(m: Machine): Night | undefined {
  const night = nights.get(m.world);
  if (!night) return undefined;
  if (night.start === (m.world.starts ?? 0)) return night;
  nights.delete(m.world);
  return undefined;
}

/** Runs after such a variable got its starting value, and gives it back the value from before the sleep. */
export const stay: Native = (m, place: number, always: number) => {
  for (const which of always ? [staying, fixed] : [staying]) {
    const places = which.get(m) ?? new Set();
    which.set(m, places.add(place));
  }
  const before = lastNight(m)?.values ?? (askedFor(m) ? asked.get(m.world)!.values : undefined);
  if (before?.has(place)) m.globals[place] = before.get(place);
};

/** Why the program started: 0 after the button or the plug, otherwise the number of what woke it up. */
export const wokenBy = (m: Machine): number => lastNight(m)?.cause ?? 0;

/** The night is over: the program starts from the beginning. */
export function wake(m: Machine, cause: number): void {
  nights.set(m.world, { values: valuesOf(m, staying), cause, born: bornOf(m), start: (m.world.starts ?? 0) + 1 });
  m.world.restart();
}

/** Programs that started again because the one before them asked for it with esp_restart(), which is 3, or because a watchdog did it. */
const asked = new WeakMap<World, { reason: number; born: number; values: Map<number, unknown>; start: number }>();
export function startAgain(m: Machine, reason = 3, ...why: [] | [note: string, tr: string, en: string]): void {
  asked.set(m.world, { reason, born: bornOf(m), values: valuesOf(m, fixed), start: (m.world.starts ?? 0) + 1 });
  m.world.restart(...why);
}
/** Why the program before this one started the board again. After a press of the button it is 0. */
export function askedFor(m: Machine): number {
  const last = asked.get(m.world);
  return last?.start === (m.world.starts ?? 0) ? last.reason : 0;
}

/** When the clock of this chip began, in seconds of the circuit. It goes on through sleep and restarts, and begins anew with the power or the button. */
export function bornOf(m: Machine): number {
  let at = born.get(m);
  if (at === undefined) {
    const here = (m.world as World & { at?: number }).at;
    at = wokenBy(m) ? lastNight(m)!.born : askedFor(m) ? asked.get(m.world)!.born : here === undefined ? 0 : here - m.time / 1e6;
    born.set(m, at);
  }
  return at;
}
const born = new WeakMap<Machine, number>();

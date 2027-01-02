import type { Machine, Native, World } from './machine.ts';

/** What a chip still knows when it wakes up: variables with RTC_DATA_ATTR by their place, and why it woke up. */
interface Night {
  values: Map<number, unknown>;
  cause: number;
  /** The start that it ends with. */
  start: number;
}
const nights = new WeakMap<World, Night>();
/** Variables of the running program that stay through the night. */
const staying = new WeakMap<Machine, Set<number>>();

/** The night before this start. Only the first program after it knows about it, not the one after a press of the button. */
function lastNight(m: Machine): Night | undefined {
  const night = nights.get(m.world);
  if (!night) return undefined;
  if (night.start === (m.world.starts ?? 0)) return night;
  nights.delete(m.world);
  return undefined;
}

/** Runs after such a variable got its starting value, and gives it back the value from before the sleep. */
export const stay: Native = (m, place: number) => {
  let places = staying.get(m);
  if (!places) staying.set(m, (places = new Set()));
  places.add(place);
  const night = lastNight(m);
  if (night?.values.has(place)) m.globals[place] = night.values.get(place);
};

/** Why the program started: 0 after the button or the plug, otherwise the number of what woke it up. */
export const wokenBy = (m: Machine): number => lastNight(m)?.cause ?? 0;

/** The night is over: the program starts from the beginning. */
export function wake(m: Machine, cause: number): void {
  nights.set(m.world, { values: new Map([...(staying.get(m) ?? [])].map((place) => [place, m.globals[place]])), cause, start: (m.world.starts ?? 0) + 1 });
  m.world.restart();
}

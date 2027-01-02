import { senseOf, type Gives, type Works } from '@coff/catalog';
import type { Chip, Socket } from './chips.ts';

/** The value sinks in so many steps. More of them would only cost time: nobody sees a smaller one. */
const STEPS = 48;

/** What a sensor adds to what is there until it is warm. */
export interface Warmth {
  /** What the sensor feels instead of the real value. */
  feels(value: number): number;
  /** Second of the bench at which that changes next by itself. Infinity: it does not. */
  next(): number;
  /** Seconds until it is warm. */
  left(): number;
  /** Tells apart the states it can be in. */
  mark(): number;
}

/** Undefined for a sensor that is ready at once. `most`: the value of a person who moves, for one that is restless at first. */
export function warmthOf({ warms }: Works, g: Gives, socket: Socket, chip: Chip): Warmth | undefined {
  if (!warms) return undefined;
  const { seconds, feels, stirs } = warms;
  const sense = socket.item.senses?.find((s) => s.id === g.of);
  const least = Math.max(1e-3, sense ? senseOf(sense).min : 0);
  /** Seconds with power. */
  const age = (): number => socket.now() - chip.since;
  const over = (): boolean => {
    // Whoever does not want to wait has waited enough. It stays warm after that.
    if (socket.warm()) chip.since = Math.min(chip.since, socket.now() - seconds);
    return age() >= seconds;
  };
  /** Up to now so many of the moments have passed at which something happens. */
  const passed = (): number => (stirs ? 2 * stirs.filter((s) => s <= age() + 1e-9).length - Number(stirs.some((s) => s <= age() + 1e-9 && age() + 1e-9 < s + STIR)) : Math.floor((age() / seconds) * STEPS + 1e-6));
  return {
    feels: (value) => (over() ? value : stirs ? (passed() % 2 ? Math.max(value, g.at.at(-1)![0]) : value) : Math.max(value, feels! * (least / feels!) ** (passed() / STEPS))),
    next: () => {
      if (over()) return Infinity;
      if (!stirs) return chip.since + ((passed() + 1) / STEPS) * seconds;
      const all = stirs.flatMap((s) => [s, s + STIR]);
      return chip.since + (all.find((s) => s > age() + 1e-6) ?? Infinity);
    },
    left: () => (over() ? 0 : seconds - age()),
    mark: () => (over() ? -1 : passed()),
  };
}

/** Seconds that a cold motion sensor sees something that is not there. Its output stays on as long as after a real movement. */
const STIR = 0.1;

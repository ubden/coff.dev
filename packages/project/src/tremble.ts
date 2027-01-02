import type { Chip } from './chips.ts';

/**
 * The metal of a contact springs back a few times before it rests. When it closes, these shares of the longest time go by until
 * each change; when it opens, there are fewer. Real ones differ from press to press, and so do these.
 */
const PRESSED = [0.05, 0.09, 0.2, 0.26, 0.44, 0.5];
const LET_GO = [0.03, 0.06, 0.15, 0.18];

/** The seconds after a change at which the contact flips. Always an even number, so it ends where it was going. */
export function flipsOf(uid: string, count: number, closes: boolean, most: number): number[] {
  let seed = count * 7919;
  for (const letter of uid) seed = (31 * seed + letter.charCodeAt(0)) % 65_521;
  const all = closes ? PRESSED : LET_GO;
  const [long, pairs] = [0.5 + ((seed * 0.618) % 1) * 1.3, 1 + (seed % (all.length / 2))];
  return all.slice(0, 2 * pairs).map((share) => share * long * most);
}

const NONE = -1;
const [GOAL, AWAY, SINCE, COUNT] = [0, 1, 2, 3];

/**
 * The contacts of a button or a switch whose maker says how long they tremble. `held`: the contacts that the hand wants closed;
 * `set` closes them in the circuit. The chip has the name of its part with a word behind it, so nobody takes it for another one of it.
 */
export function trembling(uid: string, most: number, held: () => readonly number[], now: () => number, set: (closed: readonly number[]) => void): { chip: Chip; follow: () => void } {
  // Contacts as bits of a number: those it is going to, those that stay closed while the metal is away, the second of the change, and how many changes there were.
  const memory = [NONE, 0, 0, 0];
  const bits = (list: readonly number[]) => list.reduce((sum, i) => sum | (1 << i), 0);
  const list = (mask: number) => Array.from({ length: 31 }, (_, i) => i).filter((i) => mask & (1 << i));
  const flips = () => flipsOf(uid, memory[COUNT]!, (memory[GOAL]! & ~memory[AWAY]!) !== 0, most);
  /** Flips that are over. */
  const passed = () => (chip.alarm === Infinity ? 0 : flips().filter((at) => memory[SINCE]! + at <= now() + 1e-12).length);
  const closed = () => (passed() % 2 ? memory[AWAY]! : memory[GOAL]!);
  const look = () => {
    const next = flips()[passed()];
    if (chip.alarm !== Infinity) chip.alarm = next === undefined ? Infinity : memory[SINCE]! + next;
    set(list(closed()));
  };
  const chip: Chip = {
    uid: `${uid} contact`,
    watch: [() => -1],
    bits: [false],
    react: () => undefined,
    memory,
    single: false,
    since: 0,
    alarm: Infinity,
    ring: () => {
      // The alarm was taken off before the call.
      chip.alarm = memory[SINCE]!;
      look();
    },
    rest: () => {
      const busy = chip.alarm !== Infinity;
      chip.alarm = Infinity;
      set(list(memory[GOAL]!));
      return busy;
    },
    mark: () => `${closed()}`,
  };
  return {
    chip,
    follow: () => {
      const goal = bits(held());
      if (memory[GOAL] === NONE) memory[GOAL] = goal;
      else if (goal !== memory[GOAL]) {
        const before = memory[GOAL]!;
        // Something closes: until it rests it is open now and then. Nothing does: the old contact comes back now and then.
        memory[AWAY] = goal & ~before ? goal & before : before;
        memory[GOAL] = goal;
        memory[SINCE] = now();
        memory[COUNT]!++;
        chip.alarm = now();
      }
      look();
    },
  };
}

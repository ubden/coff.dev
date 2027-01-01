import type { Machine } from '../../machine.ts';
import type { Runner } from '../runner.ts';
import { errnos } from '../show.ts';
import { Bound, Class, Fn, hinted, Instance, Native, OS_ERROR, raise, type Value } from '../value.ts';

/** What the modules about the hardware share. */

/** The three ports of MicroPython that Coff knows. */
export type Family = 'rp2040' | 'esp32' | 'esp8266';
export const FAMILIES = ['rp2040', 'esp32', 'esp8266'] as const;
export const familyOf = (m: Runner): Family => m.world.chip.family as Family;

/**
 * The functions of ../../core.ts work with pins for Arduino programs. Those used here need nothing but the
 * time and the world of a machine, and a Runner has both. So the circuit and the notes are the same.
 */
export const core = (m: Runner): Machine => m as unknown as Machine;

/** Something per family. Without a board, as in the editor, everything there is. */
export const each = <T>(make: (family: Family) => T): Record<Family, T> => ({ rp2040: make('rp2040'), esp32: make('esp32'), esp8266: make('esp8266') });

/** Clock of the chip in hertz. A program can change it with `machine.freq`. `told`: what in the chip runs with this clock. */
export const clockOf = (m: Runner): { hertz: number; told: (() => void)[] } =>
  m.keep('clock', () => {
    const { family, model } = m.world.chip;
    return { hertz: family === 'rp2040' ? (model.startsWith('rp2350') ? 150e6 : 125e6) : family === 'esp8266' ? 80e6 : 160e6, told: [] };
  });
export const CLOCK = (m: Runner): number => clockOf(m).hertz;

/** The number of an error of the system on this board. */
export const errno = (m: Runner, name: string): number => errnos(familyOf(m))[name]!;
export const fail = (m: Runner, name: string): never => raise(OS_ERROR, errno(m, name));
export const failed = (m: Runner, name: string, tr: string, en: string): never => hinted(OS_ERROR, tr, en, errno(m, name));

/** `GP4`, as it is printed on the board. */
export const nameOf = (m: Runner, n: number): string => m.world.chip.pins.get(n)?.id ?? (familyOf(m) === 'rp2040' ? `GP${n}` : `GPIO${n}`);
/** `GP4, GP8 ya da GP12`. */
export const either = (list: readonly string[], word: string): string => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} ${word} ${list.at(-1)!}`);

/** None and a value that was not given mean the same in many places. */
export const given = (v: Value): boolean => v !== null && v !== undefined && typeof v !== 'symbol';
/** Something that can be called with brackets. */
export const callable = (m: Runner, v: Value): boolean => v instanceof Fn || v instanceof Native || v instanceof Bound || v instanceof Class || (v instanceof Instance && m.method(v, '__call__') !== undefined);
/** The six bytes that the radio of an ESP board has for its own, the same ones every time. */
export function macOf(m: Runner): number[] {
  let n = 0;
  for (const c of m.world.uid) n = (n * 31 + c.charCodeAt(0)) & 0xffffff;
  return [0x24, 0x6f, 0x28, (n >> 16) & 255, (n >> 8) & 255, n & 255];
}
/** Pins that can be offered to a person, in order. Most boards with an RP2040 keep GP25 for their own light. */
export const choices = (m: Runner): number[] => [...m.world.chip.pins.keys()].filter((n) => n < 30 && n !== 25).sort((a, b) => a - b);

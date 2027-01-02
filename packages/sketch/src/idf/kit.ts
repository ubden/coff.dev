import { Ref, type Machine } from '../machine.ts';
import { crew } from '../tasks.ts';
import { appOf } from './mode.ts';
import { line } from './system.ts';

/** What the headers for the network and the files have in common. */

/** A line that a part of ESP-IDF writes by itself: 1 for an error, 2 for a warning, 3 for news. Arduino sketches do not show them. */
export const log = (m: Machine, level: 1 | 2 | 3, tag: string, text: string): void => {
  if (appOf(m)) line(level)(m, tag, text.replaceAll('%', '%%'));
};

/** Something has changed that a task may wait for. */
export function wake(m: Machine): void {
  for (const t of crew(m).all) t.look = 0;
  m.waits = true;
}

/** What a program holds in its hand for a thing of a library, and the thing again. */
export const handleOf = (thing: object): Ref => new Ref([[thing]], 0);
export function thingOf<T extends object>(h: unknown, kind: abstract new (...values: never[]) => T): T | undefined {
  const it = h instanceof Ref ? (h.at[h.i] as unknown) : undefined;
  const thing = Array.isArray(it) ? (it[0] as unknown) : undefined;
  return thing instanceof kind ? thing : undefined;
}

/** Writes a value to where a pointer points. */
export function put(to: unknown, value: unknown): void {
  if (to instanceof Ref) to.at[to.i] = value;
}
/** The fields of a struct, in their order, from a pointer to it. */
export const fields = (of: unknown): unknown[] => (of as Ref).at[(of as Ref).i] as unknown[];

/** A text as a list of bytes of this length, the rest of it zeros. */
export const padded = (text: string, count: number): number[] => Array.from({ length: count }, (_, i) => (i < text.length ? text.charCodeAt(i) & 255 : 0));
/** Bytes up to the first zero as a text. */
export const textIn = (bytes: readonly unknown[]): string => {
  const end = bytes.indexOf(0);
  return String.fromCharCode(...(bytes.slice(0, end < 0 ? undefined : end) as number[]));
};

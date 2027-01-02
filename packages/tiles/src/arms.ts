import type { Node } from './syntax.ts';

/** What hangs below a block: the else of an if, the cases of a choice, and what happens when a try fails. */

const ORDER: Readonly<Record<string, readonly string[]>> = {
  if: ['else-if', 'else'],
  switch: ['case', 'default'],
  // One without a sort catches all, so none may stand behind it.
  try: ['except', 'except all', 'rest', 'finally'],
  while: ['rest'],
  each: ['rest'],
};
const MANY = new Set(['else-if', 'case', 'except']);

const sortOf = (arm: Node): string => (arm.k === 'except' && !arm.kids.length ? 'except all' : arm.k);
export const isTry = (arm: Node): boolean => arm.k === 'except' || arm.k === 'finally';
export const holdsArms = (owner: Node): boolean => owner.k in ORDER;
/** Does this one belong below that one? */
export const hangs = (owner: string, arm: Node): boolean => !!ORDER[owner]?.includes(sortOf(arm));

/** Is there one already, and no second one is possible? */
export const isSecond = (arm: Node, arms: readonly Node[]): boolean => !MANY.has(sortOf(arm)) && arms.some((a) => sortOf(a) === sortOf(arm));

/** The place for a new one: as near to the wanted place as the order lets it. */
export function placeFor(owner: Node, arm: Node, arms: readonly Node[], at: number): number {
  const order = ORDER[owner.k]!;
  const rank = (a: Node): number => order.indexOf(sortOf(a));
  const last = arms.findIndex((a) => rank(a) > rank(arm));
  const first = arms.findLastIndex((a) => rank(a) < rank(arm)) + 1;
  return Math.max(first, Math.min(at, last < 0 ? arms.length : last));
}

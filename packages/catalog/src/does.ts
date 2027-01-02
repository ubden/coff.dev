import type { Item } from './types.ts';

/** These drive chips with many different tables, so the title says more. */
const WIDE = ['gates', 'flip-flops', 'latches', 'data-selector', 'counter', 'thyristor'];

/** What an item does, for finding others that do the same: what a sensor measures, or how the chip works. Undefined where its title says it best. */
export function purposeOf(item: Item): string | undefined {
  // Things that are set by hand for the sake of the simulation, and not what somebody buys the part for.
  const measures = item.senses?.map((s) => s.id).filter((id) => id !== 'load' && id !== 'amps');
  if (item.category === 'sensor' && measures?.length) return measures.sort().join('+');
  const as = item.works?.as;
  return as && WIDE.includes(as) ? undefined : as;
}

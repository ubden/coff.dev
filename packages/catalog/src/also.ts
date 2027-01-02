import type { Item, Text } from './types.ts';
import type { Works } from './works.ts';

/** One more chip on a part, next to the one in `works`, such as the memory beside a clock. Its jobs name pins of the part. */
export interface Also {
  /** What people call this chip: messages that are about it alone use the name. */
  title: Text;
  works: Works;
  /** Its own addresses, for a chip on the same two I2C pins. A setting that chooses one of them is named in `setting`. */
  i2c?: Item['i2c'];
}

const known = new WeakMap<Item, readonly Item[]>();
const NONE: readonly Item[] = [];

/** The further chips of a part, each as if it were the only one on it. */
export function chipsBeside(item: Item): readonly Item[] {
  if (!item.also) return NONE;
  let list = known.get(item);
  if (!list) {
    const { also, i2c: _, ...rest } = item;
    known.set(item, (list = also.map(({ title, works, i2c }) => ({ ...rest, title, works, ...(i2c && { i2c: { setting: '-', ...i2c } }) }))));
  }
  return list;
}

/** The chips of a part that answer over I2C, the first one under the name of the part. */
export const listeners = (item: Item): readonly Item[] => (item.also ? [item, ...chipsBeside(item)].filter((c) => c.i2c) : item.i2c ? [item] : NONE);

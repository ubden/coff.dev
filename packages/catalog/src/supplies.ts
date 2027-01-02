import type { Item, Pin } from './types.ts';

/** The power pins of a part, each line once. */
export interface Supplies {
  /** All of these have to carry a voltage, for example VCC and VDD of a chip with two halves. */
  needed: readonly Pin[];
  /** Inputs that may stay empty, and those that another line of power can come in at, such as BAT next to USB. */
  spare: readonly Pin[];
}

const known = new WeakMap<Item, Supplies>();

/** Which power pins a part cannot do without. The supply of a motor or of a relay coil is not among them: the part itself works without it. */
export function suppliesOf(item: Item): Supplies {
  let found = known.get(item);
  if (found) return found;
  const [needed, spare]: [Pin[], Pin[]] = [[], []];
  const seen = new Set<string>();
  for (const pin of item.pins) {
    if (pin.kind !== 'supply' || seen.has(pin.id)) continue;
    const ids = item.joined?.find((group) => group.includes(pin.id)) ?? [pin.id];
    const line = item.pins.filter((p) => p.kind === 'supply' && ids.includes(p.id));
    for (const p of line) seen.add(p.id);
    if (line.some((p) => p.ownSupply)) continue;
    const main = line.find((p) => !p.optional);
    if (main) needed.push(main);
    else spare.push(pin);
  }
  known.set(item, (found = { needed, spare }));
  return found;
}

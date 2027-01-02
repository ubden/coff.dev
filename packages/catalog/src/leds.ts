import { itemLights } from './compose.ts';
import type { Item, Led } from './types.ts';
import { isDevice } from './works.ts';

/** Lights with two colors in one place end with the letter of the color: "0,3:R" and "0,3:G", or only "R" and "G". */
export const COLOR_ENDS = ['R', 'G', 'B'] as const;

/** The legs that no other light of the item has. Each of them stands for its light. Places inside have a name of their own and count as legs here. */
export function ownLegs(leds: readonly Led[]): string[][] {
  const times = new Map<string, number>();
  for (const [plus, minus] of leds) for (const id of [plus, minus]) times.set(id, (times.get(id) ?? 0) + 1);
  return leds.map(([plus, minus]) => [plus, minus].filter((id) => times.get(id) === 1));
}

/** Names of lights: each once, each needed where the legs do not tell, and the same as in the drawing. */
export function checkLeds(item: Item, bad: (where: string, what: string) => void): void {
  const { leds = [] } = item;
  const pins = new Set(item.pins.map((p) => p.id));
  const seen = new Set<string>();
  const alone = ownLegs(leds);
  // Nobody sees or asks for the lights inside an optocoupler.
  const seenOutside = itemLights(item).length > 0;
  leds.forEach(([plus, minus, name], i) => {
    if (name === undefined) {
      if (seenOutside && !alone[i]!.length) bad('leds', `the light from "${plus}" to "${minus}" shares both legs with others and needs a name`);
      return;
    }
    if (!/^[\w,:-]{1,24}$/.test(name)) bad('leds', `"${name}" is no name for a light`);
    if (pins.has(name)) bad('leds', `"${name}" is the name of a pin already`);
    if (seen.has(name)) bad('leds', `"${name}" is there twice`);
    seen.add(name);
  });
  if (!seen.size || (item.works && isDevice(item.works))) return;
  for (const { signal } of itemLights(item)) {
    const drawn = signal?.startsWith('light:') ? signal.slice(6) : undefined;
    if (drawn === undefined || seen.has(drawn) || pins.has(drawn) || COLOR_ENDS.some((c) => seen.has(`${drawn}:${c}`))) continue;
    bad('drawing', `no light is called "${drawn}"`);
  }
}

import { itemScreens } from './compose.ts';
import type { Item } from './types.ts';

/** The option of the library Adafruit_ST7735 for the glass of a part: `initR(INITR_…)`. */
export function tabOf(item: Item | undefined): string | undefined {
  if (item?.works?.as !== 'st7735') return undefined;
  const size = itemScreens(item)[0]?.pixels.join('x');
  if (size === '80x160') return item.works.glass === 'ips' ? 'INITR_MINI160x80_PLUGIN' : 'INITR_MINI160x80';
  return size === '128x128' ? 'INITR_144GREENTAB' : 'INITR_BLACKTAB';
}

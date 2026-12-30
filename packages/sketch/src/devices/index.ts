import type { Item } from '@coff/catalog';
import { isDevice } from '@coff/catalog';
import { CLIMATE } from './climate.ts';
import type { Device, Kinds, Site } from './device.ts';
import { LIGHTS } from './lights.ts';
import { MEASURE } from './measure.ts';
import { Oled } from './oled.ts';
import { TEXT } from './text.ts';
import { TFT } from './tft.ts';
import { TOOLS } from './tools.ts';

/** Those without a class stay silent. */
export const KINDS: Kinds = { ssd1306: Oled, sh1106: Oled, ...LIGHTS, ...TEXT, ...TFT, ...CLIMATE, ...MEASURE, ...TOOLS };

export const kindOf = (item: Item): (new (site: Site) => Device) | undefined => (item.works && isDevice(item.works) ? KINDS[item.works.as] : undefined);

import type { Item } from '@coff/catalog';
import { isDevice } from '@coff/catalog';
import { ABOARD } from './aboard.ts';
import { AIR } from './air.ts';
import { BUS } from './bus.ts';
import { CLIMATE } from './climate.ts';
import type { Device, Kinds, Site } from './device.ts';
import { GLOW } from './glow.ts';
import { HEAT } from './heat.ts';
import { LIGHTS } from './lights.ts';
import { MEASURE } from './measure.ts';
import { MORE } from './more.ts';
import { MOTION } from './motion.ts';
import { Oled } from './oled.ts';
import { OwnChip } from './own.ts';
import { PANELS } from './panels.ts';
import { RADIO } from './radio.ts';
import { STORE } from './store.ts';
import { TALK } from './talk.ts';
import { TEXT } from './text.ts';
import { TFT } from './tft.ts';
import { TOOLS } from './tools.ts';

/** Those without a class stay silent. */
export const KINDS: Kinds = { ssd1306: Oled, sh1106: Oled, ...LIGHTS, ...TEXT, ...TFT, ...CLIMATE, ...MEASURE, ...TOOLS, ...STORE, ...TALK, ...RADIO, ...AIR, ...HEAT, ...MOTION, ...GLOW, ...PANELS, ...BUS, ...ABOARD, ...MORE, own: OwnChip };

export const kindOf = (item: Item): (new (site: Site) => Device) | undefined => (item.works && isDevice(item.works) ? KINDS[item.works.as] : undefined);

import type { Kinds } from './device.ts';
import { BMP3 } from './air-bmp3.ts';
import { BOSCH_GAS } from './air-bosch-gas.ts';
import { CARBON } from './air-carbon.ts';
import { DUST } from './air-dust.ts';
import { GAS } from './air-gas.ts';
import { HUMIDITY } from './air-humidity.ts';
import { PRESS } from './air-press.ts';

/** Chips that measure the air: humidity, pressure, gases and dust. */
export const AIR: Kinds = { ...HUMIDITY, ...BOSCH_GAS, ...BMP3, ...PRESS, ...CARBON, ...GAS, ...DUST };

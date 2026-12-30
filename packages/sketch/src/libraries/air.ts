import type { Library } from '../library.ts';
import { BMP3XX } from './air-bmp3.ts';
import { BME680, BSEC } from './air-bosch-gas.ts';
import { CARBON_LIBRARIES } from './air-carbon.ts';
import { DUST_LIBRARIES } from './air-dust.ts';
import { ENS160_LIBRARIES } from './air-ens160.ts';
import { GAS_LIBRARIES } from './air-gas.ts';
import { HUMIDITY_LIBRARIES } from './air-humidity.ts';
import { PRESS_LIBRARIES } from './air-press.ts';

/** Libraries for chips that measure the air. */
export const AIR: Record<string, Library> = {
  ...HUMIDITY_LIBRARIES,
  ...PRESS_LIBRARIES,
  ...CARBON_LIBRARIES,
  ...GAS_LIBRARIES,
  ...ENS160_LIBRARIES,
  ...DUST_LIBRARIES,
  'Adafruit_BME680.h': BME680,
  'Adafruit_BMP3XX.h': BMP3XX,
  'bsec.h': BSEC,
  'bsec2.h': BSEC,
};

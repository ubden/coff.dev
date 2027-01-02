import type { Library } from '../library.ts';
import { ARDUINO_APDS9960 } from './arduino-gesture.ts';
import { SPARKFUN_APDS9960 } from './more-gesture.ts';
import { EEPROM_I2C, FRAM_SPI } from './more-memory.ts';
import { ADAFRUIT_CAP1188, ERRIEZ_TTP229 } from './more-touch.ts';

/** More libraries for gestures, touch fields and memories, by the name of their header. */
export const MORE: Record<string, Library> = {
  'SparkFun_APDS9960.h': SPARKFUN_APDS9960,
  'Arduino_APDS9960.h': ARDUINO_APDS9960,
  'Adafruit_FRAM_SPI.h': FRAM_SPI,
  'Adafruit_EEPROM_I2C.h': EEPROM_I2C,
  'ErriezTTP229.h': ERRIEZ_TTP229,
  'Adafruit_CAP1188.h': ADAFRUIT_CAP1188,
};

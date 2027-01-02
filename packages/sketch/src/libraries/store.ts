import type { Library } from '../library.ts';
import { CARD_INFO } from './store-card-info.ts';
import { EXTERNAL_EEPROM } from './store-eeprom.ts';
import { FS, LITTLE_FS, SD, SD_MMC, SPIFFS } from './store-fs.ts';
import { ADAFRUIT_PCF8574, MCP23017, MCP23X17, PCF8574 } from './store-pins.ts';
import { PREFERENCES } from './store-preferences.ts';
import { STM32_SD } from './store-stm32.ts';

/** Headers for memory cards, files, stored values and chips with more pins. */
export const STORE: Record<string, Library> = {
  'FS.h': FS,
  'SD.h': { ...SD, ...CARD_INFO, constants: { ...SD.constants, ...CARD_INFO.constants } },
  'SD_MMC.h': SD_MMC,
  'STM32SD.h': STM32_SD,
  'SPIFFS.h': SPIFFS,
  'LittleFS.h': LITTLE_FS,
  'Preferences.h': PREFERENCES,
  'Adafruit_MCP23X17.h': MCP23X17,
  'Adafruit_MCP23017.h': MCP23017,
  'PCF8574.h': PCF8574,
  'Adafruit_PCF8574.h': ADAFRUIT_PCF8574,
  'SparkFun_External_EEPROM.h': EXTERNAL_EEPROM,
};

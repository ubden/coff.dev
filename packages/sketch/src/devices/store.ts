import type { Kinds } from './device.ts';
import { SdCard } from './store-card.ts';
import { ClockModule, Memory24lc256 } from './store-eeprom.ts';
import { Mcp23017, Pcf8574 } from './store-pins.ts';

/** Memories, cards and chips with more pins. The module with the clock DS3231 also has a memory. */
export const STORE: Kinds = {
  '24lc256': Memory24lc256,
  mcp23017: Mcp23017,
  pcf8574: Pcf8574,
  'sd-card': SdCard,
  ds3231: ClockModule,
};

import type { Kinds } from './device.ts';
import { SdCard } from './store-card.ts';
import { Memory24 } from './store-eeprom.ts';
import { Mcp23017, Pcf8574 } from './store-pins.ts';

/** Memories, cards and chips with more pins. */
export const STORE: Kinds = {
  '24lc256': Memory24,
  eeprom: Memory24,
  mcp23017: Mcp23017,
  pcf8574: Pcf8574,
  'sd-card': SdCard,
};

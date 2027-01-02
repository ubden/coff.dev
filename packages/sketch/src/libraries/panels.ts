import type { Library } from '../library.ts';
import { LGFX } from './lgfx.ts';
import { M5STACK } from './m5-list.ts';
import { ARDUINO_GFX } from './panels-arduino-gfx.ts';
import { GXEPD2_3C, THINKINK } from './panels-epaper.ts';
import { GC9A01A } from './panels-gc9a01.ts';
import { SSD1351 } from './panels-ssd1351.ts';

/** Displays with many colors or shades, and electronic paper of more sizes. */
export const PANELS: Record<string, Library> = {
  'Adafruit_GC9A01A.h': GC9A01A,
  'Adafruit_SSD1351.h': SSD1351,
  'Arduino_GFX_Library.h': ARDUINO_GFX,
  'GxEPD2_3C.h': GXEPD2_3C,
  'Adafruit_ThinkInk.h': THINKINK,
  ...LGFX,
  ...M5STACK,
};

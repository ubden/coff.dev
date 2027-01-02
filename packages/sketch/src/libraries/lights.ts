import type { Library } from '../library.ts';
import { LED_CONTROL, TM1637 } from './lights-digits.ts';
import { FASTLED } from './lights-fastled.ts';
import { NEOPIXEL } from './lights-neopixel.ts';
import { SEVSEG } from './lights-sevseg.ts';

/** Digits, dots and colored lights: TM1637, MAX7219, WS2812. */
export const LIGHTS: Record<string, Library> = {
  'TM1637Display.h': TM1637,
  'LedControl.h': LED_CONTROL,
  'SevSeg.h': SEVSEG,
  'Adafruit_NeoPixel.h': NEOPIXEL,
  'FastLED.h': FASTLED,
};

import type { Library } from '../library.ts';
import { LED_CONTROL, TM1637 } from './lights-digits.ts';
import { FASTLED } from './lights-fastled.ts';
import { NEOPIXEL } from './lights-neopixel.ts';

/** Digits, dots and colored lights: TM1637, MAX7219, WS2812. */
export const LIGHTS: Record<string, Library> = {
  'TM1637Display.h': TM1637,
  'LedControl.h': LED_CONTROL,
  'Adafruit_NeoPixel.h': NEOPIXEL,
  'FastLED.h': FASTLED,
  // The examples of Adafruit_NeoPixel include it, but only a small chip without a board of its own uses it.
  'avr/power.h': {},
};

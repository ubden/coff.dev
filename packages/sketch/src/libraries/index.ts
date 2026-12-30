import type { Library } from '../library.ts';
import { CLIMATE } from './climate.ts';
import { FONT_HEADERS } from './gfx-fonts.ts';
import { GFX } from './gfx.ts';
import { LIGHTS } from './lights.ts';
import { MEASURE } from './measure.ts';
import { SH1106, SSD1306 } from './oled.ts';
import { ESP32_SERVO, SERVO } from './servo.ts';
import { SPI } from './spi.ts';
import { TEXT } from './text.ts';
import { TFT } from './tft.ts';
import { TOOLS } from './tools.ts';
import { WIRE } from './wire.ts';

/** Every library a program can include, by the name of its header. */
export const HEADERS: Record<string, Library> = {
  'Wire.h': WIRE,
  'SPI.h': SPI,
  'Servo.h': SERVO,
  'ESP32Servo.h': ESP32_SERVO,
  'Adafruit_GFX.h': GFX,
  'Adafruit_SSD1306.h': SSD1306,
  'Adafruit_SH110X.h': SH1106,
  ...FONT_HEADERS,
  ...LIGHTS,
  ...TEXT,
  ...TFT,
  ...CLIMATE,
  ...MEASURE,
  ...TOOLS,
};

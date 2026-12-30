import type { Library } from '../library.ts';
import { CLIMATE } from './climate.ts';
import { FONT_HEADERS } from './gfx-fonts.ts';
import { GFX } from './gfx.ts';
import { LIGHTS } from './lights.ts';
import { LINK } from './link.ts';
import { MEASURE } from './measure.ts';
import { NET } from './net.ts';
import { SH1106, SSD1306 } from './oled.ts';
import { RADIO } from './radio.ts';
import { ESP32_SERVO, SERVO } from './servo.ts';
import { SPI } from './spi.ts';
import { STORE } from './store.ts';
import { TALK } from './talk.ts';
import { TEXT } from './text.ts';
import { CANVASES } from './tft-canvas.ts';
import { TFT } from './tft.ts';
import { TOOLS } from './tools.ts';
import { WIRE } from './wire.ts';

/** Every library a program can include, by the name of its header. */
export const HEADERS: Record<string, Library> = {
  'Wire.h': WIRE,
  'SPI.h': SPI,
  'CoffLink.h': LINK,
  'Servo.h': SERVO,
  'ESP32Servo.h': ESP32_SERVO,
  'Adafruit_GFX.h': { ...GFX, classes: CANVASES },
  'Adafruit_SSD1306.h': SSD1306,
  'Adafruit_SH110X.h': SH1106,
  ...FONT_HEADERS,
  ...LIGHTS,
  ...TEXT,
  ...TFT,
  ...CLIMATE,
  ...MEASURE,
  ...TOOLS,
  ...STORE,
  ...TALK,
  ...RADIO,
  ...NET,
};

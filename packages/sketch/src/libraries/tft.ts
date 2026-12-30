import type { Library } from '../library.ts';
import { ILI9341, ST7735, ST7789, ST77XX } from './tft-adafruit.ts';
import { GXEPD2 } from './panels-epaper.ts';
import { TFT_ESPI } from './tft-espi.ts';
import { XPT2046 } from './tft-touch.ts';

/** Color displays, touch and electronic paper: ST7735, ST7789, ILI9341, XPT2046, SSD1681. */
export const TFT: Record<string, Library> = {
  'Adafruit_ST77xx.h': ST77XX,
  'Adafruit_ST7735.h': ST7735,
  'Adafruit_ST7789.h': ST7789,
  'Adafruit_ILI9341.h': ILI9341,
  'TFT_eSPI.h': TFT_ESPI,
  'XPT2046_Touchscreen.h': XPT2046,
  'GxEPD2_BW.h': GXEPD2,
};

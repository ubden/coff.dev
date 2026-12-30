import type { Kinds } from './device.ts';
import { Panel } from './tft-panel.ts';
import { Paper } from './tft-paper.ts';

/** Color displays, touch and electronic paper: ST7735, ST7789, ILI9341, XPT2046, SSD1681. */
export const TFT: Kinds = { st7735: Panel, st7789: Panel, ili9341: Panel, ssd1681: Paper };

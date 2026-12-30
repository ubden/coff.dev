import type { Kinds } from './device.ts';
import { WidePanel } from './panels-color.ts';
import { OledPanel } from './panels-oled.ts';
import { RedSheet, Sheet } from './panels-paper.ts';

/** Displays with many colors or shades, and electronic paper of more sizes. */
export const PANELS: Kinds = { st7735: WidePanel, st7789: WidePanel, gc9a01: WidePanel, ili9488: WidePanel, ssd1351: OledPanel, ssd1680: Sheet, 'ssd1680-red': RedSheet };

import type { Kinds } from './device.ts';
import { WidePanel } from './panels-color.ts';
import { EightPanel } from './panels-eight.ts';
import { OledPanel } from './panels-oled.ts';
import { RedSheet, Sheet } from './panels-paper.ts';
import { SmallPanel } from './panels-small.ts';

/** Displays with many colors or shades, and electronic paper of more sizes. */
export const PANELS: Kinds = { st7735: WidePanel, st7789: WidePanel, gc9a01: WidePanel, ili9488: WidePanel, ili9342: WidePanel, gc9107: SmallPanel, 'st7789-eight': EightPanel, ssd1351: OledPanel, ssd1680: Sheet, 'ssd1680-red': RedSheet };

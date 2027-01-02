import type { Library } from '../library.ts';
import { LED_BACKPACK } from './glow-backpack.ts';
import { DOTSTAR } from './glow-dotstar.ts';
import { MD_MAX72XX } from './glow-matrix.ts';
import { MD_PAROLA } from './glow-parola.ts';
import { SH1107, SSD1327 } from './glow-oled.ts';
import { PCD8544 } from './glow-pcd8544.ts';
import { TM1638, TM1638PLUS } from './glow-tm1638.ts';
import { SH1106 } from './oled.ts';
import { R4_MATRIX } from './r4-matrix.ts';

export const GLOW: Record<string, Library> = {
  'Adafruit_DotStar.h': DOTSTAR,
  'Adafruit_LEDBackpack.h': LED_BACKPACK,
  'Adafruit_PCD8544.h': PCD8544,
  // The same header as for the SH1106, with one class more.
  'Adafruit_SH110X.h': { ...SH1106, classes: { ...SH1106.classes, ...SH1107.classes }, needs: SH1107.needs! },
  'Adafruit_SSD1327.h': SSD1327,
  'MD_MAX72xx.h': MD_MAX72XX,
  'MD_Parola.h': MD_PAROLA,
  'TM1638plus.h': TM1638PLUS,
  'TM1638.h': TM1638,
  ...R4_MATRIX,
};

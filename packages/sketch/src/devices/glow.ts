import type { Kinds } from './device.ts';
import { Apa102 } from './glow-apa102.ts';
import { BoardMatrix } from './glow-board.ts';
import { Ht16k33 } from './glow-ht16k33.ts';
import { Max7219 } from './glow-max7219.ts';
import { Pcd8544 } from './glow-pcd8544.ts';
import { Sh1107 } from './glow-sh1107.ts';
import { Ssd1327 } from './glow-ssd1327.ts';
import { St7920 } from './glow-st7920.ts';
import { Tm1638 } from './glow-tm1638.ts';

/** Digits, lights and small displays with one color. */
export const GLOW: Kinds = { apa102: Apa102, 'board-matrix': BoardMatrix, ht16k33: Ht16k33, max7219: Max7219, pcd8544: Pcd8544, sh1107: Sh1107, ssd1327: Ssd1327, st7920: St7920, tm1638: Tm1638 };

import type { Kinds } from './device.ts';
import { Mfrc522 } from './tools-card.ts';
import { Ds3231 } from './tools-clock.ts';
import { Pca9685 } from './tools-pwm.ts';
import { IrReceiver } from './tools-remote.ts';

/** Clocks, card readers, remote controls and chips with more pins. */
export const TOOLS: Kinds = { ds3231: Ds3231, pca9685: Pca9685, mfrc522: Mfrc522, 'ir-receiver': IrReceiver };

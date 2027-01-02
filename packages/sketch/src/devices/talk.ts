import type { Kinds } from './device.ts';
import { Hc05 } from './talk-bluetooth.ts';
import { Gps } from './talk-gps.ts';
import { DfPlayer } from './talk-player.ts';
import { Hc12 } from './talk-radio.ts';
import { I2sAmp, I2sMic } from './talk-sound.ts';

/** Parts with a serial line: Bluetooth, radio modem, satellite receiver, music player. And those for digital sound. */
export const TALK: Kinds = {
  'hc-05': Hc05,
  'hc-12': Hc12,
  gps: Gps,
  dfplayer: DfPlayer,
  'i2s-amp': I2sAmp,
  'i2s-mic': I2sMic,
};

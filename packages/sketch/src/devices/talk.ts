import type { Kinds } from './device.ts';
import { Hc05 } from './talk-bluetooth.ts';
import { Gps } from './talk-gps.ts';
import { DfPlayer } from './talk-player.ts';
import { Hc12 } from './talk-radio.ts';

/** Parts with a serial line: Bluetooth, radio modem, satellite receiver, music player. */
export const TALK: Kinds = {
  'hc-05': Hc05,
  'hc-12': Hc12,
  gps: Gps,
  dfplayer: DfPlayer,
};

import type { Library } from '../library.ts';
import { BLUETOOTH } from './talk-bluetooth.ts';
import { PLACES } from './talk-gps.ts';
import { PLAYER } from './talk-player.ts';

/** Parts with a serial line: Bluetooth, radio modem, satellite receiver, music player. */
export const TALK: Record<string, Library> = {
  'BluetoothSerial.h': BLUETOOTH,
  ...PLACES,
  'DFRobotDFPlayerMini.h': PLAYER,
};

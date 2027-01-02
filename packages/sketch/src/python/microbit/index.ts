/**
 * What the MicroPython of the BBC micro:bit V2 has, as its documents describe it: docs of MicroPython for the
 * micro:bit, v2. How such a module is written stands at the top of ../native.ts.
 */
import { school } from '../native.ts';
import { AUDIO } from './audio.ts';
import { MICROBIT, NEOPIXEL } from './board.ts';
import { LOG } from './log.ts';
import { MUSIC } from './music.ts';
import { POWER } from './power.ts';
import { RADIO } from './radio.ts';
import { SPEECH } from './speech.ts';
import './system.ts';

school('microbit', MICROBIT);
school('music', MUSIC);
school('audio', AUDIO);
school('speech', SPEECH);
school('radio', RADIO);
school('log', LOG);
school('power', POWER);
school('neopixel', NEOPIXEL);

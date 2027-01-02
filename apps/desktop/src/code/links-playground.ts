import { ACTS } from '../texts-links-code.ts';
import type { Act, Maker } from './links-kit.ts';
import { mask } from './weave.ts';

/** The Circuit Playground boards: one library knows everything that sits on them. */

const BOARDS = /^adafruit\/circuit-playground-(?:express|bluefruit)$/;
const HEADER = /\bAdafruit_Circuit_?Playground\.h\b/;
const IT = 'CircuitPlayground';
/** Programs that talk to these in another way go on as they are. */
const OTHER: Partial<Record<string, RegExp>> = { button: /\b(?:digitalRead|pinMode)\s*\(/, color: /\b(?:Adafruit_NeoPixel|FastLED)\b/, lis3dh: /\bAdafruit_LIS3DH\b/, 'pin-sensor': /\banalogRead\s*\(/, 'bit-microphone': /\bPDM\b/, 'pin-speaker': /\btone\s*\(/ };

export const playground: Maker = (part, names) => {
  const { source, python, desk } = names.read;
  if (python || !BOARDS.test(desk.place.item.id) || !part.own || part.own === 'light' || part.own === 'aboard') return undefined;
  const there = HEADER.test(source);
  const kind = part.own === 'chip' ? (part.item.works?.as ?? '') : part.own;
  if (!there && OTHER[kind]?.test(mask(source, false))) return undefined;
  const acts = ((): Act[] => {
    const word = part.on[0]!.spot.word;
    const read = (say: Act['say'], what: string, type: string, name: string): Act[] => [{ say, value: `${IT}.${what}`, into: [type, names.local(name)] }];
    switch (kind) {
      case 'button':
        if (part.on[0]!.spot.button?.stays) return read(ACTS.side, 'slideSwitch()', 'bool', 'left');
        return [{ say: ACTS.whenPressed, code: `if (${IT}.${word === '4' ? 'left' : 'right'}Button()) {\n  $0\n}` }, ...read(ACTS.pressed, `${word === '4' ? 'left' : 'right'}Button()`, 'bool', 'pressed')];
      case 'color':
        return [{ say: ACTS.pixel, code: `${IT}.setPixelColor(0, 255, 80, 0);` }, { say: ACTS.dark, code: `${IT}.clearPixels();` }];
      case 'lis3dh':
        return [{ say: ACTS.motion, code: ['x', 'y', 'z'].map((a) => `float ${names.local(a)} = ${IT}.motion${a.toUpperCase()}();`).join('\n') }];
      case 'pin-sensor':
        return part.chip?.works.gives?.['OUT']?.of === 'celsius' ? read(ACTS.temperature, 'temperature()', 'float', 'temperature') : read(ACTS.light, 'lightSensor()', 'int', 'light');
      case 'bit-microphone':
        return read(ACTS.loud, 'mic.soundPressureLevel(50)', 'float', 'loud');
      case 'pin-speaker':
        return [{ say: ACTS.toneTime, code: `${IT}.playTone(880, 200);` }];
    }
    return [];
  })();
  return acts.length ? { include: there ? [] : ['Adafruit_CircuitPlayground.h'], object: { name: IT, of: 'Adafruit_CircuitPlayground', there }, setup: `${IT}.begin();`, acts } : undefined;
};

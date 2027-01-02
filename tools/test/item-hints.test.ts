import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Item } from '../../packages/catalog/src/index.ts';
import { loneGrounds, strangeLibraries } from '../item-hints.ts';

const part = (id: string): Item => JSON.parse(readFileSync(new URL(`../../parts/${id}/part.json`, import.meta.url), 'utf8')) as Item;
const plain = part('generic/led-5mm');
const says = (en: string): Item => ({ ...plain, guide: [{ text: { tr: en, en } }] });

describe('hints about items', () => {
  it('name libraries that no program here can load', () => {
    expect(strangeLibraries(says('Use the library QuantumLed9000 for it.'))).toEqual(['QuantumLed9000']);
    expect(strangeLibraries(says('The Blinky_Magic and FastLED libraries know it.'))).toEqual(['Blinky_Magic']);
  });

  it('let known libraries and everyday words pass', () => {
    for (const text of ['Use the Adafruit NeoPixel library.', 'The library MFRC522 reads it.', 'An LCD library draws the letters.', 'The library Servo or ESP32Servo turns it.', 'Many libraries know this chip.']) expect(strangeLibraries(says(text))).toEqual([]);
  });

  it('name ground pins with one name that are not joined', () => {
    const chip = part('texas-instruments/tpic6b595n');
    const { joined: _, ...loose } = chip;
    expect(loneGrounds(chip)).toEqual([]);
    expect(loneGrounds(loose)).toEqual(['GND1', 'GND2', 'GND3']);
    // Two ends of two switches: the sheet keeps them apart and the note says so.
    expect(loneGrounds(part('texas-instruments/lm319n'))).toEqual([]);
    expect(loneGrounds(part('texas-instruments/tpic6a595ne'))).toEqual([]);
  });
});

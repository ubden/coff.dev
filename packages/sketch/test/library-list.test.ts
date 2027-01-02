import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import type { Item } from '@coff/catalog';
import { boardOf, boardsWith, BUILT_IN, build, builtIn, covered, LIBRARIES, PIECES, searchBuiltIn, shelfOf } from '../src/index.ts';
import { IDF } from '../src/idf/index.ts';
import { HEADERS } from '../src/libraries/index.ts';
import { COMPUTER, LIBRARY, SCHOOL } from '../src/python/native.ts';

const board = (id: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../../boards/${id}/board.json`), 'utf8')) as Item;
/** One board of every family, with WiFi where the family has it. */
const BOARDS = ['arduino/uno-r3', 'espressif/esp32-devkitc-v4', 'wemos/d1-mini', 'raspberry-pi/pico-w', 'arduino/uno-r4-wifi'].map(board);
const arduino = BUILT_IN.filter((l) => l.language === 'arduino');
const pythons = [['python', LIBRARY], ['linux', COMPUTER], ['microbit', SCHOOL]] as const;

it('names every header and module that is built in once', () => {
  const heads = arduino.flatMap((l) => l.heads);
  expect(heads.filter((h, i) => heads.indexOf(h) !== i)).toEqual([]);
  expect(heads.filter((h) => !(h in LIBRARIES))).toEqual([]);
  expect(Object.keys(LIBRARIES).filter((h) => h && !heads.includes(h) && !PIECES.test(h) && !LIBRARIES[h]!.lacks)).toEqual([]);
  for (const [language, there] of pythons) {
    const modules = BUILT_IN.filter((l) => l.language === language).flatMap((l) => l.heads);
    expect(modules.filter((h, i) => modules.indexOf(h) !== i)).toEqual([]);
    expect([...there.keys()].filter((m) => !modules.includes(m))).toEqual([]);
    expect(modules.filter((m) => !there.has(m))).toEqual([]);
  }
  expect(new Set(BUILT_IN.map((l) => l.language + l.name)).size).toBe(BUILT_IN.length);
});

it('says on which boards a library can be used', () => {
  const wrong: string[] = [];
  for (const item of BOARDS) {
    const { family } = boardOf(item)!.chip;
    for (const l of arduino) {
      // WiFiNINA and M5Stack belong to other boards of these families, and so do those that say it in words. The first ESP32 has no thermometer and no dedicated pins.
      if (['WiFiNINA', 'M5Stack', 'temperature_sensor', 'dedic_gpio'].includes(l.name) || l.only || (l.chips && !l.chips.includes(family))) continue;
      const head = l.heads.find((h) => !build(`#include <${h}>\nvoid setup() {}\nvoid loop() {}\n`, item, 'arduino').problem);
      if (head !== l.heads[0]) wrong.push(`${family}: ${l.name}`);
    }
  }
  expect(wrong).toEqual([]);
}, 90_000);

it('says which boards have a module', () => {
  const wrong: string[] = [];
  for (const item of [...BOARDS.slice(1, 4), board('raspberry-pi/4-model-b')]) {
    const { family } = boardOf(item)!.chip;
    for (const l of BUILT_IN.filter((l) => l.language === (family === 'linux' ? 'linux' : 'python'))) {
      const there = !build(`import ${l.heads[0]}\n`, item, 'python').program!.warnings.length;
      // rotary has one module for each chip, and Bluetooth says more when the program runs.
      if (there !== (l.chips?.includes(family) ?? true) && !/^(rotary|aioble|bluetooth)$/.test(l.name)) wrong.push(`${family}: ${l.name}`);
    }
  }
  expect(wrong).toEqual([]);
  expect(boardsWith(builtIn('gpiozero', 'linux')!)?.en).toBe('Raspberry Pi');
});

it('knows that the micro:bit has lights of its own and other modules', () => {
  const microbit = board('bbc/microbit-v2');
  const lights = builtIn('Adafruit_Microbit.h')!;
  expect(build(`#include <${lights.heads[0]}>\nvoid setup() {}\nvoid loop() {}\n`, microbit, 'arduino').problem).toBeUndefined();
  expect([boardsWith(lights)?.en, shelfOf(microbit, 'arduino'), shelfOf(microbit, 'python'), shelfOf(BOARDS[3]!, 'python')]).toEqual(['BBC micro:bit', 'arduino', 'microbit', 'python']);
  for (const l of BUILT_IN.filter((l) => l.language === 'microbit')) for (const h of l.heads) expect([h, build(`import ${h}\n`, microbit, 'python').program!.warnings]).toEqual([h, []]);
  // A file that other boards bring along has to come from the person here.
  const own = { name: 'ssd1306', language: 'python' as const, files: [{ name: 'ssd1306.py', text: 'WIDTH = 128\n' }] };
  expect([covered(own), covered(own, 'microbit')]).toEqual([['ssd1306'], []]);
});

it('finds the library behind a header', () => {
  expect(builtIn('MultiStepper.h')?.name).toBe('AccelStepper');
  expect(builtIn('utime', 'python')?.name).toBe('time');
  expect(builtIn('smbus', 'linux')?.name).toBe('smbus2');
  expect(builtIn('Knob.h')).toBeUndefined();
  expect(searchBuiltIn('sıcaklık basınç bme280').map((l) => l.name)).toEqual(['Adafruit BME280 Library', 'bme280', 'Adafruit BME280']);
  expect(boardsWith(builtIn('Preferences.h')!)?.tr).toBe('ESP32');
});

it('has no header twice', () => {
  // What stands in the list of ESP-IDF comes last, and would hide a library that is there.
  expect(Object.keys(IDF).filter((h) => h in HEADERS)).toEqual([]);
});

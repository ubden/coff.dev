import { chipsAboard } from '@coff/catalog';
import { expect, test } from 'vitest';
import { load } from '../../project/test/desk.ts';
import { keepStored, storedIn } from '../src/devices/store-files.ts';
import { build, Rig } from '../src/index.ts';
import { Trial } from './show.ts';

/** Writes a file, reads it back and tells how large the card is. */
const use = (head: string, begin: string, card: string): string => `
${head}
void setup() {
  Serial.begin(115200);
  ${begin.includes('\n') ? begin : `if (!${begin}) { Serial.println("no card"); return; }`}
  File f = ${card}.open("/a.txt", FILE_WRITE);
  f.println("hello");
  f.close();
  f = ${card}.open("/a.txt");
  while (f.available()) Serial.write(f.read());
  f.close();
}
void loop() {}`;
const SD = '#include <SPI.h>\n#include <SD.h>';
const MMC = '#include "FS.h"\n#include "SD_MMC.h"';

/** How a program opens the slot of each board. */
const WAYS: Record<string, [head: string, begin: string, card: string]> = {
  'ai-thinker/esp32-cam': [MMC, 'SD_MMC.begin("/sdcard", true)', 'SD_MMC'],
  'seeed/xiao-esp32s3-sense': [SD, 'SD.begin(21)', 'SD'],
  'freenove/esp32-s3-wroom-cam': [MMC, '(SD_MMC.setPins(39, 38, 40) && SD_MMC.begin("/sdcard", true))', 'SD_MMC'],
  'dfrobot/romeo-esp32-s3': [SD, 'SD.begin(0)', 'SD'],
  'generic/esp32-2432s028r': [SD, 'SD.begin(5)', 'SD'],
  'adafruit/feather-rp2040-adalogger': [SD, 'SD.begin(PIN_SD_DAT3_CS, SPI1)', 'SD'],
  'adafruit/metro-rp2040': [SD, 'SD.begin(23)', 'SD'],
  'adafruit/metro-esp32-s3': [SD, 'SD.begin(45)', 'SD'],
  'adafruit/metro-rp2350': [SD, 'SD.begin(39, SPI1)', 'SD'],
  'adafruit/fruit-jam': [SD, 'SD.begin(39)', 'SD'],
  'deneyap/deneyap-kart-1a': [SD, 'SPI.begin(SDCK, SDMI, SDMO, SDCS);\n  if (!SD.begin(SDCS)) { Serial.println("no card"); return; }', 'SD'],
  'deneyap/deneyap-kart-1a-v2': [SD, 'SPI.begin(SDCK, SDMI, SDMO, SDCS);\n  if (!SD.begin(SDCS)) { Serial.println("no card"); return; }', 'SD'],
  'olimex/esp32-evb': [MMC, 'SD_MMC.begin()', 'SD_MMC'],
  'olimex/esp32-poe': [MMC, 'SD_MMC.begin()', 'SD_MMC'],
  'wemos/d32-pro': [SD, 'SD.begin(TF_CS)', 'SD'],
  'wemos/s3-pro': [SD, 'SD.begin(TF_CS)', 'SD'],
  'sparkfun/thing-plus-esp32-c6': [SD, 'SD.begin(18)', 'SD'],
  'sparkfun/thing-plus-esp32-s3': [MMC, '(SD_MMC.setPins(38, 34, 39, 40, 47, 33) && SD_MMC.begin())', 'SD_MMC'],
  'sparkfun/thing-plus-rp2040': [SD, 'SD.begin(9, SPI1)', 'SD'],
  'waveshare/esp32-c6-lcd-147': [SD, 'SPI.begin(7, 5, 6, 4);\n  if (!SD.begin(4)) { Serial.println("no card"); return; }', 'SD'],
  'waveshare/esp32-s3-lcd-147': [MMC, '(SD_MMC.setPins(14, 15, 16, 18, 17, 21) && SD_MMC.begin())', 'SD_MMC'],
  'espressif/esp32-p4-function-ev-board': [MMC, 'SD_MMC.begin()', 'SD_MMC'],
  'm5stack/core-basic': [SD, 'SD.begin(4)', 'SD'],
  'arduino/mkr-zero': [SD, 'SD.begin(SDCARD_SS_PIN)', 'SD'],
  'pjrc/teensy-4-1': [SD, 'SD.begin(BUILTIN_SDCARD)', 'SD'],
};

test.each(Object.entries(WAYS))('a program reads and writes the memory card in the slot of %s', (id, [head, begin, card]) => {
  const source = use(head, begin, card);
  const built = build(source, load(id));
  expect(built.problem?.text.en).toBeUndefined();
  const t = new Trial({ u: id }, [], source);
  t.run(1);
  expect([t.text, t.notes]).toEqual(['hello', []]);
  expect(chipsAboard(load(id)).some((c) => c.works.as === 'sd-card')).toBe(true);
  // Without the card the same program says so.
  const empty = new Trial({ u: id }, [], source);
  empty.sense('u', { cardOut: 1 });
  empty.run(1);
  expect(empty.text).toBe('no card');
  expect(empty.notes.join(' ')).toContain('There is no memory card in the slot.');
});

const CAM = 'ai-thinker/esp32-cam';
const S3 = 'sparkfun/thing-plus-esp32-s3';
/** One setup() with SD_MMC. */
const mmc = (body: string): string => `${MMC}\nvoid setup() { Serial.begin(115200); ${body} }\nvoid loop() {}`;

test('SD_MMC with four lines lights the lamp of the camera board, and says so', () => {
  const t = new Trial({ u: CAM }, [], mmc('Serial.println(SD_MMC.begin()); Serial.println(SD_MMC.begin()); Serial.println(SD_MMC.cardType() == CARD_SDHC); Serial.println(SD_MMC.exists("/no.txt"));'));
  t.run(1);
  expect(t.text.split('\n').map((l) => l.trim())).toEqual(['1', '1', '1', '0']);
  expect(t.notes).toHaveLength(1);
  expect(t.notes[0]).toContain('Pin 4 leads to the memory card and to the bright lamp');
});

test('the pins of SD_MMC: fixed on the first ESP32, free on an S3 and only before begin', () => {
  const said = (board: string, body: string): [string, string] => {
    const t = new Trial({ u: board }, [], mmc(body));
    t.run(1);
    return [t.text, t.notes.join(' ')];
  };
  expect(said(CAM, 'Serial.print(SD_MMC.setPins(14, 15, 2)); Serial.print(SD_MMC.begin("/sdcard", true)); Serial.print(SD_MMC.setPins(14, 15, 2));')).toEqual(['110', expect.stringContaining('before SD_MMC.begin')]);
  expect(said(CAM, 'Serial.print(SD_MMC.setPins(18, 19, 2));')).toEqual(['0', expect.stringContaining('CLK 14, CMD 15, D0 2')]);
  expect(said(S3, 'Serial.print(SD_MMC.begin());')).toEqual(['0', expect.stringContaining('First write SD_MMC.setPins(CLK, CMD, D0);')]);
  expect(said(S3, 'SD_MMC.setPins(38, 34, 39); Serial.print(SD_MMC.begin());')).toEqual(['0', expect.stringContaining('only one is given')]);
  expect(said(S3, 'SD_MMC.setPins(38, 34, 39); Serial.print(SD_MMC.begin("/sdcard", true));')).toEqual(['1', '']);
  expect(said(S3, 'SD_MMC.setPins(38, 40, 39); Serial.print(SD_MMC.begin("/sdcard", true));')).toEqual(['0', expect.stringContaining('its CMD belongs to pin 40')]);
  expect(said('freenove/esp32-s3-wroom-cam', 'SD_MMC.setPins(39, 38, 40, 41, 42, 14); Serial.print(SD_MMC.begin());')).toEqual(['0', expect.stringContaining('with one line for data')]);
});

test('the same slot can be read over SPI, and a chip without SD_MMC points to SD.h', () => {
  const t = new Trial({ u: CAM }, [], use(SD, 'SPI.begin(14, 2, 15, 13);\n  if (!SD.begin(13)) { Serial.println("no card"); return; }', 'SD'));
  t.run(1);
  expect([t.text, t.notes]).toEqual(['hello', []]);
  const problem = (board: string): string | undefined => build(mmc(''), load(board)).problem?.text.en;
  expect(problem('sparkfun/thing-plus-esp32-c6')).toContain('This chip has no SD_MMC. Use <SD.h>');
  expect(problem('arduino/uno-r3')).toBeDefined();
});

test('a card module on loose wires works with SD_MMC too', () => {
  const wires = ['u:3V3 s:3V', 'u:GND1 s:GND', 'u:GPIO14 s:CLK', 'u:GPIO15 s:SI', 'u:GPIO2 s:SO'];
  const t = new Trial({ u: 'espressif/esp32-devkitc-v4', s: 'adafruit/microsd-sdio-breakout' }, wires, mmc('Serial.print(SD_MMC.begin("/sdcard", true));'));
  t.run(1);
  expect([t.text, t.notes]).toEqual(['1', []]);
});

test('a card that is taken out while the program runs is gone, and comes back with its files', () => {
  const source = `${MMC}\nvoid setup() { Serial.begin(115200); SD_MMC.begin("/sdcard", true); File f = SD_MMC.open("/a.txt", FILE_WRITE); f.print("kept"); f.close(); }\nvoid loop() { Serial.print(SD_MMC.exists("/a.txt")); delay(1000); }`;
  const t = new Trial({ u: CAM }, [], source);
  t.run(0.5);
  t.sense('u', { cardOut: 1 });
  t.run(1);
  t.sense('u', { cardOut: 0 });
  t.run(1);
  expect(t.text).toBe('101');
  expect(t.notes).toEqual([expect.stringContaining('The SD card does not answer any more')]);
  // What is on the card stays there when the power goes off.
  expect(storedIn(t.rig.wiring.slot('u')!)!.files!.list()).toEqual([{ path: '/a.txt', size: 4 }]);
  const later = new Rig(t.rig.bench);
  keepStored(t.rig, later);
  expect(storedIn(later.wiring.slot('u')!)!.files!.list()).toEqual([{ path: '/a.txt', size: 4 }]);
  expect(later.wiring.slot('s')).toBeUndefined();
});

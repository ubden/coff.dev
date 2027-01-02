import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import { solveCircuit } from '@coff/project';
import { expect, it } from 'vitest';
import { doesHere, isIdle, missingOn } from '../src/index.ts';

const root = resolve(import.meta.dirname, '../../..');
const all = (['boards/board', 'parts/part'] as const).flatMap((kind) => {
  const [folder, file] = kind.split('/') as [string, string];
  return readdirSync(resolve(root, folder)).flatMap((brand) => readdirSync(resolve(root, folder, brand)).map((model) => JSON.parse(readFileSync(resolve(root, folder, brand, model, `${file}.json`), 'utf8')) as Item));
});
const of = (id: string) => all.find((i) => i.id === id)!;

it('says of every part what the solver does with it', () => {
  const without = all.filter((i) => i.kind === 'part' && !i.works);
  const skipped = without.filter((i) => solveCircuit({ format: 1, name: '', items: [{ uid: 'a', item: i.id, at: [0, 0], rot: 0 }], wires: [] }, new Map([[i.id, i]]), new Map()).skipped.length);
  expect(without.filter(isIdle).map((i) => i.id)).toEqual(skipped.map((i) => i.id));
  expect(all.filter((i) => i.works && isIdle(i))).toEqual([]);
}, 60_000);

it('tells it in words', () => {
  expect(doesHere(of('arduino/uno-r3')).en).toMatch(/Arduino C\+\+ and assembly/);
  expect(doesHere(of('arduino/mkr-zero')).en).toBe('Runs programs in Arduino C++.');
  expect(doesHere(of('raspberry-pi/pico')).en).toMatch(/MicroPython/);
  expect(doesHere(of('generic/hc-sr04')).tr).toBe('Elektrik verince işini yapar.');
  expect(doesHere(of('generic/breadboard-400')).tr).toMatch(/Delikleri/);
});

it('names what is on a board and does nothing here yet', () => {
  expect(missingOn(of('espressif/esp32-p4-function-ev-board')).sort()).toEqual(['camera', 'display', 'ethernet', 'microphone', 'speaker']);
  expect(missingOn(of('bbc/microbit-v2'))).toEqual([]);
  expect(missingOn(of('m5stack/core-basic'))).toEqual([]);
  // A Raspberry Pi has its system on the card and its network through the cable.
  expect(missingOn(of('raspberry-pi/4-model-b'))).toEqual([]);
  expect(missingOn(of('generic/hc-sr04'))).toEqual([]);
  expect(doesHere(of('olimex/esp32-poe'))).toEqual({
    tr: 'Arduino C++ ve MicroPython programı çalıştırır. Üstündekilerden burada henüz çalışmayan: Ethernet.',
    en: 'Runs programs in Arduino C++ and MicroPython. On it, this does not work here yet: Ethernet.',
  });
});

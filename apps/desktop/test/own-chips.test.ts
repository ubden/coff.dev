import type { NamedChip } from '@coff/project';
import { ownItem } from '@coff/sketch';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { ChipControls } from '../src/parts/ChipControls.tsx';

const box = (kept: Map<string, string>) => ({ getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
const disk = new Map<string, string>();

// The desk itself is not needed here, and the catalogue comes from the build of the app.
vi.mock('../src/store.ts', () => ({ app: () => undefined, edit: () => undefined, say: () => undefined, useApp: () => undefined, useText: () => (t: { en: string }) => t.en }));

/** The module as a window has it that was opened just now. */
async function opened() {
  vi.resetModules();
  vi.stubGlobal('localStorage', box(disk));
  vi.stubGlobal('window', { addEventListener: () => undefined });
  return import('../src/own-chips.ts');
}
beforeEach(() => disk.clear());

const chip = (name: string, program = 'void chip_init(void) {}'): NamedChip => ({ name, chip: { description: '{ "name": "A", "pins": ["GND", "OUT"] }', program } });
const kept = () => (JSON.parse(disk.get('coff.chips') ?? '[]') as NamedChip[]).map((c) => c.name);

it('chips from a file never take the place of others with the same name', async () => {
  const { keepChip, keepNew } = await opened();
  keepChip(chip('sensor', 'int mine;'));
  expect(keepNew([chip('sensor'), chip('clock'), chip('clock', 'int other;')])).toBe(true);
  expect(kept()).toEqual(['sensor-2', 'clock', 'clock-2', 'sensor']);
  // The same file once more changes nothing.
  keepNew([chip('sensor'), chip('sensor', 'int mine;'), chip('clock'), chip('clock', 'int other;')]);
  expect(kept()).toHaveLength(4);
});

it('a description with a mistake is there again after a new start, until it is right', async () => {
  const before = await opened();
  before.keepDraft('p1/sensor', '{ "name": ');
  const after = await opened();
  expect(after.draftOf('p1/sensor')).toBe('{ "name": ');
  expect(after.draftOf('p2/sensor')).toBeUndefined();
  after.keepDraft('p1/sensor', undefined);
  expect((await opened()).draftOf('p1/sensor')).toBeUndefined();
});

it('a slider stands where the circuit says, before anybody has moved it', () => {
  const { item } = ownItem('tank', { description: '{ "name": "Tank", "pins": ["GND", "OUT"], "controls": [{ "id": "water", "label": "Water", "type": "range", "min": 0, "max": 100, "start": 60 }] }', program: 'void chip_init(void) {}' });
  const shown = (props?: Record<string, number>) => renderToStaticMarkup(createElement(ChipControls, { hands: new Map(), setHands: () => undefined, item: item!, placed: { uid: 'i1', item: 'own/tank', at: [0, 0], rot: 0, ...(props && { props }) } }));
  expect(shown()).toContain('value="60"');
  expect(shown({ water: 83 })).toContain('value="83"');
});

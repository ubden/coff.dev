import type { Item } from '@coff/catalog';
import type { Project } from '@coff/project';
import { build, isApp, Trial } from '@coff/sketch';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyEdit, blocksFor, planBlock } from '../src/code/blocks.ts';
import { blinkIdf, countIdf, STARTER_IDF, startBlock, takesIdf } from '../src/code/start-idf.ts';
import type { Place } from '../src/code/types.ts';

const root = new URL('../../../boards/', import.meta.url);
const boards = readdirSync(root).flatMap((brand) => readdirSync(new URL(`${brand}/`, root)).map((model) => JSON.parse(readFileSync(new URL(`${brand}/${model}/board.json`, root), 'utf8')) as Item));
const all = boards.filter(takesIdf);
const board = (id: string) => boards.find((b) => b.id === id)!;
const alone = (item: Item): Project => ({ format: 1, name: '', items: [{ uid: 'b', item: item.id, at: [0, 0], rot: 0 }], wires: [] });
const run = (item: Item, code: { tr: string; en: string }) => new Trial({ project: alone(item), code }, new Map([[item.id, item]]), 'en');

describe('the first program for ESP-IDF', () => {
  it('is for boards with an ESP32 only', () => {
    expect(all.length).toBeGreaterThan(40);
    expect([board('arduino/uno-r3'), board('raspberry-pi/pico-w'), board('wemos/d1-mini')].map(takesIdf)).toEqual([false, false, false]);
    expect(startBlock(board('arduino/uno-r3'))).toBeUndefined();
  });

  it.each(all.filter(blinkIdf))('blinks the light on $id', (item) => {
    const trial = run(item, blinkIdf(item)!);
    expect(trial.problems).toEqual([]);
    let [changes, last] = [0, ''];
    for (let i = 0; i < 9; i++) {
      trial.run(0.25);
      const c = trial.rig.controllers[0]!;
      expect(c.problem).toBeUndefined();
      const now = JSON.stringify([[...c.hands], trial.rig.wiring.device('b')?.light('0')]);
      if (now !== last) changes++;
      last = now;
    }
    expect([...trial.rig.controllers[0]!.notes.keys()]).toEqual([]);
    expect(changes).toBeGreaterThan(3);
  });

  it('counts the seconds on a board without a light', () => {
    const item = board('espressif/esp32-devkitc-v4');
    expect(blinkIdf(item)).toBeUndefined();
    const trial = run(item, countIdf);
    trial.run(3.5);
    expect(trial.text).toMatch(/I \(\d+\) hello: 2 seconds have passed\n/);
    expect(trial.text).not.toContain('4 seconds');
  });

  it('starts empty, and Turkish and English are the same program', () => {
    for (const words of [STARTER_IDF, countIdf, blinkIdf(board('espressif/esp32-s3-devkitc-1'))!]) {
      const bare = (text: string) => text.replace(/\/\/.*|"[^"\n]*"/g, '');
      expect(bare(words.tr)).toBe(bare(words.en));
      for (const code of [words.tr, words.en]) expect([isApp(code), build(code, board('espressif/esp32-s3-devkitc-1'), 'arduino').problem]).toEqual([true, undefined]);
    }
  });
});

describe('the start for ESP-IDF among the ready blocks', () => {
  const place = (id: string, code = ''): Place => {
    const project = alone(board(id));
    return { project, items: new Map([[id, board(id)]]), board: { ...project.items[0]!, code }, item: board(id), language: 'arduino' };
  };
  const SKETCH = 'void setup() {}\nvoid loop() {}\n';

  it('takes the place of the whole program', () => {
    const at = place('espressif/esp32-c3-devkitm-1', SKETCH);
    const block = startBlock(at.item)!;
    expect(blocksFor([block], at)).toEqual([block]);
    const { edit, puts, wrong } = planBlock(SKETCH, block, {}, at, 'tr');
    expect([wrong, puts.map((p) => p.where)]).toEqual([undefined, ['whole']]);
    const after = applyEdit(SKETCH, edit);
    expect(after).toBe(blinkIdf(at.item)!.tr);
    // A second time there is nothing to do.
    expect(planBlock(after, block, {}, at, 'tr').edit.changes).toEqual([]);
  });
});

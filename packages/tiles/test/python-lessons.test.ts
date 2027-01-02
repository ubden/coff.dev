import { describe, expect, it } from 'vitest';
import { change, codeOf, read, sites } from '../src/index.ts';
import { done, faults } from './lessons.ts';
import { linesOf, pythonPrograms } from './python-programs.ts';

/** The Python programs of the lessons as blocks: MicroPython, the micro:bit and the Raspberry Pi. */

const all = pythonPrograms();

describe('the Python programs of the lessons', () => {
  it('are read without a letter lost', () => {
    expect(all.length).toBeGreaterThan(300);
    for (const { name, text, speech } of all) {
      const tree = read(text, speech);
      expect(faults(tree), name).toEqual([]);
      expect(tree.trouble, name).toBeUndefined();
    }
  });

  it('are the same letter by letter when every block is written back as it is', () => {
    for (const { name, text, speech } of all.filter((_, i) => i % 7 === 0)) {
      const tree = read(text, speech);
      for (const { tile, mouth } of sites(tree).values()) {
        if (!mouth) continue;
        const result = done(change(tree, { do: 'write', tile: tile.id, text: codeOf(tree, tile.id)! }, 'en'));
        expect(result.changes, `${name}: ${tile.id}`).toEqual([]);
      }
    }
  });

  it('have hardly a line that is only shown as text', () => {
    const sum = all.map(({ text, speech }) => linesOf(read(text, speech))).reduce((a, b) => ({ all: a.all + b.all, grey: a.grey + b.grey }));
    expect(1 - sum.grey / sum.all).toBeGreaterThan(0.99);
  });
});

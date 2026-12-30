import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findFaults, validateFaults, type Fault } from '../src/index.ts';

const file = resolve(import.meta.dirname, '../../../content/faults.json');
const faults: Fault[] = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];

describe('fault dictionary', () => {
  it('has no broken entries', () => expect(validateFaults(faults)).toEqual([]));

  it('finds every entry by the text that is printed', () => {
    for (const f of faults) for (const c of f.codes) expect(findFaults(faults, c).map((x) => x.id), c).toContain(f.id);
  });

  it('recognises a missing library however the message begins', () => {
    for (const start of ['', 'Compilation error: ', 'sketch.ino:4:10: fatal error: ']) expect(findFaults(faults, `${start}DHT.h: No such file or directory`)[0]?.id).toBe('missing-library');
  });

  it('does not care about capital letters, in Turkish and in English', () => {
    const ids = (q: string) => findFaults(faults, q).map((f) => f.id);
    for (const [a, b] of [['i2c', 'I2C'], ['gpio0', 'GPIO0'], ['isr', 'ISR'], ['direnç', 'DİRENÇ'], ['direnc', 'direnç']] as const) {
      expect(ids(a).length, a).toBeGreaterThan(0);
      expect(ids(a), a).toEqual(ids(b));
    }
  });

  it('puts entries about a word before those that only hold its letters', () => {
    expect(findFaults(faults, 'LED').slice(0, 2).map((f) => f.id).sort()).toEqual(['led-no-resistor', 'led-reversed']);
    expect(findFaults(faults, 'LED').length).toBeLessThan(8);
  });

  it('puts the entry first when a whole log is pasted', () => {
    const only = (id: string, match: string): Fault => ({
      id, stage: 'run', family: [], title: { tr: 'a', en: 'a' }, codes: [match], match: [match], meaning: { tr: 'a', en: 'a' }, fix: [{ tr: 'a', en: 'a' }],
      sources: [{ id: 's', title: 's', url: 'https://example.org', accessed: '2026-12-30' }],
    });
    const list = [only('one', 'panic'), only('two', 'brownout')];
    expect(findFaults(list, 'ets Jul 29\nBrownout detector was triggered\nrst:0xc')[0]?.id).toBe('two');
  });
});

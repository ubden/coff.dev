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

  it('puts the entry first when a whole log is pasted', () => {
    const only = (id: string, match: string): Fault => ({
      id, stage: 'run', family: [], title: { tr: 'a', en: 'a' }, codes: [match], match: [match], meaning: { tr: 'a', en: 'a' }, fix: [{ tr: 'a', en: 'a' }],
      sources: [{ id: 's', title: 's', url: 'https://example.org', accessed: '2026-12-30' }],
    });
    const list = [only('one', 'panic'), only('two', 'brownout')];
    expect(findFaults(list, 'ets Jul 29\nBrownout detector was triggered\nrst:0xc')[0]?.id).toBe('two');
  });
});

import { describe, expect, it } from 'vitest';
import { mismatches } from '../src/code/links-check.ts';
import { apply, lesson } from './code-links-place.ts';

describe('the LOAD pin in a program with MD_Parola', () => {
  for (const [id, from, to] of [['running-text-chip-and-dots', 'FC16_HW, 10', 'FC16_HW, 9'], ['led-ticker', 'FC16_HW, 53', 'FC16_HW, 49']] as const) {
    it(`is found and put right in ${id}`, () => {
      const { place, code } = lesson(id);
      const good = code!.en;
      const wrong = good.replace(from, to);
      expect(wrong).not.toBe(good);
      expect(mismatches(good, place)).toEqual([]);
      expect(mismatches(wrong, place).flatMap((m) => m.fixes ?? []).map((f) => apply(wrong, f.edit))).toContain(good);
    });
  }
});

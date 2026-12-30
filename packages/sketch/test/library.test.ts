import { describe, expect, it } from 'vitest';
import type { Library, Machine, Ref } from '../src/index.ts';
import { plain } from './plain.ts';

/** A library that uses everything a library can bring. */
const DAYS: Library = {
  code: 'struct Place { float x; float y; }; struct Report { int id; Place at; }; int twice(int n) { return 2 * n; }',
  classes: {
    Day: {
      make: { '(int number = 1)': (_m: Machine, n: number) => ({ n }) },
      methods: {
        'int number()': (_m: Machine, d: { n: number }) => d.n,
        'Day operator+(int days)': (_m: Machine, d: { n: number }, more: number) => ({ n: d.n + more }),
        'bool operator<(Day other)': (_m: Machine, d: { n: number }, o: { n: number }) => Number(d.n < o.n),
        'bool read(Report* to)': (_m: Machine, d: { n: number }, to: Ref) => ((to.at[to.i] = [d.n, [1.5, 2.5]]), 1),
      },
      fields: { 'int n': (d: { n: number }) => d.n, 'Report last': (d: { n: number }) => [d.n, [0.5, 0.25]] },
    },
  },
};

describe('what a library can bring', () => {
  const run = (body: string) => plain(`#include "Days.h"\nvoid setup() { Serial.begin(9600); ${body} }\nvoid loop() {}`, { libraries: { 'Days.h': DAYS } }).out;
  it('structs and functions in C++', () => expect(run('Report r; Day d(4); d.read(&r); Serial.print(r.id + r.at.y); Serial.print(" "); Serial.print(twice(21));')).toBe('6.50 42'));
  it('fields that are read without brackets', () => expect(run('Day d(4); Day* p = &d; Serial.print(d.n + p->n); Serial.print(d.last.at.y);')).toBe('80.25'));
  it('operators', () => expect(run('Day d(4); Day e = d + 3; Serial.print(e.number()); if (d < e) Serial.print(" later"); Serial.print((e + 1).n);')).toBe('7 later8'));
  it('fields that cannot be set', () => expect(() => run('Day d; d.n = 3;')).toThrow());
});

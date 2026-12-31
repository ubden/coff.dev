import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { readAll } from '../src/kept.ts';

const folder = mkdtempSync(join(tmpdir(), 'coff-kept-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
const kept = join(folder, 'cache/all.json');
const [a, b] = ['a', 'b'].map((n) => join(folder, `${n}.json`)) as [string, string];
const all = (...paths: string[]) => readAll(paths, folder, kept);

it('reads a file again only when it changed', () => {
  writeFileSync(a, '{"n":1}');
  writeFileSync(b, '{"n":2}');
  utimesSync(a, 1000, 1000);
  expect(all(a, b)).toEqual([{ n: 1 }, { n: 2 }]);
  // The same time and the same size: nobody looks into it.
  writeFileSync(a, '{"n":7}');
  utimesSync(a, 1000, 1000);
  expect(all(a, b)).toEqual([{ n: 1 }, { n: 2 }]);
  utimesSync(a, 2000, 2000);
  expect(all(a, b)).toEqual([{ n: 7 }, { n: 2 }]);
  // One that is gone is forgotten.
  expect(all(b)).toEqual([{ n: 2 }]);
  expect(Object.keys((JSON.parse(readFileSync(kept, 'utf8')) as { files: object }).files)).toEqual([b]);
  expect(readdirSync(join(folder, 'cache'))).toEqual(['all.json']);
});

it('works with a broken copy, with that of another folder and without a place for one', () => {
  for (const text of ['', '{"root":', 'null', '[]', JSON.stringify({ root: folder, files: null }), JSON.stringify({ root: 'elsewhere', files: { [b]: ['', { n: 9 }] } })]) {
    writeFileSync(kept, text);
    expect(all(b)).toEqual([{ n: 2 }]);
  }
  const taken = join(folder, 'taken');
  mkdirSync(taken);
  writeFileSync(join(taken, 'x'), '');
  expect(readAll([b], folder, taken)).toEqual([{ n: 2 }]);
  expect(readdirSync(folder).sort()).toEqual(['a.json', 'b.json', 'cache', 'taken']);
});

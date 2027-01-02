import { existsSync, globSync, readFileSync } from 'node:fs';
import type { Item } from '@coff/catalog';
import { missingOn } from '@coff/sketch';
import { describe, expect, it } from 'vitest';
import { picture, table } from '../compare.ts';

const read = (file: string) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
const items = [...globSync('boards/*/*/board.json'), ...globSync('parts/*/*/part.json')];
const parts = items.filter((f) => f.endsWith('part.json'));
const works = parts.flatMap((f) => (JSON.parse(readFileSync(f, 'utf8')) as Item).works?.as ?? []);
const count = {
  boards: items.length - parts.length,
  parts: parts.length,
  partly: items.filter((f) => f.endsWith('board.json') && missingOn(JSON.parse(readFileSync(f, 'utf8')) as Item).length).length,
  works: works.length,
  ways: new Set(works).size,
  named: parts.filter((f) => !/^parts[\\/]generic[\\/]/.test(f)).length,
  lessons: globSync('content/lessons/*.json').length,
  kits: globSync('content/kits/*.json').length,
};

describe.each([['README.md', 1, 'en'], ['README.tr.md', 0, 'tr']] as const)('%s', (file, lang, code) => {
  const text = read(file);
  it('tells the numbers of today', () => {
    expect(text).toContain(lang ? `${count.boards} boards and ${count.parts} parts` : `${count.boards} kart ve ${count.parts} parça`);
    expect(text).toContain(lang ? `On ${count.partly} of the ${count.boards} boards` : `${count.boards} kartın ${count.partly} tanesinde`);
    expect(text).toContain(lang ? `${count.works} of the ${count.parts} parts` : `${count.parts} parçanın ${count.works}`);
    expect(text).toContain(lang ? `with ${count.ways} different behaviours. ${count.named} parts` : `${count.ways} ayrı davranış var. ${count.named} parça`);
    expect(text).toContain(lang ? `${count.lessons} examples in ${count.kits} kits` : `${count.kits} kitte ${count.lessons} örnek`);
  });
  it('shows the comparison that tools/compare.ts draws', () => {
    expect(text).toContain(table(lang));
    for (const look of ['dark', 'light'] as const) expect(read(`docs/images/compare.${code}.${look}.svg`)).toBe(picture(lang, look));
  });
  it('has no link that leads nowhere', () => {
    const local = [...text.matchAll(/(?:\]\(|src="|srcset=")([^)"#\s]+)/g)].map((m) => m[1]!).filter((u) => !/^https?:/.test(u));
    expect(local.length).toBeGreaterThan(10);
    for (const u of local) expect(existsSync(u), u).toBe(true);
  });
});

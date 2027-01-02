import { read, sites, type Tree } from '@coff/tiles';
import { expect, it } from 'vitest';
import { atOf, nextRow, placeFor, plainBlank, pockets, pulledWith, rowPlaces, rowsOf, runOf, settle, spotOf, standOf, tilesOfRun, walk, type Sheet, type Way } from '../src/tiles/walk.ts';

const TEXT = `int count = 0;

void setup() {
}

void loop() {
  digitalWrite(13, HIGH);
  delay(500);
  if (count > 3) {
    count = 0;
  } else {
  }
  Serial.println("Hello");
}
`;
const sheetOf = (text: string): Sheet => {
  const tree = read(text, 'arduino');
  return { id: 'p', tree, tiles: tree.top.tiles };
};
const sheet = sheetOf(TEXT);
const { tree } = sheet;
const kindAt = (t: Tree, spot: string) => sites(t).get(atOf(spot).tile)?.tile.kind;

it('writes a place as a word and reads it back', () => {
  for (const at of [{ sheet: 'p', tile: '4.2' }, { sheet: 'a1', tile: '4.2:test', field: 'is' }, { sheet: 'p', tile: '4.0:with.1' }, { sheet: 'p', tile: '4.2/0', hollow: true as const }, { sheet: 'p', tile: '2', field: 'with.3' }]) expect(atOf(spotOf(at))).toEqual(at);
});

it('goes through the blocks with the arrows, as the eye does', () => {
  const rows = rowsOf(sheet, 'en');
  const go = (from: string | undefined, ...ways: Way[]) => ways.reduce<string | undefined>((at, way) => walk(rows, at, way), from);
  expect(go(undefined, 'down')).toBe('p|0');
  // setup() has nothing in it: there is a place to put something.
  expect(go('p|0', 'down', 'down')).toBe('p|1>');
  expect(go('p|1>', 'left')).toBe('p|1');
  expect(go('p|1>', 'down', 'down')).toBe('p|2.0');
  // The sentence of the block: pin, then level.
  expect(go('p|2.0', 'right')).toBe('p|2.0:pin');
  expect(go('p|2.0', 'right', 'right')).toBe('p|2.0~level');
  expect(go('p|2.0', 'right', 'right', 'right')).toBeUndefined();
  expect(go('p|2.0', 'right', 'left')).toBe('p|2.0');
  // Into the question of an if, down to the single number in it.
  expect(go('p|2.2', 'right')).toBe('p|2.2:test');
  expect(kindAt(tree, go('p|2.2', 'right', 'right')!)).toBe('name');
  expect(go('p|2.2', 'right', 'right', 'right')).toBe('p|2.2:test~is');
  expect(go('p|2.2', 'right', 'right', 'right', 'up')).toBe('p|2.2');
  // The else, and the empty place in it.
  expect(go('p|2.2.0', 'down', 'down', 'down')).toBe('p|2.3');
  expect(go('p|2.2.0', 'left')).toBe('p|2.2');
  expect(go('p|2.2/0', 'left')).toBe('p|2.2');
  expect([go('p|2.1', 'first'), go('p|2.1', 'last'), go('p|2.3', 'down'), go('p|0', 'up'), go('p|0', 'left')]).toEqual(['p|0', 'p|2.3', undefined, undefined, undefined]);
});

it('does not walk into a folded block', () => {
  const rows = rowsOf(sheet, 'en', new Set(['p|2.2']));
  expect(walk(rows, 'p|2.2', 'down')).toBe('p|2.3');
});

it('asks for the blanks in the order of the language', () => {
  const s = sheetOf('void loop() {\n  Serial.print(1);\n  servo.write(map(analogRead(A0), 0, 1023, 0, 180));\n}\n');
  for (const lang of ['tr', 'en'] as const) for (const row of rowsOf(s, lang)) expect(new Set(row).size).toBe(row.length);
});

it('a number is one place, a comparison is a block with blanks', () => {
  const at = (id: string) => plainBlank(tree, sites(tree).get(id)!.tile);
  expect(at('2.0:pin')).toBe('number');
  expect(at(Object.values(sites(tree).get('2.3')!.tile.fields)[0]!.tile!.id)).toBe('text');
  expect(at('2.2:test')).toBeUndefined();
  expect(at('2.0')).toBeUndefined();
});

it('keeps its place when something went', () => {
  const less = sheetOf(TEXT.replace('  Serial.println("Hello");\n', '').replace('  delay(500);\n', ''));
  expect(settle([less], 'p|2.3')).toBe('p|2.1');
  expect(settle([less], 'p|2.0~level')).toBe('p|2.0~level');
  expect(settle([less], 'p|2.1/0>')).toBe('p|2.1/0>');
  // Not empty any more.
  expect(settle([sheetOf(TEXT.replace('setup() {\n', 'setup() {\n  delay(1);\n'))], 'p|1>')).toBe('p|1');
  expect(settle([less], 'a3|0')).toBeUndefined();
  expect(settle([sheetOf('')], 'p|2.3')).toBeUndefined();
});

it('says where a block stands', () => {
  const tile = (id: string) => sites(tree).get(id)!.tile;
  expect(standOf(sheet, tile('2.1'), 'en')).toEqual({ around: 'Then again and again', number: 2, of: 4 });
  expect(standOf(sheet, tile('2.2/0'), 'en')).toMatchObject({ number: 1, of: 1 });
  expect(standOf(sheet, tile('0'), 'en')).toEqual({ number: 1, of: 3 });
  expect(standOf(sheet, tile('2.1:ms'), 'en')).toMatchObject({ isValue: true, around: 'wait 500 ms' });
});

it('marks several blocks, and takes along what stands below', () => {
  expect(runOf(tree, '2.1', 2)).toEqual({ first: '2.1', count: 3 });
  expect(runOf(tree, '2.1', -1)).toEqual({ first: '2.0', count: 2 });
  expect(runOf(tree, '2.1', 20)).toEqual({ first: '2.1', count: 3 });
  expect(tilesOfRun(tree, { first: '2.1', count: 2 }).map((t) => t.kind)).toEqual(['wait', 'if']);
  expect(pulledWith(tree, '2.1')).toBe(3);
  expect(pulledWith(tree, '2')).toBe(1);
  // A variable at the top never takes the functions along.
  expect(pulledWith(tree, '0')).toBe(1);
});

it('offers only lines where a block may go', () => {
  const rows = rowPlaces(sheet, 'delay(1);', 'line').map((r) => `${r.into}@${r.at}`);
  expect(rows).toEqual(['1@0', '2@0', '2@1', '2@2', '2.2@0', '2.2@1', '2.2/0@0', '2@3', '2@4']);
  // Not where it stands already, and not into itself.
  const own = rowPlaces(sheet, 'if (count > 3) {\n  count = 0;\n}', 'mouth', { first: '2.2', count: 1 }).map((r) => `${r.into}@${r.at}`);
  expect(own).toEqual(['1@0', '2@0', '2@1', '2@4']);
  expect(rowPlaces(sheet, 'void x() {\n}', 'event').map((r) => r.into)).toEqual(['', '', '', '']);
  expect(rowPlaces(sheet, 'else if (true) {\n}', 'arm').map((r) => `${r.into}@${r.at}`)).toEqual(['2.2@0', '2.2@1']);
});

it('moves a block with the keys through every place, also into and out of others', () => {
  const next = (id: string, way: -1 | 1, count = 1) => nextRow(sheet, { first: id, count }, 'delay(500);', 'line', way);
  expect(next('2.1', 1)).toEqual({ into: '2.2', at: 0 });
  expect(next('2.1', -1)).toEqual({ into: '2', at: 0 });
  expect(next('2.0', -1)).toEqual({ into: '1', at: 0 });
  expect(next('2.3', -1)).toEqual({ into: '2.2/0', at: 0 });
  expect(next('2.3', 1)).toBeUndefined();
  expect(next('2.2.0', -1)).toEqual({ into: '2', at: 2 });
  expect(next('2.2.0', 1)).toEqual({ into: '2.2/0', at: 0 });
  expect(next('2.0', 1, 2)).toEqual({ into: '2.2', at: 0 });
});

it('opens only the blanks that take a value', () => {
  const words = (gives: Parameters<typeof pockets>[1], own?: string) => pockets(sheet, gives, own).map((p) => `${p.tile}:${p.field}`);
  expect(words('text').some((w) => w.startsWith('2.3:'))).toBe(true);
  expect(words('text')).not.toContain('2.1:ms');
  expect(words('text')).not.toContain('2.0:pin');
  expect(words('text')).not.toContain('2.2:test');
  expect(words('number')).toContain('2.1:ms');
  expect(words('truth')).toContain('2.2:test');
  expect(words('number', '2.2:test')).not.toContain('2.2:test:a');
});

it('finds the place for a new block from what is chosen', () => {
  const line = (spot?: string, below = false) => placeFor(sheet, spot === undefined ? undefined : atOf(spot), 'delay(1);', 'line', undefined, below);
  // Nothing chosen: into the part that repeats.
  expect(line()).toEqual({ into: '2', at: 4 });
  expect(line('p|2.0')).toEqual({ into: '2', at: 1 });
  expect(line('p|2.0:pin')).toEqual({ into: '2', at: 1 });
  expect(line('p|1')).toEqual({ into: '1', at: 0 });
  expect(line('p|1>')).toEqual({ into: '1', at: 0 });
  expect(line('p|2.2')).toEqual({ into: '2.2', at: 1 });
  expect(line('p|2.2', true)).toEqual({ into: '2', at: 3 });
  // A variable at the top does not take a command below it.
  expect(line('p|0')).toEqual({ into: '2', at: 4 });
  expect(placeFor(sheet, atOf('p|2.0'), 'void x() {\n}', 'event')).toEqual({ into: '', at: 3 });
  expect(placeFor(sheet, atOf('p|2.2.0'), 'else if (true) {\n}', 'arm')).toEqual({ into: '2.2', at: 1 });
  expect(placeFor(sheet, atOf('p|2.0'), 'else {\n}', 'arm')).toBeUndefined();
  const value = (spot: string, gives: Parameters<typeof placeFor>[4]) => placeFor(sheet, atOf(spot), '1', 'value', gives);
  expect(value('p|2.1:ms', 'number')).toEqual({ tile: '2.1', field: 'ms' });
  expect(value('p|2.1', 'number')).toEqual({ tile: '2.1', field: 'ms' });
  expect(value('p|2.1:ms', 'text')).toBeUndefined();
  expect(value('p|1', 'number')).toBeUndefined();
});

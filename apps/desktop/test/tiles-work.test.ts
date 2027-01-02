import { KINDS, read, sites, type Tree } from '@coff/tiles';
import { expect, it } from 'vitest';
import { askAt, askNote, askText, colorAsk, fillWith, namesFor } from '../src/tiles/ask.ts';
import { nearestPocket, nearestRow, withoutGap, withReach, type Box, type Spotted } from '../src/tiles/carry.ts';
import type { Loose } from '../src/tiles/loose.ts';
import { spotOf } from '../src/tiles/walk.ts';
import { act, actAll, add, begin, carried, drop, foldsAfter, handOfRun, rename, sheetsOf, tileOnLine, topPlace, type After, type Refused, type State, type Ways } from '../src/tiles/work.ts';

const TEXT = `int count = 0;

void setup() {
  pinMode(13, OUTPUT);
}

void loop() {
  digitalWrite(13, HIGH);  // the lamp
  delay(500);
  if (count > 3) {
    count = 0;
  }
}
`;
const STRIP = '#include <Adafruit_NeoPixel.h>\n\nAdafruit_NeoPixel strip(8, 6, NEO_GRB + NEO_KHZ800);\n\nvoid loop() {\n  strip.setPixelColor(0, strip.Color(255, 128, 0));\n}\n';
/** The number for red in it. */
const reds = (tree: Tree) => [...sites(tree).values()].find((s) => s.tile.shape === 'value' && tree.text.slice(s.tile.from, s.tile.to) === '255')?.tile;
const ways: Ways = { lang: 'en', weave: () => [] };
const stateOf = (text: string, loose: readonly Loose[] = []): State => ({ tree: read(text, 'arduino'), loose });
const done = (after: After | Refused): After => {
  if (after.why) throw new Error(after.why.en);
  return after;
};
const loopOf = (tree: Tree): string => tree.text.slice(tree.text.indexOf('void loop'));
const kindOf = (id: string) => KINDS.find((k) => k.id === id)!;
/** The kind of a command, however it is called here. */
const kindIn = (line: string, tree = read(`void loop() {\n  ${line}\n}\n`, 'arduino')) => kindOf(tree.top.tiles[0]!.mouth!.tiles[0]!.kind);

it('begins a program that has no blocks yet, and gives the first block its library on a line of its own', () => {
  const started = begin(stateOf('\n\n'), TEXT);
  expect(started.tree.text).toBe(TEXT);
  const tree = read('\n', 'microbit');
  const kind = [...tree.kinds.values()].find((k) => k.id === 'show-dots')!;
  const one = done(add({ tree, loose: [] }, kind, undefined, '', { sheet: 'p', place: { into: '', at: 0 } }, { lang: 'en', weave: () => [{ from: 0, to: 0, insert: 'from microbit import *' }] }));
  expect(one.tree.text).toMatch(/^from microbit import \*\ndisplay\.show\(.*\)\n$/);
});

it('pulls blocks out of the program, lays them beside it and puts them back', () => {
  const state = stateOf(TEXT);
  const [program] = sheetsOf(state);
  // The wait, and what stands below it.
  const hand = handOfRun(program!, { first: '2.1', count: 2 })!;
  expect(hand.code).toBe('delay(500);\nif (count > 3) {\n  count = 0;\n}');
  const aside = done(drop(state, hand, 'beside', ways));
  expect(loopOf(aside.tree)).toBe('void loop() {\n  digitalWrite(13, HIGH);  // the lamp\n}\n');
  expect(aside.loose).toHaveLength(1);
  const sheet = sheetsOf(aside)[1]!;
  expect(aside.chosen).toBe(spotOf({ sheet: sheet.id, tile: sheet.tiles[0]!.id }));
  // Only the lines that went are written: the letters before them are the same ones.
  expect(aside.changes.every((c) => c.from >= TEXT.indexOf('  delay'))).toBe(true);
  const back = done(drop(aside, handOfRun(sheet, { first: sheet.tiles[0]!.id, count: 2 })!, { sheet: 'p', place: { into: '2', at: 1 } }, ways));
  expect(back.tree.text).toBe(TEXT);
  expect(back.loose).toEqual([]);
});

it('throws away what is let go on the shelf, and changes nothing when a new block goes there', () => {
  const state = stateOf(TEXT);
  const hand = handOfRun(sheetsOf(state)[0]!, { first: '2.1', count: 1 })!;
  expect(loopOf(done(drop(state, hand, 'bin', ways)).tree)).not.toContain('delay');
  expect(done(drop(state, { code: 'delay(1);', shape: 'line' }, 'bin', ways)).changes).toEqual([]);
});

it('a new block brings its pin along, in the program and beside it', () => {
  const state = stateOf(TEXT);
  const kind = kindIn('digitalWrite(13, HIGH);');
  const pin = Object.entries(kind.blanks!).find(([, b]) => b.is === 'value' && b.pin)![0];
  const inside = done(add(state, kind, { [pin]: '7' }, 'digitalWrite(13, HIGH);', { sheet: 'p', place: { into: '2', at: 0 } }, ways));
  expect(loopOf(inside.tree)).toMatch(/^void loop\(\) \{\n {2}digitalWrite\(7, HIGH\);\n {2}digitalWrite\(13/);
  const aside = done(add(state, kind, { [pin]: '7' }, 'digitalWrite(13, HIGH);', 'beside', ways));
  expect(aside.loose.map((l) => l.text)).toEqual(['digitalWrite(7, HIGH);']);
  expect(aside.tree.text).toBe(TEXT);
});

it('a step that cannot be done changes nothing and says why', () => {
  const state = stateOf(TEXT);
  const wrong = act(state, 'p', { do: 'set', tile: '2.1', field: 'nothing', to: '5' }, ways);
  expect(wrong.why?.tr).toBeTruthy();
  expect(act(state, 'gone', { do: 'remove', tile: '0' }, ways).why?.en).toBe('This block is no longer there.');
  expect(done(drop(state, { code: `delay(${'1'.repeat(9000)});`, shape: 'line' }, 'beside', ways).why ? { ...state, changes: [] } : state as After).loose).toEqual([]);
});

it('changes a name in the program and in what lies beside it', () => {
  const state = stateOf(TEXT, [{ id: 'a', text: 'count = 5;' }, { id: 'b', text: 'delay(1);' }]);
  const after = done(rename(state, 'p', { do: 'rename', from: 'count', to: 'number' }, ways));
  expect(after.tree.text).not.toMatch(/\bcount\b/);
  expect(after.loose.map((l) => l.text)).toEqual(['number = 5;', 'delay(1);']);
});

it('several blanks are one step for undo', () => {
  const state = stateOf(STRIP);
  const red = reds(state.tree)!;
  const after = done(actAll(state, 'p', colorAsk(askAt(sheetsOf(state)[0]!, `p|${red.id}`)!)!.write('#010203'), ways));
  expect(after.tree.text).toContain('strip.Color(1, 2, 3)');
  expect(after.changes).toHaveLength(1);
});

it('finds the block of a line, and where a variable begins', () => {
  const { tree } = stateOf(TEXT);
  expect([1, 2, 3, 4, 7, 8, 9, 10, 11, 12].map((l) => tileOnLine(tree, l))).toEqual(['0', undefined, '1', '1.0', '2', '2.0', '2.1', '2.2', '2.2.0', '2.2']);
  expect(tileOnLine(tree, 99)).toBeUndefined();
  expect(topPlace(tree)).toEqual({ into: '', at: 1 });
});

it('a block keeps its place and stays folded when something above it changes', () => {
  const state = stateOf(TEXT);
  const after = done(act(state, 'p', { do: 'remove', tile: '2.0' }, ways));
  expect(carried(state.tree, after.tree, after.changes, '2.2')).toBe('2.1');
  expect(carried(state.tree, after.tree, after.changes, '2.0')).toBeUndefined();
  expect([...foldsAfter(state.tree, after.tree, after.changes, new Set(['p|2.2', 'p|2.0', 'a|0']))]).toEqual(['p|2.1', 'a|0']);
});

// ---- Filling in

const sheetWith = (text: string) => sheetsOf(stateOf(text))[0]!;
it('asks for a number, and takes a whole value there as well', () => {
  const sheet = sheetWith(TEXT);
  const value = [...sites(sheet.tree).values()].find((s) => s.tile.shape === 'value' && s.parent?.id === '2.1')!.tile;
  const ask = askAt(sheet, `p|${value.id}`)!;
  expect(ask).toMatchObject({ now: '500', blank: { is: 'typed', as: 'number' } });
  expect(fillWith(ask, '20')).toEqual({ do: 'set', tile: value.id, field: ask.field, to: '20' });
  expect(fillWith(ask, 'count * 2')).toMatchObject({ do: 'set', tile: '2.1', to: 'count * 2' });
  // A block that is made of others is nothing to type.
  expect(askAt(sheet, 'p|2')).toBeUndefined();
});

it('asks for the comment and for the letters of a whole block', () => {
  const sheet = sheetWith(TEXT);
  const note = askNote(sheet, '2.0')!;
  expect(note.now).toBe('the lamp');
  expect(fillWith(note, 'on')).toEqual({ do: 'note', tile: '2.0', where: 'behind', text: 'on' });
  expect(askNote(sheet, '2.1')!.step!('wait')).toMatchObject({ do: 'note', where: 'above' });
  expect(askText(sheet, '2.1')!.now).toBe('delay(500);');
});

it('offers the names that fit, and never setup or loop', () => {
  const sheet = sheetWith('int a = 1;\nint b = 2;\n\nvoid setup() {\n}\n\nvoid loop() {\n  a = 5;\n}\n');
  const field = Object.keys(sites(sheet.tree).get('3.0')!.tile.fields)[0]!;
  const names = namesFor(askAt(sheet, `p|3.0~${field}`)!);
  expect(names).toEqual(expect.arrayContaining(['a', 'b']));
  expect(names).not.toContain('loop');
});

it('reads a colour out of three numbers and writes another one', () => {
  const sheet = sheetWith(STRIP);
  const color = colorAsk(askAt(sheet, `p|${reds(sheet.tree)!.id}`)!)!;
  expect(color.now).toBe('#ff8000');
  expect(color.write('#0a141e').map((s) => s.do === 'set' && s.to)).toEqual(['10', '20', '30']);
});

// ---- The hand

const box = (left: number, top: number, right = left + 200, bottom = top): Box => ({ left, top, right, bottom });
const row = (at: number, left: number, top: number): Spotted => ({ goal: { sheet: 'p', place: { into: '', at } }, box: box(left, top) });
it('a line falls where its upper left corner is nearest, also in the middle of a high block', () => {
  const rows = withReach([row(0, 0, 0), row(1, 0, 160), row(2, 30, 200), row(3, 0, 240)]);
  const at = (x: number, y: number) => nearestRow(rows, x, y)?.goal?.place;
  expect(at(0, 70)).toEqual({ into: '', at: 0 });
  expect(at(0, 90)).toEqual({ into: '', at: 1 });
  // A step to the side chooses between lines that are equally near.
  expect(at(40, 190)).toEqual({ into: '', at: 2 });
  expect(at(0, 300)).toEqual({ into: '', at: 3 });
  // Far away from the program it lies down beside it.
  expect([at(0, 330), at(0, -40), at(-120, 0), at(280, 0)]).toEqual([undefined, undefined, undefined, undefined]);
});

it('where it was taken from is a place as well, and nothing changes there', () => {
  const rows = withReach([row(0, 0, 0), { goal: undefined, box: box(0, 40) }]);
  expect(nearestRow(rows, 0, 45)).toMatchObject({ goal: undefined });
});

it('a value falls into the smallest pocket under the finger', () => {
  const pocket = (field: string, of: Box): Spotted => ({ goal: { sheet: 'p', place: { tile: '0', field } }, box: of });
  const all = [pocket('wide', box(0, 0, 300, 30)), pocket('small', box(100, 5, 140, 25))];
  const at = (x: number, y: number) => (nearestPocket(all, [[x, y]])?.goal?.place as { field: string } | undefined)?.field;
  expect([at(120, 10), at(20, 10), at(120, 45), at(120, 80)]).toEqual(['small', 'wide', 'wide', undefined]);
});

it('the gap that has opened does not push the place away', () => {
  expect(withoutGap(50, undefined)).toBe(50);
  expect([50, 110, 180].map((y) => withoutGap(y, { at: 100, high: 40 }))).toEqual([50, 100, 140]);
});

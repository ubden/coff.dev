import { fitPart } from '@coff/project';
import { change, codeOf, offered, read, sample, sites, spoken, tileAt, tileOf, type Kind, type Speech, type Step, type Tree } from '@coff/tiles';
import { expect, it } from 'vitest';
import { partOf, partTiles } from '../src/code/part-tiles.ts';
import { askAt } from '../src/tiles/ask.ts';
import { meantBy, search, shelvesOf } from '../src/tiles/drawers.ts';
import { liveWords, offersFor, placeFor, pockets, spotOf, takes, type Sheet } from '../src/tiles/walk.ts';
import { act, add, carried, changesIn, drop, handOfRun, leftOf, sheetsOf, type After, type Refused, type State, type Ways } from '../src/tiles/work.ts';
import { desk, itemOf } from './code-links-place.ts';

/** What a person meets who builds a first program out of blocks. */

const UNO = 'arduino/uno-r3';
const SCREEN = '#include <Adafruit_SSD1306.h>\n#include <DHT.h>\n\nAdafruit_SSD1306 screen(128, 64, &Wire, -1);\nDHT climate(3, DHT22);\n\nvoid setup() {\n  climate.begin();\n}\n\nvoid loop() {\n  screen.print(42);\n  Serial1.println("Hello");\n  screen.drawPixel(climate.readTemperature(), 2, 1);\n}\n';
const ways: Ways = { lang: 'en', weave: () => [] };
const sheetOf = (text: string, speech: Speech = 'arduino', kinds: readonly Kind[] = []): Sheet => {
  const tree = read(text, speech, kinds);
  return { id: 'p', tree, tiles: tree.top.tiles };
};
const done = (after: After | Refused): After => {
  if (after.why) throw new Error(after.why.en);
  return after;
};
/** The program after a step. */
const after = (tree: Tree, edit: Step): string => {
  const made = change(tree, edit, 'en');
  if (made.why) throw new Error(made.why.en);
  return made.text;
};
const at = (tile: string) => ({ sheet: 'p', tile });

it('writes a measurement on a display, through a serial line and across the lights of a micro:bit', () => {
  const sheet = sheetOf(SCREEN);
  const holes = pockets(sheet, 'number').map((p) => p.now && sheet.tree.text.slice(p.now.from, p.now.to));
  expect(holes).toContain('42');
  expect(holes).toContain('"Hello"');
  expect(after(sheet.tree, { do: 'paste', text: 'climate.readTemperature()', at: { tile: '5.0', field: 'what' } })).toContain('  screen.print(climate.readTemperature());\n');
  const lights = sheetOf('from microbit import *\n\ndisplay.scroll("Hello", delay=80)\ndisplay.scroll("Hello", wait=False)\n', 'microbit');
  expect(pockets(lights, 'number').filter((p) => p.now && lights.tree.text[p.now.from] === '"')).toHaveLength(2);
});

it('writes a number as a text where a display in Python takes only texts, and leaves a text alone', () => {
  const text = 'from machine import Pin, I2C\nimport ssd1306\n\ni2c = I2C(0, sda=Pin(4), scl=Pin(5))\noled = ssd1306.SSD1306_I2C(128, 64, i2c)\ncount = 3\n\noled.text("Hello", 0, 0)\n';
  const { tree } = sheetOf(text, 'python');
  const line = tree.top.tiles.find((t) => t.kind === 'draw-text')!;
  const blank = tree.kinds.get('draw-text')!.blanks!['text']!;
  const put = (code: string) => after(tree, { do: 'paste', text: code, at: { tile: line.id, field: 'text' } });
  expect(takes(blank, 'number', 'python')).toBe(true);
  expect(put('count + 1')).toContain('oled.text(str(count + 1), 0, 0)');
  expect(put('count')).toMatch(/oled\.text\((?:str\(count\)|count), 0, 0\)/);
  expect(put('"Bye"')).toContain('oled.text("Bye", 0, 0)');
  // In C++ every library does it in its own way.
  expect(takes({ is: 'value', of: 'text', first: '""' }, 'number', 'arduino')).toBe(false);
});

it('marks everything that one block of the shelf has brought, and puts the next one below all of it', () => {
  const place = desk(UNO, { it: 'generic/ssd1306-128x64-i2c' }, [['it.SDA', 'board.A4'], ['it.SCL', 'board.A5']]);
  const source = 'void setup() {\n}\n\nvoid loop() {\n}\n';
  const tree = read(source, 'arduino', partTiles(source, place, 'en'));
  const kind = offered(tree).find((k) => k.melts && k.say.en.includes('show the number'))!;
  const loop = tree.top.tiles.at(-1)!.id;
  const shown = sample(tree, kind, 'en')!;
  const code = shown.tile.id ? codeOf(shown.tree, shown.tile.id)! : shown.tree.text.slice(shown.tile.from, shown.tile.to);
  const one = done(add({ tree, loose: [] }, kind, undefined, code, { sheet: 'p', place: { into: loop, at: 0 } }, ways));
  const mouth = one.tree.top.tiles.at(-1)!.mouth!.tiles;
  expect(mouth.length).toBeGreaterThan(3);
  expect(one.count).toBe(mouth.length);
  expect(one.chosen).toBe(spotOf({ sheet: 'p', tile: mouth[0]!.id }));
  expect(placeFor({ id: 'p', tree: one.tree, tiles: one.tree.top.tiles }, at(mouth.at(-1)!.id), 'delay(1);', 'line', undefined, true)).toEqual({ into: loop, at: mouth.length });
  // Beside the program it is the same.
  expect(done(add({ tree, loose: [] }, kind, undefined, code, 'beside', ways)).count).toBe(mouth.length);
});

it('marks a copy and what was pasted, but of blocks that were only pulled somewhere else the first one', () => {
  const state: State = { tree: read('void loop() {\n  delay(1);\n  delay(2);\n  delay(3);\n}\n', 'arduino'), loose: [] };
  const copy = done(act(state, 'p', { do: 'copy', tile: '0.0', count: 2 }, ways));
  expect([copy.count, copy.chosen]).toEqual([2, 'p|0.2']);
  expect(done(act(state, 'p', { do: 'paste', text: 'delay(4);\ndelay(5);\ndelay(6);', at: { into: '0', at: 1 } }, ways)).count).toBe(3);
  expect(done(act(state, 'p', { do: 'insert', kind: 'wait', at: { into: '0', at: 1 } }, ways))).not.toHaveProperty('count');
  const aside = done(drop(state, handOfRun(sheetsOf(state)[0]!, { first: '0.1', count: 2 })!, 'beside', ways));
  expect(aside.loose).toHaveLength(1);
  expect(aside).not.toHaveProperty('count');
});

it('puts a new block in front of a return or a break, where it is done', () => {
  const sheet = sheetOf('long far() {\n  delay(1);\n  return 3;\n}\n\nvoid loop() {\n  switch (far()) {\n    case 1:\n      delay(2);\n      break;\n  }\n  return;\n}\n');
  const place = (tile: string) => placeFor(sheet, at(tile), 'delay(9);', 'line');
  expect(place('0')).toEqual({ into: '0', at: 1 });
  expect(place('0.1')).toEqual({ into: '0', at: 1 });
  expect(place('0.0')).toEqual({ into: '0', at: 1 });
  expect(place('1.0/0')).toEqual({ into: '1.0/0', at: 1 });
  expect(placeFor(sheet, undefined, 'delay(9);', 'line')).toEqual({ into: '1', at: 1 });
  // A name that only begins like it is a command as any other.
  expect(placeFor(sheetOf('void loop() {\n  returnHome();\n}\n'), at('0'), 'delay(9);', 'line')).toEqual({ into: '0', at: 1 });
  const python = sheetOf('while True:\n    if x:\n        x = 1\n        continue\n', 'python');
  expect(placeFor(python, at('0.0'), 'pass', 'line')).toEqual({ into: '0.0', at: 1 });
});

it('offers another value for a number, and never for the sign between two values', () => {
  const sheet = sheetOf('int lamps[] = {3, 4};\n\nvoid loop() {\n  if (millis() < 20) {\n    digitalWrite(lamps[1], HIGH);\n  }\n}\n');
  const { tree } = sheet;
  const test = tileOf(tree, '1.0')!.fields['test']!.tile!;
  const sign = Object.entries(test.fields).find(([, f]) => f.text === '<')![0];
  expect(askAt(sheet, spotOf({ sheet: 'p', tile: test.id, field: sign }))).toMatchObject({ now: '<' });
  expect(askAt(sheet, spotOf({ sheet: 'p', tile: test.id, field: sign }))).not.toHaveProperty('around');
  const twenty = [...sites(tree).values()].find(({ tile }) => tile.shape === 'value' && tree.text.slice(tile.from, tile.to) === '20')!.tile;
  expect(askAt(sheet, spotOf({ sheet: 'p', tile: twenty.id }))).toHaveProperty('around');
  // The list in `lamps[1]` is no pin, though the whole of it stands in the blank for one.
  const lamp = [...sites(tree).values()].find(({ tile }) => tile.kind === 'list-item')!.tile;
  for (const [field, { tile }] of Object.entries(lamp.fields)) if (!tile) expect(askAt(sheet, spotOf({ sheet: 'p', tile: lamp.id, field }))).not.toHaveProperty('around');
});

it('offers no answers to questions for a number, though one can be pulled there', () => {
  const number = { is: 'value', of: 'number', first: '0' } as const;
  expect(offersFor(number, 'truth', 'arduino')).toBe(false);
  expect(takes(number, 'truth', 'arduino')).toBe(true);
  expect(offersFor(number, 'number', 'arduino')).toBe(true);
  expect(offersFor({ ...number, of: 'truth' }, 'truth', 'arduino')).toBe(true);
});

it('names the sensor that is made ready, not the word for it in the program', () => {
  const { wiring } = fitPart(itemOf('generic/dht22-module'), itemOf(UNO));
  const place = desk(UNO, { it: 'generic/dht22-module' }, wiring.map(([own, pin]): [string, string] => [`it.${own}`, `board.${pin}`]));
  const source = SCREEN.replace('climate(3', `climate(${wiring.map(([, pin]) => /^D?(\d+)$/.exec(pin)?.[1]).find(Boolean)}`);
  const tree = read(source, 'arduino', partTiles(source, place, 'tr'));
  const begin = [...sites(tree).values()].find(({ tile }) => tree.text.slice(tile.from, tile.to) === 'climate.begin();')!.tile;
  expect(spoken(tree, begin, 'tr')).toBe('Nem ve sıcaklık modülü hazırlansın');
  expect(offered(tree).some((k) => k.stands === 'part-ready')).toBe(false);
});

it('sets the word in a blank that the block was found by', () => {
  const { tree } = sheetOf('void loop() {\n}\n');
  const kinds = offered(tree);
  const found = (query: string, lang: 'tr' | 'en' = 'tr') => {
    const kind = search(kinds, query)[0]!;
    const shown = sample(tree, kind, lang, meantBy(kind, query, 'arduino', lang))!;
    return shown.tree.text.slice(shown.tile.from, shown.tile.to);
  };
  expect(found('küçük')).toBe('0 < 0');
  expect(found('KUCUK')).toBe('0 < 0');
  expect(found('more than', 'en')).toBe('0 > 0');
  // Words of the sentence itself change nothing, and neither do those of the program.
  expect(found('bekle')).toBe('delay(1000);');
  expect(found('delay')).toBe('delay(1000);');
  for (const kind of kinds) expect(meantBy(kind, kind.say.tr.replace(/\{\w+\}/g, ' '), 'arduino', 'tr'), kind.id).toEqual({});
});

it('stays where the person is when an undo takes lines away in two places', () => {
  const without = 'void setup() {\n}\n\nvoid loop() {\n  delay(5);\n}\n\nint far() {\n  return 3;\n}\n';
  const full = `const int BUZZER_PIN = 2;\n\n${without.replace('  delay(5);\n', '  delay(5);\n  tone(BUZZER_PIN, 440);\n')}`;
  const [before, after] = [read(full, 'arduino'), read(without, 'arduino')];
  const changes = changesIn(full, without);
  expect(changes).toHaveLength(2);
  const made = (text: string, all: typeof changes) => all.toReversed().reduce((s, c) => s.slice(0, c.from) + c.insert + s.slice(c.to), text);
  expect(made(full, changes)).toBe(without);
  expect(carried(before, after, changes, '2.1')).toBeUndefined();
  expect(leftOf(before, after, changes, '2.1')).toBe('1.0');
  expect(carried(before, after, changes, '3.0')).toBe('2.0');
  // And the other way round, and a number that became another one.
  const back = changesIn(without, full);
  expect(made(without, back)).toBe(full);
  expect(carried(after, before, back, '1.0')).toBe('2.0');
  const other = without.replace('delay(5)', 'delay(70)').replace('return 3', 'return 4');
  expect(carried(after, read(other, 'arduino'), changesIn(without, other), '1.0:ms')).toBe('1.0:ms');
  expect(changesIn(full, full)).toEqual([]);
  for (const [a, b] of [['', 'x\ny\n'], ['a\nb\nc', 'b\nc\nd'], ['a\na\nb\na\n', 'a\nb\na\na\n'], ['x', ''], ['a\n\nb', 'a\nb\n']] as const) expect(made(a, changesIn(a, b))).toBe(b);
});

it('says what a variable holds, and nothing where it is an object', () => {
  expect(['3', '-0.25', 'True', "'open'", '[1, 2, 3]'].map(liveWords)).toEqual(['3', '-0.25', 'True', "'open'", '[1, 2, 3]']);
  expect(['<gpiozero.LED object on pin GPIO17>', 'Pin(GPIO15, mode=OUT)'].map(liveWords)).toEqual(['', '']);
  expect(liveWords("'a long text in quotes'")).toBe("'a long text …");
});

it('knows the colour of the light that a block belongs to', () => {
  const place = desk(UNO, { it: 'generic/led-5mm' }, [['it.A', 'board.9'], ['it.K', 'board.GND.1']]);
  place.project.items.find((i) => i.uid === 'it')!.props = { color: 'yellow' };
  const source = 'void loop() {\n}\n';
  const { tree } = sheetOf(source, 'arduino', partTiles(source, place, 'tr'));
  const light = offered(tree).map((k) => partOf(k)).find((p) => p?.uid === 'it');
  expect(light).toMatchObject({ name: { tr: 'Sarı LED (kablosu yok)' }, props: { color: 'yellow' } });
});

it('shows the block that is in the way of a step', () => {
  const source = 'int count = 0;\n\nvoid setup() {\n}\n\nvoid loop() {\n  delay(5);\n  if (count > 3) {\n    count = 0;\n  }\n}\n';
  const state: State = { tree: read(source, 'arduino'), loose: [] };
  const no = act(state, 'p', { do: 'remove', tile: '0' }, ways) as Refused;
  expect(no.why.en).toContain('line 8');
  expect(source.slice(no.at)).toMatch(/^count > 3/);
  expect(tileAt(state.tree, no.at!)?.id).toMatch(/^2\.1:/);
  // In a piece beside the program nothing of the program is to blame.
  const beside: State = { tree: read('', 'arduino'), loose: [{ id: 'x1', text: 'int a = 1;\nb(a);' }] };
  const other = act(beside, 'x1', { do: 'remove', tile: sheetsOf(beside)[1]!.tiles[0]!.id }, ways);
  expect('at' in other).toBe(false);
});

it('has words for brackets that stand alone', () => {
  const tree = read('void loop() {\n  {\n    delay(5);\n  }\n}\n', 'arduino');
  const own = tileOf(tree, '0.0')!;
  expect([spoken(tree, own, 'tr'), spoken(tree, own, 'en')]).toEqual(['bunlar bir arada', 'these belong together']);
  expect(after(tree, { do: 'insert', kind: 'wait', at: { into: '0.0', at: 1 } })).toMatch(/^ {2}\{\n {4}delay\(5\);\n {4}delay\(\d+\);\n {2}\}$/m);
  expect(after(tree, { do: 'remove', tile: '0.0' })).toBe('void loop() {\n}\n');
  // A piece missing: every bracket is still a block with a name.
  const odd = read('void setup() {{{\n  delay(\n', 'arduino');
  expect([...sites(odd).values()].every(({ tile }) => spoken(odd, tile, 'tr') !== '')).toBe(true);
});

it('asks a ready piece only once where it belongs', () => {
  let asked = 0;
  const ready: Kind = { id: 'ready:x', group: 'control', shape: 'line', say: { tr: 'x', en: 'x' }, get code() { return asked++, { arduino: 'if (a) {\n}' }; } };
  const first = shelvesOf([ready]);
  expect(first.map((s) => s.id)).toEqual(['if']);
  const before = asked;
  expect(shelvesOf([ready])).toEqual(first);
  expect(asked).toBe(before);
});

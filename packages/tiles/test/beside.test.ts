import { expect, it } from 'vitest';
import { beside, change, goesTo, read, sites } from '../src/index.ts';

const TEXT = `int count = 0;

void setup() {
  Serial.begin(9600);
}

void loop() {
  digitalWrite(13, HIGH);
  delay(500);
  if (count > 3) {
    count = 0;
  }
}
`;
const tree = read(TEXT, 'arduino');
const loop = [...sites(tree).values()].find(({ tile }) => tile.kind === 'loop')!.tile.id;
const done = (step: Parameters<typeof change>[1], from = tree) => {
  const d = change(from, step, 'en');
  if (d.why) throw new Error(d.why.en);
  return d;
};

it('pastes lines, and gives a taken name a number', () => {
  const d = done({ do: 'paste', text: 'int count = 3;\r\nSerial.println(count);', at: { into: loop, at: 0 } });
  expect(d.text).toContain('void loop() {\n  int count2 = 3;\n  Serial.println(count2);\n  digitalWrite(13, HIGH);');
  expect(d.tile).toBe(`${loop}.0`);
  expect(d.changes).toHaveLength(1);
});

it('keeps a name that is only used', () => expect(done({ do: 'paste', text: 'count = count + 1;', at: { into: loop, at: 9 } }).text).toContain('  }\n  count = count + 1;\n}'));

it('pastes a function with its lines below another one', () => {
  const d = done({ do: 'paste', text: 'void help() {\n  count++;\n}', at: { into: '', at: 3 } });
  expect(d.text.endsWith('\n}\n\nvoid help() {\n  count++;\n}\n')).toBe(true);
});

it('pastes a value into a blank, and brings the library of a block along', () => {
  expect(done({ do: 'paste', text: 'count * 100', at: { tile: `${loop}.1`, field: 'ms' } }).text).toContain('delay(count * 100);');
  expect(change(tree, { do: 'paste', text: 'delay(3);', at: { tile: `${loop}.1`, field: 'ms' } }, 'en').why?.en).toContain('Only a value');
});

it('refuses what does not fit and changes nothing', () => {
  for (const [text, into, words] of [['', loop, 'Write the line first'], ['else {\n}', loop, 'only goes below'], ['void x() {\n}', loop, 'outside'], ['delay(3);', '', 'cannot stand on its own'], ['void setup() {\n}', '', 'one setup()'], ['if (count {', loop, 'open']] as const)
    expect(change(tree, { do: 'paste', text, at: { into, at: 0 } }, 'en').why?.en, text).toContain(words);
});

it('reads blocks that are not in the program, and changes them like a program', () => {
  const lines = beside(tree, 'delay(5);\ndigitalWrite(13, LOW);')!;
  expect(lines.tiles.map((t) => t.kind)).toEqual(['wait', 'pin-write']);
  const more = done({ do: 'insert', kind: 'wait', at: { into: '', at: 1 } }, lines.tree);
  expect(more.text).toMatch(/^delay\(5\);\ndelay\(\d+\);\ndigitalWrite\(13, LOW\);$/);
  // The next tree is still no program.
  expect(done({ do: 'move', tile: '0', at: { into: '', at: 3 } }, more.tree).text.endsWith('delay(5);')).toBe(true);
  const value = beside(tree, 'count + 1', true)!;
  expect(value.tiles[0]!.kind).toBe('math');
  expect(value.tree.text.slice(value.before.length, value.tree.text.length - value.after.length)).toBe('count + 1');
  expect(beside(read('', 'pi'), 'x', true)?.tiles.length ?? 0).toBeLessThan(2);
});

it('knows to which lines a block may go', () => {
  const line = goesTo(tree, 'delay(5);', 'line');
  expect([line({ into: '', at: 0 }), line({ into: loop, at: 0 }), line({ into: `${loop}.2`, at: 0 }), line({ into: `${loop}.1`, at: 0 })]).toEqual([false, true, true, false]);
  const event = goesTo(tree, 'void x() {\n}', 'event');
  expect([event({ into: '', at: 0 }), event({ into: loop, at: 0 })]).toEqual([true, false]);
  const variable = goesTo(tree, 'int a = 0;', 'line');
  expect([variable({ into: '', at: 0 }), variable({ into: loop, at: 0 })]).toEqual([true, true]);
  const arm = goesTo(tree, 'else {\n}', 'arm');
  expect([arm({ into: `${loop}.2`, at: 0 }), arm({ into: loop, at: 0 })]).toEqual([true, false]);
  const own = goesTo(tree, 'if (count > 3) {\n  count = 0;\n}', 'mouth', [`${loop}.2`]);
  expect([own({ into: `${loop}.2`, at: 0 }), own({ into: loop, at: 0 })]).toEqual([false, true]);
});

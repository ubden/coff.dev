import { describe, expect, it } from 'vitest';
import { change, codeOf, read, sites, spoken, tileAt, type Kind, type Tile, type Tree } from '../src/index.ts';
import { carriedOut, done, faults, programs } from './lessons.ts';

/** The blocks of a program as an outline: `if [count > 3]`. */
function outline(tree: Tree): string[] {
  const show = (tiles: readonly Tile[], deep: string): string[] => tiles.flatMap((t) => [`${deep}${t.kind}: ${spoken(tree, t, 'en')}`, ...show(t.mouth?.tiles ?? [], `${deep}  `), ...show(t.arms ?? [], deep)]);
  return show(tree.top.tiles, '');
}
const inLoop = (code: string): string[] => outline(read(`void loop() {\n${code}\n}\n`, 'arduino')).slice(1).map((l) => l.slice(2));

describe('reading a program as blocks', () => {
  it('finds the events, the lines and what is in them', () => {
    const tree = read('const int LED = 13;\n\nvoid setup() {\n  pinMode(LED, OUTPUT);\n}\n\nvoid loop() {\n  digitalWrite(LED, HIGH);\n  delay(500);\n}\n', 'arduino');
    expect(outline(tree)).toEqual([
      'constant: LED always stands for 13 (whole number)',
      'setup: Once at the start',
      '  pin-mode: use pin LED as an output',
      'loop: Then again and again',
      '  pin-write: set pin LED on (HIGH)',
      '  wait: wait 500 ms',
    ]);
    const wait = sites(tree).get('2.1')!.tile;
    expect(tree.text.slice(wait.from, wait.to)).toBe('delay(500);');
    expect(wait.fields.ms).toMatchObject({ text: '500', tile: { kind: 'number', id: '2.1:ms' } });
  });

  it('reads if with its arms, and loops in the words of a person', () => {
    expect(inLoop('if (a > 1) b = 2; else if (!c) { } else { d++; }')).toEqual(['if: if a > (more than) 1', '  set: set b to 2', 'else-if: else if not c', 'else: else', '  change: change d by 1']);
    expect(inLoop('for (int i = 0; i < 3; i++) { }')).toEqual(['repeat: repeat 3 times (i counts)']);
    expect(inLoop('for (int i = 5; i <= 50; i += 5) { }')).toEqual(['count-up: count i from 5 up to 50 (with it), in steps of 5']);
    expect(inLoop('for (byte i = 9; i > 0; i--) { }')).toEqual(['count-down: count i down from 9 to 0 (without it), in steps of 1']);
    expect(inLoop('while (true) { }')).toEqual(['forever: repeat forever']);
    expect(inLoop('switch (a) { case 1: b(); break; default: c(); }')).toEqual(['switch: which one is a?', 'case: when it is 1', '  call: run b', '  break: leave this block', 'default: when it is none of them', '  call: run c']);
  });

  it('puts calculations into each other as they are worked out', () => {
    const tree = read('int a = 1 + 2 * (b - 3);', 'arduino');
    const value = sites(tree).get('0:value')!.tile;
    expect(value.fields.op!.text).toBe('+');
    expect(value.fields.b!.tile!.fields.op!.text).toBe('*');
    expect(value.fields.b!.tile!.fields.b).toMatchObject({ text: '(b - 3)', tile: { kind: 'math' } });
  });

  it('keeps each comment with what it is about', () => {
    const tree = read('// My lamp\n\n// The pin\nint led = 13; // blue\n\nvoid loop() { // round\n  // wait\n  // a while\n  delay(5); // ms\n  // the end\n} // done\n', 'arduino');
    const notes = (id: string): unknown => sites(tree).get(id)!.tile.notes?.map((n) => [n.where, n.text]);
    expect(tree.top.tiles.map((t) => t.kind)).toEqual(['note', 'variable-new', 'loop']);
    expect(notes('1')).toEqual([['above', 'The pin'], ['behind', 'blue']]);
    expect(notes('2')).toEqual([['end', 'done'], ['behind', 'round']]);
    expect(notes('2.0')).toEqual([['above', 'wait\na while'], ['behind', 'ms']]);
    expect(sites(tree).get('2.1')!.tile).toMatchObject({ kind: 'note', fields: { words: { text: 'the end' } } });
  });

  it('shows what it does not know as grey blocks with their letters, and goes on behind them', () => {
    const tree = read('template <class T> T twice(T x) { return x + x; }\n\nvoid loop() {\n  asm("nop");\n  delay(1);\n}\n', 'arduino');
    expect(tree.top.tiles.map((t) => t.kind)).toEqual(['raw', 'loop']);
    expect(sites(tree).get('1.0')!.tile).toMatchObject({ kind: 'raw', fields: { code: { text: 'asm("nop");' } } });
    expect(sites(tree).get('1.1')!.tile.kind).toBe('wait');
  });

  it('finds the block around a letter', () => {
    const tree = read('void loop() {\n  delay(a + 500);\n}\n', 'arduino');
    expect(tileAt(tree, tree.text.indexOf('00'))?.id).toBe('0.0:ms:b');
    expect(tileAt(tree, tree.text.indexOf('del'))?.id).toBe('0.0');
  });

  it('takes the kinds of the desk in front of its own', () => {
    const lamp: Kind = { id: 'led1-on', group: 'parts', shape: 'line', say: { tr: 'LED 1 ışığını yak', en: 'switch on LED 1' }, code: { arduino: 'digitalWrite(LED, HIGH);' } };
    const tree = read('void loop() {\n  digitalWrite(LED, HIGH);\n  digitalWrite(13, HIGH);\n}\n', 'arduino', [lamp]);
    expect(tree.top.tiles[0]!.mouth!.tiles.map((t) => t.kind)).toEqual(['led1-on', 'pin-write']);
    // And they stay when something changes.
    const after = done(change(tree, { do: 'remove', tile: '0.1' }, 'en'));
    expect(after.tree.top.tiles[0]!.mouth!.tiles[0]!.kind).toBe('led1-on');
  });

  it('is one grey block where a line means nothing in its language, and that block can go', () => {
    const tree = read('say "hello"\n', 'pi');
    expect(tree.top.tiles.map((t) => t.kind)).toEqual(['raw']);
    expect(change(tree, { do: 'remove', tile: '0' }, 'en').why).toBeUndefined();
  });
});

describe('the programs of the lessons', () => {
  const all = programs();

  it('are read without a letter lost or changed', () => {
    for (const [i, { name, text }] of all.entries()) {
      const tree = read(text, 'arduino');
      expect(faults(tree), name).toEqual([]);
      expect(tree.trouble, name).toBeUndefined();
      // Written back block by block, nothing has to change. A part of them is enough for that.
      if (i % 4 === 0) expect([...sites(tree).keys()].filter((id) => done(change(tree, { do: 'write', tile: id, text: codeOf(tree, id)! }, 'en')).changes.length), name).toEqual([]);
    }
  });

  it('are the same again when a block is copied and the first one taken away', () => {
    for (const { name, text } of all.filter((_, i) => i % 61 === 0)) {
      const tree = read(text, 'arduino');
      for (const [id, { mouth, tile }] of sites(tree)) {
        // Only what has its lines for itself, and makes no name. Two comments below each other are one block.
        const isAlone = /(?:^|\n)[ \t]*$/.test(text.slice(0, tile.outer.from)) && /^[ \t]*(?:\n|$)/.test(text.slice(tile.outer.to));
        if (!mouth || mouth.style === 'top' || mouth.style === 'bare' || !isAlone || tile.kind === 'note' || tree.names.some((n) => n.from >= tile.from && n.to <= tile.to)) continue;
        const two = change(tree, { do: 'copy', tile: id }, 'en');
        if (two.why) continue;
        expect(carriedOut(text, two), `${name} ${id}`).toBe(two.text);
        const one = done(change(two.tree, { do: 'remove', tile: id }, 'en'));
        expect(one.text, `${name} ${id}`).toBe(text);
      }
    }
  });

  it('can be half written: no text makes it fail', () => {
    for (const { name, text } of all.filter((_, i) => i % 97 === 0)) {
      for (let to = 1; to < text.length; to += 1 + (to % 13)) {
        const tree = read(text.slice(0, to), 'arduino');
        expect(faults(tree), `${name} up to ${to}`).toEqual([]);
      }
      for (let at = 3; at < text.length; at += 29) {
        const tree = read(text.slice(0, at) + text.slice(at + 1 + (at % 4)), 'arduino');
        expect(faults(tree), `${name} without ${at}`).toEqual([]);
      }
    }
  });

  it('survives letters without any sense', () => {
    for (const odd of ['', '\n', '}', '{{{', ')(', 'void', 'void loop(', 'if', 'if (', 'else', 'case 1:', '"', '/*', '#', '#include', '$a $b', '...', '\u0000', '= = =', 'for (;;', 'int', 'int x', '{;;;}', 'x = {', '((((((((', 'a ? b', 'switch (a) { b; }', 'do x(); while', 'struct A', 'enum {', 'ş = ğ;'])
      expect(faults(read(odd, 'arduino')), odd).toEqual([]);
    for (const deep of ['('.repeat(3000), 'x = '.repeat(3000), 'if (a) '.repeat(3000), '{'.repeat(3000), '!'.repeat(3000), `x = ${'a + '.repeat(3000)}b;`, `x = ${'f('.repeat(3000)}${')'.repeat(3000)};`, `x = a${'.b()'.repeat(3000)};`, `x = ${'a ? b : '.repeat(3000)}c;`, 'f([]() { '.repeat(300), 'a b([]() { '.repeat(300) + '})'.repeat(300)]) expect(faults(read(deep, 'arduino')), deep.slice(0, 20)).toEqual([]);
  });
});

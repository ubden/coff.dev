import { build, misspelled } from '@coff/sketch';
import { describe, expect, it } from 'vitest';
import { change, read, sites, tileOf, type Done, type Step, type Tree } from '../src/index.ts';
import { carriedOut, done, faults } from './lessons.ts';
import { load } from './python-programs.ts';

/** Python as people write it and as files bring it: several commands in a line, tabs, half a program, and lines that were made to break a reader. */

const GOOD: Record<string, string> = {
  nothing: '',
  'only empty lines': '   \n\n\t\n',
  'only a comment': '# only a note',
  'no end of the last line': 'x = 1',
  'lines of Windows': 'x = 1\r\nwhile True:\r\n    x += 1\r\n    print(x)\r\n',
  tabs: 'x = 1\nwhile True:\n\tif x:\n\t\tprint(1)\n\telse:\n\t\tprint(2)\n',
  'bodies behind the colon': 'x = 1\nif x: print(1); print(2)\nelse: print(3)\nwhile x: x -= 1\n',
  'several commands in a line': 'x = 1; y = 2;\nprint(x); print(y)  # both\n',
  'a function with everything': 'import time\n\n\n@time.now\ndef f(a: int = 3, *b, **c) -> int:\n    """Says\n  what it does\n    """\n    return a\n',
  'lines that go on': 'x = 1 + \\\n    2\nif x and \\\n   x > 1:\n    print(x)\ny = [\n  1,\n    2,  # two\n]\n',
  'a class': 'class A:\n    x = 1\n\n    def __init__(self):\n        self.y = 2\n\n    def go(self): return self.y\n\n\na = A()\nprint(a.go())\n',
  'names and words in Turkish': 'ışık = 1\nçağrı = "şöyle"\nprint(ışık, çağrı)\n',
  'texts of every kind': 'a = 1\nprint(f"{a:>{a}} {\'x\' if a else \'y\'} {{}} {a!r}", r"\\d", b"\\x00", \'\'\'one\n  # no comment\n\'\'\', "\\"")\n',
  'else of a loop': 'for i in range(3):\n    print(i)\nelse:\n    print("end")\n',
  'every arm of try': 'try:\n    x = 1\nexcept (ValueError, OSError) as e:\n    print(e)\nexcept:\n    pass\nelse:\n    print(1)\nfinally:\n    print(2)\n',
  'a comment in an empty body': 'def f():\n    # only a note\n    pass  # nothing yet\n\n\nf()\n',
  'values that make names': 'f = lambda a, b=2: a + b\nif (n := 3) > 2: print(n)\na, *b = [1, 2, 3]\nx = y = 3\nprint(*b, 1 < x <= 3 != 5)\n',
  'a name from outside': 'n = 0\n\n\ndef f():\n    global n\n    n += 1\n\n\nf()\n',
  'a function in a function': 'def a():\n    def b():\n        return 1\n    return b\n\n\nprint(a()())\n',
  'functions that wait': 'import asyncio\n\n\nasync def main():\n    await asyncio.sleep(1)\n    print(1)\n\n\nasyncio.run(main())\n',
  'words of our own language as names': '__proto__ = 1\nconstructor = 2\nprint(constructor, __proto__)\n',
  'many bodies in each other': `x = 1\n${Array.from({ length: 60 }, (_, i) => `${' '.repeat(i)}if x:`).join('\n')}\n${' '.repeat(60)}print(1)\n`,
};
const BROKEN: Record<string, string> = {
  'a text without an end': 'print("hello)\nx = 1\n',
  'a long text without an end': 'x = """abc\nprint(1)\n',
  'a bracket without an end': 'x = (1 + 2\ny = 3\nprint(y)\n',
  'a bracket too many': 'x = 1)\ny = 2\n',
  'a body that is not pushed in': 'if x:\nprint(1)\n  y = 2\n    z = 3\n',
  'a body that comes back halfway': 'if x:\n        a = 1\n    b = 2\nc = 3\n',
  'half a word': 'if',
  'else alone': 'else:\n    x = 1\n',
  'letters that mean nothing': 'x = $a\n@\n.\n\0\n:\n',
  'four thousand brackets': `x = ${'('.repeat(4000)}1${')'.repeat(4000)}\n`,
  'four thousand lists': `x = ${'['.repeat(4000)}${']'.repeat(4000)}\n`,
  'five thousand signs': `x = ${'1 + '.repeat(5000)}1\ny = ${'-'.repeat(5000)}1\nz = ${'not '.repeat(5000)}1\n`,
  'five thousand calls': `x = f${'()'.repeat(5000)}\ny = a${'.b'.repeat(5000)}\nz = ${'1 if a else '.repeat(3000)}2\n`,
};

/** A command in front of and behind everything in each body, and each block away, twice and with a comment. */
function steps(tree: Tree): Step[] {
  const some = [...sites(tree).values()].filter((s) => s.tile.shape !== 'value').slice(0, 40);
  const bodies = [{ into: '', body: tree.top }, ...some.flatMap(({ tile }) => (tile.mouth ? [{ into: tile.id, body: tile.mouth }] : []))];
  return [
    ...bodies.flatMap(({ into, body }) => [0, body.tiles.length].map((at): Step => ({ do: 'insert', kind: 'serial-print', at: { into, at } }))),
    ...some.flatMap(({ tile: { id } }): Step[] => [{ do: 'remove', tile: id }, { do: 'copy', tile: id }, { do: 'note', tile: id, where: 'above', text: 'hey' }, { do: 'note', tile: id, where: 'behind', text: 'hey' }]),
  ];
}
function tryAll(text: string): { tree: Tree; results: [Step, Done][]; refused: number } {
  const tree = read(text, 'pi');
  expect(faults(tree)).toEqual([]);
  let refused = 0;
  const results: [Step, Done][] = [];
  for (const step of steps(tree)) {
    const result = change(tree, step, 'en');
    if (result.why) {
      refused++;
      expect(result.why.tr && result.why.en).toBeTruthy();
      continue;
    }
    expect(carriedOut(text, result)).toBe(result.text);
    expect(faults(result.tree), `${JSON.stringify(step)}\n${result.text.slice(0, 900)}`).toEqual([]);
    results.push([step, result]);
  }
  return { tree, results, refused };
}

describe('a program in Python', () => {
  it.each(Object.entries(GOOD))('with %s stays one after every step', (_, text) => {
    expect(misspelled(text, 'linux')).toBeUndefined();
    const { results, refused } = tryAll(text);
    expect(results.length).toBeGreaterThan(refused * 2);
    for (const [step, result] of results) expect(misspelled(result.text, 'linux')?.en, `${JSON.stringify(step)}\n${result.text}`).toBeUndefined();
  });

  it.each(Object.entries(BROKEN))('with %s is shown as far as it can be read', (_, text) => {
    const { tree, results } = tryAll(text);
    expect(tree.top.tiles.length).toBeGreaterThan(0);
    expect(results.length).toBeGreaterThan(3);
  });

  it('with far too many brackets gets a message and not a crash', () => {
    expect(misspelled(BROKEN['four thousand brackets']!, 'linux')?.tr).toContain('iç içe');
    expect(build(BROKEN['four thousand lists']!, load('raspberry-pi/pico')!, 'python', {}).problem?.text.en).toContain('Split it');
  });
});

describe('the lines around a step', () => {
  const at = (text: string, step: Step): string => done(change(read(text, 'python'), step, 'en')).text;
  const print = (into: string, n: number): Step => ({ do: 'insert', kind: 'serial-line', fields: { what: '1' }, at: { into, at: n } });

  it('keep their tabs, and a new line gets one too', () => {
    expect(at('while True:\n\tif x:\n\t\ty = 1\n', print('0.0', 1))).toBe('while True:\n\tif x:\n\t\ty = 1\n\t\tprint(1)\n');
  });
  it('keep the end of their line', () => {
    expect(at('while True:\r\n    x = 1\r\n', print('0', 1))).toMatch(/^while True:\r\n {4}x = 1\r?\n {4}print\(1\)\r?\n$/);
  });
  it('get a line of their own where one line held all', () => {
    expect(at('if x: a = 1; b = 2\n', print('0', 1))).toBe('if x:\n    a = 1;\n    print(1)\n    b = 2\n');
  });
  it('lose pass when something comes, and get it back when the last one goes', () => {
    const full = at('def f():\n    pass\n', print('0', 0));
    expect(full).toBe('def f():\n    print(1)\n');
    expect(at(full, { do: 'remove', tile: '0.0' })).toBe('def f():\n    pass\n');
  });
  it('are pushed in as deep as the place where they go', () => {
    const text = 'def f():\n  for i in range(3):\n    print(i)  # one\n\n    # two\n    print("""a\n  b""")\n\n\nwhile True:\n  f()\n';
    const moved = at(text, { do: 'move', tile: '0.0', at: { into: '1', at: 1 } });
    expect(moved).toContain('while True:\n  f()\n  for i in range(3):\n    print(i)  # one\n\n    # two\n    print("""a\n  b""")\n');
    expect(moved).toMatch(/^def f\(\):\n {2}pass\n/);
  });
  it('take their comment along', () => {
    const text = '# first\na = 1  # one\n# second\nb = 2  # two\n';
    expect(at(text, { do: 'move', tile: '1', at: { into: '', at: 0 } })).toBe('# second\nb = 2  # two\n# first\na = 1  # one\n');
  });
});

describe('a block that is read', () => {
  const kindsOf = (text: string): string[] => read(text, 'python').top.tiles.map((t) => t.kind);
  it('has its own kind for the usual ways to write it', () => {
    expect(kindsOf('while True:\n    pass\n')).toEqual(kindsOf('while 1:\n    pass\n'));
    expect(kindsOf('for i in range(5):\n    pass\n')).not.toContain('raw-mouth');
    expect(kindsOf('import time\ntime.sleep(1)\n')[1]).toBe(kindsOf('from time import sleep\nsleep(1)\n')[1]);
  });
  it('knows a name again that is given to something else', () => {
    const tree = read('from machine import Pin\nled = Pin(2, Pin.OUT)\nled.on()\nled = 3\n', 'python');
    expect(tileOf(tree, '2')!.kind).not.toBe('raw');
    expect(tileOf(tree, '3')!.kind).not.toBe('raw');
  });
});

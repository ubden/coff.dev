import type { Project } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { Shelf } from '../../../packages/cli/src/shelf.ts';
import { finderOn } from '../src/assistant/names.ts';
import { blocksOf, hiddenHost, spansOf, wholeProgram, type Block } from '../src/assistant/words.ts';

const plain = (blocks: Block[]) => blocks.map((b) => (b.kind === 'text' || b.kind === 'head' ? b.spans.map((s) => s.words).join('') : b.kind));

describe('the text of a model', () => {
  it('becomes paragraphs, lists and programs', () => {
    expect(blocksOf('# Why\nThe LED has **no resistor**.\nSo `D9` gets hot.\n\n1. Cut the wire\n2. Put in the resistor\n   - 220 Ω\n   - or more\n\n```cpp\nint a = 1;\n```\nDone.')).toEqual([
      { kind: 'head', spans: [{ words: 'Why' }] },
      { kind: 'text', spans: [{ words: 'The LED has ' }, { words: 'no resistor', bold: true }, { words: '.\nSo ' }, { words: 'D9', code: true }, { words: ' gets hot.' }] },
      { kind: 'list', first: 1, items: [[{ kind: 'text', spans: [{ words: 'Cut the wire' }] }], [{ kind: 'text', spans: [{ words: 'Put in the resistor' }] }, { kind: 'list', items: [[{ kind: 'text', spans: [{ words: '220 Ω' }] }], [{ kind: 'text', spans: [{ words: 'or more' }] }]] }]] },
      { kind: 'code', lang: 'cpp', text: 'int a = 1;', open: false },
      { kind: 'text', spans: [{ words: 'Done.' }] },
    ]);
  });

  it('keeps names with lines and sums with stars as they are', () => {
    expect(spansOf('LED_BUILTIN and MY_PIN_2 are 2 * 3 * 4')).toEqual([{ words: 'LED_BUILTIN and MY_PIN_2 are 2 * 3 * 4' }]);
    expect(spansOf('a \\*star\\*')).toEqual([{ words: 'a *star*' }]);
    expect(spansOf('*light* and **strong with `code` in it**')).toEqual([{ words: 'light', soft: true }, { words: ' and ' }, { words: 'strong with ', bold: true }, { words: 'code', bold: true, code: true }, { words: ' in it', bold: true }]);
  });

  it('never turns tags into anything else than words', () => {
    expect(blocksOf('<img src=x onerror=alert(1)> <script>alert(1)</script>')).toEqual([{ kind: 'text', spans: [{ words: '<img src=x onerror=alert(1)> <script>alert(1)</script>' }] }]);
  });

  it('opens only secure addresses, and loads no picture', () => {
    expect(spansOf('[here](https://example.org/a "t") ![photo](https://example.org/p.png) https://example.org/b.')).toEqual([{ words: 'here', to: 'https://example.org/a' }, { words: ' ' }, { words: 'photo', to: 'https://example.org/p.png' }, { words: ' ' }, { words: 'https://example.org/b', to: 'https://example.org/b' }, { words: '.' }]);
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'http://example.org', 'file:///c:/x', 'https://a:b@example.org', '//example.org']) expect(spansOf(`[x](${bad})`), bad).toEqual([{ words: 'x' }]);
  });

  it('reads a list with a program in it, and what comes after a list', () => {
    const blocks = blocksOf('- First\n\n  ```cpp\n  void setup() {\n\n    x();\n  }\n  ```\n- Second\ngoes on\n\nEnd');
    expect(plain(blocks)).toEqual(['list', 'End']);
    expect(blocks[0]).toMatchObject({ items: [[{ kind: 'text' }, { kind: 'code', text: 'void setup() {\n\n  x();\n}' }], [{ kind: 'text', spans: [{ words: 'Second\ngoes on' }] }]] });
  });

  it('reads a table', () => {
    expect(blocksOf('| Pin | To |\n|---|:-:|\n| D9 | `led.A` |\n| GND | led.K |\n\nx')).toEqual([
      { kind: 'table', head: [[{ words: 'Pin' }], [{ words: 'To' }]], rows: [[[{ words: 'D9' }], [{ words: 'led.A', code: true }]], [[{ words: 'GND' }], [{ words: 'led.K' }]]] },
      { kind: 'text', spans: [{ words: 'x' }] },
    ]);
  });

  it('shows no loose signs while it comes', () => {
    const text = 'This is **bold** and `code` and [a page](https://example.org/x) here.\n\n- **One**: `x`\n\n```cpp\nint a = 2 ** 3;\n```\n';
    const all = plain(blocksOf(text));
    for (let n = 1; n <= text.length; n++) {
      const shown = JSON.stringify(blocksOf(text.slice(0, n), true).filter((b) => b.kind !== 'code'));
      expect(shown, `${n}: ${text.slice(0, n)}`).not.toMatch(/\*\*|`|a page\]|"\*"/);
    }
    expect(plain(blocksOf(text, true))).toEqual(all);
    expect(blocksOf('```cpp\nint a;', true)).toEqual([{ kind: 'code', lang: 'cpp', text: 'int a;', open: true }]);
    expect(blocksOf('```cpp\nint a;')).toMatchObject([{ open: false }]);
  });

  it('is read at once, also when it is long and strange', () => {
    const long = `${'*'.repeat(3000)}${'['.repeat(3000)}${'`a'.repeat(3000)}${'_x '.repeat(3000)}${'- '.repeat(2000)}`;
    const start = performance.now();
    blocksOf(long, true);
    expect(performance.now() - start).toBeLessThan(1500);
  });

  // A small model that cannot find an end writes the same sign until its answer is full.
  it.each(Object.entries({
    'spaces in a title': `# a${' '.repeat(20_000)}x`,
    'spaces in front of a table': `a|b\n${' '.repeat(20_000)}|x`,
    'marks of code': `a ${'`'.repeat(20_000)}`,
    'marks of code, more each time': Array.from({ length: 200 }, (_, i) => '`'.repeat(i + 1)).join(' '),
    'marks of a program': `${'~'.repeat(20_000)}x\``,
    'dots of a list': `${'- '.repeat(10_000)}x`,
    'lists in lists': Array.from({ length: 200 }, (_, i) => `${'  '.repeat(i)}- a`).join('\n'),
    'halves of links': '[a]('.repeat(5000),
    'spaces in a link': `[a](${' '.repeat(20_000)}`,
    'brackets': '['.repeat(20_000),
    'bold without an end': '**a '.repeat(5000),
    'bold in soft': '**a *b '.repeat(3000),
    'lines': '_x '.repeat(7000),
    'empty lines in a program': `\`\`\`\n${'\n'.repeat(20_000)}x\n\`\`\``,
    'cells': `a|b\n-|-\n${'|'.repeat(20_000)}`,
  }))('is read at once with %s without an end', (_, text) => {
    for (const live of [false, true]) {
      const start = performance.now();
      const blocks = blocksOf(text, live);
      expect(performance.now() - start).toBeLessThan(1500);
      expect(blocks.length).toBeGreaterThan(0);
    }
  });

  it('loses no word of what lies too deep', () => {
    expect(JSON.stringify(blocksOf(`${'- '.repeat(40)}end`))).toContain('end');
    expect(blocksOf('# C#')).toEqual([{ kind: 'head', spans: [{ words: 'C#' }] }]);
    expect(blocksOf('## Why ##')).toEqual([{ kind: 'head', spans: [{ words: 'Why' }] }]);
    expect(spansOf('***both*** __under__ ``a ` b``')).toEqual([{ words: 'both', bold: true, soft: true }, { words: ' ' }, { words: 'under', bold: true }, { words: ' ' }, { words: 'a ` b', code: true }]);
  });

  it('says where a link leads when its words name somebody else', () => {
    const host = (line: string) => hiddenHost(spansOf(line).at(-1)!);
    expect(host('https://example.org/a')).toBeUndefined();
    expect(host('[docs on example.org](https://example.org/a)')).toBeUndefined();
    expect(host('[docs](https://example.org/a)')).toBe('example.org');
    // Each of these names contains the one that the link leads to.
    expect(host('[https://example.org/keys](https://e.org/keys)')).toBe('e.org');
    expect(host('[example.org.other.example](https://example.org)')).toBe('example.org');
    expect(host('[me@example.org](https://example.org)')).toBe('example.org');
    // Letters of another alphabet that look like ours are shown as what they are.
    expect(host('[аpple.example](https://аpple.example)')).toMatch(/^xn--/);
  });

  it('knows a program that a board can run', () => {
    expect(wholeProgram('cpp', 'void setup() {}\nvoid loop() {}')).toBe('arduino');
    expect(wholeProgram('', 'void setup() {}\nvoid loop() {}')).toBe('arduino');
    expect(wholeProgram('cpp', 'digitalWrite(9, HIGH);')).toBeUndefined();
    expect(wholeProgram('python', 'from machine import Pin\nled = Pin(2, Pin.OUT)\nled.on()')).toBe('python');
    expect(wholeProgram('python', 'led.on()')).toBeUndefined();
    expect(wholeProgram('json', '{"void setup()": "void loop()"}')).toBeUndefined();
  });
});

describe('names in an answer', () => {
  const shelf = new Shelf();
  const ids = ['arduino/uno-r3', 'generic/resistor', 'generic/resistor', 'generic/led-5mm', 'generic/push-button-6mm'];
  const items = new Map(ids.map((id) => [id, shelf.get(id)!]));
  const project = { format: 1, name: '', wires: [], items: [['uno', ids[0]], ['r1', ids[1]], ['r2', ids[2]], ['i4', ids[3]], ['i5', ids[4]]].map(([uid, item]) => ({ uid, item, at: [0, 0], rot: 0 })) } as unknown as Project;
  const found = (words: string, lang: 'tr' | 'en') =>
    finderOn(project, items, lang)(words).flatMap((p) => (typeof p === 'string' ? [] : [`${p.words}: ${p.targets.map((t) => (t.type === 'pin' ? `${t.uid}.${t.pin}` : 'uid' in t ? t.uid : '')).join(' ')}`]));

  it('lead to what stands on the desk', () => {
    expect(found('LED\'in artı bacağı uno.D9 pinine, direncin öbür ucu r2 ile GND\'ye gider.', 'tr')).toEqual(["LED'in: i4", 'uno.D9: uno.D9', 'direncin: r1 r2', 'r2: r2', 'GND: uno.GND1']);
    expect(found('The LEDs hang on pin 13, the resistors and the push button on D2.', 'en')).toEqual(['LEDs: i4', 'pin 13: uno.D13', 'resistors: r1 r2', 'push button: i5', 'D2: uno.D2']);
    expect(found('13. pine bağlı', 'tr')).toEqual(['13. pine: uno.D13']);
    expect(found('Çünkü pin 5 V verir, pin 5 ve 6 boştur.', 'tr')).toEqual(['pin 5: uno.D5']);
  });

  it('are left alone where they mean nothing here', () => {
    expect(found('Bir ledger, servo, i4, generic/led-5mm ve D99.', 'tr')).toEqual([]);
    expect(finderOn({ ...project, items: [] }, items, 'tr')('LED ve direnç')).toEqual(['LED ve direnç']);
  });
});

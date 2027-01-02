import { describe, expect, it } from 'vitest';
import { change, codeOf, namesFor, offered, read, sites, spoken, type Speech, type Step, type Tree } from '../src/index.ts';
import { FOREIGN } from './foreign.ts';
import { carriedOut, done, faults, programs } from './lessons.ts';
import { pythonPrograms } from './python-programs.ts';

/** Nothing of a program is ever lost or spoiled: what was read is written back letter by letter, whoever wrote it. */

const all = [...programs().map((p) => ({ ...p, speech: 'arduino' as const })), ...pythonPrograms()];

/** The blocks and the blanks that are not the same any more when they are written back as they are. */
function changed(tree: Tree): string[] {
  const same = (step: Step): boolean => {
    const r = change(tree, step, 'en');
    return !r.why && !r.changes.length && r.text === tree.text;
  };
  return [...sites(tree).values()].flatMap(({ tile }) => [
    ...(same({ do: 'write', tile: tile.id, text: codeOf(tree, tile.id)! }) ? [] : [`${tile.id} ${tile.kind}`]),
    ...Object.entries(tile.fields).flatMap(([name, f]) => (same({ do: 'set', tile: tile.id, field: name, to: f.text }) ? [] : [`${tile.id} ${tile.kind}.${name}: ${f.text}`])),
  ]);
}

// Always the same dice, so that a failed test fails again.
let seed = 0;
const dice = (n: number): number => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return Math.floor((seed / 0x80000000) * n);
};
const pick = <T>(of: readonly T[]): T => of[dice(of.length)]!;

/** A step somewhere in the program, whatever stands there. */
function anyStep(tree: Tree): Step {
  const list = [...sites(tree).values()];
  const { tile, mouth, field, parent } = pick(list);
  const owner = pick([undefined, ...list.filter((s) => s.tile.mouth)]);
  const at = { into: owner?.tile.id ?? '', at: dice((owner?.tile.mouth ?? tree.top).tiles.length + 1) };
  const steps: Step[] = [
    { do: 'remove', tile: tile.id, count: 1 + dice(2) },
    { do: 'insert', kind: pick(offered(tree).filter((k) => k.shape === 'line' || k.shape === 'mouth')).id, at },
    { do: 'paste', text: tree.speech === 'arduino' ? 'x1 = 1;' : 'x1 = 1', at },
  ];
  if (mouth) steps.push({ do: 'move', tile: tile.id, count: 1 + dice(3), at }, { do: 'copy', tile: tile.id });
  if (mouth || tile.shape === 'arm') steps.push({ do: 'note', tile: tile.id, where: pick(['above', 'behind'] as const), text: pick(['ğüşİ 😀', 'C:\\', 'two\nlines', '"""', '*/ <b>x</b>', '']) });
  if (field !== undefined) steps.push({ do: 'set', tile: parent!.id, field, to: pick(['5', 'a + b', '"x"', '(', '']) });
  return pick(steps);
}

describe('every program', () => {
  it('of the lessons is written back letter by letter, block by block and blank by blank', () => {
    for (const [i, { name, text, speech }] of all.entries()) {
      if (i % 9) continue;
      const tree = read(text, speech);
      expect(faults(tree), name).toEqual([]);
      expect(changed(tree), name).toEqual([]);
    }
  }, 60_000);

  it.each(FOREIGN.map((p) => [p.name, p] as const))('of a stranger: %s', (_, { text, speech }) => {
    for (const one of [text, text.replace(/\n/g, '\r\n'), text.trimEnd(), text.replace(/^( {2}|\t)+/gm, (m) => '\t'.repeat(m.replace(/\t/g, '  ').length / 2)), `\n\n${text}`]) {
      const tree = read(one, speech);
      expect(tree.text).toBe(one);
      expect(faults(tree)).toEqual([]);
      expect(changed(tree)).toEqual([]);
    }
  });

  it.each([1, 2, 3])('of a stranger stays whole through many steps (%i)', (start) => {
    seed = start;
    for (const { name, text, speech } of FOREIGN) {
      for (const first of [text, text.replace(/\n/g, '\r\n')]) {
        let tree = read(first, speech);
        for (let i = 0; i < 40 && tree.top.tiles.length; i++) {
          const step = anyStep(tree);
          const what = `${name}: ${JSON.stringify(step)}`;
          const result = change(tree, step, 'en');
          if (result.why) {
            expect(result.why.tr && result.why.en, what).toBeTruthy();
            continue;
          }
          expect(carriedOut(tree.text, result), what).toBe(result.text);
          expect(faults(result.tree), what).toEqual([]);
          if (first !== text) expect(/(?<!\r)\n|\r(?!\n)/.test(result.text), what).toBe(false);
          // A new block takes nothing away but the word or the sign that stands for nothing.
          if (step.do === 'insert' || step.do === 'paste') {
            const gone = result.changes.map((c) => tree.text.slice(c.from, c.to)).join('').replace(/\s/g, '');
            const came = result.changes.map((c) => c.insert).join('');
            const back = [...came].reduce((i, c) => (c === gone[i] ? i + 1 : i), 0);
            expect(/^(?:p?a?s*|;)$/.test(gone) ? '' : gone.slice(back), `${what} ${JSON.stringify(result.changes)}`).toBe('');
          }
          tree = result.tree;
        }
      }
    }
  }, 60_000);

  it('may be deep, long or nonsense', () => {
    const many = (s: string, n = 20_000): string => s.repeat(n);
    const odd: [Speech, string][] = [
      ...['-', '!', '(int)', '(', '{', 'if(a)', '1+', 'f(', 'a?1:', '"', '\\\n', '/*a*/', '#if 1\n', '[1]', ';', 'else '].map((s): [Speech, string] => ['arduino', `void setup() { x = ${many(s, 8000)}1; }`]),
      ...['-', 'not ', '(', '[', '1+', 'f(', 'lambda:', 'yield ', 'await ', '1 if a else ', '"', '\\\n', '#\n', '[1]', ';a', 'a, ', 'f"{'].map((s): [Speech, string] => ['python', `x = ${many(s, 8000)}1`]),
      ['python', Array.from({ length: 900 }, (_, i) => `${' '.repeat(i)}if a:\n`).join('')],
      ['arduino', `void setup() {\n${many('  digitalWrite(13, HIGH);  // on\n  delay(100);\n', 1000)}}\n`],
      ['arduino', 'x'.repeat(500_000)],
    ];
    for (const [speech, text] of odd) expect(() => read(text, speech), text.slice(0, 40)).not.toThrow();
  }, 60_000);
});

describe('the lines of a program', () => {
  const after = (speech: Speech, text: string, step: Step): string => done(change(read(text, speech), step, 'en')).text;
  const body = (code: string): string => `void f() {\n  ${code}\n}\n`;
  const paste = (into: string, at: number, text = 'X();'): Step => ({ do: 'paste', text, at: { into, at } });

  it('keep their kind of line end', () => {
    const text = body('a();').replace(/\n/g, '\r\n');
    expect(after('arduino', text, paste('0', 1))).toBe('void f() {\r\n  a();\r\n  X();\r\n}\r\n');
    expect(after('arduino', text, { do: 'note', tile: '0.0', where: 'above', text: 'one\ntwo' })).toBe('void f() {\r\n  // one\r\n  // two\r\n  a();\r\n}\r\n');
    expect(after('arduino', text, { do: 'remove', tile: '0.0' })).toBe('void f() {\r\n}\r\n');
    expect(after('python', 'while True:\r\n    a()\r\n', { do: 'insert', kind: 'if', at: { into: '0', at: 0 } })).toBe('while True:\r\n    if True:\r\n        pass\r\n    a()\r\n');
  });

  it('may begin with empty ones, and end without a new one', () => {
    expect(after('python', '\n\nwhile True:\n\tpass\n', { do: 'remove', tile: '0' })).toBe('');
    expect(after('arduino', '\n\n\nint x = 1;\n', { do: 'remove', tile: '0' })).toBe('');
    expect(after('python', 'a()\nb()', paste('', 9, 'c()'))).toBe('a()\nb()\nc()');
    expect(after('arduino', 'void f() {\n  a();\n}', paste('0', 9))).toBe('void f() {\n  a();\n  X();\n}');
  });

  it('keep their comments where a body gets its brackets', () => {
    expect(after('arduino', body('if (a) // why\n    return;'), paste('0.0', 0))).toBe(body('if (a) { // why\n    X();\n    return;\n  }'));
    expect(after('arduino', body('if (a) /* why */ return;'), paste('0.0', 0))).toBe(body('if (a) { /* why */\n    X();\n    return;\n  }'));
  });

  it('keep a comment that belongs to the block in front', () => {
    expect(after('arduino', body('if (a) {\n    b();\n  } // why\n  else c();'), { do: 'remove', tile: '0.0/0' })).toBe(body('if (a) {\n    b();\n  } // why'));
    expect(after('arduino', body('switch (a) {\n    case 1: b();\n    /* B */ break;\n    case 2: c();\n  }'), { do: 'remove', tile: '0.0/1' })).toBe(body('switch (a) {\n    case 1: b();\n    /* B */ break;\n  }'));
    // Without the } of setup() the comment is that of loop().
    expect(read('void setup() {\n  a();\n\n// behind\nvoid loop() {\n}\n', 'arduino').top.tiles[1]!.notes?.[0]?.text).toBe('behind');
  });

  it('take a new case into a switch of one line and into an empty one', () => {
    expect(after('arduino', body('switch (a) { case 1: b(); break; }'), { do: 'insert', kind: 'default', at: { into: '0.0', at: 9 } })).toBe(body('switch (a) { case 1: b(); break;\n    default:\n      break;\n  }'));
    expect(after('arduino', body('switch (a) {\n    // nothing yet\n  }'), { do: 'insert', kind: 'case', at: { into: '0.0', at: 0 } })).toBe(body('switch (a) {\n    // nothing yet\n    case 1:\n      break;\n  }'));
  });

  it('may have the same case written in two ways only once', () => {
    const set = (from: string, to: string) => change(read(body(`switch (a) {\n    case ${from}: b(); break;\n    case 2: c(); break;\n  }`), 'arduino'), { do: 'set', tile: '0.0/1', field: 'value', to }, 'en');
    expect(set('010', '8').why?.en).toBeTruthy();
    expect(set('010', '10').why).toBeUndefined();
    expect(set("'a'", '97').why?.en).toBeTruthy();
  });

  it('are never swallowed by a comment that ends with a backslash', () => {
    // On a real board the line below such a comment is a part of it.
    const text = body('a(); // C:\\\n  b();\n  c();');
    expect(read(text, 'arduino').top.tiles[0]!.mouth!.tiles.map((t) => t.kind)).toHaveLength(2);
    const noted = done(change(read(body('a();\n  b();'), 'arduino'), { do: 'note', tile: '0.0', where: 'behind', text: 'C:\\' }, 'en'));
    expect(noted.text).toBe(body('a();  /* C:\\ */\n  b();'));
    expect(noted.tree.top.tiles[0]!.mouth!.tiles.map((t) => t.notes?.map((n) => n.text))).toEqual([['C:\\'], undefined]);
  });

  it('have an empty place between two commas like any other value', () => {
    for (const text of ['x = (4, , 6)\n', 'f(, 6)\n', 'x = [1, , ]\n']) expect(faults(read(text, 'python')), text).toEqual([]);
  });
});

describe('what a block says', () => {
  const says = (speech: Speech, text: string): [string, string] => {
    const tree = read(text, speech);
    const tile = tree.top.tiles.at(-1)!;
    return [spoken(tree, tile, 'tr'), spoken(tree, tile, 'en')];
  };

  it('tells a quotient without its rest from a full one', () => {
    expect(says('arduino', 'x = 7 / 2;')).toEqual(['x değerini 7 ÷ (tam kısmı) 2 yap', 'set x to 7 ÷ (whole part) 2']);
    for (const whole of ['int y;\nx = y / 2;', 'int y[3];\nx = y[0] / 2;', '#define N 4\nx = 9 / N;', 'x = (millis() - 5) / 1000;', 'x = (int)y / 2;', 'int y() { return 1; }\nx = y() / -2;']) expect(says('arduino', whole)[1], whole).toContain('(whole part)');
    for (const full of ['x = 7 / 2.0;', 'float y;\nx = y / 2;', 'x = (float)y / 2;', 'x = analogRead(A0) * 5.0 / 1023;', '#define N N\nx = 9 / N;', 'x = unknown / 2;']) expect(says('arduino', full)[1], full).not.toContain('(whole part)');
    expect(says('python', 'x = 7 / 2')[1]).not.toContain('whole');
    expect(says('python', 'x = 7 // 2')[1]).toContain('whole part');
    // Its sign can still be changed into any other one, and back.
    const tree = read('x = 7 / 2;\n', 'arduino');
    const sum = done(change(tree, { do: 'set', tile: '0:value', field: 'op', to: '+' }, 'en'));
    expect(sum.text).toBe('x = 7 + 2;\n');
    expect(done(change(sum.tree, { do: 'set', tile: '0:value', field: 'op', to: '/' }, 'en')).tree.top.tiles[0]!.fields.value!.tile!.kind).toBe('math-whole');
  });

  it.each([
    ['arduino', 'if (!digitalRead(2)) b();'],
    ['python', 'from machine import Pin\nkey = Pin(2, Pin.IN)\nif not key.value():\n    b()'],
    ['pi', 'import RPi.GPIO as GPIO\nif not GPIO.input(17):\n    b()'],
    ['microbit', 'from microbit import *\nif not pin0.read_digital():\n    b()'],
  ] as const)('a turned round input is LOW (%s)', (speech, text) => {
    expect(says(speech, text)[0]).toMatch(/^eğer \w+ pini LOW ise$/);
    expect(says(speech, text)[1]).toMatch(/^if pin \w+ is LOW$/);
  });

  it('says what an empty serial line means', () => {
    expect(says('arduino', 'if (!Serial.available()) b();')).toEqual(['eğer seri ekrandan bir şey gelmedi ise', 'if nothing came from the serial monitor']);
  });

  it('has the brackets that matter', () => {
    expect(says('arduino', 'x = (a - b) * c;')[1]).toBe('set x to (a − b) × c');
    expect(says('arduino', 'x = a - b * c;')[1]).toBe('set x to a − b × c');
    expect(says('arduino', 'if (!(a > 3)) b();')).toEqual(['eğer (a > (büyük) 3) değil ise', 'if not (a > (more than) 3)']);
    expect(says('python', 'x = ("a " "b")')[1]).toBe('new variable x with the value ("a " "b")');
  });

  it('knows several libraries in one line, and a picture that was moved', () => {
    expect(says('python', 'import time, json')).toEqual(['şu kütüphaneleri kullan: time, json', 'use these libraries: time, json']);
    expect(says('microbit', 'from microbit import *\ndisplay.show(Image.HEART.shift_left(1))')[1]).toContain('moved to the left by 1');
  });

  it('says what is wrong with a name', () => {
    const why = (speech: Speech, text: string, to: string): string | undefined => change(read(text, speech), { do: 'rename', from: 'x', to }, 'en').why?.en;
    expect(why('arduino', 'int x = 1;', 'while')).toContain('word of the language');
    expect(why('arduino', 'int x = 1;', 'ışık')).toContain('letters with marks');
    expect(why('python', 'x = 1', 'ışık')).toBeUndefined();
    expect(why('python', 'x = 1', 'a b')).not.toContain('marks');
  });
});

describe('the blocks that are offered', () => {
  const ids = (speech: Speech, text: string, isHere?: (name: string) => boolean): string[] => offered(read(text, speech), undefined, isHere).map((k) => k.id);

  it('are only those that the board can carry out', () => {
    const [with1, without] = [ids('arduino', 'void setup() {\n}\n'), ids('arduino', 'void setup() {\n}\n', (name) => !['WiFi', 'BLEDevice'].includes(name))];
    expect(with1).toEqual(expect.arrayContaining(['wifi-begin', 'near-begin', 'if']));
    expect(without).toContain('if');
    expect(without.filter((id) => /^(?:wifi|near)-/.test(id))).toEqual([]);
  });

  it('write letters into a list of letters, and not into one of numbers', () => {
    const write = (text: string): string => done(change(read(text, 'arduino'), { do: 'insert', kind: 'letters-form', at: { into: '1', at: 0 } }, 'en')).text;
    expect(write('int places[9];\nvoid setup() {\n}\n')).toContain('char line[32];');
    expect(write('char words[9];\nvoid setup() {\n}\n')).toContain('snprintf(words, sizeof(words), ');
    // What a library brings has no type here, and is the same block.
    expect(read('void setup() {\n  sprintf(theirs, "%d", 1);\n}\n', 'arduino').top.tiles[0]!.mouth!.tiles[0]!.kind).toBe('letters-form');
  });

  it('do not take a function for a variable', () => {
    const text = 'void blink() {\n}\n\nvoid setup() {\n  int x = 1;\n  int y = x;\n}\n';
    const tree = read(text, 'arduino');
    const names = namesFor(tree, tree.kinds.get('name')!.blanks!.name!, text.indexOf('x;'));
    expect(names).toContain('x');
    expect(names).not.toContain('blink');
  });
});

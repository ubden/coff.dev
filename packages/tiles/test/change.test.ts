import { describe, expect, it } from 'vitest';
import { change, codeOf, extend, read, tileOf, type Done, type Kind, type Step } from '../src/index.ts';
import { carriedOut, done } from './lessons.ts';

const text = `#include <Servo.h>

// The light
const int LED = 13;
int count = 0;

void setup() {
  pinMode(LED, OUTPUT); // out
  Serial.begin(9600);
}

// Runs forever
void loop() {
  // blink
  digitalWrite(LED, HIGH);
  delay(1000);

  if (count > 3) count = 0; else delay(5);
  count++;
  if (count == 2) { delay(1); delay(2); }
  Serial.println(count + 1);
}
`;
const tree = read(text, 'arduino');

/** The lines that went and those that came. */
function lines({ text: after }: Done, before = text): string[] {
  const [a, b] = [before.split('\n'), after.split('\n')];
  const left = [...b];
  const gone = a.filter((l) => {
    const i = left.indexOf(l);
    if (i >= 0) left.splice(i, 1);
    return i < 0;
  });
  return [...gone.map((l) => `-${l}`), ...left.map((l) => `+${l}`)];
}
function step(s: Step, from = tree, lang: 'tr' | 'en' = 'en'): Done {
  const result = done(change(from, s, lang));
  expect(carriedOut(from.text, result)).toBe(result.text);
  return result;
}
const why = (s: Step, from = tree): string => change(from, s, 'en').why?.en ?? 'done';
const body = (code: string, s: Step): string => step(s, read(`void loop() {\n${code}\n}\n`, 'arduino')).text.split('\n').slice(1, -2).join('\n');

describe('a new block', () => {
  it('goes between the others with their spaces', () => {
    const r = step({ do: 'insert', kind: 'wait', fields: { ms: '20' }, at: { into: '4', at: 1 } });
    expect(lines(r)).toEqual(['+  delay(20);']);
    expect(r.text).toContain('digitalWrite(LED, HIGH);\n  delay(20);\n  delay(1000);');
    expect(r.tile).toBe('4.1');
    expect(r.changes).toHaveLength(1);
    expect(body('', { do: 'insert', kind: 'wait', at: { into: '0', at: 0 } })).toBe('  delay(1000);');
    expect(body('\tif (a) {\n\t\tb();\n\t}', { do: 'insert', kind: 'if', at: { into: '0.0', at: 1 } })).toBe('\tif (a) {\n\t\tb();\n\t\tif (true) {\n\t\t}\n\t}');
  });

  it('gets brackets and lines where there is no room for it', () => {
    expect(lines(step({ do: 'insert', kind: 'wait', at: { into: '4.2', at: 1 } }))).toEqual(['-  if (count > 3) count = 0; else delay(5);', '+  if (count > 3) {', '+    count = 0;', '+    delay(1000);', '+  } else delay(5);']);
    expect(lines(step({ do: 'insert', kind: 'wait', at: { into: '4.4', at: 1 } }))).toEqual(['-  if (count == 2) { delay(1); delay(2); }', '+  if (count == 2) {', '+    delay(1);', '+    delay(1000);', '+    delay(2);', '+  }']);
  });

  it('brings along what it needs: a variable, a function', () => {
    const set = step({ do: 'insert', kind: 'set', fields: { name: 'score', value: '5' }, at: { into: '4', at: 0 } });
    expect(lines(set)).toEqual(['+int score = 0;', '+  score = 5;']);
    expect(tileOf(set.tree, set.tile!)).toMatchObject({ id: '5.0', kind: 'set' });
    const call = step({ do: 'insert', kind: 'call', at: { into: '4', at: 0 } });
    expect(lines(call)).toEqual(['+  newJob();', '+void newJob() {', '+}', '+']);
    // One that is there is called with what it takes, unless only the program can know that.
    const two = read('void loop() {\n}\nvoid show(const String& a, bool b, int c) {}\nvoid draw(int list[]) {}\n', 'arduino');
    expect(step({ do: 'insert', kind: 'call', at: { into: '0', at: 0 } }, two).text).toContain('  show("", false, 0);');
    // A name that is there is taken first.
    expect(lines(step({ do: 'insert', kind: 'change', at: { into: '4', at: 0 } }))).toEqual(['+  count += 1;']);
    expect(lines(step({ do: 'insert', kind: 'variable-new', at: { into: '', at: 3 } }))).toEqual(['+int count2 = 0;']);
  });

  it('tells what a part needs, with its own names in it', () => {
    const turn: Kind = { id: 'arm-turn', group: 'parts', shape: 'line', say: { tr: '{x}', en: '{x}' }, blanks: { x: { is: 'value', of: 'number', first: '90' } }, code: { arduino: 'arm.write($x);' }, needs: { arduino: { include: ['Servo.h'], top: 'Servo arm;', setup: 'arm.attach(9);' } } };
    const r = step({ do: 'insert', kind: 'arm-turn', at: { into: '1', at: 0 } }, read('void setup() {\n}\n\nvoid loop() {\n}\n', 'arduino', [turn]));
    expect(r.text).toContain('void loop() {\n  arm.write(90);\n}');
    expect(r.needs).toEqual({ include: ['Servo.h'], top: 'Servo arm;', setup: 'arm.attach(9);' });
    // Whoever puts those lines in gets one change for everything.
    const old = 'void setup() {\n}\n\nvoid loop() {\n}\n';
    const at = old.indexOf('}');
    const all = extend(read(old, 'arduino', [turn]), r, [{ from: 0, to: 0, insert: '#include <Servo.h>\n\nServo arm;\n\n' }, { from: at, to: at, insert: '  arm.attach(9);\n' }]);
    expect(all.text).toBe('#include <Servo.h>\n\nServo arm;\n\nvoid setup() {\n  arm.attach(9);\n}\n\nvoid loop() {\n  arm.write(90);\n}\n');
    expect(carriedOut(old, all)).toBe(all.text);
    expect(all.tile).toBe('3.0');
    expect(all.needs).toBeUndefined();
  });

  it('keeps the value that somebody has made when it is dropped on it', () => {
    expect(lines(step({ do: 'insert', kind: 'not', at: { tile: '4.2', field: 'test' } }))[1]).toBe('+  if (!(count > 3)) count = 0; else delay(5);');
    expect(lines(step({ do: 'insert', kind: 'math', at: { tile: '4.5:what', field: 'a' } }))[1]).toBe('+  Serial.println(count + 1 + 1);');
    // A plain number goes.
    expect(lines(step({ do: 'insert', kind: 'millis', at: { tile: '4.1', field: 'ms' } }))[1]).toBe('+  delay(millis());');
  });

  it('hangs an else or a case where it belongs', () => {
    expect(lines(step({ do: 'insert', kind: 'else', at: { into: '4.4', at: 0 } }))[1]).toBe('+  if (count == 2) { delay(1); delay(2); } else {');
    expect(body('  if (a) if (b) c();', { do: 'insert', kind: 'else', at: { into: '0.0', at: 0 } })).toBe('  if (a) {\n    if (b) c();\n  } else {\n  }');
    expect(body('  if (a) {\n  } else {\n  }', { do: 'insert', kind: 'else-if', at: { into: '0.0', at: 9 } })).toBe('  if (a) {\n  } else if (true) {\n  } else {\n  }');
    expect(body('  switch (a) {\n    case 1:\n      b();\n      break;\n  }', { do: 'insert', kind: 'case', at: { into: '0.0', at: 1 } })).toBe('  switch (a) {\n    case 1:\n      b();\n      break;\n    case 2:\n      break;\n  }');
  });

  it('leaves empty lines around a function', () => {
    expect(step({ do: 'insert', kind: 'function', at: { into: '', at: 4 } }).text).toContain('  Serial.begin(9600);\n}\n\nvoid newJob() {\n}\n\n// Runs forever\nvoid loop() {');
    expect(step({ do: 'insert', kind: 'loop', at: { into: '', at: 9 } }, read('void setup() {\n}\n', 'arduino')).text).toBe('void setup() {\n}\n\nvoid loop() {\n}\n');
    expect(step({ do: 'insert', kind: 'setup', at: { into: '', at: 0 } }, read('', 'arduino')).text).toBe('void setup() {\n}\n');
  });
});

describe('moving and taking away', () => {
  it('takes the comments along and leaves the rest alone', () => {
    const r = step({ do: 'move', tile: '4.0', at: { into: '4', at: 2 } });
    expect(r.text).toContain('void loop() {\n  delay(1000);\n  // blink\n  digitalWrite(LED, HIGH);\n\n  if');
    expect(tileOf(r.tree, r.tile!)?.kind).toBe('pin-write');
    expect(step({ do: 'move', tile: '4.0', count: 2, at: { into: '3', at: 2 } }).text).toContain('  Serial.begin(9600);\n  // blink\n  digitalWrite(LED, HIGH);\n  delay(1000);\n}');
  });

  it('gives lines the spaces of their new place', () => {
    expect(body('  a();\n  if (b) {\n    if (c) {\n      d();\n    }\n  }', { do: 'move', tile: '0.1.0', at: { into: '0', at: 0 } })).toBe('  if (c) {\n    d();\n  }\n  a();\n  if (b) {\n  }');
    // Letters inside a long text are no spaces.
    expect(body('  if (a) {\n    b(R"(one\n  two)");\n  }', { do: 'move', tile: '0.0.0', at: { into: '0', at: 0 } })).toBe('  b(R"(one\n  two)");\n  if (a) {\n  }');
  });

  it('works on lines that several blocks share', () => {
    expect(body('  a(); b(); c(); // three', { do: 'remove', tile: '0.1' })).toBe('  a(); c(); // three');
    expect(body('  a(); b(); c();', { do: 'remove', tile: '0.2' })).toBe('  a(); b();');
    expect(body('  a(); b(); c();', { do: 'move', tile: '0.0', at: { into: '0', at: 2 } })).toBe('  b();\n  a();\n  c();');
    expect(body('  if (a) b();', { do: 'remove', tile: '0.0.0' })).toBe('  if (a) {\n  }');
    expect(body('  if (a) { b(); }', { do: 'remove', tile: '0.0.0' })).toBe('  if (a) { }');
  });

  it('leaves no heap of empty lines behind', () => {
    expect(body('  a();\n\n  b();\n\n  c();', { do: 'remove', tile: '0.1' })).toBe('  a();\n\n  c();');
    expect(body('  a();\n\n  b();', { do: 'remove', tile: '0.0' })).toBe('  b();');
    expect(body('  a();\n\n  b();', { do: 'remove', tile: '0.1' })).toBe('  a();');
  });

  it('takes an arm away or puts it into another order', () => {
    expect(lines(step({ do: 'remove', tile: '4.2/0' }))).toEqual(['-  if (count > 3) count = 0; else delay(5);', '+  if (count > 3) count = 0;']);
    const three = '  if (a) {\n    a();\n  } else if (b) {\n    b();\n  } else if (c) {\n    c();\n  }';
    expect(body(three, { do: 'move', tile: '0.0/1', at: { into: '0.0', at: 0 } })).toBe('  if (a) {\n    a();\n  } else if (c) {\n    c();\n  } else if (b) {\n    b();\n  }');
    expect(body(three, { do: 'remove', tile: '0.0/0' })).toBe('  if (a) {\n    a();\n  } else if (c) {\n    c();\n  }');
  });

  it('moves values: a plain one makes room, two made ones change places', () => {
    expect(body('  a = b + 1;\n  delay(5);', { do: 'move', tile: '0.0:value', at: { tile: '0.1', field: 'ms' } })).toBe('  a = 0;\n  delay(b + 1);');
    expect(body('  a = b + 1;\n  delay(millis());', { do: 'move', tile: '0.0:value', at: { tile: '0.1', field: 'ms' } })).toBe('  a = millis();\n  delay(b + 1);');
    // Out of a calculation and into its place.
    expect(body('  a = (b + 1) * 2;', { do: 'move', tile: '0.0:value:a', at: { tile: '0.0', field: 'value' } })).toBe('  a = (b + 1);');
    expect(body('  delay(b + 1);', { do: 'remove', tile: '0.0:ms' })).toBe('  delay(1000);');
    expect(body('  f(a, b, c);', { do: 'remove', tile: '0.0:with.1' })).toBe('  f(a, c);');
  });
});

describe('filling in', () => {
  it('writes only what has changed', () => {
    expect(step({ do: 'set', tile: '4.1', field: 'ms', to: '250' }).changes).toEqual([{ from: text.indexOf('1000'), to: text.indexOf('1000') + 3, insert: '25' }]);
    expect(lines(step({ do: 'set', tile: '4.1:ms', field: 'number', to: '2,5' }))).toEqual(['-  delay(1000);', '+  delay(2.5);']);
    expect(lines(step({ do: 'set', tile: '4.0', field: 'level', to: 'LOW' }))).toEqual(['-  digitalWrite(LED, HIGH);', '+  digitalWrite(LED, LOW);']);
    expect(step({ do: 'set', tile: '4.1', field: 'ms', to: '1000' }).changes).toEqual([]);
  });

  it('writes a line in another way when it has no place for the value', () => {
    expect(lines(step({ do: 'set', tile: '4.3', field: 'by', to: '5' }))).toEqual(['-  count++;', '+  count += 5;']);
    expect(body('  for (int i = 1; i <= 9; i++) { // all\n    a(i);\n  }', { do: 'set', tile: '0.0', field: 'by', to: '2' })).toBe('  for (int i = 1; i <= 9; i += 2) { // all\n    a(i);\n  }');
  });

  it('puts brackets only where the sense would change', () => {
    const line = (code: string, s: Partial<Step>): string => body(`  ${code}`, { do: 'set', ...s } as Step).trim();
    expect(line('a = b * 2;', { tile: '0.0:value', field: 'a', to: 'c + 1' } as Step)).toBe('a = (c + 1) * 2;');
    expect(line('a = b + 2;', { tile: '0.0:value', field: 'a', to: 'c * 3' } as Step)).toBe('a = c * 3 + 2;');
    expect(line('a = b - 2;', { tile: '0.0:value', field: 'b', to: 'c - 3' } as Step)).toBe('a = b - (c - 3);');
    expect(line('a = b + c * d;', { tile: '0.0:value:b', field: 'op', to: '+' } as Step)).toBe('a = b + (c + d);');
    expect(line('a = b + c;', { tile: '0.0:value', field: 'op', to: '*' } as Step)).toBe('a = b * c;');
    expect(line('a = (b + c) * d;', { tile: '0.0:value', field: 'op', to: '-' } as Step)).toBe('a = (b + c) - d;');
    expect(line('a = b + c + d;', { tile: '0.0:value', field: 'op', to: '*' } as Step)).toBe('a = (b + c) * d;');
  });

  it('changes a list of values one by one', () => {
    const list = (field: string, to: string): string => body('  f(a, 2);', { do: 'set', tile: '0.0', field, to });
    expect(list('with.0', '7')).toBe('  f(7, 2);');
    expect(list('with.2', 'x')).toBe('  f(a, 2, x);');
    expect(list('with.1', '')).toBe('  f(a);');
    expect(body('  f();', { do: 'set', tile: '0.0', field: 'with.0', to: '1' })).toBe('  f(1);');
  });

  it('writes texts, letters and comments the way the language wants them', () => {
    expect(body('  Serial.print("a");', { do: 'set', tile: '0.0:what', field: 'text', to: 'say "hi"' })).toBe('  Serial.print("say \\"hi\\"");');
    expect(tileOf(read('void loop() {\n  Serial.print("say \\"hi\\"");\n}', 'arduino'), '0.0:what')!.fields.text!.text).toBe('say "hi"');
    expect(body("  a = 'b';", { do: 'set', tile: '0.0:value', field: 'letter', to: "'" })).toBe("  a = '\\'';");
    expect(body('  // old\n\n  a();', { do: 'set', tile: '0.0', field: 'words', to: 'one\ntwo' })).toBe('  // one\n  // two\n\n  a();');
  });

  it('takes the letters of a block', () => {
    expect(lines(step({ do: 'write', tile: '4.1', text: 'delay(20)' }))).toEqual(['-  delay(1000);', '+  delay(20);']);
    expect(body('  if (a) {\n    b();\n  }', { do: 'write', tile: '0.0', text: 'while (a) {\n  b();\n}' })).toBe('  while (a) {\n    b();\n  }');
    expect(codeOf(tree, '4.0')).toBe('digitalWrite(LED, HIGH);');
    expect(codeOf(read('void loop() {\n  if (a) {\n    b();\n  }\n}', 'arduino'), '0.0')).toBe('if (a) {\n  b();\n}');
  });

  it('adds, changes and removes comments', () => {
    expect(lines(step({ do: 'note', tile: '4.1', where: 'behind', text: 'a second' }))).toEqual(['-  delay(1000);', '+  delay(1000);  // a second']);
    expect(lines(step({ do: 'note', tile: '4.0', where: 'above', text: '' }))).toEqual(['-  // blink']);
    expect(lines(step({ do: 'note', tile: '4.3', where: 'above', text: 'one\ntwo' }))).toEqual(['+  // one', '+  // two']);
    expect(body('  a(); b();', { do: 'note', tile: '0.0', where: 'behind', text: 'x */ y' })).toBe('  a(); /* x * / y */ b();');
    expect(body('  if (a) {\n  }', { do: 'note', tile: '0.0', where: 'behind', text: 'why' })).toBe('  if (a) {  // why\n  }');
  });
});

describe('names', () => {
  it('are changed everywhere they mean the same', () => {
    const r = step({ do: 'rename', from: 'LED', to: 'LAMP' });
    expect(r.text).toBe(text.replace(/LED/g, 'LAMP'));
    expect(step({ do: 'set', tile: '2', field: 'name', to: 'turns' }).text).toBe(text.replace(/count/g, 'turns'));
    const two = read('int a = 1;\nvoid f(int a) {\n  a++;\n}\nvoid g() {\n  a++;\n  x.a = a; // a\n}\n', 'arduino');
    expect(step({ do: 'rename', from: 'a', near: two.text.indexOf('a++'), to: 'b' }, two).text).toBe('int a = 1;\nvoid f(int b) {\n  b++;\n}\nvoid g() {\n  a++;\n  x.a = a; // a\n}\n');
    expect(step({ do: 'rename', from: 'a', near: 4, to: 'b' }, two).text).toBe('int b = 1;\nvoid f(int a) {\n  a++;\n}\nvoid g() {\n  b++;\n  x.a = b; // a\n}\n');
  });

  it('get a number in a copy', () => {
    const r = step({ do: 'copy', tile: '2' });
    expect(lines(r)).toEqual(['+int count2 = 0;']);
    expect(body('  int a = 1;\n  b(a);', { do: 'copy', tile: '0.0', count: 2 })).toBe('  int a = 1;\n  b(a);\n  int a2 = 1;\n  b(a2);');
    expect(step({ do: 'copy', tile: '0' }, read('void f() {\n  f();\n}\n', 'arduino')).text).toBe('void f() {\n  f();\n}\n\nvoid f2() {\n  f2();\n}\n');
  });
});

describe('a step that would break the program', () => {
  it.each<[string, Step]>([
    ['“count” is used in line 18', { do: 'remove', tile: '2' }],
    ['“LED” is used in line 8', { do: 'move', tile: '1', at: { into: '', at: 4 } }],
    ['Every program has one setup()', { do: 'remove', tile: '3' }],
    ['Every program has one loop()', { do: 'copy', tile: '4' }],
    ['“break” only works', { do: 'insert', kind: 'break', at: { into: '4', at: 0 } }],
    ['gives nothing back', { do: 'insert', kind: 'return-value', at: { into: '4', at: 0 } }],
    ['cannot be moved into itself', { do: 'move', tile: '4.4', at: { into: '4.4', at: 0 } }],
    ['already an “else”', { do: 'insert', kind: 'else', at: { into: '4.2', at: 0 } }],
    ['only goes below an “if”', { do: 'insert', kind: 'else', at: { into: '4', at: 0 } }],
    ['cannot stand on its own', { do: 'insert', kind: 'wait', at: { into: '', at: 3 } }],
    ['stands on its own', { do: 'insert', kind: 'function', at: { into: '4', at: 0 } }],
    ['This is a value', { do: 'insert', kind: 'millis', at: { into: '4', at: 0 } }],
    ['Only a value fits', { do: 'insert', kind: 'wait', at: { tile: '4.1', field: 'ms' } }],
    ['A text does not fit', { do: 'set', tile: '4.1', field: 'ms', to: '"a"' }],
    ['Write a number', { do: 'set', tile: '4.1:ms', field: 'number', to: 'ten' }],
    ['a bracket or a quote open', { do: 'write', tile: '4.1', text: 'delay(20' }],
    ['a bracket or a quote open', { do: 'write', tile: '4.1', text: 'say("20);' }],
    ['“count” is already used (line 5)', { do: 'rename', from: 'LED', to: 'count' }],
    ['“delay” is already used', { do: 'rename', from: 'LED', to: 'delay' }],
    ['“my led” cannot be a name', { do: 'rename', from: 'LED', to: 'my led' }],
    ['“int” cannot be a name', { do: 'rename', from: 'LED', to: 'int' }],
    ['“LED” always stays the same', { do: 'set', tile: '4.3', field: 'name', to: 'LED' }],
    ['The program has changed', { do: 'remove', tile: '9.9' }],
    ['Only one of the list', { do: 'set', tile: '4.0', field: 'level', to: 'MAYBE' }],
  ])('is refused: %s', (words, s) => {
    expect(why(s).replace(/The name /, '')).toContain(words);
  });

  it('is refused for a library that is in use, and for a class', () => {
    expect(why({ do: 'remove', tile: '0' }, read('#include <Servo.h>\nServo arm;\n', 'arduino'))).toBe('“Servo” (line 1) comes from the library Servo.h. Remove that first.');
    expect(why({ do: 'remove', tile: '0' })).toBe('done');
    const arms = read('#include <Wire.h>\n#include <ESP32Servo.h>\n\nServo arms[2];\n', 'arduino');
    expect(why({ do: 'remove', tile: '0' }, arms)).toBe('done');
    expect(why({ do: 'remove', tile: '1' }, arms)).toContain('comes from the library ESP32Servo.h. Remove');
    expect(why({ do: 'move', tile: '1', at: { into: '', at: 3 } }, arms)).toContain('has to stand below it');
    const lamp = read('class Lamp {\n  int pin;\n};\n', 'arduino');
    expect(why({ do: 'remove', tile: '0.0' }, lamp)).toContain('class');
    expect(why({ do: 'rename', from: 'pin', to: 'leg' }, lamp)).toContain('class');
  });

  it('may mend a program that is broken already', () => {
    const broken = read('void loop() {\n  delay(5;\n  a();\n}\n', 'arduino');
    expect(broken.trouble).toBeDefined();
    expect(step({ do: 'write', tile: '0.0', text: 'delay(5);' }, broken).text).toBe('void loop() {\n  delay(5);\n  a();\n}\n');
  });
});

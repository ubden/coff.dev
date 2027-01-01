import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import { build, type Language } from '@coff/sketch';
import { describe, expect, it } from 'vitest';
import { applied, before, behind, difference, placeAt } from '../src/code/cm-edit.ts';
import { findingsIn as within } from '../src/code/cm-findings.ts';

const board = (path: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../boards', path, 'board.json'), 'utf8')) as Item;
const uno = board('arduino/uno-r3');
const pico = board('raspberry-pi/pico');

/** A computer with a lot to do must not find fewer mistakes here. */
const findingsIn = (source: string, item: Item, language: Language) => within(source, item, language, undefined, Infinity);

/** Presses the first button again and again. The program is read anew after each. */
function mended(source: string, language: Language = 'arduino', item = language === 'python' ? pico : uno): string {
  for (let i = 0; i < 9; i++) {
    const found = findingsIn(source, item, language).find((f) => f.fixes[0]);
    if (!found) return source;
    source = applied(source, found.fixes[0]!.edit.changes);
  }
  throw new Error(`no end: ${source}`);
}
const sketch = (lines: string, top = '') => `${top}void setup() {\n  ${lines}\n}\n\nvoid loop() {\n}\n`;
/** A mistake in `setup` and what the button makes of it. */
function mends(wrong: string, right: string, top = '', topAfter = top): void {
  const after = mended(sketch(wrong, top));
  expect(after).toBe(sketch(right, topAfter));
  expect(build(after, uno).problem).toBeUndefined();
}
function mendsPython(wrong: string, right: string): void {
  expect(mended(wrong, 'python')).toBe(right);
  expect(build(right, pico, 'python').problem).toBeUndefined();
}

describe('places in a text', () => {
  it('turns lines into places and back through changes', () => {
    expect(placeAt('ab\ncd\n', 2, 2)).toBe(4);
    expect(placeAt('ab\ncd', 1, 9)).toBe(2);
    expect(placeAt('ab', 7, 1)).toBe(2);
    const changes = [{ from: 1, to: 2, insert: 'xyz' }];
    expect(applied('abc', changes)).toBe('axyzc');
    expect([0, 1, 3, 4, 5].map((at) => before(at, changes))).toEqual([0, undefined, undefined, 2, 3]);
  });

  it('finds the smallest change between two texts', () => {
    for (const [a, b] of [['', 'x'], ['x', ''], ['abcabc', 'abcXabc'], ['aaa', 'aaaa'], ['one two', 'one three two'], ['same', 'same']] as const) {
      const change = difference(a, b);
      expect(applied(a, change ? [change] : [])).toBe(b);
    }
    expect(difference('delay(500);', 'delay(200);')).toEqual({ from: 6, to: 7, insert: '2' });
  });

  it('puts small words behind the end of a statement', () => {
    const words = (line: string, after: string) => line.slice(0, behind(line, line.indexOf(after) + after.length));
    expect(words('led = 9;  // red', '9')).toBe('led = 9;');
    expect(words('OneWire(Pin(15)))', '15')).toBe('OneWire(Pin(15)))');
    expect(words('digitalWrite(9, HIGH);', '9')).toBe('digitalWrite(9');
  });
});

describe('mistakes in an Arduino program', () => {
  it('guesses no other short word', () => {
    // `sin` is one letter away from `pin`, and still nobody meant it.
    expect(findingsIn(sketch('pinMode(pin, OUTPUT);'), uno, 'arduino')[0]).toMatchObject({ level: 'wrong', fixes: [] });
  });

  it('knows a keyword that is written wrong, whatever its line looks like then', () => {
    mends('fro (int i = 0; i < 3; i++) delay(9);', 'for (int i = 0; i < 3; i++) delay(9);');
    mends('if (1 > 2) { } esle { }', 'if (1 > 2) { } else { }');
    mends('itn n = 1;\n  whlie (n < 3) n++;', 'int n = 1;\n  while (n < 3) n++;');
    mends('delay(9);', 'delay(9);', '#inclde <Servo.h>\n', '#include <Servo.h>\n');
    const [f] = findingsIn(sketch('retrun;'), uno, 'arduino');
    expect(f!.text).toEqual({ tr: '"retrun" bilinmiyor. "return" mi demek istedin?', en: '"retrun" is unknown. Did you mean "return"?' });
    // The own word of somebody is none, also when it looks like one.
    expect(findingsIn(sketch('int form = 3;\n  Serial.println(form)'), uno, 'arduino').map((f) => f.fixes[0]?.label.en)).toEqual(['Add a semicolon']);
  });

  it('puts a misspelled name right', () => {
    const [f] = findingsIn(sketch('digitalWrit(13, HIGH);'), uno, 'arduino');
    expect(f).toMatchObject({ level: 'wrong', from: 17, to: 28 });
    expect(f!.fixes[0]!.label).toEqual({ tr: 'digitalWrite yap', en: 'Change to digitalWrite' });
    mends('digitalWrit(13, HIGH);', 'digitalWrite(13, HIGH);');
    mends('digitalWrite(13, high);', 'digitalWrite(13, HIGH);');
    mends('Serial.printn(1);', 'Serial.print(1);');
    mends('Sting s = "a";', 'String s = "a";');
    mends('retrun;', 'return;');
  });

  it('marks several mistakes at once, each at its own place', () => {
    const source = sketch('pinMod(13, OUTPUT);\n  digitalWrit(13, HIGH)\n  dely(500);');
    const found = findingsIn(source, uno, 'arduino');
    expect(found.map((f) => source.slice(f.from, f.to))).toEqual(['pinMod', 'digitalWrit', ')', 'dely']);
    expect(build(mended(source), uno).problem).toBeUndefined();
  });

  it('adds what is missing', () => {
    mends('int a = 5\n  a++;', 'int a = 5;\n  a++;');
    mends('delay(100;', 'delay(100);');
    mends('delay(100', 'delay(100);');
    mends('millis;', 'millis();');
    mends('Serial.println("a);', 'Serial.println("a");');
    mends('s.attach(9);', 's.attach(9);', 'Servo s;\n', '#include <Servo.h>\nServo s;\n');
    mends('Wire.begin();', 'Wire.begin();', '// Clock\n', '// Clock\n#include <Wire.h>\n');
    mends('count = 5;', 'int count = 5;');
    expect(mended('void setup() {\n}\n')).toBe('void setup() {\n}\n\nvoid loop() {\n}\n');
    expect(mended('void setup() {\n  delay(5);\n\nvoid loop() {\n}\n')).toBe('void setup() {\n  delay(5);\n}\n\nvoid loop() {\n}\n');
  });

  it('changes what stands there by mistake', () => {
    mends('delay(5);', 'delay(5);', '#include <Servoo.h>\n', '#include <Servo.h>\n');
    mends('if (a = 1) {}', 'if (a == 1) {}', 'int a;\n');
    mends('a == 1;', 'a = 1;', 'int a;\n');
    mends('if (a == 1); { }', 'if (a == 1) { }', 'int a;\n');
    mends('if (a == 1) then {}', 'if (a == 1) {}', 'int a;\n');
    mends('float x = 1 / 2;', 'float x = 1.0 / 2;');
    mends('String s = "a" + 5;', 'String s = String("a") + 5;');
    mends('int b = 3;\n  int b = 4;', 'int b = 3;\n  b = 4;');
    mends('for (int i = 0, i < 5, i++) {}', 'for (int i = 0; i < 5; i++) {}');
    mends('Serial.println(“a”);', 'Serial.println("a");');
    expect(mended('void setup() {\n}\nvoid lop() {\n}\n')).toBe('void setup() {\n}\nvoid loop() {\n}\n');
  });

  it('knows what people write who know another language', () => {
    mends('if (1 => 2) {}', 'if (1 >= 2) {}');
    mends('if (1 =< 2) {}', 'if (1 <= 2) {}');
    mends('if (digitalRead(2) = HIGH) {}', 'if (digitalRead(2) == HIGH) {}');
    mends('if (1 > 2) {} elseif (2 > 1) {}', 'if (1 > 2) {} else if (2 > 1) {}');
    mends('while true {}', 'while (true) {}');
    mends('if digitalRead(2) == HIGH {}', 'if (digitalRead(2) == HIGH) {}');
    mends('for (int i = 0; i < 5, i++) {}', 'for (int i = 0; i < 5; i++) {}');
    mends('for (i = 0; i < 5; i++) {}', 'for (int i = 0; i < 5; i++) {}');
    mends('integer x = 3;', 'int x = 3;');
    mends('# a note', '// a note');
    mends('print("a");', 'Serial.print("a");');
    mends("Serial.println('hello');", 'Serial.println("hello");');
    mends('char c = "a";', "char c = 'a';");
    mends('Serial.println("a" + "b");', 'Serial.println(String("a") + "b");');
    mends('digitalWrite(D13, HIGH);', 'digitalWrite(13, HIGH);');
    mends('delay(5);', 'delay(5);', '#define LED = 13;\n', '#define LED 13\n');
    mends('delay(5);', 'delay(5);', '#include Servo.h\n', '#include <Servo.h>\n');
    mends('delay(5);', 'delay(5);', 'include <Servo.h>\n', '#include <Servo.h>\n');
    mends('delay(5);', 'delay(5);', '#include <Servo>\n', '#include <Servo.h>\n');
  });

  it('knows brackets, signs and quotes that are missing, too many or of the wrong kind', () => {
    mends('pinMode 13, OUTPUT;', 'pinMode(13, OUTPUT);');
    mends('delay 100', 'delay(100);');
    mends('int a = analogRead A0;', 'int a = analogRead(A0);');
    mends('delay[100];', 'delay(100);');
    mends('pinMode(13 OUTPUT);', 'pinMode(13, OUTPUT);');
    mends('digitalWrite(13, HIGH));', 'digitalWrite(13, HIGH);');
    mends('if (digitalRead(2) == HIGH { delay(5); }', 'if (digitalRead(2) == HIGH) { delay(5); }');
    mends('delay(1000):', 'delay(1000);');
    mends('float f = 3,14;', 'float f = 3.14;');
    mends('int led 5;', 'int led = 5;');
    mends('int a[3] = {1, 2, 3;', 'int a[3] = {1, 2, 3};');
    mends('Serial.println(hello");', 'Serial.println("hello");');
    mends('Serial.println("hello\');', 'Serial.println("hello");');
    mends('Serial.println(hello);', 'Serial.println("hello");');
    mends('Serial.println(hello you);', 'Serial.println("hello you");');
    mends('if (1 > 2) {\n    delay(5);\n  else {\n    delay(6);\n  }', 'if (1 > 2) {\n    delay(5);\n  } else {\n    delay(6);\n  }');
    mends('if (1 > 2)\n    delay(5);\n    delay(6);\n  }', 'if (1 > 2) {\n    delay(5);\n    delay(6);\n  }');
    const loop = '\n\nvoid loop() {\n}\n';
    for (const top of ['void setup {\n}', 'setup() {\n}']) expect(mended(top + loop)).toBe(`void setup() {\n}${loop}`);
    expect(mended(`void setup();\n{\n}${loop}`)).toBe(`void setup()\n{\n}${loop}`);
    expect(mended(`void setup()\n  delay(5);\n}${loop}`)).toBe(`void setup() {\n  delay(5);\n}${loop}`);
  });

  it('writes names without the letters that C++ does not know, everywhere at once', () => {
    mends('int ışık = 3;\n  delay(ışık); // ışık\n  Serial.println("ışık");', 'int isik = 3;\n  delay(isik); // ışık\n  Serial.println("ışık");');
    mends('İnt a = 5;', 'int a = 5;');
    mends('dıgıtalWrite(13, HIGH);', 'digitalWrite(13, HIGH);');
  });

  it('makes the object that a program talks to', () => {
    mends('servo.write(90);', 'servo.write(90);', '', '#include <Servo.h>\nServo servo;\n');
    mends('servo.write(90);', 'servo.write(90);', '#include <Servo.h>\n', '#include <Servo.h>\nServo servo;\n');
  });

  it('marks a line that breaks off where it does, and not the bracket below it', () => {
    const about = (line: string) => {
      const source = `void setup() {\n  ${line}\n}\nvoid loop() {}\n`;
      const [f] = findingsIn(source, uno, 'arduino');
      return [source.slice(f!.from, f!.to), f!.text.en];
    };
    expect(about('Serial.')).toEqual(['.', 'A name follows after ".".']);
    expect(about('int a = // one')).toEqual(['=', 'This line is not finished: a value is missing after "=".']);
    expect(about('int a = 3 +')).toEqual(['+', 'This line is not finished: a value is missing after "+".']);
    expect(about('if (a > 1)')).toEqual(['if (a > 1)', 'A command to run has to follow below this line.']);
    mends('return', 'return;');
  });

  it('knows a sign that only opened the list', () => {
    mends('@Servo-motor', '');
    expect(findingsIn('while True:\n    @OLED-screen\n    pass', pico, 'python')[0]).toMatchObject({ from: 16, to: 28, text: { en: '"@" only opens a list and does not stay in the program. To open the list again: Ctrl+Space' } });
  });

  it('offers no button that does not help', () => {
    for (const line of ['repeat (5) { }', 'int 5 = 3;', 'else { }', 'digitalRead(A9);', 'x++;']) expect(findingsIn(sketch(line), uno, 'arduino')[0]).toMatchObject({ level: 'wrong', fixes: [] });
  });

  it('comes to an end, whatever letter is lost', () => {
    const source = sketch('int led = 9;\n  if (digitalRead(2) == HIGH) {\n    Serial.println("on");\n  }');
    for (let i = 0; i < source.length; i += 3) mended(source.slice(0, i) + source.slice(i + 1));
  }, 60_000);

  it('does not guess a name of one letter', () => {
    const [f] = findingsIn(sketch('delay(x);'), uno, 'arduino');
    expect(f!.text.en).not.toMatch(/mean/);
    mends('x = 5;', 'int x = 5;');
  });

  it('finds nothing in a program that is fine', () => {
    expect(findingsIn(sketch('delay(5);'), uno, 'arduino')).toEqual([]);
  });
});

describe('mistakes in a MicroPython program', () => {
  it('puts misspelled names right', () => {
    mendsPython('prnt("a")', 'print("a")');
    mendsPython('import tme\ntime.sleep(1)', 'import time\ntime.sleep(1)');
    mendsPython('while true:\n    pass', 'while True:\n    pass');
    mendsPython('While True:\n    pass', 'while True:\n    pass');
    mendsPython('form time import sleep\nfro i in range(3):\n    sleep(1)', 'from time import sleep\nfor i in range(3):\n    sleep(1)');
    mendsPython('if 1 > 2:\n    pass\nesle:\n    pass', 'if 1 > 2:\n    pass\nelse:\n    pass');
  });

  it('brings in what is missing at the top', () => {
    mendsPython('led = Pin(15, Pin.OUT)', 'from machine import Pin\nled = Pin(15, Pin.OUT)');
    mendsPython('from machine import Pin\nadc = ADC(26)', 'from machine import Pin, ADC\nadc = ADC(26)');
    mendsPython('# Clock\ntime.sleep(1)', '# Clock\nimport time\ntime.sleep(1)');
    mendsPython('import time\nled = Pin(15, Pin.OUT)', 'import time\nfrom machine import Pin\nled = Pin(15, Pin.OUT)');
  });

  it('knows how the lines of Python are built', () => {
    mendsPython('while True\n    pass', 'while True:\n    pass');
    mendsPython('if 1:\npass', 'if 1:\n    pass');
    mendsPython('a = 1\n  print(a)', 'a = 1\nprint(a)');
    mendsPython('a = 1\nif a = 1:\n    pass', 'a = 1\nif a == 1:\n    pass');
    mendsPython('a = 1\na == 2', 'a = 1\na = 2');
    mendsPython('print "a"', 'print("a")');
    mendsPython('a = [1, 2', 'a = [1, 2]');
    mendsPython('if len("a":\n    pass', 'if len("a"):\n    pass');
    mendsPython('print("a', 'print("a")');
    mendsPython('a = 1 && 2', 'a = 1 and 2');
    mendsPython('a = 1\nif a:\n    pass\nelse if a > 2:\n    pass', 'a = 1\nif a:\n    pass\nelif a > 2:\n    pass');
    mendsPython('// a\na = 1', '# a\na = 1');
    mendsPython('i = 0\ni++', 'i = 0\ni += 1');
    mendsPython('print(“a”)', 'print("a")');
  });

  it('knows what people write who come from C++', () => {
    mendsPython('int x = 5', 'x = 5');
    mendsPython('for (int i = 0; i < 5; i++) {\n    print(i)\n}', 'for i in range(5):\n    print(i)\n');
    mendsPython('while True {\n    pass\n}', 'while True:\n    pass\n');
    mendsPython('for i in range 5:\n    pass', 'for i in range(5):\n    pass');
    mendsPython('delay(1000)', 'import time\ntime.sleep_ms(1000)');
    mendsPython('function f():\n    pass', 'def f():\n    pass');
    mendsPython('def f:\n    pass', 'def f():\n    pass');
    mendsPython('if 1 => 2:\n    pass', 'if 1 >= 2:\n    pass');
    mendsPython('x = 3,14', 'x = 3.14');
  });

  it('lines up what stands too far in or out', () => {
    mendsPython('while True:\n    print(1)\n  print(2)', 'while True:\n    print(1)\n    print(2)');
    mendsPython('if 1:\n    print(1)\n    else:\n    print(2)', 'if 1:\n    print(1)\nelse:\n    print(2)');
    mendsPython('def f():\n', 'def f():\n    pass\n');
  });

  it('knows quotes and brackets that are wrong', () => {
    mendsPython("print('it's')", 'print("it\'s")');
    mendsPython('print(\'a")', "print('a')");
    mendsPython('print("a"))', 'print("a")');
    mendsPython('print(hello)', 'print("hello")');
  });

  it('looks behind the dot and into imports', () => {
    const top = 'import time\nfrom machine import Pin\nled = Pin(15, Pin.OUT)\n';
    mendsPython(`${top}led.vaule(1)`, `${top}led.value(1)`);
    mendsPython(`${top}led.On()`, `${top}led.on()`);
    mendsPython(`${top}time.slep(1)`, `${top}time.sleep(1)`);
    mendsPython('from machine import Pin\nled = Pin(15, Pin.Out)', 'from machine import Pin\nled = Pin(15, Pin.OUT)');
    mendsPython('from machine import pin, PWM', 'from machine import Pin, PWM');
    mendsPython('from machin import Pin', 'from machine import Pin');
    mendsPython('import machin', 'import machine');
    // Without a name that is near there is no button, and what a program puts there itself is known to it.
    expect(findingsIn(`${top}time.delay(1)`, pico, 'python')).toMatchObject([{ level: 'odd', fixes: [], text: { en: '"time" has no "delay" here.' } }]);
    expect(findingsIn('class Lamp:\n    pass\nlamp = Lamp()\nlamp.count = 5\nprint(lamp.count)', pico, 'python')).toEqual([]);
    // The whole name counts, also in front of an equals sign.
    const pi = 'from gpiozero import LED, Button\nled = LED(17)\nbutton = Button(2)\nbutton.when_pressed = led.on\nbutton.when_released = led.off\n';
    expect(findingsIn(pi, board('raspberry-pi/5'), 'python')).toEqual([]);
  });

  it('comes to an end here too, whatever letter is lost', () => {
    const source = 'from machine import Pin\nled = Pin(15, Pin.OUT)\nwhile True:\n    if led.value() == 1:\n        print("on")\n    else:\n        led.on()\n';
    for (let i = 0; i < source.length; i += 3) mended(source.slice(0, i) + source.slice(i + 1), 'python');
  }, 60_000);

  it('marks names it does not know as odd, because the board may know them', () => {
    expect(findingsIn('prnt("a")\n', pico, 'python')[0]).toMatchObject({ level: 'odd', from: 0, to: 4 });
  });
});

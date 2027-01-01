import type { Item } from '@coff/catalog';
import { Bench, type OwnLibrary, type ProgramFile } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { build as desk } from '../../project/test/desk.ts';
import { build, lineOf, placed, Rig, type Language } from '../src/index.ts';

const UNO = 'arduino/uno-r3';
const PICO = 'raspberry-pi/pico';

type Texts = Record<string, string>;
const filesOf = (texts: Texts): ProgramFile[] => Object.entries(texts).map(([name, text]) => ({ name, text }));
const library = (name: string, texts: Texts, language?: 'python'): OwnLibrary => ({ name, ...(language && { language }), files: filesOf(texts) });

interface Options {
  libraries?: OwnLibrary[];
  board?: string;
  language?: Language;
}

/** Reads a program with its files. */
function read(main: string, texts: Texts = {}, { libraries = [], board = UNO, language }: Options = {}) {
  const { project, items } = desk({ u: board }, []);
  const built = build(main, items.get(board) as Item, language, { files: filesOf(texts), libraries });
  return { built, start: () => new Rig(new Bench(project, items), new Map([['u', built.program!]])) };
}
/** What a program prints in half a second. */
function says(main: string, texts: Texts = {}, options: Options = {}): string[] {
  const { built, start } = read(main, texts, options);
  if (built.problem) throw new Error(`${built.problem.file ?? 'main'}:${built.problem.line} ${built.problem.text.en}`);
  const rig = start();
  rig.run(0.5);
  const [board] = rig.controllers;
  if (board!.problem) throw new Error(`${board!.problem.file ?? 'main'}:${board!.problem.line} ${board!.problem.text.en}`);
  return board!.text.replace(/\r/g, '').replace(/>>> $/, '').trimEnd().split('\n');
}
/** Where a program is wrong, and the English and the Turkish sentence about it. */
function wrong(main: string, texts: Texts = {}, options: Options = {}): [place: string, en: string, tr: string] {
  const { built, start } = read(main, texts, options);
  let { problem } = built;
  if (!problem) {
    const rig = start();
    rig.run(0.5);
    ({ problem } = rig.controllers[0]!);
  }
  if (!problem) throw new Error('nothing is wrong');
  return [`${problem.file ?? 'main'}:${problem.line}`, problem.text.en, problem.text.tr];
}

const LAMP_H = `#ifndef LAMP_H
#define LAMP_H

#include <Arduino.h>

class Lamp {
public:
  explicit Lamp(uint8_t pin, unsigned long every = 100);
  void begin();
  void update();
  int count() const { return changes; }
  static int made;
private:
  uint8_t pin;
  unsigned long every;
  unsigned long last = 0;
  bool on = false;
  int changes = 0;
};

#endif
`;
const LAMP_CPP = `#include "Lamp.h"

int Lamp::made = 0;

Lamp::Lamp(uint8_t pin, unsigned long every) : pin(pin), every(every) {
  made++;
}

void Lamp::begin() {
  pinMode(pin, OUTPUT);
}

void Lamp::update() {
  if (millis() - last < every) return;
  last = millis();
  on = !on;
  changes++;
  digitalWrite(pin, on);
}
`;

describe('a sketch with files of its own', () => {
  it('has a class in a header and a .cpp file', () => {
    const main = `#include "Lamp.h"

Lamp red(13);
Lamp green(12, 200);

void setup() {
  Serial.begin(115200);
  red.begin();
  green.begin();
  while (millis() < 450) {
    red.update();
    green.update();
  }
  Serial.println(red.count());
  Serial.println(green.count());
  Serial.println(Lamp::made);
}

void loop() {}
`;
    expect(says(main, { 'Lamp.h': LAMP_H, 'Lamp.cpp': LAMP_CPP })).toEqual(['4', '2', '2']);
  });

  it('joins its tabs in the order of their names, and needs no announcements', () => {
    const main = 'int level = 1;\nvoid setup() { Serial.begin(115200); show(twice(level)); }\nvoid loop() {}\n';
    expect(says(main, { 'zeta.ino': 'void show(int n) { Serial.println(n + offset); }', 'alpha.ino': 'int offset = 40;\nint twice(int n) { return n * 2; }' })).toEqual(['42']);
    // Variables have no such help: this one stands in a later tab.
    expect(wrong(`${main}int bad() { return offset; }`, { 'zeta.ino': 'int offset = 40;\nint twice(int n) { return n; }\nvoid show(int n) {}' })).toEqual(['main:4', expect.stringContaining('offset'), expect.stringContaining('zeta.ino')]);
  });

  it('includes a header once, with a guard or with #pragma once', () => {
    const texts = { 'pins.h': '#pragma once\nconst int LED = 9;\nenum Mode { SLOW, FAST };\nstruct Step { int angle; int ms; };\n', 'steps.h': '#pragma once\n#include "pins.h"\nconst Step STEPS[] = {{0, 100}, {90, 200}};\n', 'run.cpp': '#include "steps.h"\n#include "pins.h"\nint total() { int n = 0; for (const Step& s : STEPS) n += s.ms; return n + LED + FAST; }\n' };
    expect(says('#include "pins.h"\n#include "steps.h"\n#include "steps.h"\nint total();\nvoid setup() { Serial.begin(115200); Serial.println(total()); Serial.println(STEPS[1].angle); }\nvoid loop() {}', texts)).toEqual(['310', '90']);
  });

  it('shares variables with extern and keeps static ones apart', () => {
    const texts = {
      'state.h': '#pragma once\nextern int counter;\nextern const char* const NAMES[];\nvoid bump();\nint hidden();\n',
      'state.cpp': '#include "state.h"\nint counter = 5;\nextern const char* const NAMES[] = {"one", "two"};\nstatic int calls = 0;\nstatic int step() { return 2; }\nvoid bump() { counter += step(); calls++; }\nint hidden() { return calls; }\n',
      'other.cpp': '#include "state.h"\nstatic int calls = 100;\nnamespace { int step() { return 1000; } }\nint more() { calls++; return calls + step(); }\n',
    };
    const main = '#include "state.h"\nint more();\nstatic int calls = 7;\nvoid setup() { Serial.begin(115200); bump(); bump(); Serial.println(counter); Serial.println(hidden()); Serial.println(more()); Serial.println(calls); Serial.println(NAMES[1]); }\nvoid loop() {}';
    expect(says(main, texts)).toEqual(['9', '2', '1101', '7', 'two']);
  });

  it('gives every file that includes a header its own copy of a static variable in it', () => {
    const texts = { 'count.h': '#pragma once\nstatic int seen = 0;\ninline int see() { return ++seen; }\nstatic int saw() { return ++seen; }\n', 'b.cpp': '#include "count.h"\nint b() { saw(); saw(); return seen; }\n' };
    expect(says('#include "count.h"\nint b();\nvoid setup() { Serial.begin(115200); saw(); Serial.println(b()); Serial.println(seen); }\nvoid loop() {}', texts)).toEqual(['2', '1']);
  });

  it('knows macros of its headers and changes what they bring', () => {
    const texts = { 'config.h': '#pragma once\n#define FACTOR 3\n#define JOIN(a, b) a##b\n#define NAME(x) #x\n#ifdef BIG\n#define SIZE 100\n#else\n#define SIZE 10\n#endif\n' };
    expect(says('#define BIG\n#include "config.h"\nint JOIN(speed, 1) = FACTOR * SIZE;\nvoid setup() { Serial.begin(115200); Serial.println(speed1); Serial.println(NAME(hello)); }\nvoid loop() {}', texts)).toEqual(['300', 'hello']);
    // A macro of the sketch does not reach into a .cpp file.
    expect(says('#define BIG\n#include "config.h"\nint size();\nvoid setup() { Serial.begin(115200); Serial.println(size()); }\nvoid loop() {}', { ...texts, 'size.cpp': '#include "config.h"\nint size() { return SIZE; }' })).toEqual(['10']);
  });

  it('finds files in folders, and includes data in the middle of a list', () => {
    const texts = { 'src/tones/notes.h': '#pragma once\n#define C4 262\n#include "../common.h"\n', 'src/common.h': '#pragma once\ntypedef unsigned int uint;\n', 'src/tones/play.cpp': '#include "notes.h"\nuint first() { return C4; }\n', 'numbers.txt': '1, 2, 3,\n4\n' };
    expect(says('#include "src/tones/notes.h"\nuint first();\nconst int LIST[] = {\n#include "numbers.txt"\n};\nvoid setup() { Serial.begin(115200); Serial.println(first()); Serial.println(sizeof(LIST) / sizeof(LIST[0])); }\nvoid loop() {}', texts)).toEqual(['262', '4']);
  });

  it('writes templates and inline functions in headers', () => {
    const texts = { 'Ring.h': '#pragma once\ntemplate <typename T, int N> class Ring {\npublic:\n  void push(T v) { items[head++ % N] = v; }\n  T sum() const;\nprivate:\n  T items[N] = {};\n  int head = 0;\n};\ntemplate <typename T, int N> T Ring<T, N>::sum() const { T s = 0; for (int i = 0; i < N; i++) s += items[i]; return s; }\n', 'use.cpp': '#include "Ring.h"\nfloat mean() { Ring<float, 2> r; r.push(1.5); r.push(2.5); return r.sum() / 2; }\n' };
    expect(says('#include "Ring.h"\nfloat mean();\nRing<int, 3> ring;\nvoid setup() { Serial.begin(115200); for (int i = 0; i < 5; i++) ring.push(i); Serial.println(ring.sum()); Serial.println(mean()); }\nvoid loop() {}', texts)).toEqual(['9', '2.00']);
  });

  it('calls a function of a .c file through extern "C"', () => {
    const texts = { 'sum.h': '#ifndef SUM_H\n#define SUM_H\n#ifdef __cplusplus\nextern "C" {\n#endif\nint sum(int a, int b);\n#ifdef __cplusplus\n}\n#endif\n#endif\n', 'sum.c': '#include "sum.h"\nint sum(int a, int b) { return a + b; }\n' };
    expect(says('#include "sum.h"\nvoid setup() { Serial.begin(115200); Serial.println(sum(2, 3)); }\nvoid loop() {}', texts)).toEqual(['5']);
    expect(wrong('int sum(int a, int b);\nvoid setup() { sum(2, 3); }\nvoid loop() {}', { 'sum.c': 'int sum(int a, int b) { return a + b; }' })[1]).toContain('extern "C"');
  });

  it('has only a .cpp file that uses a built-in library', () => {
    const texts = { 'Arm.h': '#pragma once\n#include <Servo.h>\nclass Arm {\npublic:\n  void begin(int pin);\n  int where();\nprivate:\n  Servo servo;\n};\n', 'Arm.cpp': '#include "Arm.h"\nvoid Arm::begin(int pin) { servo.attach(pin); servo.write(45); }\nint Arm::where() { return servo.read(); }\n' };
    expect(says('#include "Arm.h"\nArm arm;\nvoid setup() { Serial.begin(115200); arm.begin(9); Serial.println(arm.where()); }\nvoid loop() {}', texts)).toEqual(['45']);
  });
});

describe('mistakes in further files', () => {
  const main = '#include "Lamp.h"\nLamp red(13);\nvoid setup() {}\nvoid loop() {}\n';
  it('names the file and the line', () => {
    expect(wrong(main, { 'Lamp.h': LAMP_H, 'Lamp.cpp': LAMP_CPP.replace('changes++;', 'changes++') })[0]).toMatch(/^Lamp\.cpp:1[67]$/);
    expect(wrong(main, { 'Lamp.h': LAMP_H.replace('int count()', 'int cuont('), 'Lamp.cpp': LAMP_CPP })[0]).toBe('Lamp.h:11');
    expect(wrong(main, { 'Lamp.h': LAMP_H, 'Lamp.cpp': LAMP_CPP.replace('digitalWrite(pin, on)', 'digitalWrite(pim, on)') })).toEqual(['Lamp.cpp:18', expect.stringContaining('"pim"'), expect.stringContaining('"pim"')]);
  });
  it('says so when a .cpp file has no Arduino.h', () => {
    const [place, en, tr] = wrong('void blink();\nvoid setup() { blink(); }\nvoid loop() {}', { 'blink.cpp': 'void blink() {\n  digitalWrite(13, HIGH);\n}\n' });
    expect(place).toBe('blink.cpp:2');
    expect(en).toBe('Write #include <Arduino.h> at the top of blink.cpp to use "digitalWrite".');
    expect(tr).toBe('"digitalWrite" için blink.cpp dosyasının en üstüne #include <Arduino.h> yaz.');
  });
  it('knows where a name is that this file does not see', () => {
    expect(wrong('void setup() { Serial.println(speed); }\nvoid loop() {}', { 'motor.cpp': 'int speed = 3;' })).toEqual(['main:1', expect.stringMatching(/motor\.cpp.*extern int speed;/), expect.stringMatching(/motor\.cpp.*extern int speed;/)]);
    expect(wrong('void setup() { go(); }\nvoid loop() {}', { 'motor.h': '#pragma once\nvoid go();', 'motor.cpp': '#include "motor.h"\nvoid go() {}' })[1]).toContain('#include "motor.h"');
  });
  it('says so when something stands in two files, or in none', () => {
    expect(wrong('void go() {}\nvoid setup() {}\nvoid loop() {}', { 'a.cpp': 'void go() {}' })).toEqual(['a.cpp:1', expect.stringContaining('go'), expect.any(String)]);
    expect(wrong('#include "a.h"\nvoid setup() { n = 2; }\nvoid loop() {}', { 'a.h': '#pragma once\nint n = 1;', 'a.cpp': '#include "a.h"\nint two() { return n; }' })[1]).toContain('extern');
    expect(wrong('#include "a.h"\nvoid setup() { go(); }\nvoid loop() {}', { 'a.h': '#pragma once\nvoid go();' })[1]).toMatch(/"go" is announced|go/);
    expect(wrong('extern int n;\nvoid setup() { n = 1; }\nvoid loop() {}')[1]).toContain('no file defines it');
  });
  it('helps with a header that is not there', () => {
    expect(wrong('#include "lamp.h"\nvoid setup() {}\nvoid loop() {}', { 'Lamp.h': LAMP_H })).toEqual(['main:1', '"lamp.h" was not found. The file is called "Lamp.h". Upper and lower case have to match too.', expect.any(String)]);
    expect(wrong('#include <Lamp.h>\nvoid setup() {}\nvoid loop() {}', { 'Lamp.h': LAMP_H })[1]).toContain('with quotes');
    expect(wrong('#include "Nothing.h"\nvoid setup() {}\nvoid loop() {}')[1]).toContain('There is no file "Nothing.h"');
    // A file in a folder does not see those beside the program, as in the Arduino IDE.
    expect(wrong('#include "src/a.h"\nvoid setup() {}\nvoid loop() {}', { 'src/a.h': '#include "pins.h"\n', 'pins.h': '' })).toEqual(['src/a.h:1', '"pins.h" does not lie in the folder of this file, but in another folder. Write it like this: #include "../pins.h"', expect.any(String)]);
    expect(wrong('#include "a.h"\nvoid setup() {}\nvoid loop() {}', { 'src/a.h': '' })[1]).toContain('beside the program, but in another folder. Write it like this: #include "src/a.h"');
    expect(wrong('#include "a.h"\nvoid setup() {}\nvoid loop() {}', { 'a.h': '#include "a.h"\nint x;\n' })[0]).toMatch(/^a\.h:/);
  });
  it('names the file when the program stops, and in its notes', () => {
    expect(wrong('int list(int i);\nvoid setup() { list(500); }\nvoid loop() {}', { 'list.cpp': '\nint list(int i) {\n  int a[4] = {1, 2, 3, 4};\n  return a[i];\n}\n' })[0]).toBe('list.cpp:4');
  });
});

describe('stopping in a further file', () => {
  it('stands on lines of every file', () => {
    const { built, start } = read('#include "Lamp.h"\nLamp red(13, 10);\nvoid setup() {}\nvoid loop() {\n  red.update();\n}\n', { 'Lamp.h': LAMP_H, 'Lamp.cpp': LAMP_CPP });
    const { program } = built;
    const line = lineOf(program!.files, 'Lamp.cpp', 17)!;
    expect(program!.lines.has(line)).toBe(true);
    const rig = start();
    const { machine: engine } = rig.controllers[0]!;
    engine.stops = new Set([line]);
    rig.run(0.1);
    expect(engine.halted).toBe(true);
    expect(placed({ line: engine.line, col: 1, length: 1 }, program!.files)).toMatchObject({ file: 'Lamp.cpp', line: 17 });
  });
});

const KNOB = library('Knob', {
  'library.properties': 'name=Knob\nversion=1.0.0\nsentence=Reads a knob.\narchitectures=*\n',
  'src/Knob.h': '#ifndef Knob_h\n#define Knob_h\n#include "Arduino.h"\n#include "inner/smooth.h"\nclass Knob {\n  public:\n    Knob(int pin);\n    int read();\n    int unused() { return strange(3); }\n  private:\n    int _pin;\n    Smooth _smooth;\n};\n#endif\n',
  'src/Knob.cpp': '#include "Knob.h"\n\nstatic int scale = 2;\n\nKnob::Knob(int pin) {\n  _pin = pin;\n}\n\nint Knob::read() {\n  return _smooth.add(_pin) * scale;\n}\n',
  'src/inner/smooth.h': '#pragma once\nstruct Smooth { int last = 0; int add(int v); };\n',
  'src/inner/smooth.cpp': '#include "smooth.h"\nint Smooth::add(int v) { last = (last + v) / 2; return last; }\n',
  'examples/Read/Read.ino': 'not a program',
});

describe('a library of the person', () => {
  const use = '#include <Knob.h>\nint scale = 50;\nKnob knob(8);\nvoid setup() { Serial.begin(115200); Serial.println(knob.read()); Serial.println(knob.read()); Serial.println(scale); }\nvoid loop() {}\n';
  it('is read like any other, with all its files', () => {
    expect(says(use, {}, { libraries: [KNOB] })).toEqual(['8', '12', '50']);
    expect(says(use.replace('<Knob.h>', '"Knob.h"'), {}, { libraries: [KNOB] })).toEqual(['8', '12', '50']);
  });
  it('costs nothing when nobody asks for it', () => {
    expect(says('void setup() { Serial.begin(115200); Serial.println(1); }\nvoid loop() {}', {}, { libraries: [library('Bad', { 'Bad.h': 'this is }}} nothing', 'Bad.cpp': '((((' })] })).toEqual(['1']);
  });
  it('says which file and line of it cannot be read', () => {
    const bad = library('Bad', { 'Bad.h': '#pragma once\nint good();\n', 'Bad.cpp': '#include "Bad.h"\nint good() {\n  asm volatile("nop");\n  return ((;\n}\n' });
    expect(wrong('#include <Bad.h>\nvoid setup() { good(); }\nvoid loop() {}', {}, { libraries: [bad] })[0]).toBe('libraries/Bad/Bad.cpp:4');
  });
  it('uses another library, and one that is built in', () => {
    const pair = library('Pair', { 'Pair.h': '#pragma once\n#include <Knob.h>\n#include <Servo.h>\nstruct Pair { Knob a = Knob(4); Servo s; int both(); };\n', 'Pair.cpp': '#include "Pair.h"\nint Pair::both() { s.attach(9); s.write(a.read()); return s.read(); }\n' });
    expect(says('#include <Pair.h>\nPair p;\nvoid setup() { Serial.begin(115200); Serial.println(p.both()); }\nvoid loop() {}', {}, { libraries: [pair, KNOB] })).toEqual(['4']);
  });
  it('lets the built-in one win, and a file of the sketch win over both', () => {
    const servo = library('Servo', { 'Servo.h': '#error old\n' });
    expect(says('#include <Servo.h>\nServo s;\nvoid setup() { Serial.begin(115200); s.attach(9); s.write(30); Serial.println(s.read()); }\nvoid loop() {}', {}, { libraries: [servo] })).toEqual(['30']);
    expect(says('#include "Servo.h"\nvoid setup() { Serial.begin(115200); Serial.println(MINE); }\nvoid loop() {}', { 'Servo.h': '#define MINE 4' }, { libraries: [servo] })).toEqual(['4']);
  });
  it('has the old form, with its files in the folder itself and in "utility"', () => {
    const old = library('Beep', { 'Beep.h': '#include "WProgram.h"\n', 'Beep2.h': '#include "utility/freq.h"\n#include <Arduino.h>\nint beep();\n', 'Beep.cpp': '#include "Beep2.h"\nint beep() { return freq(); }\n', 'utility/freq.h': 'int freq();\n', 'utility/freq.cpp': '#include "freq.h"\nint freq() { return 440; }\n' });
    expect(says('#include <Beep2.h>\nvoid setup() { Serial.begin(115200); Serial.println(beep()); }\nvoid loop() {}', {}, { libraries: [old] })).toEqual(['440']);
  });
  it('does not stop inside of a library', () => {
    const { built } = read(use, {}, { libraries: [KNOB] });
    expect([...built.program!.lines].every((l) => placed({ line: l, col: 1, length: 1 }, built.program!.files).file === undefined)).toBe(true);
  });
});

const TONES = `NOTES = {'C': 262, 'A': 440}


class Player:
    def __init__(self, pin):
        self.pin = pin
        self.played = []

    def play(self, name):
        self.played.append(NOTES[name])
        return len(self.played)
`;

describe('a program in MicroPython with modules', () => {
  const py = (main: string, texts: Texts = {}, libraries: OwnLibrary[] = []) => says(main, texts, { board: PICO, language: 'python', libraries });
  const bad = (main: string, texts: Texts = {}, libraries: OwnLibrary[] = []) => wrong(main, texts, { board: PICO, language: 'python', libraries });

  it('imports its own module', () => {
    expect(py('from tones import Player, NOTES\nimport tones\np = Player(15)\np.play("A")\nprint(p.play("C"), p.played, tones.NOTES["A"], tones.__name__, tones.__file__)', { 'tones.py': TONES })).toEqual(['2 [440, 262] 440 tones tones.py']);
  });
  it('imports packages, with and without points in front', () => {
    const texts = { 'robot/__init__.py': 'from .wheel import Wheel\nfrom . import names\nREADY = True\n', 'robot/wheel.py': 'from .names import LEFT\nclass Wheel:\n    side = LEFT\n', 'robot/names.py': 'LEFT = "left"\n', 'robot/arm/grip.py': 'from ..names import LEFT\nfrom .. import READY\nforce = 3\n' };
    expect(py('import robot\nfrom robot.names import LEFT\nimport robot.arm.grip as grip\nfrom robot.arm import grip as same\nprint(robot.Wheel.side, robot.READY, LEFT, grip.force, grip.LEFT, same is grip)', texts)).toEqual(['left True left 3 left True']);
    expect(bad('from .tones import NOTES', { 'tones.py': TONES })[1]).toContain('without the point');
  });
  it('runs boot.py before main.py, with the same variables', () => {
    expect(py('print("main", speed, __file__)', { 'boot.py': 'speed = 5\nprint("boot", __file__, __name__)\n' })).toEqual(['boot boot.py __main__', 'main 5 main.py']);
    expect(py('print("main")', { 'boot.py': 'import sys\nprint("stop")\nsys.exit()\n' })).toEqual(['stop']);
  });
  it('sees its files with open and os.listdir', () => {
    const texts = { 'names.txt': 'Ada\nCan\n', 'data/limits.json': '{"high": 30}', 'tones.py': TONES };
    expect(py('import os, json\nprint(os.listdir())\nprint(os.listdir("data"))\nwith open("names.txt") as f:\n    print([l.strip() for l in f])\nprint(json.load(open("/data/limits.json"))["high"])', texts)).toEqual(["['data', 'main.py', 'names.txt', 'tones.py']", "['limits.json']", "['Ada', 'Can']", '30']);
  });
  it('takes modules from its libraries, after those that are built in', () => {
    const libs = [library('display', { 'display/__init__.py': 'from .font import WIDTH\n', 'display/font.py': 'WIDTH = 8\n' }, 'python'), library('machine', { 'machine.py': 'raise ValueError("old")\n' }, 'python')];
    expect(py('import display, machine, os\nprint(display.WIDTH, display.__file__, os.listdir("lib"))', {}, libs)).toEqual(["8 /lib/display/__init__.py ['display', 'machine.py']"]);
  });
  it('can write a module and read it', () => {
    expect(py('import sys, os\nwith open("made.py", "w") as f:\n    f.write("x = 41\\n")\nimport made\nprint(made.x)\nos.mkdir("more")\nwith open("more/late.py", "w") as f:\n    f.write("y = 1\\n")\nsys.path.append("/more")\nimport late\nprint(late.y)')).toEqual(['41', '1']);
  });
  it('names the file of a mistake', () => {
    expect(bad('import tones', { 'tones.py': TONES.replace('(self, name):', '(self, name)') })[0]).toBe('tones.py:9');
    expect(bad('import tones\np = tones.Player(1)\np.play("X")', { 'tones.py': TONES })[0]).toBe('tones.py:10');
    const lib = library('tones', { 'tones.py': TONES }, 'python');
    // Inside of a library the person sees the line that called it.
    expect(bad('import tones\np = tones.Player(1)\np.play("X")', {}, [lib])[0]).toBe('main:3');
  });
  it('warns about names in every file, and about modules that are not there', () => {
    const { built } = read('import tones, robots\nprint(speeed)', { 'tones.py': 'def go():\n    return faster\n' }, { board: PICO, language: 'python' });
    expect(built.program!.warnings.map((w) => [w.file, w.line, w.text.en])).toEqual([[undefined, 1, expect.stringContaining('robots.py')], [undefined, 2, expect.stringContaining('speeed')], ['tones.py', 2, expect.stringContaining('faster')]]);
  });
  it('writes the file into the traceback', () => {
    const { start } = read('import tones\ntones.Player(1).play("X")', { 'tones.py': TONES }, { board: PICO, language: 'python' });
    const rig = start();
    rig.run(0.2);
    expect(rig.controllers[0]!.text.replace(/\r/g, '')).toBe('Traceback (most recent call last):\n  File "main.py", line 2, in <module>\n  File "tones.py", line 10, in play\nKeyError: X\n');
  });
  it('stops on lines of its modules', () => {
    const { built, start } = read('import tones\np = tones.Player(1)\nwhile True:\n    p.play("A")', { 'tones.py': TONES }, { board: PICO, language: 'python' });
    const line = lineOf(built.program!.files, 'tones.py', 10)!;
    expect(built.program!.lines.has(line)).toBe(true);
    const rig = start();
    const { machine: engine } = rig.controllers[0]!;
    engine.stops = new Set([line]);
    rig.run(0.1);
    expect(engine.halted).toBe(true);
    expect(engine.line).toBe(line);
  });
});

describe('a program in Python 3 with files', () => {
  const PI: Options = { board: 'raspberry-pi/4-model-b', language: 'python' };
  const py = (main: string, texts: Texts = {}) => says(main, texts, PI);
  const bad = (main: string, texts: Texts = {}) => wrong(main, texts, PI);
  const warned = (main: string, texts: Texts = {}, options = PI) => read(main, texts, options).built.program!.warnings.map((w) => `${w.file ?? 'main'}:${w.line} ${w.text.en}`);

  it('takes names over as Python does', () => {
    const texts = { 'robot/__init__.py': '__all__ = ["Arm", "grip"]\nfrom .arm import Arm\nhidden = 1\n', 'robot/arm.py': 'from ..shared import SIDE\nclass Arm:\n    side = SIDE\n', 'robot/grip.py': 'from . import arm\nfrom .arm import Arm as Base\nforce = 3\n', 'plain/one.py': 'N = 1\n', 'late.py': 'def __getattr__(name):\n    return name.upper()\n' };
    expect(py('import sys\nfrom robot import *\nprint(grip.force, "hidden" in globals(), grip.Base.__module__, sys.modules["robot.grip"] is grip)', { ...texts, 'robot/arm.py': 'class Arm:\n    pass\n' })).toEqual(['3 False robot.arm True']);
    expect(bad('import robot', texts)[1]).toContain('point');
    // A folder without __init__.py is a package as well, and a module may make up its names.
    expect(py('import plain.one, late\nprint(plain.one.N, late.hello)', texts)).toEqual(['1 HELLO']);
    expect(py('import sys\nsys.path.append("parts")\nimport gear\nprint(gear.N, gear.__file__)', { 'parts/gear.py': 'N = 8\n' })).toEqual(['8 /home/pi/parts/gear.py']);
  });
  it('opens an own file before a module of Python, but never in place of one that is built in', () => {
    const own = { 'random.py': 'mine = 1\n', 'time.py': 'mine = 1\n' };
    expect(py('import random, time\nprint(random.mine, hasattr(time, "mine"))', own)).toEqual(['1 False']);
    expect(bad('import random\nprint(random.randint(1, 6))', own)[1]).toContain('opened your own file random.py');
    expect(warned('import random, time', own)).toEqual([expect.stringMatching(/^main:1 Your file time\.py is never read/)]);
  });
  it('explains imports that go round in a circle, and points that are too many', () => {
    const [place, en, tr] = bad('import a', { 'a.py': 'from b import y\nx = 1\n', 'b.py': 'from a import x\ny = 2\n' });
    expect([place, en, tr]).toEqual(['b.py:1', expect.stringContaining('the files import each other'), expect.stringContaining('dosyalar birbirini import ediyor')]);
    expect(warned('import a', { 'a.py': 'from .b import y\n', 'b.py': 'y = 2\n' })).toEqual([expect.stringMatching(/^a\.py:1 .*Write it without the point here: from b import y$/)]);
  });
  it('offers the names of the file and the function with the mistake', () => {
    const lamp = 'brightness = 3\nclass Lamp:\n    def __init__(self):\n        self.pin = 4\n    def show(self):\n        distance = 1\n        return WHAT\n';
    const says = (what: string) => bad('distant = 1\nimport lamp\nlamp.Lamp().show()', { 'lamp.py': lamp.replace('WHAT', what) });
    expect(says('distanc')).toEqual(['lamp.py:7', expect.stringContaining('distance'), expect.any(String)]);
    expect(says('brightnes')[1]).toContain('brightness');
    expect(says('pin')[1]).toContain('self.pin');
  });
  it('shows the variables of the function in which it stands', () => {
    const { built, start } = read('import lamp\nfrom pathlib import Path\nn = 1\nlog = Path("a.txt")\nclass Own:\n    def __repr__(self):\n        print("seen")\n        return "x"\nown = Own()\nlamp.show(5)\nwhile True:\n    pass', { 'lamp.py': 'count = 2\ndef show(n):\n    double = n * 2\n    return double\n' }, PI);
    const rig = start();
    const [board] = rig.controllers;
    board!.machine.stops = new Set([lineOf(built.program!.files, 'lamp.py', 4)!]);
    rig.run(0.5);
    const values = (halted: boolean) => Object.fromEntries(built.program!.values(board!.machine, halted).map((v) => [v.name, v.value]));
    expect(board!.machine.halted).toBe(true);
    expect(values(true)).toMatchObject({ n: '5', double: '10', count: '2', log: "PosixPath('a.txt')", own: expect.stringMatching(/^<__main__\.Own object/) });
    expect(values(false)).toMatchObject({ n: '1' });
    expect(values(false)).not.toHaveProperty('double');
    // Looking at them changes nothing.
    expect([board!.machine.halted, board!.text]).toEqual([true, '']);
    expect(py('a = [1]\na.append(a)\nd = {}\nd["x"] = d\nprint(a, d)')).toEqual(["[1, [...]] {'x': {...}}"]);
  });
  it('knows modules in a package of MicroPython', () => {
    const on = { ...PI, board: PICO };
    expect(warned('import umqtt.simple', {}, on)).toEqual([]);
    expect(warned('import umqtt', {}, on)).toEqual([expect.stringContaining('umqtt.simple')]);
  });
});

describe('what cannot be read in a library', () => {
  it('is named with its file, its line and the reason', () => {
    const odd = (text: string) => library('Odd', { 'library.properties': 'name=Odd\n', 'src/Odd.h': '#pragma once\nint odd();\n', 'src/Odd.cpp': `#include "Odd.h"\n#include <Arduino.h>\nint odd() {\n${text}\n  return 1;\n}\n` });
    const say = (text: string) => wrong('#include <Odd.h>\nvoid setup() { odd(); }\nvoid loop() {}\n', {}, { libraries: [odd(text)] });
    expect(say('  asm volatile("sbi 5, 5");').slice(0, 2)).toEqual(['libraries/Odd/src/Odd.cpp:4', '"asm" works on a real board but not here yet.']);
    expect(say('  int n = 0;\nagain:\n  if (n++ < 3) goto again;').slice(0, 2)).toEqual(['libraries/Odd/src/Odd.cpp:5', '"goto" works on a real board but not here yet.']);
  });
});

describe('classes that are built on Print and Stream', () => {
  const LOUD = `#pragma once
#include <Arduino.h>
/** Passes everything on in large letters. */
class Loud : public Print {
 public:
  Loud(Print& to) : _to(to) {}
  size_t write(uint8_t c) override;
  using Print::write;
 private:
  Print& _to;
};
`;
  const library_ = library('Loud', { 'library.properties': 'name=Loud\n', 'src/Loud.h': LOUD, 'src/Loud.cpp': '#include "Loud.h"\nsize_t Loud::write(uint8_t c) { return _to.write(toupper(c)); }\n' });
  it('get print() for one function that writes a byte', () => {
    const lines = says(`#include <Loud.h>
Loud loud(Serial);
void show(Print& out) { out.print("n="); out.println(42); }
void send(Print* out) { out->println(F("address")); }
void setup() {
  Serial.begin(115200);
  loud.print("abc");
  loud.println(3.14159, 3);
  loud.print('x');
  loud.println(255, HEX);
  loud.write("raw\\n");
  show(loud);
  send(&loud);
  size_t n = loud.println(String("str") + 5);
  Serial.println(n);
  loud.println(true);
}
void loop() {}
`, {}, { libraries: [library_] });
    expect(lines).toEqual(['ABC3.142', 'XFF', 'RAW', 'N=42', 'ADDRESS', 'STR5', '6', '1']);
  });
  it('hand on whole texts where they can take them, and wait while they write', () => {
    const lines = says(`class Slow : public Print {
 public:
  int calls = 0;
  size_t write(uint8_t c) { calls++; delay(5); return Serial.write(c); }
  size_t write(const uint8_t* bytes, size_t count) { calls++; Serial.print("["); Serial.write(bytes, count); Serial.print("]"); return count; }
};
Slow slow;
void show(Print& out) { out.print("two"); out.print('3'); out.print(" four"); }
void setup() {
  Serial.begin(115200);
  slow.print("one");
  show(slow);
  Serial.println();
  Serial.println(slow.calls);
}
void loop() {}
`);
    expect(lines).toEqual(['[one][two]3[ four]', '4']);
  });
  it('stand where a function of a library wants a Print', () => {
    const lines = says(`#include <ArduinoJson.h>
class Count : public Print {
 public:
  int bytes = 0;
  size_t write(uint8_t c) override { bytes++; return Serial.write(c); }
};
Count count;
void setup() {
  Serial.begin(115200);
  JsonDocument doc;
  doc["lamp"] = 7;
  serializeJson(doc, count);
  Serial.println();
  Serial.println(count.bytes);
}
void loop() {}
`);
    expect(lines).toEqual(['{"lamp":7}', '10']);
  });
  it('are not taken for a Stream that a library reads', () => {
    expect(wrong('class Tape : public Print {\n public:\n  size_t write(uint8_t c) { return 1; }\n};\nTape tape;\nvoid listen(Stream& from) {}\nvoid setup() { listen(tape); }\nvoid loop() {}\n')).toEqual([expect.stringContaining('7'), expect.stringContaining('"Tape" cannot stand for a Stream here'), expect.stringContaining('Stream yerine')]);
  });
  it('say what is missing', () => {
    expect(wrong('class Panel : public Print {\n public:\n  int x = 0;\n};\nPanel panel;\nvoid setup() { panel.print(1); }\nvoid loop() {}\n')[1]).toContain('write');
  });
  it('read numbers and lines from a Stream of their own', () => {
    const lines = says(`class Tape : public Stream {
 public:
  const char* at = "one\\ntwo";
  int available() { return strlen(at); }
  int read() { return *at ? *at++ : -1; }
  int peek() { return *at ? *at : -1; }
  size_t write(uint8_t c) { return 1; }
};
Tape tape;
void setup() {
  Serial.begin(115200);
  tape.setTimeout(20);
  Serial.println(tape.readStringUntil('\\n'));
  Serial.println(tape.readString());
  Serial.println(tape.available());
}
void loop() {}
`);
    expect(lines).toEqual(['one', 'two', '0']);
  });
});

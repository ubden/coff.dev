import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import { wordsFor, wordsForPython } from '@coff/sketch';
import { EditorState } from '@codemirror/state';
import { EditorView, type DecorationSet } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import { COMMANDS } from '../src/commands.ts';
import { callAt, headersAt, paramsOf, patternOf, signatureAt } from '../src/code/cm-calls.ts';
import { isWritten } from '../src/code/cm-complete.ts';
import { applied, valueAt } from '../src/code/cm-edit.ts';
import { marks, setFindings } from '../src/code/cm-marks.ts';
import { back, brace, colon, enter, semicolon, tab, type Stroke } from '../src/code/cm-strokes.ts';
import { helpAt, suggest, wordStart } from '../src/writing.ts';

const board = (path: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../boards', path, 'board.json'), 'utf8')) as Item;
const uno = board('arduino/uno-r3');
const pico = board('raspberry-pi/pico');

/** The sign | is the cursor, before and after. */
function press(marked: string, key: (source: string, at: number) => Stroke | undefined): string | undefined {
  const at = marked.indexOf('|');
  const source = marked.replace('|', '');
  const s = key(source, at);
  const after = s && applied(source, [s.change]);
  return after && `${after.slice(0, s.cursor)}|${after.slice(s.cursor)}`;
}

describe('the line of help', () => {
  it('explains the word at the cursor, and shows no name without a word about it', () => {
    const source = '#include <Wire.h>\nint speed = 3;\nvoid setup() { Wire.begin(); }\nvoid loop() { speed++; }\n';
    const help = (word: string) => helpAt(wordsFor(uno, source), source, source.lastIndexOf(word) + 1, false);
    expect(help('Wire.begin')).toEqual({ name: 'Wire', way: undefined });
    expect(help('begin')?.way).toMatch(/^begin\(/);
    expect(help('speed')).toBeNull();
    for (const word of new Set(source.match(/\w+/g))) {
      const h = help(word);
      expect(!h || !!h.way || h.name in COMMANDS, word).toBe(true);
    }
  });
});

describe('Enter while the list is open', () => {
  it('makes a new line behind a word that is complete, but not behind #13', () => {
    expect(isWritten('x = HIGH', 'HIGH')).toBe(true);
    expect(isWritten('x = 13', '13')).toBe(true);
    expect(isWritten('arm.attach(#13', '13')).toBe(false);
    expect(isWritten('x = HI', 'HIGH')).toBe(false);
  });
});

describe('a pin from the drawing', () => {
  it('takes the place of the number beside the cursor and leaves commands alone', () => {
    const write = (marked: string) => {
      const at = marked.indexOf('|');
      const source = marked.replace('|', '');
      const [from, to] = valueAt(source, at);
      return source.slice(0, from) + '8' + source.slice(to);
    };
    expect(write('int PIN = |9;')).toBe('int PIN = 8;');
    expect(write('int PIN = 1|3;')).toBe('int PIN = 8;');
    expect(write('int PIN = A0|;')).toBe('int PIN = 8;');
    expect(write('int PIN = |;')).toBe('int PIN = 8;');
    expect(write('arm.attach(|SERVO_PIN);')).toBe('arm.attach(8);');
    expect(write('pinMode(|, OUTPUT);')).toBe('pinMode(8, OUTPUT);');
    expect(write('arm.attach|(SERVO_PIN);')).toBe('arm.attach8(SERVO_PIN);');
    expect(write('x = |analogRead(A0);')).toBe('x = 8analogRead(A0);');
    expect(write('int led|')).toBe('int led8');
  });
});

describe('keys', () => {
  it('Enter begins the next line where its block begins', () => {
    const cpp = (marked: string) => press(marked, (s, at) => enter(s, at, at, false));
    expect(cpp('void loop() {|}')).toBe('void loop() {\n  |\n}');
    expect(cpp('  if (a) {|')).toBe('  if (a) {\n    |');
    expect(cpp('  if (a) { // on|')).toBe('  if (a) { // on\n    |');
    expect(cpp('  a++;|')).toBe('  a++;\n  |');
    const python = (marked: string) => press(marked, (s, at) => enter(s, at, at, true));
    expect(python('while True:|')).toBe('while True:\n    |');
    expect(python('    return a|')).toBe('    return a\n|');
  });
  it('Tab goes to the next step', () => {
    expect(tab('ab', 2, true)).toBe('  ');
    expect(tab('x\n', 2, true)).toBe('    ');
    expect(tab('ab', 2, false)).toBe('  ');
  });
  it('a closing brace, a colon and Backspace put the line where it belongs', () => {
    expect(press('if (a) {\n    |', brace)).toBe('if (a) {\n  }|');
    expect(press('a = b |', brace)).toBeUndefined();
    expect(press('if a:\n    b()\n    else|', colon)).toBe('if a:\n    b()\nelse:|');
    expect(press('x = a|', colon)).toBeUndefined();
    expect(press('        |a', back)).toBe('    |a');
    expect(press('      |a', back)).toBe('    |a');
    expect(press('a  |', back)).toBeUndefined();
  });
  it('a semicolon is not written twice', () => {
    expect(semicolon('delay(5);', 8)).toBe(true);
    expect(semicolon('for (a();b;)', 8)).toBe(false);
  });
});

describe('the values of a command', () => {
  it('are read from the way it is written', () => {
    const names = (way: string, python = false) => paramsOf(way, python).map((p) => p.name + (p.spare ? '?' : ''));
    expect(names('void tone(uint8_t pin, unsigned int hertz, unsigned long ms = 0)')).toEqual(['pin', 'hertz', 'ms?']);
    expect(names('void attachInterrupt(int number, void (*)() run, int mode)')).toEqual(['number', 'run', 'mode']);
    expect(names('size_t printf(String pattern, ...)')).toEqual(['pattern', '…?']);
    expect(names('unsigned long millis()')).toEqual([]);
    expect(names('PWM(pin, freq=None, *, duty_u16=None)', true)).toEqual(['pin', 'freq?', 'duty_u16?']);
    expect(names("print(*args, sep=' ', end='\\n', file=None)", true)).toEqual(['…?', 'sep?', 'end?', 'file?']);
  });

  const call = (marked: string, python = false) => callAt(marked.replace('|', ''), marked.indexOf('|'), python);
  it('know which one is being written', () => {
    expect(call('digitalWrite(|')).toMatchObject({ name: 'digitalWrite', index: 0, open: 12 });
    expect(call('digitalWrite(13, |HIGH)')).toMatchObject({ name: 'digitalWrite', index: 1 });
    expect(call('s.write(map(a, 0, |1023, 0, 180))')).toMatchObject({ name: 'map', index: 2 });
    expect(call('s.write(map(a, 0, 1023, 0, 180)|)')).toMatchObject({ name: 'write', owner: 's', index: 0 });
    expect(call('Serial.println("a, (b", |')).toMatchObject({ name: 'println', index: 1 });
    expect(call('LiquidCrystal lcd(12, |')).toMatchObject({ name: 'lcd', type: 'LiquidCrystal', index: 1 });
    expect(call('digitalWrite(13, HIGH); |')).toBeUndefined();
    expect(call('if (a) { |')).toBeUndefined();
    expect(call('if (|')).toBeUndefined();
    expect(call('p = PWM(Pin(5), freq=|', true)).toMatchObject({ name: 'PWM', index: 1, named: 'freq' });
    expect(call('Pin(|', true)).toMatchObject({ name: 'Pin', index: 0 });
  });

  const sign = (marked: string, python = false) => {
    const source = marked.replace('|', '');
    const s = signatureAt(python ? wordsForPython(source, pico) : wordsFor(uno, source), source, marked.indexOf('|'), python);
    return s && `${s.owner ? `${s.owner}.` : ''}${s.name}(${s.params.map((p, i) => (i === s.now ? `*${p.name}*` : p.name)).join(', ')})`;
  };
  it('show the one that comes now', () => {
    expect(sign('digitalWrite(13, |)')).toBe('digitalWrite(pin, *value*)');
    expect(sign('map(1, 2, 3, |')).toBe('map(value, fromLow, fromHigh, *toLow*, toHigh)');
    expect(sign('Serial.print(5, |')).toBe('Serial.print(value, *base*)');
    expect(sign('#include <LiquidCrystal_I2C.h>\nLiquidCrystal_I2C lcd(|')).toBe('LiquidCrystal_I2C(*address*, columns, rows)');
    expect(sign('delay(5, |')).toBe('delay(ms)');
    expect(sign('millis(|')).toBeUndefined();
    expect(sign('from machine import Pin, PWM\np = PWM(Pin(5), freq=|', true)).toBe('PWM(pin, *freq*, duty_u16, duty_ns, invert)');
  });

  const pick = (marked: string, name: string, python = false, owner?: string) => {
    const at = marked.indexOf('|');
    const source = marked.replace('|', '');
    const words = python ? wordsForPython(source, pico) : wordsFor(uno, source);
    const word = (owner ? words.members.get(owner) : words.all)!.get(name)!;
    return patternOf(word, source, at, at, python);
  };
  it('become places to fill in', () => {
    expect(pick('|', 'digitalWrite')).toBe('digitalWrite(${pin}, ${HIGH});${}');
    expect(pick('  |\n}', 'pinMode')).toBe('pinMode(${pin}, ${OUTPUT});${}');
    expect(pick('int a = |', 'digitalRead')).toBe('digitalRead(${pin})${}');
    expect(pick('|', 'millis')).toBe('millis()${}');
    expect(pick('|(5)', 'delay')).toBeUndefined();
    expect(pick('|', 'attachInterrupt')).toBe('attachInterrupt(digitalPinToInterrupt(${pin}), ${run}, ${RISING});${}');
    expect(pick('Serial.|', 'println', false, 'Serial')).toBe('println(${value});${}');
    expect(pick('Serial.|', 'begin', false, 'Serial')).toBe('begin(${9600});${}');
    expect(pick('if (|)', 'digitalRead')).toBe('digitalRead(${pin})${}');
    expect(pick('from machine import Pin\nled = |', 'Pin', true)).toBe('Pin(${id}, ${Pin.OUT})${}');
    expect(pick('from machine import PWM\np = |', 'PWM', true)).toBe('PWM(${pin}, freq=${freq})${}');
    expect(pick('|', 'print', true)).toBe('print(${})');
    expect(pick('from machine import |', 'print', true)).toBeUndefined();
  });
  it('know the libraries behind #include', () => {
    expect(headersAt('#include <Ser', 13)).toMatchObject({ from: 9, to: 13 });
    expect(headersAt('#include <Ser', 13)!.names[0]).toBe('Servo.h');
    expect(headersAt('#include <Ser>', 13)).toMatchObject({ from: 9, to: 14 });
    expect(headersAt('#include ', 9)!.names).toContain('Wire.h');
    expect(headersAt('int a', 5)).toBeUndefined();
    // The sign alone is enough, as long as it can still become an #include.
    expect(headersAt('int a;\n#\nint b;', 8)).toMatchObject({ from: 7, to: 8, lead: '#include ' });
    expect(headersAt('#inc', 4)!.names).toContain('Servo.h');
    expect(headersAt('#def', 4)).toBeUndefined();
  });
});

describe('behind a dot', () => {
  const head = '#include <vector>\nstruct Lamp { int pin; bool on; void light(int level, bool slowly = false) {} };\nstd::vector<Lamp> lamps;\nLamp row[3];\n';
  const offers = (marked: string) => {
    const at = marked.indexOf('|');
    const source = head + marked.replace('|', '');
    return suggest(wordsFor(uno, source), source, head.length + wordStart(marked, at), head.length + at, false, uno, 40).map((w) => w.name);
  };
  it('stands what the object there can do, also when it has no name', () => {
    for (const line of ['lamps[2].|', 'lamps.front().|', 'auto l = row[1]; l.|', 'for (auto &l : lamps) l.|', 'for (auto &l : lamps) { if (l.|', 'Lamp *p = &row[0]; p->|']) expect(offers(`void setup() { ${line} }`).sort(), line).toEqual(['light', 'on', 'pin']);
    expect(offers('void setup() { lamps[0].li| }')).toEqual(['light']);
    expect(offers('void setup() { lamps.| }')).toContain('push_back');
    // Of a number, and of something that nobody knows.
    expect(offers('void setup() { row[0].pin.| }')).toEqual([]);
    expect(offers('void setup() { nobody[0].| }')).toEqual([]);
  });
  it('is explained, and shows its values', () => {
    const source = `${head}void setup() { lamps[0].light(1, |); }`;
    const at = source.indexOf('|');
    const clean = source.replace('|', '');
    const words = wordsFor(uno, clean);
    expect(signatureAt(words, clean, at, false)).toMatchObject({ name: 'light', now: 1, params: [{ name: 'level' }, { name: 'slowly', spare: true }] });
    expect(helpAt(words, clean, at, false)).toMatchObject({ way: 'light(level, slowly)', own: true });
    const light = words.behind!(clean.slice(0, clean.indexOf('light(1')))!.get('light')!;
    for (const line of ['  lamps[0].', '  room.first().', '  p->', '  rooms[i].lamps[2].']) expect(patternOf(light, `{\n${line}\n}`, line.length + 2, line.length + 2, false), line).toBe('light(${level});${}');
    expect(patternOf(light, '{\n  x = row[0].\n}', 15, 15, false)).toBe('light(${level})${}');
  });
});

describe('words below a line', () => {
  it('hang on the start of the next line, so that a letter at the end of their own does not join both', () => {
    const text = { tr: 'yanlış', en: 'wrong' };
    const state = EditorState.create({ doc: 'one\ntwo', extensions: marks });
    const { state: marked } = state.update({ effects: setFindings.of([{ from: 0, to: 3, level: 'wrong', text, fixes: [] }, { from: 4, to: 7, level: 'odd', text, fixes: [] }]) });
    const places: [number, boolean][] = [];
    for (const set of marked.facet(EditorView.decorations)) (set as DecorationSet).between(0, 7, (from, to, deco) => void (from === to && places.push([from, deco.spec.side < 0])));
    expect(places).toEqual([[4, true], [7, false]]);
  });
});

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Item } from '@coff/catalog';
import { emptyProject, type OwnLibrary, type Project, type ProgramFile } from '@coff/project';
import { build, covered } from '@coff/sketch';
import { findingsIn } from '../src/code/cm-findings.ts';
import type { Place } from '../src/code/types.ts';
import { moveFiles, wholeOf } from '../src/code/whole.ts';
import { looseIn } from '../src/folder.ts';
import { bringIn, hindrance, withLibraries, withoutLibrary } from '../src/libraries.ts';
import { packed, unpacked } from '../src/pack.ts';
import { allFiles, asFiles, findAll, firstLines, fullName, linesOf, moreOf, renamed, sameMore, textOf, whereIs, withFile, withMore, withoutFile, withText } from '../src/program.ts';

const board = (id: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../../boards/${id}/board.json`), 'utf8')) as Item;
const uno = board('arduino/uno-r3');
const pi = board('raspberry-pi/4-model-b');
const files = (texts: Record<string, string>): ProgramFile[] => Object.entries(texts).map(([name, text]) => ({ name, text }));

const CODE = '#include "Lamp.h"\nLamp lamp(8);\nvoid setup() { lamp.begin(); }\nvoid loop() { lamp.blink(200); report(lamp.count()); }\n';
const LAMP = files({
  'Lamp.cpp': '#include "Lamp.h"\nLamp::Lamp(int pin) : _pin(pin) {}\nvoid Lamp::begin() { pinMode(_pin, OUTPUT); }\nvoid Lamp::blink(int ms) {\n  digitalWrite(_pin, HIGH);\n  delay(ms);\n  _count++;\n}\n',
  'Lamp.h': '#pragma once\n#include <Arduino.h>\nclass Lamp {\npublic:\n  Lamp(int pin);\n  void begin();\n  void blink(int ms);\n  int count() const { return _count; }\nprivate:\n  int _pin;\n  int _count = 0;\n};\n',
  'report.ino': 'void report(int n) { Serial.println(n); }\n',
});
const KNOB: OwnLibrary = { name: 'Knob', files: files({ 'library.properties': 'name=Knob\nversion=1.0.0\n', 'src/Knob.h': '#pragma once\nint turned(int pin);\n', 'src/Knob.cpp': '#include "Knob.h"\n#include <Arduino.h>\nint turned(int pin) { return analogRead(pin) / 4; }\n' }) };
const project: Project = { ...emptyProject('x'), libraries: [KNOB], items: [{ uid: 'uno', item: uno.id, at: [0, 0], rot: 0, code: CODE, files: LAMP }] };
const more = moreOf(project, project.items[0]);
const placeOf = (p: Project, file?: string): Place => ({ project: p, items: new Map([[uno.id, uno]]), board: p.items[0]!, item: uno, language: 'arduino', file });

describe('the files of a program', () => {
  it('are changed, added, renamed and taken away without touching the others', () => {
    expect(textOf('libraries/Knob/src/Knob.h', more)).toContain('turned');
    expect(withText(project, 'uno', 'libraries/Knob/src/Knob.h', 'new').libraries![0]!.files[1]!.text).toBe('new');
    expect(withText(project, 'uno', 'Lamp.h', 'new').items[0]!.files!.map((f) => f.text === 'new')).toEqual([false, true, false]);
    expect(withFile({ code: CODE, more }, undefined, 'x').code).toBe('x');
    expect(withMore(project, 'uno', files({ 'a.h': '', 'report.ino': 'int x;' })).items[0]!.files!.map((f) => f.name)).toEqual(['Lamp.cpp', 'Lamp.h', 'a.h', 'report.ino']);
    const next = renamed(project, 'uno', 'Lamp.h', 'Light.h').items[0]!;
    expect(next.code).toContain('#include "Light.h"');
    expect(next.files!.map((f) => f.name)).toEqual(['Lamp.cpp', 'Light.h', 'report.ino']);
    expect(next.files![0]!.text).toMatch(/^#include "Light\.h"/);
    expect(withoutFile(withoutFile(withoutFile(project, 'uno', 'Lamp.h'), 'uno', 'Lamp.cpp'), 'uno', 'report.ino').items[0]).not.toHaveProperty('files');
    const user = { ...project.items[0]!, code: `#include <Knob.h>\n${CODE}` };
    expect(sameMore(more, { files: LAMP.map((f) => ({ ...f })), libraries: [{ ...KNOB }] }, user)).toBe(true);
    expect(sameMore(more, { files: LAMP }, user)).toBe(false);
    // Nobody asks for it.
    expect(sameMore(more, { files: LAMP }, project.items[0]!)).toBe(true);
    expect(sameMore(more, { libraries: project.libraries }, user)).toBe(false);
  });
  it('are still included after a new name, also from the files of a folder', () => {
    const board = { ...project.items[0]!, code: '#include "src/Lamp.h"\n#include <Lamp.h>\n', files: files({ 'pins.h': '', 'src/Lamp.h': '#include "../pins.h"\n', 'src/Lamp.cpp': '#include "Lamp.h"\n#include "../src/Lamp.h"\n' }) };
    const texts = (from: string, to: string) => renamed({ ...project, items: [board] }, 'uno', from, to).items.flatMap((i) => [i.code, ...i.files!.map((f) => `${f.name}: ${f.text}`)]);
    expect(texts('src/Lamp.h', 'src/Light.h')).toEqual(['#include "src/Light.h"\n#include <Lamp.h>\n', 'pins.h: ', 'src/Lamp.cpp: #include "Light.h"\n#include "Light.h"\n', 'src/Light.h: #include "../pins.h"\n']);
    expect(texts('pins.h', 'legs.h')).toContain('src/Lamp.h: #include "../legs.h"\n');
  });
  it('start with what every one of them needs', () => {
    expect(fullName('Motor', false)).toBe('Motor.ino');
    expect(fullName(' notes ', true)).toBe('notes.py');
    expect(fullName('src\\Motor.h', false)).toBe('src/Motor.h');
    expect(firstLines('Lamp.cpp', LAMP)).toBe('#include "Lamp.h"\n\n');
    expect(firstLines('Lamp.h')).toMatch(/^#pragma once/);
    expect(asFiles([{ name: '../x.h', text: '' }, { name: 'b.h', text: '\uFEFFa\r\nb' }])).toEqual([{ name: 'b.h', text: 'a\nb' }]);
  });
  it('know the lines in which they do something', () => {
    const { program } = build(CODE, uno, 'arduino', more);
    expect(linesOf(program!, 'Lamp.cpp')).toContain(5);
    expect(linesOf(program!, undefined)).toContain(4);
    expect(linesOf(program!, 'gone.h')).toEqual([]);
  });
  it('are searched together, and names lead to where they are written', () => {
    const all = allFiles(CODE, more, false);
    expect(findAll(all, 'BLINK', false).map((h) => `${h.file ?? ''}:${h.line}`)).toEqual([':4', 'Lamp.cpp:4', 'Lamp.h:7']);
    expect(findAll(all, 'BLINK', true)).toEqual([]);
    const go = (word: string, file?: string) => {
      const source = file === undefined ? CODE : textOf(file, more)!;
      const spot = whereIs(source, source.indexOf(word) + 1, file, CODE, more, false);
      return spot && `${spot.file ?? 'main'}:${(spot.file === undefined ? CODE : textOf(spot.file, more)!).slice(0, spot.at).split('\n').length}`;
    };
    expect(go('blink')).toBe('Lamp.cpp:4');
    expect(go('Lamp lamp')).toBe('Lamp.h:3');
    expect(go('report')).toBe('report.ino:1');
    expect(go('Lamp.h')).toBe('Lamp.h:1');
    expect(go('_pin(pin)', 'Lamp.cpp')).toBe('Lamp.h:10');
    expect(go('digitalWrite', 'Lamp.cpp')).toBeUndefined();
    // Two headers with one name: the one beside the file is meant.
    const twins = { files: files({ 'a.h': '', 'src/a.h': '', 'src/b.cpp': '#include "a.h"\n#include "../a.h"\n' }) };
    expect([12, 27].map((at) => whereIs(twins.files[2]!.text, at, 'src/b.cpp', CODE, twins, false)?.file)).toEqual(['src/a.h', 'a.h']);
  });
  it('name the file of a mistake, and put it right there', () => {
    const broken = LAMP.map((f) => (f.name === 'Lamp.cpp' ? { ...f, text: f.text.replace('delay(ms);', 'delay(ms)') } : f));
    const around = { code: `${CODE}void other() { int a = 5 }\n`, more: { files: broken }, file: undefined };
    const found = findingsIn(around.code, uno, 'arduino', undefined, Infinity, around);
    expect(found.filter((f) => f.level === 'wrong').map((f) => f.file)).toEqual([undefined, 'Lamp.cpp']);
    const [fix] = found[1]!.fixes;
    const text = broken[0]!.text;
    const [change] = fix!.edit.changes;
    expect(text.slice(0, change!.from) + change!.insert + text.slice(change!.to)).toContain('delay(ms);');
  });
  it('get a button for the right way to a header', () => {
    const mended = (main: string, texts: Record<string, string>) => {
      const [f] = findingsIn(main, uno, 'arduino', undefined, Infinity, { code: main, more: { files: files(texts) }, file: undefined });
      return [f!.file ?? 'main', f!.fixes[0]?.edit.changes[0]!.insert];
    };
    const rest = 'void setup() {}\nvoid loop() {}\n';
    expect(mended(`#include "pins.h"\n${rest}`, { 'src/pins.h': '' })).toEqual(['main', '"src/pins.h"']);
    expect(mended(`#include "src/a.h"\n${rest}`, { 'src/a.h': '#include "pins.h"\n', 'pins.h': '' })).toEqual(['src/a.h', '"../pins.h"']);
    expect(mended(`#include "src/Pins.h"\n${rest}`, { 'src/pins.h': '' })).toEqual(['main', 'src/pins.h']);
  });
  it('know what a module in Python has, wherever it comes from', () => {
    const marks = (main: string, texts: Record<string, string>) => {
      const around = { code: main, more: { files: files(texts) }, file: undefined };
      return findingsIn(main, pi, 'python', undefined, Infinity, around).map((f) => `${f.file ?? 'main'}: ${f.text.en}`);
    };
    const robot = { 'robot/__init__.py': 'from .lamp import (Lamp,\n  SIDE as Side)\nfrom .more.motor import *\n', 'robot/lamp.py': 'SIDE = 1\nclass Lamp:\n    def light(self): pass\n', 'robot/more/motor.py': 'from ..lamp import Lamp\nclass Motor(Lamp):\n    def stop(self): pass\n' };
    expect(marks('import robot\nprint(robot.Side)\nm = robot.Motor()\nm.stop()\nl = robot.Lamp()\nl.ligth()\nrobot.Lamb()\n', robot)).toEqual(['main: "l" has no "ligth" here. Did you mean "light"?', 'main: "robot" has no "Lamb" here. Did you mean "Lamp"?']);
    expect(marks('import m\nprint(m.A, m.B, m.C, m.D, m.E, m.F)\n', { 'm.py': 'if 1: A = 1\nelse: A = 2\nB = 1; C = 2\nfor D in range(3): pass\nwith open(__file__) as E: pass\nif (F := 2) > 1: pass\n' })).toEqual([]);
    // What one file puts into a module, another one may read.
    expect(marks('import state, show\nstate.count = 0\nshow.go()\n', { 'state.py': 'a = 1\n', 'show.py': 'import state\ndef go():\n    print(state.count, state.coutn)\n' })).toEqual(['show.py: "state" has no "coutn" here.']);
    expect(marks('import m\nprint(m.anything)\n', { 'm.py': 'a = 1\ndef __getattr__(name):\n    return name\n' })).toEqual([]);
  });
  it('say nothing of warnings in a library, but name its mistakes', () => {
    const bad = { ...KNOB, files: KNOB.files.map((f) => (f.name.endsWith('.cpp') ? { ...f, text: f.text.replace('/ 4;', '/ 4') } : f)) };
    const code = '#include <Knob.h>\nvoid setup() {}\nvoid loop() { turned(A0); }\n';
    const [found] = findingsIn(code, uno, 'arduino', undefined, Infinity, { code, more: { libraries: [bad] }, file: undefined });
    expect(found).toMatchObject({ file: 'libraries/Knob/src/Knob.cpp', level: 'wrong', fixes: [] });
  });
});

describe('all files as one text', () => {
  it('lead back to the file that a place belongs to', () => {
    const whole = wholeOf(LAMP[1]!.text, placeOf(project, 'Lamp.h'));
    expect(whole.text.slice(whole.start).startsWith('#pragma once')).toBe(true);
    const at = whole.text.indexOf('void report');
    expect(whole.split(at)).toEqual({ file: 'report.ino', at: 0 });
    expect(whole.editOf({ changes: [{ from: at, to: at + 4, insert: 'int' }] })).toEqual({ file: 'report.ino', edit: { changes: [{ from: 0, to: 4, insert: 'int' }] } });
    expect(whole.editOf({ changes: [{ from: 0, to: 0, insert: '' }, { from: at, to: at, insert: '' }] })).toBeUndefined();
  });
  it('move to another board together', () => {
    const pins = withText(project, 'uno', 'report.ino', 'const int LED = 13;\nvoid report(int n) { digitalWrite(LED, n); }\n').items[0]!;
    const { placed } = moveFiles(pins, uno, board('raspberry-pi/pico'), [['D8', 'GP8'], ['D13', 'GP15']], 'en');
    expect(placed.files!.map((f) => f.name)).toEqual(['Lamp.cpp', 'Lamp.h', 'report.ino']);
    expect(placed.files![2]!.text).toContain('LED = 15;');
    expect(placed.files![1]!.text).toBe(LAMP[1]!.text);
    expect(placed.code).toContain('Lamp lamp(8);');
  });
});

describe('libraries', () => {
  it('get their line at the top of a program once', () => {
    const add = (source: string, head: string, language: 'arduino' | 'python' = 'arduino') => {
      const [c] = bringIn(source, head, language)?.changes ?? [];
      return c && source.slice(0, c.from) + c.insert + source.slice(c.to);
    };
    expect(add('// Lamp\nvoid setup() {}', 'Servo.h')).toBe('// Lamp\n#include <Servo.h>\n\nvoid setup() {}');
    expect(add('#include <Wire.h>\nvoid setup() {}', 'Servo.h')).toBe('#include <Wire.h>\n#include <Servo.h>\nvoid setup() {}');
    expect(add('#include "Servo.h"\n', 'Servo.h')).toBeUndefined();
    expect(add('from machine import Pin\nimport time\nx = 1\n', 'dht', 'python')).toBe('from machine import Pin\nimport time\nimport dht\nx = 1\n');
    expect(add('from umqtt.simple import MQTTClient\n', 'umqtt.simple', 'python')).toBeUndefined();
  });
  it('fit into a project, and say what keeps them from working', () => {
    const one = withLibraries({ ...project, libraries: [] }, [KNOB])!;
    expect(withLibraries(one, [{ ...KNOB, name: 'knob' }])!.libraries!.map((l) => l.name)).toEqual(['knob']);
    expect(withoutLibrary(one, 'KNOB')).not.toHaveProperty('libraries');
    expect(withLibraries(one, Array.from({ length: 5 }, (_, i) => ({ name: `big${i}`, files: files({ 'a.h': 'x'.repeat(1_400_000) }) })))).toBeUndefined();
    expect(covered({ name: 'Servo', files: files({ 'library.properties': '', 'src/Servo.h': '', 'src/Extra.h': '' }) })).toEqual(['Servo.h']);
    expect(hindrance(['Knob.h'], uno, 'arduino', [KNOB])).toBeUndefined();
    const lost = { ...KNOB, files: KNOB.files.map((f) => (f.name.endsWith('.h') ? { ...f, text: '#include <Unknown_Chip.h>\n' } : f)) };
    expect(hindrance(['Knob.h'], uno, 'arduino', [lost])).toMatchObject({ file: 'libraries/Knob/src/Knob.h', line: 1 });
    const part = { ...KNOB, files: KNOB.files.map((f) => (f.name.endsWith('.cpp') ? { ...f, text: `${f.text}int other() { return secret(1); }\n` } : f)) };
    expect(hindrance(['Knob.h'], uno, 'arduino', [part])).toMatchObject({ file: 'libraries/Knob/src/Knob.cpp', line: 4, partly: true });
  });
  it('are kept once for all projects that use them', () => {
    const list = [{ id: 'a', project }, { id: 'b', project: { ...project, libraries: [structuredClone(KNOB)] } }, { id: 'c', project: emptyProject('c') }];
    const kept = JSON.stringify(packed(list));
    expect(kept.match(/analogRead/g)).toHaveLength(1);
    expect(unpacked(JSON.parse(kept))).toEqual(list);
    expect(unpacked(JSON.parse(JSON.stringify(list)))).toEqual(list);
    expect(unpacked(JSON.parse('[{"id":"a","project":{"items":[],"libraries":[{"same":[7,0]}]}}, null]'))).toEqual([{ id: 'a', project: { items: [], libraries: [] } }, null]);
  });
  it('are read from a folder without the files of tools', async () => {
    const file = (path: string) => Object.defineProperty(new File(['x'], path.split('/').at(-1)!), 'webkitRelativePath', { value: path });
    const all = await looseIn(['Knob/src/Knob.h', 'Knob/.git/config', 'Knob/node_modules/a.h', 'Knob/build/a.o'].map(file));
    expect(all.map((f) => f.name)).toEqual(['src/Knob.h']);
  });
});

import type { Placed, Project } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { Shelf } from '../../../packages/cli/src/shelf.ts';
import { aboutProgram } from '../src/assistant/asks.ts';
import { detailsOf, touchedBy } from '../src/assistant/details.ts';
import { changesOf, codeDiff } from '../src/assistant/diff.ts';
import { picturesIn, sizeFor } from '../src/assistant/photo.ts';

const shelf = new Shelf();
const items = new Map(['arduino/uno-r3', 'generic/resistor', 'generic/led-5mm'].map((id) => [id, shelf.get(id)!]));
const put = (uid: string, item: string, more: Partial<Placed> = {}): Placed => ({ uid, item, at: [0, 0], rot: 0, ...more });
const wire = (id: string, from: string, to: string): Project['wires'][number] => ({ id, from: from.split('.') as [string, string], to: to.split('.') as [string, string], color: 'red' });
const before: Project = { format: 1, name: '', items: [put('uno', 'arduino/uno-r3', { code: 'void setup() {\n  pinMode(8, OUTPUT);\n}\nvoid loop() {\n}\n' }), put('led', 'generic/led-5mm')], wires: [wire('w1', 'uno.D9', 'led.A'), wire('w2', 'led.K', 'uno.GND1')] };

describe('a change in words', () => {
  it('names parts, wires and lines of the program', () => {
    const after: Project = {
      ...before,
      items: [put('uno', 'arduino/uno-r3', { code: 'void setup() {\n  pinMode(9, OUTPUT);\n}\nvoid loop() {\n}\n' }), before.items[1]!, put('r1', 'generic/resistor', { props: { ohms: 220 } })],
      wires: [before.wires[1]!, wire('w3', 'uno.D9', 'r1.1'), wire('w4', 'led.A', 'r1.2')],
    };
    expect(changesOf(before, after, items, 'tr')).toEqual({
      lines: [
        { sign: '+', words: 'Konacak: Direnç, 220 Ω' },
        { sign: '-', words: 'Sökülecek kablo: Arduino Uno R3 (D9) – LED 5 mm (A)' },
        { sign: '+', words: 'Yeni kablo: Arduino Uno R3 (D9) – Direnç (1)' },
        { sign: '+', words: 'Yeni kablo: LED 5 mm (A) – Direnç (2)' },
      ],
      programs: [{ name: 'Arduino Uno R3', lines: [[' ', 'void setup() {'], ['-', '  pinMode(8, OUTPUT);'], ['+', '  pinMode(9, OUTPUT);'], [' ', '}']] }],
    });
    expect(changesOf(after, { ...after, items: after.items.map((p) => (p.uid === 'r1' ? { ...p, props: { ohms: 1000 } } : p)) }, items, 'en').lines).toEqual([{ sign: '~', words: 'Resistor: 1 kΩ instead of 220 Ω' }]);
    // Wires that go with their part are no lines of their own.
    expect(changesOf(before, { ...before, items: [before.items[0]!], wires: [] }, items, 'en').lines).toEqual([{ sign: '-', words: expect.stringMatching(/^Take away: LED 5 mm/) }]);
    expect(changesOf(before, before, items, 'tr')).toEqual({ lines: [], programs: [] });
  });

  it('names the files of a program', () => {
    const uno = before.items[0]!;
    const files = (...list: [string, string][]): Project => ({ ...before, items: [{ ...uno, files: list.map(([name, text]) => ({ name, text })) }, before.items[1]!] });
    const changes = changesOf(files(['Lamp.h', 'int pin = 8;\n'], ['Old.h', '']), files(['Lamp.h', 'int pin = 9;\n'], ['New.h', '// new\n']), items, 'tr');
    expect(changes).toEqual({
      lines: [
        { sign: '-', words: 'Silinecek dosya: Old.h (Arduino Uno R3)' },
        { sign: '+', words: 'Yeni dosya: New.h (Arduino Uno R3)' },
      ],
      programs: [
        { name: 'Arduino Uno R3, Lamp.h', lines: [['-', 'int pin = 8;'], ['+', 'int pin = 9;']] },
        { name: 'Arduino Uno R3, New.h', lines: [['+', '// new']] },
      ],
    });
    const python: Project = { ...before, items: [{ ...uno, language: 'python' }, before.items[1]!] };
    expect(changesOf(python, before, items, 'en').lines).toEqual([{ sign: '~', words: 'Arduino Uno R3: the program will be in Arduino C++' }]);
  });

  it('a question names the file of the mistake', () => {
    const text = { tr: 'Noktalı virgül eksik.', en: 'A semicolon is missing.' };
    expect(aboutProgram({ line: 3, text }).tr).toContain('Satır 3: Noktalı');
    expect(aboutProgram({ file: 'Lamp.h', line: 3, text }).tr).toContain('Lamp.h, satır 3: Noktalı');
    expect(aboutProgram({ file: 'libraries/Knob/src/$&.h', line: 3, text }).en).toContain('Knob/src/$&.h, line 3: A semicolon');
  });

  it('shows a new program whole and one that is gone', () => {
    expect(codeDiff('', 'a\nb\n')).toEqual([['+', 'a'], ['+', 'b']]);
    expect(codeDiff('a\n', '')).toEqual([['-', 'a']]);
    expect(codeDiff('a\r\nb', 'a\nb\n')).toEqual([]);
    expect(codeDiff('1\n2\n3\n4\n5\n6\n7', '1\nx\n3\n4\n5\ny\n7')).toEqual([[' ', '1'], ['-', '2'], ['+', 'x'], [' ', '3'], [' ', '5'], ['-', '6'], ['+', 'y'], [' ', '7']]);
  });
});

describe('a picture', () => {
  it('gets smaller and never bigger', () => {
    expect(sizeFor(4000, 3000, 1024)).toEqual([1024, 768]);
    expect(sizeFor(300, 200, 1024)).toEqual([300, 200]);
    expect(sizeFor(10000, 2, 1000)).toEqual([1000, 1]);
  });

  it('is picked out of other files', () => {
    const file = (type: string) => ({ type }) as File;
    expect(picturesIn([file('text/plain'), file('image/png'), file('image/heic')])).toHaveLength(2);
    expect(picturesIn(null)).toEqual([]);
  });
});

describe('what a line of the assistant opens to', () => {
  const tool = (name: string, input: unknown, told = '', state: 'done' | 'bad' = 'done') => ({ kind: 'tool' as const, id: 'a', name, line: { tr: '', en: '' }, state, input, told });

  it('names the parts, the wires and the program', () => {
    const part = tool('write_circuit', { parts: { uno: { program: 'import machine\n' }, r1: { part: 'generic/resistor', props: { ohms: 220 } }, x: 'no/such' }, wires: [['uno.D9', 'r1.1']], remove: ['led'] });
    expect(detailsOf(part, items, 'en').map((d) => d.lines ?? [d.code, d.text])).toEqual([['r1: Resistor, 220 Ω', 'x: no/such'], ['uno.D9 – r1.1'], ['led'], ['python', 'import machine\n']]);
    expect(touchedBy(part)).toEqual(['uno', 'r1', 'x']);
  });

  it('shows the files of a program and of a chip', () => {
    const part = tool('write_circuit', { parts: { uno: { files: { 'Lamp.h': '#pragma once\n', 'notes.py': 'x = 1\n', 'Old.h': null, odd: 5 } } } });
    expect(detailsOf(part, items, 'en').map((d) => d.lines ?? [d.title!.en, d.code, d.text])).toEqual([['uno: Old.h'], ['File: uno, Lamp.h', 'arduino', '#pragma once\n'], ['File: uno, notes.py', 'python', 'x = 1\n']]);
    expect(detailsOf(tool('write_chip', { name: 'echo', description: { name: 'Echo' }, program: 'void chip_init(void) {}' }, 'long'), items, 'en').map((d) => d.text)).toEqual(['{\n  "name": "Echo"\n}', 'void chip_init(void) {}']);
    expect(detailsOf(tool('write_chip', { name: 'echo', remove: true }), items, 'en').map((d) => d.lines)).toEqual([['own/echo']]);
  });

  // A tool refuses such an input, and the line about it is drawn all the same.
  it('does not break on what makes no sense', () => {
    const odd = [null, 5, 'x', [], {}, { parts: null, wires: null, cut: null, remove: null }, { parts: [], wires: {}, cut: 'x', remove: 7 }, { parts: { a: null, b: 5, c: [] }, wires: [null, 'uno.1', ['a'], [1, 2], [{}, {}]], cut: [null], remove: [null, {}] }, { parts: { a: { part: {}, name: [], props: 'x', program: {}, language: 5 }, b: { part: 'generic/resistor', props: { ohms: null } }, c: { files: 'x' }, d: { files: { a: {} } } } }, { name: {}, description: [], program: null, remove: 'x' }, { steps: [null, 5, [], { hold: null, run: {}, said: [null] }], measure: [null, {}], send: {}, seconds: 'x' }, { steps: 'x', measure: 'x' }, JSON.parse('{"parts":{"__proto__":{"part":"x"}},"steps":[{"__proto__":{"a":1}}]}')];
    const deep = JSON.parse(`{"steps":[{"hold":${'['.repeat(3000)}${']'.repeat(3000)}}]}`) as unknown;
    for (const input of [...odd, deep])
      for (const name of ['write_circuit', 'write_chip', 'propose_repair', 'run_circuit', 'check_circuit', 'find_parts', 'nobody'])
        for (const state of ['done', 'bad'] as const) {
          const part = tool(name, input, 'told', state);
          for (const d of detailsOf(part, items, 'tr')) expect([...(d.lines ?? []), d.text ?? ''].every((x) => typeof x === 'string')).toBe(true);
          expect(touchedBy(part).every((uid) => typeof uid === 'string')).toBe(true);
        }
    // What does make sense is there.
    expect(detailsOf(tool('write_circuit', { parts: { a: null, r1: 'generic/resistor' }, cut: null }, 'wrong', 'bad'), items, 'en').map((d) => d.lines ?? d.text)).toEqual([[expect.stringContaining('r1: Resistor')], 'wrong']);
  });

  it('says in words what a run tried', () => {
    const steps = [{ name: 'Düğme basılı', hold: { dugme: true, pot: 0.5 }, run: 0.2, lit: { led: false }, volts: { 'uno.D9': [4.5, 5] } }, { said: 'hazır' }];
    expect(detailsOf(tool('run_circuit', { steps, seconds: 2 }, 'Sorun yok'), items, 'tr')).toEqual([
      { title: expect.anything(), lines: ['Düğme basılı; dugme: basılı; pot: 0,5; 0,2 saniye geçer; led: sönük olmalı; uno.D9: 4,5 … 5 V', '"hazır" yazmalı', '2 saniye çalıştır'] },
      { title: expect.anything(), text: 'Sorun yok' },
    ]);
  });

  it('is nothing where the line says all there is', () => {
    expect(detailsOf(tool('check_circuit', {}, 'No problem'), items, 'en')).toEqual([]);
    expect(detailsOf(tool('read_circuit', undefined, 'The desk is empty.'), items, 'en')).toEqual([]);
  });
});

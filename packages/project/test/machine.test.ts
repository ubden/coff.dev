import { describe, expect, it } from 'vitest';
import { fromFolder, highlight, mainOf, readProject, tellCircuit, testFolder, toFolder, toWokwi, validateLesson, withLanguage, writeProject, type Lesson, type Placed, type Project } from '../src/index.ts';
import { load } from './desk.ts';

/** Programs for the chip itself: how they are kept, and how they leave the app. */

const UNO = 'arduino/uno-r3';
const items = new Map([[UNO, load(UNO)]]);
const CODE = '#include <avr/io.h>\nmain: rjmp main ; bekle\n';
const HEX = '; file blink.elf\n; chip atmega328p\n:02000000FFCF30\n:00000001FF\n';
const bytes = (files: Map<string, string>) => [...files].map(([name, text]) => ({ name, data: new TextEncoder().encode(text) }));
const board = (more: Partial<Placed>): Project => ({ format: 1, name: 'x', wires: [], items: [{ uid: 'uno', item: UNO, at: [0, 0], rot: 0, ...more }] });

describe('programs for the chip itself', () => {
  it('are kept in the file of a project', () => {
    for (const project of [board({ language: 'assembly', code: CODE, files: [{ name: 'notes.S', text: 'beep: ret' }] }), board({ language: 'compiled', code: HEX })]) expect(readProject(writeProject(project))).toEqual(project);
    expect(() => readProject(writeProject(board({ language: 'cobol' as never, code: '' })))).toThrow();
    expect(withLanguage(withLanguage(board({}).items[0]!, 'assembly'), 'arduino')).not.toHaveProperty('language');
  });
  it('lie in a folder under names that other tools know', () => {
    for (const [project, name] of [[board({ language: 'assembly', code: CODE, files: [{ name: 'notes.S', text: 'beep: ret' }] }), 'program.S'], [board({ language: 'compiled', code: HEX }), 'program.hex']] as const) {
      const files = toFolder(project);
      expect([...files.keys()]).toContain(`uno-r3/${name}`);
      expect(fromFolder(bytes(files))).toEqual(project);
      expect(mainOf(project.items[0]!.language)).toBe(name);
    }
    const kept = testFolder(board({ language: 'assembly', code: CODE }), (id) => items.get(id));
    expect(kept.get('uno-r3/program.S')).toBe(CODE);
  });
  it('are told in words: the text of one, and only the name of the other', () => {
    const [asm, hex] = [board({ language: 'assembly', code: CODE }), board({ language: 'compiled', code: HEX })].map((p) => tellCircuit(p, items, 'en'));
    expect(asm).toContain('```asm\n#include <avr/io.h>');
    expect(hex).toContain('Compiled program: blink.elf');
    expect(hex).not.toContain(':02000000');
  });
  it('go along to Wokwi as files, with a word about it', () => {
    const { files, notes } = toWokwi(board({ language: 'assembly', code: CODE }), items, () => true);
    expect(files.get('program.S')).toBe(CODE);
    expect(notes.map((n) => n.en).join()).toContain('may not run');
  });
  it('have colors of their own', () => {
    const ink = Object.fromEntries(highlight('#include <avr/io.h>\nmain: ldi r16, 1 << TWEN ; "x"\n.byte "a;b", $ff', 'assembly').filter(([, i]) => i));
    expect(ink).toMatchObject({ '#include <avr/io.h>': 'head', main: 'command', ldi: 'word', r16: 'type', TWEN: 'fixed', '; "x"': 'note', '.byte': 'head', '"a;b"': 'text', $ff: 'number' });
  });
});

describe('a lesson in assembly', () => {
  const lesson = (tr: string, en: string): Lesson => ({ id: 'x', order: 1, title: { tr: 'a', en: 'a' }, summary: { tr: 'a', en: 'a' }, minutes: 5, project: board({}), steps: [{ title: { tr: 'a', en: 'a' }, text: { tr: 'a', en: 'a' } }], language: 'assembly', code: { tr, en }, questions: [] });
  it('may differ in comments and texts only', () => {
    expect(validateLesson(lesson("main: rjmp main ; bekle; dur\n/* çok\nsatır */ .ascii \"selam;\", ';'", "main: rjmp main   // wait\n.ascii \"hello\", ';' ; x"), items)).toEqual([]);
    expect(validateLesson(lesson('main: rjmp main', 'main: nop\nrjmp main'), items)[0]).toContain('differ');
    expect(validateLesson(lesson("main: rjmp main\n.ascii 'a'", "main: rjmp main\n.ascii 'b'"), items)[0]).toContain('differ');
  });
  it('has to stay somewhere', () => {
    expect(validateLesson(lesson('main: nop', 'main: nop'), items)[0]).toContain('rjmp');
  });
});

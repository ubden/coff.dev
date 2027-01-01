import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { toFolder, writeProject, zip, type Project } from '@coff/project';
import { filesIn } from '../src/folder.ts';
import { main } from '../src/main.ts';

const root = mkdtempSync(join(tmpdir(), 'coff-folder-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
/** Writes files into a folder and gives its path. */
const folder = (name: string, files: Record<string, string>): string => {
  for (const [file, text] of Object.entries(files)) {
    const path = join(root, name, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  return join(root, name);
};
const coff = async (...words: string[]): Promise<{ code: number; out: string }> => {
  const out: string[] = [];
  const code = await main(['--lang', 'en', ...words], (x) => out.push(x), (x) => out.push(x));
  return { code, out: out.join('\n') };
};

const circuit = (item: string): Project => ({ format: 1, name: '', items: [{ uid: 'b', item, at: [0, 0], rot: 0 }], wires: [] });
const LAMP = {
  'Lamp.ino': '#include "Level.h"\nvoid setup() { Serial.begin(9600); show(); }\nvoid loop() {}\n',
  'show.ino': 'void show() { Serial.println(level(20)); }\n',
  'Level.h': '#pragma once\nint level(int raw);\n',
  'Level.cpp': '#include "Level.h"\nint level(int raw) { return raw * 2 + 1; }\n',
  'README.md': '# Lamp\n',
};
const KNOB = { 'library.properties': 'name=Knob\nversion=1.0.0\n', 'src/Knob.h': '#pragma once\nstruct Knob { int read(); };\n', 'src/Knob.cpp': '#include "Knob.h"\nint Knob::read() { return 77; }\n', 'examples/Read/Read.ino': 'void setup() {}\nvoid loop() {}\n' };

describe('programs of several files on the command line', { timeout: 60_000 }, () => {
  const uno = join(root, 'uno.coff');
  const pico = join(root, 'pico.coff');
  writeFileSync(uno, writeProject(circuit('arduino/uno-r3')));
  writeFileSync(pico, writeProject(circuit('raspberry-pi/pico')));

  it('takes a folder, or the file in it that has its name', async () => {
    const lamp = folder('Lamp', LAMP);
    expect(await coff('run', uno, '--program', lamp, '--expect', '41')).toMatchObject({ code: 0 });
    expect(await coff('run', uno, '--program', join(lamp, 'Lamp.ino'), '--expect', '41')).toMatchObject({ code: 0 });
    expect((await coff('run', uno, '--program', join(lamp, 'show.ino'))).code).not.toBe(0);
    expect(await coff('run', uno, '--program', folder('empty', { 'a.txt': '' }))).toMatchObject({ code: 2, out: expect.stringContaining('no .ino file') });
  });
  it('names the file of a mistake', async () => {
    const bad = folder('Bad', { 'Bad.ino': '#include "Level.h"\nvoid setup() {}\nvoid loop() {}\n', 'Level.h': '#pragma once\nint level(\n' });
    expect((await coff('run', uno, '--program', bad)).out).toMatch(/Level\.h, line [23]:/);
  });
  it('runs a MicroPython program with its modules', async () => {
    const py = folder('scale', { 'main.py': 'from notes import NOTES\nprint(NOTES["A"], open("words.txt").read())\n', 'notes.py': 'NOTES = {"A": 440}\n', 'words.txt': 'la' });
    expect(await coff('run', pico, '--program', py, '--expect', '440 la')).toMatchObject({ code: 0 });
  });
  it('adds libraries from a folder, an archive or a module', async () => {
    const program = folder('Use', { 'Use.ino': '#include <Knob.h>\nKnob k;\nvoid setup() { Serial.begin(9600); Serial.println(k.read()); }\nvoid loop() {}\n' });
    expect((await coff('run', uno, '--program', program)).out).toContain('add it to the project as a library');
    expect(await coff('run', uno, '--program', program, '--library', folder('Knob-master', KNOB), '--expect', '77')).toMatchObject({ code: 0 });
    const packed = join(root, 'Knob.zip');
    writeFileSync(packed, zip(new Map(Object.entries(KNOB).map(([n, t]) => [`Knob-1.0.0/${n}`, t]))));
    expect(await coff('run', uno, '--program', program, '--library', packed, '--expect', '77')).toMatchObject({ code: 0 });
    const module = join(folder('mod', { 'grove.py': 'A = 5\n' }), 'grove.py');
    expect(await coff('run', pico, '--program', join(folder('mod2', { 'main.py': 'import grove\nprint("got", grove.A)\n' }), 'main.py'), '--library', module, '--expect', 'got 5')).toMatchObject({ code: 0 });
    // A built in library wins, and the command says so.
    const servo = folder('Servo', { 'library.properties': 'name=Servo\n', 'src/Servo.h': '#error not this one\n' });
    expect(await coff('run', uno, '--program', join(folder('turn', { 'turn.ino': '#include <Servo.h>\nServo arm;\nvoid setup() { arm.attach(9); }\nvoid loop() {}\n' }), 'turn.ino'), '--library', servo)).toMatchObject({ code: 0, out: expect.stringContaining('the built-in one is used: Servo.h') });
    expect(await coff('run', uno, '--library', folder('none', { 'a.txt': '' }))).toMatchObject({ code: 2, out: expect.stringContaining('no library in here') });
    // The same for a test file.
    writeFileSync(join(root, 'use.check.json'), JSON.stringify({ circuit: 'uno.coff', program: 'Use', libraries: ['Knob.zip'], check: [{ run: 0.2, said: '77' }] }));
    expect(await coff('test', join(root, 'use.check.json'))).toMatchObject({ code: 0 });
  });
  it('opens the folder of a project', async () => {
    const project = circuit('arduino/uno-r3');
    project.items[0] = { ...project.items[0]!, code: LAMP['Lamp.ino'], files: Object.entries(LAMP).slice(1, 4).map(([name, text]) => ({ name, text })) };
    const path = folder('project', Object.fromEntries(toFolder(project)));
    expect(await coff('run', path, '--expect', '41')).toMatchObject({ code: 0 });
    expect(await coff('run', join(path, 'circuit.coff'), '--expect', '41')).toMatchObject({ code: 0 });
    expect(await coff('init', join(root, 'fresh'), '--from', path)).toMatchObject({ code: 0, out: expect.stringContaining('uno-r3.ino') });
    expect(readFileSync(join(root, 'fresh', 'uno-r3', 'Level.cpp'), 'utf8')).toBe(LAMP['Level.cpp']);
    expect(await coff('test', join(root, 'fresh'))).toMatchObject({ code: 0 });
  });
  it('leaves links and the folders of tools alone', () => {
    const path = folder('links', { 'a.h': '1', '.git/config': 'x', 'node_modules/b/b.h': 'x' });
    try {
      symlinkSync(join(root, 'Lamp'), join(path, 'away'), 'junction');
    } catch {
      // Not every computer lets a program make one.
    }
    expect(filesIn(path).map((f) => f.name)).toEqual(['a.h']);
  });
});

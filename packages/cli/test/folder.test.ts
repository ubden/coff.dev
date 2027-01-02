import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { fromFolder, toFolder, writeProject, zip, type Project } from '@coff/project';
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
  it('says why an archive or a folder is not taken', async () => {
    const library = async (name: string, files: [string, string][]) => {
      writeFileSync(join(root, name), zip(new Map(files)));
      return coff('run', uno, '--library', join(root, name));
    };
    const many = Array.from({ length: 2001 }, (_, i): [string, string] => [`Many/m${i}.h`, '']);
    expect(await library('many.zip', many)).toMatchObject({ code: 2, out: expect.stringContaining('many.zip is too big. It can have up to 400 files, 6 MB in all and 1.5 MB for each file') });
    expect(await library('wide.zip', [['Wide/Wide.h', ' '.repeat(8_000_001)]])).toMatchObject({ code: 2, out: expect.stringContaining('is too big') });
    const locked = zip(new Map([['Knob/Knob.h', KNOB['src/Knob.h']]]));
    for (let at = 0; at < locked.length - 4; at++) if (locked[at] === 0x50 && locked[at + 1] === 0x4b && locked[at + 2] === 1 && locked[at + 3] === 2) locked[at + 8]! |= 1;
    writeFileSync(join(root, 'locked.zip'), locked);
    expect(await coff('run', uno, '--library', join(root, 'locked.zip'))).toMatchObject({ code: 2, out: expect.stringContaining('has a password') });
    expect(await library('some.zip', many.slice(0, 401))).toMatchObject({ code: 2, out: expect.stringContaining('up to 400 files') });
    const big = folder('big', Object.fromEntries(many));
    expect(await coff('run', uno, '--library', big)).toMatchObject({ code: 2, out: expect.stringContaining('big is too big') });
  });
  it('says when a program has too many files, and when it is in the wrong language', async () => {
    const many = folder('many', { 'many.ino': 'void setup() {}\nvoid loop() {}\n', ...Object.fromEntries(Array.from({ length: 125 }, (_, i) => [`t${i}.h`, ''])) });
    expect(await coff('run', uno, '--program', many)).toMatchObject({ code: 2, out: expect.stringContaining('up to 120') });
    expect(await coff('run', uno, '--program', folder('wrong', { 'main.py': 'print(1)\n' }))).toMatchObject({ code: 1, out: expect.stringContaining('does not run MicroPython') });
  });
  it('names a file of the program that is too big, and passes over a film beside it', async () => {
    const main = 'void setup() {}\nvoid loop() {}\n';
    const loud = folder('loud', { 'loud.ino': main, 'sounds.h': ' '.repeat(8_000_001) });
    expect(await coff('run', uno, '--program', loud)).toMatchObject({ code: 2, out: expect.stringMatching(/sounds\.h is too big\. A file can have up to 8 MB/) });
    const film = folder('film', { 'film.ino': main, 'demo.mp4': ' '.repeat(8_000_001) });
    expect((await coff('run', uno, '--program', film, '--for', '0.1')).code).toBe(0);
  });
  it('reads a program from the time before UTF-8, and nothing that is no text', async () => {
    writeFileSync(join(root, 'old.ino'), Buffer.from([...'void setup() { Serial.begin(9600); Serial.println(strlen("'].map((c) => c.charCodeAt(0)).concat(0xfd, 0xfe).concat([...'")); }\nvoid loop() {}\n'].map((c) => c.charCodeAt(0)))));
    expect(await coff('run', uno, '--program', join(root, 'old.ino'), '--expect', '4')).toMatchObject({ code: 0 });
    writeFileSync(join(root, 'photo.ino'), Buffer.from([0xff, 0xd8, 0, 0, 1, 2]));
    expect(await coff('run', uno, '--program', join(root, 'photo.ino'))).toMatchObject({ code: 2, out: expect.stringContaining('is no text file') });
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
    expect(filesIn(path, 'en').map((f) => f.name)).toEqual(['a.h']);
  });
});

describe('a program for ESP-IDF as a folder', { timeout: 60_000 }, () => {
  const BLINK = '#include <stdio.h>\n#include "Level.h"\n#include "led_strip.h"\nvoid app_main(void) { printf("level %d\\n", level(20)); }\n';
  const LEVEL = { 'Level.h': '#pragma once\nint level(int raw);\n', 'Level.c': '#include "Level.h"\nint level(int raw) { return raw * 2 + 1; }\n' };
  const esp32: Project = { ...circuit('espressif/esp32-devkitc-v4'), items: [{ uid: 'b', item: 'espressif/esp32-devkitc-v4', at: [0, 0], rot: 0, code: BLINK, files: Object.entries(LEVEL).map(([name, text]) => ({ name, text })) }] };
  const name = 'esp32-devkitc-v4';

  it('has what idf.py needs, and is the same program when it is read again', async () => {
    const files = toFolder(esp32);
    expect([...files.keys()].sort()).toEqual(['circuit.coff', ...['CMakeLists.txt', 'main/CMakeLists.txt', 'main/Level.c', 'main/Level.h', 'main/idf_component.yml', 'main/main.c'].map((f) => `${name}/${f}`)].sort());
    expect(files.get(`${name}/CMakeLists.txt`)).toContain(`project(${name})`);
    expect(files.get(`${name}/main/idf_component.yml`)).toBe('dependencies:\n  espressif/led_strip: "^3.0.0"\n');
    const again = fromFolder([...files].map(([file, text]) => ({ name: file, data: new TextEncoder().encode(text) })));
    expect(again.items[0]!.code).toBe(BLINK);
    expect(again.items[0]!.files!.map((f) => f.name)).toEqual(['main/Level.c', 'main/Level.h']);
    expect(toFolder(again)).toEqual(files);
    expect(await coff('run', folder('esp', Object.fromEntries(files)), '--expect', 'level 41')).toMatchObject({ code: 0 });
  });
  it('keeps the files that the person wrote', () => {
    const own = [{ name: 'CMakeLists.txt', text: '# mine\n' }, { name: 'main/blink.c', text: BLINK }, { name: 'sdkconfig.defaults', text: 'CONFIG_A=y\n' }];
    const files = toFolder({ ...esp32, items: [{ ...esp32.items[0]!, code: '', files: own }] });
    expect(files.get(`${name}/CMakeLists.txt`)).toBe('# mine\n');
    expect(files.has(`${name}/main/main.c`)).toBe(false);
    const again = fromFolder([...files].map(([file, text]) => ({ name: file, data: new TextEncoder().encode(text) })));
    expect(again.items[0]!.files).toEqual(own.toSorted((a, b) => (a.name < b.name ? -1 : 1)));
  });
  it('runs such a folder from the command line', async () => {
    const board = join(root, 'esp.coff');
    writeFileSync(board, writeProject(circuit('espressif/esp32-devkitc-v4')));
    const one = folder('hello', { 'CMakeLists.txt': 'x\n', 'README.md': 'x\n', 'main/CMakeLists.txt': 'x\n', 'main/hello.c': BLINK, 'main/Level.h': LEVEL['Level.h'], 'main/Level.c': LEVEL['Level.c'] });
    expect(await coff('run', board, '--program', one, '--expect', 'level 41')).toMatchObject({ code: 0 });
    expect(await coff('run', board, '--program', folder('nothing', { 'main/a.c': 'int a;\n' }))).toMatchObject({ code: 2, out: expect.stringContaining('app_main()') });
  });
});

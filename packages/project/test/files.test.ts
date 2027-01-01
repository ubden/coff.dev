import { describe, expect, it } from 'vitest';
import { build } from './desk.ts';
import { belongsToLibrary, belongsToProject, BrokenChip, emptyProject, examplesOf, factsOf, findLibraries, fromFolder, goneFiles, headsOf, isPath, isProjectFolder, layoutOf, librariesFor, onlyItems, readProject, testFolder, textsOf, toFolder, unzip, withCopy, withFiles, writeProject, wrongName, zip, type OwnLibrary, type ProgramFile, type Project } from '../src/index.ts';

const files = (texts: Record<string, string>): ProgramFile[] => Object.entries(texts).map(([name, text]) => ({ name, text }));
const KNOB: OwnLibrary = { name: 'Knob', files: files({ 'library.properties': 'name=Knob\nversion=1.2.0\nsentence=Reads a knob.\nincludes=Knob.h\narchitectures=avr, esp32\n', 'src/Knob.h': '#pragma once\n#include <Tools.h>\n', 'src/KnobInside.h': '', 'src/Knob.cpp': '', 'src/deep/a.cpp': '', 'examples/Read/Read.ino': 'void setup() {}\nvoid loop() {}\n', 'examples/Read/pins.h': '#define A 1' }) };
const TOOLS: OwnLibrary = { name: 'Tools', files: files({ 'Tools.h': 'int a;', 'Tools.cpp': '', 'utility/b.cpp': '', 'other/c.cpp': '' }) };
const PY: OwnLibrary = { name: 'grove', language: 'python', files: files({ 'grove/__init__.py': 'from .a import A', 'grove/a.py': 'A = 1', 'examples/show.py': 'import grove' }) };

const UNO = 'arduino/uno-r3';
const PICO = 'raspberry-pi/pico';
function project(): Project {
  const { project } = build({ u: UNO, p: PICO }, []);
  return {
    ...project,
    items: project.items.map((i) => (i.uid === 'u' ? withFiles({ ...i, name: 'Kontrol kartı', code: '#include <Knob.h>\n#include "b.h"\n' }, files({ 'b.h': 'int b;', 'a.cpp': 'int a;' })) : withFiles({ ...i, language: 'python', code: 'import grove, os\n' }, files({ 'data/notes.txt': 'do re mi\n' })))),
    libraries: [KNOB, TOOLS, PY],
  };
}

describe('the files of a program in a project', () => {
  it('are kept in the order of their names, and only when there are some', () => {
    const p = project();
    expect(p.items[0]!.files!.map((f) => f.name)).toEqual(['a.cpp', 'b.h']);
    expect('files' in withFiles(p.items[0]!, [])).toBe(false);
    expect(readProject(writeProject(p))).toEqual(p);
    expect(writeProject(emptyProject('x'))).not.toContain('files');
  });
  it('come from anywhere: names that lead out, twins and too many of them are refused', () => {
    const bad = (list: unknown) => () => readProject(JSON.stringify({ ...project(), items: [{ ...project().items[0], files: list }], wires: [] }));
    expect(bad([{ name: '../../x.h', text: '' }])).toThrow('structure');
    expect(bad([{ name: '/etc/x', text: '' }])).toThrow('structure');
    expect(bad([{ name: 'C:x.h', text: '' }])).toThrow('structure');
    expect(bad([{ name: 'a.h', text: '' }, { name: 'A.h', text: '' }])).toThrow('structure');
    expect(bad(Array.from({ length: 121 }, (_, i) => ({ name: `a${i}.h`, text: '' })))).toThrow('structure');
    expect(bad([{ name: 'a.h', text: 5 }])).toThrow('structure');
    expect(bad([{ name: 'a.h', text: 'x'.repeat(1_500_001) }])).toThrow('structure');
    expect(bad('a.h')).toThrow('structure');
    expect(() => readProject(JSON.stringify({ ...project(), libraries: [{ name: '../x', files: [] }] }))).toThrow('structure');
    expect(() => readProject(JSON.stringify({ ...project(), libraries: [KNOB, { ...KNOB, name: 'knob' }] }))).toThrow('structure');
  });
  it('have names that every computer takes', () => {
    for (const good of ['Lamp.h', 'src/tones/a_b.cpp', 'veri-2.txt', 'ışık.h', '1.py']) expect(isPath(good)).toBe(true);
    for (const bad of ['', '.git/x', 'a//b', 'a/../b', 'con.h', 'a.', 'a:b', 'x'.repeat(64), 'a/b/c/d/e/f/g/h/i', '-a.h', 'a\\b']) expect(isPath(bad)).toBe(false);
    expect(wrongName('Lamp.h', undefined, ['lamp.h'])!.en).toContain('already');
    expect(wrongName('main.py', 'python', [])!.en).toContain('already');
    expect(wrongName('src', undefined, ['src/a.h'])!.en).toContain('already');
    expect(wrongName('Lamp.h', undefined, ['a.h'])).toBeUndefined();
    expect(wrongName('con.h', undefined, [])!.en).toContain('Windows');
    // Nothing would ever read them.
    expect([wrongName('lamp.py', undefined, []), wrongName('Lamp.h', 'python', []), wrongName('lamp.ino', 'python', [])].every((t) => t?.en.startsWith('The program of this board is in'))).toBe(true);
    expect([wrongName('lamp.py', 'python', []), wrongName('words.txt', 'python', []), wrongName('words.txt', undefined, [])]).toEqual([undefined, undefined, undefined]);
  });
  it('go along when a board is copied, with the libraries that it uses', () => {
    const p = project();
    const copy = onlyItems(p, ['p']);
    expect(copy.libraries!.map((l) => l.name)).toEqual(['grove']);
    expect(onlyItems(p, ['u']).libraries!.map((l) => l.name)).toEqual(['Knob', 'Tools']);
    const { items } = build({ u: UNO, p: PICO }, []);
    const { project: made } = withCopy(emptyProject('x'), copy, items);
    expect(made.libraries).toEqual([PY]);
    expect(made.items[0]!.files![0]!.name).toBe('data/notes.txt');
    expect('libraries' in onlyItems({ ...p, items: p.items.map(({ code: _, ...i }) => i) }, ['u'])).toBe(false);
  });
});

describe('libraries', () => {
  it('have two forms, and say what they are', () => {
    expect(layoutOf(KNOB)).toEqual({ root: 'src/', headers: ['src/Knob.h', 'src/KnobInside.h'], sources: ['src/Knob.cpp', 'src/deep/a.cpp'] });
    expect(layoutOf(TOOLS)).toEqual({ root: '', headers: ['Tools.h'], sources: ['Tools.cpp', 'utility/b.cpp'] });
    expect(factsOf(KNOB)).toEqual({ name: 'Knob', version: '1.2.0', about: 'Reads a knob.', chips: ['avr', 'esp32'], includes: ['Knob.h'] });
    expect([headsOf(KNOB), headsOf(TOOLS), headsOf(PY)]).toEqual([['Knob.h'], ['Tools.h'], ['grove']]);
    expect(examplesOf(KNOB)).toEqual([{ name: 'Read', code: expect.stringContaining('setup'), files: [{ name: 'pins.h', text: '#define A 1' }] }]);
    expect(examplesOf(PY)[0]!.name).toBe('show');
  });
  it('are found in an archive, whatever folder is around them', () => {
    const inside = [...KNOB.files, ...files({ 'README.md': 'x', 'test/test.cpp': 'x', 'extras/big.h': 'x', 'LICENSE': 'MIT' })].map((f) => ({ name: `Knob-1.2.0/${f.name}`, text: f.text }));
    const [knob] = findLibraries(inside, 'Knob-1.2.0') as OwnLibrary[];
    expect(knob!.name).toBe('Knob');
    expect(knob!.files.map((f) => f.name)).toEqual(['LICENSE', 'examples/Read/Read.ino', 'examples/Read/pins.h', 'library.properties', 'src/Knob.cpp', 'src/Knob.h', 'src/KnobInside.h', 'src/deep/a.cpp']);
    expect((findLibraries(files({ 'Beep-master/Beep.h': '', 'Beep-master/Beep.cpp': '' }), 'x') as OwnLibrary[])[0]!.name).toBe('Beep');
    expect((findLibraries(files({ 'Beep.h': '' }), 'My Beep!') as OwnLibrary[])[0]!.name).toBe('My Beep');
    const [py] = findLibraries(files({ 'grove-main/grove/__init__.py': '', 'grove-main/grove/a.py': '', 'grove-main/setup.py': '', 'grove-main/examples/show.py': '' }), 'grove-main') as OwnLibrary[];
    expect(py).toMatchObject({ name: 'grove', language: 'python' });
    expect(py!.files.map((f) => f.name)).toEqual(['examples/show.py', 'grove/__init__.py', 'grove/a.py']);
    expect((findLibraries(files({ 'ssd1306.py': 'x' }), 'ssd1306.py') as OwnLibrary[])[0]!).toEqual({ name: 'ssd1306', language: 'python', files: [{ name: 'ssd1306.py', text: 'x' }] });
    // Several of them in one archive.
    expect((findLibraries(files({ 'libraries/A/library.properties': 'name=A', 'libraries/A/A.h': '', 'libraries/B/library.properties': 'name=B', 'libraries/B/src/B.h': '' }), 'x') as OwnLibrary[]).map((l) => l.name)).toEqual(['A', 'B']);
  });
  it('may be older than UTF-8', async () => {
    const old = new Uint8Array([...'// '].map((c) => c.charCodeAt(0)).concat(0xfd, 0xfe, 0xf0, 10));
    const [library] = findLibraries(textsOf(await unzip(zip(new Map<string, string | Uint8Array>([['Beep/Beep.h', old], ['Beep/Beep.cpp', '// ışık\n']])), belongsToLibrary)), 'x') as OwnLibrary[];
    expect(library!.files.map((f) => f.text)).toEqual(['// ışık\n', '// ışğ\n']);
  });
  it('may lie in an archive full of other things', async () => {
    const pages = Array.from({ length: 2500 }, (_, i): [string, string] => [`Beep/docs/p${i}.html`, '']);
    const archive = zip(new Map([...pages, ['Beep/Beep.h', 'int a;']]));
    expect((await unzip(archive, belongsToLibrary)).map((f) => f.name)).toEqual(['Beep/Beep.h']);
    await expect(unzip(archive)).rejects.toThrow('too big');
  });
  it('says why there is none', () => {
    const inside = { 'src/Knob.h': '', 'src/Knob.cpp': '' };
    expect(findLibraries(files(inside), 'x')).toMatchObject({ en: expect.stringContaining('library.properties') });
    expect(findLibraries(files({ 'blink/blink.ino': '' }), 'x')).toMatchObject({ en: expect.stringContaining('program and no library') });
    expect(findLibraries(files({ 'a.txt': '' }), 'x')).toMatchObject({ en: expect.stringContaining('no library in here') });
  });
  it('come along with those that they use', () => {
    const item = { ...project().items[0]!, code: '#include <Knob.h>' };
    expect(librariesFor([item], [PY, KNOB, TOOLS]).map((l) => l.name)).toEqual(['Knob', 'Tools']);
    expect(librariesFor([{ ...item, code: '// #include\n' }], [KNOB])).toEqual([]);
    expect(librariesFor([{ ...item, code: 'from grove.a import A' }], [PY])).toEqual([PY]);
  });
});

describe('a project as a folder', () => {
  const loose = (all: Map<string, string>) => [...all].map(([name, text]) => ({ name, data: new TextEncoder().encode(text) }));
  it('has a file for every program, and is the same again when it is read', () => {
    const p = project();
    const folder = toFolder(p);
    expect([...folder.keys()].filter((n) => !n.startsWith('libraries/'))).toEqual(['circuit.coff', 'Kontrol-karti/Kontrol-karti.ino', 'Kontrol-karti/a.cpp', 'Kontrol-karti/b.h', 'pico/main.py', 'pico/data/notes.txt']);
    expect(folder.get('circuit.coff')).not.toContain('#include');
    const { files: _, ...one } = p.items[0]!;
    expect(goneFiles(folder.get('circuit.coff')!, toFolder({ ...p, items: [one, ...p.items.slice(1)] }))).toEqual(['Kontrol-karti/a.cpp', 'Kontrol-karti/b.h']);
    expect(goneFiles('{"items": [{"folder": "uno"}, null], "saved": ["../a.h", "x/../../b", "mine.txt", 5, "uno/c.h", "src/mine.c", "uno/../src/mine.c"]}', folder)).toEqual(['uno/c.h']);
    expect(folder.has('libraries/Knob/src/deep/a.cpp')).toBe(true);
    const back = fromFolder(loose(folder));
    expect({ ...back, libraries: [...back.libraries!].sort((a, b) => a.name.localeCompare(b.name)).map((l) => l.name) }).toEqual({ ...p, libraries: ['grove', 'Knob', 'Tools'] });
    expect(back.libraries!.find((l) => l.name === 'grove')!.language).toBe('python');
  });
  it('goes through an archive', async () => {
    const all = new Map([...toFolder(project())].map(([n, t]) => [`robot/${n}`, t]));
    const back = await unzip(zip(all), belongsToProject);
    expect(isProjectFolder(back.map((f) => f.name))).toBe(true);
    expect(fromFolder(back).items[0]!.code).toBe(project().items[0]!.code);
  });
  it('gives two boards with one name two folders', () => {
    const p = project();
    const twins = toFolder({ ...p, items: p.items.map((i) => ({ ...i, name: 'Libraries' })) });
    expect([...twins.keys()].filter((n) => /\.ino$|main\.py$/.test(n) && !n.includes('examples/'))).toEqual(['Libraries-2/Libraries-2.ino', 'Libraries-3/main.py']);
  });
  it('loses nothing when a file is called like the program in the folder', () => {
    const p = project();
    p.items[0] = { ...p.items[0]!, name: 'Lamp', files: files({ 'Lamp.ino': '// a tab', 'lamp-2.ino': '// another one' }) };
    const folder = toFolder(p);
    expect([...folder.keys()].filter((n) => n.startsWith('Lamp'))).toEqual(['Lamp-3/Lamp-3.ino', 'Lamp-3/Lamp.ino', 'Lamp-3/lamp-2.ino']);
    const back = fromFolder([...folder].map(([name, text]) => ({ name, data: new TextEncoder().encode(text) })));
    expect(back.items[0]).toMatchObject({ code: p.items[0]!.code, files: p.items[0]!.files });
  });
  it('takes what somebody changed in it, and refuses what is broken', () => {
    const folder = toFolder(project());
    folder.set('Kontrol-karti/new.h', 'int n;');
    folder.delete('Kontrol-karti/a.cpp');
    expect(fromFolder(loose(folder)).items[0]!.files!.map((f) => f.name)).toEqual(['b.h', 'new.h']);
    expect(() => fromFolder(loose(new Map([['a.ino', '']])))).toThrow();
    folder.set('circuit.coff', folder.get('circuit.coff')!.replace('"Kontrol-karti"', '"../x"'));
    expect(() => fromFolder(loose(folder))).toThrow('structure');
  });
  it('takes a chip that was put into it by hand, and names a file of a chip that is missing', () => {
    const folder = toFolder({ ...emptyProject('x'), items: [{ uid: 'c', item: 'own/gate', at: [0, 0], rot: 0 }] });
    const chip = { description: '{ "name": "Gate", "pins": ["GND", "OUT"] }', program: 'void chip_init(void) {}' };
    folder.set('chips/gate/chip.json', chip.description).set('chips/gate/chip.c', chip.program);
    expect(fromFolder(loose(folder)).chips).toEqual({ gate: chip });
    folder.delete('chips/gate/chip.c');
    const wrong = (): string => {
      try {
        return String(fromFolder(loose(folder)));
      } catch (e) {
        return e instanceof BrokenChip ? e.words().en : 'other';
      }
    };
    expect(wrong()).toBe('The chip "gate": The file chips/gate/chip.c is missing.');
    folder.delete('chips/gate/chip.json');
    folder.set('chips/My Gate/chip.c', '');
    expect(wrong()).toContain('small letters');
  });
  it('comes out of an archive whatever its folder is called', async () => {
    const project: Project = { ...emptyProject('x'), items: [{ uid: 'u', item: UNO, at: [0, 0], rot: 0, code: '// main' }] };
    for (const name of ["Ali'nin lambası, yeni!", '(2026) Lambalar/Bas yak, bas söndür', 'A very long name, longer than the name of any file may be in a project']) {
      const back = await unzip(zip(new Map([...toFolder(project)].map(([n, t]) => [`${name}/${n}`, t]))), belongsToProject);
      expect(fromFolder(back).items[0]!.code, name).toBe('// main');
    }
    expect(await unzip(zip(new Map(['../a.h', 'x/../../a.h', '/a.h', '.git/a.h', 'x/,.h'].map((n) => [n, ''])))).then((f) => f.map((g) => g.name))).toEqual([]);
  });
  it('takes the program of a Raspberry Pi for Python, whether it says so or not', () => {
    const { project, items } = build({ pi: 'raspberry-pi/4-model-b', u: UNO }, []);
    for (const p of project.items) p.code = '# mine';
    const folder = toFolder(project, (id) => items.get(id));
    expect([...folder.keys()]).toEqual(['circuit.coff', '4-model-b/main.py', 'uno-r3/uno-r3.ino']);
    expect(fromFolder(loose(folder)).items).toEqual(project.items);
  });
  it('for git has a test, opens again with its programs, and so does an older one', () => {
    const { project, items } = build({ u: UNO, p: PICO }, []);
    const whole = { ...project, items: project.items.map((p) => (p.uid === 'u' ? { ...p, code: '// uno' } : { ...p, code: '# pico', language: 'python' as const })) };
    const folder = testFolder(whole, (id) => items.get(id), [{ name: '', checks: [{ run: 2 }] }, { name: 'Gece ışığı', checks: [{ run: 1 }] }]);
    expect([...folder.keys()]).toEqual(['circuit.coff', 'uno-r3/uno-r3.ino', 'pico/main.py', 'circuit.check.json', 'gece-isigi.check.json', '.github/workflows/circuit.yml']);
    expect(fromFolder(loose(folder))).toEqual(whole);
    const old = new Map([['circuit.coff', writeProject(project)], ['u.ino', '// uno'], ['p.py', '# pico']]);
    expect(fromFolder(loose(old))).toEqual(whole);
  });
});

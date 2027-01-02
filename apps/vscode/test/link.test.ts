import { addStep, goBack, readProject, startLanes, writeProject, type Project } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { asFiles, asText, HostFile } from '../../desktop/src/host/host-file.ts';
import { Follower } from '../../desktop/src/assistant/follow.ts';
import { gather, Link, Newer, plain, type Disk } from '../src/link.ts';
import { pageFor } from '../src/page.ts';
import type { FromPage, ToPage } from '../src/talk.ts';

const UNO = 'arduino/uno-r3';
const circuit = (folder: string, more: object = {}) => JSON.stringify({ format: 1, name: 'x', items: [{ uid: 'u', item: UNO, at: [0, 0], rot: 0, folder, ...more }], wires: [] }, null, 2);

/** A folder in the memory. `log`: what was done to it. */
function folder(start: Record<string, string>) {
  const files = new Map(Object.entries(start));
  const log: string[] = [];
  const disk: Disk = {
    text: (name) => Promise.resolve(files.get(name)),
    list: (below) => Promise.resolve([...files.keys()].filter((f) => f.startsWith(`${below}/`))),
    beside: () => Promise.resolve([...new Set([...files.keys()].map((f) => f.split('/')[0]!))]),
    write: async (name, text, was) => {
      if ((files.has(name) ? plain(files.get(name)!) : undefined) !== was) throw new Newer();
      log.push(`write ${name}`);
      files.set(name, text);
    },
    remove: (name) => Promise.resolve(void (log.push(`remove ${name}`), files.delete(name))),
    unmake: (name) => Promise.resolve(void (log.push(`unmake ${name}`), files.delete(name))),
  };
  return { files, log, disk };
}

/** The window and the editor, tied together. */
function pair(start: Record<string, string>, main = 'circuit.coff') {
  const there = folder(start);
  const told: ToPage[] = [];
  const file = new HostFile(main, (m) => void link.hear(m), () => new Map());
  const link: Link = new Link(main, there.disk, (m) => (told.push(m), file.hear(m)));
  let [id, lanes, n] = ['', startLanes(readProject('{"format":1,"name":"","items":[],"wires":[]}')), 0];
  const follow = new Follower({ id: () => id, project: () => lanes.now, load: (t) => Promise.resolve(readProject(t)), open: (p) => Promise.resolve(void ([id, lanes] = [`p${++n}`, startLanes(p)])), put: (p, apart) => void (lanes = addStep(lanes, p, apart ? '' : 'host')) });
  return {
    ...there, link, file, follow, told,
    get project() { return lanes.now; },
    set project(p: Project) { lanes = addStep(lanes, p); },
    back: (lane: 'circuit' | 'program') => void (lanes = goBack(lanes, lane)),
    async open() { await link.hear({ type: 'ready' }); return follow.open(file); },
    /** Until desk and folder have nothing more to say to each other. */
    async settle() { await link.changed(); for (let i = 0; i < 5; i++) { await follow.look(); await link.changed(); } },
  };
}
const moved = (p: Project, x: number): Project => ({ ...p, items: p.items.map((i, n) => (n ? i : { ...i, at: [x, 0] })) });
const typed = (p: Project, code: string): Project => ({ ...p, items: p.items.map((i) => ({ ...i, code })) });

describe('the files around a circuit', () => {
  it('are its programs, libraries and chips, and nothing else', async () => {
    const { disk } = folder({ 'circuit.coff': circuit('Blink'), 'Blink/Blink.ino': 'a\r\nb', 'Blink/Lamp.h': 'h', 'Other/Other.ino': 'x', 'libraries/Knob/Knob.h': 'k', 'README.md': 'r', 'Blink/build/x.ino': 'no' });
    expect([...(await gather('circuit.coff', disk)).files].slice(1)).toEqual([['Blink/Blink.ino', 'a\nb'], ['Blink/Lamp.h', 'h'], ['libraries/Knob/Knob.h', 'k']]);
  });

  it('are none for a circuit under another name', async () => {
    const { disk } = folder({ 'alarm.coff': circuit('Blink'), 'Blink/Blink.ino': 'x' });
    expect([...(await gather('alarm.coff', disk)).files.keys()]).toEqual(['alarm.coff']);
  });

  it('may not lie outside of its folder', async () => {
    const { disk } = folder({ 'circuit.coff': circuit('../secret'), '../secret/a.ino': 'x' });
    expect([...(await gather('circuit.coff', disk)).files.keys()]).toEqual(['circuit.coff']);
  });
});

describe('a window and the folder of its circuit', () => {
  const START = { 'circuit.coff': circuit('Blink'), 'Blink/Blink.ino': 'void setup() {}', 'notes.txt': 'mine' };

  it('opens the circuit with its program', async () => {
    const t = pair(START);
    expect(await t.open()).toBe(true);
    expect(t.project.items[0]).toMatchObject({ uid: 'u', code: 'void setup() {}' });
    expect(t.log).toEqual([]);
  });

  it('writes a change of the program into the file where it lies', async () => {
    const t = pair(START);
    await t.open();
    t.project = typed(t.project, 'void loop() {}');
    await t.follow.look(0);
    await t.follow.look(1);
    expect(t.files.get('Blink/Blink.ino')).toBe('void loop() {}');
    expect([...t.files.keys()].sort()).toEqual(['Blink/Blink.ino', 'circuit.coff', 'notes.txt']);
    expect(t.follow.now?.state).toBe('calm');
    // What the editor says about the files that were just written is nothing new.
    await t.link.changed();
    await t.follow.look(2);
    expect(t.project.items[0]!.code).toBe('void loop() {}');
    expect(t.told.filter((m) => m.type === 'files')).toHaveLength(1);
  });

  it('keeps a program under the name that somebody gave it', async () => {
    const t = pair({ 'circuit.coff': circuit('Blink'), 'Blink/main2.ino': 'x' });
    await t.open();
    t.project = typed(t.project, 'y');
    await t.follow.look(0);
    await t.follow.look(1);
    expect([...t.files.keys()].sort()).toEqual(['Blink/main2.ino', 'circuit.coff']);
    expect(t.files.get('Blink/main2.ino')).toBe('y');
  });

  it('takes what somebody types in the editor', async () => {
    const t = pair(START);
    await t.open();
    t.files.set('Blink/Blink.ino', 'int a;\r\n');
    await t.link.changed();
    await t.follow.look();
    expect(t.project.items[0]!.code).toBe('int a;\n');
    expect(t.log).toEqual([]);
  });

  it('asks when both were changed, and writes over nothing', async () => {
    const t = pair(START);
    await t.open();
    t.project = typed(t.project, 'mine');
    await t.follow.look(0);
    // The editor has not told yet.
    t.files.set('Blink/Blink.ino', 'theirs');
    await t.follow.look(1);
    expect(t.files.get('Blink/Blink.ino')).toBe('theirs');
    expect(t.follow.now?.state).toBe('calm');
    await t.follow.look(2);
    expect(t.follow.now?.state).toBe('both');
    await t.follow.keepDesk();
    await t.follow.look(3);
    await t.follow.look(4);
    expect(t.files.get('Blink/Blink.ino')).toBe('mine');
  });

  it('makes the files of a new board and takes those of one that went away', async () => {
    const t = pair(START);
    await t.open();
    t.project = { ...t.project, items: [...t.project.items, { uid: 'p', item: 'raspberry-pi/pico', at: [9, 9], rot: 0, language: 'python', code: 'print(1)' }] };
    await t.follow.look(0);
    await t.follow.look(1);
    expect(t.files.get('pico/main.py')).toBe('print(1)');
    t.project = { ...t.project, items: t.project.items.filter((i) => i.uid !== 'p') };
    await t.follow.look(2);
    await t.follow.look(3);
    expect(t.files.has('pico/main.py')).toBe(false);
    expect(t.files.get('notes.txt')).toBe('mine');
    expect(t.log.filter((l) => l.startsWith('remove'))).toEqual(['remove pico/main.py']);
  });

  it('gives a new program no name that something else has', async () => {
    const t = pair({ 'circuit.coff': circuit('Blink').replace(/"items": \[[\s\S]*\],\n {2}"wires"/, '"items": [], "wires"'), 'pico/main.py': 'my own' });
    await t.open();
    expect(t.project.items).toHaveLength(0);
    t.project = { ...t.project, items: [{ uid: 'p', item: 'raspberry-pi/pico', at: [9, 9], rot: 0, language: 'python', code: 'print(1)' }] };
    await t.follow.look(0);
    await t.follow.look(1);
    expect(t.files.get('pico/main.py')).toBe('my own');
    expect(t.files.get('pico-2/main.py')).toBe('print(1)');
  });

  it('waits while the circuit cannot be read', async () => {
    const t = pair(START);
    await t.open();
    t.files.set('circuit.coff', '{ "format": 1, "items": [');
    await t.link.changed();
    await t.follow.look();
    expect(t.project.items).toHaveLength(1);
    t.files.set('circuit.coff', START['circuit.coff']);
    await t.link.changed();
    await t.follow.look();
    expect(t.follow.now?.state).toBe('calm');
  });

  it('keeps a circuit of one file in that file', async () => {
    const one = writeProject({ format: 1, name: 'x', items: [{ uid: 'u', item: UNO, at: [0, 0], rot: 0, code: 'a' }], wires: [] });
    const t = pair({ 'alarm.coff': one }, 'alarm.coff');
    await t.open();
    t.project = typed(t.project, 'b');
    await t.follow.look(0);
    await t.follow.look(1);
    expect([...t.files.keys()]).toEqual(['alarm.coff']);
    expect(readProject(t.files.get('alarm.coff')!).items[0]!.code).toBe('b');
  });

  it('says so when the disk does not take it', async () => {
    const t = pair(START);
    await t.open();
    t.disk.write = () => Promise.reject(new Error('full'));
    t.project = typed(t.project, 'mine');
    await t.follow.look(0);
    await t.follow.look(1);
    expect(t.follow.now?.state).toBe('unwritten');
    expect(t.project.items[0]!.code).toBe('mine');
  });
});

describe('two people at one circuit', () => {
  const START = { 'circuit.coff': circuit('Blink'), 'Blink/Blink.ino': 'old' };

  it('do not lose what one of them types while the other one is written', async () => {
    const t = pair(START);
    await t.open();
    const write = t.disk.write;
    t.disk.write = async (name, text, was) => {
      await write(name, text, was);
      if (name === 'circuit.coff') t.files.set('Blink/Blink.ino', 'typed meanwhile');
    };
    t.project = moved(t.project, 5);
    await t.follow.flush();
    await t.settle();
    expect(t.project.items[0]!.code).toBe('typed meanwhile');
    t.project = moved(t.project, 9);
    await t.follow.flush();
    await t.settle();
    expect(t.files.get('Blink/Blink.ino')).toBe('typed meanwhile');
  });

  it('do not write over a letter that came after the last look', async () => {
    const t = pair(START);
    await t.open();
    const write = t.disk.write;
    t.disk.write = (name, text, was) => (t.disk.write = write, t.files.set('Blink/Blink.ino', 'newest'), write(name, text, was));
    t.project = typed(t.project, 'mine');
    await t.follow.flush();
    expect(t.files.get('Blink/Blink.ino')).toBe('newest');
    await t.settle();
    expect(t.follow.now?.state).toBe('both');
  });

  it('may work in the drawing and in the program at once', async () => {
    const t = pair({ ...START, 'Blink/Lamp.h': 'h' });
    await t.open();
    t.project = moved(t.project, 7);
    t.files.set('Blink/Lamp.h', 'typed');
    await t.settle();
    expect(t.follow.now?.state).toBe('calm');
    expect(t.project.items[0]).toMatchObject({ at: [7, 0], code: 'old', files: [{ name: 'Lamp.h', text: 'typed' }] });
    expect(readProject(t.files.get('circuit.coff')!).items[0]!.at).toEqual([7, 0]);
    expect(t.files.get('Blink/Lamp.h')).toBe('typed');
  });

  it('get back what the answer took away', async () => {
    const t = pair(START);
    await t.open();
    t.project = typed(t.project, 'desk');
    t.files.set('Blink/Blink.ino', 'an hour of typing');
    await t.settle();
    expect(t.follow.now?.state).toBe('both');
    await t.follow.keepDesk();
    await t.settle();
    expect(t.files.get('Blink/Blink.ino')).toBe('desk');
    t.back('program');
    expect(t.project.items[0]!.code).toBe('an hour of typing');
  });
});

describe('a program that is not where the circuit looks for it', () => {
  it.each([
    ['the folder has another name', (f: Map<string, string>) => (f.set('Lamp/Blink.ino', f.get('Blink/Blink.ino')!), f.delete('Blink/Blink.ino')), 'Blink/Blink.ino'],
    ['the program has another name', (f: Map<string, string>) => (f.set('Blink/notes.txt', 'x'), f.delete('Blink/Blink.ino')), 'Blink/Blink.ino'],
  ])('leaves everything as it is: %s', async (_, change, lost) => {
    const t = pair({ 'circuit.coff': circuit('Blink'), 'Blink/Blink.ino': 'mine' });
    await t.open();
    change(t.files);
    await t.settle();
    t.project = moved(t.project, 5);
    await t.follow.flush();
    await t.settle();
    await t.settle();
    expect(t.log).toEqual([]);
    expect(t.project.items[0]!.code).toBe('mine');
    expect(t.follow.now).toMatchObject({ state: 'broken', lost: [lost] });
    t.files.set('Blink/Blink.ino', 'mine');
    await t.settle();
    expect(t.follow.now?.state).toBe('calm');
    expect(readProject(t.files.get('circuit.coff')!).items[0]!.at).toEqual([5, 0]);
  });

  it('says so when a file is there and cannot be read', async () => {
    const t = pair({ 'circuit.coff': circuit('Blink'), 'Blink/Blink.ino': 'mine', 'Blink/other.ino': 'x' });
    const text = t.disk.text;
    t.disk.text = (name) => (name === 'Blink/Blink.ino' ? Promise.resolve(undefined) : text(name));
    expect(await t.open()).toBe(false);
    expect(t.file.lost()).toEqual(['Blink/Blink.ino']);
  });

  it('has to do with the name of the circuit', async () => {
    const t = pair({ 'alarm.coff': circuit('Blink'), 'Blink/Blink.ino': 'mine' }, 'alarm.coff');
    expect(await t.open()).toBe(false);
    expect(t.file.lost()).toEqual(['circuit.coff']);
  });
});

describe('names that no folder can have', () => {
  it.each(['COM3', 'Build', 'nul', 'node_modules'])('do not keep a board called %s from being saved', async (name) => {
    const t = pair({ 'circuit.coff': writeProject({ format: 1, name: 'x', items: [], wires: [] }) });
    await t.open();
    t.project = { ...t.project, items: [{ uid: 'u', item: UNO, name, at: [0, 0], rot: 0, code: 'a', files: [{ name: 'a/b/c/d/e/f/g/h.h', text: 'deep' }] }] };
    await t.follow.flush();
    expect(t.follow.now?.state).toBe('calm');
    expect(t.files.get('uno-r3/uno-r3.ino')).toBe('a');
    expect((await gather('circuit.coff', t.disk)).files.get('uno-r3/a/b/c/d/e/f/g/h.h')).toBe('deep');
  });

  it('Blink and blink are one folder', async () => {
    const t = pair({ 'circuit.coff': circuit('Blink'), 'blink/Blink.ino': 'mine' });
    t.disk.list = (below) => Promise.resolve([...t.files.keys()].filter((f) => f.toLowerCase().startsWith(`${below.toLowerCase()}/`)).map((f) => below + f.slice(below.length)));
    t.disk.text = (name) => Promise.resolve([...t.files].find(([f]) => f.toLowerCase() === name.toLowerCase())?.[1]);
    await t.open();
    t.project = moved(t.project, 5);
    await t.follow.flush();
    expect(t.log).toEqual(['write circuit.coff']);
    expect(readProject(t.files.get('circuit.coff')!).items[0]).toMatchObject({ folder: 'Blink' });
  });
});

describe('a write that fails halfway', () => {
  it('leaves nothing behind, and is not tried without end', async () => {
    const t = pair({ 'circuit.coff': circuit('Blink'), 'Blink/Blink.ino': 'old' });
    await t.open();
    const write = t.disk.write;
    let tries = 0;
    t.disk.write = (name, text, was) => (name === 'circuit.coff' ? (tries++, Promise.reject(new Error('read only'))) : write(name, text, was));
    t.project = { ...typed(t.project, 'new'), items: [...typed(t.project, 'new').items, { uid: 'p', item: 'raspberry-pi/pico', at: [9, 9], rot: 0, language: 'python', code: 'print(1)' }] };
    await t.follow.flush();
    for (let at = 0; at < 20; at++) await t.follow.look(performance.now() + at * 100);
    expect(tries).toBe(1);
    expect(t.follow.now?.state).toBe('unwritten');
    expect([...t.files.keys()].sort()).toEqual(['Blink/Blink.ino', 'circuit.coff']);
    expect(t.files.get('Blink/Blink.ino')).toBe('old');
    t.disk.write = write;
    await t.follow.look(performance.now() + 9000);
    expect(t.follow.now?.state).toBe('calm');
    expect(t.files.get('pico/main.py')).toBe('print(1)');
  });
});

describe('an Arduino sketchbook with a circuit in it', () => {
  it('opens without its hundred libraries', async () => {
    const libraries = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`libraries/Lib${i}/Lib${i}.h`, 'x']));
    const t = pair({ 'circuit.coff': circuit('Blink').replace('"wires"', '"saved": ["libraries/Lib7/Lib7.h"], "wires"'), 'Blink/Blink.ino': 'a', ...libraries });
    expect(await t.open()).toBe(true);
    expect(t.project.libraries?.map((l) => l.name)).toEqual(['Lib7']);
    t.project = moved(t.project, 5);
    await t.follow.flush();
    expect(t.log).toEqual(['write circuit.coff']);
  });
});

describe('a circuit from somebody else', () => {
  it('cannot take away files that are no part of a circuit', async () => {
    const text = circuit('Blink').replace('"wires"', '"saved": ["chips/taxes/2026.txt", "chips/taxes.txt", "libraries/a.txt", "notes.txt"], "wires"');
    const t = pair({ 'circuit.coff': text, 'Blink/Blink.ino': 'a', 'chips/taxes/2026.txt': 'mine', 'chips/taxes.txt': 'mine', 'libraries/a.txt': 'mine', 'notes.txt': 'mine' });
    await t.open();
    t.project = moved(t.project, 5);
    await t.follow.flush();
    expect(t.log).toEqual(['write circuit.coff']);
  });
});

describe('a window that asks for too much', () => {
  const ask = async (files: [string, string][]) => {
    const t = folder({ 'circuit.coff': circuit('Blink'), 'Blink/Blink.ino': 'x', 'notes.txt': 'mine', 'Mine/a.ino': 'mine' });
    const told: ToPage[] = [];
    const link = new Link('circuit.coff', t.disk, (m) => void told.push(m));
    await link.hear({ type: 'ready' });
    await link.hear({ type: 'write', on: 1, files } satisfies FromPage);
    return { ...t, last: told.at(-1) };
  };
  it.each([[[['circuit.coff', '{}'], ['../a.ino', 'x']]], [[['circuit.coff', '{}'], ['notes.txt', 'x']]], [[['circuit.coff', '{}'], ['.vscode/tasks.json', 'x']]], [[['circuit.coff', '{}'], ['Mine/a.ino', 'x']]], [[['Blink/Blink.ino', 'x']]]] as [[string, string][]][])('writes nothing at all: %j', async (files) => {
    const t = await ask(files);
    expect(t.log).toEqual([]);
    expect(t.last).toEqual({ type: 'refused', why: 'disk' });
  });
});

describe('a circuit in a folder as one text', () => {
  it('comes back the same', () => {
    const files: [string, string][] = [['circuit.coff', circuit('Blink')], ['Blink/Blink.ino', 'x'], ['Blink/Lamp.h', 'y']];
    const text = asText('circuit.coff', files);
    expect(readProject(text).items[0]).toMatchObject({ code: 'x', files: [{ name: 'Lamp.h', text: 'y' }] });
    expect(asFiles('circuit.coff', text, new Map()).map(([name]) => name)).toEqual(['circuit.coff', 'uno-r3/uno-r3.ino', 'uno-r3/Lamp.h']);
    expect(asText('circuit.coff', [['circuit.coff', 'no circuit']])).toBe('');
  });
});

describe('the page for a window', () => {
  const html = '<!doctype html>\n<html lang="tr">\n  <head>\n    <meta http-equiv="Content-Security-Policy" content="frame-src \'none\'" />\n    <script>\n      look();\n    </script>\n    <script type="module" crossorigin src="./assets/index.js"></script>\n    <link rel="stylesheet" href="./assets/index.css">\n  </head>\n</html>';
  const page = pageFor(html, 'https://files.example/app', 'https://files.example', { id: '1', name: 'a</script>.coff', lang: 'en', look: 'light' });

  it('takes its files from where the editor has them', () => {
    expect(page).toContain('src="https://files.example/app/assets/index.js"');
    expect(page).toContain('href="https://files.example/app/assets/index.css"');
    expect(page).not.toContain('"./');
    expect(page).not.toContain('look();');
  });

  it('may reach nothing but those', () => {
    expect(page.match(/Content-Security-Policy/g)).toHaveLength(1);
    expect(page).toContain("default-src 'none'; script-src https://files.example blob:");
  });

  it('does not end its own script with the name of a file', () => {
    expect(page.match(/<\/script>/g)).toHaveLength(2);
    expect(page).toContain('a\\u003c/script>.coff');
  });
});

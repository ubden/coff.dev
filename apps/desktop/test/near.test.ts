import { emptyProject, readProject, writeProject, type Project } from '@coff/project';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Follower, plain, readable, shellFile } from '../src/assistant/follow.ts';
import { NearFile, pagePlace, shellPlace, type Place } from '../src/host/near.ts';
import { Files, handle, ROOT, shell } from './near-files.ts';

const circuit = (folder?: string) => JSON.stringify({ format: 1, name: 'lamp', items: [{ uid: 'u', item: 'arduino/uno-r3', at: [0, 0], rot: 0, ...(folder && { folder }) }], wires: [] }, null, 2);
const START = { 'circuit.coff': circuit('Blink'), 'Blink/Blink.ino': 'void setup() {}', 'Blink/Lamp.h': 'int lamp;', 'notes.txt': 'mine' };

/** A desk that follows a folder. */
function desk(place: Place) {
  let [now, n]: [Project, number] = [emptyProject(''), 0];
  const past: Project[] = [];
  const file = new NearFile(place, () => new Map());
  const follow = new Follower({
    id: () => String(n),
    project: () => now,
    load: async (t) => readProject(t),
    open: async (p) => void ([now, n] = [p, n + 1]),
    put: (p) => void (past.push(now), (now = p)),
  });
  return {
    file, follow, past,
    get now() { return now; },
    type: (code: string) => void (now = { ...now, items: now.items.map((i) => ({ ...i, code })) }),
    move: (x: number) => void (now = { ...now, items: now.items.map((i) => ({ ...i, at: [x, 0] as const })) }) as never,
    /** Until desk and folder have nothing more to say to each other. */
    settle: async () => {
      for (let i = 0; i < 5; i++) await follow.look();
    },
  };
}

const PLACES: [name: string, place: (files: Files) => Place][] = [
  ['a browser', (files) => pagePlace(handle(files))],
  ['the installed program', (files) => (vi.stubGlobal('__TAURI__', shell(files)), shellPlace(ROOT))],
];

describe.each(PLACES)('a folder that %s follows', (_, place) => {
  afterEach(() => vi.unstubAllGlobals());

  it('comes onto the desk with its programs, and nothing is written', async () => {
    const files = new Files(START);
    const before = JSON.stringify([...files.all]);
    const t = desk(place(files));
    expect(await t.follow.open(t.file)).toBe(true);
    expect(t.now.items[0]).toMatchObject({ uid: 'u', code: 'void setup() {}', files: [{ name: 'Lamp.h', text: 'int lamp;' }] });
    await t.settle();
    expect(JSON.stringify([...files.all])).toBe(before);
    expect(t.follow.now?.state).toBe('calm');
    t.follow.stop();
  });

  it('gets what changes on the desk, each program in its own file', async () => {
    const files = new Files({ ...START, 'Blink/Blink.ino': '\uFEFFvoid setup() {}\r\n' });
    const t = desk(place(files));
    await t.follow.open(t.file);
    t.type('void loop() {}\n');
    await t.settle();
    // As the person had it: with the mark at the start and the ends of lines of Windows.
    expect(files.text('Blink/Blink.ino')).toBe('\uFEFFvoid loop() {}\r\n');
    // The circuit now knows which files belong to it. Nothing else is different in there.
    expect(JSON.parse(files.text('circuit.coff')!)).toEqual({ ...(JSON.parse(START['circuit.coff']) as object), saved: ['Blink/Blink.ino', 'Blink/Lamp.h'] });
    expect(files.names()).toEqual(['Blink/Blink.ino', 'Blink/Lamp.h', 'circuit.coff', 'notes.txt']);
    t.follow.stop();
  });

  it('brings what an editor writes onto the desk as one step', async () => {
    const files = new Files(START);
    const t = desk(place(files));
    await t.follow.open(t.file);
    files.put('Blink/Blink.ino', 'int new;');
    files.put('Blink/More.h', 'int more;');
    await t.settle();
    expect(t.now.items[0]).toMatchObject({ code: 'int new;', files: [{ name: 'Lamp.h' }, { name: 'More.h', text: 'int more;' }] });
    expect(t.past).toHaveLength(1);
    t.follow.stop();
  });

  it('puts both together when the circuit and a program changed at once', async () => {
    const files = new Files(START);
    const t = desk(place(files));
    await t.follow.open(t.file);
    t.move(300);
    files.put('Blink/Blink.ino', 'int new;');
    await t.settle();
    expect(t.now.items[0]).toMatchObject({ at: [300, 0], code: 'int new;' });
    expect(readProject(files.text('circuit.coff')!).items[0]!.at).toEqual([300, 0]);
    expect(files.text('Blink/Blink.ino')).toBe('int new;');
    t.follow.stop();
  });

  it('writes nothing while a program is away, and goes on when it is back', async () => {
    const files = new Files(START);
    const t = desk(place(files));
    await t.follow.open(t.file);
    const was = files.all.get('Blink/Blink.ino')!;
    files.all.delete('Blink/Blink.ino');
    files.all.delete('Blink/Lamp.h');
    for (let i = 0; i < 8; i++) await t.follow.look();
    expect(t.follow.now).toMatchObject({ state: 'broken', lost: [expect.stringContaining('Blink')] });
    t.move(50);
    await t.settle();
    expect(files.names()).toEqual(['circuit.coff', 'notes.txt']);
    files.put('Blink/Blink.ino', was.data);
    files.put('Blink/Lamp.h', 'int lamp;');
    await t.settle();
    expect(t.follow.now?.state).toBe('calm');
    expect(readProject(files.text('circuit.coff')!).items[0]!.at).toEqual([50, 0]);
    t.follow.stop();
  });

  it('says that it is gone together with the circuit, with a stick for example', async () => {
    const files = new Files(START);
    const t = desk(place(files));
    await t.follow.open(t.file);
    const all = [...files.all];
    files.all.clear();
    for (let i = 0; i < 8; i++) await t.follow.look();
    expect(t.follow.now?.state).toBe('gone');
    for (const [name, file] of all) files.all.set(name, file);
    await t.settle();
    expect(t.follow.now?.state).toBe('calm');
    expect(t.now.items[0]).toMatchObject({ code: 'void setup() {}' });
    t.follow.stop();
  });

  it('takes a whole circuit too, and gives its program a file', async () => {
    const files = new Files({ 'circuit.coff': writeProject(readProject(circuit())) });
    const t = desk(place(files));
    expect(await t.follow.open(t.file)).toBe(true);
    t.type('void setup() {}');
    await t.settle();
    expect(files.names()).toHaveLength(2);
    expect(files.names().find((f) => f.endsWith('.ino'))).toBeDefined();
    expect(files.text('circuit.coff')).not.toContain('void setup');
    t.follow.stop();
  });
});

describe('a file that goes away with its board', () => {
  afterEach(() => vi.unstubAllGlobals());
  /** With a second board whose program lies in a folder that was written with the circuit. */
  const two = { ...START, 'circuit.coff': JSON.stringify({ ...JSON.parse(START['circuit.coff']) as object, saved: ['Blink/Blink.ino', 'Blink/Lamp.h'] }) };

  it('can be taken back in a browser from a folder that belongs to no circuit', async () => {
    const files = new Files(two);
    const t = desk(pagePlace(handle(files)));
    await t.follow.open(t.file);
    const gone = { ...t.now.items[0]!, files: [] };
    (t as { now: Project }).now.items.splice(0, 1, gone);
    t.type('void setup() {}');
    await t.settle();
    expect(files.all.has('Blink/Lamp.h')).toBe(false);
    const kept = files.names().find((f) => f.startsWith('.coff-removed/'));
    expect(kept).toMatch(/-Blink-Lamp\.h$/);
    expect(files.text(kept!)).toBe('int lamp;');
    t.follow.stop();
  });

  it('is kept by the installed program', async () => {
    const [files, kept] = [new Files(two), [] as string[]];
    vi.stubGlobal('__TAURI__', shell(files, kept));
    const t = desk(shellPlace(ROOT));
    await t.follow.open(t.file);
    t.now.items.splice(0, 1, { ...t.now.items[0]!, files: [] });
    t.type('void setup() {}');
    await t.settle();
    expect(kept).toEqual(['Blink/Lamp.h']);
    t.follow.stop();
  });
});

describe('the names that people read', () => {
  it('are paths without what Windows puts in front, and the folder of a circuit', () => {
    expect(readable(ROOT)).toBe('C:\\work\\lamp\\circuit.coff');
    expect(readable('\\\\?\\UNC\\server\\share\\a.coff')).toBe('\\\\server\\share\\a.coff');
    expect(readable('/home/me/a.coff')).toBe('/home/me/a.coff');
    expect(new NearFile(shellPlace(ROOT), () => new Map())).toMatchObject({ name: 'circuit.coff', shown: 'lamp/circuit.coff', path: 'C:\\work\\lamp\\circuit.coff' });
    expect(new NearFile(pagePlace(handle(new Files(START))), () => new Map()).shown).toBe('work/circuit.coff');
  });
});

describe('a circuit alone whose programs are files of their own', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('is not followed as if they were empty', async () => {
    expect(plain(circuit('Blink'))).toBeUndefined();
    expect(plain(circuit())).toBeDefined();
    vi.stubGlobal('__TAURI__', { core: { invoke: async () => ({ text: circuit('Blink'), stamp: '1' }) } });
    const file = shellFile('/home/me/lamp.coff');
    const t = desk(pagePlace(handle(new Files(START))));
    expect(await t.follow.open(file)).toBe(false);
    expect(file.lost!()).toEqual(['Blink']);
  });
});

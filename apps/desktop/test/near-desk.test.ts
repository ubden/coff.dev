import type { Text } from '@coff/catalog';
import { emptyProject, readProject, writeProject, type Project } from '@coff/project';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { follow } from '../src/assistant/follow-desk.ts';
import { lock } from '../src/assistant/lock.ts';
import { openFolder, openPath, workInFolder } from '../src/host/near-desk.ts';
import { FILES } from '../src/texts-files.ts';
import { T } from '../src/texts.ts';
import { Files, handle, ROOT, shell } from './near-files.ts';

/** The store reads the whole catalogue when it starts. Here only the project and the last message matter. */
const at = vi.hoisted(() => ({ id: 'a', now: undefined as unknown, said: undefined as unknown, screen: '', opened: 0 }));
vi.mock('../src/store.ts', () => ({
  app: () => ({ id: at.id, history: { now: at.now }, items: new Map(), recent: [] }),
  edit: (project: unknown) => void (at.now = project),
  say: (text: unknown) => void (at.said = text),
  go: ({ screen }: { screen: string }) => void (at.screen = screen),
  openProject: async (project: unknown, id?: string) => void Object.assign(at, { now: project, id: id ?? `n${++at.opened}`, screen: 'desk' }),
  circuitIn: async (text: string) => readProject(text),
}));
const now = () => at.now as Project;
const said = () => (at.said as Text | undefined)?.en;

const project = (name: string, code = 'void setup() {}'): Project => ({ ...emptyProject(name), items: [{ uid: 'u', item: 'arduino/uno-r3', at: [0, 0], rot: 0, code }] });
const folder = { 'circuit.coff': JSON.stringify({ format: 1, name: 'lamp', items: [{ uid: 'u', item: 'arduino/uno-r3', at: [0, 0], rot: 0, folder: 'Blink' }], wires: [] }), 'Blink/Blink.ino': 'int mine;' };

beforeEach(() => Object.assign(at, { id: 'a', now: project('desk'), said: undefined, screen: '' }));
afterEach(() => {
  follow.stop();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const settle = async () => {
  for (let i = 0; i < 5; i++) await follow.look();
};

describe('a circuit that somebody opens with the installed program', () => {
  /** Files with a whole circuit each, and the folder of ROOT. */
  const computer = (files: Files, whole: Record<string, string> = {}) => {
    const near = shell(files);
    let n = 0;
    vi.stubGlobal('__TAURI__', {
      core: {
        async invoke(command: string, args: { path: string; text: string; stamp: string }) {
          if (!command.startsWith('follow_')) return near.core.invoke(command, args as never);
          if (command === 'follow_write') return void (whole[args.path] = args.text);
          const text = whole[args.path];
          if (text === undefined) throw 'gone';
          return args.stamp === text ? null : { text, stamp: text, n: n++ };
        },
      },
    });
    return whole;
  };

  it('comes onto the desk, and what changes there goes into its file', async () => {
    const whole = computer(new Files({}), { '/home/me/lamp.coff': writeProject(project('lamp')) });
    await openPath('/home/me/lamp.coff');
    expect([now().name, at.screen, follow.now?.name, said()]).toEqual(['lamp', 'desk', 'lamp.coff', undefined]);
    at.now = project('lamp', 'int later;');
    await settle();
    expect(whole['/home/me/lamp.coff']).toContain('int later;');
  });

  it('has its programs around it when it is the one of a folder', async () => {
    const files = new Files(folder);
    computer(files);
    await openPath(ROOT);
    expect(now().items[0]!.code).toBe('int mine;');
    expect(follow.now).toMatchObject({ name: 'lamp/circuit.coff', state: 'calm' });
    at.now = { ...now(), items: [{ ...now().items[0]!, code: 'int later;' }] };
    await settle();
    expect(files.text('Blink/Blink.ino')).toBe('int later;');
  });

  it('stays as it is when it is opened once more, with everything that could be undone', async () => {
    computer(new Files(folder));
    await openPath(ROOT);
    const { id } = at;
    at.now = { ...now(), name: 'changed' };
    at.screen = 'parts';
    await openPath(ROOT);
    expect([at.id, now().name, at.screen]).toEqual([id, 'changed', 'desk']);
  });

  it('writes what still waits before another one comes', async () => {
    const whole = computer(new Files({}), { '/a.coff': writeProject(project('a')), '/b.coff': writeProject(project('b')) });
    await openPath('/a.coff');
    at.now = project('a', 'int late;');
    await Promise.all([openPath('/b.coff'), openPath('/none.coff')]);
    expect(whole['/a.coff']).toContain('int late;');
    expect(now().name).toBe('b');
    expect(said()).toBe(T.badFile.en);
    expect(follow.now?.name).toBe('b.coff');
  });

  it('says why when its programs are somewhere else', async () => {
    computer(new Files({ 'circuit.coff': folder['circuit.coff'] }), { '/a.coff': folder['circuit.coff'] });
    await openPath('/a.coff');
    expect(said()).toBe(FILES.programsApart.en.replace('{}', 'Blink'));
    await openPath(ROOT);
    expect(said()).toMatch(/^A program of the circuit is not in its place or cannot be read: .*Blink/);
    expect([at.id, follow.now]).toEqual(['a', null]);
  });

  it('is opened and not followed where the assistant is locked', async () => {
    computer(new Files(folder));
    vi.spyOn(lock, 'now', 'get').mockReturnValue('computer');
    await openPath(ROOT);
    expect(now().items[0]!.code).toBe('int mine;');
    expect(follow.now).toBeNull();
  });
});

describe('a folder to work in', () => {
  const pick = (files: Files) => vi.stubGlobal('showDirectoryPicker', async () => handle(files));
  const both: [string, (files: Files) => void][] = [['a browser', pick], ['the installed program', (files) => vi.stubGlobal('__TAURI__', shell(files))]];

  it.each(both)('gets the circuit from the desk through %s', async (_, place) => {
    const files = new Files({});
    place(files);
    await workInFolder('desk');
    await settle();
    expect(said()).toBeUndefined();
    expect([at.id, at.screen, now().name]).toEqual(['a', 'desk', 'desk']);
    const ino = files.names().find((f) => f.endsWith('.ino'))!;
    expect(files.text(ino)).toBe('void setup() {}');
    expect(JSON.parse(files.text('circuit.coff')!)).toMatchObject({ name: 'desk', items: [{ folder: ino.split('/')[0] }] });
    expect(follow.now?.state).toBe('calm');
  });

  it.each(both)('with another circuit in it is a question to the person, through %s', async (_, place) => {
    const files = new Files(folder);
    place(files);
    await workInFolder('desk');
    await settle();
    expect(follow.now?.state).toBe('both');
    expect([now().name, files.text('Blink/Blink.ino')]).toEqual(['desk', 'int mine;']);
    await follow.takeFile();
    expect([now().name, now().items[0]!.code]).toEqual(['lamp', 'int mine;']);
  });

  it('gets a folder of its own in a browser when others live there already', async () => {
    const files = new Files({ 'photo.jpg': 'x' });
    pick(files);
    await workInFolder('desk');
    await settle();
    expect(files.names().filter((f) => f !== 'photo.jpg').every((f) => f.startsWith('desk/'))).toBe(true);
    expect(files.names()).toContain('desk/circuit.coff');
    follow.stop();
    files.all.delete('desk/circuit.coff');
    await workInFolder('desk');
    expect(said()).toBe(FILES.folderBusy.en);
  });

  it.each(both)('is opened with its circuit through %s', async (_, place) => {
    place(new Files(folder));
    await openFolder();
    expect([now().name, now().items[0]!.code, follow.now?.state]).toEqual(['lamp', 'int mine;', 'calm']);
  });

  it.each(both)('without a circuit is not opened through %s', async (_, place) => {
    const files = new Files({ 'notes.txt': 'x' });
    place(files);
    await openFolder();
    expect(said()).toBe(FILES.noCircuit.en);
    expect(files.names()).toEqual(['notes.txt']);
    expect(follow.now).toBeNull();
  });

  it('is left alone when the person closes the question', async () => {
    vi.stubGlobal('showDirectoryPicker', () => Promise.reject(Object.assign(new Error('closed'), { name: 'AbortError' })));
    await openFolder();
    await workInFolder('desk');
    expect([said(), at.screen, follow.now]).toEqual([undefined, '', null]);
  });
});

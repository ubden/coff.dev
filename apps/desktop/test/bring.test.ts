import { beforeEach, expect, it, vi } from 'vitest';
import type { Text } from '@coff/catalog';
import { emptyProject, type Project } from '@coff/project';
import { bringFiles } from '../src/parts/bring.ts';

/** The store reads the whole catalogue when it starts. Here only the project and the last message matter. */
const at = vi.hoisted(() => ({ id: 'a', now: undefined as unknown, edits: 0, text: undefined as unknown, act: undefined as unknown }));
vi.mock('../src/store.ts', () => ({
  app: () => ({ id: at.id, history: { now: at.now } }),
  edit: (project: unknown) => ((at.now = project), at.edits++),
  say: (text: unknown, act?: unknown) => ((at.text = text), (at.act = act)),
}));
const now = () => (at.now as Project).items[0]!;
const said = () => (at.text as Text | undefined)?.en;
const press = () => (at.act as { label: Text; run: () => void }).run();

const LAMP = { name: 'Lamp.h', text: '// old' };
beforeEach(() => {
  const project: Project = { ...emptyProject('Lamp'), items: [{ uid: 'u', item: 'arduino/uno-r3', at: [0, 0], rot: 0, code: '// mine', files: [LAMP] }] };
  Object.assign(at, { id: 'a', now: project, edits: 0, text: undefined, act: undefined });
});

it('says when a file takes the place of another, and brings the old one back', () => {
  expect(bringFiles('u', [{ name: 'Lamp.h', text: '// new' }], false, 'arduino')).toBe('Lamp.h');
  expect(said()).toContain('Lamp.h');
  expect(now().files).toEqual([{ name: 'Lamp.h', text: '// new' }]);
  press();
  expect(now().files).toEqual([LAMP]);
  // The same file again is nothing new.
  bringFiles('u', [LAMP], false, 'arduino');
  expect(said()).toBeUndefined();
});

it('says that a file of the other language does not fit, and takes the rest', () => {
  expect(bringFiles('u', [{ name: 'lamp.py', text: 'x = 1' }, { name: 'Key.h', text: '// key' }], false, 'arduino')).toBe('Key.h');
  expect(said()).toMatch(/^lamp\.py: .*Arduino/);
  expect(now().files?.map((f) => f.name)).toEqual(['Key.h', 'Lamp.h']);
});

it('keeps the program when a main.py comes, and offers to change it', () => {
  bringFiles('u', [{ name: 'main.py', text: 'print(1)' }], false, 'python');
  expect([now().code, at.edits]).toEqual(['// mine', 0]);
  // In another project the button does nothing.
  const act = at.act as { run: () => void };
  at.id = 'b';
  act.run();
  expect(now().code).toBe('// mine');
  at.id = 'a';
  act.run();
  expect(now().code).toBe('print(1)');
});

it('makes the first file the program while nothing was written yet', () => {
  expect(bringFiles('u', [{ name: 'a.ino', text: 'int x;' }, { name: 'b.ino', text: 'void setup() {}\nvoid loop() {}' }], true, 'arduino')).toBeUndefined();
  expect(now()).toMatchObject({ code: 'void setup() {}\nvoid loop() {}' });
  expect(now().files?.map((f) => f.name)).toEqual(['Lamp.h', 'a.ino']);
});

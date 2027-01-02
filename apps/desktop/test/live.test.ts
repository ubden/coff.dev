import { emptyProject, type Project } from '@coff/project';
import { beforeEach, expect, it, vi } from 'vitest';

const desk = { now: emptyProject('') as Project, screen: 'home' };
const link = { phase: 'off' };
vi.mock('../src/store.ts', () => ({
  app: () => ({ history: { now: desk.now } }),
  go: (to: { screen: string }) => (desk.screen = to.screen),
  openProject: async (project: Project) => void ((desk.now = project), (desk.screen = 'desk')),
}));
vi.mock('../src/link.ts', () => ({ link }));
const { onLive, takeLive, watchLive } = await import('../src/board/live.ts');

beforeEach(() => {
  desk.now = { ...emptyProject('Mine'), items: [{ uid: 'b', item: 'arduino/uno-r3', at: [0, 0], rot: 0 }] };
  [desk.screen, link.phase] = ['home', 'off'];
  takeLive();
});

it('shows the steps once, with the board that is on the desk', async () => {
  await watchLive('b', 'arduino/uno-r3');
  expect([desk.screen, desk.now.name]).toEqual(['desk', 'Mine']);
  expect([takeLive(), takeLive()]).toEqual([true, false]);
});

it('opens a new desk with another board, or without one', async () => {
  await watchLive(undefined, 'arduino/nano-esp32');
  expect([desk.now.name, desk.now.items.map((i) => i.item)]).toEqual(['', ['arduino/nano-esp32']]);
  await watchLive(undefined, undefined);
  expect(desk.now.items).toEqual([]);
  expect(takeLive()).toBe(true);
});

it('tells a desk that is open already, and leaves out the steps for a board on the line', async () => {
  const seen: (boolean | 'python')[] = [];
  const quiet = onLive(() => seen.push(takeLive()));
  await watchLive('b', 'arduino/uno-r3');
  link.phase = 'on';
  await watchLive('b', 'arduino/uno-r3');
  quiet();
  await watchLive('b', 'arduino/uno-r3');
  expect(seen).toEqual([true, false]);
});

it('remembers that the real board has MicroPython', async () => {
  await watchLive(undefined, 'raspberry-pi/pico', true);
  expect([takeLive(), takeLive()]).toEqual(['python', false]);
});

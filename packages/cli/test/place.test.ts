import { expect, it } from 'vitest';
import { open } from '../src/open.ts';
import { Shelf } from '../src/shelf.ts';

it('leaves an everyday place out and says so', { timeout: 60_000 }, () => {
  const shelf = new Shelf();
  const { project, notes } = open('example:garage-door-knows-its-ends', shelf, 'en');
  expect(project.scene?.place).toBe('garage');
  expect(notes).toEqual([expect.stringContaining('comes to life only in the app')]);
  expect(open('example:garage-door-knows-its-ends', shelf, 'tr').notes[0]).toContain('yalnız uygulamada');
});

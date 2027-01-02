import { expect, it } from 'vitest';
import { open } from '../src/open.ts';
import { Shelf } from '../src/shelf.ts';

it('leaves a world in JavaScript out and says so', { timeout: 60_000 }, () => {
  const shelf = new Shelf();
  const { project, notes } = open('example:ball-on-the-wind', shelf, 'en');
  expect(project.drive?.world?.code).toContain('function step');
  expect(notes).toEqual([expect.stringContaining('runs only in the app')]);
  expect(open('example:ball-on-the-wind', shelf, 'tr').notes[0]).toContain('yalnız uygulamada');
  expect(open('example:robot-waiter', shelf, 'en').notes).toEqual([]);
});

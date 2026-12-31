import type { Desk } from '@coff/assistant';
import type { Fault } from '@coff/catalog';
import { entries } from 'virtual:catalogue';
import { examples } from 'virtual:examples';
import { loadLesson } from '../content.ts';
import { app, edit, loadItem } from '../store.ts';
import { runAside } from './run-aside.ts';

/** The desk of the program for a conversation. Everything that the assistant changes is a step of its own that can be taken back. */
export const desk: Desk = {
  get lang() {
    return app().lang;
  },
  project: () => app().history.now,
  change: (project) => edit(project),
  parts: entries,
  item: loadItem,
  examples: async () => examples,
  example: loadLesson,
  faults: async () => (await import('../../../../content/faults.json')).default as Fault[],
  run: runAside,
};

import type { Desk } from '@coff/assistant';
import type { Fault } from '@coff/catalog';
import { entries } from 'virtual:catalogue';
import { examples } from 'virtual:examples';
import { loadLesson } from '../content.ts';
import { app, edit, loadItem, say } from '../store.ts';
import { tellBoard } from '../link-ask.ts';
import { N } from '../texts-network.ts';
import { shutForNew } from '../ways.ts';
import { runAside } from './run-aside.ts';

/** The desk of the program for a conversation. Everything that the assistant changes is a step of its own that can be taken back. */
export const desk: Desk = {
  get lang() {
    return app().lang;
  },
  project: () => app().history.now,
  change: (project) => {
    const shut = shutForNew(app().history.now, project);
    edit(project);
    if (shut) say(N.shutForNew);
  },
  parts: entries,
  item: loadItem,
  examples: async () => examples,
  example: loadLesson,
  faults: async () => (await import('../../../../content/faults.json')).default as Fault[],
  run: runAside,
  real: (how, signal) => tellBoard(how, app().lang, signal),
};

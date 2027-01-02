import { expect, it } from 'vitest';
import type { Project } from '@coff/project';
import { changedFiles, lastOpen, markSaved, noteOpen, readClosed } from '../src/tabs.ts';

const project = (code: string, ...files: [string, string][]): Project => ({ format: 1, name: 'x', wires: [], items: [{ uid: 'u', item: 'arduino/uno-r3', at: [0, 0], rot: 0, code, files: files.map(([name, text]) => ({ name, text })) }] });
const changed = (now: Project) => [...changedFiles('p', now, 'u')];

it('marks the files that changed since the project was saved', () => {
  const first = project('a', ['A.h', '1'], ['B.h', '2']);
  markSaved('p', first);
  expect(changed(first)).toEqual([]);
  expect(changed(project('b', ['A.h', '1'], ['B.h', '3'], ['C.h', '']))).toEqual([undefined, 'B.h', 'C.h']);
  const next = project('b', ['A.h', '1']);
  markSaved('p', next);
  expect(changed(next)).toEqual([]);
  // Typed and taken back: it is as the file again.
  expect(changed(project('b', ['A.h', '1']))).toEqual([]);
});

it('knows what was open, and reads closed tabs without trusting them', () => {
  noteOpen('p.u', { file: 'A.h', pair: null });
  expect(lastOpen('p.u')).toEqual({ file: 'A.h', pair: null });
  expect(lastOpen('p.v')).toEqual({});
  expect(readClosed('{"p.u":["A.h",7],"p.v":"B.h"}')).toEqual({ 'p.u': ['A.h'] });
  for (const odd of [null, 'null', '[1]', '7', 'nonsense']) expect(readClosed(odd)).toEqual({});
});

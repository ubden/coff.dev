import { describe, expect, it } from 'vitest';
import { addStep, goBack, goOn, joined, startLanes, type Placed, type Project } from '../src/index.ts';

const board = (uid: string, more: Partial<Placed> = {}): Placed => ({ uid, item: 'arduino/uno-r3', at: [0, 0], rot: 0, code: 'old', ...more });
const project = (items: Placed[], more: Partial<Project> = {}): Project => ({ format: 1, name: 'x', items, wires: [], ...more });
const START = project([board('u'), board('v', { files: [{ name: 'Lamp.h', text: 'h' }] })]);
const change = (p: Project, uid: string, more: Partial<Placed>): Project => ({ ...p, items: p.items.map((i) => (i.uid === uid ? { ...i, ...more } : i)) });

describe('a project that two people change at once', () => {
  it('has the part that one moved and the program that the other wrote', () => {
    const [one, two] = [change(START, 'u', { at: [5, 5] }), change(START, 'u', { code: 'new' })];
    for (const all of [joined(START, one, two), joined(START, two, one)]) expect(all?.items[0]).toEqual(board('u', { at: [5, 5], code: 'new' }));
  });

  it('has programs of both, when they are for two boards or in two files', () => {
    expect(joined(START, change(START, 'u', { code: 'a' }), change(START, 'v', { code: 'b' }))?.items.map((i) => i.code)).toEqual(['a', 'b']);
    const all = joined(START, change(START, 'v', { code: 'a' }), change(START, 'v', { files: [{ name: 'Lamp.h', text: 'new' }, { name: 'More.h', text: 'm' }] }));
    expect(all?.items[1]).toMatchObject({ code: 'a', files: [{ name: 'Lamp.h', text: 'new' }, { name: 'More.h', text: 'm' }] });
  });

  it('has libraries of both', () => {
    const lib = (name: string, text = 'x') => ({ name, files: [{ name: `${name}.h`, text }] });
    const was = project(START.items, { libraries: [lib('A'), lib('B')] });
    const all = joined(was, { ...was, libraries: [lib('A'), lib('B'), lib('C')] }, { ...was, libraries: [lib('B', 'y')] });
    expect(all?.libraries).toEqual([lib('B', 'y'), lib('C')]);
  });

  it('has a new board together with what the other one wrote', () => {
    const all = joined(START, { ...START, items: [...START.items, board('w', { code: 'w' })] }, change(START, 'u', { code: 'new' }));
    expect(all?.items.map((i) => i.code)).toEqual(['new', 'old', 'w']);
  });

  it('is left to them when they want different things in one place', () => {
    expect(joined(START, change(START, 'u', { code: 'a' }), change(START, 'u', { code: 'b' }))).toBeUndefined();
    expect(joined(START, change(START, 'u', { at: [1, 1] }), change(START, 'v', { at: [2, 2] }))).toBeUndefined();
    // One took the board away while the other wrote for it.
    expect(joined(START, { ...START, items: [START.items[1]!] }, change(START, 'u', { code: 'b' }))).toBeUndefined();
  });
});

describe('the language of a program', () => {
  it.each(['python', 'assembly', 'compiled'] as const)('is %s again after a step back and forth', (language) => {
    let lanes = addStep(startLanes(START), change(START, 'u', { language, code: 'x' }));
    lanes = goOn(goBack(lanes, 'program'), 'program');
    expect(lanes.now.items[0]!.language).toBe(language);
  });
});

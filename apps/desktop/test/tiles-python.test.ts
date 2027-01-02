import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Lesson } from '@coff/project';
import { change, extend, offered, read, sites, tileOf, type Done, type Kind, type Refused, type Site, type Step, type Tree } from '@coff/tiles';
import { describe, expect, it } from 'vitest';
import { carriedOut, faults } from '../../../packages/tiles/test/lessons.ts';
import { linesOf, pythonPrograms, type PythonProgram } from '../../../packages/tiles/test/python-programs.ts';
import { weave, type Way } from '../src/code/weave.ts';
import { exampleOf } from '../src/example.ts';
import { levelOf } from '../src/find-lessons.ts';

/** Blocks on the Python programs of the lessons, together with the lines that they bring along. */

const folder = resolve(import.meta.dirname, '../../../content/lessons');
const levels = new Map(readdirSync(folder).map((f) => JSON.parse(readFileSync(resolve(folder, f), 'utf8')) as Lesson).map((l) => [l.id, levelOf(exampleOf(l))]));
const levelAt = (p: PythonProgram): string => levels.get(/^[^ ,/]+/.exec(p.name)![0])!;
const all = pythonPrograms(['en']);

const WAY: Way = { python: true, pins: new Map(), names: {}, isPin: () => false, own: [], first: false };
function take(tree: Tree, step: Step, lang: 'tr' | 'en' = 'en'): Done | Refused {
  const done = change(tree, step, lang);
  return done.why || !done.needs ? done : extend(tree, done, weave(tree.text, done.needs, WAY).changes);
}

describe('the Python lessons as blocks', () => {
  it.each([['first', 0.98], ['middle', 0.97]] as const)('of the level %s have a block for nearly every line', (level, least) => {
    const some = all.filter((p) => levelAt(p) === level);
    expect(some.length).toBeGreaterThan(20);
    const sum = some.map(({ text, speech }) => linesOf(read(text, speech))).reduce((a, b) => ({ all: a.all + b.all, grey: a.grey + b.grey }));
    expect(1 - sum.grey / sum.all).toBeGreaterThan(least);
  });
});

// Always the same dice, so that a failed test fails again.
let seed = 7;
const dice = (n: number): number => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return Math.floor((seed / 0x80000000) * n);
};
const pick = <T>(of: readonly T[]): T | undefined => of[dice(of.length)];

/** These stop a program or wait for a person, or they only make sense at one place. */
const ODD = new Set(['must', 'fail', 'fail-again', 'board-reset', 'board-panic', 'hand-out', 'hand-over']);
const lines = (tree: Tree): Kind[] => offered(tree).filter((k) => k.shape !== 'value' && k.shape !== 'arm' && !ODD.has(k.id));
const numbers = (tree: Tree): Kind[] => offered(tree).filter((k) => k.shape === 'value' && k.gives === 'number' && !k.blanks?.['pin']);
const some = (tree: Tree, which: (s: Site) => unknown): Site[] => [...sites(tree).values()].filter(which);
const row = (tree: Tree): { into: string; at: number } => {
  const s = pick([undefined, ...some(tree, (x) => x.tile.mouth)]);
  return { into: s?.tile.id ?? '', at: dice((s?.tile.mouth ?? tree.top).tiles.length + 1) };
};
const isNumber = (tree: Tree, { parent, field, tile }: Site): boolean => {
  const blank = field === undefined ? undefined : tree.kinds.get(parent!.kind)?.blanks?.[field];
  return blank?.is === 'value' && !blank.pin && ['number', 'truth'].includes(blank.of) && tree.kinds.get(tile.kind)!.gives === 'number';
};

const STEPS: Readonly<Record<string, (tree: Tree) => Step | undefined>> = {
  insert: (tree) => {
    const kind = pick(lines(tree))!;
    return { do: 'insert', kind: kind.id, at: kind.shape === 'event' ? { into: '', at: dice(tree.top.tiles.length + 1) } : row(tree) };
  },
  value: (tree) => {
    const s = pick(some(tree, (x) => isNumber(tree, x)));
    return s && { do: 'insert', kind: pick(numbers(tree))!.id, at: { tile: s.parent!.id, field: s.field! } };
  },
  arm: (tree) => {
    const s = pick(some(tree, (x) => /^(?:if|try)$/.test(x.tile.kind)));
    return s && { do: 'insert', kind: pick(s.tile.kind === 'if' ? ['else', 'else-if'] : ['except', 'except-type', 'except-named', 'finally'])!, at: { into: s.tile.id, at: dice(3) } };
  },
  move: (tree) => {
    const s = pick(some(tree, (x) => x.mouth));
    return s && { do: 'move', tile: s.tile.id, count: 1 + dice(3), at: row(tree) };
  },
  remove: (tree) => {
    const s = pick(some(tree, (x) => x.mouth || x.tile.shape === 'arm'));
    return s && { do: 'remove', tile: s.tile.id };
  },
  copy: (tree) => {
    const s = pick(some(tree, (x) => x.mouth || x.tile.shape === 'arm'));
    return s && { do: 'copy', tile: s.tile.id, count: 1 + dice(2) };
  },
  set: (tree) => {
    const s = pick(some(tree, (x) => x.tile.kind === 'number' && isNumber(tree, x)));
    return s && { do: 'set', tile: s.tile.id, field: 'number', to: String(1 + dice(9)) };
  },
  sign: (tree) => {
    const s = pick(some(tree, (x) => x.tile.kind === 'math'));
    return s && { do: 'set', tile: s.tile.id, field: 'op', to: pick(['+', '-', '*'])! };
  },
  note: (tree) => {
    const s = pick(some(tree, (x) => x.tile.shape !== 'value'));
    return s && { do: 'note', tile: s.tile.id, where: pick(['above', 'behind'] as const)!, text: pick(['', 'bir not', 'iki\nsatır'])! };
  },
  rename: (tree) => {
    const n = pick(tree.names.filter((x) => !x.lib));
    return n && { do: 'rename', from: n.name, near: n.from, to: 'zz9' };
  },
};

describe('a step on a Python program', () => {
  it.each(Object.keys(STEPS))('%s: is refused with a reason, or the program still builds', (name) => {
    let [done, refused] = [0, 0];
    for (const { name: lesson, text, speech, trouble } of all.filter((p) => !p.name.includes('/'))) {
      if (dice(3)) continue;
      const tree = read(text, speech);
      const step = STEPS[name]!(tree);
      if (!step) continue;
      const result = take(tree, step);
      const what = `${lesson} ${JSON.stringify(step)}`;
      if (result.why) {
        refused++;
        expect(result.why.tr && result.why.en, what).toBeTruthy();
        continue;
      }
      done++;
      expect(carriedOut(text, result), what).toBe(result.text);
      expect(faults(result.tree), what).toEqual([]);
      if (step.do === 'insert' && step.kind !== 'note') expect(result.tile && tileOf(result.tree, result.tile), `${what}\n${result.text}`).toBeDefined();
      expect(trouble(result.text), `${what}\n${JSON.stringify(result.changes)}`).toBeUndefined();
    }
    expect(done, `${refused} refused`).toBeGreaterThan(12);
  });

  it.each([
    ['microbit', 'microbit-rock-paper-scissors'],
    ['python', 'pico-dice'],
    ['pi', 'pi-first-light'],
  ])('200 steps one after the other leave a program for %s that builds', (speech, id) => {
    const start = all.find((p) => p.name === `${id} (en)`) ?? all.find((p) => p.speech === speech && levelAt(p) === 'first')!;
    let tree = read(start.text, start.speech);
    let done = 0;
    // Many steps are refused, so there are more tries than steps.
    for (let n = 0; n < 1500 && done < 200; n++) {
      const name = pick(Object.keys(STEPS))!;
      const step = STEPS[name]!(tree);
      if (!step) continue;
      const result = take(tree, step);
      if (result.why) continue;
      const what = `step ${n} ${JSON.stringify(step)}\n${tree.text}\n---\n${result.text}`;
      expect(faults(result.tree), what).toEqual([]);
      expect(start.trouble(result.text), what).toBeUndefined();
      // So that it does not grow without an end.
      if (result.text.length < 6000) tree = result.tree;
      done++;
    }
    expect(done).toBe(200);
  });
});

import { describe, expect, it } from 'vitest';
import { change, offered, read, sites, tileOf, type Kind, type Site, type Step, type Tree } from '../src/index.ts';
import { carriedOut, faults, programs } from './lessons.ts';

/** Steps taken blindly on the programs of the lessons. Each one is either refused with a reason, or the program still builds. */

// Always the same dice, so that a failed test fails again.
let seed = 11;
const dice = (n: number): number => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return Math.floor((seed / 0x80000000) * n);
};
const pick = <T>(of: readonly T[]): T | undefined => of[dice(of.length)];

/** What a library has to bring first is for the window to weave in. */
const own = (tree: Tree): Kind[] => offered(tree).filter((k) => !k.chips && !Object.values(k.blanks ?? {}).some((b) => b.is === 'name' && b.ready?.length));
const lines = (tree: Tree): Kind[] => own(tree).filter((k) => k.shape !== 'value' && k.shape !== 'arm' && k.id !== 'random-seed');
/** Which pins a board has is for the desk to say. */
const numbers = (tree: Tree): Kind[] => own(tree).filter((k) => k.shape === 'value' && k.gives === 'number' && !k.blanks?.pin);
const all = (tree: Tree, which: (s: Site) => unknown): Site[] => [...sites(tree).values()].filter(which);
const row = (tree: Tree): { into: string; at: number } => {
  const s = pick([undefined, ...all(tree, (x) => x.tile.mouth)]);
  return { into: s?.tile.id ?? '', at: dice((s?.tile.mouth ?? tree.top).tiles.length + 1) };
};

/** Does this blank take any number? What a function of a library wants is for the build to say. */
const isNumber = (tree: Tree, { parent, field, tile }: Site): boolean => {
  const blank = field === undefined ? undefined : tree.kinds.get(parent!.kind)!.blanks![field];
  return blank?.is === 'value' && !blank.pin && ['number', 'truth'].includes(blank.of) && tree.kinds.get(tile.kind)!.gives === 'number' && !['of', 'size', 'rows', 'columns', 'value', 'from'].includes(field!);
};

const STEPS: Readonly<Record<string, (tree: Tree) => Step | undefined>> = {
  insert: (tree) => {
    const kind = pick(lines(tree))!;
    return { do: 'insert', kind: kind.id, at: kind.shape === 'event' ? { into: '', at: dice(tree.top.tiles.length + 1) } : row(tree) };
  },
  value: (tree) => {
    const s = pick(all(tree, (x) => isNumber(tree, x)));
    return s && { do: 'insert', kind: pick(numbers(tree))!.id, at: { tile: s.parent!.id, field: s.field! } };
  },
  arm: (tree) => {
    const s = pick(all(tree, (x) => /^(?:if|switch)$/.test(x.tile.kind)));
    return s && { do: 'insert', kind: s.tile.kind === 'if' ? pick(['else', 'else-if'])! : 'case', at: { into: s.tile.id, at: dice(3) } };
  },
  move: (tree) => {
    const s = pick(all(tree, (x) => x.mouth));
    return s && { do: 'move', tile: s.tile.id, count: 1 + dice(3), at: row(tree) };
  },
  remove: (tree) => {
    const s = pick(all(tree, (x) => x.mouth || x.tile.shape === 'arm'));
    return s && { do: 'remove', tile: s.tile.id };
  },
  copy: (tree) => {
    const s = pick(all(tree, (x) => x.mouth || x.tile.shape === 'arm'));
    return s && { do: 'copy', tile: s.tile.id, count: 1 + dice(2) };
  },
  set: (tree) => {
    const s = pick(all(tree, (x) => x.tile.kind === 'number' && isNumber(tree, x)));
    return s && { do: 'set', tile: s.tile.id, field: 'number', to: String(1 + dice(9)) };
  },
  sign: (tree) => {
    const s = pick(all(tree, (x) => x.tile.kind === 'math' && !x.tile.id.includes(':size')));
    return s && { do: 'set', tile: s.tile.id, field: 'op', to: pick(['+', '-', '*'])! };
  },
  note: (tree) => {
    const s = pick(all(tree, (x) => x.tile.shape !== 'value'));
    return s && { do: 'note', tile: s.tile.id, where: pick(['above', 'behind'] as const)!, text: pick(['', 'bir not', 'iki\nsatır'])! };
  },
  rename: (tree) => {
    const n = pick(tree.names);
    return n && { do: 'rename', from: n.name, near: n.from, to: 'zz9' };
  },
};

describe('a step on the program of a lesson', () => {
  // A handful for each step: the English ones, which are the same programs with other words.
  const lessons = programs().filter((p) => p.name.endsWith('(en)') && !p.name.includes('/'));

  it.each(Object.keys(STEPS))('%s: is refused with a reason, or the program still builds', (name) => {
    let [done, refused] = [0, 0];
    for (const { name: lesson, text, trouble } of lessons) {
      if (dice(8)) continue;
      const tree = read(text, 'arduino');
      const step = STEPS[name]!(tree);
      if (!step) continue;
      const result = change(tree, step, 'en');
      const what = `${lesson} ${JSON.stringify(step)}`;
      if (result.why) {
        refused++;
        expect(result.why.tr && result.why.en, what).toBeTruthy();
        continue;
      }
      done++;
      expect(carriedOut(text, result), what).toBe(result.text);
      expect(faults(result.tree), what).toEqual([]);
      // A comment right above a block belongs to that one.
      if (step.do === 'insert' && step.kind !== 'note') expect(tileOf(result.tree, result.tile!)?.kind, what).toBe(step.kind);
      expect(trouble(result.text), `${what}\n${JSON.stringify(result.changes)}`).toBeUndefined();
    }
    expect(done, `${refused} refused`).toBeGreaterThan(12);
  });
});

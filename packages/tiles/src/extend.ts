import { begins, tileOf } from './find.ts';
import { applied, before } from './layout.ts';
import { MORE, read } from './read.ts';
import type { Change, Done, Tree } from './types.ts';

/** A step together with the lines that it needs elsewhere in the program, as one. `tree` is the one that the step was made on, and `more` is counted in its text, as the changes of the step are. */
export function extend(tree: Tree, done: Done, more: readonly Change[]): Done {
  const { needs: _, ...rest } = done;
  if (!more.length) return rest;
  const own = done.changes;
  // Where both write into the same empty place, the lines that are needed come first and nothing is taken out twice.
  const clear = more.map((c): Change => {
    const on = own.find((o) => (c.from < c.to ? o.from < c.to && o.to >= c.from : o.from < c.from && o.to > c.from));
    const at = on ? Math.min(on.from, c.from) : c.from;
    const insert = on ? c.insert.trimEnd() : c.insert;
    // Two lines in one empty line: each of them would leave the end of the line to the other.
    const next = own.find((o) => o.from === at)?.insert;
    const end = next && insert && !/\n$/.test(insert) && !/^\r?\n/.test(next) ? '\n' : '';
    return on || end ? { from: at, to: on ? at : c.to, insert: insert + end } : c;
  });
  const { text, changes } = applied(tree.text, [...clear, ...own]);
  const now = read(text, tree.speech, MORE.get(tree)!);
  // The same block stands further down now.
  const [, line, way] = /^([^:]*)(.*)$/.exec(done.tile ?? '')!;
  const tile = tileOf(done.tree, line!);
  const was = tile && before(own, tile.from);
  const at = tile && clear.reduce((n, c) => (c.to <= was! ? n + c.insert.length - (c.to - c.from) : n), tile.from);
  const found = at === undefined ? undefined : begins(now, at);
  return { text, changes, tree: now, ...(found !== undefined && { tile: found + way }) };
}

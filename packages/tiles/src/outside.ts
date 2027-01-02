import { sites } from './find.ts';
import { before, indentAt, lineStart } from './layout.ts';
import { named } from './names.ts';
import { NODES } from './read.ts';
import type { Node } from './syntax.ts';
import type { Change, Tile, Tree } from './types.ts';

/** In Python a function that gives a variable a value makes a new one of its own, unless it says `global` first. Nobody who changes a variable of the program with a block thinks of that, so the line comes by itself. */

/** The names that the lines of this function give a value to, and those that it takes from the program. */
function writes(node: Node): { given: Set<string>; taken: Set<string> } {
  const given = new Set<string>();
  const taken = new Set<string>();
  const look = (n: Node): void => {
    if (n.k === 'function' || n.k === 'class') return;
    if (n.k === 'set' && n.kids[0]!.k === 'name') given.add(n.kids[0]!.word!);
    if (n.k === 'global' || n.k === 'nonlocal') for (const one of n.kids) taken.add(one.kids[0]!.word!);
    for (const k of [...(n.body?.nodes ?? []), ...(n.arms ?? [])]) look(k);
  };
  for (const n of node.body!.nodes) look(n);
  // What a function is given is its own.
  for (const k of node.kids) if (k.k === 'param') given.delete(k.kids[0]!.word!);
  return { given, taken };
}
const functions = (tree: Tree): [Tile, Node][] => [...sites(tree).values()].flatMap(({ tile }) => (NODES.get(tile)?.k === 'function' ? [[tile, NODES.get(tile)!] as [Tile, Node]] : []));

/** The lines that are missing after a step, as changes of the new program. What was missing before is not touched. */
export function missing(old: Tree, now: Tree, changes: readonly Change[]): Change[] {
  const had = new Map(functions(old).map(([tile, node]) => [tile.from, node]));
  return functions(now).flatMap(([tile, node]): Change[] => {
    const was = had.get(before(changes, tile.from));
    if (!was) return [];
    const [one, two] = [writes(was), writes(node)];
    const names = [...two.given].filter((name) => !two.taken.has(name) && (!one.given.has(name) || one.taken.has(name)) && named(now.names, name).some((n) => n.reach.to === now.text.length && !n.lib && /^(?:variable|constant|list|object)$/.test(n.sort)));
    if (!names.length) return [];
    const there = node.body!.nodes.find((n) => n.k === 'global');
    if (there) return [{ from: there.kids.at(-1)!.to, to: there.kids.at(-1)!.to, insert: `, ${names.join(', ')}` }];
    const lines = tile.mouth!.tiles;
    // An explanation has to stay the first line of its function.
    const first = lines[lines.length > 1 && NODES.get(lines[0]!)?.k === 'do' && /^["']/.test(now.text.slice(lines[0]!.from)) ? 1 : 0]!;
    const at = first.outer.from;
    const isOwn = !now.text.slice(lineStart(now.text, at), at).trim();
    return [{ from: at, to: at, insert: `global ${names.join(', ')}${isOwn ? `\n${indentAt(now.text, at)}` : '; '}` }];
  });
}

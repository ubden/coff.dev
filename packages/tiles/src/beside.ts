import { hangs } from './arms.ts';
import { sites } from './find.ts';
import { grammarOf } from './grammars.ts';
import { MORE, namesAround, NODES, read } from './read.ts';
import type { Row, Shape, Tile, Tree } from './types.ts';

/** Letters that are not in the program, as blocks: what a person has laid beside it for a while, or has in the clipboard. */
export interface Beside {
  /** A tree of its own. Steps inside of the blocks work on it as on a program. */
  tree: Tree;
  /** The blocks at its top, one below the other. For a value this one. */
  tiles: readonly Tile[];
  /** What was put around the letters so that they could be read. It does not belong to them. */
  before: string;
  after: string;
}

/** Trees that are no program. Any command may stand at the top of them. */
export const LOOSE = new WeakSet<Tree>();

/** Undefined: nobody can read blocks in this language. */
export function beside(tree: Tree, text: string, isValue = false): Beside | undefined {
  const grammar = grammarOf(tree.speech);
  if (!grammar) return undefined;
  const code = text.replace(/\r\n?/g, '\n').trim();
  const [before, after] = isValue ? grammar.around(code, 'value') : ['', ''];
  const own = read(before + code + after, tree.speech, MORE.get(tree)!, namesAround(tree));
  LOOSE.add(own);
  if (!isValue) return { tree: own, tiles: own.top.tiles, before, after };
  for (const { tile } of sites(own).values()) if (tile.shape === 'value' && tile.from === before.length && tile.to === before.length + code.length) return { tree: own, tiles: [tile], before, after };
  return undefined;
}

/** Tells for a piece of program to which lines it may go, while somebody carries it over the blocks. `own`: the ids of the blocks that are carried, which cannot go into themselves. Whether the program still works there is for the step to say. */
export function goesTo(tree: Tree, code: string, shape: Shape, own: readonly string[] = []): (at: Row) => boolean {
  const grammar = grammarOf(tree.speech);
  if (!grammar || shape === 'value') return () => false;
  const nodes = grammar.pattern(code, shape === 'arm' ? 'arm' : 'line').filter((n) => n.k !== 'note');
  const [top, inside] = [LOOSE.has(tree) || nodes.every((n) => grammar.atTop(n)), nodes.every((n) => grammar.inside(n))];
  return ({ into }) => {
    if (own.some((id) => into === id || (into.startsWith(id) && /[./]/.test(into[id.length] ?? '')))) return false;
    const owner = into ? sites(tree).get(into)?.tile : undefined;
    if (into && !owner) return false;
    const k = owner && NODES.get(owner)?.k;
    if (shape === 'arm') return !!k && nodes.every((n) => hangs(k, n));
    if (k === 'class' || (owner && !owner.mouth)) return false;
    return !owner || k === 'space' ? top : inside;
  };
}

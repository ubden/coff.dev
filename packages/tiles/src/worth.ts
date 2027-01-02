import { meant } from './names.ts';
import { READINGS } from './read.ts';
import { bare, type Node } from './syntax.ts';
import type { Tree } from './types.ts';

const FIXED = new WeakMap<Tree, Map<number, Node | number>>();

/** What the program itself says about its constants, by the place of their names. An entry of an enum is one more than the entry before it. */
function fixed(tree: Tree): Map<number, Node | number> {
  const known = FIXED.get(tree);
  if (known) return known;
  const out = new Map<number, Node | number>();
  FIXED.set(tree, out);
  const look = (nodes: readonly Node[]): void => {
    for (const node of nodes) {
      const [first, second, third] = node.kids;
      const isFixed = node.word?.includes('const');
      if (node.k === 'enum') {
        let n: number | undefined = 0;
        for (const { kids } of node.kids.slice(1)) {
          if (kids[1]) n = worthOf(tree, kids[1]);
          if (n !== undefined) out.set(kids[0]!.from, n++);
        }
      } else if (node.k === 'define' && second) out.set(first!.from, second);
      else if (node.k === 'make=' && isFixed) out.set(second!.from, third!);
      else if (node.k === 'many' && isFixed) for (const { kids } of node.kids.slice(1)) if (kids.length === 2) out.set(kids[0]!.from, kids[1]!);
      look(node.body?.nodes ?? []);
    }
  };
  look(READINGS.get(tree)!.top.nodes);
  return out;
}

/** The whole number that stands here, when that can be told without running the program: `2`, `0x3C`, `'a'`, or a constant of the program. */
export function worthOf(tree: Tree, node: Node, deep = 0): number | undefined {
  const { k, word = '', from, to } = bare(node);
  if (k === 'letter') return word.length === 3 ? word.charCodeAt(1) : undefined;
  if (k === 'number') {
    const plain = word.replace(/'/g, '').replace(/(?<=\d)[uUlL]+$/, '');
    // A 0 in front counts in eights: 010 is 8.
    const n = /^0[0-7]+$/.test(plain) ? parseInt(plain, 8) : Number(plain);
    return Number.isSafeInteger(n) ? n : undefined;
  }
  const name = k === 'name' && deep < 8 ? meant(tree.names, { name: word, from, to }) : undefined;
  const is = name && fixed(tree).get(name.from);
  return typeof is === 'object' ? worthOf(tree, is, deep + 1) : is;
}

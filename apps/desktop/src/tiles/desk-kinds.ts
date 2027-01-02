import type { Kind, Tree } from '@coff/tiles';
import { partOf } from '../code/part-tiles.ts';
import type { Block } from '../code/types.ts';

/** The one place where the window gets the blocks of the parts on the desk from. */
export { partOf, partTiles as kindsOnDesk, weaveFor as weaveNeeds, type PartOf } from '../code/part-tiles.ts';

/** Ready pieces as blocks. They are fetched when blocks are shown for the first time. */
let ready: readonly Block[] = [];
let asked: Promise<void> | undefined;
export const readyPieces = (): readonly Block[] => ready;
export const fetchPieces = (): Promise<void> => (asked ??= import('../code/all-blocks.ts').then((m) => void (ready = m.all)));

/** A block for something that is always there in a library, such as the receiver of a remote control, when neither the desk nor the program has one. It can be found, but it does not stand among the parts of this desk. */
export function isElsewhere(kind: Kind, tree: Tree): boolean {
  if (kind.group !== 'parts' || partOf(kind)) return false;
  return Object.values(kind.blanks ?? {}).some((b) => b.is === 'name' && !!b.ready?.length && !b.ready.some((name) => new RegExp(`\\b${name}\\b`).test(tree.text)) && !tree.names.some((n) => n.sort === 'object' && !!b.types?.includes(n.type ?? '')));
}

/** Every part has one heading: its blocks stand together, in the order in which the parts come first. What belongs to no part comes last. */
export function byPart(kinds: readonly Kind[]): Kind[] {
  const heads = new Map<string, Kind[]>();
  for (const kind of kinds) {
    const uid = partOf(kind)?.uid ?? '';
    heads.set(uid, [...(heads.get(uid) ?? []), kind]);
  }
  const rest = heads.get('') ?? [];
  heads.delete('');
  return [...[...heads.values()].flat(), ...rest];
}

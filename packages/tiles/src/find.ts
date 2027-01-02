import { outerOf, rebase } from './layout.ts';
import { READINGS } from './read.ts';
import type { Field, Mouth, Tile, Tree } from './types.ts';

/** Where a block hangs in its tree. */
export interface Site {
  tile: Tile;
  parent?: Tile;
  /** It stands in this mouth, or among the arms of its parent, at this place. */
  mouth?: Mouth;
  index: number;
  /** A value: the blank it stands in, with the number behind a point when there are many values. */
  field?: string;
}

const SITES = new WeakMap<Tree, Map<string, Site>>();

/** Every block by its id. */
export function sites(tree: Tree): ReadonlyMap<string, Site> {
  const known = SITES.get(tree);
  if (known) return known;
  const all = new Map<string, Site>();
  SITES.set(tree, all);
  const add = (site: Site): void => {
    const { tile } = site;
    all.set(tile.id, site);
    for (const [name, field] of Object.entries(tile.fields)) {
      if (field.tile) add({ tile: field.tile, parent: tile, index: 0, field: name });
      field.list?.forEach((f, i) => f.tile && add({ tile: f.tile, parent: tile, index: i, field: `${name}.${i}` }));
    }
    tile.mouth?.tiles.forEach((t, index) => add({ tile: t, parent: tile, mouth: tile.mouth!, index }));
    tile.arms?.forEach((t, index) => add({ tile: t, parent: tile, index }));
  };
  tree.top.tiles.forEach((tile, index) => add({ tile, mouth: tree.top, index }));
  return all;
}

export const tileOf = (tree: Tree, id: string): Tile | undefined => sites(tree).get(id)?.tile;

/** The letters of a block, to change them as text. The lines below the first one are pushed in as far as they are in the block. `count`: of so many blocks from this one on, with their comments, to take them elsewhere. */
export function codeOf(tree: Tree, id: string, count?: number): string | undefined {
  const site = sites(tree).get(id);
  if (!site) return undefined;
  const run = count === undefined || !site.mouth ? undefined : site.mouth.tiles.slice(site.index, site.index + count);
  return rebase(tree.text, run ? outerOf(run) : site.tile, '', READINGS.get(tree)!.solid);
}

/** The field of a block. `with.1` is the second of many values. */
export function fieldOf(tile: Tile, name: string): Field | undefined {
  const [, base, number] = /^(.*?)(?:\.(\d+))?$/.exec(name)!;
  const field = tile.fields[base!];
  return number === undefined ? field : field?.list?.[Number(number)];
}

/** The smallest block around a letter of the program, so that the window can go from the text to the blocks. */
export function tileAt(tree: Tree, at: number): Tile | undefined {
  let best: Tile | undefined;
  const look = (tiles: readonly Tile[]): void => {
    for (const t of tiles) {
      if (at < t.outer.from || at > t.outer.to) continue;
      best = t;
      look(Object.values(t.fields).flatMap((f) => (f.silent ? [] : [...(f.tile ? [f.tile] : []), ...(f.list ?? []).flatMap((x) => (x.tile ? [x.tile] : []))])));
      look(t.mouth?.tiles ?? []);
      look(t.arms ?? []);
    }
  };
  look(tree.top.tiles);
  return best;
}

/** The id of the command that begins at this letter. */
export function begins(tree: Tree, at: number): string | undefined {
  for (const [id, { tile }] of sites(tree)) if (tile.shape !== 'value' && (tile.from === at || tile.outer.from === at)) return id;
  return undefined;
}

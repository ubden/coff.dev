import { choiceOf, fieldOf, goesTo, sentence, sites, spoken, suits, type Blank, type Gives, type Row, type Shape, type Socket, type Speech, type Tile, type Tree } from '@coff/tiles';
import { TILES } from './texts-tiles.ts';

/** Where one can be among the blocks, how the keys get from one place to the next, and where a block may fall. Nothing in here knows about a screen. */

/** The program, or blocks that lie beside it. Each has a tree of its own. */
export interface Sheet {
  id: string;
  tree: Tree;
  tiles: readonly Tile[];
}
/** The program itself. */
export const PROGRAM = 'p';

/** A block, a blank in it that is no block, or the empty place in its mouth, as one word: `p|4.2`, `p|4.2~mode`, `p|4>`. */
export type Spot = string;
export interface At {
  sheet: string;
  tile: string;
  field?: string;
  /** The empty mouth of it. */
  hollow?: true;
}
export const spotOf = ({ sheet, tile, field, hollow }: At): Spot => `${sheet}|${tile}${field !== undefined ? `~${field}` : hollow ? '>' : ''}`;
export function atOf(spot: Spot): At {
  const [, sheet, tile, more] = /^([^|]*)\|([^~>]*)(~.*|>)?$/.exec(spot) ?? ['', PROGRAM, ''];
  return { sheet: sheet!, tile: tile!, ...(more === '>' ? { hollow: true as const } : more && { field: more.slice(1) }) };
}

/** Is this a way through `of`? `4.2/0.1` is in `4.2`. */
export const isIn = (id: string, of: string): boolean => id === of || (id.startsWith(of) && /[./:]/.test(id[of.length] ?? ''));

/** The command that a value stands in. */
export const lineOfTile = (id: string): string => id.split(':')[0]!;

// ---- What is in a sentence

/** The digits of a picture for 25 lights tell nobody anything. */
export const inWords = (text: string, lang: 'tr' | 'en'): string => text.replace(/(?:\b\d{5}:){4}\d{5}\b:?/g, (rows) => TILES.lightsOn[lang].replace('{}', String(rows.match(/[1-9]/g)?.length ?? 0)));
/** What stands in a blank, as a person reads it there: the name of a part, not the word for it in the program. */
export function fieldWords(tree: Tree, tile: Tile, name: string, lang: 'tr' | 'en'): string {
  const field = fieldOf(tile, name);
  const blank = tree.kinds.get(tile.kind)?.blanks?.[name.split('.')[0]!];
  return !field ? '' : field.tile ? saidOf(tree, field.tile, lang) : inWords(blank ? choiceOf(blank, field.text, tree.speech)[lang] : field.text, lang);
}
/** A block as its sentence. */
export const saidOf = (tree: Tree, tile: Tile, lang: 'tr' | 'en'): string => inWords(spoken(tree, tile, lang), lang);

/** A value that is nothing but one thing to type or to choose, such as a number. It counts as one place, not as a block with a blank. */
export function plainBlank(tree: Tree, tile: Tile): string | undefined {
  const kind = tree.kinds.get(tile.kind);
  if (!kind || tile.shape !== 'value') return undefined;
  const blanks = sentence(kind, 'en').flatMap((p) => ('blank' in p ? [p.blank] : []));
  const only = blanks.length === 1 ? kind.blanks?.[blanks[0]!] : undefined;
  return only && only.is !== 'value' && only.is !== 'values' ? blanks[0] : undefined;
}

/** The places in a block, in the order in which they are read. */
function within(tree: Tree, tile: Tile, lang: 'tr' | 'en', add: (tile: string, field?: string) => void): void {
  const kind = tree.kinds.get(tile.kind);
  if (!kind) return;
  const value = (t: Tile): void => {
    add(t.id);
    if (plainBlank(tree, t) === undefined) within(tree, t, lang, add);
  };
  for (const piece of sentence(kind, lang)) {
    if (!('blank' in piece)) continue;
    const field = tile.fields[piece.blank];
    if (!field) continue;
    if (field.tile) value(field.tile);
    else if (field.list) {
      field.list.forEach((f, i) => (f.tile ? value(f.tile) : add(tile.id, `${piece.blank}.${i}`)));
      add(tile.id, `${piece.blank}.${field.list.length}`);
    } else add(tile.id, piece.blank);
  }
}

/** Every line of blocks as the eye goes down: first the block, then the places in it. `folded`: blocks whose lines are out of sight. */
export function rowsOf(sheet: Sheet, lang: 'tr' | 'en', folded: ReadonlySet<Spot> = new Set()): Spot[][] {
  const { id, tree } = sheet;
  const out: Spot[][] = [];
  const line = (tile: Tile): void => {
    const row = [spotOf({ sheet: id, tile: tile.id })];
    if (plainBlank(tree, tile) === undefined) within(tree, tile, lang, (t, field) => row.push(spotOf({ sheet: id, tile: t, ...(field !== undefined && { field }) })));
    out.push(row);
    if (folded.has(row[0]!)) return;
    if (tile.mouth && !tile.mouth.tiles.length) out.push([spotOf({ sheet: id, tile: tile.id, hollow: true })]);
    tile.mouth?.tiles.forEach(line);
    tile.arms?.forEach(line);
  };
  sheet.tiles.forEach(line);
  return out;
}

export type Way = 'up' | 'down' | 'left' | 'right' | 'first' | 'last';

/** The next place for a key. Undefined: there is none. */
export function walk(rows: readonly (readonly Spot[])[], from: Spot | undefined, way: Way): Spot | undefined {
  if (way === 'first') return rows[0]?.[0];
  if (way === 'last') return rows.at(-1)?.[0];
  const y = from === undefined ? -1 : rows.findIndex((r) => r.includes(from));
  if (y < 0) return rows[0]?.[0];
  const x = rows[y]!.indexOf(from!);
  if (way === 'down') return rows[y + 1]?.[0];
  // From a blank in the middle one first comes back to the block.
  if (way === 'up') return x > 0 ? rows[y]![0] : rows[y - 1]?.[0];
  if (way === 'right') return rows[y]![x + 1];
  if (x > 0) return rows[y]![x - 1];
  const { sheet, tile, hollow } = atOf(from!);
  const out = hollow ? tile : tile.replace(/[./]\d+$/, '');
  return out !== tile || hollow ? spotOf({ sheet, tile: out }) : undefined;
}

/** Keeps a place when the program has changed: what is gone gives its place to the next one around it. */
export function settle(sheets: readonly Sheet[], spot: Spot | undefined): Spot | undefined {
  if (spot === undefined) return undefined;
  const at = atOf(spot);
  const sheet = sheets.find((s) => s.id === at.sheet);
  if (!sheet) return undefined;
  for (let id = at.tile; id; id = id.replace(/[./:][^./:]*$|^[^./:]*$/, '')) {
    const tile = sites(sheet.tree).get(id)?.tile;
    if (!tile) {
      // The last one of a mouth went: the one over it.
      const [, stem, n] = /^(.*[./]|)(\d+)$/.exec(id) ?? [];
      for (let i = Number(n) - 1; i >= 0; i--) if (sites(sheet.tree).has(`${stem}${i}`)) return spotOf({ sheet: sheet.id, tile: `${stem}${i}` });
      continue;
    }
    if (id === at.tile && (at.field === undefined ? !at.hollow || tile.mouth?.tiles.length === 0 : hasPlace(tile, at.field))) return spot;
    return spotOf({ sheet: sheet.id, tile: id });
  }
  return sheet.tiles[0] && spotOf({ sheet: sheet.id, tile: sheet.tiles[0].id });
}
const hasPlace = (tile: Tile, name: string): boolean => !!fieldOf(tile, name) || tile.fields[name.split('.')[0]!]?.list?.length === Number(name.split('.')[1]);

/** "in: if, 2 of 4", in pieces. `around`: the block that it is in, and nothing for the program itself. */
export interface Stand {
  around?: string;
  number: number;
  of: number;
  /** It stands in a blank of that block, not among its lines. */
  isValue?: true;
}
export function standOf(sheet: Sheet, tile: Tile, lang: 'tr' | 'en'): Stand {
  const site = sites(sheet.tree).get(tile.id)!;
  const around = site.parent && saidOf(sheet.tree, site.parent, lang);
  if (tile.shape === 'value') return { ...(around !== undefined && sheet.tiles[0] !== tile && { around }), number: 1, of: 1, isValue: true };
  const all = site.mouth?.tiles ?? site.parent?.arms ?? sheet.tiles;
  return { ...(around !== undefined && { around }), number: site.index + 1, of: all.length };
}

// ---- Several blocks at once

/** So many lines further than the block itself, upwards when it is less than nothing. */
export interface Run {
  first: string;
  count: number;
}
export function runOf(tree: Tree, id: string, more: number): Run {
  const site = sites(tree).get(id);
  if (!site?.mouth || !more) return { first: id, count: 1 };
  const last = site.mouth.tiles.length - 1;
  const to = Math.max(0, Math.min(last, site.index + more));
  const [a, b] = [Math.min(site.index, to), Math.max(site.index, to)];
  return { first: site.mouth.tiles[a]!.id, count: b - a + 1 };
}
export function tilesOfRun(tree: Tree, { first, count }: Run): readonly Tile[] {
  const site = sites(tree).get(first);
  if (!site) return [];
  return site.mouth ? site.mouth.tiles.slice(site.index, site.index + count) : [site.tile];
}
/** What a hand takes along: the lines below it too, but never a second block that stands on its own. */
export function pulledWith(tree: Tree, id: string): number {
  const site = sites(tree).get(id);
  if (!site?.mouth || site.tile.shape === 'event') return 1;
  const below = site.mouth.tiles.slice(site.index);
  const stop = below.findIndex((t) => t.shape === 'event');
  return stop < 0 ? below.length : stop;
}

// ---- Places to fall

/** Every line where these blocks may go, from top to bottom. */
export const rowPlaces = (sheet: Sheet, code: string, shape: Shape, own?: Run): Row[] => places(sheet, code, shape, own).rows;
/** `here`: so many of them are above the blocks. */
function places(sheet: Sheet, code: string, shape: Shape, own?: Run): { rows: Row[]; here: number } {
  const { tree } = sheet;
  // Beside a value that lies by itself there is no line.
  if (sheet.tiles[0]?.shape === 'value') return { rows: [], here: 0 };
  const run = own && tilesOfRun(tree, own);
  const fits = goesTo(tree, code, shape, run?.map((t) => t.id) ?? []);
  const site = own && sites(tree).get(own.first);
  const rows: Row[] = [];
  let here = 0;
  const put = (into: string, at: number, tiles: readonly Tile[]): void => {
    // Where it is already.
    if (run?.length && tiles.includes(run[0]!) && at >= site!.index && at <= site!.index + run.length) here = rows.length;
    else rows.push({ into, at });
  };
  const mouth = (into: string, tiles: readonly Tile[]): void => {
    const fit = shape !== 'arm' && fits({ into, at: 0 });
    tiles.forEach((t, i) => {
      if (fit) put(into, i, tiles);
      if (!run?.includes(t)) inside(t);
    });
    if (fit) put(into, tiles.length, tiles);
  };
  const inside = (tile: Tile): void => {
    if (tile.mouth) mouth(tile.id, tile.mouth.tiles);
    const arms = tile.arms ?? [];
    const fit = shape === 'arm' && fits({ into: tile.id, at: 0 });
    arms.forEach((a, i) => {
      if (fit) put(tile.id, i, arms);
      if (!run?.includes(a)) inside(a);
    });
    if (fit) put(tile.id, arms.length, arms);
  };
  mouth('', sheet.tiles);
  return { rows, here };
}
/** The place of a block after its next step up or down, for the keys. */
export function nextRow(sheet: Sheet, own: Run, code: string, shape: Shape, way: -1 | 1): Row | undefined {
  const { rows, here } = places(sheet, code, shape, own);
  return rows[way < 0 ? here - 1 : here];
}

/** Would a value of this sort do what the blank is for? A text is no number and no number a text, but Python writes a number as a text by itself. Truths and numbers stand for each other: 1 is true. */
export const takes = (blank: Blank | undefined, gives: Gives | undefined, speech: Speech): boolean => !!blank && (blank.is === 'values' || (blank.is === 'value' && suits(blank, gives) && !(blank.pin && gives === 'text') && !(blank.of === 'text' && speech === 'arduino' && gives !== undefined && gives !== 'any' && gives !== 'text')));
/** What the shelf offers for a blank. 1 is true, but nobody who looks for a number means the answer to a question. */
export const offersFor = (blank: Blank, gives: Gives | undefined, speech: Speech): boolean => takes(blank, gives, speech) && !(blank.is === 'value' && blank.of === 'number' && gives === 'truth');

export interface Pocket extends Socket {
  blank: Blank;
  /** What stands in it now. */
  now?: Tile;
}
/** Every blank that a value of this sort fits into, in the order of the program. */
export function pockets(sheet: Sheet, gives: Gives | undefined, own?: string): Pocket[] {
  const { tree } = sheet;
  const out: Pocket[] = [];
  const look = (tile: Tile): void => {
    if (tile.id === own) return;
    const kind = tree.kinds.get(tile.kind);
    for (const [name, blank] of Object.entries(kind?.blanks ?? {})) {
      const field = tile.fields[name];
      if (!field) continue;
      const shown = kind!.say.en.includes(`{${name}}`);
      if (field.list) {
        if (shown && field.list.every((f) => f.tile)) out.push({ tile: tile.id, field: `${name}.${field.list.length}`, blank });
        field.list.forEach((f, i) => {
          if (!f.tile) return;
          if (f.tile.id !== own && takes(blank, gives, tree.speech)) out.push({ tile: tile.id, field: `${name}.${i}`, blank, now: f.tile });
          look(f.tile);
        });
      } else if (field.tile) {
        if (shown && field.tile.id !== own && takes(blank, gives, tree.speech)) out.push({ tile: tile.id, field: name, blank, now: field.tile });
        look(field.tile);
      }
    }
    tile.mouth?.tiles.forEach(look);
    tile.arms?.forEach(look);
  };
  sheet.tiles.forEach(look);
  return out;
}

/** The next blank for a value that stands in one already, for the keys. */
export function nextPocket(sheet: Sheet, id: string, gives: Gives | undefined, way: -1 | 1): Pocket | undefined {
  const all = pockets(sheet, gives).filter((p) => !(p.now && p.now.id !== id && isIn(p.now.id, id)) && !isIn(p.tile, id));
  const here = all.findIndex((p) => p.now?.id === id);
  return here < 0 ? undefined : all[here + way];
}

/** A block without its lines. */
function headOf({ mouth: _, arms: __, ...rest }: Tile): Tile {
  return rest;
}

/** Behind it nothing of the same mouth is ever done. */
const isLast = (tree: Tree, tile: Tile | undefined): boolean => !!tile && /^(?:return|break|continue|raise)\b/.test(tree.text.slice(tile.from, tile.from + 9));
/** The end of these lines, for a block that shall be done: in front of a return or a break. */
const endOf = (tree: Tree, tiles: readonly Tile[]): number => tiles.length - (isLast(tree, tiles.at(-1)) ? 1 : 0);

/** Where a new block goes when nobody says so: below the one that is chosen, or into it at its end when it has a mouth. Undefined: it lies beside the program. `below`: below it in any case. */
export function placeFor(sheet: Sheet, spot: At | undefined, code: string, shape: Shape, gives?: Gives, below = false): Row | Socket | undefined {
  const { tree, tiles } = sheet;
  if (shape === 'value') {
    if (!spot) return undefined;
    const site = sites(tree).get(spot.tile);
    if (!site || spot.hollow) return undefined;
    if (spot.field !== undefined) {
      const blank = tree.kinds.get(site.tile.kind)?.blanks?.[spot.field.split('.')[0]!];
      return blank?.is === 'values' ? { tile: spot.tile, field: spot.field } : undefined;
    }
    if (site.parent && site.field !== undefined) return takes(tree.kinds.get(site.parent.kind)?.blanks?.[site.field.split('.')[0]!], gives, tree.speech) ? { tile: site.parent.id, field: site.field } : undefined;
    // The first blank of it that nobody has filled in.
    const free = pockets({ ...sheet, tiles: [headOf(site.tile)] }, gives).find((p) => !p.now || plainBlank(tree, p.now) !== undefined);
    return free && { tile: free.tile, field: free.field };
  }
  const fits = goesTo(tree, code, shape);
  const tryOut = (row: Row): Row | undefined => (fits(row) ? row : undefined);
  if (spot?.tile) {
    let id = lineOfTile(spot.tile);
    const tile = sites(tree).get(id)?.tile;
    if (shape === 'arm') {
      for (; id; id = id.includes('.') || id.includes('/') ? id.replace(/[./]\d+$/, '') : '') {
        const own = sites(tree).get(id)?.tile;
        const row = own && tryOut({ into: id, at: own.arms?.length ?? 0 });
        if (row) return row;
      }
      return undefined;
    }
    const inner = tile?.mouth && !below && tryOut({ into: id, at: spot.hollow ? 0 : endOf(tree, tile.mouth.tiles) });
    if (inner) return inner;
    for (; id; ) {
      const site = sites(tree).get(id);
      if (!site) break;
      const into = site.parent?.id ?? '';
      const row = site.mouth && tryOut({ into, at: site.index + (isLast(tree, site.tile) ? 0 : 1) });
      if (row) return row;
      id = into;
    }
  }
  if (shape === 'arm') return undefined;
  const end = tryOut({ into: '', at: tiles.length });
  const home = tiles.findLast((t) => t.mouth && tree.kinds.get(t.kind)?.group === 'events') ?? tiles.findLast((t) => t.mouth);
  return (home && shape !== 'event' && tryOut({ into: home.id, at: endOf(tree, home.mouth!.tiles) })) || end;
}

/** What a variable holds, short enough for a block. How Python writes an object, `<Button object ...>`, tells nobody anything. */
export const liveWords = (value: string): string => (/^<|^[\w.]+\(/.test(value) ? '' : value.length > 14 ? `${value.slice(0, 13)}…` : value);

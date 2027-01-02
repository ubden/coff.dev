import type { Text } from '@coff/catalog';
import { beside, change, codeOf, extend, sites, type Beside, type Change, type Kind, type Needs, type Place, type Step, type Tile, type Tree } from '@coff/tiles';
import { difference } from '../code/cm-edit.ts';
import type { Goal, Hand } from './carry.ts';
import { isTooLong, newPiece, type Loose } from './loose.ts';
import { TILES } from './texts-tiles.ts';
import { atOf, PROGRAM, spotOf, tilesOfRun, type Run, type Sheet, type Spot } from './walk.ts';

/** What a hand or a key does to the program and to what lies beside it, as one step. Nothing in here knows about a screen, and a step that cannot be done changes nothing at all. */

export interface State {
  tree: Tree;
  loose: readonly Loose[];
}
export interface After extends State {
  why?: never;
  /** Counted in the program before. Empty: only what lies beside it has changed. */
  changes: readonly Change[];
  /** The block that it was about. */
  chosen?: Spot;
  /** So many blocks are new, from that one on. Left out: one. */
  count?: number;
}
export interface Refused {
  why: Text;
  /** A letter of the program whose block the words speak of. */
  at?: number;
}
export interface Ways {
  lang: 'tr' | 'en';
  /** Writes the lines that a new block needs elsewhere. */
  weave: (source: string, needs: Needs) => readonly Change[];
  /** Says why a program does not build. */
  trouble?: (source: string) => Text | undefined;
}
/** Steps that put a block somewhere or take it away. A program that builds still builds after them, or they are not done. What is filled in or typed may need a second step, such as another type and then another value: its mistake is told at the block. */
const PUTS: readonly Step['do'][] = ['insert', 'move', 'remove', 'copy', 'paste'];

interface Piece extends Beside {
  speech: string;
  kinds: unknown;
}
const READ = new WeakMap<Loose, Piece>();
/** Blocks beside the program. They are read once, as long as the parts on the desk are the same. */
function pieceOf(tree: Tree, loose: Loose): Beside | undefined {
  const known = READ.get(loose);
  if (known?.kinds === tree.kinds && known.speech === tree.speech) return known;
  const now = beside(tree, loose.text, loose.value);
  if (now) READ.set(loose, { ...now, speech: tree.speech, kinds: tree.kinds });
  return now;
}
/** The program, and behind it what lies beside it. */
export const sheetsOf = ({ tree, loose }: State): Sheet[] => [
  { id: PROGRAM, tree, tiles: tree.top.tiles },
  ...loose.flatMap((l) => {
    const own = pieceOf(tree, l);
    return own?.tiles.length ? [{ id: l.id, tree: own.tree, tiles: own.tiles }] : [];
  }),
];
/** A piece that somebody has kept, to draw it on the shelf. */
export const keptOf = (tree: Tree, piece: Loose): { tree: Tree; tile: Tile } | undefined => {
  const own = pieceOf(tree, piece);
  return own?.tiles[0] && { tree: own.tree, tile: own.tiles[0] };
};

export const sheetAt = (state: State, id: string): Sheet | undefined => sheetsOf(state).find((s) => s.id === id);

/** One step in the program, or in what lies beside it. */
export function act(state: State, sheet: string, step: Step, ways: Ways): After | Refused {
  const { tree, loose } = state;
  if (sheet === PROGRAM) {
    let done = change(tree, step, ways.lang);
    if (done.why) return done;
    const count = newOnes(done, step);
    if (done.needs) done = extend(tree, done, ways.weave(tree.text, done.needs));
    const why = done.changes.length && PUTS.includes(step.do) ? ways.trouble?.(done.text) : undefined;
    // What was broken before is not the fault of this step.
    if (why && !ways.trouble!(tree.text)) return { why: { tr: `${TILES.broken.tr} ${why.tr}`, en: `${TILES.broken.en} ${why.en}` } };
    return { tree: done.tree, loose, changes: done.changes, ...(done.tile && { chosen: spotOf({ sheet, tile: done.tile }) }), ...(count > 1 && { count }) };
  }
  const piece = loose.find((l) => l.id === sheet);
  const own = piece && pieceOf(tree, piece);
  if (!own) return { why: GONE };
  // A value beside the program is taken away as a whole.
  if (step.do === 'remove' && piece.value && step.tile === own.tiles[0]!.id) return { ...state, loose: loose.filter((l) => l !== piece), changes: [] };
  const done = change(own.tree, step, ways.lang);
  // The place is counted in the piece, and nobody else knows it.
  if (done.why) return { why: done.why };
  const text = done.text.slice(own.before.length, done.text.length - own.after.length).trim();
  if (isTooLong(text)) return { why: TILES.tooLong };
  const next = text && { ...piece, text };
  const count = newOnes(done, step);
  return { tree, loose: loose.flatMap((l) => (l !== piece ? l : next || [])), changes: [], ...(next && done.tile && { chosen: spotOf({ sheet, tile: done.tile }), ...(count > 1 && { count }) }) };
}
/** One block of the shelf can bring several commands, and a copy can have many. */
function newOnes({ tree, tile, changes }: { tree: Tree; tile?: string; changes: readonly Change[] }, step: Step): number {
  const site = ['insert', 'paste', 'copy'].includes(step.do) && tile !== undefined ? sites(tree).get(tile) : undefined;
  let moved = 0;
  for (const c of changes) {
    const to = c.from + moved + c.insert.length;
    if (site?.mouth && site.tile.from >= c.from + moved && site.tile.from < to) return site.mouth.tiles.slice(site.index).filter((t) => t.from < to).length;
    moved += c.insert.length - (c.to - c.from);
  }
  return 1;
}
/** Writes the first lines into a program without any block. */
export function begin({ tree, loose }: State, text: string): After {
  const done = extend(tree, { text: tree.text, changes: [], tree }, [{ from: 0, to: tree.text.length, insert: text }]);
  return { tree: done.tree, loose, changes: done.changes };
}
const GONE: Text = { tr: 'Bu blok artık yok.', en: 'This block is no longer there.' };

/** Several steps in one block as one, such as the three numbers of a colour. */
export function actAll(state: State, sheet: string, steps: readonly Step[], ways: Ways): After | Refused {
  let now: After = { ...state, changes: [] };
  for (const step of steps) {
    const next = act(now, sheet, step, ways);
    if (next.why) return { why: next.why };
    now = next;
  }
  if (steps.length < 2) return now;
  const all = difference(state.tree.text, now.tree.text);
  return { ...now, changes: all ? [all] : [] };
}

/** Puts letters down: blocks from the clipboard, from the shelf or from elsewhere. */
function lay(state: State, code: string, isValue: boolean, goal: Exclude<Goal, 'bin'>, ways: Ways): After | Refused {
  if (goal !== 'beside') return act(state, goal.sheet, { do: 'paste', text: code, at: goal.place }, ways);
  if (isTooLong(code)) return { why: TILES.tooLong };
  const piece: Loose = { id: newPiece(), text: code, ...(isValue && { value: true as const }) };
  const laid = pieceOf(state.tree, piece)?.tiles ?? [];
  return { ...state, loose: [...state.loose, piece], changes: [], ...(laid[0] && { chosen: spotOf({ sheet: piece.id, tile: laid[0].id }) }), ...(laid.length > 1 && { count: laid.length }) };
}

/** A new block of this kind. */
export function add(state: State, kind: Kind, fields: Readonly<Record<string, string>> | undefined, code: string, goal: Exclude<Goal, 'bin'>, ways: Ways): After | Refused {
  if (goal !== 'beside') return act(state, goal.sheet, { do: 'insert', kind: kind.id, ...(fields && { fields }), at: goal.place }, ways);
  const laid = lay(state, code, kind.shape === 'value', goal, ways);
  if (laid.why || !laid.chosen) return laid;
  const { chosen, count } = laid;
  const { sheet, tile } = atOf(chosen);
  return Object.entries(fields ?? {}).reduce<After>((now, [field, to]) => {
    const next = act(now, sheet, { do: 'set', tile, field, to }, ways);
    return next.why ? now : { ...next, chosen, ...(count !== undefined && { count }) };
  }, laid);
}

/** Lets go what a hand or a key has carried. */
export function drop(state: State, hand: Hand, goal: Goal, ways: Ways): After | Refused {
  const { own, kind, code } = hand;
  const isValue = hand.shape === 'value';
  if (goal === 'bin') return own ? act(state, own.sheet, { do: 'remove', tile: own.run.first, count: own.run.count }, ways) : { ...state, changes: [] };
  if (!own) return kind ? add(state, kind, hand.fields, code, goal, ways) : lay(state, code, isValue, goal, ways);
  if (goal !== 'beside' && goal.sheet === own.sheet) return act(state, own.sheet, { do: 'move', tile: own.run.first, count: own.run.count, at: goal.place }, ways);
  const isWhole = own.sheet !== PROGRAM && isAll(state, own);
  if (goal === 'beside' && isWhole) return { ...state, changes: [] };
  // First it lies down there, so that nothing is lost when that does not work. What a piece makes it takes along, so its names are free again before that.
  const gone = own.sheet === PROGRAM || !isWhole ? act(state, own.sheet, { do: 'remove', tile: own.run.first, count: own.run.count }, ways) : { ...state, loose: state.loose.filter((l) => l.id !== own.sheet), changes: [] };
  if (gone.why) return gone;
  const put = lay(gone, code, isValue, goal, ways);
  if (put.why) return put;
  // What was there before is not new, so only the first one is chosen.
  const { count: _, ...rest } = put;
  // Only one of the two was in the program, the other one beside it.
  return { ...rest, changes: gone.changes.length ? gone.changes : put.changes };
}

const isAll = (state: State, { sheet, run }: { sheet: string; run: Run }): boolean => {
  const own = sheetAt(state, sheet);
  return !!own && own.tiles[0]?.id === run.first && run.count >= own.tiles.length;
};

/** Changes a name in the program, and in what lies beside it, where the same thing is meant. */
export function rename(state: State, sheet: string, step: Extract<Step, { do: 'rename' }>, ways: Ways): After | Refused {
  const done = act(state, sheet, step, ways);
  if (done.why || sheet !== PROGRAM) return done;
  // What lies beside it knows the name as long as the program has it.
  let before: State = state;
  for (const l of state.loose) {
    const next = act(before, l.id, { do: 'rename', from: step.from, to: step.to }, ways);
    if (!next.why) before = next;
  }
  return { ...done, loose: before.loose };
}

/** The blocks of a run as somebody would write them, and what is known about them. */
export function handOfRun(sheet: Sheet, run: Run, gives?: Hand['gives']): Hand | undefined {
  const [first] = tilesOfRun(sheet.tree, run);
  if (!first) return undefined;
  const code = codeOf(sheet.tree, run.first, first.shape === 'value' ? undefined : run.count);
  return code === undefined ? undefined : { code, shape: first.shape, ...(gives && { gives }), own: { sheet: sheet.id, run } };
}

/** Keeps the place of a block through a change of the letters. Undefined: it is gone. */
export function carried(before: Tree, after: Tree, changes: readonly Change[], id: string): string | undefined {
  const [, line, rest] = /^([^:]*)(.*)$/.exec(id)!;
  const tile = sites(before).get(line!)?.tile;
  if (!tile) return undefined;
  let moved = 0;
  for (const c of changes) {
    if (c.from > tile.from || (c.from === tile.from && c.to > tile.from)) break;
    // It was written anew, or it went elsewhere.
    if (c.to > tile.from) return undefined;
    moved += c.insert.length - (c.to - c.from);
  }
  const now = begun(after).get(tile.from + moved);
  return now === undefined ? undefined : sites(after).has(now + rest!) ? now + rest! : now;
}
/** The block to go to when the chosen one is gone, as after an undo: the one above it, or else the one around it. */
export function leftOf(before: Tree, after: Tree, changes: readonly Change[], id: string): string | undefined {
  const all = sites(before);
  for (let site = all.get(/^[^:]*/.exec(id)![0]); site; site = site.parent && all.get(site.parent.id)) {
    for (let i = site.index - 1; i >= 0 && site.mouth; i--) {
      const now = carried(before, after, changes, site.mouth.tiles[i]!.id);
      if (now !== undefined) return now;
    }
    const now = site.parent && carried(before, after, changes, site.parent.id);
    if (now !== undefined) return now;
  }
  return undefined;
}
/** Where two states of a program differ. One step of this window often writes in two places, far from each other, and what stands between them has not changed. */
export function changesIn(now: string, next: string): Change[] {
  const whole = difference(now, next);
  if (!whole) return [];
  // lastIndexOf takes -1 for 0, and would find an empty first line.
  const from = whole.from && now.lastIndexOf('\n', whole.from - 1) + 1;
  const grown = next.length - now.length;
  const end = now.indexOf('\n', whole.to) + 1 || now.length;
  const linesOf = (s: string): readonly string[] => s.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const [a, b] = [linesOf(now.slice(from, end)), linesOf(next.slice(from, end + grown))];
  const wide = b.length + 1;
  if (a.length < 2 || b.length < 2 || a.length * wide > 200_000) return [whole];
  // How many lines stay when everything from these two on is compared.
  const same = new Uint16Array((a.length + 1) * wide);
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) same[i * wide + j] = a[i] === b[j] ? same[(i + 1) * wide + j + 1]! + 1 : Math.max(same[(i + 1) * wide + j]!, same[i * wide + j + 1]!);
  const out: Change[] = [];
  let at = from;
  for (let i = 0, j = 0; i < a.length || j < b.length; ) {
    let [was, is] = ['', ''];
    while ((i < a.length || j < b.length) && !(i < a.length && j < b.length && a[i] === b[j])) j >= b.length || (i < a.length && same[(i + 1) * wide + j]! >= same[i * wide + j + 1]!) ? (was += a[i++]) : (is += b[j++]);
    const own = difference(was, is);
    if (own) out.push({ from: at + own.from, to: at + own.to, insert: own.insert });
    at += was.length;
    while (i < a.length && j < b.length && a[i] === b[j]) (at += a[i++]!.length), j++;
  }
  return out;
}
const BEGUN = new WeakMap<Tree, Map<number, string>>();
/** Commands by the letter that they begin with. Of several that begin there the outermost counts. */
function begun(tree: Tree): Map<number, string> {
  let all = BEGUN.get(tree);
  if (!all) {
    BEGUN.set(tree, (all = new Map()));
    for (const [id, { tile }] of sites(tree)) if (tile.shape !== 'value' && !all.has(tile.from)) all.set(tile.from, id);
  }
  return all;
}

/** Folded blocks after a change. */
export function foldsAfter(before: Tree, after: Tree, changes: readonly Change[], folded: ReadonlySet<Spot>): ReadonlySet<Spot> {
  if (!folded.size) return folded;
  return new Set([...folded].flatMap((spot) => {
    const at = atOf(spot);
    if (at.sheet !== PROGRAM) return spot;
    const id = carried(before, after, changes, at.tile);
    return id === undefined ? [] : spotOf({ sheet: PROGRAM, tile: id });
  }));
}

/** The block of a line of the program: the first one that begins on it, or else the one around it. Lines count from 1. */
export function tileOnLine(tree: Tree, line: number): string | undefined {
  let from = 0;
  for (let i = 1; i < line; i++) {
    from = tree.text.indexOf('\n', from) + 1;
    if (!from) return undefined;
  }
  const end = tree.text.indexOf('\n', from);
  const to = end < 0 ? tree.text.length : end;
  let around: Tile | undefined;
  for (const { tile } of sites(tree).values()) {
    if (tile.shape === 'value') continue;
    if (tile.from >= from && tile.from <= to) return tile.id;
    if (tile.from < from && tile.to > from && (!around || tile.from > around.from)) around = tile;
  }
  return around?.id;
}

/** Where a variable comes into the program: below the others that are there already. */
export const topPlace = (tree: Tree): Place => {
  const at = tree.top.tiles.findIndex((t) => t.shape === 'event');
  return { into: '', at: at < 0 ? tree.top.tiles.length : at };
};

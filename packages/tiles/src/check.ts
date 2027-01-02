import type { Text } from '@coff/catalog';
import { isTry } from './arms.ts';
import { can } from './classes.ts';
import { heldBy, suits } from './compose.ts';
import { sites } from './find.ts';
import { before, lineOf } from './layout.ts';
import { classOf } from './match.ts';
import { meant, named } from './names.ts';
import { READINGS } from './read.ts';
import { meaning, type Body, type Grammar, type Node } from './syntax.ts';
import type { Change, Gives, Name, Needs, Tile, Tree } from './types.ts';
import { WHY } from './why.ts';
import { worthOf } from './worth.ts';

/** Looks at the program after a step and says what the step has broken. What was already broken before is not its fault. `coming`: lines that are still to be written for a new block. */
export function harm(old: Tree, now: Tree, changes: readonly Change[], grammar: Grammar, coming?: Needs): (Text & { at?: number }) | undefined {
  if (now.trouble && !old.trouble) return WHY.brackets;

  for (const name of grammar.once) {
    const [a, b] = [old, now].map((t) => named(t.names, name).filter((n) => n.sort === 'function').length) as [number, number];
    if ((a > 0 && b < a) || b > Math.max(a, 1)) return WHY.once(name);
  }

  // Most programs have none of these faults. The old one is only looked at when there is something to compare.
  const both = <T>(look: (tree: Tree) => readonly T[]): [now: readonly T[], old: readonly T[]] => {
    const found = look(now);
    return [found, found.length ? look(old) : []];
  };

  // A name that is used where nobody knows it.
  const lost = (tree: Tree): Map<string, number[]> => {
    const out = new Map<string, number[]>();
    for (const use of READINGS.get(tree)!.uses) if ((named(old.names, use.name).length || named(now.names, use.name).length) && !meant(tree.names, use)) out.set(use.name, [...(out.get(use.name) ?? []), use.from]);
    return out;
  };
  const unknown = lost(now);
  const was = unknown.size ? lost(old) : unknown;
  const soon = new Set(coming && grammar.sets ? grammar.read([coming.top, coming.setup, coming.below].filter(Boolean).join('\n')).names.map((n) => n.name) : []);
  for (const [name, places] of unknown)
    if (places.length > (was.get(name)?.length ?? 0) && !soon.has(name)) {
      // The line that is new speaks of something that only counts elsewhere.
      const there = named(old.names, name)[0];
      const isOnlyThere = there && named(now.names, name).length > 0 && places.some((p) => isNew(changes, p));
      const at = isOnlyThere ? there.from : before(changes, places[0]!);
      return { ...WHY[isOnlyThere ? 'elsewhere' : 'needed'](name, lineOf(old.text, at)), at };
    }

  // One that is made twice in the same place. A function may be announced before it is written.
  const twice = (tree: Tree): Map<string, number> => {
    const seen = new Map<string, number>();
    for (const n of tree.names) if (!/function|interrupt/.test(n.sort)) seen.set(`${n.name} ${n.reach.to}`, (seen.get(`${n.name} ${n.reach.to}`) ?? 0) + 1);
    const out = new Map<string, number>();
    for (const [key, n] of seen) if (n > 1) out.set(key.split(' ')[0]!, (out.get(key.split(' ')[0]!) ?? 0) + n);
    return out;
  };
  // Where giving a value makes the variable, a second time only changes it.
  for (const [name, n] of grammar.sets ? [] : twice(now)) if (n > (twice(old).get(name) ?? 0)) return WHY.twice(name);

  const stray = (tree: Tree): string[] => strays(READINGS.get(tree)!.top, { loop: false, choice: false, gives: undefined, outside: !!grammar.sets, waits: !grammar.sets });
  const [b, a] = both(stray);
  if (b.length > a.length) {
    const word = b.find((w) => b.filter((x) => x === w).length > a.filter((x) => x === w).length)!;
    if (word === 'try') return WHY.tryAlone;
    if (word === 'await') return WHY.waits;
    if (/^(?:return|global|nonlocal|yield) $/.test(word)) return WHY.outside(word.trim());
    return word === 'return 0' ? WHY.novalue : word === 'return' ? WHY.someValue : WHY.loop(word);
  }

  const isMore = (count: (tree: Tree, nodes: readonly Node[]) => number): boolean => {
    const n = count(now, READINGS.get(now)!.top.nodes);
    return n > 0 && n > count(old, READINGS.get(old)!.top.nodes);
  };
  if (isMore(sameCases)) return WHY.sameCase;

  if (!grammar.sets && isMore(splinters)) return WHY.whole;

  const [asked, were] = both(lacking);
  if (asked.length > were.length) return WHY.cannot(...(asked.find((a) => !were.some((w) => w.join() === a.join())) ?? asked[0]!));

  const [odd, had] = both(misfits);
  if (odd.length > had.length) {
    const lines = had.map((t) => lineOf(old.text, t.from));
    const line = odd.map((t) => lineOf(old.text, before(changes, t.from))).find((l) => !lines.includes(l));
    return line === undefined || changes.some((c) => lineOf(old.text, c.from) === line) ? WHY.text : WHY.textAt(line);
  }
  return gone(old, now, grammar);
}

/** Did a step write this letter? */
function isNew(changes: readonly Change[], at: number): boolean {
  let moved = 0;
  return changes.some(({ from, to, insert }) => {
    const start = from + moved;
    moved += insert.length - (to - from);
    return at >= start && at < start + insert.length;
  });
}

/** What a value gives, as far as it can be told: that of its kind, or of the variable or the function that it names. */
export function givesOf(tree: Tree, tile: Tile): Gives | undefined {
  const sides = Object.values(tile.fields).flatMap((f) => (f.tile ? [f.tile] : []));
  if (tile.kind === 'math') return sides.some((s) => givesOf(tree, s) === 'text') ? 'text' : 'number';
  const gives = tree.kinds.get(tile.kind)?.gives;
  if (gives && gives !== 'any') return gives;
  const name = tile.fields.name ?? tile.fields.list;
  const known = (tile.kind === 'name' || tile.kind === 'call-value' || tile.kind === 'list-item') && name ? meant(tree.names, { name: name.text, from: name.from, to: name.to }) : undefined;
  if (!known || (tile.kind === 'name' && /list|object|function|interrupt/.test(known.sort))) return gives;
  return heldBy(known.type) ?? gives;
}

/** Texts where a number or a condition is needed. */
function misfits(tree: Tree): Tile[] {
  const out: Tile[] = [];
  for (const { tile } of sites(tree).values()) {
    const blanks = tree.kinds.get(tile.kind)?.blanks ?? {};
    for (const [name, field] of Object.entries(tile.fields)) {
      if (!field.tile || (blanks[name]?.is !== 'value' && tile.kind !== 'math')) continue;
      if ((!suits(blanks[name]!, 'text') || (tile.kind === 'math' && tile.fields.op?.text !== '+')) && givesOf(tree, field.tile) === 'text') out.push(field.tile);
    }
  }
  return out;
}

/** A library that went, or that now stands below the lines that need it. */
function gone(old: Tree, now: Tree, grammar: Grammar): Text | undefined {
  const [had, left] = [libraries(old), libraries(now)];
  const { uses } = READINGS.get(now)!;
  for (const [lib, was] of had) {
    const place = left.get(lib) ?? Infinity;
    const first = (name: string): number => READINGS.get(old)!.uses.find((u) => u.name === name)?.from ?? Infinity;
    const isLost = (name: string, at: number): boolean => {
      if (named(now.names, name).length || ![...left].every(([l, from]) => from > at || grammar.brings(l, name) !== true)) return false;
      const brings = grammar.brings(lib, name);
      // Of a library that somebody wrote, only the name tells what may be in it.
      return (brings ?? lib.replace(/^.*\//, '').replace(/\.\w+$/, '') === name) && was < first(name);
    };
    const seen = new Set<string>();
    for (const u of uses) {
      if (u.from > place || seen.has(u.name)) continue;
      seen.add(u.name);
      if (isLost(u.name, u.from)) return left.has(lib) ? WHY.above(lib, u.name) : WHY.library(lib, u.name, lineOf(now.text, u.from));
    }
  }
  return undefined;
}
/** Does a library that the program uses with all its names bring this one? */
export function broughtTo(tree: Tree, grammar: Grammar): (name: string) => boolean {
  const all = [...libraries(tree).keys()];
  return (name) => all.some((lib) => grammar.brings(lib, name) === true);
}
/** The libraries that stand in the program with all their names, and where. */
const libraries = (tree: Tree): Map<string, number> => new Map(READINGS.get(tree)!.top.nodes.flatMap((n) => (n.k === 'include' ? [[n.kids[0]!.word!, n.from] as const] : [])));

const LOOPS = new Set(['while', 'do-while', 'for', 'each']);

interface Around {
  loop: boolean;
  choice: boolean;
  /** What a function gives back, where it is written. */
  gives: string | undefined;
  /** In no function, in a language where commands may stand there. */
  outside: boolean;
  /** May it wait while other jobs go on? */
  waits: boolean;
}

/** break and continue without anything to leave, and values that nobody asked for. */
function strays(body: Body, around: Around): string[] {
  const of = (n: Node): string[] => {
    if (n.k === 'break') return around.loop || around.choice ? [] : ['break'];
    if (n.k === 'continue') return around.loop ? [] : ['continue'];
    if (around.outside && /^(?:return|global|nonlocal)$/.test(n.k)) return [`${n.k} `];
    if (!around.waits && n.kids.some((k) => has(k, 'await'))) return ['await', ...(n.body ? strays(n.body, around) : [])];
    if (around.outside && n.kids.some((k) => has(k, 'yield'))) return ['yield '];
    if (n.k === 'try' && !n.arms?.some(isTry)) return ['try', ...(n.body ? strays(n.body, around) : [])];
    if (n.k === 'return') return around.gives !== undefined && (around.gives === 'void') === n.kids.length > 0 ? [n.kids.length ? 'return 0' : 'return'] : [];
    const inner = n.k === 'function' ? { loop: false, choice: false, gives: n.kids[0]?.k === 'type' ? n.kids[0].word : undefined, outside: false, waits: around.waits || n.word === 'async' } : { ...around, loop: around.loop || LOOPS.has(n.k), choice: around.choice || n.k === 'switch' };
    return [...(n.body ? strays(n.body, inner) : []), ...(n.arms ?? []).flatMap((a) => (a.body ? strays(a.body, inner) : []))];
  };
  return body.nodes.flatMap(of);
}

/** Is there such a value in this one? A short function of its own does not count. */
const has = (n: Node, k: string): boolean => n.k === k || (n.k !== 'lambda' && n.kids.some((x) => has(x, k)));

/** Cases of one switch with the same value. */
function sameCases(tree: Tree, nodes: readonly Node[]): number {
  let n = 0;
  for (const node of nodes) {
    const arms = node.arms ?? [];
    if (node.k === 'switch') {
      const values = arms.flatMap((a) => a.kids.map((v) => worthOf(tree, v) ?? meaning(v)));
      n += values.length - new Set(values).size;
    }
    n += sameCases(tree, [...(node.body?.nodes ?? []), ...arms]);
  }
  return n;
}

/** Objects that are asked for something their class does not have. */
function lacking(tree: Tree): [name: string, method: string][] {
  if (tree.speech !== 'arduino') return [];
  const out: [string, string][] = [];
  const look = (nodes: readonly Node[]): void => {
    for (const node of nodes) {
      const [called] = node.kids;
      const [object] = called?.kids ?? [];
      if (node.k === 'call' && called!.k === 'member' && object?.k === 'name') {
        const type = meant(tree.names, { name: object.word!, from: object.from, to: object.to })?.type;
        if (type && !can(classOf(type), called!.word!)) out.push([object.word!, called!.word!]);
      }
      look(node.kids);
      if (node.body) look(node.body.nodes);
      if (node.arms) look(node.arms);
    }
  };
  look(READINGS.get(tree)!.top.nodes);
  return out;
}

/** Sums for whole numbers that are given one with a point. */
function splinters(tree: Tree, nodes: readonly Node[]): number {
  let n = 0;
  for (const node of nodes) {
    if (node.k === 'binary' && /^(?:%|&|\||\^|<<|>>)$/.test(node.word!) && node.kids.some((k) => hasPoint(tree, k))) n++;
    n += splinters(tree, [...node.kids, ...(node.body?.nodes ?? []), ...(node.arms ?? [])]);
  }
  return n;
}
/** A number with a point, as far as it can be told. */
function hasPoint(tree: Tree, node: Node): boolean {
  if (node.k === 'number') return /^[\d.]*\.[\d.]*f?$/.test(node.word!);
  if (node.k === 'name') return /^(?:const )?(?:float|double)$/.test(meant(tree.names, { name: node.word!, from: node.from, to: node.to })?.type ?? '');
  if (node.k === 'call') return /^(?:parseFloat|toFloat|toDouble|getFloat|sqrt|pow|a?(?:sin|cos|tan)|atan2|exp|log|log10|fmod)$/.test(node.kids[0]!.word ?? '');
  return (node.k === 'paren' || (node.k === 'binary' && /^[-+*/]$/.test(node.word!))) && node.kids.some((k) => hasPoint(tree, k));
}

/** Everything that means the same: a function can be announced and written later. */
export const same = (names: readonly Name[], one: Name): readonly Name[] => named(names, one.name).filter((n) => n.reach.from === one.reach.from && n.reach.to === one.reach.to);

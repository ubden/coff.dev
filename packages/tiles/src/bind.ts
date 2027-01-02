import { callOf, can, fits, isObject } from './classes.ts';
import { sites } from './find.ts';
import { grammarOf } from './grammars.ts';
import { KINDS } from './kinds.ts';
import { waysOf } from './match.ts';
import { read } from './read.ts';
import type { Blank, Kind, Shape, Speech } from './types.ts';

/** What a window needs to make the kinds for the parts on the desk: which there are for a class, and which one a command is. */

/** A kind, and the blank in it that the object stands in. */
export type Bound = readonly [kind: Kind, blank: string];

const TYPED = new Map<string, readonly Bound[]>();
/** The kinds for an object of this class. Of those that ask any object, only the questions that this class knows are left. */
export function kindsFor(type: string, speech: Speech): readonly Bound[] {
  const key = `${speech} ${type}`;
  let all = TYPED.get(key);
  if (!all) {
    // Two kinds may be the same for this class.
    const codes = new Set<string>();
    all = KINDS.flatMap((kind): Bound[] => {
      const [way] = waysOf(kind, speech);
      const name = Object.entries(kind.blanks ?? {}).find(([, b]) => isFor(b, type))?.[0];
      if (!way || !name) return [];
      const code = way.code.replaceAll(`$${name}`, '$');
      if (codes.has(code)) return [];
      // The tables are those of the Arduino libraries, and a class of Python may have the same name.
      const own = speech === 'arduino' ? forClass(kind, name, way.code, type) : kind;
      if (own) codes.add(code);
      return own ? [[own, name]] : [];
    });
    TYPED.set(key, all);
  }
  return all;
}
const isFor = (b: Blank, type: string): boolean => isObject(b) && (!b.types || b.types.includes(type));

/** `$screen.clear()` needs a class that can do that, and of `$part.$what()` some choices may be left. */
function forClass(kind: Kind, name: string, code: string, type: string): Kind | undefined {
  const [method, count] = callOf(code, name) ?? [];
  const choice = method?.startsWith('$') ? kind.blanks![method.slice(1)] : undefined;
  const blank = kind.blanks![name]!;
  if (choice?.is === 'choice') {
    const of = choice.of.filter((c) => typeof c.code === 'string' && can(type, c.code, count));
    return of.length ? { ...kind, blanks: { ...kind.blanks, [method!.slice(1)]: { ...choice, of } } } : undefined;
  }
  return blank.is === 'name' && blank.types && fits(type, code, name, kind.blanks!) ? kind : undefined;
}

/** A command as the block that it is, with what stands in its blanks. `top`: lines that make the things it speaks about. Undefined: it is several blocks, or none that says what it does. */
export function known(code: string, shape: Shape, top: string, speech: Speech): { kind: Kind; fields: Readonly<Record<string, string>> } | undefined {
  const grammar = grammarOf(speech);
  if (!grammar) return undefined;
  const [before, after] = grammar.around(code, shape);
  const tree = read(`${top}\n${before}${code}${after}`, speech);
  const from = top.length + 1 + before.length;
  for (const { tile } of sites(tree).values())
    if (tile.from === from && tile.to === from + code.length && (tile.shape === 'value') === (shape === 'value')) return { kind: tree.kinds.get(tile.kind)!, fields: Object.fromEntries(Object.entries(tile.fields).map(([name, f]) => [name, f.text])) };
  return undefined;
}

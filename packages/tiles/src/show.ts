import type { Text } from '@coff/catalog';
import { isApp } from '@coff/sketch';
import { broughtTo } from './check.ts';
import { classOfReady, isObject } from './classes.ts';
import { compose, heldBy, toldIn } from './compose.ts';
import { sites } from './find.ts';
import { forSpeech, grammarOf } from './grammars.ts';
import { kindsOf } from './kinds.ts';
import { classOf, waysOf, written } from './match.ts';
import { meant, namesAt } from './names.ts';
import { handful, MORE, namesAround, read, READINGS } from './read.ts';
import type { Blank, Group, Kind, Name, Speech, Tile, Tree } from './types.ts';

/** What a window needs to draw blocks and to offer new ones. */

/** A sentence in pieces: words, and the names of the blanks between them. */
export type Piece = { words: string } | { blank: string };

export function sentence(kind: Kind, lang: 'tr' | 'en'): Piece[] {
  return kind.say[lang].split(/(\{\w+\})/).flatMap((p): Piece[] => (/^\{\w+\}$/.test(p) ? [{ blank: p.slice(1, -1) }] : p ? [{ words: p }] : []));
}

/** What a choice is called, or what stands there when it is none of the list. */
export function choiceOf(blank: Blank, code: string, speech: Speech): Text {
  const choice = blank.is === 'choice' ? blank.of.find((c) => written(c.code, speech, 'en') === code) : undefined;
  return choice?.say ?? { tr: code, en: code };
}

/** Is there one pair of brackets around all of it? */
function isHeld(code: string): boolean {
  let deep = 0;
  for (let i = 0; i < code.length; i++) {
    if (code[i] === '(') deep++;
    else if (code[i] === ')') deep--;
    if (deep <= 0) return i > 0 && i === code.length - 1;
  }
  return false;
}

/** The block as one line of words, for people who hear the screen and for long names. */
export function spoken(tree: Tree, tile: Tile, lang: 'tr' | 'en'): string {
  const kind = tree.kinds.get(tile.kind);
  if (!kind) return tree.text.slice(tile.from, tile.to);
  return sentence(kind, lang)
    .map((p) => {
      if ('words' in p) return p.words;
      const field = tile.fields[p.blank];
      if (!field) return '';
      if (field.tile) {
        const said = spoken(tree, field.tile, lang);
        // Who hears `(a - b) / c` has to hear the brackets. On the screen there is a block around them.
        return / /.test(said) && isHeld(field.text) && !isHeld(said) ? `(${said})` : said;
      }
      if (field.list) return field.list.map((f) => (f.tile ? spoken(tree, f.tile, lang) : f.text)).join(', ');
      return choiceOf(kind.blanks![p.blank]!, field.text, tree.speech)[lang];
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The kinds that can be offered for this program, those of the desk in front. `family`: of the chip. `isHere`: does the board have this object, such as Serial1, without a line that makes it? */
export function offered(tree: Tree, family?: string, isHere: (name: string) => boolean = () => true): Kind[] {
  const { speech } = tree;
  if (!grammarOf(speech)) return [];
  // A program for ESP-IDF is the same language without the words of Arduino.
  const isIdf = speech === 'arduino' && isApp(tree.text);
  const more = MORE.get(tree)!;
  // A servo on the desk has blocks with its own name already.
  const covered = new Set(more.flatMap((k) => (k.stands ? Object.values(k.blanks ?? {}).flatMap((b) => (b.is === 'choice' ? b.of.map((c) => `${k.stands} ${written(c.code, speech, 'en')}`) : [])) : [])));
  const objects = tree.names.filter((n) => n.sort === 'object');
  const hasObject = (k: Kind): boolean => Object.values(k.blanks ?? {}).every((b) => !isObject(b) || isReady(b) || !!forSpeech(b.make, speech) || objects.some((n) => (!b.types || b.types.includes(classOf(n.type))) && !covered.has(`${k.id} ${n.name}`)));
  const own = new Set(more);
  const hasTold = (k: Kind): boolean => own.has(k) || toldIn(k, speech).every(isHere);
  // `LoRa` and `Wire` can print as well, but who looks for a second serial line does not mean them.
  const isReady = (b: Blank): boolean => b.is === 'name' && !!b.ready?.some((name) => isHere(name) && classOfReady(name) === classOfReady(b.ready![0]!));
  return [...more, ...kindsOf(speech)].filter((k) => k.offer !== 'never' && hasObject(k) && hasTold(k) && (k.id === 'note' || k.melts || waysOf(k, speech).length > 0) && (!k.chips || !family || k.chips.includes(family)) && !(isIdf && isArduino(k)));
}
const ARDUINO: readonly Group[] = ['events', 'parts', 'pins', 'time', 'serial'];
const isArduino = (kind: Kind): boolean => ARDUINO.includes(kind.group) || (kind.group !== 'functions' && waysOf(kind, 'arduino').some((w) => /\w\(/.test(w.code)));

/** The names for the list of a blank `is: 'name'`, the nearest first: only those that fit it at this letter of the program. */
export function namesFor(tree: Tree, blank: Blank, at: number): string[] {
  if (blank.is !== 'name') return [];
  const { types } = blank;
  // A function is hardly ever a value itself. Its name is offered where one stands already.
  const isOdd = (n: Name): boolean => blank.of.includes('variable') && /^(?:function|interrupt)$/.test(n.sort);
  const now = READINGS.get(tree)!.uses.find((u) => u.from === at + /^(?:& *)?/.exec(tree.text.slice(at, at + 9))![0].length);
  const there = now && meant(tree.names, now);
  const fits = namesAt(tree, at, types ? ['object'] : blank.of).filter((n) => !isOdd(n) || (there && isOdd(there))).filter((n) => (types ? types.includes(classOf(n.type)) : !(blank.changes && (n.fixed || n.sort === 'constant')) && (!blank.holds || heldBy(n.type) === blank.holds || !heldBy(n.type)) && (blank.like?.test(n.type) ?? true) && (blank.takes === undefined || n.takes?.length === blank.takes)));
  return [...fits.map((n) => n.name), ...(blank.ready ?? [])];
}

/** A kind for a part is read with those of its own part alone: two parts that are not in the program yet may want the same name for themselves. */
const OWN = new WeakMap<readonly Kind[], Map<string, Kind[]>>();
const partOf = ({ id }: Kind): string => id.slice(0, id.lastIndexOf(':'));
function ofPart(more: readonly Kind[], kind: Kind): readonly Kind[] {
  let parts = OWN.get(more);
  if (!parts) {
    OWN.set(more, (parts = new Map()));
    for (const k of more) parts.set(partOf(k), [...(parts.get(partOf(k)) ?? []), k]);
  }
  return parts.get(partOf(kind))!;
}

/** A new block of a kind as it would stand in this program, to show it in the drawer. It has a tree of its own, which is only looked at. `fields`: what is in its blanks already. */
export function sample(tree: Tree, kind: Kind, lang: 'tr' | 'en', fields: Readonly<Record<string, string>> = {}): { tree: Tree; tile: Tile } | undefined {
  const grammar = grammarOf(tree.speech);
  if (!grammar) return undefined;
  const made = compose(kind, fields, { speech: tree.speech, lang, grammar, names: namesAt(tree, tree.text.length), isTaken: (name) => tree.names.some((n) => n.name === name) || READINGS.get(tree)!.uses.some((u) => u.name === name), isBrought: broughtTo(tree, grammar) });
  if ('why' in made) return undefined;
  const [front, after] = grammar.around(made.code, kind.shape);
  // The thing that it works with comes along, or nobody would know what it is.
  const before = made.makes.length ? `${made.makes.join('\n')}\n${front}` : front;
  const more = MORE.get(tree)!;
  const own = read(before + made.code + after, tree.speech, more.includes(kind) ? ofPart(more, kind) : more, namesAround(tree));
  const [from, to] = [before.length, before.length + made.code.length];
  // A value that melts has one block that it is made of.
  if (!kind.melts || kind.shape === 'value') for (const { tile } of sites(own).values()) if (tile.from === from && tile.to === to && (tile.shape === 'value') === (kind.shape === 'value')) return { tree: own, tile };
  const several = handful(own, kind, from, to);
  return several && { tree: own, tile: several };
}

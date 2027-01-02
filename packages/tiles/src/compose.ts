import { callOf, can, classOfReady, fits, headerOf, isObject } from './classes.ts';
import type { Text } from '@coff/catalog';
import { forSpeech } from './grammars.ts';
import { classOf, waysOf, written } from './match.ts';
import { fresh } from './names.ts';
import { meaning, type Grammar } from './syntax.ts';
import type { Blank, Gives, Kind, Name, Needs, Shape, Speech } from './types.ts';
import { WHY } from './why.ts';

/** Writes the program of a new block. */

export interface Setting {
  speech: Speech;
  lang: 'tr' | 'en';
  grammar: Grammar;
  /** Names that are known where the block goes, the nearest first. */
  names: readonly Name[];
  /** Is this name used anywhere? */
  isTaken: (name: string) => boolean;
  /** Does a library that the program uses bring this name? */
  isBrought?: (name: string) => boolean;
}

export interface Made {
  code: string;
  /** Lines that have to be added elsewhere because the block uses a name that was not there. */
  makes: string[];
  needs?: Needs;
}

const HOLE = /\$\$?([A-Za-z_]\w*)/g;

/** Would this value mean something else without brackets? `with`: puts a text into its place. */
export function bracketed(grammar: Grammar, value: string, put: (value: string) => string, mean: (code: string) => string | undefined): string {
  const held = `(${value})`;
  const node = grammar.value(value);
  if (!node || ['name', 'number', 'text', 'letter', 'call', 'items', 'paren'].includes(node.k)) return value;
  const wanted = mean(put(held));
  return wanted === undefined || mean(put(value)) === wanted ? value : held;
}

/** The code of a block with everything filled in. */
export function fill(grammar: Grammar, code: string, shape: Shape, values: Readonly<Record<string, string>>, blanks: Kind['blanks']): string {
  const ready: Record<string, string> = { ...values };
  const put = (over: Record<string, string>): string => code.replace(HOLE, (all, name: string) => over[name] ?? all);
  const mean = (text: string): string | undefined => {
    try {
      return grammar.pattern(text, shape).map(meaning).join(';');
    } catch {
      return undefined;
    }
  };
  for (const name of Object.keys(ready)) if (blanks?.[name]?.is === 'value') ready[name] = bracketed(grammar, ready[name]!, (v) => put({ ...ready, [name]: v }), mean);
  return put(ready);
}

/** The lines in the mouth of a new block. */
export function open(grammar: Grammar, code: string, inner: string): string {
  const at = code.indexOf('...');
  if (at < 0) return code;
  const lines = inner || grammar.idle;
  const before = code.slice(0, at);
  // `{ ... }` on one line becomes three.
  if (!/\n *$/.test(before)) return `${before.trimEnd()}\n${lines ? `${pushed(lines, '  ')}\n` : ''}${code.slice(at + 3).trimStart()}`;
  const indent = /\n( *)$/.exec(before)![1]!;
  return lines ? before + lines.replace(/\n(?=.)/g, `\n${indent}`) + code.slice(at + 3) : before.trimEnd() + code.slice(at + 3);
}
const pushed = (lines: string, by: string): string => lines.replace(/^(?=.)/gm, by);

/** What a variable of this type holds. */
export const heldBy = (type: string): Gives | undefined => (/^(?:String|char ?\*|str)$/.test(type) ? 'text' : /^bool/.test(type) ? 'truth' : /^(?:int|long|float|double|byte|short|unsigned.*|u?int\d+_t)$/.test(type) ? 'number' : undefined);

/** What a function is called with at first. Undefined: it wants something that only the program can have, such as a list. */
function start(type: string, speech: Speech): string | undefined {
  const plain = type.replace(/^const |\s*&$/g, '');
  const gives = heldBy(plain);
  if (plain && !gives) return undefined;
  return gives === 'text' ? '""' : gives === 'truth' ? (speech === 'arduino' ? 'false' : 'False') : '0';
}

/** The name that a new block takes: the nearest one of the sort that fits best. The other sorts only count when no new one can be made. Of the objects that are simply there, the one that the program works with already. */
function choose(blank: Blank & { is: 'name' }, { names, grammar, speech, isTaken }: Setting, isPointer: boolean): string | undefined {
  if (blank.types) return names.find((n) => n.sort === 'object' && n.type.includes('*') === isPointer && blank.types!.includes(classOf(n.type)))?.name ?? blank.ready?.find((n) => isTaken(n) && classOfReady(n) === classOfReady(blank.ready![0]!)) ?? blank.ready?.[0];
  for (const sort of forSpeech(blank.make, speech) ? blank.of.slice(0, 1) : blank.of) {
    const name = names.find((n) => n.sort === sort && !grammar.once.includes(n.name) && (!blank.holds || heldBy(n.type) === blank.holds) && (blank.like?.test(n.type) ?? true) && !(blank.changes && n.fixed) && (blank.takes === undefined ? !n.takes?.some((t) => start(t, speech) === undefined) : n.takes?.length === blank.takes));
    if (name) return name.name;
  }
  return undefined;
}

export function compose(kind: Kind, given: Readonly<Record<string, string>>, setting: Setting): Made | { why: Text } {
  const { speech, lang, grammar } = setting;
  const makes: string[] = [];
  const values: Record<string, string> = {};
  const taken = new Set<string>();
  const isTaken = (name: string): boolean => taken.has(name) || !grammar.isName(name) || setting.isTaken(name);
  const all = waysOf(kind, speech);
  // Of several words and ways an object gets the first one that its class has.
  const classes = (): [blank: string, type: string][] =>
    speech !== 'arduino' ? [] : Object.entries(kind.blanks ?? {}).flatMap(([id, b]) => (isObject(b) ? setting.names.filter((n) => n.name === values[id]?.replace(/\[.*/, '')).slice(0, 1).map((n): [string, string] => [id, classOf(n.type)]) : []));
  const hasWord = (id: string, word: string): boolean =>
    classes().every(([object, type]) => {
      const [method, count] = callOf(all[0]?.code ?? '', object) ?? [];
      return method !== `$${id}` || can(type, word, count);
    });
  for (const [id, blank] of Object.entries(kind.blanks ?? {})) {
    let value = given[id];
    if (blank.is === 'name') {
      value ??= choose(blank, setting, waysOf(kind, speech).some((w) => w.code.includes(`$${id}->`)));
      if (isObject(blank) && value === undefined && !forSpeech(blank.make, speech)) return { why: WHY.noObject(blank.types?.[0]) };
      const known = setting.names.find((n) => n.name === value);
      if (blank.changes && (known?.fixed || known?.sort === 'constant')) return { why: WHY.fixed(known.name) };
      if (value === undefined || (blank.make && !setting.isTaken(value))) {
        value ??= fresh(isTaken, written(blank.first ?? 'x', speech, lang));
        const make = forSpeech(blank.make, speech);
        if (make) makes.push(make.replace(/\$name/g, value));
        taken.add(value);
      }
    } else if (blank.is === 'new') {
      if (value !== undefined && !grammar.isName(value)) return { why: WHY.name(value, !!grammar.sets) };
      value ??= fresh(isTaken, written(blank.first, speech, lang));
      taken.add(value);
    } else if (blank.is === 'choice') value ??= written((blank.of.find((c) => hasWord(id, written(c.code, speech, lang))) ?? blank.of[0])?.code ?? '', speech, lang);
    else if (blank.is === 'values') value ??= blank.first ? written(blank.first, speech, lang) : '';
    else value ??= written(blank.first, speech, lang);
    if (blank.is === 'value' && !grammar.value(value)) return { why: blank.of === 'number' ? WHY.number : WHY.brackets };
    values[id] = value;
  }
  // A function gets as many values as it wants.
  const called = values.name !== undefined && kind.blanks?.name?.is === 'name' ? setting.names.find((n) => n.name === values.name) : undefined;
  if (called?.takes && values.with === '' && given.with === undefined) values.with = called.takes.map((t) => start(t, speech) ?? '0').join(', ');

  if (kind.id === 'note') return { code: grammar.spelled('note', values.words!) ?? values.words!, makes };
  const isKnown = (name: string): boolean => setting.names.some((n) => n.name === name) || !!setting.isBrought?.(name);
  const plain = all.filter((w) => !Object.keys(w.with ?? {}).length);
  // `1 < x < 5` has a way for each pair of signs and none for all of them.
  const ways = plain.length ? plain : all.filter((w) => Object.entries(w.with!).every(([name, word]) => values[name] === word));
  // `sleep(1)` and `time.sleep(1)` are the same. The one counts that the program can use as it is.
  const way = ways.find((w) => (grammar.sets ? rootsOf(w.code).some(isKnown) : classes().every(([object, type]) => fits(type, w.code, object, kind.blanks!)))) ?? ways[0];
  const pattern = way?.code ?? (kind.blanks?.code ? '$code' : undefined);
  if (pattern === undefined) return { why: WHY.language };
  if (pattern === '$code' && !values.code?.trim()) return { why: WHY.noCode };
  const needs = needsWith(kind, speech, values, setting.isBrought);
  const code = open(grammar, fill(grammar, pattern, kind.shape, values, kind.blanks), forSpeech(kind.starts, speech) ?? '');
  return { code, makes, ...(needs && { needs: grammar.sets ? only(needs, [code, ...makes], isKnown, grammar) : needs }) };
}

/** Names that stand alone or in front of a dot: `time` and `x` of `time.sleep(x)`. */
const rootsOf = (code: string): string[] => [...code.matchAll(/(?<![\w$.])[A-Za-z_]\w*/g)].map((m) => m[0]);
/** A library is only brought in for a name that is used, and that the program does not know yet. */
function only(needs: Needs, codes: readonly string[], isKnown: (name: string) => boolean, grammar: Grammar): Needs {
  const roots = [...new Set([...codes, needs.top ?? '', needs.setup ?? '', needs.below ?? ''].flatMap(rootsOf))].filter((name) => !isKnown(name));
  const brings = (include: string): boolean => {
    const [, lib, name] = /^(?:(.*)\.)?(.*?)(?: as \w+)?$/.exec(include)!;
    const as = / as (\w+)$/.exec(include)?.[1];
    return name === '*' ? roots.some((r) => grammar.brings(lib!, r) === true) : roots.includes(as ?? name!);
  };
  const include = needs.include?.filter(brings);
  const { include: _, ...rest } = needs;
  return { ...rest, ...(include?.length && { include }) };
}

/** What the code of a block names itself: `WiFi` of `WiFi.begin($net)`, and the module `network` in Python. */
export const toldIn = (kind: Kind, speech: Speech): string[] => [...(waysOf(kind, speech)[0]?.code ?? '').matchAll(/(?<![\w$.:>"])[A-Za-z]\w+(?=\.|::)/g)].flatMap(([name]) => ((speech === 'arduino' ? headerOf(name) : name === 'network') ? [name] : []));

/** An object that is simply there comes with its library: the one in a blank, or the one that the code of the block names, such as `WiFi`. */
function broughtBy(kind: Kind, speech: Speech, values: Readonly<Record<string, string>>, isBrought?: (name: string) => boolean): Needs | undefined {
  if (speech !== 'arduino') return undefined;
  const ready = Object.entries(kind.blanks ?? {}).flatMap(([name, b]) => (b.is === 'name' && b.ready?.includes(values[name] ?? '') ? [values[name]!] : []));
  const include = [...new Set([...ready, ...toldIn(kind, speech)].flatMap((name) => (isBrought?.(name) ? [] : (headerOf(name) ?? []))))];
  return include.length ? { include } : undefined;
}

/** What a block needs elsewhere in the program, with its own names in it. */
export function needsWith(kind: Kind, speech: Speech, values: Readonly<Record<string, string>>, isBrought?: (name: string) => boolean): Needs | undefined {
  const needs = forSpeech(kind.needs, speech) ?? broughtBy(kind, speech, values, isBrought);
  if (!needs) return undefined;
  const put = (code: string): string => code.replace(HOLE, (all, name: string) => values[name] ?? all);
  return { ...needs, ...(needs.include && { include: needs.include.map(put) }), ...(needs.top && { top: put(needs.top) }), ...(needs.setup && { setup: put(needs.setup) }), ...(needs.below && { below: put(needs.below) }) };
}

/** Does a value of this sort fit into this blank? Only what can never work is refused. */
export const suits = (blank: Blank, gives: Gives | undefined): boolean => blank.is !== 'value' || gives !== 'text' || blank.of === 'any' || blank.of === 'text';

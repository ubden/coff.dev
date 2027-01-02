import type { Blank, Gives, Group, Kind, Needs, Speech, Way } from '../types.ts';

/** Short words for the kinds that only Python has. A list of a hundred of them can then be read like a table. */

/** Which programs know a block: all of them, MicroPython alone, MicroPython and the micro:bit, and so on. */
type Where = 'all' | 'machine' | 'small' | 'large' | 'microbit' | 'pi';
const NOT: Readonly<Record<Where, readonly Speech[]>> = { all: [], machine: ['microbit', 'pi'], small: ['pi'], large: ['microbit'], microbit: [], pi: [] };

function spread<T>(where: Where, it: T, none: T): Partial<Record<Speech, T>> {
  if (where === 'microbit' || where === 'pi') return { [where]: it };
  return { python: it, ...Object.fromEntries(NOT[where].map((s) => [s, none])) };
}

interface Rest {
  gives?: Gives;
  offer?: 'more' | 'never';
  /** Where the words come from: `time.sleep_ms` is `from time import sleep_ms`. Nothing that the program knows already is taken again. */
  from?: string | readonly string[];
  needs?: Needs;
  chips?: readonly string[];
  starts?: string;
}
type Row = [id: string, code: string | readonly Way[], tr: string, en: string, blanks?: Readonly<Record<string, Blank>> | undefined, rest?: Rest];

function table(shape: 'line' | 'value' | 'arm' | 'event', group: Group, where: Where, rows: readonly Row[]): Kind[] {
  return rows.map(([id, code, tr, en, blanks, rest = {}]) => {
    const way = typeof code === 'string' ? code : code[0]!;
    const { from, starts, needs, ...other } = rest;
    const include = [...(where === 'microbit' ? ['microbit.*'] : []), ...(typeof from === 'string' ? [from] : (from ?? []))];
    const wants: Needs | undefined = include.length || needs ? { ...(include.length && { include }), ...needs } : undefined;
    const isMouth = shape === 'line' && (typeof way === 'string' ? way : way.code).includes('...');
    return { id, group, shape: isMouth ? 'mouth' : shape, say: { tr, en }, ...(blanks && { blanks }), code: spread<string | readonly Way[]>(where, code, []), ...(wants && { needs: spread<Needs>(where, wants, {}) }), ...(starts && { starts: { python: starts } }), ...other };
  });
}
/** Commands, and with `...` in them those that hold others. */
export const lines = (group: Group, where: Where, rows: readonly Row[]): Kind[] => table('line', group, where, rows);
export const values = (group: Group, where: Where, rows: readonly Row[]): Kind[] => table('value', group, where, rows);
export const arms = (group: Group, where: Where, rows: readonly Row[]): Kind[] => table('arm', group, where, rows);
/** What stands alone on the desk. */
export const events = (group: Group, where: Where, rows: readonly Row[]): Kind[] => table('event', group, where, rows);

/** The name that a block gives to a part. */
export const own = (tr: string, en = tr): Blank => ({ is: 'new', first: { tr, en } });
/** An object of one of these classes, or one out of a list of them. */
export const one = (...types: string[]): Blank => ({ is: 'name', of: ['object'], types });
/** A function that is called later. `takes`: what it is given. */
export const job = (tr: string, en: string, takes = ''): Blank => ({ is: 'name', of: ['interrupt', 'function'], first: { tr, en }, make: { python: `def $name(${takes}):\n  pass` } });
export const code: Blank = { is: 'typed', as: 'code', first: '' };
export const text: Blank = { is: 'typed', as: 'text', first: { tr: '"Merhaba"', en: '"Hello"' } };
export const truth: Blank = { is: 'value', of: 'truth', first: 'True' };
export const several = (first = ''): Blank => ({ is: 'values', ...(first && { first }) });
/** On and off, in the words of the pins. */
export const LEVEL: Blank = {
  is: 'choice',
  of: [
    { code: '1', also: ['True'], say: { tr: 'açık (HIGH)', en: 'on (HIGH)' } },
    { code: '0', also: ['False'], say: { tr: 'kapalı (LOW)', en: 'off (LOW)' } },
  ],
};

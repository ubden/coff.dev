import { fitting } from './classes.ts';
import type { Blank, Can, Choice, Group, Kind, Way, Written } from './types.ts';

/** Short words for kinds that are a single call. A list of a hundred of them can then be read like a table. */

export const pin = (can: Can = 'digital'): Blank => ({ is: 'value', of: 'any', pin: can, first: can === 'analog' ? 'A0' : can === 'interrupt' ? '2' : '13' });
export const number = (first: string): Blank => ({ is: 'value', of: 'number', first });
export const any = (first: Written): Blank => ({ is: 'value', of: 'any', first });
export const words = (tr: string, en: string): Blank => ({ is: 'value', of: 'text', first: { tr: `"${tr}"`, en: `"${en}"` } });
/** What a print writes: a text in a new block, and a number just as well. */
export const printed = (tr: string, en: string): Blank => ({ is: 'value', of: 'any', first: { tr: `"${tr}"`, en: `"${en}"` } });
/** `MSBFIRST: büyük bit önce | large bit first`: the code, and what it is called. */
export const choices = (...list: string[]): Choice[] =>
  list.map((line) => {
    const [, code, tr, en] = /^(.*?): (.*) \| (.*)$/.exec(line)!;
    return { code: code!, say: { tr: tr!, en: en! } };
  });
export const pick = (...list: string[]): Blank => ({ is: 'choice', of: choices(...list) });
export const pickOr = (...list: string[]): Blank => ({ is: 'choice', of: choices(...list), open: true });

type Rest = Pick<Kind, 'gives' | 'offer' | 'chips' | 'needs'>;
type Row = [id: string, code: string | readonly Way[], tr: string, en: string, blanks?: Readonly<Record<string, Blank>> | undefined, rest?: Rest];

/** Each row is a kind. What ends with a semicolon is a command, `...` stands for the lines in it, and the rest are values. */
export const table = (group: Group, rows: readonly Row[]): Kind[] =>
  rows.map(([id, code, tr, en, blanks, rest]) => {
    const codes = (typeof code === 'string' ? [code] : code).map((w) => (typeof w === 'string' ? w : w.code));
    const first = codes[0]!;
    return { id, group, shape: first.includes('...') ? 'mouth' : first.endsWith(';') ? 'line' : 'value', say: { tr, en }, ...(blanks && { blanks: fitting(blanks, codes) }), code: { arduino: code }, ...rest };
  });
export const more = { offer: 'more' } as const;
export const never = { offer: 'never' } as const;

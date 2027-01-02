/** How a board is set before a program goes onto it, by the name of the option. What they mean is up to the board. */
export type Options = Record<string, string>;

const MOST = 24;
const WORD = /^[\w.-]{1,40}$/;

/** Reads options from a project. What no board can mean is left out, and the board is then as usual. */
export function readOptions(raw: unknown): Options {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('structure');
  return Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => WORD.test(e[0]) && typeof e[1] === 'string' && WORD.test(e[1])).slice(0, MOST));
}

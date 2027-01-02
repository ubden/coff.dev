import { misspelled } from '@coff/sketch';
import type { Grammar, Node, Reading } from '../syntax.ts';
import type { Shape, Typed } from '../types.ts';
import { broughtBy } from './modules.ts';
import { pythonNames } from './names.ts';
import { KEPT, Reader, readOrNot } from './reader.ts';
import { wordsOf } from './words.ts';

/** Python: MicroPython, the Python of a micro:bit and Python 3 are written the same way. */

function read(text: string): Reading {
  const all = wordsOf(text);
  const top = new Reader(text, all).program();
  return {
    top,
    notes: all.notes,
    ...pythonNames(text, top, all),
    solid: all.words.filter((w) => w.kind === 'text' && w.text.includes('\n')).map(({ from, to }) => ({ from, to })),
    ...(all.trouble && { trouble: all.trouble }),
  };
}

function value(code: string, blanks = false): Node | undefined {
  const all = wordsOf(code, blanks);
  return all.trouble ? undefined : readOrNot(() => new Reader(code, all, blanks).whole());
}

function around(code: string, shape: Shape): readonly [string, string] {
  if (shape === 'value') return ['_(', ')'];
  if (shape !== 'arm') return ['', ''];
  return [/^(?:else|elif)\b/.test(code) ? 'if True:\n    pass\n' : 'try:\n    pass\n', ''];
}

/** What only stands inside of brackets: `freq=50`, `*list`, `x for x in list`, and `"a": 1`. */
function part(code: string): Node | undefined {
  const isPair = /^\$\w+: /.test(code);
  if (!isPair && !/^(?:\$\w+=|\*)|^\$\w+ for /.test(code)) return undefined;
  return value(isPair ? `{${code}}` : `_(${code})`, true)?.kids[isPair ? 0 : 1];
}

function pattern(code: string, shape: Shape): readonly Node[] {
  if (shape === 'value') {
    const node = part(code) ?? value(code, true);
    if (!node) throw new Error(`No value: ${code}`);
    return [node];
  }
  const whole = around(code, shape).join(code);
  const { nodes } = new Reader(whole, wordsOf(whole, true), true).program();
  return shape === 'arm' ? (nodes[0]?.arms ?? []) : nodes;
}

/** As it is written in the program, so that `\n` can be seen and nothing is lost. Only quotes need no backslash. */
function shown(as: Typed, code: string): string | undefined {
  if (as === 'text') return /^(["'])[\s\S]*\1$/.test(code) ? code.slice(1, -1).replace(/\\(["'])/g, '$1') : undefined;
  if (as === 'letter') return undefined;
  if (as === 'note') return code.split('\n').map((l) => l.replace(/^\s*#+ ?/, '')).join('\n').trimEnd();
  return code;
}

/** `was`: what stood there before. A text keeps its quotes, as long as they fit. */
function spelled(as: Typed, typed: string, was?: string): string | undefined {
  if (as === 'number') {
    // A comma is what a number has in Turkish.
    const code = typed.trim().replace(/^([+-]?\d+),(\d+)$/, '$1.$2').replace(/^\+/, '');
    return value(code)?.k === 'number' ? code : undefined;
  }
  if (as === 'text') {
    const [mine, other] = was?.[0] === "'" ? ["'", '"'] : ['"', "'"];
    const quote = typed.includes(mine!) && !typed.includes(other!) ? other! : mine!;
    return quote + typed.replace(/\\[\s\S]|["'\\\n]/g, (m) => (m === quote ? `\\${m}` : m === '\\' ? '\\\\' : m === '\n' ? '\\n' : m)) + quote;
  }
  if (as === 'note') return typed.trimEnd().split('\n').map((l) => `# ${l}`.trimEnd()).join('\n');
  return as === 'letter' ? undefined : typed;
}

/** A block that stood in front of others on its line keeps its semicolon, and the head of a block its colon. */
function mend(code: string, was = ''): string {
  const done = code.trimEnd();
  const end = /[;:]$/.exec(was.trimEnd())?.[0];
  return end && !/[;:]$/.test(done) ? done + end : done;
}

export const PYTHON: Grammar = {
  read,
  pattern,
  value,
  shown,
  spelled,
  atTop: (n) => !/^(?:return|global|nonlocal)$/.test(n.k),
  // `from microbit import *` only works outside.
  inside: (n) => n.k !== 'include',
  isName: (word) => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(word) && !KEPT.has(word),
  around,
  mend,
  wrong: (text, speech) => misspelled(text, speech === 'pi' ? 'linux' : speech === 'microbit' ? 'microbit' : 'rp2040'),
  once: [],
  calledEarly: false,
  sets: true,
  brings: broughtBy,
  asText: (code) => `str(${code})`,
  idle: 'pass',
  step: '    ',
};

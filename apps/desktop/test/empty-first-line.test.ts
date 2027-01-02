import { expect, it } from 'vitest';
import { startOfLine } from '../src/code/cm-edit.ts';
import { tab } from '../src/code/cm-strokes.ts';
import { whereIs } from '../src/program.ts';

/** A program may begin with an empty line, and the cursor may stand in it. */

it('begins at 0', () => {
  expect(['\nab\n', '\n', '', 'ab'].map((text) => startOfLine(text, 0))).toEqual([0, 0, 0, 0]);
  expect(startOfLine('\nab\n', 1)).toBe(1);
  expect(startOfLine('\nab\n', 3)).toBe(1);
});

it('gets four spaces with Tab, like every line', () => {
  expect(tab('\nx = 1\n', 0, true)).toBe('    ');
});

it('has no word in it', () => {
  const code = '\nvoid go() {}\nvoid loop() { go(); }\n';
  expect(whereIs(code, 0, undefined, code, {}, false)).toBeUndefined();
  expect(whereIs(code, code.indexOf('go();'), undefined, code, {}, false)?.at).toBe(code.indexOf('go()'));
});

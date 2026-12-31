import { indentAfter, indentOfPartner } from '../writing.ts';
import { startOfLine } from './cm-edit.ts';
import type { Change } from './types.ts';

/** What some keys do to a program. Everything a person would otherwise have to count: spaces and brackets. */

export interface Stroke {
  change: Change;
  /** Where the cursor stands afterwards, counted in the new text. */
  cursor: number;
}

const stroke = (from: number, to: number, insert: string, cursor = from + insert.length): Stroke => ({ change: { from, to, insert }, cursor });

/** Enter: the new line begins where its block begins. */
export function enter(source: string, from: number, to: number, python: boolean): Stroke {
  const line = source.slice(startOfLine(source, from), from);
  if (python) return stroke(from, to, `\n${indentAfter(line)}`);
  const indent = /^[ \t]*/.exec(line)![0];
  const opens = /\{\s*(?:\/\/.*)?$/.test(line);
  const closes = opens && source[to] === '}';
  return stroke(from, to, `\n${indent}${opens ? '  ' : ''}${closes ? `\n${indent}` : ''}`, from + 1 + indent.length + (opens ? 2 : 0));
}

/** How many spaces the Tab key writes. */
export const tab = (source: string, at: number, python: boolean): string => (python ? ' '.repeat(4 - ((at - startOfLine(source, at)) % 4)) : '  ');

/** A closing brace at the start of a line belongs below the line that opened it. */
export function brace(source: string, at: number): Stroke | undefined {
  const from = startOfLine(source, at);
  return at - from >= 2 && /^\s+$/.test(source.slice(from, at)) ? stroke(at - 2, at, '}') : undefined;
}

/** `else:` goes below its `if` as soon as the colon says that it is one. */
export function colon(source: string, at: number): Stroke | undefined {
  const from = startOfLine(source, at);
  const line = source.slice(from, at);
  const indent = indentOfPartner(source.slice(0, from), line);
  return indent === undefined ? undefined : stroke(from, at, `${indent}${line.trimStart()}:`);
}

/** Backspace in front of a line of Python goes back by one step. */
export function back(source: string, at: number): Stroke | undefined {
  const spaces = /^( +)$/.exec(source.slice(startOfLine(source, at), at))?.[1]?.length;
  return spaces ? stroke(at - (spaces % 4 || 4), at, '') : undefined;
}

/** A semicolon that the editor wrote already is not written twice. */
export const semicolon = (source: string, at: number): boolean => source[at] === ';' && source[at - 1] === ')' && /^;[ \t]*(?:\n|$)/.test(source.slice(at));

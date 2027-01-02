import type { Text } from '@coff/catalog';
import type { Mouth, Name, Shape, Span, Speech, Typed } from './types.ts';

/** What every language reads its programs into, before anybody asks which blocks they are. It says nothing about the language: `a + b` is the same node in all of them. */
export interface Node extends Span {
  /** What it is. `raw`: nobody understands it. */
  k: string;
  /** What tells it from others of its sort: a name, a sign, a number as it is written. */
  word?: string;
  /** Where the word stands, when that is not the whole node. */
  at?: Span;
  kids: readonly Node[];
  body?: Body;
  arms?: readonly Node[];
}

export interface Body extends Omit<Mouth, 'tiles'> {
  nodes: readonly Node[];
}

/** A place where a name is used, or made. */
export interface Use extends Span {
  name: string;
}

export interface Reading {
  top: Body;
  /** All comments, in the order of the text. */
  notes: readonly Span[];
  names: readonly Name[];
  uses: readonly Use[];
  /** Texts that go over several lines. Their letters are never pushed in or out. */
  solid: readonly Span[];
  trouble?: Span;
}

/** All that has to be known about a language. */
export interface Grammar {
  /** Never fails: what it does not understand is a raw node. */
  read(text: string): Reading;
  /** What has to stand in front of and behind a piece of program so that it can be read on its own: an else needs its if. */
  around(code: string, shape: Shape): readonly [string, string];
  /** A piece of program as it stands in a kind of block: `$ms` is a blank, `...` are the lines of its mouth. More than one node when it has several commands. */
  pattern(code: string, shape: Shape): readonly Node[];
  /** One value and nothing else. */
  value(code: string): Node | undefined;
  /** What a person reads and types for a number, a text, a letter or a comment that is written in the program, and the other way round. Undefined: it is none. */
  shown(as: Typed, code: string): string | undefined;
  /** `was`: what stood there before, which may have quotes of another kind. */
  spelled(as: Typed, words: string, was?: string): string | undefined;
  /** A comment that may stand in the middle of a line. Left out: the language has none. */
  aside?(words: string): string;
  /** May this stand at the top of the program? */
  atTop(node: Node): boolean;
  /** May it stand between other commands? */
  inside(node: Node): boolean;
  /** Is this a name that somebody may choose? */
  isName(word: string): boolean;
  /** Names of functions that a program cannot do without and has only once. */
  once: readonly string[];
  /** A function may be used above the place where it is written. */
  calledEarly: boolean;
  /** A variable is made by giving it a value, and a second line of this kind makes no second one. A function that writes into one of the program has to say so. */
  sets?: true;
  /** Does this library bring this name? Undefined: nobody here knows the library. */
  brings(lib: string, name: string): boolean | undefined;
  /** What a person forgets at the end of a line. `was`: what stood there before. */
  mend(code: string, was?: string): string;
  /** What is wrong with the way this is written, in the words of the simulator. Left out: only brackets are looked at. */
  wrong?(text: string, speech: Speech): Text | undefined;
  /** Writes a number as a text, for a place that takes nothing but texts. Left out: how that goes depends on the library. */
  asText?(code: string): string;
  /** What stands in a mouth without lines, when it must not be empty. */
  idle: string;
  /** How far lines are pushed in where the program does not show it. */
  step: string;
}

/** Without the brackets around it. */
export function bare(node: Node): Node {
  let n = node;
  while (n.k === 'paren') n = n.kids[0]!;
  return n;
}

/** What the program means, without spaces, comments and needless brackets: two nodes that say the same are the same. */
export function meaning(node: Node): string {
  const n = bare(node);
  const inner = [...n.kids.map(meaning), ...(n.body ? [`{${n.body.nodes.map(meaning).join(';')}}`] : []), ...(n.arms ?? []).map(meaning)];
  return `${n.k}${n.word === undefined ? '' : `:${n.word}`}${inner.length ? `(${inner.join(',')})` : ''}`;
}

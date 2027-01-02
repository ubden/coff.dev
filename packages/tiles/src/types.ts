import type { Text } from '@coff/catalog';

/** What a program looks like as blocks, and how a kind of block is described. Everybody who works with blocks agrees on this file. */

/** How a program is written. The last two are `python` with other words: what a kind has for `python` counts for them too, unless it has something of its own. */
export type Speech = 'arduino' | 'python' | 'microbit' | 'pi';

/** Letters of the program, counted from its start. `to` is the first one behind. */
export interface Span {
  from: number;
  to: number;
}

// ---- The tree: a program that was read

/** `event`: stands at the top of the program and has lines in its mouth, such as setup() or a function. `line`: a command. `mouth`: a command with lines in it. `arm`: a further mouth of the command above it, such as else. `value`: stands in a field of another block. */
export type Shape = 'event' | 'line' | 'mouth' | 'arm' | 'value';

/** A block. Its letters stay in the program, this only says where they are. */
export interface Tile extends Span {
  /** Its way through the tree. It stays the same as long as nothing in front of it changes. */
  id: string;
  /** The kind it is of, see `Tree.kinds`. */
  kind: string;
  shape: Shape;
  /** What stands in the blanks of its sentence. */
  fields: Readonly<Record<string, Field>>;
  /** The lines in it. */
  mouth?: Mouth;
  /** else if, else, and the cases of a switch. */
  arms?: readonly Tile[];
  /** Comments that belong to it and go where it goes. */
  notes?: readonly Note[];
  /** Its letters with those of its comments. */
  outer: Span;
}

export interface Field extends Span {
  /** As it stands in the program. In a blank that is typed (`is: 'typed'`) it is what a person reads: without quotes. */
  text: string;
  /** The block that stands in it, in a blank for values. */
  tile?: Tile;
  /** Any number of values, one behind the other. Each of them is the field `name.0`, `name.1` and so on. */
  list?: readonly Field[];
  /** It does not stand in the program: the 1 of `x++`. */
  silent?: true;
  /** Further places of the program that say the same: `i` in the head of a for. */
  also?: readonly Span[];
}

/** A place for lines, one below the other. */
export interface Mouth extends Span {
  /** `braces`: from behind { to in front of }. `bare`: one command without brackets. `row`: the lines behind a case. `pushed`: lines that are pushed in, as in Python. `top`: the whole program. */
  style: 'braces' | 'bare' | 'row' | 'pushed' | 'top';
  /** Behind the head of the block it belongs to: `if (x)`. */
  head: number;
  tiles: readonly Tile[];
}

export interface Note extends Span {
  /** `above`: on lines of their own over the block. `behind`: on the line where the block begins. `end`: behind its last bracket. */
  where: 'above' | 'behind' | 'end';
  /** Without the signs of a comment. */
  text: string;
}

/** What a name stands for. `interrupt`: a function that a pin calls. */
export type Sort = 'variable' | 'constant' | 'list' | 'object' | 'function' | 'interrupt' | 'type';

/** Something that the program gives a name. */
export interface Name extends Span {
  name: string;
  sort: Sort;
  /** As it is written: `unsigned long`, `Servo`. Of a function: what it gives back. */
  type: string;
  /** It is a list or an object that never changes: `const`. */
  fixed?: true;
  /** The types of the values that a function takes, as they are written. Nothing in it where the program does not say one. */
  takes?: readonly string[];
  /** Where the program knows it: behind the line that makes it, up to the end of the block around it. */
  reach: Span;
  /** In Python: functions further up that know it too, because they are called later. */
  early?: readonly Span[];
  /** In Python: it is made in a loop or in a decision. A second line of this kind gives it another value and makes nothing new. */
  loose?: true;
  /** It comes from a library, so it cannot be called something else. */
  lib?: true;
}

export interface Tree {
  /** The program that was read. All places are counted in it. */
  text: string;
  speech: Speech;
  top: Mouth;
  names: readonly Name[];
  /** Every kind by its id, those that were given along too. */
  kinds: ReadonlyMap<string, Kind>;
  /** A bracket without its partner. The blocks behind it may be grey. */
  trouble?: Span;
}

// ---- Kinds of blocks

/** A piece of program. Where it depends on the language of the program or of the person, there is one for each. */
export type Written = string | Partial<Record<Speech | 'tr' | 'en', string>>;

/** What a value is. `any`: whatever stands there. */
export type Gives = 'number' | 'text' | 'truth' | 'any';

/** What a pin has to be able to do. The same words as in the ready blocks. */
export type Can = 'digital' | 'analog' | 'pwm' | 'touch' | 'interrupt' | 'any';

export interface Choice {
  code: Written;
  say: Text;
  /** Other ways to write the same: 13 for LED_PIN. The field then says `code`. */
  also?: readonly string[];
  /** It can be chosen, and then the block is one of another kind: another part of the same sort. */
  other?: true;
}

/** A place in the sentence of a block that is filled in. */
export type Blank =
  /** Takes a block with a value. `first` stands there in a new block, and comes back when somebody takes the block out. `pin`: it is meant for a pin. `look`: what the number means, so that a person can choose it by its note or its colour. */
  | { is: 'value'; of: Gives; first: Written; pin?: Can; look?: 'tone' | 'color'; /** Only what the program surely keeps as a whole number. */ whole?: true }
  /** Any number of values. In the code it is written with two signs: `$$with`. */
  | { is: 'values'; first?: Written; /** Only values, none with a name in front of it such as `end=""`. */ plain?: true }
  /** One of these. In a new block the first one. `open`: something else may stand there too, and is shown as it is. */
  | { is: 'choice'; of: readonly Choice[]; open?: true }
  /** A name that the program knows. A new block takes the last one that fits. `holds`: and holds such a value. `like`: its type looks like this. `changes`: the block writes into it, so what never changes does not fit. `make`: when there is none, this is added to the program, with the name `first`. `types`: it is an object of one of these classes, or one out of a list of them: `arms[2]`. Without such an object in the program the block is not offered. `ready`: objects of these classes that a library brings along, such as Serial1. `takes`: a function that takes so many values. */
  | { is: 'name'; of: readonly Sort[]; holds?: Gives; like?: RegExp; changes?: true; first?: Written; make?: Partial<Record<Speech, string>>; types?: readonly string[]; ready?: readonly string[]; takes?: number }
  /** The name that this block gives to something. A new block takes `first`, with a number when it is taken. Writing another one changes it everywhere. `of`: only a name of these sorts is one. */
  | { is: 'new'; first: Written; of?: readonly Sort[] }
  /** Letters that a person types. */
  | { is: 'typed'; as: Typed; first: Written };

export type Typed = 'number' | 'text' | 'letter' | 'code' | 'note';

/** One way to write a block. `$ms` stands for what is in the blank `ms`, and `...` for the lines in its mouth: `while ($test) { ... }`. `with`: blanks that this way does not show, and what they are then: `{ code: '$name++;', with: { by: '1' } }`. */
export type Way = string | { code: string; with: Readonly<Record<string, string>> };

/** Lines elsewhere in the program without which a block does nothing. The same pieces as in the ready blocks, with `$ms` filled in. */
export interface Needs {
  include?: string[];
  top?: string;
  setup?: string;
  below?: string;
}

/** A kind of block. The code says both how it is recognised and how it is written, so nothing has to be told twice. */
export interface Kind {
  id: string;
  group: Group;
  shape: Shape;
  /** The sentence on the block. `{ms}` is the place of the blank `ms`. A blank that the sentence leaves out keeps what the program has. */
  say: Text;
  blanks?: Readonly<Record<string, Blank>>;
  /** In the first of its ways a new block is written. All of them are recognised, as long as they are a single command. */
  code: Partial<Record<Speech, Way | readonly Way[]>>;
  /** What a value gives. Left out: it is not known. */
  gives?: Gives;
  needs?: Partial<Record<Speech, Needs>>;
  /** What stands in the mouth of a new block. Left out: nothing. */
  starts?: Partial<Record<Speech, string>>;
  /** Families of chips that it works on, as in the ready blocks. Left out: on all of them. */
  chips?: readonly string[];
  /** `more`: not for the first days, so it stands behind the others. `never`: it is only recognised. */
  offer?: 'more' | 'never';
  /** It is that kind, made for a single part on the desk: its name is a choice then. */
  stands?: string;
  /** It is offered, and then read back as the blocks it is made of: `if (digitalRead(BUTTON) == LOW) { ... }` is an `if` with a button in it. */
  melts?: true;
}

export type Group = 'events' | 'parts' | 'pins' | 'time' | 'control' | 'logic' | 'math' | 'data' | 'text' | 'serial' | 'net' | 'store' | 'functions' | 'more';

// ---- Changing a program

/** Where a block goes: to the lines of a block, or of the program itself with an empty `into`, in front of the one that has this number now. An arm counts among the arms. */
export interface Row {
  into: string;
  at: number;
}
/** Or into a blank of another block. */
export interface Socket {
  tile: string;
  field: string;
}
export type Place = Row | Socket;

export type Step =
  /** A new block. `fields`: what is in its blanks, as it is written in the program. Dropped on a value that somebody has made, a block takes that value into its first blank. */
  | { do: 'insert'; kind: string; fields?: Readonly<Record<string, string>>; at: Place }
  /** `count`: so many, from this one on. Two values that somebody has made change places. */
  | { do: 'move'; tile: string; count?: number; at: Place }
  | { do: 'remove'; tile: string; count?: number }
  /** A second one. Without a place it goes right below. Names that it makes get a number. */
  | { do: 'copy'; tile: string; count?: number; at?: Place }
  /** Letters from elsewhere: from the clipboard, or from beside the program. Names that they make get a number when they are taken. */
  | { do: 'paste'; text: string; at: Place }
  /** Something else in a blank, as it is written in the program. In a blank that is typed: as a person writes it. In one with many values, `with.0` is the first of them: nothing in it takes it away, and the number behind the last one adds another. */
  | { do: 'set'; tile: string; field: string; to: string }
  /** The letters of a whole block, the way a grey one is changed. */
  | { do: 'write'; tile: string; text: string }
  /** The comment above a block or behind it. Nothing in it: it goes. */
  | { do: 'note'; tile: string; where: 'above' | 'behind'; text: string }
  | { do: 'rename'; from: string; to: string; /** A letter where the name is known, when several have it. */ near?: number };

/** Letters that take the place of others, as the editor knows them. */
export interface Change extends Span {
  insert: string;
}

export interface Done {
  why?: never;
  text: string;
  /** In the order of the text, none on top of another, all counted in the text before. Empty: nothing had to change. */
  changes: Change[];
  /** The new text as blocks. */
  tree: Tree;
  /** The block that the step was about, in the new tree. */
  tile?: string;
  /** Lines that the new block needs elsewhere. */
  needs?: Needs;
}
/** The step would break the program. Nothing was changed. */
export interface Refused {
  why: Text;
  /** A letter of the text that the words speak of, so that its block can be shown. */
  at?: number;
}

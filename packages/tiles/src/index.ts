/** Programs as blocks. `read` looks at a program, `change` writes one step into it, and the rest is for drawing. docs/block-coding.md tells how it fits together. */
export type * from './types.ts';
export { read } from './read.ts';
export { change } from './change.ts';
export { extend } from './extend.ts';
export { givesOf } from './check.ts';
export { codeOf, fieldOf, sites, tileAt, tileOf, type Site } from './find.ts';
export { fresh, meant, named, namesAt } from './names.ts';
export { headerOf } from './classes.ts';
export { suits } from './compose.ts';
export { beside, goesTo, type Beside } from './beside.ts';
export { choiceOf, namesFor, offered, sample, sentence, spoken, type Piece } from './show.ts';
export { GROUPS, KINDS } from './kinds.ts';
export { kindsFor, known } from './bind.ts';

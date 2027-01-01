import type { Spot } from '../problem.ts';
import type { Value } from './value.ts';

/** A program as a tree: what the parser makes and the compiler reads. */

export type BinaryOp = '+' | '-' | '*' | '/' | '//' | '%' | '**' | '@' | '&' | '|' | '^' | '<<' | '>>';
export type CompareOp = '<' | '>' | '<=' | '>=' | '==' | '!=' | 'in' | 'not in' | 'is' | 'is not';

export interface Arg {
  /** Nothing: by position. A name: `end=''`. Stars: `*list`, `**dict`. */
  name?: string;
  star?: '*' | '**';
  value: Expr;
}

/** `for target in from if tests` inside of brackets. */
export interface Loop {
  target: Expr;
  from: Expr;
  tests: Expr[];
  async: boolean;
}

export interface Params {
  names: { name: string; init?: Expr; at: Spot }[];
  /** What the author says about the kinds of values: `speed: int`. Python 3 works it out, MicroPython never looks at it. */
  hints?: { name: string; value: Expr }[];
  /** So many of them go by position. */
  positional: number;
  star?: string;
  stars?: string;
}

export type FPart = string | { value: Expr; show: 0 | 1 | 2; form?: FPart[] };

export type Expr = { at: Spot } & (
  | { k: 'const'; value: Value }
  | { k: 'fstring'; parts: FPart[] }
  | { k: 'name'; name: string }
  | { k: 'list' | 'tuple' | 'set'; items: Expr[] }
  | { k: 'dict'; pairs: { key?: Expr; value: Expr }[] }
  | { k: 'unary'; op: '-' | '+' | '~' | 'not'; value: Expr }
  | { k: 'binary'; op: BinaryOp; a: Expr; b: Expr }
  | { k: 'compare'; first: Expr; rest: { op: CompareOp; value: Expr; at: Spot }[] }
  | { k: 'and' | 'or'; items: Expr[] }
  | { k: 'if'; test: Expr; yes: Expr; no: Expr }
  | { k: 'call'; fn: Expr; args: Arg[] }
  | { k: 'attr'; of: Expr; name: string }
  | { k: 'index'; of: Expr; key: Expr }
  | { k: 'slice'; start?: Expr; stop?: Expr; step?: Expr }
  | { k: 'lambda'; params: Params; body: Expr }
  | { k: 'comp'; kind: 'list' | 'set' | 'dict' | 'generator'; key?: Expr; value: Expr; loops: Loop[] }
  | { k: 'star'; value: Expr }
  | { k: 'yield'; value?: Expr }
  | { k: 'yieldfrom' | 'await'; value: Expr }
  | { k: 'named'; name: string; value: Expr }
);

export type ExprOf<K extends Expr['k']> = Extract<Expr, { k: K }>;

export interface FunctionNode {
  name: string;
  params: Params;
  body: Stat[];
  marks: Expr[];
  async: boolean;
  /** `-> int` */
  gives?: Expr;
}

export type Stat = { at: Spot } & (
  | { k: 'expr'; value: Expr }
  | { k: 'assign'; targets: Expr[]; value: Expr; hint?: Expr }
  | { k: 'change'; op: BinaryOp; target: Expr; value: Expr }
  /** `x: int` without a value. */
  | { k: 'hint'; target: Expr; hint: Expr }
  | { k: 'if'; test: Expr; yes: Stat[]; no: Stat[] }
  | { k: 'while'; test: Expr; body: Stat[]; otherwise: Stat[] }
  | { k: 'for'; target: Expr; from: Expr; body: Stat[]; otherwise: Stat[]; async: boolean }
  | { k: 'try'; body: Stat[]; catches: { type?: Expr; name?: string; body: Stat[]; at: Spot }[]; otherwise: Stat[]; last: Stat[] }
  | { k: 'with'; items: { value: Expr; target?: Expr }[]; body: Stat[]; async: boolean }
  | ({ k: 'def' } & FunctionNode)
  | { k: 'class'; name: string; bases: Arg[]; body: Stat[]; marks: Expr[] }
  | { k: 'return'; value?: Expr }
  | { k: 'raise'; value?: Expr; from?: Expr }
  | { k: 'assert'; test: Expr; words?: Expr }
  | { k: 'global' | 'nonlocal'; names: { name: string; at: Spot }[] }
  | { k: 'del'; targets: Expr[] }
  | { k: 'pass' | 'break' | 'continue' }
  | { k: 'import'; names: { path: string; as?: string; at: Spot }[] }
  | { k: 'from'; path: string; names: { name: string; as?: string; at: Spot }[] | '*' }
);

export type StatOf<K extends Stat['k']> = Extract<Stat, { k: K }>;

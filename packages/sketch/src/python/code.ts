import type { Spot } from '../problem.ts';
import type { Value } from './value.ts';

/** Instructions of the stack machine. Each is followed by one number; the comment says what it means. */
export const Op = {
  LINE: 0, // number of the line: a new statement starts
  CONST: 1, // place in the list of constants
  LOAD: 2, // place of a local variable
  STORE: 3,
  DEL: 4,
  CLOAD: 5, // the same for a variable that inner functions share
  CSTORE: 6,
  CDEL: 7,
  GLOAD: 8, // place in the list of global names
  GSTORE: 9,
  GDEL: 10,
  NLOAD: 11, // name in the body of a class; without a value there the next instruction looks further
  NSTORE: 12,
  NDEL: 13,
  ATTR: 14, // name: object → value
  SETATTR: 15, // value, object →
  DELATTR: 16,
  INDEX: 17, // object, key → value
  SETINDEX: 18, // value, object, key →
  DELINDEX: 19,
  SLICE: 20, // start, stop, step → slice
  ADD: 21, // 1: a += b, which may change a itself
  SUB: 22,
  MUL: 23,
  DIV: 24,
  FLOOR: 25,
  MOD: 26,
  POW: 27,
  MATMUL: 28,
  AND: 29,
  OR: 30,
  XOR: 31,
  SHL: 32,
  SHR: 33,
  LT: 34,
  GT: 35,
  LE: 36,
  GE: 37,
  EQ: 38,
  NE: 39,
  IN: 40, // 1: not in
  IS: 41, // 1: is not
  NOT: 42,
  NEG: 43,
  POS: 44,
  INV: 45,
  JMP: 46, // where to go on
  JZ: 47, // value → ; when it is false
  JNZ: 48,
  JZK: 49, // when it is false, and the value stays
  JNZK: 50,
  CALL: 51, // number of values: function, values → value
  CALLK: 52, // constant with the names of the last values
  CALLX: 53, // function, list, dict → value; 1: there is a dict
  RET: 54,
  MAKE: 55, // constant: default values → function
  CLASS: 56, // number of classes it is derived from: function of the body, classes → class
  LIST: 57, // number of values
  TUPLE: 58,
  SET: 59,
  DICT: 60, // number of pairs
  ADDITEM: 61, // how deep the list lies: value →
  ADDSET: 62,
  ADDPAIR: 63, // key, value →
  EXTEND: 64, // list, things to go through → list
  MERGE: 65, // dict, dict → dict; 1: as values of a call, where a name must not come twice
  ASTUPLE: 66, // list → tuple
  UNPACK: 67, // number of values, the first one ends up on top
  UNPACKX: 68, // the same with a star: 256 × values before it + values after it
  ITER: 69,
  NEXT: 70, // where to go on when there is none left
  ENDFOR: 71, // the same, after the next value had to be worked for
  POP: 72, // 1: what a call gave, and nobody takes it
  DUP: 73,
  DUP2: 74,
  SWAP: 75,
  ROT3: 76, // the top one goes below the two others
  YIELD: 77, // 1: for an `async for`, in Python 3
  SEND: 78, // iterator, value → iterator, next value
  ENDSEND: 79, // where to go back to: passes the value on, or ends with the result
  AWAIT: 80, // 1: __aiter__, 2: __anext__: object → what can be waited for
  RAISE: 81, // number of values: exception, its reason
  RERAISE: 82,
  MATCH: 83, // exception, class → whether it is one
  TYPEOF: 84, // exception → its class
  WITH: 85, // object → its __exit__, what __enter__ gives; 1: async
  IMPORT: 86, // name
  FROM: 87, // name: module → module, value
  STAR: 88, // module → ; all of its names
  FORMAT: 89, // value, how → text; 1: repr, 2: str
  JOIN: 90, // number of texts
  BOX: 91, // place of a variable: a fresh place that inner functions share
  SUPER: 92, // place of the first parameter; + 65536 when inner functions share it
  SHOW: 93, // value → ; prints it as the prompt does
  ANNEXT: 94, // where to go on: exception → ; when it is StopAsyncIteration, else raises it
} as const;

/** A stretch of the program that is watched for exceptions. */
export interface Try {
  from: number;
  to: number;
  /** Where to go on with the exception on the stack. */
  catch: number;
  /** Values on the stack that stay. */
  depth: number;
}

/** A function of the program, or the main part of a file, ready to run. */
export interface Code {
  name: string;
  file: string;
  /** Two numbers for each instruction. */
  ops: Int32Array;
  /** Where each instruction comes from. */
  spots: readonly Spot[];
  consts: readonly Value[];
  /** Names of attributes, modules and what stands in the body of a class. */
  names: readonly string[];
  globals: readonly string[];
  /** Parameters by position, then those that go only by name. */
  params: readonly string[];
  positional: number;
  /** How many of the parameters by position, and which of the others, have a value of their own. */
  defaults: number;
  named: readonly string[];
  /** Places for `*args` and `**named`, or -1. */
  star: number;
  stars: number;
  /** Places for variables. */
  slots: number;
  /** Names of the variables, for messages. */
  locals: readonly string[];
  /** Places that inner functions share. */
  boxed: readonly number[];
  /** First place for the variables of outer functions, and where these stand there. */
  free: number;
  closure: readonly number[];
  /** Where an exception is being handled, and the place it is kept at. Innermost first. Python 3 shows it when another one follows. */
  handlers: { from: number; to: number; slot: number }[];
  /** The text at the very beginning, which says what this is for. */
  doc?: string;
  tries: readonly Try[];
  kind: 'function' | 'generator' | 'coroutine' | 'class' | 'module';
  /** Lines on which it can stop, those of inner functions included. */
  lines: ReadonlySet<number>;
}

/**
 * Microseconds that one instruction takes on the RP2040 at 125 MHz. MicroPython has other instructions,
 * so this is only about right: a loop with one addition runs 100,000 to 200,000 times a second,
 * and switching a pin on and off by its methods takes about 14 microseconds.
 */
export const COSTS: Float64Array = (() => {
  const c = new Float64Array(Object.keys(Op).length).fill(1);
  const set = (list: Partial<Record<keyof typeof Op, number>>) => Object.entries(list).forEach(([k, v]) => (c[Op[k as keyof typeof Op]] = v));
  set({
    LINE: 0, CONST: 0.5, LOAD: 0.5, STORE: 0.6, CLOAD: 0.8, CSTORE: 0.8, GLOAD: 1.1, GSTORE: 1.6, NLOAD: 1.5, NSTORE: 1.8, POP: 0.4, DUP: 0.4, DUP2: 0.5, SWAP: 0.5, ROT3: 0.5,
    JMP: 1, JZ: 0.7, JNZ: 0.7, JZK: 0.7, JNZK: 0.7, NOT: 0.7, IS: 0.9, ADD: 1.3, SUB: 1.3, LT: 1.3, GT: 1.3, LE: 1.3, GE: 1.3, EQ: 1.3, NE: 1.3,
    MUL: 1.5, DIV: 3.5, FLOOR: 2, MOD: 2, POW: 5, ATTR: 1.9, SETATTR: 2.4, INDEX: 2, SETINDEX: 2.2, CALL: 2.4, CALLK: 4, CALLX: 8, RET: 1.5, MAKE: 4, CLASS: 60,
    LIST: 3, TUPLE: 3, DICT: 5, SET: 5, ITER: 2, NEXT: 1.4, ENDFOR: 0, SEND: 2, ENDSEND: 1, YIELD: 2, RAISE: 10, WITH: 8, IMPORT: 200, FROM: 3, FORMAT: 5, JOIN: 4,
  });
  return c;
})();

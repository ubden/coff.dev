import type { Named, Value } from './value.ts';

/**
 * Some functions written in TypeScript cannot give their result at once: they call a function of the
 * program, or they wait. They are written as a `function*` and ask the runner for these things with `yield`.
 * In the meantime the board can be stopped, looked at and let go on, as with everything else.
 */
export type Steps<T = Value> = Generator<Ask, T, Value>;
export type Ask = Call | Resume | Wait;

/** The result comes later. */
export class Later {
  readonly steps: Steps;
  constructor(steps: Steps) {
    this.steps = steps;
  }
}

/** Calls something. The answer is its result; its exceptions arrive as `Raised`. */
export class Call {
  readonly fn: Value;
  readonly args: Value[];
  readonly named: Named | undefined;
  constructor(fn: Value, args: Value[], named?: Named) {
    this.fn = fn;
    this.args = args;
    this.named = named;
  }
}

/** Lets a generator go on up to its next `yield`. The answer is what it gives, or DONE with the result in `m.result`. */
export class Resume {
  readonly gen: Value;
  readonly value: Value;
  /** An exception that is raised where the generator stands. */
  readonly error: Value;
  constructor(gen: Value, value: Value = null, error?: Value) {
    this.gen = gen;
    this.value = value;
    this.error = error;
  }
}

/** Waits until a moment in microseconds, or until `test` gives something. The answer is that something, or None. */
export class Wait {
  readonly until: number;
  readonly test: (() => Value | undefined) | undefined;
  /** Microseconds between two looks. Without it: about every millisecond, which costs next to nothing. */
  readonly each: number;
  constructor(until: number, test?: () => Value | undefined, each = Infinity) {
    this.until = until;
    this.test = test;
    this.each = each;
  }
}

/** For `yield*`: `const v = yield* call(fn, 1, 2)`. */
export function* call(fn: Value, ...args: Value[]): Steps {
  return yield new Call(fn, args);
}

export function* wait(until: number, test?: () => Value | undefined, each?: number): Steps {
  return yield new Wait(until, test, each);
}

/** Takes a value that may come later. */
export function* got(v: Value): Steps {
  return v instanceof Later ? yield* v.steps : v;
}

/** Goes on with `f` when the value is there. It is not called `then`: a module that exports that looks like a promise to `import()`. */
export function andThen(v: Value, f: (v: Value) => Value): Value {
  if (!(v instanceof Later)) return f(v);
  return new Later(
    (function* () {
      return yield* got(f(yield* v.steps));
    })(),
  );
}

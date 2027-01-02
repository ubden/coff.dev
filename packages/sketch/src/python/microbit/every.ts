import { call, type Steps } from '../later.ts';
import { func, int, kind, type Table } from '../native.ts';
import type { Alarm, Runner } from '../runner.ts';
import { Class, hinted, Instance, Raised, VALUE_ERROR, type Value } from '../value.ts';
import { callable } from '../modules/board.ts';

/** `run_every`: functions that are called again and again while the program does something else. */

class Every extends Instance {
  fn: Value;
  /** Microseconds from one call to the next. */
  readonly each: number;
  next = 0;
  alarm: Alarm | undefined;
  constructor(cls: Class, each: number) {
    super(cls);
    this.each = each;
  }
}
interface All {
  list: Every[];
  paused: boolean;
}
const all = (m: Runner): All => m.keep('microbit every', () => ({ list: [], paused: false }));

function arm(m: Runner, e: Every): void {
  e.alarm = m.at(Math.max(m.time, e.next), () => {
    // While something else runs for long, calls that came too late are left out.
    e.next = Math.max(e.next + e.each, m.time);
    if (!all(m).paused) m.interrupt(CALL, e);
    arm(m, e);
  });
}
const CALL = func('run_every(what, /)', function* (m: Runner, e: Every): Steps {
  if (e.fn === undefined) return null;
  try {
    yield* call(e.fn);
  } catch (error) {
    if (!(error instanceof Raised)) throw error;
    // It is never called again, and the mistake ends the program.
    e.fn = undefined;
    m.cancel(e.alarm);
    m.fail(error.exc);
  }
  return null;
});

const begin = (m: Runner, e: Every, fn: Value): Every => {
  if (!callable(m, fn)) hinted(VALUE_ERROR, 'run_every için bir fonksiyon gerekir, parantezsiz yazılır: run_every(olc, s=5)', 'run_every needs a function, written without brackets: run_every(measure, s=5)', 'callback is not callable');
  m.cancel(e.alarm);
  e.fn = fn;
  e.next = m.time + e.each;
  const { list } = all(m);
  if (!list.includes(e)) list.push(e);
  arm(m, e);
  return e;
};
const EVERY = kind('run_every', undefined, { '__call__(callback, /)': (m: Runner, e: Every, fn: Value) => begin(m, e, fn) });

export const pauseCalls = (m: Runner, paused: boolean): void => void (all(m).paused = paused);
/** Whether any function waits for its next call. */
export const nextCall = (m: Runner): boolean => all(m).list.some((e) => e.fn !== undefined);

export const RUN_EVERY: Table = {
  'run_every(callback=None, *, days=0, h=0, min=0, s=0, ms=0)': (m: Runner, fn: Value, ...time: Value[]) => {
    const [days, h, min, s, ms] = time.map(int) as [number, number, number, number, number];
    const each = ((((days * 24 + h) * 60 + min) * 60 + s) * 1000 + ms) * 1000;
    if (each <= 0) hinted(VALUE_ERROR, 'run_every için bir süre yaz: run_every(s=5) ya da run_every(ms=500)', 'Write a time for run_every: run_every(s=5) or run_every(ms=500)', 'invalid period');
    const e = new Every(EVERY, each);
    return fn === null ? e : begin(m, e, fn);
  },
};

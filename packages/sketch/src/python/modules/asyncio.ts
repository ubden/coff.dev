import { andThen, call, Resume, wait, type Steps } from '../later.ts';
import { float, int, kind, register } from '../native.ts';
import type { Runner } from '../runner.ts';
import { repr } from '../show.ts';
import { BASE_EXCEPTION, Class, Dict, DONE, Exc, EXCEPTION, GENERATOR, hinted, Instance, Iter, raise, Raised, RUNTIME_ERROR, typeOf, TYPE_ERROR, type Value } from '../value.ts';

/** Several functions that take turns: the small asyncio of MicroPython. */

export const CANCELLED = new Class('CancelledError', [BASE_EXCEPTION]);
const TIMEOUT = new Class('TimeoutError', [EXCEPTION]);

/** A function written with `async` that takes part. */
export class Task extends Instance {
  readonly coro: Value;
  /** Moment from which it may go on. Undefined: it waits for something else. */
  due: number | undefined;
  over = false;
  value: Value = null;
  error: Exc | undefined;
  /** Is raised in it when its turn comes. */
  throws: Exc | undefined;
  /** What to do when it ends. */
  readonly ends = new Set<(m: Runner) => void>();
  /** The waiting room it sits in. */
  waits: Set<Task> | undefined;
  /** The task whose end it waits for. */
  on: Task | undefined;
  /** Somebody has asked how it ended. */
  asked = false;
  /** Functions of the program that want to hear of its end. Only Python 3 has them. */
  readonly calls: Value[] = [];
  constructor(coro: Value, cls: Class) {
    super(cls);
    this.coro = coro;
  }
}

/** Who has a turn, and who is next. */
class Turns {
  now: Task | undefined;
  readonly tasks = new Set<Task>();
  /** Those that ended with an exception that the program may still ask for. Only Python 3 waits for that. */
  readonly late = new Set<Task>();
  stopped = false;
  handler: Value = null;
  /** Python 3 has a class of its own for tasks. */
  kind: Class = TASK;
  add(coro: Value, m: Runner): Task {
    if (coro instanceof Nap) hinted(TYPE_ERROR, 'asyncio.sleep(...) tek başına bir iş olamaz. Onu async def ile yazılmış bir fonksiyonun içinde await ile çağır ve o fonksiyonu ver.', 'asyncio.sleep(...) is no task of its own. Call it with await inside of a function written with async def, and pass that function.', 'coroutine expected');
    if (typeOf(coro) !== GENERATOR && !(coro instanceof Asking) && !(coro instanceof Pause)) raise(TYPE_ERROR, 'coroutine expected');
    const t = new Task(coro, this.kind);
    m.take(48);
    this.ready(t, m.time);
    return t;
  }
  ready(t: Task, time: number): void {
    t.due = time;
    t.waits?.delete(t);
    t.waits = undefined;
    // Those with the same moment go on in the order in which they came.
    this.tasks.delete(t);
    this.tasks.add(t);
  }
  /** Lets everyone in a waiting room go on. */
  wake(room: Set<Task>, m: Runner): void {
    for (const t of [...room]) this.ready(t, m.time);
  }
  next(): Task | undefined {
    let best: Task | undefined;
    for (const t of this.tasks) if (t.due !== undefined && (!best || t.due < best.due!)) best = t;
    return best;
  }
  /** Raises CancelledError in a task as soon as it has its turn. */
  cancel(t: Task, m: Runner): void {
    while (t.on && !t.on.over) t = t.on;
    if (t.over) return;
    t.throws = new Exc(CANCELLED);
    if (this.now !== t) this.ready(t, m.time);
  }
}
export const turns = (m: Runner): Turns => m.keep(Turns, () => new Turns());
const current = (m: Runner): Task => turns(m).now ?? raise(RUNTIME_ERROR, 'no running event loop');

/** Gives the turn away once. `begin` says when it comes back, `end` what the wait gives. */
class Pause extends Iter {
  private readonly begin: (m: Runner) => boolean | void;
  private readonly end: ((m: Runner) => Value) | undefined;
  private readonly stop: ((m: Runner) => void) | undefined;
  private begun = false;
  /** `begin` may say false when there is nothing to wait for. `stop` is for a wait that is broken off. */
  constructor(begin: (m: Runner) => boolean | void, end?: (m: Runner) => Value, stop?: (m: Runner) => void) {
    super();
    this.begin = begin;
    this.end = end;
    this.stop = stop;
  }
  next(m: Runner): Value {
    if (!this.begun) {
      this.begun = true;
      if (this.begin(m) !== false) return null;
    }
    m.result = this.end?.(m) ?? null;
    return DONE;
  }
  override drop(m: Runner): void {
    this.stop?.(m);
  }
}
/** What `asyncio.sleep` gives. It has to stand behind `await`. */
class Nap extends Pause {}
/**
 * What the async functions of a stream give. It asks about every millisecond until there is an answer; in
 * between the others have their turns. A program may also make a task of it.
 */
export class Asking extends Iter {
  private readonly ask: (m: Runner) => Value | undefined;
  constructor(ask: (m: Runner) => Value | undefined) {
    super();
    this.ask = ask;
  }
  next(m: Runner): Value {
    return andThen(this.ask(m), (v) => {
      if (v === undefined) {
        const all = turns(m);
        all.ready(current(m), m.time + 1000);
        return null;
      }
      m.result = v;
      return DONE;
    });
  }
}
export const pause = (us: number): Pause => new Nap((m) => turns(m).ready(current(m), m.time + Math.max(0, us)));
/** Sits down in a waiting room. */
const stay = (m: Runner, room: Set<Task>): void => {
  const t = current(m);
  t.due = undefined;
  t.waits = room;
  room.add(t);
};

/** How a task has ended: its result, or its exception once more. */
export const ended = (t: Task): Value => {
  if (t.error) throw new Raised(t.error);
  return t.value;
};
const join = (t: Task): Pause =>
  new Pause(
    (m) => {
      t.asked = true;
      if (t.over) return false;
      const room = new Set<Task>();
      stay(m, room);
      const me = current(m);
      me.on = t;
      t.ends.add((m) => {
        me.on = undefined;
        turns(m).wake(room, m);
      });
      return true;
    },
    () => ended(t),
  );

/** Lets everyone take turns until `main` has ended, or for ever. */
export function* run(m: Runner, main: Task | undefined): Steps {
  const all = turns(m);
  all.stopped = false;
  for (;;) {
    const t = all.next();
    if (!t || t.due! > m.time) {
      // An interrupt may wake somebody earlier.
      yield* wait(t?.due ?? Infinity, () => ((all.next()?.due ?? Infinity) <= m.time ? true : undefined));
      continue;
    }
    t.due = undefined;
    if (t.over) {
      all.tasks.delete(t);
      // Python 3 only complains when nobody holds the task any more.
      if (!t.asked && !(m.three && m.holds(t))) yield* complain(m, all, t);
      continue;
    }
    all.now = t;
    m.took(40);
    const { throws } = t;
    t.throws = undefined;
    try {
      const v = yield new Resume(t.coro, null, throws);
      if (v !== DONE) {
        // Some give their turn away without saying until when, and some were cancelled in the meantime.
        if (t.throws || (t.due === undefined && !t.waits)) all.ready(t, m.time);
        if (all.stopped && !main) return null;
        continue;
      }
      t.value = m.result;
    } catch (e) {
      if (!(e instanceof Raised) || !(e.exc.cls.is(EXCEPTION) || e.exc.cls.is(CANCELLED))) throw e;
      t.error = e.exc;
    } finally {
      all.now = undefined;
    }
    t.over = true;
    all.tasks.delete(t);
    for (const go of t.ends) go(m);
    for (const fn of t.calls) yield* call(fn, t);
    if (t === main) {
      for (const l of all.late) if (!l.asked) yield* complain(m, all, l);
      return ended(t);
    }
    if (all.stopped) return null;
    // Somebody may still ask for the exception before it is shown.
    if (!t.error || t.asked || t.error.cls.is(CANCELLED)) continue;
    all.ready(t, m.time);
    if (m.three) m.weak.add(all.late.add(t));
  }
}

/** An exception that nobody asked for. The others go on. */
function* complain(m: Runner, all: Turns, t: Task): Steps {
  all.late.delete(t);
  const message = m.three ? 'Task exception was never retrieved' : "Task exception wasn't retrieved";
  if (all.handler !== null) {
    return yield* call(all.handler, LOOP, new Dict([['message', message], ['exception', t.error], ['future', t]]));
  }
  if (m.three) return m.print(`${message}\nfuture: ${repr(t)}\n${m.traceback(t.error!)}`), null;
  m.print(`${message}\nfuture: <Task> coro= ${typeOf(t.coro) === GENERATOR ? (t.coro as { show(): string }).show() : `<generator object at 0x${(0x2000_9000 + 32 * (t.ends.size + 1)).toString(16)}>`}\n${m.traceback(t.error!)}`);
  return null;
}

/** Waits for something, but not longer than a time. */
const within = (what: Value, us: number): Pause => {
  let t: Task;
  let late = false;
  let alarm: ReturnType<Runner['at']> | undefined;
  return new Pause(
    (m) => {
      const all = turns(m);
      t = taskOf(m, what);
      t.asked = true;
      if (t.over) return false;
      const room = new Set<Task>();
      stay(m, room);
      t.ends.add((m) => all.wake(room, m));
      alarm = m.at(m.time + us, (m) => {
        late = !t.over;
        all.cancel(t, m);
      });
      return true;
    },
    (m) => {
      m.cancel(alarm);
      return late && t.error?.cls.is(CANCELLED) ? raise(TIMEOUT) : ended(t);
    },
    (m) => {
      m.cancel(alarm);
      turns(m).cancel(t, m);
    },
  );
};
const taskOf = (m: Runner, v: Value): Task => (v instanceof Task ? v : turns(m).add(v, m));

/** Waits for several at once and gives a list of what they gave. */
const gather = (what: readonly Value[], keep: boolean): Pause => {
  let list: Task[] = [];
  const failed = () => (keep ? undefined : list.find((t) => t.error));
  const done = () => failed() !== undefined || list.every((t) => t.over);
  return new Pause(
    (m) => {
      list = what.map((v) => taskOf(m, v));
      for (const t of list) t.asked = true;
      if (done()) return false;
      const room = new Set<Task>();
      stay(m, room);
      for (const t of list) t.ends.add((m) => (done() ? turns(m).wake(room, m) : undefined));
      return true;
    },
    (m) => {
      const bad = failed();
      if (bad) return ended(bad);
      m.take(16 + 4 * list.length);
      return list.map((t) => t.error ?? t.value);
    },
    (m) => {
      for (const t of list) turns(m).cancel(t, m);
    },
  );
};

export const TASK: Class = kind('Task', undefined, {
  'cancel()': (m: Runner, t: Task) => {
    if (t.over) return false;
    if (turns(m).now === t) raise(RUNTIME_ERROR, "can't cancel self");
    turns(m).cancel(t, m);
    return true;
  },
  'done()': (_: Runner, t: Task) => t.over,
  '__iter__()': (_: Runner, t: Task) => join(t),
});

const LOOPS = kind('Loop', undefined, {
  'create_task(coro)': (m: Runner, _: Instance, coro: Value) => turns(m).add(coro, m),
  *'run_forever()'(m: Runner): Steps {
    return yield* run(m, undefined);
  },
  *'run_until_complete(aw)'(m: Runner, _: Instance, coro: Value): Steps {
    return yield* run(m, taskOf(m, coro));
  },
  'stop()': (m: Runner) => {
    // The one who calls this ends its turn first.
    const all = turns(m);
    all.stopped = true;
  },
  'close()': () => null,
  'set_exception_handler(handler)': (m: Runner, _: Instance, f: Value) => void (turns(m).handler = f),
  'get_exception_handler()': (m: Runner) => turns(m).handler,
});
const LOOP = new Instance(LOOPS);

/** Something that has happened or not. Everyone who waits for it goes on when it does. */
class Event extends Instance {
  on = false;
  readonly room = new Set<Task>();
}
const EVENT = kind('Event', (_: Runner, cls: Class) => new Event(cls), {
  'set()': (m: Runner, e: Event) => {
    e.on = true;
    turns(m).wake(e.room, m);
  },
  'clear()': (_: Runner, e: Event) => void (e.on = false),
  'is_set()': (_: Runner, e: Event) => e.on,
  'wait()': (_: Runner, e: Event) => new Pause((m) => (e.on ? false : stay(m, e.room)), () => true),
});
/** The same for interrupts. It goes back to "not yet" by itself. */
const FLAG = kind('ThreadSafeFlag', (_: Runner, cls: Class) => new Event(cls), {
  'set()': (m: Runner, e: Event) => {
    e.on = true;
    turns(m).wake(e.room, m);
  },
  'clear()': (_: Runner, e: Event) => void (e.on = false),
  'wait()': (_: Runner, e: Event) => new Pause((m) => (e.on ? false : stay(m, e.room)), () => ((e.on = false), null)),
});

/** Only one at a time gets past it. */
class Lock extends Instance {
  taken = false;
  readonly room = new Set<Task>();
}
const acquire = (_: Runner, l: Lock): Pause =>
  new Pause(
    (m) => {
      if (l.taken) return stay(m, l.room);
      l.taken = true;
      return false;
    },
    () => true,
  );
const release = (m: Runner, l: Lock): null => {
  if (!l.taken) raise(RUNTIME_ERROR, 'Lock not acquired');
  const [first] = l.room;
  // It goes straight to the one that has waited longest.
  if (first) turns(m).ready(first, m.time);
  else l.taken = false;
  return null;
};
const LOCK = kind('Lock', (_: Runner, cls: Class) => new Lock(cls), {
  'locked()': (_: Runner, l: Lock) => l.taken,
  'acquire()': acquire,
  'release()': release,
  '__aenter__()': acquire,
  '__aexit__(*args)': (_: Runner, l: Lock) => new Pause((m) => (release(m, l), false)),
});

register('asyncio uasyncio', {
  CancelledError: CANCELLED,
  TimeoutError: TIMEOUT,
  Task: TASK,
  Event: EVENT,
  ThreadSafeFlag: FLAG,
  Lock: LOCK,
  Loop: LOOPS,
  'sleep(seconds, /)': (_: Runner, s: Value) => pause(Math.trunc(float(s) * 1000) * 1000),
  'sleep_ms(ms, /)': (_: Runner, ms: Value) => pause(int(ms) * 1000),
  'create_task(coro)': (m: Runner, coro: Value) => turns(m).add(coro, m),
  'current_task()': current,
  *'run(coro)'(m: Runner, coro: Value): Steps {
    return yield* run(m, turns(m).add(coro, m));
  },
  'wait_for(aw, timeout)': (_: Runner, what: Value, s: Value) => (s === null ? within(what, Infinity) : within(what, float(s) * 1e6)),
  'wait_for_ms(aw, timeout)': (_: Runner, what: Value, ms: Value) => (ms === null ? within(what, Infinity) : within(what, int(ms) * 1000)),
  'gather(*aws, return_exceptions=False)': (m: Runner, keep: Value, what: Value[]) => gather(what, m.truth(keep)),
  'get_event_loop()': () => LOOP,
  'new_event_loop()': (m: Runner) => {
    turns(m).tasks.clear();
    return LOOP;
  },
});

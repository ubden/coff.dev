import { call, Later, Resume, type Steps } from '../later.ts';
import { computer, float, kind, LIBRARY, type Table } from '../native.ts';
import { CANCELLED, ended, pause, run, Task, TASK, turns } from '../modules/asyncio.ts';
import { Handed, type Gen, type Runner } from '../runner.ts';
import { repr } from '../show.ts';
import { Class, DONE, EXCEPTION, Exc, Fn, GENERATOR, Iter, raise, Raised, STOP_ASYNC_ITERATION, typeOf, type Value } from '../value.ts';
import { more } from './classes.ts';
import { TIMEOUT_ERROR } from './errors.ts';

/**
 * asyncio of Python 3.13. Who has a turn and who waits is decided by the one of the small boards, everything around it is written here
 * after https://docs.python.org/3.13/library/asyncio.html.
 */

const INVALID = new Class('InvalidStateError', [EXCEPTION], new Map<string, Value>([['__module__', 'asyncio.exceptions']]));

/** Names that people gave to their tasks, or that Python counts. */
const labels = (m: Runner) => m.keep('asyncio names', () => ({ count: 0, of: new Map<Task, string>() }));
const labelOf = (m: Runner, t: Task): string => {
  const { of } = labels(m);
  m.weak.add(of);
  if (!of.has(t)) of.set(t, `Task-${++labels(m).count}`);
  return of.get(t)!;
};
const stateOf = (t: Task): string => (!t.over ? 'pending' : t.error?.cls.is(CANCELLED) ? 'cancelled' : 'finished');
const done = (t: Task): Task => {
  t.asked = true;
  if (!t.over) raise(INVALID, 'Result is not set.');
  return t;
};
const TASK_3 = kind('Task', undefined, {
  __module__: '_asyncio',
  'result()': (_: Runner, t: Task) => ended(done(t)),
  'exception()': (_: Runner, t: Task) => {
    const { error } = done(t);
    if (error?.cls.is(CANCELLED)) throw new Raised(error);
    return error ?? null;
  },
  'cancelled()': (_: Runner, t: Task) => t.over && t.error?.cls.is(CANCELLED) === true,
  'cancelling()': (_: Runner, t: Task) => (t.throws ? 1 : 0),
  'uncancel()': () => 0,
  'cancel(msg=None)': (m: Runner, t: Task, words: Value) => {
    if (t.over) return false;
    if (turns(m).now === t) t.throws = new Exc(CANCELLED, words === null ? [] : [words]);
    else turns(m).cancel(t, m);
    return true;
  },
  'get_name()': labelOf,
  'set_name(value)': (m: Runner, t: Task, name: Value) => void labels(m).of.set(t, name as string),
  'get_coro()': (_: Runner, t: Task) => t.coro,
  *'add_done_callback(callback, /, *, context=None)'(_: Runner, t: Task, fn: Value): Steps {
    if (t.over) yield* call(fn, t);
    else t.calls.push(fn);
    return null;
  },
  'remove_done_callback(callback, /)': (_: Runner, t: Task, fn: Value) => {
    const before = t.calls.length;
    for (let i = before - 1; i >= 0; i--) if (t.calls[i] === fn) t.calls.splice(i, 1);
    return before - t.calls.length;
  },
  '__repr__()': (m: Runner, t: Task) => `<Task ${stateOf(t)} name='${labelOf(m, t)}' coro=<${(t.coro as { name?: string }).name ?? 'wait'}()>${t.over && !t.error ? ` result=${repr(t.value)}` : t.error && stateOf(t) === 'finished' ? ` exception=${repr(t.error)}` : ''}>`,
}, TASK);

/** Hands the values of a function that has both `async` and `yield` to an `async for`. Its waits go on to everybody else. */
class Turn extends Iter {
  private readonly gen: Gen;
  constructor(gen: Gen) {
    super();
    this.gen = gen;
  }
  next(m: Runner): Value {
    const { gen } = this;
    return new Later(
      (function* (): Steps {
        const v = yield new Resume(gen);
        if (v === DONE) raise(STOP_ASYNC_ITERATION);
        if (!((v as unknown) instanceof Handed)) return v;
        m.result = (v as unknown as Handed).value;
        return DONE;
      })(),
    );
  }
}
more(GENERATOR, {
  '__aiter__()': (_: Runner, g: Value) => g,
  '__anext__()': (_: Runner, g: Gen) => new Turn(g),
});

const waits = (v: Value): boolean => typeOf(v) === GENERATOR || v instanceof Iter;
computer('asyncio', (m) => {
  const own: Table = Object.fromEntries(LIBRARY.get('asyncio')!.open(m));
  for (const name of ['sleep_ms', 'wait_for_ms', 'ThreadSafeFlag', 'Loop', 'run', 'new_event_loop']) delete own[name];
  if (m) turns(m).kind = TASK_3;
  return {
    ...own, Task: TASK_3, TimeoutError: TIMEOUT_ERROR, InvalidStateError: INVALID, _wait_for: own['wait_for'], _Small: own['TimeoutError'], _gather: own['gather'], _loop: own['get_event_loop'], _task: own['create_task'],
    '_pause(seconds)': (_: Runner, s: Value) => pause(Math.round(float(s) * 1e6)),
    '_running()': (m: Runner) => turns(m).now !== undefined,
    'iscoroutine(obj)': (_: Runner, v: Value) => waits(v),
    'iscoroutinefunction(func)': (_: Runner, v: Value) => v instanceof Fn && v.code.kind === 'coroutine',
    '_until(task)': function* (m: Runner, t: Task): Steps {
      return t.over ? ended(t) : yield* run(m, t);
    },
    // A task that waits for another one is in no list of those that go on.
    '_known(task)': (m: Runner, t: Task) => {
      const all = m.keep('asyncio all', () => new Set<Task>());
      for (const x of all) if (x.over) all.delete(x);
      m.weak.add(all.add(t));
      labelOf(m, t);
      return t;
    },
    '_open()': (m: Runner) => [...m.keep('asyncio all', () => new Set<Task>())].filter((t) => !t.over),
  };
}, `
import signal
from time import monotonic
FIRST_COMPLETED = 'FIRST_COMPLETED'
FIRST_EXCEPTION = 'FIRST_EXCEPTION'
ALL_COMPLETED = 'ALL_COMPLETED'
async def sleep(delay, result=None):
    await _pause(delay)
    return result
def _start(coro, name=None):
    if not iscoroutine(coro):
        raise TypeError(f'a coroutine was expected, got {coro!r}')
    task = _known(_task(coro))
    if name is not None:
        task.set_name(str(name))
    return task
def create_task(coro, *, name=None, context=None):
    get_running_loop()
    return _start(coro, name)
def ensure_future(coro, *, loop=None):
    return coro if isinstance(coro, (Task, Future)) else _start(coro)
def all_tasks(loop=None):
    return set(_open())
def gather(*aws, return_exceptions=False):
    return _gather(*[_start(_whole(a)) if isinstance(a, Future) else a for a in aws], return_exceptions=return_exceptions)
async def _whole(aw):
    return await aw
async def wait_for(aw, timeout):
    try:
        return await _wait_for(_whole(aw) if isinstance(aw, Future) else aw, timeout)
    except _Small:
        raise TimeoutError from None
async def wait(aws, *, timeout=None, return_when=ALL_COMPLETED):
    tasks = set(aws)
    if not tasks:
        raise ValueError('Set of Tasks/Futures is empty.')
    if any(iscoroutine(t) for t in tasks):
        raise TypeError('Passing coroutines is forbidden, use tasks explicitly.')
    def enough():
        over = [t for t in tasks if t.done()]
        if len(over) == len(tasks):
            return True
        if return_when == FIRST_EXCEPTION:
            return any(not t.cancelled() and t.exception() for t in over)
        return return_when == FIRST_COMPLETED and bool(over)
    change = Event()
    def look(task):
        if enough():
            change.set()
    if not enough():
        for t in tasks:
            t.add_done_callback(look)
        try:
            await _wait_for(change.wait(), timeout)
        except _Small:
            pass
        finally:
            for t in tasks:
                t.remove_done_callback(look)
    done = {t for t in tasks if t.done()}
    return done, tasks - done
async def shield(arg):
    task = ensure_future(arg)
    await wait([task])
    return task.result()
class as_completed:
    def __init__(self, aws, *, timeout=None):
        self._left = [ensure_future(a) for a in aws]
        self._over = Queue()
        self._until = None if timeout is None else monotonic() + timeout
        for t in self._left:
            t.add_done_callback(self._over.put_nowait)
        self._more = len(self._left)
    async def _next(self):
        return await wait_for(self._over.get(), None if self._until is None else max(0, self._until - monotonic()))
    async def _value(self):
        return (await self._next()).result()
    def _count(self, end):
        if not self._more:
            raise end
        self._more -= 1
    def __iter__(self):
        return self
    def __next__(self):
        self._count(StopIteration)
        return self._value()
    def __aiter__(self):
        return self
    async def __anext__(self):
        self._count(StopAsyncIteration)
        return await self._next()
class Timeout:
    def __init__(self, when):
        self._when = when
        self._late = False
        self._alarm = None
    def when(self):
        return self._when
    def expired(self):
        return self._late
    def reschedule(self, when):
        if self._alarm:
            self._alarm.cancel()
        self._when = when
        self._alarm = None if when is None else get_running_loop().call_at(when, self._fire)
    def _fire(self):
        self._late = True
        self._task.cancel()
    async def __aenter__(self):
        self._task = current_task()
        self.reschedule(self._when)
        return self
    async def __aexit__(self, kind, error, trace):
        if self._alarm:
            self._alarm.cancel()
        if self._late and kind is CancelledError:
            raise TimeoutError from error
def timeout(delay):
    return Timeout(None if delay is None else monotonic() + delay)
def timeout_at(when):
    return Timeout(when)
async def to_thread(func, /, *args, **kwargs):
    from threading import Thread
    out = []
    def work():
        try:
            out.append((func(*args, **kwargs), None))
        except Exception as e:
            out.append((None, e))
    Thread(target=work, daemon=True).start()
    while not out:
        await sleep(0.002)
    value, error = out[0]
    if error:
        raise error
    return value

class Future:
    def __init__(self, *, loop=None):
        self._over = Event()
        self._value = None
        self._error = None
        self._calls = []
    def _end(self, value, error):
        if self.done():
            raise InvalidStateError('invalid state')
        self._value, self._error = value, error
        self._over.set()
        for fn in self._calls:
            get_event_loop().call_soon(fn, self)
    def set_result(self, result):
        self._end(result, None)
    def set_exception(self, exception):
        self._end(None, exception() if isinstance(exception, type) else exception)
    def cancel(self, msg=None):
        if self.done():
            return False
        self._end(None, CancelledError())
        return True
    def done(self):
        return self._over.is_set()
    def cancelled(self):
        return isinstance(self._error, CancelledError)
    def result(self):
        if not self.done():
            raise InvalidStateError('Result is not set.')
        if self._error:
            raise self._error
        return self._value
    def exception(self):
        if not self.done():
            raise InvalidStateError('Exception is not set.')
        if self.cancelled():
            raise self._error
        return self._error
    def add_done_callback(self, fn, *, context=None):
        if self.done():
            get_event_loop().call_soon(fn, self)
        else:
            self._calls.append(fn)
    def remove_done_callback(self, fn):
        n = self._calls.count(fn)
        self._calls = [f for f in self._calls if f is not fn]
        return n
    def __iter__(self):
        yield from self._over.wait()
        return self.result()
    __await__ = __iter__

class TimerHandle:
    def __init__(self, delay, fn, args):
        self._off = False
        self._task = _task(self._go(delay, fn, args))
    async def _go(self, delay, fn, args):
        if delay > 0:
            await _pause(delay)
        if not self._off:
            fn(*args)
    def cancel(self):
        self._off = True
        self._task.cancel()
    def cancelled(self):
        return self._off
class AbstractEventLoop:
    _set = _closed = False
    def create_task(self, coro, *, name=None, context=None):
        return _start(coro, name)
    def create_future(self):
        return Future()
    def run_until_complete(self, future):
        return _finish(ensure_future(future))
    def run_forever(self):
        _loop().run_forever()
    def stop(self):
        _loop().stop()
    def close(self):
        self._closed = True
    def is_closed(self):
        return self._closed
    def is_running(self):
        return _running()
    def time(self):
        return monotonic()
    def call_soon(self, callback, *args, context=None):
        return TimerHandle(0, callback, args)
    call_soon_threadsafe = call_soon
    def call_later(self, delay, callback, *args, context=None):
        return TimerHandle(delay, callback, args)
    def call_at(self, when, callback, *args, context=None):
        return TimerHandle(when - monotonic(), callback, args)
    def run_in_executor(self, executor, func, *args):
        return _start(to_thread(func, *args))
    def add_signal_handler(self, sig, callback, *args):
        signal.signal(sig, lambda *_: self.call_soon(callback, *args))
    def remove_signal_handler(self, sig):
        signal.signal(sig, signal.default_int_handler if sig == signal.SIGINT else signal.SIG_DFL)
        return True
    def set_exception_handler(self, handler):
        _loop().set_exception_handler(handler)
    def get_exception_handler(self):
        return _loop().get_exception_handler()
    def set_debug(self, enabled):
        pass
_one = AbstractEventLoop()
def get_running_loop():
    if not _running():
        raise RuntimeError('no running event loop')
    return _one
def get_event_loop():
    return _one
def new_event_loop():
    global _one
    _one = AbstractEventLoop()
    return _one
def set_event_loop(loop):
    pass
# Ctrl+C ends the main task first, so that what stands behind finally is still done.
def _finish(task):
    try:
        return _until(task)
    except KeyboardInterrupt:
        task.cancel()
        try:
            _until(task)
        except CancelledError:
            pass
        raise
async def _main(coro):
    me = current_task()
    try:
        return await coro
    finally:
        rest = [t for t in _open() if t is not me]
        if rest:
            await _pause(0)
            for t in rest:
                t.cancel()
            await _gather(*rest, return_exceptions=True)
def run(main, *, debug=None, loop_factory=None):
    if _running():
        raise RuntimeError('asyncio.run() cannot be called from a running event loop')
    if not iscoroutine(main):
        raise ValueError(f'a coroutine was expected, got {main!r}')
    return _finish(_start(_main(main)))
class _Later:
    def __init__(self, task):
        self._task = task
    def done(self):
        return self._task.done()
    def cancel(self):
        return self._task.cancel()
    def result(self, timeout=None):
        from time import sleep
        end = None if timeout is None else monotonic() + timeout
        while not self._task.done():
            if end is not None and monotonic() >= end:
                raise TimeoutError
            sleep(0.001)
        return self._task.result()
def run_coroutine_threadsafe(coro, loop):
    return _Later(_start(coro))

class QueueEmpty(Exception):
    pass
class QueueFull(Exception):
    pass
class Queue:
    def __init__(self, maxsize=0):
        self._maxsize = maxsize
        self._items = []
        self._change = Event()
        self._open = 0
    @property
    def maxsize(self):
        return self._maxsize
    def qsize(self):
        return len(self._items)
    def empty(self):
        return not self._items
    def full(self):
        return 0 < self._maxsize <= len(self._items)
    def _put(self, item):
        self._items.append(item)
    def _get(self):
        return self._items.pop(0)
    async def put(self, item):
        while self.full():
            self._change.clear()
            await self._change.wait()
        self.put_nowait(item)
    def put_nowait(self, item):
        if self.full():
            raise QueueFull
        self._open += 1
        self._put(item)
        self._change.set()
    async def get(self):
        while not self._items:
            self._change.clear()
            await self._change.wait()
        return self.get_nowait()
    def get_nowait(self):
        if not self._items:
            raise QueueEmpty
        item = self._get()
        self._change.set()
        return item
    def task_done(self):
        if self._open <= 0:
            raise ValueError('task_done() called too many times')
        self._open -= 1
        self._change.set()
    async def join(self):
        while self._open > 0:
            self._change.clear()
            await self._change.wait()
class LifoQueue(Queue):
    def _get(self):
        return self._items.pop()
class PriorityQueue(Queue):
    def _get(self):
        return self._items.pop(self._items.index(min(self._items)))
class Semaphore:
    def __init__(self, value=1):
        if value < 0:
            raise ValueError('Semaphore initial value must be >= 0')
        self._value = value
        self._change = Event()
    def locked(self):
        return self._value <= 0
    async def acquire(self):
        while self._value <= 0:
            self._change.clear()
            await self._change.wait()
        self._value -= 1
        return True
    def release(self):
        self._value += 1
        self._change.set()
    async def __aenter__(self):
        await self.acquire()
    async def __aexit__(self, *args):
        self.release()
class BoundedSemaphore(Semaphore):
    def __init__(self, value=1):
        super().__init__(value)
        self._most = value
    def release(self):
        if self._value >= self._most:
            raise ValueError('BoundedSemaphore released too many times')
        super().release()
class Condition:
    def __init__(self, lock=None):
        self._lock = lock or Lock()
        self._room = []
        self.locked = self._lock.locked
        self.acquire = self._lock.acquire
        self.release = self._lock.release
    async def __aenter__(self):
        await self._lock.acquire()
    async def __aexit__(self, *args):
        self._lock.release()
    async def wait(self):
        if not self._lock.locked():
            raise RuntimeError('cannot wait on un-acquired lock')
        me = Event()
        self._room.append(me)
        self._lock.release()
        try:
            await me.wait()
        finally:
            await self._lock.acquire()
        return True
    async def wait_for(self, predicate):
        while not (value := predicate()):
            await self.wait()
        return value
    def notify(self, n=1):
        if not self._lock.locked():
            raise RuntimeError('cannot notify on un-acquired lock')
        for _ in range(min(n, len(self._room))):
            self._room.pop(0).set()
    def notify_all(self):
        self.notify(len(self._room))
class TaskGroup:
    def __init__(self):
        self._tasks = []
    async def __aenter__(self):
        return self
    def create_task(self, coro, *, name=None, context=None):
        task = create_task(coro, name=name)
        self._tasks.append(task)
        return task
    def _stop(self):
        for t in self._tasks:
            t.cancel()
    async def __aexit__(self, kind, error, trace):
        if error is not None:
            self._stop()
        # One of them may start others while the rest ends.
        while rest := [t for t in self._tasks if not t.done()]:
            try:
                done, _ = await wait(rest, return_when=FIRST_EXCEPTION)
            except CancelledError:
                self._stop()
                await _gather(*rest, return_exceptions=True)
                raise
            if any(not t.cancelled() and t.exception() for t in done):
                self._stop()
        errors = [error] if isinstance(error, Exception) else []
        errors += [t.exception() for t in self._tasks if not t.cancelled() and t.exception()]
        if errors:
            raise ExceptionGroup('unhandled errors in a TaskGroup', errors)
`);

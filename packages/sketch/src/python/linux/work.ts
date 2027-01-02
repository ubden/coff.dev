import { Op } from '../code.ts';
import { wait, type Steps } from '../later.ts';
import { computer, field, float, int, kind } from '../native.ts';
import { compare } from '../operate.ts';
import type { Runner } from '../runner.ts';
import * as V from '../value.ts';
import { Class, Instance, raise, RUNTIME_ERROR, VALUE_ERROR, type Value } from '../value.ts';
import { ending } from './trace.ts';

/** threading, queue, logging and other modules that keep a program in order. */

/** The moment until which somebody waits. None: for ever. */
export const until = (m: Runner, seconds: Value): number => (seconds === null || seconds === undefined ? Infinity : m.time + Math.max(0, float(seconds)) * 1e6);

// ---- threading

/** Something that has happened or not. */
export class Flag extends Instance {
  on = false;
}
export const EVENT: Class = kind('Event()', (_: Runner, cls: Class) => new Flag(cls), {
  __module__: 'threading',
  'set()': (_: Runner, self: Flag) => void (self.on = true),
  'clear()': (_: Runner, self: Flag) => void (self.on = false),
  'is_set()': (_: Runner, self: Flag) => self.on,
  'isSet()': (_: Runner, self: Flag) => self.on,
  *'wait(timeout=None)'(m: Runner, self: Flag, seconds: Value): Steps {
    if (self.on) return true;
    return (yield* wait(until(m, seconds), () => (self.on ? true : undefined))) === true;
  },
});
class Lock extends Instance {
  /** The thread that holds it, and how many times. */
  owner = 0;
  deep = 0;
  readonly again: boolean;
  constructor(cls: Class, again: boolean) {
    super(cls);
    this.again = again;
  }
}
function* acquire(m: Runner, self: Lock, waits: Value, seconds: Value): Steps<boolean> {
  const me = m.threads.id;
  const take = (): boolean | undefined => {
    if (self.deep && !(self.again && self.owner === me)) return undefined;
    self.owner = me;
    self.deep++;
    return true;
  };
  if (take()) return true;
  if (!m.truth(waits)) return false;
  const stuck = !self.again && self.owner === me && m.others.length === 0;
  if (stuck && float(seconds) < 0) m.world.note('locked', 'Program kendi tuttuğu kilidi bir daha bekliyor, bu yüzden hiç ilerlemez. release() unutulmuş olabilir. with lock: yazarsan kilit kendiliğinden açılır.', 'The program waits for a lock that it holds itself, so it never goes on. Maybe release() is missing. With "with lock:" the lock opens by itself.');
  return (yield* wait(float(seconds) < 0 ? Infinity : until(m, seconds), take)) === true;
}
const release = (m: Runner, self: Lock): void => {
  if (!self.deep) raise(RUNTIME_ERROR, self.again ? 'cannot release un-acquired lock' : 'release unlocked lock');
  if (self.again && self.owner !== m.threads.id) raise(RUNTIME_ERROR, 'cannot release un-acquired lock');
  self.deep--;
};
const lock = (name: string, again: boolean): Class => kind(name, (_: Runner, cls: Class) => new Lock(cls, again), {
  __module__: '_thread',
  *'acquire(blocking=True, timeout=-1)'(m: Runner, self: Lock, waits: Value, seconds: Value): Steps {
    return yield* acquire(m, self, waits, seconds);
  },
  'release()': release,
  'locked()': (_: Runner, self: Lock) => self.deep > 0,
  *'__enter__()'(m: Runner, self: Lock): Steps {
    return yield* acquire(m, self, true, -1);
  },
  '__exit__(*args)': release,
});
class Count extends Instance {
  n: number;
  readonly most: number;
  constructor(cls: Class, n: number, most: number) {
    super(cls);
    this.n = n;
    this.most = most;
  }
}
function* down(m: Runner, self: Count, waits: Value, seconds: Value): Steps<boolean> {
  const take = () => (self.n > 0 ? (self.n--, true) : undefined);
  if (take()) return true;
  return m.truth(waits) && (yield* wait(until(m, seconds), take)) === true;
}
const up = (_: Runner, self: Count, n: Value = 1): void => {
  if (self.n + int(n) > self.most) raise(VALUE_ERROR, 'Semaphore released too many times');
  self.n += int(n);
};
const semaphore = (name: string, bound: boolean): Class => kind(`${name}(value=1)`, (_: Runner, cls: Class, n: Value) => (int(n) < 0 ? raise(VALUE_ERROR, 'semaphore initial value must be >= 0') : new Count(cls, int(n), bound ? int(n) : Infinity)), {
  __module__: 'threading',
  *'acquire(blocking=True, timeout=None)'(m: Runner, self: Count, waits: Value, seconds: Value): Steps {
    return yield* down(m, self, waits, seconds);
  },
  'release(n=1)': up,
  *'__enter__()'(m: Runner, self: Count): Steps {
    return yield* down(m, self, true, null);
  },
  '__exit__(*args)': (m: Runner, self: Count) => up(m, self),
});
/** More would only be a program that starts threads without end. */
const MOST = 200;
/** Starts a function next to the program. `daemon`: it ends together with the program. */
export function beside(m: Runner, fn: Value, daemon: boolean, args: Value[] = []): number {
  if (m.others.length > MOST) V.hinted(RUNTIME_ERROR, `Aynı anda ${MOST} iş parçacığı çalışıyor. start() bir döngünün içinde kalmış olabilir.`, `${MOST} threads are running at the same time. Maybe start() stands in a loop.`, "can't start new thread");
  const id = m.spawn(fn, args) as number;
  if (daemon) ending(m).daemons.add(id);
  return id;
}
computer('threading', {
  Event: EVENT, Lock: lock('Lock', false), RLock: lock('RLock', true), Semaphore: semaphore('Semaphore', false), BoundedSemaphore: semaphore('BoundedSemaphore', true), TIMEOUT_MAX: 9223372036,
  '_start(fn, daemon)': (m: Runner, fn: Value, daemon: Value) => beside(m, fn, m.truth(daemon)),
  // start() comes back when the new thread is at work.
  *'_begun(thread)'(m: Runner, t: Instance): Steps {
    return yield* wait(m.time + 5000, () => (t.attrs.get('ident') === null ? undefined : true));
  },
  'get_ident()': (m: Runner) => m.threads.id + 0x7f0000000000,
  'get_native_id()': (m: Runner) => m.threads.id + 1234,
}, `
import sys
_alive = {}
_names = 0
class local:
    def __getattr__(self, name):
        try:
            return self.__dict__['_all'][get_ident()][name]
        except KeyError:
            raise AttributeError(f"'_thread._local' object has no attribute '{name}'") from None
    def __setattr__(self, name, value):
        self.__dict__.setdefault('_all', {}).setdefault(get_ident(), {})[name] = value
class Thread:
    def __init__(self, group=None, target=None, name=None, args=(), kwargs=None, *, daemon=None):
        global _names
        if name is None:
            _names += 1
            name = f'Thread-{_names}' + (f" ({getattr(target, '__name__', '')})" if target is not None and hasattr(target, '__name__') else '')
        self._target = target
        self._name = str(name)
        self._args = args
        self._kwargs = kwargs or {}
        self._daemon = current_thread().daemon if daemon is None else daemon
        self._started = False
        self._done = Event()
        self.ident = None
    @property
    def name(self):
        return self._name
    @name.setter
    def name(self, value):
        self._name = str(value)
    @property
    def daemon(self):
        return self._daemon
    @daemon.setter
    def daemon(self, value):
        if self._started:
            raise RuntimeError('cannot set daemon status of active thread')
        self._daemon = value
    def setDaemon(self, value):
        self.daemon = value
    def start(self):
        if not hasattr(self, '_done'):
            raise RuntimeError('thread.__init__() not called')
        if self._started:
            raise RuntimeError('threads can only be started once')
        self._started = True
        _start(self._bootstrap_inner, self._daemon)
        _begun(self)
    def run(self):
        if self._target is not None:
            self._target(*self._args, **self._kwargs)
    def _bootstrap_inner(self):
        self.ident = get_ident()
        _alive[self.ident] = self
        try:
            self.run()
        except SystemExit:
            pass
        except BaseException as e:
            excepthook(type('ExceptHookArgs', (), {'exc_type': type(e), 'exc_value': e, 'exc_traceback': e.__traceback__, 'thread': self}))
        finally:
            self._done.set()
            _alive.pop(self.ident, None)
    def join(self, timeout=None):
        if not self._started:
            raise RuntimeError('cannot join thread before it is started')
        if self is current_thread():
            raise RuntimeError('cannot join current thread')
        self._done.wait(timeout)
    def is_alive(self):
        return self._started and not self._done.is_set()
    def __repr__(self):
        return f"<{type(self).__name__}({self._name}, {'initial' if not self._started else 'started' if self.is_alive() else 'stopped'}{' daemon' if self._daemon else ''}{'' if self.ident is None else f' {self.ident}'})>"
class _MainThread(Thread):
    def __init__(self):
        self._name = 'MainThread'
        self._daemon = False
        self._started = True
        self._done = Event()
        self.ident = get_ident()
_main = _MainThread()
_alive[_main.ident] = _main
def excepthook(args):
    import traceback
    print(f'Exception in thread {args.thread.name}:\\n{traceback.format_exc()}', end='')
def current_thread():
    return _alive.get(get_ident(), _main)
def main_thread():
    return _main
def active_count():
    return len(_alive)
def enumerate():
    return list(_alive.values())
class Timer(Thread):
    def __init__(self, interval, function, args=None, kwargs=None):
        Thread.__init__(self)
        self.interval = interval
        self.function = function
        self.args = args if args is not None else []
        self.kwargs = kwargs if kwargs is not None else {}
        self.finished = Event()
    def cancel(self):
        self.finished.set()
    def run(self):
        self.finished.wait(self.interval)
        if not self.finished.is_set():
            self.function(*self.args, **self.kwargs)
        self.finished.set()
class Condition:
    def __init__(self, lock=None):
        self._lock = RLock() if lock is None else lock
        self._waiters = []
        self.acquire = self._lock.acquire
        self.release = self._lock.release
    def __enter__(self):
        return self._lock.__enter__()
    def __exit__(self, *args):
        self._lock.release()
    def wait(self, timeout=None):
        me = Event()
        self._waiters.append(me)
        self._lock.release()
        try:
            got = me.wait(timeout)
            if not got and me in self._waiters:
                self._waiters.remove(me)
            return got
        finally:
            self._lock.acquire()
    def wait_for(self, predicate, timeout=None):
        from time import monotonic
        end = None if timeout is None else monotonic() + timeout
        result = predicate()
        while not result:
            left = None if end is None else end - monotonic()
            if left is not None and left <= 0:
                break
            self.wait(left)
            result = predicate()
        return result
    def notify(self, n=1):
        for me in self._waiters[:n]:
            self._waiters.remove(me)
            me.set()
    def notify_all(self):
        self.notify(len(self._waiters))
class BrokenBarrierError(RuntimeError):
    pass
class Barrier:
    def __init__(self, parties, action=None, timeout=None):
        self.parties = parties
        self._action = action
        self._timeout = timeout
        self.n_waiting = 0
        self._gate = Event()
    def wait(self, timeout=None):
        i, gate = self.n_waiting, self._gate
        self.n_waiting += 1
        if self.n_waiting == self.parties:
            if self._action:
                self._action()
            self.n_waiting = 0
            self._gate = Event()
            gate.set()
        elif not gate.wait(self._timeout if timeout is None else timeout):
            raise BrokenBarrierError
        return i
`);

// ---- queue

const EMPTY = new Class('Empty', [V.EXCEPTION], new Map<string, Value>([['__module__', '_queue']]));
const FULL = new Class('Full', [V.EXCEPTION], new Map<string, Value>([['__module__', 'queue']]));
type Order = 'fifo' | 'lifo' | 'priority';
class Queue extends Instance {
  readonly list: Value[] = [];
  readonly most: number;
  readonly order: Order;
  /** Given out and not yet reported as done. */
  open = 0;
  constructor(cls: Class, most: number, order: Order) {
    super(cls);
    this.most = most;
    this.order = order;
  }
  put(m: Runner, v: Value): void {
    this.open++;
    const i = this.order === 'priority' ? this.list.findIndex((x) => compare(m, Op.LT, v, x)) : -1;
    if (i < 0) this.list.push(v);
    else this.list.splice(i, 0, v);
  }
}
function* put(m: Runner, self: Queue, v: Value, waits: Value, seconds: Value): Steps {
  const room = () => (self.most <= 0 || self.list.length < self.most ? true : undefined);
  if (!room() && (!m.truth(waits) || (yield* wait(until(m, seconds), room)) !== true)) raise(FULL);
  self.put(m, v);
  return null;
}
function* get(m: Runner, self: Queue, waits: Value, seconds: Value): Steps {
  const any = () => (self.list.length ? true : undefined);
  if (!any() && (!m.truth(waits) || (yield* wait(until(m, seconds), any)) !== true)) raise(EMPTY);
  return self.order === 'lifo' ? self.list.pop() : self.list.shift();
}
const queue = (name: string, order: Order): Class => kind(`${name}(maxsize=0)`, (_: Runner, cls: Class, most: Value) => new Queue(cls, int(most), order), {
  __module__: 'queue',
  *'put(item, block=True, timeout=None)'(m: Runner, self: Queue, v: Value, waits: Value, seconds: Value): Steps {
    return yield* put(m, self, v, waits, seconds);
  },
  *'put_nowait(item)'(m: Runner, self: Queue, v: Value): Steps {
    return yield* put(m, self, v, false, null);
  },
  *'get(block=True, timeout=None)'(m: Runner, self: Queue, waits: Value, seconds: Value): Steps {
    return yield* get(m, self, waits, seconds);
  },
  *'get_nowait()'(m: Runner, self: Queue): Steps {
    return yield* get(m, self, false, null);
  },
  'qsize()': (_: Runner, self: Queue) => self.list.length,
  'empty()': (_: Runner, self: Queue) => !self.list.length,
  'full()': (_: Runner, self: Queue) => self.most > 0 && self.list.length >= self.most,
  'task_done()': (_: Runner, self: Queue) => (self.open ? void self.open-- : raise(VALUE_ERROR, 'task_done() called too many times')),
  *'join()'(_: Runner, self: Queue): Steps {
    yield* wait(Infinity, () => (self.open ? undefined : true));
    return null;
  },
  maxsize: field((_, self: Queue) => self.most),
  queue: field((_, self: Queue) => self.list),
});
computer('queue', { Empty: EMPTY, Full: FULL, Queue: queue('Queue', 'fifo'), SimpleQueue: queue('SimpleQueue', 'fifo'), LifoQueue: queue('LifoQueue', 'lifo'), PriorityQueue: queue('PriorityQueue', 'priority') });
computer('_thread', {
  LockType: lock('lock', false), error: RUNTIME_ERROR,
  'allocate_lock()': (_: Runner) => new Lock(lock('lock', false), false),
  'get_ident()': (m: Runner) => m.threads.id + 0x7f0000000000,
  'start_new_thread(function, args, kwargs=None, /)': (m: Runner, fn: Value, args: Value) => beside(m, fn, true, [...m.items(args)!]),
  'exit()': () => raise(V.SYSTEM_EXIT),
});

// ---- pprint, timeit

computer('pprint', {}, `
import sys
def _plain(o, sort):
    if type(o) is dict:
        keys = sorted(o, key=lambda k: (type(k).__name__, k)) if sort else o
        return '{' + ', '.join(f'{k!r}: {_plain(o[k], sort)}' for k in keys) + '}'
    if type(o) is list:
        return '[' + ', '.join(_plain(x, sort) for x in o) + ']'
    if type(o) is tuple and o:
        return '(' + ', '.join(_plain(x, sort) for x in o) + (',)' if len(o) == 1 else ')')
    return repr(o)
# What fits into the line stays in it. Else every item gets a line of its own.
def _show(o, at, behind, step, width, sort):
    words = _plain(o, sort)
    if len(words) <= width - at - behind or not o or type(o) not in (dict, list, tuple, set):
        return words
    items = sorted(o, key=lambda k: (type(k).__name__, k)) if type(o) is set or (type(o) is dict and sort) else list(o)
    out = []
    for i, x in enumerate(items):
        end = behind + 1 if i == len(items) - 1 else 1
        if type(o) is dict:
            out.append(f'{x!r}: ' + _show(o[x], at + step + len(repr(x)) + 2, end, step, width, sort))
        else:
            out.append(_show(x, at + step, end, step, width, sort))
    first, last = {dict: '{}', set: '{}', list: '[]', tuple: '()'}[type(o)]
    if type(o) is tuple and len(o) == 1:
        last = ',)'
    return first + ' ' * (step - 1) + (',\\n' + ' ' * (at + step)).join(out) + last
def pformat(object, indent=1, width=80, depth=None, *, compact=False, sort_dicts=True, underscore_numbers=False):
    return _show(object, 0, 0, indent, width, sort_dicts)
def pprint(object, stream=None, indent=1, width=80, depth=None, *, compact=False, sort_dicts=True, underscore_numbers=False):
    print(pformat(object, indent, width, sort_dicts=sort_dicts), file=stream or sys.stdout)
def pp(object, *args, sort_dicts=False, **kwargs):
    pprint(object, *args, sort_dicts=sort_dicts, **kwargs)
class PrettyPrinter:
    def __init__(self, indent=1, width=80, depth=None, stream=None, *, compact=False, sort_dicts=True, underscore_numbers=False):
        self._how = {'indent': indent, 'width': width, 'sort_dicts': sort_dicts}
        self._stream = stream
    def pformat(self, object):
        return pformat(object, **self._how)
    def pprint(self, object):
        pprint(object, self._stream, **self._how)
`);
computer('timeit', {}, `
from time import perf_counter as default_timer
def timeit(stmt='pass', setup='pass', timer=default_timer, number=1000000, globals=None):
    names = {} if globals is None else globals
    def run(what):
        what() if callable(what) else exec(what, names)
    run(setup)
    start = timer()
    for _ in range(number):
        run(stmt)
    return timer() - start
def repeat(stmt='pass', setup='pass', timer=default_timer, repeat=5, number=1000000, globals=None):
    return [timeit(stmt, setup, timer, number, globals) for _ in range(repeat)]
`);
/** Makes input() remember lines on a real one. Here it does so anyway. */
computer('readline', { 'parse_and_bind(string)': () => null, 'set_completer(function=None)': () => null });

// ---- logging

computer('logging', {}, `
import sys, time
CRITICAL = FATAL = 50
ERROR = 40
WARNING = WARN = 30
INFO = 20
DEBUG = 10
NOTSET = 0
_names = {50: 'CRITICAL', 40: 'ERROR', 30: 'WARNING', 20: 'INFO', 10: 'DEBUG', 0: 'NOTSET'}
BASIC_FORMAT = '%(levelname)s:%(name)s:%(message)s'
def getLevelName(level):
    if level in _names:
        return _names[level]
    for n, name in _names.items():
        if name == level:
            return n
    return f'Level {level}'
def addLevelName(level, name):
    _names[level] = name
def _level(level):
    if isinstance(level, int):
        return level
    for n, name in _names.items():
        if name == level:
            return n
    raise ValueError(f'Unknown level: {level!r}')
_begin = time.time()
class LogRecord:
    def __init__(self, name, level, msg, args, exc_info=None):
        self.name = name
        self.levelno = level
        self.levelname = getLevelName(level)
        self.msg = msg
        self.args = args
        self.created = time.time()
        self.msecs = int(self.created * 1000) % 1000
        self.relativeCreated = (self.created - _begin) * 1000
        self.exc_info = exc_info
        self.exc_text = None
        self.pathname = '/home/pi/main.py'
        self.filename = 'main.py'
        self.module = 'main'
        self.lineno = 0
        self.funcName = ''
        self.process = 1234
        self.processName = 'MainProcess'
        import threading
        self.thread = threading.get_ident()
        self.threadName = threading.current_thread().name
    def getMessage(self):
        msg = str(self.msg)
        if self.args:
            msg = msg % (self.args[0] if len(self.args) == 1 and isinstance(self.args[0], dict) else self.args)
        return msg
class Formatter:
    def __init__(self, fmt=None, datefmt=None, style='%'):
        if style not in '%{$':
            raise ValueError('Style must be one of: %,{,$')
        self._fmt = fmt or {'%': '%(message)s', '{': '{message}', '$': '\${message}'}[style]
        self._style = style
        self.datefmt = datefmt
    def formatTime(self, record, datefmt=None):
        t = time.localtime(record.created)
        return time.strftime(datefmt, t) if datefmt else time.strftime('%Y-%m-%d %H:%M:%S', t) + f',{record.msecs:03}'
    def format(self, record):
        record.message = record.getMessage()
        if 'asctime' in self._fmt:
            record.asctime = self.formatTime(record, self.datefmt)
        if self._style == '%':
            text = self._fmt % record.__dict__
        elif self._style == '{':
            text = self._fmt.format(**record.__dict__)
        else:
            from string import Template
            text = Template(self._fmt).substitute(record.__dict__)
        if record.exc_info:
            text += '\\n' + record.exc_info.rstrip('\\n')
        return text
class Filterer:
    def __init__(self):
        self.filters = []
    def addFilter(self, filter):
        self.filters.append(filter)
    def removeFilter(self, filter):
        self.filters.remove(filter)
    def _pass(self, record):
        return all((f.filter if hasattr(f, 'filter') else f)(record) for f in self.filters)
class Handler(Filterer):
    def __init__(self, level=NOTSET):
        super().__init__()
        self.level = _level(level)
        self.formatter = None
    def setLevel(self, level):
        self.level = _level(level)
    def setFormatter(self, fmt):
        self.formatter = fmt
    def format(self, record):
        return (self.formatter or _plain).format(record)
    def handle(self, record):
        if record.levelno >= self.level and self._pass(record):
            self.emit(record)
    def emit(self, record):
        raise NotImplementedError('emit must be implemented by Handler subclasses')
    def flush(self):
        pass
    def close(self):
        pass
class StreamHandler(Handler):
    terminator = '\\n'
    def __init__(self, stream=None):
        super().__init__()
        self.stream = stream or sys.stderr
    def emit(self, record):
        self.stream.write(self.format(record) + self.terminator)
class FileHandler(Handler):
    def __init__(self, filename, mode='a', encoding=None, delay=False):
        super().__init__()
        self.baseFilename = filename
        self.stream = open(filename, mode, encoding=encoding)
    def emit(self, record):
        self.stream.write(self.format(record) + '\\n')
    def close(self):
        self.stream.close()
class NullHandler(Handler):
    def handle(self, record):
        pass
_plain = Formatter()
_last = StreamHandler()
_last.setLevel(WARNING)
class Logger(Filterer):
    def __init__(self, name, level=NOTSET):
        super().__init__()
        self.name = name
        self.level = _level(level)
        self.parent = None
        self.propagate = True
        self.handlers = []
        self.disabled = False
    def setLevel(self, level):
        self.level = _level(level)
    def getEffectiveLevel(self):
        one = self
        while one:
            if one.level:
                return one.level
            one = one.parent
        return NOTSET
    def isEnabledFor(self, level):
        return level >= self.getEffectiveLevel()
    def addHandler(self, handler):
        if handler not in self.handlers:
            self.handlers.append(handler)
    def removeHandler(self, handler):
        if handler in self.handlers:
            self.handlers.remove(handler)
    def hasHandlers(self):
        one = self
        while one:
            if one.handlers:
                return True
            one = one.parent if one.propagate else None
        return False
    def getChild(self, suffix):
        return getLogger(suffix if self is root else f'{self.name}.{suffix}')
    def log(self, level, msg, *args, exc_info=None, stack_info=False, extra=None):
        if self.disabled or not self.isEnabledFor(level):
            return
        if exc_info:
            import traceback
            exc_info = traceback.format_exception(exc_info) if isinstance(exc_info, BaseException) else traceback.format_exc()
            if not isinstance(exc_info, str):
                exc_info = ''.join(exc_info)
        record = LogRecord(self.name, level, msg, args, exc_info)
        if extra:
            record.__dict__.update(extra)
        if not self._pass(record):
            return
        one, found = self, False
        while one:
            for h in one.handlers:
                found = True
                h.handle(record)
            one = one.parent if one.propagate else None
        if not found:
            _last.handle(record)
    def debug(self, msg, *args, **named):
        self.log(DEBUG, msg, *args, **named)
    def info(self, msg, *args, **named):
        self.log(INFO, msg, *args, **named)
    def warning(self, msg, *args, **named):
        self.log(WARNING, msg, *args, **named)
    warn = warning
    def error(self, msg, *args, **named):
        self.log(ERROR, msg, *args, **named)
    def exception(self, msg, *args, exc_info=True, **named):
        self.log(ERROR, msg, *args, exc_info=exc_info, **named)
    def critical(self, msg, *args, **named):
        self.log(CRITICAL, msg, *args, **named)
    fatal = critical
    def __repr__(self):
        return f'<{type(self).__name__} {self.name} ({getLevelName(self.getEffectiveLevel())})>'
class RootLogger(Logger):
    pass
root = RootLogger('root', WARNING)
_loggers = {}
def getLogger(name=None):
    if not name or name == 'root':
        return root
    if name not in _loggers:
        _loggers[name] = one = Logger(name)
        one.parent = getLogger(name.rpartition('.')[0]) if '.' in name else root
    return _loggers[name]
def basicConfig(*, filename=None, filemode='a', format=None, datefmt=None, style='%', level=None, stream=None, handlers=None, force=False, encoding=None, errors=None):
    if force:
        root.handlers.clear()
    if not root.handlers:
        if handlers is None:
            handlers = [FileHandler(filename, filemode, encoding) if filename else StreamHandler(stream)]
        fmt = Formatter(format or {'%': BASIC_FORMAT, '{': '{levelname}:{name}:{message}', '$': '\${levelname}:\${name}:\${message}'}[style], datefmt, style)
        for h in handlers:
            if h.formatter is None:
                h.setFormatter(fmt)
            root.addHandler(h)
        if level is not None:
            root.setLevel(level)
def _first(work):
    def go(msg, *args, **named):
        if not root.handlers:
            basicConfig()
        work(msg, *args, **named)
    return go
debug, info, warning, error, exception, critical = map(_first, (root.debug, root.info, root.warning, root.error, root.exception, root.critical))
warn, fatal = warning, critical
def log(level, msg, *args, **named):
    if not root.handlers:
        basicConfig()
    root.log(level, msg, *args, **named)
def disable(level=CRITICAL):
    root.disabled = True
def shutdown():
    pass
def captureWarnings(capture):
    pass
`);
computer('logging.handlers', {}, `
from logging import FileHandler, Handler
class RotatingFileHandler(FileHandler):
    def __init__(self, filename, mode='a', maxBytes=0, backupCount=0, encoding=None, delay=False):
        super().__init__(filename, mode, encoding)
        self.maxBytes = maxBytes
        self.backupCount = backupCount
    def emit(self, record):
        import os
        if self.maxBytes > 0 and os.path.getsize(self.baseFilename) + len(self.format(record)) + 1 >= self.maxBytes:
            self.stream.close()
            for i in range(self.backupCount - 1, 0, -1):
                if os.path.exists(f'{self.baseFilename}.{i}'):
                    os.replace(f'{self.baseFilename}.{i}', f'{self.baseFilename}.{i + 1}')
            if self.backupCount > 0:
                os.replace(self.baseFilename, f'{self.baseFilename}.1')
            self.stream = open(self.baseFilename, 'w')
        super().emit(record)
class TimedRotatingFileHandler(FileHandler):
    def __init__(self, filename, when='h', interval=1, backupCount=0, encoding=None, delay=False, utc=False):
        super().__init__(filename, 'a', encoding)
`);

// ---- warnings, csv, argparse, pathlib, sched, inspect

computer('warnings', {
  '_line(depth)': (m: Runner) => {
    const line = m.line;
    return new V.Tuple([line, m.source.split('\n')[line - 1]?.trim() ?? '']);
  },
}, `
import re
_shown = set()
_rules = []
def warn(message, category=None, stacklevel=1, source=None):
    if isinstance(message, Warning):
        category = type(message)
    line, words = _line(stacklevel + 1)
    _say(message, category or UserWarning, '/home/pi/main.py', line, words)
def _say(message, category, file, line, words):
    for action, kind, start in _rules:
        if issubclass(category, kind) and (not start or re.match(start, str(message), re.I)):
            break
    else:
        action = 'ignore' if issubclass(category, (PendingDeprecationWarning, ImportWarning, ResourceWarning)) else 'default'
    if action == 'error':
        raise message if isinstance(message, Warning) else category(message)
    key = (str(message), category, line)
    if action == 'ignore' or (action != 'always' and key in _shown):
        return
    _shown.add(key)
    showwarning(message, category, file, line, line=words)
def formatwarning(message, category, filename, lineno, line=None):
    return f'{filename}:{lineno}: {category.__name__}: {message}\\n' + (f'  {line}\\n' if line else '')
def showwarning(message, category, filename, lineno, file=None, line=None):
    import sys
    sys.stderr.write(formatwarning(message, category, filename, lineno, line))
def simplefilter(action, category=Warning, lineno=0, append=False):
    filterwarnings(action, '', category, append=append)
def filterwarnings(action, message='', category=Warning, module='', lineno=0, append=False):
    _rules.insert(len(_rules) if append else 0, (action, category, message))
def resetwarnings():
    _rules.clear()
class catch_warnings:
    def __init__(self, *, record=False, module=None, action=None, category=Warning):
        self._record = record
        self._action = action
        self._category = category
    def __enter__(self):
        global showwarning
        self._old = list(_rules), showwarning
        if self._action:
            simplefilter(self._action, self._category)
        if self._record:
            seen = []
            showwarning = lambda message, category, *more, **named: seen.append(type('WarningMessage', (), {'message': message, 'category': category}))
            return seen
    def __exit__(self, *args):
        global showwarning
        _rules[:], showwarning = self._old
`);

computer('csv', {}, `
QUOTE_MINIMAL, QUOTE_ALL, QUOTE_NONNUMERIC, QUOTE_NONE = range(4)
class Error(Exception):
    pass
def reader(csvfile, dialect='excel', *, delimiter=',', quotechar='"', skipinitialspace=False, quoting=QUOTE_MINIMAL, lineterminator='\\r\\n', strict=False):
    row, cell, inside, quoted, seen = [], '', False, False, False
    for line in csvfile:
        if not isinstance(line, str):
            raise Error(f'iterator should return strings, not {type(line).__name__} (the file should be opened in text mode)')
        if '"' not in line and quotechar == '"' and not inside and not skipinitialspace and quoting != QUOTE_NONNUMERIC:
            line = line.rstrip('\\r\\n')
            yield line.split(delimiter) if line else []
            continue
        i, n = 0, len(line)
        while i < n:
            c = line[i]
            i += 1
            if inside:
                if c != quotechar:
                    cell += c
                elif line[i:i + 1] == quotechar:
                    cell += c
                    i += 1
                else:
                    inside = False
            elif c == quotechar and not cell and quoting != QUOTE_NONE:
                inside = quoted = True
            elif c == delimiter:
                row.append(float(cell) if quoting == QUOTE_NONNUMERIC and not quoted else cell)
                cell, quoted = '', False
                seen = True
            elif c in '\\r\\n':
                break
            elif not (c == ' ' and skipinitialspace and not cell):
                cell += c
        if not inside:
            if cell or row or quoted or seen:
                row.append(float(cell) if quoting == QUOTE_NONNUMERIC and not quoted else cell)
            yield row
            row, cell, quoted, seen = [], '', False, False
class writer:
    def __init__(self, csvfile, dialect='excel', *, delimiter=',', quotechar='"', quoting=QUOTE_MINIMAL, lineterminator='\\r\\n', escapechar=None):
        self._write = csvfile.write
        self._delimiter = delimiter
        self._quote = quotechar
        self._how = quoting
        self._end = lineterminator
    def _cell(self, v, alone):
        s = '' if v is None else str(v)
        if self._how == QUOTE_NONE:
            return s
        q = self._quote
        if self._how == QUOTE_ALL or (self._how == QUOTE_NONNUMERIC and not isinstance(v, (int, float))) or self._delimiter in s or q in s or '\\n' in s or '\\r' in s or (alone and not s):
            return q + s.replace(q, q + q) + q
        return s
    def writerow(self, row):
        row = list(row)
        return self._write(self._delimiter.join([self._cell(v, len(row) == 1) for v in row]) + self._end)
    def writerows(self, rows):
        for row in rows:
            self.writerow(row)
class DictReader:
    def __init__(self, f, fieldnames=None, restkey=None, restval=None, dialect='excel', **named):
        self._fieldnames = fieldnames
        self.restkey = restkey
        self.restval = restval
        self.reader = reader(f, **named)
        self.line_num = 0
    @property
    def fieldnames(self):
        if self._fieldnames is None:
            self._fieldnames = next(self.reader, None)
        return self._fieldnames
    def __iter__(self):
        return self
    def __next__(self):
        names = self.fieldnames
        row = next(self.reader)
        while not row:
            row = next(self.reader)
        self.line_num += 1
        d = dict(zip(names, row))
        if len(row) > len(names):
            d[self.restkey] = row[len(names):]
        for name in names[len(row):]:
            d[name] = self.restval
        return d
class DictWriter:
    def __init__(self, f, fieldnames, restval='', extrasaction='raise', dialect='excel', **named):
        self.fieldnames = fieldnames
        self.restval = restval
        self.extrasaction = extrasaction
        self.writer = writer(f, **named)
    def writeheader(self):
        return self.writer.writerow(self.fieldnames)
    def writerow(self, d):
        if self.extrasaction == 'raise':
            extra = [k for k in d if k not in self.fieldnames]
            if extra:
                raise ValueError('dict contains fields not in fieldnames: ' + ', '.join(repr(k) for k in extra))
        return self.writer.writerow([d.get(k, self.restval) for k in self.fieldnames])
    def writerows(self, rows):
        for row in rows:
            self.writerow(row)
`);

computer('argparse', {}, `
import sys
SUPPRESS = '==SUPPRESS=='
class ArgumentTypeError(Exception):
    pass
class ArgumentError(Exception):
    pass
class Namespace:
    def __init__(self, **named):
        for k, v in named.items():
            setattr(self, k, v)
    def __repr__(self):
        return f"Namespace({', '.join(f'{k}={v!r}' for k, v in vars(self).items())})"
    def __contains__(self, key):
        return key in vars(self)
class HelpFormatter:
    pass
class ArgumentDefaultsHelpFormatter(HelpFormatter):
    pass
class RawDescriptionHelpFormatter(HelpFormatter):
    pass
class _Action:
    def __init__(self, flags, action, nargs, const, default, type, choices, required, help, metavar, dest):
        self.flags, self.action, self.nargs, self.const, self.type = flags, action, nargs, const, type
        self.choices, self.help, self.metavar = choices, help, metavar
        long = [f for f in flags if f.startswith('--')]
        self.option = bool(flags) and flags[0].startswith('-')
        self.dest = dest or ((long or flags)[0].lstrip('-').replace('-', '_') if self.option else flags[0])
        self.required = required or (not self.option and nargs not in ('?', '*'))
        if action == 'store_true':
            default = False if default is None else default
        if action == 'store_false':
            default = True if default is None else default
        self.default = default
        self.flat = action in ('store_true', 'store_false', 'store_const', 'count', 'help', 'version')
    def shown(self):
        if self.choices is not None and self.metavar is None:
            name = '{' + ','.join(map(str, self.choices)) + '}'
        else:
            name = self.metavar or (self.dest.upper() if self.option else self.dest)
        if self.nargs == '?':
            return f'[{name}]'
        if self.nargs == '*':
            return f'[{name} ...]'
        if self.nargs == '+':
            return f'{name} [{name} ...]'
        return ' '.join([name] * self.nargs) if isinstance(self.nargs, int) else name
class ArgumentParser:
    def __init__(self, prog=None, usage=None, description=None, epilog=None, formatter_class=HelpFormatter, add_help=True, **more):
        self.prog = prog or sys.argv[0].split('/')[-1]
        self.usage, self.description, self.epilog = usage, description, epilog
        self._actions = []
        if add_help:
            self.add_argument('-h', '--help', action='help', help='show this help message and exit')
    def add_argument(self, *flags, action='store', nargs=None, const=None, default=None, type=None, choices=None, required=False, help=None, metavar=None, dest=None, version=None):
        one = _Action(flags, action, nargs, const if action != 'version' else version, default, type, choices, required, help, metavar, dest)
        self._actions.append(one)
        return one
    def add_argument_group(self, title=None, description=None):
        return self
    def add_mutually_exclusive_group(self, required=False):
        return self
    def set_defaults(self, **named):
        for a in self._actions:
            if a.dest in named:
                a.default = named[a.dest]
    def format_usage(self):
        if self.usage:
            return f'usage: {self.usage}\\n'
        parts = []
        for a in [a for a in self._actions if a.option] + [a for a in self._actions if not a.option]:
            text = (a.flags[0] + ('' if a.flat else ' ' + a.shown())) if a.option else a.shown()
            parts.append(text if a.required or not a.option else f'[{text}]')
        return ' '.join(['usage:', self.prog] + parts) + '\\n'
    def format_help(self):
        out = self.format_usage()
        if self.description:
            out += f'\\n{self.description}\\n'
        for title, some in (('positional arguments', [a for a in self._actions if not a.option]), ('options', [a for a in self._actions if a.option])):
            if some:
                out += f'\\n{title}:\\n'
            for a in some:
                left = ', '.join(f if a.flat else f'{f} {a.shown()}' for f in a.flags) if a.option else a.shown()
                help = (a.help or '') % {'default': a.default, 'prog': self.prog} if a.help and '%(' in a.help else a.help or ''
                out += f'  {left:<22}{help}'.rstrip() + '\\n' if len(left) <= 20 or not help else f'  {left}\\n{"":<24}{help}\\n'
        return out + (f'\\n{self.epilog}\\n' if self.epilog else '')
    def print_help(self, file=None):
        print(self.format_help(), end='')
    def print_usage(self, file=None):
        print(self.format_usage(), end='')
    def exit(self, status=0, message=None):
        if message:
            sys.stderr.write(message)
        sys.exit(status)
    def error(self, message):
        self.print_usage()
        self.exit(2, f'{self.prog}: error: {message}\\n')
    def _value(self, a, text):
        name = '/'.join(a.flags) if a.option else a.metavar or a.dest
        value = text
        if a.type is not None:
            try:
                value = a.type(text)
            except ArgumentTypeError as e:
                self.error(f'argument {name}: {e}')
            except (TypeError, ValueError):
                self.error(f"argument {name}: invalid {getattr(a.type, '__name__', repr(a.type))} value: {text!r}")
        if a.choices is not None and value not in a.choices:
            self.error(f"argument {name}: invalid choice: {value!r} (choose from {', '.join(map(str, a.choices))})")
        return value
    def parse_known_args(self, args=None, namespace=None):
        args = list(sys.argv[1:] if args is None else args)
        out = namespace or Namespace()
        for a in self._actions:
            if a.action not in ('help', 'version') and not hasattr(out, a.dest):
                setattr(out, a.dest, self._value(a, a.default) if isinstance(a.default, str) and a.type else a.default)
        seen, extra, loose = set(), [], []
        options = {f: a for a in self._actions if a.option for f in a.flags}
        number = lambda s: s[1:].replace('.', '', 1).isdigit()
        while args:
            s = args.pop(0)
            if s == '--':
                loose += args
                break
            if not s.startswith('-') or s == '-' or number(s):
                loose.append(s)
                continue
            flag, eq, given = s.partition('=')
            a = options.get(flag)
            if a is None and not s.startswith('--') and s[:2] in options:
                a, given, eq = options[s[:2]], s[2:], '='
                flag = s[:2]
            if a is None and flag.startswith('--'):
                near = [f for f in options if f.startswith(flag)]
                a = options[near[0]] if len(near) == 1 else None
            if a is None:
                extra.append(s)
                continue
            seen.add(a)
            if a.action == 'help':
                self.print_help()
                self.exit()
            if a.action == 'version':
                print(a.const % {'prog': self.prog} if '%(' in a.const else a.const)
                self.exit()
            if a.flat:
                setattr(out, a.dest, {'store_true': True, 'store_false': False, 'store_const': a.const, 'count': (getattr(out, a.dest) or 0) + 1}[a.action])
                continue
            values = [given] if eq else []
            most = {None: 1, '?': 1}.get(a.nargs, a.nargs if isinstance(a.nargs, int) else 1000)
            while not eq and args and len(values) < most and (not args[0].startswith('-') or number(args[0])):
                values.append(args.pop(0))
            if len(values) < (1 if a.nargs in (None, '+') else a.nargs if isinstance(a.nargs, int) else 0):
                self.error(f"argument {'/'.join(a.flags)}: expected {'one argument' if a.nargs is None else 'at least one argument' if a.nargs == '+' else f'{a.nargs} arguments'}")
            values = [self._value(a, v) for v in values]
            value = values if a.nargs not in (None, '?') else values[0] if values else a.const
            setattr(out, a.dest, (getattr(out, a.dest) or []) + [value] if a.action == 'append' else value)
        places = [a for a in self._actions if not a.option]
        for i, a in enumerate(places):
            later = sum(1 for b in places[i + 1:] if b.required)
            n = {None: 1, '?': min(1, max(0, len(loose) - later))}.get(a.nargs, a.nargs if isinstance(a.nargs, int) else max(0, len(loose) - later))
            values, loose = loose[:n], loose[n:]
            if values:
                seen.add(a)
                values = [self._value(a, v) for v in values]
                setattr(out, a.dest, values[0] if a.nargs in (None, '?') else values)
            elif a.nargs == '*' and a.default is None:
                setattr(out, a.dest, [])
        missing = [('/'.join(a.flags) if a.option else a.metavar or a.dest) for a in self._actions if a.required and a not in seen]
        if missing:
            self.error(f"the following arguments are required: {', '.join(missing)}")
        return out, extra + loose
    def parse_args(self, args=None, namespace=None):
        out, extra = self.parse_known_args(args, namespace)
        if extra:
            self.error(f"unrecognized arguments: {' '.join(extra)}")
        return out
`);

computer('pathlib', {}, `
import os
class PurePath:
    def __init__(self, *parts):
        text = os.path.join(*[os.fspath(p) for p in parts]) if parts else '.'
        root = '/' if text.startswith('/') else ''
        self._text = root + '/'.join(p for p in text.split('/') if p and p != '.') or '.'
    def __fspath__(self):
        return self._text
    def __str__(self):
        return self._text
    def as_posix(self):
        return self._text
    def __repr__(self):
        return f'PosixPath({self._text!r})'
    def __truediv__(self, other):
        return type(self)(self._text, other)
    def __rtruediv__(self, other):
        return type(self)(other, self._text)
    def joinpath(self, *others):
        return type(self)(self._text, *others)
    def __eq__(self, other):
        return isinstance(other, PurePath) and self._text == other._text
    def __lt__(self, other):
        return self._text < other._text
    def __hash__(self):
        return hash(self._text)
    @property
    def name(self):
        return '' if self._text in ('/', '.') else self._text.rsplit('/', 1)[-1]
    @property
    def suffix(self):
        return os.path.splitext(self.name)[1]
    @property
    def suffixes(self):
        return ['.' + s for s in self.name.lstrip('.').split('.')[1:]]
    @property
    def stem(self):
        return os.path.splitext(self.name)[0]
    @property
    def parent(self):
        return type(self)(os.path.dirname(self._text) or '.')
    @property
    def parents(self):
        out, p = [], self
        while p.parent != p:
            p = p.parent
            out.append(p)
        return out
    @property
    def parts(self):
        return (('/',) if self._text.startswith('/') else ()) + tuple(p for p in self._text.split('/') if p and p != '.')
    def is_absolute(self):
        return self._text.startswith('/')
    def with_name(self, name):
        return self.parent / name
    def with_suffix(self, suffix):
        return self.parent / (self.stem + suffix)
    def with_stem(self, stem):
        return self.parent / (stem + self.suffix)
    def relative_to(self, other):
        a, b = self.parts, type(self)(other).parts
        if a[:len(b)] != b:
            raise ValueError(f'{str(self)!r} is not in the subpath of {str(other)!r}')
        return type(self)(*a[len(b):])
    def match(self, pattern):
        import fnmatch
        return fnmatch.fnmatch(self.name, pattern)
class Path(PurePath):
    @classmethod
    def cwd(cls):
        return cls(os.getcwd())
    @classmethod
    def home(cls):
        return cls('/home/pi')
    def exists(self):
        return os.path.exists(self._text)
    def is_file(self):
        return os.path.isfile(self._text)
    def is_dir(self):
        return os.path.isdir(self._text)
    def stat(self):
        return os.stat(self._text)
    def absolute(self):
        return type(self)(os.path.abspath(self._text))
    resolve = absolute
    def expanduser(self):
        return type(self)(os.path.expanduser(self._text))
    def open(self, mode='r', buffering=-1, encoding=None, errors=None, newline=None):
        return open(self._text, mode, buffering, encoding, errors, newline)
    def read_text(self, encoding=None):
        with self.open(encoding=encoding) as f:
            return f.read()
    def write_text(self, data, encoding=None):
        with self.open('w', encoding=encoding) as f:
            return f.write(data)
    def read_bytes(self):
        with self.open('rb') as f:
            return f.read()
    def write_bytes(self, data):
        with self.open('wb') as f:
            return f.write(data)
    def iterdir(self):
        return iter([self / n for n in os.listdir(self._text)])
    def glob(self, pattern):
        import glob
        return iter([type(self)(p) for p in glob.glob(os.path.join(self._text, pattern))])
    def rglob(self, pattern):
        import fnmatch
        for folder, folders, files in os.walk(self._text):
            for n in folders + files:
                if fnmatch.fnmatch(n, pattern):
                    yield type(self)(folder, n)
    def mkdir(self, mode=0o777, parents=False, exist_ok=False):
        if exist_ok and self.is_dir():
            return
        (os.makedirs if parents else os.mkdir)(self._text)
    def rmdir(self):
        os.rmdir(self._text)
    def unlink(self, missing_ok=False):
        if missing_ok and not self.exists():
            return
        os.remove(self._text)
    def rename(self, target):
        os.rename(self._text, target)
        return type(self)(target)
    replace = rename
    def touch(self, mode=0o666, exist_ok=True):
        self.open('a').close()
PosixPath = Path
PurePosixPath = PurePath
`);
computer('sched', {}, `
import time
from collections import namedtuple
Event = namedtuple('Event', 'time, priority, sequence, action, argument, kwargs')
class scheduler:
    def __init__(self, timefunc=time.monotonic, delayfunc=time.sleep):
        self._queue = []
        self._n = 0
        self.timefunc = timefunc
        self.delayfunc = delayfunc
    def enterabs(self, time, priority, action, argument=(), kwargs={}):
        self._n += 1
        event = Event(time, priority, self._n, action, argument, kwargs)
        self._queue.append(event)
        self._queue.sort(key=lambda e: e[:3])
        return event
    def enter(self, delay, priority, action, argument=(), kwargs={}):
        return self.enterabs(self.timefunc() + delay, priority, action, argument, kwargs)
    def cancel(self, event):
        self._queue.remove(event)
    def empty(self):
        return not self._queue
    @property
    def queue(self):
        return list(self._queue)
    def run(self, blocking=True):
        while self._queue:
            event = self._queue[0]
            left = event.time - self.timefunc()
            if left > 0:
                if not blocking:
                    return left
                self.delayfunc(left)
                continue
            self._queue.pop(0)
            event.action(*event.argument, **event.kwargs)
            self.delayfunc(0)
`);
computer('inspect', {
  'isfunction(object)': (_: Runner, v: Value) => v instanceof V.Fn,
  'isclass(object)': (_: Runner, v: Value) => v instanceof Class,
  'ismethod(object)': (_: Runner, v: Value) => v instanceof V.Bound,
  'isgenerator(object)': (_: Runner, v: Value) => V.typeOf(v) === V.GENERATOR,
  'getdoc(object)': (m: Runner, v: Value) => m.look(v, '__doc__') ?? null,
});
computer('types', { FunctionType: V.typeOf(null), SimpleNamespace: null }, `
FunctionType = LambdaType = type(lambda: 0)
MethodType = type(''.join)
BuiltinFunctionType = type(len)
GeneratorType = type(x for x in ())
NoneType = type(None)
class SimpleNamespace:
    def __init__(self, mapping=(), /, **kwargs):
        self.__dict__.update(mapping)
        self.__dict__.update(kwargs)
    def __repr__(self):
        return f"namespace({', '.join(f'{k}={v!r}' for k, v in self.__dict__.items())})"
    def __eq__(self, other):
        return isinstance(other, SimpleNamespace) and self.__dict__ == other.__dict__
`);
computer('__future__', Object.fromEntries(['annotations', 'division', 'print_function', 'absolute_import', 'unicode_literals', 'with_statement', 'generators', 'nested_scopes'].map((n) => [n, true])));
computer('calendar', { January: 1, February: 2, MONDAY: 0, SUNDAY: 6, month_name: ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'], month_abbr: ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], day_name: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'], day_abbr: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] }, `
from datetime import date
def isleap(year):
    return year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)
def weekday(year, month, day):
    return date(year, month, day).weekday()
def monthrange(year, month):
    days = (date(year + month // 12, month % 12 + 1, 1) - date(year, month, 1)).days
    return weekday(year, month, 1), days
def leapdays(y1, y2):
    return sum(isleap(y) for y in range(y1, y2))
def monthcalendar(year, month):
    first, days = monthrange(year, month)
    cells = [0] * first + list(range(1, days + 1))
    cells += [0] * (-len(cells) % 7)
    return [cells[i:i + 7] for i in range(0, len(cells), 7)]
def month(theyear, themonth, w=0, l=0):
    w = max(2, w)
    head = f'{month_name[themonth]} {theyear}'.center(7 * (w + 1) - 1).rstrip()
    rows = [head, ' '.join(d[:w].center(w) for d in day_abbr).rstrip()]
    rows += [' '.join((str(d) if d else '').rjust(w) for d in week).rstrip() for week in monthcalendar(theyear, themonth)]
    return ('\\n' * max(1, l)).join(rows) + '\\n'
def prmonth(theyear, themonth, w=0, l=0):
    print(month(theyear, themonth, w, l), end='')
def timegm(t):
    return (date(t[0], t[1], t[2]).toordinal() - 719163) * 86400 + t[3] * 3600 + t[4] * 60 + t[5]
`);

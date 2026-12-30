import { int, kind, register, text } from '../native.ts';
import { wait, type Steps } from '../later.ts';
import type { Runner } from '../runner.ts';
import { type Class, Dict, hinted, Instance, OS_ERROR, raise, RUNTIME_ERROR, SYSTEM_EXIT, Tuple, TYPE_ERROR, type Value } from '../value.ts';
import { familyOf } from './board.ts';

/** The module _thread: two things of a program at the same time. The runner has the strands themselves. */

class Lock extends Instance {
  held = false;
  /** Threads that wait for it. The first of them gets it as soon as it is given back. */
  readonly queue: object[] = [];
  next: object | undefined;
}
function* acquire(lock: Lock, waits = true): Steps<boolean> {
  if (!lock.held) return (lock.held = true);
  if (!waits) return false;
  const me = {};
  lock.queue.push(me);
  yield* wait(Infinity, () => (lock.next === me ? true : undefined));
  return true;
}
const release = (_: Runner, lock: Lock): void => {
  if (!lock.held) hinted(RUNTIME_ERROR, 'Bu kilit kapalı değil: release() yalnız acquire() çağrıldıktan sonra yazılır.', 'This lock is not held: release() comes only after acquire().');
  lock.next = lock.queue.shift();
  lock.held = lock.next !== undefined;
};
const LOCK = kind('lock()', () => raise(TYPE_ERROR, "cannot create 'lock' instances"), {
  // A real board does not look at the timeout either.
  *'acquire(waitflag=1, timeout=-1, /)'(_: Runner, lock: Lock, waits: Value): Steps {
    return yield* acquire(lock, int(waits) !== 0);
  },
  'release()': release,
  'locked()': (_: Runner, lock: Lock) => lock.held,
  *'__enter__()'(_: Runner, lock: Lock): Steps {
    return yield* acquire(lock);
  },
  '__exit__(*args)': release,
});

/** More would only be a program that starts threads without end. */
const MOST = 16;

register(
  '_thread',
  {
    LockType: LOCK,
    'start_new_thread(function, args, kwargs=None, /)': (m: Runner, fn: Value, args: Value, named: Value) => {
      const list = args instanceof Tuple || Array.isArray(args) ? m.items(args)! : undefined;
      if (!list) return hinted(TYPE_ERROR, 'İkinci değer bir tuple olmalı. Fonksiyon hiç değer almıyorsa (), tek bir değer alıyorsa virgülle (5,) yaz: _thread.start_new_thread(fonksiyon, ())', 'The second value has to be a tuple. Write () for a function without values and (5,) with a comma for a single one: _thread.start_new_thread(function, ())', "object of type 'int' has no len()");
      const { count } = m.threads;
      if (familyOf(m) === 'rp2040' && count > 1) hinted(OS_ERROR, "Pico'nun iki çekirdeği var, ikisi de çalışıyor. Bu yüzden _thread ile aynı anda yalnız bir iş daha başlatılabilir.", 'A Pico has two cores, and both are at work. So only one more thread can run at a time.', 'core1 in use');
      if (count > MOST) hinted(OS_ERROR, `Aynı anda en çok ${MOST} iş çalışabilir. start_new_thread bir döngünün içinde kalmış olabilir.`, `No more than ${MOST} threads can run at a time. Maybe start_new_thread stands in a loop.`, "can't create thread");
      return m.spawn(fn, list.slice(), named instanceof Dict ? new Map([...named.map.values()].map(([k, v]) => [text(k), v])) : undefined);
    },
    'allocate_lock()': () => new Lock(LOCK as Class),
    'get_ident()': (m: Runner) => m.threads.id,
    'exit()': () => raise(SYSTEM_EXIT),
    'stack_size(size=0, /)': () => 4096,
  },
  ['rp2040', 'esp32'],
);

import { takes } from '../core.ts';
import { background, forget } from '../libraries/tools-help.ts';
import type { Library } from '../library.ts';
import { copy, FnRef, Ref, type Machine } from '../machine.ts';
import { crew, ticksOver } from '../tasks.ts';
import { sizeOf, WIDE, type Type } from '../types.ts';
import { fields, handleOf, log, put, thingOf, wake } from './kit.ts';
import { ERRORS } from './mode.ts';

/** esp_event.h: parts of the system tell a loop what has happened, and the loop calls everybody who wants to know. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_NOT_FOUND: MISSING, ESP_ERR_TIMEOUT: LATE } = ERRORS;
const ANY = -1;
const TAG = 'event';
/** The loop of the system: CONFIG_ESP_SYSTEM_EVENT_QUEUE_SIZE, CONFIG_ESP_SYSTEM_EVENT_TASK_STACK_SIZE and the priority from esp_task.h. */
const SYSTEM = { most: 32, stack: 2304, prio: 20, name: 'sys_evt' };

/** Somebody who wants to know. Without a base it is for all events. */
interface Handler {
  run: FnRef;
  arg: unknown;
  base: Ref | undefined;
  id: number;
  /** Registered the older way: found again by its function. */
  old: boolean;
  gone?: boolean;
}
interface Event {
  base: Ref;
  id: number;
  data: unknown;
}
/** What the system itself does with an event, before the program hears of it. */
type Inner = (base: Ref, id: number, data: unknown) => void;
/** Something that the system does by itself at a later moment, in microseconds. */
export interface Plan {
  at: number;
  act: () => void;
}

class Loop {
  readonly most: number;
  readonly events: Event[] = [];
  handlers: Handler[] = [];
  readonly inner: Inner[] = [];
  plans: Plan[] = [];
  /** The event that is being told, and who has not heard of it yet. */
  now: Event | undefined;
  rest: Handler[] = [];
  /** The task that tells. */
  task: unknown;
  /** Moment at which esp_event_loop_run gives up. */
  end = Infinity;
  over = false;
  constructor(most: number) {
    this.most = most;
  }
}

const same = (a: Ref | undefined, b: unknown): boolean => (a ? b instanceof Ref && a.at === b.at && a.i === b.i : !(b instanceof Ref));
const loops = new WeakMap<Machine, Loop>();
const loopOf = (m: Machine, h: unknown): Loop => thingOf(h, Loop) ?? m.stop('Olay döngüsü yok: önce esp_event_loop_create(…) yazılmalı.', 'There is no such event loop: esp_event_loop_create(…) has to come first.');
/** The default loop, for what only works with it. */
const common = (m: Machine): Loop | undefined => {
  const loop = loops.get(m);
  if (!loop) m.world.note('event loop', 'Varsayılan olay döngüsü yok, bu yüzden olaylar kimseye ulaşmaz. app_main içinde önce ESP_ERROR_CHECK(esp_event_loop_create_default()); yaz.', 'There is no default event loop, so events reach nobody. Write ESP_ERROR_CHECK(esp_event_loop_create_default()); first in app_main.');
  return loop;
};

/** What the system has to say. Gives ESP_ERR_INVALID_STATE without the default loop, as esp_event_post does. */
export function post(m: Machine, base: Ref, id: number, data: unknown[] | undefined = undefined): number {
  const loop = common(m);
  if (!loop) return STATE;
  // The parts of the system wait until there is room.
  loop.events.push({ base, id, data: data ? new Ref([data], 0) : 0 });
  wake(m);
  return OK;
}
/** Whether somebody listens to this base. What happens often need not be told to nobody. */
export const heeds = (m: Machine, base: Ref): boolean => loops.get(m)?.handlers.some((h) => !h.base || same(h.base, base)) ?? false;
/** The system itself listens to the default loop. Undefined: there is none. */
export function listen(m: Machine, inner: Inner): number {
  const loop = common(m);
  if (!loop) return STATE;
  loop.inner.push(inner);
  return OK;
}
export function unlisten(m: Machine, inner: Inner): void {
  const list = loops.get(m)?.inner;
  const at = list?.indexOf(inner) ?? -1;
  if (at >= 0) list!.splice(at, 1);
}

/** Does something after so many seconds. The task of the default loop looks after it, so that nothing else has to. */
export function plan(m: Machine, seconds: number, act: () => void): Plan {
  const loop = loops.get(m);
  const p: Plan = { at: m.time + seconds * 1e6, act };
  if (loop) {
    loop.plans.push(p);
    wake(m);
    return p;
  }
  const place = background(m, () => {
    if (m.time < p.at) return;
    forget(m, place);
    p.act();
  });
  return p;
}
/** It is not wanted any more. */
export function drop(m: Machine, p: Plan | undefined): void {
  const loop = loops.get(m);
  if (p) p.act = () => {};
  if (loop) loop.plans = loop.plans.filter((x) => x !== p);
}

/** Events keep a copy of their data: `count` bytes from this address on. */
function taken(m: Machine, from: unknown, t: Type, count: number): unknown {
  if (!(from instanceof Ref) || !count) return 0;
  const of = t.k === 'ptr' || t.k === 'array' ? (t.k === 'ptr' ? t.to : t.of) : undefined;
  const size = of && of.k !== 'void' ? sizeOf(of, WIDE) : 0;
  // A single variable stands alone in its list.
  const single = from.at === m.globals || from.at === m['stack'];
  const items = single ? 1 : size ? Math.max(1, Math.ceil(count / size)) : count;
  return new Ref(from.at.slice(from.i, from.i + items).map(copy), 0);
}

function postTo(m: Machine, loop: Loop, base: unknown, id: number, data: unknown, t: Type, count: number, ticks: number): number {
  takes(m, 40, 12);
  if (!(base instanceof Ref) || id === ANY) return WRONG;
  const event: Event = { base, id, data: taken(m, data, t, count) };
  const add = (): number | undefined => {
    if (loop.events.length >= loop.most) return undefined;
    loop.events.push(event);
    wake(m);
    return OK;
  };
  const done = add();
  if (done !== undefined) return done;
  // A handler that waited for its own loop would wait for ever.
  if (!ticks || loop.task === crew(m).now) return LATE;
  m.wait = { until: ticksOver(m, ticks), each: 1000, late: LATE, test: add };
  return 0;
}

function register(m: Machine, loop: Loop, base: unknown, id: number, run: unknown, arg: unknown, old: boolean, to?: unknown): number {
  takes(m, 60, 15);
  if (!(run instanceof FnRef)) return WRONG;
  const all = !(base instanceof Ref);
  if (all && id !== ANY) {
    log(m, 1, TAG, 'registering to any event base with specific id unsupported');
    return WRONG;
  }
  const known = old && loop.handlers.find((h) => h.old && h.run.fn === run.fn && h.id === id && same(h.base, base));
  if (known) {
    log(m, 2, TAG, 'handler already registered, overwriting');
    known.arg = arg;
    return OK;
  }
  const handler: Handler = { run, arg, base: all ? undefined : base, id, old };
  loop.handlers.push(handler);
  put(to, handleOf(handler));
  return OK;
}
function unregister(m: Machine, loop: Loop, base: unknown, id: number, which: (h: Handler) => boolean): number {
  takes(m, 60, 15);
  if (!(base instanceof Ref) && id !== ANY) {
    log(m, 1, TAG, 'unregistering to any event base with specific id unsupported');
    return WRONG;
  }
  const handler = loop.handlers.find((h) => h.id === id && same(h.base, base) && which(h));
  if (!handler) return MISSING;
  handler.gone = true;
  loop.handlers = loop.handlers.filter((h) => h !== handler);
  return OK;
}
const byRun = (run: unknown) => (h: Handler): boolean => h.old && run instanceof FnRef && h.run.fn === run.fn;
const byHandle = (handle: unknown) => (h: Handler): boolean => handle instanceof Ref && (handle.at[handle.i] as unknown[])[0] === h;

/** Waits for the next function of the program that has to hear of an event, and fills in what it gets. 0: this loop is at its end. */
function next(m: Machine, h: unknown, to: Ref): number {
  const loop = loopOf(m, h);
  loop.task = crew(m).now;
  const look = (): number | undefined => {
    for (;;) {
      if (loop.over) return 0;
      const due = loop.plans.find((p) => p.at <= m.time);
      if (due) {
        loop.plans = loop.plans.filter((p) => p !== due);
        due.act();
        continue;
      }
      const handler = loop.rest.shift();
      if (handler?.gone) continue;
      if (handler) {
        const { base, id, data } = loop.now!;
        fields(to).splice(0, 5, handler.run, handler.arg, base, id, data);
        return 1;
      }
      const event = (loop.now = loop.events.shift());
      if (!event) return undefined;
      // Others may have waited for room.
      if (loop.events.length === loop.most - 1) wake(m);
      for (const inner of [...loop.inner]) inner(event.base, event.id, event.data);
      loop.rest = loop.handlers.filter((x) => !x.base || (same(x.base, event.base) && (x.id === ANY || x.id === event.id)));
    }
  };
  takes(m, 20, 6);
  const now = look();
  if (now !== undefined) return now;
  m.wait = {
    until: loop.end,
    late: 0,
    test: look,
    // Until the next plan. What comes sooner wakes this task up.
    get each() {
      return Math.max(1, Math.min(1e6, ...loop.plans.map((p) => p.at - m.time)));
    },
  };
  return 0;
}

const make = (m: Machine, args: Ref, to: Ref): number => {
  takes(m, 300, 60);
  const loop = new Loop(fields(args)[0] as number);
  put(to, handleOf(loop));
  return OK;
};
const remove = (m: Machine, loop: Loop): number => {
  loop.over = true;
  wake(m);
  return OK;
};

export const EVENT: Library = {
  functions: {
    'esp_err_t __event_make(const esp_event_loop_args_t* args, esp_event_loop_handle_t* to)': make,
    'esp_err_t __event_common(esp_event_loop_handle_t* to)': (m: Machine, to: Ref) => {
      if (loops.has(m)) return STATE;
      const loop = new Loop(SYSTEM.most);
      loops.set(m, loop);
      put(to, handleOf(loop));
      return OK;
    },
    'int __event_next(esp_event_loop_handle_t loop, __event_call_t* to)': next,
    'void __event_end(esp_event_loop_handle_t loop, TickType_t ticks)': (m: Machine, h: unknown, ticks: number) => void (loopOf(m, h).end = ticksOver(m, ticks)),
    'esp_err_t esp_event_loop_delete(esp_event_loop_handle_t loop)': (m: Machine, h: unknown) => remove(m, loopOf(m, h)),
    'esp_err_t esp_event_loop_delete_default()': (m: Machine) => {
      const loop = loops.get(m);
      loops.delete(m);
      return loop ? remove(m, loop) : STATE;
    },
    'esp_err_t esp_event_handler_register(esp_event_base_t base, int32_t id, esp_event_handler_t run, void* arg)': (m: Machine, base: unknown, id: number, run: unknown, arg: unknown) => {
      const loop = common(m);
      return loop ? register(m, loop, base, id, run, arg, true) : STATE;
    },
    'esp_err_t esp_event_handler_register_with(esp_event_loop_handle_t loop, esp_event_base_t base, int32_t id, esp_event_handler_t run, void* arg)': (m: Machine, h: unknown, base: unknown, id: number, run: unknown, arg: unknown) => register(m, loopOf(m, h), base, id, run, arg, true),
    'esp_err_t esp_event_handler_instance_register(esp_event_base_t base, int32_t id, esp_event_handler_t run, void* arg, esp_event_handler_instance_t* to)': (m: Machine, base: unknown, id: number, run: unknown, arg: unknown, to: unknown) => {
      const loop = common(m);
      return loop ? register(m, loop, base, id, run, arg, false, to) : STATE;
    },
    'esp_err_t esp_event_handler_instance_register_with(esp_event_loop_handle_t loop, esp_event_base_t base, int32_t id, esp_event_handler_t run, void* arg, esp_event_handler_instance_t* to)': (m: Machine, h: unknown, base: unknown, id: number, run: unknown, arg: unknown, to: unknown) => register(m, loopOf(m, h), base, id, run, arg, false, to),
    'esp_err_t esp_event_handler_unregister(esp_event_base_t base, int32_t id, esp_event_handler_t run)': (m: Machine, base: unknown, id: number, run: unknown) => {
      const loop = common(m);
      return loop ? unregister(m, loop, base, id, byRun(run)) : STATE;
    },
    'esp_err_t esp_event_handler_unregister_with(esp_event_loop_handle_t loop, esp_event_base_t base, int32_t id, esp_event_handler_t run)': (m: Machine, h: unknown, base: unknown, id: number, run: unknown) => unregister(m, loopOf(m, h), base, id, byRun(run)),
    'esp_err_t esp_event_handler_instance_unregister(esp_event_base_t base, int32_t id, esp_event_handler_instance_t which)': (m: Machine, base: unknown, id: number, which: unknown) => {
      const loop = common(m);
      return !which ? WRONG : loop ? unregister(m, loop, base, id, byHandle(which)) : STATE;
    },
    'esp_err_t esp_event_handler_instance_unregister_with(esp_event_loop_handle_t loop, esp_event_base_t base, int32_t id, esp_event_handler_instance_t which)': (m: Machine, h: unknown, base: unknown, id: number, which: unknown) => (which ? unregister(m, loopOf(m, h), base, id, byHandle(which)) : WRONG),
    'esp_err_t esp_event_post(esp_event_base_t base, int32_t id, any data, size_t count, TickType_t ticks)': (m: Machine, base: unknown, id: number, data: unknown, t: Type, count: number, ticks: number) => {
      const loop = common(m);
      return loop ? postTo(m, loop, base, id, data, t, count, ticks) : STATE;
    },
    'esp_err_t esp_event_post_to(esp_event_loop_handle_t loop, esp_event_base_t base, int32_t id, any data, size_t count, TickType_t ticks)': (m: Machine, h: unknown, base: unknown, id: number, data: unknown, t: Type, count: number, ticks: number) => postTo(m, loopOf(m, h), base, id, data, t, count, ticks),
    'esp_err_t esp_event_isr_post(esp_event_base_t base, int32_t id, any data, size_t count, any woken)': (m: Machine, base: unknown, id: number, data: unknown, t: Type, count: number) => {
      const loop = common(m);
      // Only a number of four bytes has room in the queue itself.
      if (count > 4) return WRONG;
      const e = loop ? postTo(m, loop, base, id, data, t, count, 0) : STATE;
      return e === LATE ? ERRORS.ESP_FAIL : e;
    },
    'esp_err_t esp_event_dump(FILE* stream)': () => OK,
  },
  constants: { ESP_EVENT_ANY_ID: ANY },
  objects: { ESP_EVENT_ANY_BASE: ['esp_event_base_t', () => 0] },
  code: `typedef const char *esp_event_base_t;
typedef void *esp_event_loop_handle_t;
typedef void *esp_event_handler_instance_t;
typedef void (*esp_event_handler_t)(void *arg, esp_event_base_t base, int32_t id, void *data);
struct esp_event_loop_args_t { int32_t queue_size; const char *task_name; UBaseType_t task_priority; uint32_t task_stack_size; BaseType_t task_core_id; };
struct __event_call_t { esp_event_handler_t run; void *arg; esp_event_base_t base; int32_t id; void *data; };
void __event_run(void *loop) {
  __event_call_t c;
  while (__event_next(loop, &c)) c.run(c.arg, c.base, c.id, c.data);
  vTaskDelete(NULL);
}
esp_err_t esp_event_loop_create(const esp_event_loop_args_t *args, esp_event_loop_handle_t *to) {
  if (args == NULL || to == NULL) return ESP_ERR_INVALID_ARG;
  esp_err_t e = __event_make(args, to);
  if (args->task_name != NULL) xTaskCreatePinnedToCore(__event_run, args->task_name, args->task_stack_size, *to, args->task_priority, NULL, args->task_core_id);
  return e;
}
esp_err_t esp_event_loop_create_default() {
  esp_event_loop_handle_t loop;
  esp_err_t e = __event_common(&loop);
  if (e == ESP_OK) xTaskCreatePinnedToCore(__event_run, "${SYSTEM.name}", ${SYSTEM.stack}, loop, ${SYSTEM.prio}, NULL, 0);
  return e;
}
esp_err_t esp_event_loop_run(esp_event_loop_handle_t loop, TickType_t ticks) {
  __event_call_t c;
  __event_end(loop, ticks);
  while (__event_next(loop, &c)) c.run(c.arg, c.base, c.id, c.data);
  return ESP_OK;
}`,
  needs: ['esp_err.h'],
};

import { takes } from './core.ts';
import { appOf } from './idf/mode.ts';
import { bytesAt, putAt } from './libraries/store-bytes.ts';
import { background, forget } from './libraries/tools-help.ts';
import type { Functions, Library } from './library.ts';
import { copy, FnRef, into, Ref, type Machine, type Strand } from './machine.ts';
import { sizeOf, WIDE, type Type } from './types.ts';

/** FreeRTOS, the small operating system of the ESP32: tasks that run side by side, and what they tell each other with. */

/** A wait without an end. */
const EVER = 4294967295;
/** With both cores at work they take turns after so many microseconds. */
const TURN = 50;

/** One function that runs beside the others. */
export class Task {
  readonly name: string;
  readonly stack: number;
  /** The one with the highest number goes first. */
  prio: number;
  /** -1: any. */
  readonly core: number;
  readonly handle: Ref;
  /** Its variables while another one runs. */
  strand: Strand;
  asleep = false;
  gone = false;
  /** A number that others can leave for it, and whether one lies there. */
  news = 0;
  told = false;
  /** When it got its turn, when it was looked at for the last time, and since when it has not rested. */
  since = 0;
  look = 0;
  busy = 0;
  /** Microseconds that it has worked for. */
  ran = 0;
  constructor(name: string, stack: number, prio: number, core: number, strand: Strand) {
    [this.name, this.stack, this.prio, this.core, this.strand] = [name, stack, prio, core, strand];
    this.handle = new Ref([[this]], 0);
  }
}

class Crew {
  readonly m: Machine;
  readonly cores: number;
  /** Microseconds of one tick. */
  readonly tick: number;
  readonly all: Task[] = [];
  now: Task;
  /** The core that the one which runs now is on. */
  core: number;
  private readonly answer = { until: 0, idle: false };
  /** Somebody would have had a turn, but the one that runs wants to be alone. */
  missed = false;
  /** For each core: the task on it, and when it had nothing to do for the last time. */
  on: readonly (Task | undefined)[] = [];
  readonly free = [0, 0];
  /** For each core: the microseconds in which a task worked on it, counted up to `seen`. */
  readonly ran = [0, 0];
  private seen = 0;
  /** The watchdog of a program for ESP-IDF, and when it looks the next time. */
  dog: { due: number; asks: boolean; look: () => void } | undefined;

  constructor(m: Machine) {
    this.m = m;
    const { family, model, set } = m.world.chip;
    this.cores = family === 'rp2040' || ['esp32', 'esp32-s3', 'esp32-p4'].includes(model) ? 2 : 1;
    const app = appOf(m);
    this.tick = family === 'avr' ? 16_000 : 1e6 / (app?.hertz ?? 1000);
    // ESP-IDF calls app_main() on the first core, Arduino its loop() on the second one.
    this.core = family === 'esp32' && !app ? (set?.core ?? this.cores - 1) : 0;
    this.now = new Task(family === 'avr' ? 'IDLE' : app ? 'main' : 'loopTask', app?.stack ?? 8192, family === 'avr' ? 0 : 1, this.core, blank());
    this.all.push(this.now);
    if (family !== 'avr') this.go();
    // On the Uno the tasks begin after setup().
    else m.round = () => ((m.round = undefined), this.go());
  }
  go(): void {
    this.m.turn = () => this.turn();
  }

  add(name: string, stack: number, prio: number, core: number, start: (task: Task) => void): Task {
    const { m } = this;
    const task = new Task(name, stack, prio, core, blank());
    const mine = m.change(task.strand);
    start(task);
    task.strand = m.change(mine);
    [task.since, task.look, task.busy] = [m.time, m.time, m.time];
    this.all.push(task);
    m.waits = true;
    return task;
  }

  private waitOf(t: Task) {
    return t === this.now ? this.m.wait : t.strand.wait;
  }
  /** Looks whether a task that waits can go on. */
  private ready(t: Task): boolean {
    const { m } = this;
    if (t.asleep) return false;
    const w = this.waitOf(t);
    if (!w) return true;
    let value: unknown;
    const late = m.time >= w.until;
    if (w.test && (late || m.time >= t.look)) {
      value = w.test();
      t.look = m.time + (w.each ?? 0);
    }
    if (value === undefined && !late) return false;
    // The strand of the one that runs lies in the machine.
    const strand = t === this.now ? m.change(blank()) : t.strand;
    if (!w.silent) strand.stack[strand.sp++] = value ?? w.late ?? 0;
    strand.wait = undefined;
    if (t === this.now) m.change(strand);
    // The next wait of this task has a time of its own.
    t.look = 0;
    if (!w.busy) t.busy = m.time;
    return true;
  }

  private turn(): { until: number; idle: boolean } {
    const { m, all, cores, answer, free } = this;
    const past = m.time - this.seen;
    this.seen = m.time;
    for (const c of [0, 1]) {
      const t = this.on[c];
      if (!t || (answer.idle && !this.waitOf(t)?.busy)) continue;
      t.ran += past;
      this.ran[c]! += past;
    }
    // While all of them waited, the time went on.
    if (answer.idle) for (const c of [0, 1]) if (!this.on[c]) free[c] = m.time;
    answer.idle = false;
    answer.until = Infinity;
    // Nobody gets a turn in the middle of an interrupt.
    if (m.masked) return (this.missed = true), answer;
    // Those with a high number get first what several wait for.
    const able = [...all].sort((a, b) => b.prio - a.prio).filter((t) => this.ready(t));
    const held = all.filter((t) => !t.asleep && this.waitOf(t)?.busy);
    const chosen: (Task | undefined)[] = [];
    const over: (Task | undefined)[] = [];
    for (let c = cores - 1; c >= 0; c--) {
      const mine = able.filter((t) => (t.core === c || t.core < 0) && !chosen.includes(t));
      if (held.length) {
        over[c] = held.find((t) => (t.core === c || t.core < 0) && !over.includes(t) && !(mine[0] && mine[0].prio >= t.prio));
        if (over[c]) continue;
      }
      const best = mine.filter((t) => t.prio === mine[0]!.prio);
      // Equal ones take turns with each tick.
      chosen[c] = best.find((t) => t === this.now && m.time - t.since < this.tick) ?? best.sort((a, b) => a.since - b.since || Number(a === this.now) - Number(b === this.now))[0];
    }
    const [a, b] = chosen;
    this.on = [a ?? over[0], b ?? over[1]];
    for (const c of [0, 1]) if (!this.on[c]) free[c] = m.time;
    const next = a && b ? (this.now === a ? b : a) : (a ?? b);
    if (m.world.chip.kind === 'fast') m.both = !!(a && b);
    for (const t of all) {
      const w = t.asleep ? undefined : this.waitOf(t);
      if (w) answer.until = Math.min(answer.until, w.until, w.test ? Math.max(m.time + 1, m.time + (w.each ?? 1000)) : Infinity);
    }
    const { dog } = this;
    if (dog && m.time >= dog.due) dog.look();
    if (!next) {
      answer.idle = true;
      // Somebody has to say that it is well, and nobody else would look.
      if (dog && (dog.asks || held.length)) answer.until = Math.min(answer.until, dog.due);
      return answer;
    }
    if (next !== this.now) {
      const old = this.now;
      const strand = m.change(next.strand);
      old.strand = strand;
      this.now = next;
      next.since = m.time;
    } else if (m.time - next.since >= this.tick) next.since = m.time;
    this.core = next === a ? 0 : 1;
    answer.until = Math.min(answer.until, m.time + (a && b ? TURN : Math.max(TURN, this.tick - (m.time - next.since))));
    if (next.core === 0 && cores > 1 && m.world.chip.family === 'esp32' && m.time - next.busy > 5e6 && !appOf(m)) m.world.note('task watchdog', `"${next.name}" görevi 5 saniyedir hiç beklemedi. Gerçek kartta bekçi (task watchdog) kartı yeniden başlatır. Döngünün içine vTaskDelay(1); yaz.`, `The task "${next.name}" has not rested for 5 seconds. On a real board the task watchdog starts the board again. Write vTaskDelay(1); into its loop.`);
    return answer;
  }

  /** A long step that lets the others have a turn in between, like the emptying of the flash. */
  breathe(): void {
    this.now.busy = this.m.time;
    this.free.fill(this.m.time);
  }

  /** Takes a task away for good. */
  end(t: Task): void {
    if (t.gone) return;
    t.gone = t.asleep = true;
    this.all.splice(this.all.indexOf(t), 1);
    if (t === this.now) this.m.wait = { until: Infinity };
  }
}
const blank = (): Strand => ({ stack: [], frames: [], pc: 0, sp: 0, fp: 0, fn: -1, wait: undefined });

const crews = new WeakMap<Machine, Crew>();
/** The core that the program is on right now. */
export const coreNow = (m: Machine): number => crews.get(m)?.core ?? 0;
/** The tasks of a program, or its two cores. */
export const crew = (m: Machine): Crew => {
  let c = crews.get(m);
  if (!c) crews.set(m, (c = new Crew(m)));
  return c;
};

/** From here on no interrupt and no other task comes in between. */
export const alone = (m: Machine): void => void m.masked++;
export const together = (m: Machine): void => {
  m.masked = Math.max(0, m.masked - 1);
  const c = crews.get(m);
  if (m.masked || !c?.missed) return;
  c.missed = false;
  m.waits = true;
};

/** Runs a function beside the others, and after it another one again and again: `setup1()` and `loop1()` of the Pico. */
export function second(m: Machine, setup: FnRef | undefined, loop: FnRef | undefined): void {
  const c = crew(m);
  const rest = () => {
    if (loop) m.begin(loop, [], again);
    else m.wait = { until: Infinity };
  };
  const again = () => {
    m.time += 1;
    rest();
  };
  c.add('core1', 4096, 1, 1, () => (setup ? m.begin(setup, [], rest) : rest()));
}

function create(m: Machine, run: FnRef | 0, name: unknown, stack: number, value: unknown, prio: number, handle: Ref | 0, core: number): number {
  takes(m, 30, 20);
  if (!(run instanceof FnRef)) return m.stop('Görevin fonksiyonu verilmemiş (NULL).', 'The function of the task is missing (NULL).');
  const c = crew(m);
  if (core >= c.cores) {
    m.world.note('one core', `Bu kartın çipinde ${c.cores === 1 ? 'tek çekirdek var' : 'çekirdek 0 ve 1 var'}: görev çekirdek ${core} üzerinde çalışamaz. Gerçek kart burada durur; xTaskCreate(…) kullan.`, `The chip of this board has ${c.cores === 1 ? 'one core only' : 'the cores 0 and 1'}: the task cannot run on core ${core}. A real board stops here; use xTaskCreate(…).`);
    core = c.cores - 1;
  }
  const label = textOf(name);
  const task = c.add(label, stack, prio, core, () => m.begin(run, [value], () => m.stop(`"${label}" görevinin fonksiyonu bitti. Gerçek kart burada hata verip yeniden başlar: içinde sonsuz bir döngü (for (;;)) olmalı ya da en sonuna vTaskDelete(NULL); yazılmalı.`, `The function of the task "${label}" has ended. A real board stops here with an error and starts again: it needs an endless loop (for (;;)) or vTaskDelete(NULL); at its end.`)));
  if (handle instanceof Ref) handle.at[handle.i] = task.handle;
  if (m.world.chip.family === 'esp32' && stack < 768) m.world.note(`task stack ${label}`, `"${label}" görevine ${stack} bayt yığın verilmiş. ESP32'de bu sayı bayttır ve çoğu iş için en az 2048 gerekir; azı gerçek kartı yeniden başlatır.`, `The task "${label}" gets a stack of ${stack} bytes. On the ESP32 this number counts bytes, and most tasks need at least 2048; less makes a real board start again.`);
  return 1;
}
const textOf = (v: unknown): string => {
  if (!(v instanceof Ref)) return '';
  const end = v.at.indexOf(0, v.i);
  return String.fromCharCode(...(v.at.slice(v.i, end < 0 ? undefined : end) as number[]));
};

/** The task that a handle stands for. NULL: the one that asks. */
export const taskOf = (m: Machine, h: unknown): Task => (h instanceof Ref ? ((h.at[h.i] as unknown[])[0] as Task) : crew(m).now);
/** So long a program waits for something. */
const until = (m: Machine, ticks: number): number => {
  if (ticks >= EVER || (m.world.chip.family === 'avr' && ticks >= 65535)) return Infinity;
  const { tick } = crew(m);
  // The first of the ticks is over at the next beat of the clock. With beats of a millisecond nobody sees that.
  return appOf(m) ? (Math.floor(m.time / tick) + ticks) * tick : m.time + ticks * tick;
};
/** Waits until `test` gives something, at most for so many ticks. */
function hold(m: Machine, ticks: number, test: () => number | undefined): number {
  takes(m, 4, 1);
  const now = test();
  if (now !== undefined) {
    // Somebody may have waited for just this.
    if (crews.has(m)) m.waits = true;
    return now;
  }
  if (ticks) {
    crew(m);
    m.wait = { until: until(m, ticks), each: 1000, late: 0, test: () => test() };
  }
  return 0;
}
/** Something has changed that others may wait for. */
const tell = (m: Machine): number => {
  takes(m, 4, 1);
  for (const t of crews.get(m)?.all ?? []) t.look = 0;
  m.waits = true;
  return 1;
};

/** A line of things that one task puts in and another one takes out. A lock is one without any things. */
class Queue {
  items: unknown[][] = [];
  readonly most: number;
  readonly size: number;
  /** For a lock: how many can still have it, and who has it how often. */
  free = 0;
  mutex = false;
  owner: Task | undefined;
  depth = 0;
  constructor(most: number, size: number) {
    [this.most, this.size] = [most, size];
  }
}
const handleOf = (thing: object): Ref => new Ref([[thing]], 0);
const thing = <T extends object>(m: Machine, h: unknown, kind: abstract new (...values: never[]) => T, tr: string, en: string): T => {
  const it = h instanceof Ref ? (h.at[h.i] as unknown[])[0] : undefined;
  return it instanceof kind ? it : m.stop(`${tr} daha yok. Gerçek kart burada hata verip yeniden başlar.`, `${en} A real board stops here with an error and starts again.`);
};
const lock = (m: Machine, h: unknown): Queue => thing(m, h, Queue, 'Kilit (semaphore)', 'The semaphore is not there yet: xSemaphoreCreate…() has to come first.');
const queue = (m: Machine, h: unknown): Queue => thing(m, h, Queue, 'Kuyruk (queue)', 'The queue is not there yet: xQueueCreate(…) has to come first.');

/** Bytes on their way from one task to another. In a message buffer they stay together as they were sent, each with four more bytes for the length. */
class Stream {
  bytes: number[] = [];
  /** Length of each message. Undefined: a plain stream. */
  parts: number[] | undefined;
  readonly size: number;
  trigger: number;
  constructor(size: number, trigger: number, messages: boolean) {
    [this.size, this.trigger] = [size, Math.max(1, trigger)];
    if (messages) this.parts = [];
  }
  get free(): number {
    return Math.max(0, this.size - this.bytes.length - 4 * (this.parts?.length ?? 0));
  }
}
const stream = (m: Machine, h: unknown): Stream => thing(m, h, Stream, 'Akış tamponu (stream buffer)', 'The stream buffer is not there yet: xStreamBufferCreate(…) has to come first.');
const pour = (m: Machine, h: unknown, from: unknown, t: Type, count: number, ticks = 0): number => {
  const s = stream(m, h);
  const bytes = bytesAt(m, from, t, count);
  const { parts } = s;
  if (parts && count + 4 > s.size) return m.world.note('message size', `${count} baytlık ileti, ${s.size} baytlık tampona sığmaz: her ileti uzunluğu için 4 bayt daha ister.`, `A message of ${count} bytes does not fit into a buffer of ${s.size} bytes: each one takes 4 bytes more for its length.`), 0;
  return hold(m, ticks, () => {
    // A message goes in as a whole, a stream takes what has room when the time is over.
    const fits = parts ? (s.free >= count + 4 ? count : 0) : Math.min(count, s.free);
    if (!fits || (!parts && fits < count && ticks && s.bytes.length)) return undefined;
    s.bytes.push(...bytes.slice(0, fits));
    parts?.push(fits);
    tell(m);
    return fits;
  });
};
const drain = (m: Machine, h: unknown, to: unknown, t: Type, count: number, ticks = 0): number => {
  const s = stream(m, h);
  const end = until(m, ticks);
  const out = (): number | undefined => {
    const { parts } = s;
    const n = parts ? (parts[0] ?? 0) : Math.min(count, s.bytes.length);
    // It waits for as many bytes as were asked for when it was made, but gives what is there when the time is over.
    if (!n || n > count || (!parts && ticks && s.bytes.length < Math.min(s.trigger, count) && m.time < end - 1000)) return undefined;
    parts?.shift();
    putAt(m, to, t, s.bytes.splice(0, n));
    tell(m);
    return n;
  };
  return hold(m, ticks, out);
};
const streams = (name: string, messages: boolean): Functions => ({
  [messages ? 'MessageBufferHandle_t xMessageBufferCreate(size_t size)' : 'StreamBufferHandle_t xStreamBufferCreate(size_t size, size_t trigger)']: (_m: Machine, size: number, trigger = 1) => handleOf(new Stream(size, trigger, messages)),
  [`size_t x${name}Send(StreamBufferHandle_t s, any data, size_t count, TickType_t ticks)`]: pour,
  [`size_t x${name}SendFromISR(StreamBufferHandle_t s, any data, size_t count, int* woken)`]: (m: Machine, h: unknown, from: unknown, t: Type, count: number) => pour(m, h, from, t, count),
  [`size_t x${name}Receive(StreamBufferHandle_t s, any to, size_t count, TickType_t ticks)`]: drain,
  [`size_t x${name}ReceiveFromISR(StreamBufferHandle_t s, any to, size_t count, int* woken)`]: (m: Machine, h: unknown, to: unknown, t: Type, count: number) => drain(m, h, to, t, count),
  [`size_t x${name}${messages ? 'SpaceAvailable' : 'SpacesAvailable'}(StreamBufferHandle_t s)`]: (m: Machine, h: unknown) => stream(m, h).free,
  [`int x${name}IsEmpty(StreamBufferHandle_t s)`]: (m: Machine, h: unknown) => Number(!stream(m, h).bytes.length),
  [`int x${name}IsFull(StreamBufferHandle_t s)`]: (m: Machine, h: unknown) => Number(!stream(m, h).free),
  [`int x${name}Reset(StreamBufferHandle_t s)`]: (m: Machine, h: unknown) => {
    const s = stream(m, h);
    s.bytes = [];
    if (s.parts) s.parts = [];
    return 1;
  },
  [`void v${name}Delete(StreamBufferHandle_t s)`]: () => 0,
});
/** Something for a queue that the chip itself puts in, not the program. False: there was no room. */
export const enqueue = (m: Machine, h: unknown, value: unknown): boolean => {
  const q = queue(m, h);
  if (q.items.length >= q.most) return false;
  q.items.push([value]);
  tell(m);
  return true;
};
export const newQueue = (most: number, size: number): Ref => handleOf(new Queue(most, size));
/** The moment at which so many ticks are over. */
export const ticksOver = until;

const locks = (most: number, free: number, mutex = false): Ref => {
  const q = new Queue(most, 0);
  [q.free, q.mutex] = [free, mutex];
  return handleOf(q);
};
const take = (m: Machine, h: unknown, ticks: number, again = false): number => {
  const q = lock(m, h);
  const { now } = crew(m);
  if (again && q.owner === now) return ++q.depth;
  return hold(m, ticks, () => {
    if (!q.free) return undefined;
    q.free--;
    if (q.mutex) [q.owner, q.depth] = [now, 1];
    return 1;
  });
};
const give = (m: Machine, h: unknown, again = false): number => {
  const q = lock(m, h);
  if (q.mutex && q.owner !== crew(m).now) {
    m.world.note('mutex owner', 'Bu kilidi (mutex) alan görev geri vermeli. Bir görevden ötekine haber vermek için xSemaphoreCreateBinary() kullan.', 'The task that took this mutex has to give it back. To tell another task something, use xSemaphoreCreateBinary().');
    return 0;
  }
  if (again && --q.depth > 0) return 1;
  if (q.free >= q.most) return takes(m, 4, 1), 0;
  [q.owner, q.free] = [undefined, q.free + 1];
  return tell(m);
};

/** How many values of this type go into one place of a queue. */
const many = (m: Machine, q: Queue, t: Type): number => {
  const one = t.k === 'ptr' && t.to.k !== 'void' ? sizeOf(t.to, WIDE) : q.size;
  if (q.size < one) m.world.note('queue size', `Kuyruğun her yeri ${q.size} bayt, konan değer ${one} bayt: gerçek kartta kalanı kaybolur. xQueueCreate(…) içinde sizeof ile doğru türü yaz.`, `Each place of the queue has ${q.size} bytes, but the value has ${one}: on a real board the rest is lost. Write the right type into the sizeof of xQueueCreate(…).`);
  return Math.max(1, Math.floor(q.size / one));
};
const put = (front: boolean) => (m: Machine, h: unknown, item: Ref | 0, t: Type, ticks = 0): number => {
  const q = queue(m, h);
  if (!(item instanceof Ref)) return m.stop('Kuyruğa değerin adresi verilir: xQueueSend(kuyruk, &deger, 0);', 'A queue takes the address of the value: xQueueSend(queue, &value, 0);');
  const value = Array.from({ length: many(m, q, t) }, (_, k) => copy(item.at[item.i + k]));
  return hold(m, ticks, () => (q.items.length < q.most ? (q.items[front ? 'unshift' : 'push'](value), tell(m)) : undefined));
};
const get = (keep: boolean) => (m: Machine, h: unknown, to: Ref | 0, _t: Type, ticks = 0): number => {
  const q = queue(m, h);
  return hold(m, ticks, () => {
    const value = keep ? q.items[0] : q.items.shift();
    if (!value) return undefined;
    if (to instanceof Ref) for (const [k, v] of value.entries()) if (to.at[to.i + k] !== undefined) {
      if (Array.isArray(v) && Array.isArray(to.at[to.i + k])) into(to.at[to.i + k] as unknown[], v);
      else to.at[to.i + k] = copy(v);
    }
    return tell(m);
  });
};

class Flags {
  bits = 0;
}
const flags = (m: Machine, h: unknown): Flags => thing(m, h, Flags, 'Olay grubu (event group)', 'The event group is not there yet: xEventGroupCreate() has to come first.');

/** Calls a function after a while, once or again and again. */
class Clock {
  period: number;
  readonly again: boolean;
  id: unknown;
  readonly name: string;
  readonly run: FnRef;
  private place: number | undefined;
  constructor(name: string, period: number, again: boolean, id: unknown, run: FnRef) {
    [this.name, this.period, this.again, this.id, this.run] = [name, period, again, id, run];
  }
  get on(): boolean {
    return this.place !== undefined;
  }
  start(m: Machine, handle: unknown): number {
    this.stop(m);
    let due = until(m, this.period);
    this.place = background(m, () => {
      if (m.time < due) return;
      due += this.period * crew(m).tick;
      m.call(this.run, handle);
      if (!this.again) this.stop(m);
    });
    return 1;
  }
  stop(m: Machine): number {
    forget(m, this.place);
    this.place = undefined;
    return 1;
  }
}
const clock = (m: Machine, h: unknown): Clock => thing(m, h, Clock, 'Zamanlayıcı', 'The timer is not there yet: xTimerCreate(…) has to come first.');

/** The task that asks has to say regularly that it is well. */
const guards = new WeakMap<Machine, { us: number; seen: Map<Task, number>; place?: number }>();
const guard = (m: Machine) => {
  let g = guards.get(m);
  if (!g) guards.set(m, (g = { us: 5e6, seen: new Map() }));
  return g;
};
const watchTask = (m: Machine, h: unknown): number => {
  const g = guard(m);
  g.seen.set(taskOf(m, h), m.time);
  g.place ??= background(m, () => {
    for (const [t, at] of g.seen) if (!t.gone && m.time - at > g.us) {
      g.seen.clear();
      m.world.restart('task watchdog', `Bekçi (task watchdog) kartı yeniden başlattı: "${t.name}" görevi ${g.us / 1e6} saniye boyunca esp_task_wdt_reset(); çağırmadı.`, `The task watchdog started the board again: the task "${t.name}" did not call esp_task_wdt_reset(); for ${g.us / 1e6} seconds.`);
      return;
    }
  });
  return 0;
};

const fromIsr = (woken: unknown): void => {
  if (woken instanceof Ref) woken.at[woken.i] = 1;
};
const notify = (m: Machine, h: unknown, value: number, how: number): number => {
  const t = taskOf(m, h);
  if (how === 4 && t.told) return 0;
  t.news = (how === 1 ? t.news | value : how === 2 ? t.news + 1 : how === 0 ? t.news : value) >>> 0;
  t.told = true;
  return tell(m);
};

const COMMON: Functions = {
  'int xTaskCreate(TaskFunction_t run, const char* name, uint32_t stack, void* value, uint32_t priority, TaskHandle_t* handle)': (m: Machine, run: FnRef, name: unknown, stack: number, value: unknown, prio: number, handle: Ref | 0) => create(m, run, name, stack, value, prio, handle, -1),
  'void vTaskDelete(TaskHandle_t task)': (m: Machine, h: unknown) => crew(m).end(taskOf(m, h)),
  'void vTaskSuspend(TaskHandle_t task)': (m: Machine, h: unknown) => {
    const t = taskOf(m, h);
    t.asleep = true;
    if (t === crew(m).now) m.wait = { until: m.time };
  },
  'void vTaskResume(TaskHandle_t task)': (m: Machine, h: unknown) => {
    const t = taskOf(m, h);
    if (!t.gone) t.asleep = false;
    tell(m);
  },
  'int xTaskResumeFromISR(TaskHandle_t task)': (m: Machine, h: unknown) => ((taskOf(m, h).asleep = taskOf(m, h).gone), tell(m)),
  'void vTaskSuspendAll()': () => 0,
  'int xTaskResumeAll()': () => 1,
  'void vTaskStartScheduler()': (m: Machine) => crew(m).go(),
  'void vTaskDelay(TickType_t ticks)': (m: Machine, ticks: number) => {
    takes(m, 2, 2);
    m.wait = { until: until(m, ticks) };
  },
  'void vTaskDelayUntil(TickType_t* last, TickType_t ticks)': (m: Machine, last: Ref, ticks: number) => {
    const next = (last.at[last.i] as number) + ticks;
    last.at[last.i] = next;
    m.wait = { until: Math.max(m.time, next * crew(m).tick) };
  },
  'int xTaskDelayUntil(TickType_t* last, TickType_t ticks)': (m: Machine, last: Ref, ticks: number) => {
    const next = (last.at[last.i] as number) + ticks;
    last.at[last.i] = next;
    const late = next * crew(m).tick <= m.time;
    if (!late) m.wait = { until: next * crew(m).tick, late: 1 };
    return Number(!late);
  },
  'TickType_t xTaskGetTickCount()': (m: Machine) => Math.floor(m.time / crew(m).tick) >>> 0,
  'TickType_t xTaskGetTickCountFromISR()': (m: Machine) => Math.floor(m.time / crew(m).tick) >>> 0,
  'TaskHandle_t xTaskGetCurrentTaskHandle()': (m: Machine) => crew(m).now.handle,
  'TaskHandle_t xTaskGetHandle(const char* name)': (m: Machine, name: unknown) => crew(m).all.find((t) => t.name === textOf(name))?.handle ?? 0,
  'char* pcTaskGetName(TaskHandle_t task)': (m: Machine, h: unknown) => new Ref([...Array.from(taskOf(m, h).name, (c) => c.charCodeAt(0)), 0], 0),
  'char* pcTaskGetTaskName(TaskHandle_t task)': (m: Machine, h: unknown) => new Ref([...Array.from(taskOf(m, h).name, (c) => c.charCodeAt(0)), 0], 0),
  'uint32_t uxTaskPriorityGet(TaskHandle_t task)': (m: Machine, h: unknown) => taskOf(m, h).prio,
  'void vTaskPrioritySet(TaskHandle_t task, uint32_t priority)': (m: Machine, h: unknown, prio: number) => ((taskOf(m, h).prio = prio), tell(m)),
  'uint32_t uxTaskGetNumberOfTasks()': (m: Machine) => crew(m).all.length,
  // Nobody counts the bytes here. A small task takes about 600 of them.
  'uint32_t uxTaskGetStackHighWaterMark(TaskHandle_t task)': (m: Machine, h: unknown) => Math.max(0, taskOf(m, h).stack - 600),
  'int eTaskGetState(TaskHandle_t task)': (m: Machine, h: unknown) => {
    const t = taskOf(m, h);
    return t.gone ? 4 : t === crew(m).now ? 0 : t.asleep ? 3 : t.strand.wait ? 2 : 1;
  },
  'void taskYIELD()': (m: Machine) => void (m.wait = { until: m.time }),
  'void portYIELD_FROM_ISR()': () => 0,
  'void portYIELD_FROM_ISR(int woken)': () => 0,
  'void taskENTER_CRITICAL()': (m: Machine) => alone(m),
  'void taskEXIT_CRITICAL()': (m: Machine) => together(m),

  'QueueHandle_t xQueueCreate(uint32_t length, uint32_t size)': (_m: Machine, length: number, size: number) => handleOf(new Queue(length, size)),
  'void vQueueDelete(QueueHandle_t queue)': () => 0,
  'int xQueueReset(QueueHandle_t q)': (m: Machine, h: unknown) => ((queue(m, h).items = []), tell(m)),
  ...Object.fromEntries((['xQueueSend', 'xQueueSendToBack', 'xQueueSendToFront'] as const).map((name) => [`int ${name}(QueueHandle_t q, any item, TickType_t ticks)`, put(name === 'xQueueSendToFront')])),
  ...Object.fromEntries((['xQueueSendFromISR', 'xQueueSendToBackFromISR', 'xQueueSendToFrontFromISR'] as const).map((name) => [`int ${name}(QueueHandle_t q, any item, int* woken)`, (m: Machine, h: unknown, item: Ref, t: Type, woken: unknown) => (fromIsr(woken), put(name === 'xQueueSendToFrontFromISR')(m, h, item, t))])),
  'int xQueueOverwrite(QueueHandle_t q, any item)': (m: Machine, h: unknown, item: Ref, t: Type) => ((queue(m, h).items = []), put(false)(m, h, item, t)),
  'int xQueueReceive(QueueHandle_t q, any to, TickType_t ticks)': get(false),
  'int xQueuePeek(QueueHandle_t q, any to, TickType_t ticks)': get(true),
  'int xQueueReceiveFromISR(QueueHandle_t q, any to, int* woken)': (m: Machine, h: unknown, to: Ref, t: Type) => get(false)(m, h, to, t),
  'uint32_t uxQueueMessagesWaiting(QueueHandle_t q)': (m: Machine, h: unknown) => queue(m, h).items.length,
  'uint32_t uxQueueMessagesWaitingFromISR(QueueHandle_t q)': (m: Machine, h: unknown) => queue(m, h).items.length,
  'uint32_t uxQueueSpacesAvailable(QueueHandle_t q)': (m: Machine, h: unknown) => queue(m, h).most - queue(m, h).items.length,

  'SemaphoreHandle_t xSemaphoreCreateBinary()': () => locks(1, 0),
  'SemaphoreHandle_t xSemaphoreCreateMutex()': () => locks(1, 1, true),
  'SemaphoreHandle_t xSemaphoreCreateRecursiveMutex()': () => locks(1, 1, true),
  'SemaphoreHandle_t xSemaphoreCreateCounting(uint32_t most, uint32_t start)': (_m: Machine, most: number, start: number) => locks(most, start),
  'void vSemaphoreDelete(SemaphoreHandle_t lock)': () => 0,
  'int xSemaphoreTake(SemaphoreHandle_t lock, TickType_t ticks)': (m: Machine, h: unknown, ticks: number) => take(m, h, ticks),
  'int xSemaphoreGive(SemaphoreHandle_t lock)': (m: Machine, h: unknown) => give(m, h),
  'int xSemaphoreTakeRecursive(SemaphoreHandle_t lock, TickType_t ticks)': (m: Machine, h: unknown, ticks: number) => Number(take(m, h, ticks, true) > 0),
  'int xSemaphoreGiveRecursive(SemaphoreHandle_t lock)': (m: Machine, h: unknown) => give(m, h, true),
  'int xSemaphoreGiveFromISR(SemaphoreHandle_t lock, int* woken)': (m: Machine, h: unknown, woken: unknown) => (fromIsr(woken), give(m, h)),
  'int xSemaphoreTakeFromISR(SemaphoreHandle_t lock, int* woken)': (m: Machine, h: unknown) => take(m, h, 0),
  'uint32_t uxSemaphoreGetCount(SemaphoreHandle_t lock)': (m: Machine, h: unknown) => lock(m, h).free,

  'EventGroupHandle_t xEventGroupCreate()': () => handleOf(new Flags()),
  'void vEventGroupDelete(EventGroupHandle_t group)': () => 0,
  'uint32_t xEventGroupSetBits(EventGroupHandle_t group, uint32_t bits)': (m: Machine, h: unknown, bits: number) => {
    const f = flags(m, h);
    f.bits = (f.bits | bits) >>> 0;
    tell(m);
    return f.bits;
  },
  'uint32_t xEventGroupSetBitsFromISR(EventGroupHandle_t group, uint32_t bits, int* woken)': (m: Machine, h: unknown, bits: number, woken: unknown) => {
    fromIsr(woken);
    flags(m, h).bits |= bits;
    return tell(m);
  },
  'uint32_t xEventGroupClearBits(EventGroupHandle_t group, uint32_t bits)': (m: Machine, h: unknown, bits: number) => {
    const f = flags(m, h);
    const before = f.bits;
    f.bits &= ~bits;
    return before;
  },
  'uint32_t xEventGroupGetBits(EventGroupHandle_t group)': (m: Machine, h: unknown) => flags(m, h).bits,
  'uint32_t xEventGroupWaitBits(EventGroupHandle_t group, uint32_t bits, int clear, int all, TickType_t ticks)': (m: Machine, h: unknown, bits: number, clear: number, all: number, ticks: number) => {
    const f = flags(m, h);
    takes(m, 4, 1);
    const test = (): number | undefined => {
      const now = f.bits;
      if (all ? (now & bits) !== bits : !(now & bits)) return undefined;
      if (clear) f.bits &= ~bits;
      return now;
    };
    const now = test();
    if (now !== undefined || !ticks) return now ?? f.bits;
    crew(m);
    const end = until(m, ticks);
    m.wait = { until: end, each: 1000, test: () => test() ?? (m.time >= end ? f.bits : undefined) };
    return 0;
  },

  'int xTaskNotifyGive(TaskHandle_t task)': (m: Machine, h: unknown) => notify(m, h, 0, 2),
  'void vTaskNotifyGiveFromISR(TaskHandle_t task, int* woken)': (m: Machine, h: unknown, woken: unknown) => (fromIsr(woken), notify(m, h, 0, 2)),
  'uint32_t ulTaskNotifyTake(int clear, TickType_t ticks)': (m: Machine, clear: number, ticks: number) => {
    const { now } = crew(m);
    return hold(m, ticks, () => {
      const had = now.news;
      if (!had) return undefined;
      now.news = clear ? 0 : had - 1;
      now.told = false;
      return had;
    });
  },
  'int xTaskNotify(TaskHandle_t task, uint32_t value, int how)': notify,
  'int xTaskNotifyFromISR(TaskHandle_t task, uint32_t value, int how, int* woken)': (m: Machine, h: unknown, value: number, how: number, woken: unknown) => (fromIsr(woken), notify(m, h, value, how)),
  'int xTaskNotifyWait(uint32_t before, uint32_t after, uint32_t* value, TickType_t ticks)': (m: Machine, before: number, after: number, to: unknown, ticks: number) => {
    const { now } = crew(m);
    if (!now.told) now.news = (now.news & ~before) >>> 0;
    return hold(m, ticks, () => {
      if (!now.told) return undefined;
      if (to instanceof Ref) to.at[to.i] = now.news;
      now.told = false;
      now.news = (now.news & ~after) >>> 0;
      return 1;
    });
  },

  'TimerHandle_t xTimerCreate(const char* name, TickType_t period, int again, void* id, TimerCallbackFunction_t run)': (_m: Machine, name: unknown, period: number, again: number, id: unknown, run: FnRef) => handleOf(new Clock(textOf(name), period, !!again, id, run)),
  ...Object.fromEntries(['xTimerStart', 'xTimerReset'].map((name) => [`int ${name}(TimerHandle_t timer, TickType_t ticks)`, (m: Machine, h: unknown) => clock(m, h).start(m, h)])),
  ...Object.fromEntries(['xTimerStartFromISR', 'xTimerResetFromISR'].map((name) => [`int ${name}(TimerHandle_t timer, int* woken)`, (m: Machine, h: unknown) => clock(m, h).start(m, h)])),
  'int xTimerStop(TimerHandle_t timer, TickType_t ticks)': (m: Machine, h: unknown) => clock(m, h).stop(m),
  'int xTimerDelete(TimerHandle_t timer, TickType_t ticks)': (m: Machine, h: unknown) => clock(m, h).stop(m),
  'int xTimerChangePeriod(TimerHandle_t timer, TickType_t period, TickType_t ticks)': (m: Machine, h: unknown, period: number) => ((clock(m, h).period = period), clock(m, h).start(m, h)),
  'int xTimerIsTimerActive(TimerHandle_t timer)': (m: Machine, h: unknown) => Number(clock(m, h).on),
  'void* pvTimerGetTimerID(TimerHandle_t timer)': (m: Machine, h: unknown) => clock(m, h).id,
  'void vTimerSetTimerID(TimerHandle_t timer, void* id)': (m: Machine, h: unknown, id: unknown) => void (clock(m, h).id = id),
};

const NAMES = {
  pdTRUE: 1,
  pdFALSE: 0,
  pdPASS: 1,
  pdFAIL: 0,
  errQUEUE_FULL: 0,
  errQUEUE_EMPTY: 0,
  tskIDLE_PRIORITY: 0,
  eRunning: 0,
  eReady: 1,
  eBlocked: 2,
  eSuspended: 3,
  eDeleted: 4,
  eNoAction: 0,
  eSetBits: 1,
  eIncrement: 2,
  eSetValueWithOverwrite: 3,
  eSetValueWithoutOverwrite: 4,
};
const TYPES = `struct StreamBufferDef_t { int id; }; typedef StreamBufferDef_t* StreamBufferHandle_t; typedef StreamBufferDef_t* MessageBufferHandle_t; struct tskTaskControlBlock { int id; }; typedef tskTaskControlBlock* TaskHandle_t; typedef void (*TaskFunction_t)(void *);
struct QueueDefinition { int id; }; typedef QueueDefinition* QueueHandle_t; typedef QueueDefinition* SemaphoreHandle_t; typedef QueueDefinition* xQueueHandle; typedef QueueDefinition* xSemaphoreHandle; typedef tskTaskControlBlock* xTaskHandle;
struct EventGroupDef_t { int id; }; typedef EventGroupDef_t* EventGroupHandle_t; typedef uint32_t EventBits_t;
struct tmrTimerControl { int id; }; typedef tmrTimerControl* TimerHandle_t; typedef void (*TimerCallbackFunction_t)(TimerHandle_t);
typedef int BaseType_t; typedef unsigned int UBaseType_t; typedef int eTaskState;`;

/** Always there on the ESP32. */
export const TASKS: Library = {
  functions: {
    ...COMMON,
    'int xTaskCreatePinnedToCore(TaskFunction_t run, const char* name, uint32_t stack, void* value, uint32_t priority, TaskHandle_t* handle, int core)': (m: Machine, run: FnRef, name: unknown, stack: number, value: unknown, prio: number, handle: Ref | 0, core: number) => create(m, run, name, stack, value, prio, handle, core > 1000 ? -1 : core),
    ...streams('StreamBuffer', false),
    ...streams('MessageBuffer', true),
    'uint32_t pdMS_TO_TICKS(uint32_t ms)': (_m: Machine, ms: number) => ms,
    'uint32_t pdTICKS_TO_MS(uint32_t ticks)': (_m: Machine, ticks: number) => ticks,
    'int xPortGetCoreID()': (m: Machine) => crew(m).core,
    'int xTaskGetAffinity(TaskHandle_t task)': (m: Machine, h: unknown) => (taskOf(m, h).core < 0 ? 2147483647 : taskOf(m, h).core),
    'int esp_task_wdt_init(uint32_t seconds, bool panic)': (m: Machine, seconds: number) => ((guard(m).us = seconds * 1e6), 0),
    'int esp_task_wdt_init(const esp_task_wdt_config_t* config)': (m: Machine, c: Ref) => ((guard(m).us = ((c.at[c.i] as number[])[0] ?? 5000) * 1000), 0),
    'int esp_task_wdt_reconfigure(const esp_task_wdt_config_t* config)': (m: Machine, c: Ref) => ((guard(m).us = ((c.at[c.i] as number[])[0] ?? 5000) * 1000), 0),
    'int esp_task_wdt_add(TaskHandle_t task)': watchTask,
    'int esp_task_wdt_reset()': (m: Machine) => {
      const { seen } = guard(m);
      const { now } = crew(m);
      if (seen.has(now)) seen.set(now, m.time);
      return 0;
    },
    'int esp_task_wdt_delete(TaskHandle_t task)': (m: Machine, h: unknown) => (guard(m).seen.delete(taskOf(m, h)), 0),
    'int esp_task_wdt_deinit()': (m: Machine) => (guard(m).seen.clear(), 0),
  },
  constants: { ...NAMES, configMAX_PRIORITIES: 25, configTICK_RATE_HZ: 1000, tskNO_AFFINITY: 2147483647, ARDUINO_RUNNING_CORE: 1, CONFIG_ARDUINO_RUNNING_CORE: 1, portNUM_PROCESSORS: 2 },
  code: `${TYPES}\nstruct esp_task_wdt_config_t { uint32_t timeout_ms; uint32_t idle_core_mask; bool trigger_panic; };`,
};

/** Arduino_FreeRTOS by Phillip Stevens for the small boards. One tick has 16 milliseconds. */
export const SMALL_TASKS: Library = {
  functions: { ...COMMON, 'uint16_t pdMS_TO_TICKS(uint32_t ms)': (_m: Machine, ms: number) => Math.floor(ms / 16) },
  constants: { ...NAMES, portTICK_PERIOD_MS: 16, portTICK_RATE_MS: 16, portMAX_DELAY: ['unsigned int', 65535], configMAX_PRIORITIES: 4, configTICK_RATE_HZ: 62 },
  code: `typedef unsigned int TickType_t; ${TYPES}`,
  instead: { esp32: 'freertos/FreeRTOS.h', esp8266: '', rp2040: '', other: '' },
};

import { format, takes } from '../core.ts';
import type { Library } from '../library.ts';
import { SoftwareSerial, SOFTWARE_SERIAL } from '../libraries/tools-software-serial.ts';
import { copy, FnRef, into, Ref, type Machine } from '../machine.ts';
import { coreNow, crew } from '../tasks.ts';
import { sizeOf, WIDE, type Type } from '../types.ts';
import { only, pico, type Pico } from './chip.ts';
import { guard, reboot } from './time.ts';

/** pico/multicore.h, pico/mutex.h, pico/util/queue.h, and the object `rp2040` of the Arduino core. */

/** Microseconds between two looks at something that the other core may have changed. */
const GLANCE = 2;
/** Waits for the other core, at most up to a moment. */
function other(m: Machine, test: () => number | undefined, until = Infinity): number {
  takes(m, 1, 0.1);
  const now = test();
  if (now !== undefined) {
    // The other core may have waited for just this.
    m.waits = true;
    return now;
  }
  m.wait = { until, each: GLANCE, late: 0, test };
  return 0;
}

// ---- the second core and the two queues between them

class Cores {
  readonly p: Pico;
  /** Words for each core. There are 8 places on the RP2040 and 4 on the RP2350. */
  readonly boxes: [number[], number[]] = [[], []];
  readonly room: number;
  second: ReturnType<ReturnType<typeof crew>['add']> | undefined;
  constructor(p: Pico) {
    this.p = p;
    this.room = p.version ? 4 : 8;
    // SIO_IRQ_PROC0 and SIO_IRQ_PROC1, or SIO_IRQ_FIFO for both.
    if (p.version) p.line(25).wants = () => this.boxes.some((b) => b.length > 0);
    else for (const core of [0, 1] as const) p.line(15 + core).wants = () => this.boxes[core].length > 0;
  }
}
const all = new WeakMap<Pico, Cores>();
const cores = (m: Machine): Cores => {
  const p = pico(m);
  let c = all.get(p);
  if (!c) all.set(p, (c = new Cores(p)));
  return c;
};

function launch(m: Machine, fn: unknown): void {
  const c = cores(m);
  if (!(fn instanceof FnRef)) return m.stop('İkinci çekirdek için fonksiyon verilmemiş (NULL). Adını parantezsiz yaz.', 'The function for the second core is missing (NULL). Write its name without brackets.');
  if (c.second && !c.second.gone) return m.world.note('core1 busy', 'İkinci çekirdek zaten çalışıyor. Yeni bir fonksiyon vermeden önce multicore_reset_core1(); yaz.', 'The second core is at work already. Write multicore_reset_core1(); before you give it a new function.');
  if (crew(m).all.some((t) => t.name === 'core1')) return m.stop('Programda setup1 ya da loop1 var, yani ikinci çekirdek zaten onlarda. multicore_launch_core1 yerine işi loop1 içine yaz.', 'The program has setup1 or loop1, so the second core belongs to them. Write the work into loop1 instead of multicore_launch_core1.');
  // It rests when the function is over.
  c.second = crew(m).add('launched', 2048, 1, 1, () => m.begin(fn, [], () => void (m.wait = { until: Infinity })));
  // The first words between both cores take a moment.
  takes(m, 1, 20);
}
const push = (m: Machine, word: number, until?: number): number => {
  const c = cores(m);
  const box = c.boxes[coreNow(m) ? 0 : 1];
  return other(m, () => (box.length < c.room ? (box.push(word >>> 0), 1) : undefined), until);
};
const pop = (m: Machine, take: (word: number) => number, until?: number): number => {
  const box = cores(m).boxes[coreNow(m) ? 1 : 0];
  return other(m, () => (box.length ? take(box.shift()!) : undefined), until);
};
const waiting = (m: Machine): number => cores(m).boxes[coreNow(m) ? 1 : 0].length;
const fits = (m: Machine): number => Number(cores(m).boxes[coreNow(m) ? 0 : 1].length < cores(m).room);
/** What comes out of the box goes to an address of the program. */
const popInto = (m: Machine, out: Ref, until: number): number => pop(m, (word) => ((out.at[out.i] = word), 1), until);

export const PICO_MULTICORE: Library = {
  ...only('pico/multicore.h'),
  needs: ['pico/sync.h'],
  functions: {
    'void multicore_launch_core1(function entry)': launch,
    'void multicore_reset_core1()': (m: Machine) => {
      const c = cores(m);
      if (c.second) crew(m).end(c.second);
      c.second = undefined;
      c.boxes[0].length = c.boxes[1].length = 0;
    },
    'void multicore_fifo_push_blocking(uint32_t word)': (m: Machine, word: number) => push(m, word),
    'bool multicore_fifo_push_timeout_us(uint32_t word, uint64_t us)': (m: Machine, word: number, us: number) => push(m, word, m.time + us),
    'uint32_t multicore_fifo_pop_blocking()': (m: Machine) => pop(m, (word) => word),
    'bool multicore_fifo_pop_timeout_us(uint64_t us, uint32_t* out)': (m: Machine, us: number, out: Ref) => popInto(m, out, m.time + us),
    'bool multicore_fifo_rvalid()': (m: Machine) => (takes(m, 1, 0.05), Number(waiting(m) > 0)),
    'bool multicore_fifo_wready()': (m: Machine) => (takes(m, 1, 0.05), fits(m)),
    'void multicore_fifo_drain()': (m: Machine) => void (cores(m).boxes[coreNow(m) ? 1 : 0].length = 0),
    'void multicore_fifo_clear_irq()': (m: Machine) => takes(m, 1, 0.05),
    'uint32_t multicore_fifo_get_status()': (m: Machine) => Number(waiting(m) > 0) | (fits(m) << 1),
    'uint get_core_num()': (m: Machine) => coreNow(m),
  },
};

// ---- pico/sync.h: locks

/** Fields of a mutex: who has it, counted from 1, and how often. */
type Lock = [owner: number, depth: number];
const lock = (r: Ref): Lock => r.at[r.i] as Lock;
const enter = (again: boolean) => (m: Machine, r: Ref, until?: number): number => {
  const me = coreNow(m) + 1;
  const own = lock(r);
  if (own[0] === me && !again) m.world.note('mutex self', 'Bu çekirdek aynı mutex\'i ikinci kez almak istiyor ve kendini bekliyor. Önce mutex_exit(&kilit); yaz ya da recursive_mutex_t kullan.', 'This core wants the same mutex a second time and waits for itself. Write mutex_exit(&lock); first, or use a recursive_mutex_t.');
  return other(
    m,
    () => {
      if (own[0] && !(again && own[0] === me)) return undefined;
      [own[0], own[1]] = [me, own[1] + 1];
      return 1;
    },
    until,
  );
};
const attempt = (again: boolean) => (m: Machine, r: Ref, owner: Ref | 0): number => {
  const own = lock(r);
  if (own[0] && !(again && own[0] === coreNow(m) + 1)) {
    if (owner instanceof Ref) owner.at[owner.i] = own[0] - 1;
    return 0;
  }
  return enter(again)(m, r);
};
const exit = (m: Machine, r: Ref): void => {
  const own = lock(r);
  own[1] = Math.max(0, own[1] - 1);
  if (!own[1]) own[0] = 0;
  m.waits = true;
};
const fresh = (_m: Machine, r: Ref): void => void lock(r).fill(0);
const locks = (name: string, again: boolean): NonNullable<Library['functions']> => ({
  [`void ${name}_init(${name}_t* mtx)`]: fresh,
  [`void ${name}_enter_blocking(${name}_t* mtx)`]: (m: Machine, r: Ref) => enter(again)(m, r),
  [`bool ${name}_try_enter(${name}_t* mtx, uint32_t* owner)`]: attempt(again),
  [`bool ${name}_enter_timeout_ms(${name}_t* mtx, uint32_t ms)`]: (m: Machine, r: Ref, ms: number) => enter(again)(m, r, m.time + ms * 1000),
  [`bool ${name}_enter_timeout_us(${name}_t* mtx, uint32_t us)`]: (m: Machine, r: Ref, us: number) => enter(again)(m, r, m.time + us),
  [`void ${name}_exit(${name}_t* mtx)`]: exit,
});
/** The interrupts of this core stay off as well while it has the lock. */
const alone = enter(false);

/** `permits` and `max_permits` of a semaphore. */
type Permits = [now: number, most: number];

export const PICO_SYNC: Library = {
  ...only('pico/sync.h'),
  needs: ['hardware/sync.h', 'pico/time.h'],
  functions: {
    ...locks('mutex', false),
    ...locks('recursive_mutex', true),
    'void critical_section_init(critical_section_t* section)': fresh,
    'void critical_section_enter_blocking(critical_section_t* section)': (m: Machine, r: Ref) => {
      m.masked++;
      alone(m, r);
    },
    'void critical_section_exit(critical_section_t* section)': (m: Machine, r: Ref) => {
      m.masked = Math.max(0, m.masked - 1);
      exit(m, r);
    },
    'void sem_init(semaphore_t* sem, int16_t permits, int16_t most)': (_m: Machine, r: Ref, now: number, most: number) => void Object.assign(r.at[r.i] as Permits, [now, most]),
    'int sem_available(semaphore_t* sem)': (_m: Machine, r: Ref) => (r.at[r.i] as Permits)[0],
    'bool sem_release(semaphore_t* sem)': (m: Machine, r: Ref) => {
      const own = r.at[r.i] as Permits;
      m.waits = true;
      return own[0] < own[1] ? (own[0]++, 1) : 0;
    },
    'void sem_acquire_blocking(semaphore_t* sem)': (m: Machine, r: Ref) => acquire(m, r),
    'bool sem_acquire_timeout_ms(semaphore_t* sem, uint32_t ms)': (m: Machine, r: Ref, ms: number) => acquire(m, r, m.time + ms * 1000),
  },
  code: `struct mutex_t { int owner; int enter_count; };
struct recursive_mutex_t { int owner; int enter_count; };
struct critical_section_t { int owner; int enter_count; };
struct semaphore_t { int16_t permits; int16_t max_permits; };`,
};
const acquire = (m: Machine, r: Ref, until?: number): number => {
  const own = r.at[r.i] as Permits;
  return other(m, () => (own[0] > 0 ? (own[0]--, 1) : undefined), until);
};

// ---- pico/util/queue.h

/** The things in each queue, by the fields of its struct: bytes of one of them, and how many fit. */
const stores = new WeakMap<unknown[], unknown[][]>();
const store = (m: Machine, r: Ref): { items: unknown[][]; bytes: number; most: number } => {
  const own = r.at[r.i] as [bytes: number, most: number];
  const items = stores.get(own);
  if (!items) return m.stop('Kuyruk henüz hazır değil. setup() içine queue_init(&kuyruk, sizeof(int), 8); yaz.', 'The queue is not ready yet. Write queue_init(&queue, sizeof(int), 8); into setup().');
  return { items, bytes: own[0], most: own[1] };
};
/** So many values of this type make one thing of the queue. */
const many = (bytes: number, t: Type): number => (t.k === 'ptr' || t.k === 'array' ? Math.max(1, Math.round(bytes / sizeOf(t.k === 'ptr' ? t.to : t.of, WIDE))) : 1);
const send = (waits: boolean) => (m: Machine, r: Ref, from: Ref, t: Type): number => {
  const { items, bytes, most } = store(m, r);
  if (!(from instanceof Ref)) return m.stop('Kuyruğa değerin adresi verilir: queue_try_add(&kuyruk, &deger);', 'A queue takes the address of the value: queue_try_add(&queue, &value);');
  const value = Array.from({ length: many(bytes, t) }, (_, k) => copy(from.at[from.i + k]));
  const act = () => (items.length < most ? (items.push(value), 1) : undefined);
  return waits ? other(m, act) : (act() ?? 0);
};
const fetch = (waits: boolean, keep: boolean) => (m: Machine, r: Ref, to: Ref | 0): number => {
  const { items } = store(m, r);
  const act = () => {
    const value = keep ? items[0] : items.shift();
    if (!value) return undefined;
    if (to instanceof Ref) for (const [k, v] of value.entries()) {
      if (Array.isArray(v) && Array.isArray(to.at[to.i + k])) into(to.at[to.i + k] as unknown[], v);
      else if (to.at[to.i + k] !== undefined) to.at[to.i + k] = copy(v);
    }
    return 1;
  };
  return waits ? other(m, act) : (act() ?? 0);
};
export const PICO_QUEUE: Library = {
  ...only('pico/util/queue.h'),
  needs: ['pico/sync.h'],
  functions: {
    'void queue_init(queue_t* q, uint size, uint count)': (_m: Machine, r: Ref, size: number, count: number) => {
      const own = r.at[r.i] as unknown[];
      [own[0], own[1]] = [size, count];
      stores.set(own, []);
    },
    'void queue_free(queue_t* q)': (_m: Machine, r: Ref) => void stores.delete(r.at[r.i] as unknown[]),
    'uint queue_get_level(queue_t* q)': (m: Machine, r: Ref) => store(m, r).items.length,
    'bool queue_is_empty(queue_t* q)': (m: Machine, r: Ref) => (takes(m, 1, 0.1), Number(!store(m, r).items.length)),
    'bool queue_is_full(queue_t* q)': (m: Machine, r: Ref) => (takes(m, 1, 0.1), Number(store(m, r).items.length >= store(m, r).most)),
    'bool queue_try_add(queue_t* q, any value)': send(false),
    'void queue_add_blocking(queue_t* q, any value)': send(true),
    'bool queue_try_remove(queue_t* q, any to)': fetch(false, false),
    'void queue_remove_blocking(queue_t* q, any to)': fetch(true, false),
    'bool queue_try_peek(queue_t* q, any to)': fetch(false, true),
    'void queue_peek_blocking(queue_t* q, any to)': fetch(true, true),
  },
  code: 'struct queue_t { uint element_size; uint element_count; };',
};

// ---- pico/stdio.h and what stops a program

/** The core sends these texts to its debug port (posix.cpp), and the Arduino IDE has that switched off unless somebody chooses one. */
const unseen = (m: Machine, text: string): number => {
  takes(m, 2 + text.length * 0.1);
  m.world.note('printf', 'Pico\'da printf ve puts yazıları hiçbir yerde görünmez: Arduino IDE\'de Debug Port kapalı gelir. Yazının bilgisayara gitmesi için Serial.printf yaz.', 'On the Pico nobody sees what printf and puts write: the debug port of the Arduino IDE is switched off. Write Serial.printf to send the text to the computer.');
  return text.length;
};
export const PICO_STDIO: Library = {
  ...only('pico/stdio.h'),
  functions: {
    'int printf(text pattern, ...)': (m: Machine, pattern: string, ...values: unknown[]) => unseen(m, format(m, pattern, values)),
    'int puts(text line)': (m: Machine, line: string) => unseen(m, `${line}\n`),
    'int putchar(int letter)': (m: Machine, letter: number) => (unseen(m, String.fromCharCode(letter & 255)), letter),
    'void hard_assert(bool holds)': (m: Machine, holds: number) => void (holds || m.stop('Program kendini durdurdu: hard_assert içindeki koşul doğru değil.', 'The program has stopped itself: the condition in hard_assert is not true.')),
    'void panic(text pattern, ...)': (m: Machine, pattern: string, ...values: unknown[]) => {
      const text = format(m, pattern, values).trim();
      m.stop(`Program panic ile kendini durdurdu: ${text}`, `The program has stopped itself with panic: ${text}`);
    },
  },
  // pico/error.h
  constants: { PICO_OK: 0, PICO_ERROR_NONE: 0, PICO_ERROR_TIMEOUT: -1, PICO_ERROR_GENERIC: -2, PICO_ERROR_NO_DATA: -3, PICO_ERROR_INSUFFICIENT_RESOURCES: -13 },
};

// ---- the Arduino core

const chance = (m: Machine): number => (takes(m, 1, 1), Math.floor(m.world.chance() * 2 ** 32) >>> 0);
export const PICO_RAND: Library = {
  ...only('pico/rand.h'),
  functions: { 'uint32_t get_rand_32()': chance, 'uint64_t get_rand_64()': (m: Machine) => chance(m) * 2 ** 21 + (chance(m) >>> 11) },
};

/** Bytes of memory for the program that are free at the start, about. */
const HEAP = [230_000, 480_000] as const;
export const RP2040_SUPPORT: Library = {
  ...only('RP2040Support.h'),
  needs: ['hardware/clocks.h', 'hardware/watchdog.h', 'pico/multicore.h', 'pico/rand.h'],
  functions: {
    'uint32_t coff_cycles_()': (m: Machine) => Math.floor((m.time * pico(m).hertz) / 1e6) >>> 0,
    'uint64_t coff_cycles_64_()': (m: Machine) => Math.floor((m.time * pico(m).hertz) / 1e6),
    'int coff_heap_()': (m: Machine) => HEAP[pico(m).version],
    'void coff_reboot_()': reboot,
    'void coff_core1_()': (m: Machine) => m.world.note('core1 again', 'rp2040.restartCore1() ve idleOtherCore() burada henüz yok. İki çekirdek arasında mutex_t kullan.', 'rp2040.restartCore1() and idleOtherCore() are not here yet. Use a mutex_t between the two cores.'),
    'void coff_feed_()': (m: Machine) => guard(m),
  },
  code: `class RP2040Fifo {
public:
  void push(uint32_t value) { multicore_fifo_push_blocking(value); }
  bool push_nb(uint32_t value) { if (!multicore_fifo_wready()) return false; multicore_fifo_push_blocking(value); return true; }
  uint32_t pop() { return multicore_fifo_pop_blocking(); }
  bool pop_nb(uint32_t* value) { if (!multicore_fifo_rvalid()) return false; *value = multicore_fifo_pop_blocking(); return true; }
  int available() { return multicore_fifo_rvalid() ? 1 : 0; }
  void clear() { multicore_fifo_drain(); }
};
class RP2040 {
public:
  RP2040Fifo fifo;
  int f_cpu() { return clock_get_hz(clk_sys); }
  int cpuid() { return get_core_num(); }
  uint32_t getCycleCount() { return coff_cycles_(); }
  uint64_t getCycleCount64() { return coff_cycles_64_(); }
  int getFreeHeap() { return coff_heap_(); }
  uint32_t hwrand32() { return get_rand_32(); }
  void wdt_begin(uint32_t ms) { watchdog_enable(ms, false); }
  void wdt_reset() { coff_feed_(); }
  void reboot() { coff_reboot_(); }
  void restart() { coff_reboot_(); }
  void restartCore1() { coff_core1_(); }
  void idleOtherCore() { coff_core1_(); }
  void resumeOtherCore() { coff_core1_(); }
};
RP2040 rp2040;`,
};

/** The button on the board, which `if (BOOTSEL)` asks for. */
export const BOOTSEL: Library = {
  ...only('Bootsel.h'),
  functions: {
    'bool coff_bootsel_()': (m: Machine) => {
      m.world.note('bootsel', 'BOOTSEL düğmesine burada basılamaz, bu yüzden BOOTSEL hep false verir. Denemek için bir pine düğme bağla.', 'The BOOTSEL button cannot be pressed here, so BOOTSEL always gives false. Connect a button to a pin to try it out.');
      takes(m, 20, 20);
      return 0;
    },
  },
  code: 'class Bootsel_ { public: operator bool() { return coff_bootsel_(); } };\nBootsel_ BOOTSEL;',
};

/** A serial line that a PIO makes. Several of them can listen at the same time. */
class SerialPio extends SoftwareSerial {
  protected override get name(): string {
    return 'SerialPIO';
  }
  override listen(): number {
    return 1;
  }
}
export const SERIAL_PIO: Library = {
  ...only('SerialPIO.h'),
  classes: {
    SerialPIO: {
      make: { '(int tx, int rx, int room = 32)': (_m: Machine, tx: number, rx: number, room: number) => Object.assign(new SerialPio(rx, tx), { most: room }) },
      methods: SOFTWARE_SERIAL.classes!['SoftwareSerial']!.methods,
    },
  },
  constants: { NOPIN: -1 },
};

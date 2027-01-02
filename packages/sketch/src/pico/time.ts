import { after, takes } from '../core.ts';
import { runAt } from '../esp.ts';
import type { Functions, Library } from '../library.ts';
import { FnRef, Ref, type Machine, type World } from '../machine.ts';
import { only, pico, type Bell, type Pico } from './chip.ts';

/** pico/time.h, hardware/timer.h, hardware/clocks.h, hardware/watchdog.h and hardware/sync.h of the Pico SDK. */

// ---- alarms: pico/time.h

/** An alarm of the program. `at`: the moment it was planned for. */
interface Alarm {
  id: number;
  at: number;
  bell: Bell;
}
/** PICO_TIME_DEFAULT_ALARM_POOL_MAX_TIMERS */
const MOST = 16;
class Alarms {
  readonly p: Pico;
  readonly all = new Map<number, Alarm>();
  private last = 0;
  constructor(p: Pico) {
    this.p = p;
  }
  /** `again` gets what the function gives, and says at which moment it is called again, if at all. */
  add(at: number, fn: FnRef, values: (id: number) => unknown[], again: (given: number, planned: number) => number | undefined): number {
    if (this.all.size >= MOST) {
      this.p.m.world.note('alarms', `Aynı anda en çok ${MOST} alarm bekleyebilir. Bu yüzden yenisi kurulmadı.`, `At most ${MOST} alarms can wait at the same time, so the new one was not set.`);
      return -1;
    }
    const id = ++this.last;
    const plan = (when: number): void => {
      const { m } = this.p;
      const bell = this.p.ring(when, () =>
        m.serve(fn, values(id), (given) => {
          if (!this.all.has(id)) return;
          const next = again(Number(given ?? 0), when);
          if (next === undefined) this.all.delete(id);
          else plan(Math.max(next, m.time));
        }),
      );
      this.all.set(id, { id, at: when, bell });
    };
    plan(at);
    return id;
  }
  cancel(id: number): number {
    const alarm = this.all.get(id);
    if (!alarm) return 0;
    this.p.silence(alarm.bell);
    this.all.delete(id);
    return 1;
  }
}
const pools = new WeakMap<Pico, Alarms>();
const pool = (m: Machine): Alarms => {
  const p = pico(m);
  let a = pools.get(p);
  if (!a) pools.set(p, (a = new Alarms(p)));
  return a;
};
const now = (m: Machine): number => Math.floor(m.time);
const given = (m: Machine, fn: unknown): FnRef => (fn instanceof FnRef ? fn : m.stop('Alarm için fonksiyon verilmemiş (NULL). Adını parantezsiz yaz.', 'The function for the alarm is missing (NULL). Write its name without brackets.'));

const alarmAt = (m: Machine, at: number, fn: unknown, data: unknown, late: number): number => {
  takes(m, 1, 1);
  if (at <= m.time && !late) return 0;
  // More than 0: again so many microseconds after the function has ended. Less than 0: so many after the planned moment.
  return pool(m).add(Math.max(at, m.time), given(m, fn), (id) => [id, data], (v, planned) => (v > 0 ? m.time + v : v < 0 ? planned - v : undefined));
};
const alarmIn = (unit: number) => (m: Machine, span: number, fn: unknown, data: unknown, late: number): number => alarmAt(m, m.time + span * unit, fn, data, late);

/** Fields of a `repeating_timer`: delay_us, pool, alarm_id, callback, user_data. */
const repeatEvery = (unit: number) => (m: Machine, span: number, fn: unknown, data: unknown, out: Ref | 0): number => {
  takes(m, 1, 1);
  if (!(out instanceof Ref)) return m.stop('Zamanlayıcının yeri verilmemiş. En üste repeating_timer_t zamanlayici; yaz ve &zamanlayici ver.', 'The place for the timer is missing. Write repeating_timer_t timer; at the top and give &timer.');
  const own = out.at[out.i] as unknown[];
  const us = span * unit || 1;
  const id = pool(m).add(m.time + Math.abs(us), given(m, fn), () => [out], (v, planned) => {
    // The program may have written another delay into it.
    const next = Number(own[0]);
    return v ? (next > 0 ? m.time + next : planned - next) : undefined;
  });
  [own[0], own[2], own[4]] = [us, id, data];
  return Number(id > 0);
};

const TIME: Functions = {
  'uint32_t time_us_32()': (m: Machine) => (takes(m, 1, 0.02), now(m) >>> 0),
  'uint64_t time_us_64()': (m: Machine) => (takes(m, 1, 0.05), now(m)),
  'absolute_time_t get_absolute_time()': (m: Machine) => (takes(m, 1, 0.05), now(m)),
  'uint32_t to_ms_since_boot(absolute_time_t t)': (_m: Machine, t: number) => Math.floor(t / 1000) >>> 0,
  'uint64_t to_us_since_boot(absolute_time_t t)': (_m: Machine, t: number) => t,
  'absolute_time_t from_us_since_boot(uint64_t us)': (_m: Machine, t: number) => t,
  'absolute_time_t delayed_by_us(absolute_time_t t, uint64_t us)': (_m: Machine, t: number, us: number) => t + us,
  'absolute_time_t delayed_by_ms(absolute_time_t t, uint32_t ms)': (_m: Machine, t: number, ms: number) => t + ms * 1000,
  'absolute_time_t make_timeout_time_us(uint64_t us)': (m: Machine, us: number) => now(m) + us,
  'absolute_time_t make_timeout_time_ms(uint32_t ms)': (m: Machine, ms: number) => now(m) + ms * 1000,
  'int64_t absolute_time_diff_us(absolute_time_t from, absolute_time_t to)': (_m: Machine, from: number, to: number) => to - from,
  'bool time_reached(absolute_time_t t)': (m: Machine, t: number) => (takes(m, 1, 0.05), Number(m.time >= t)),
  'void sleep_us(uint64_t us)': (m: Machine, us: number) => after(m, us, () => 0),
  'void sleep_ms(uint32_t ms)': (m: Machine, ms: number) => after(m, ms * 1000, () => 0),
  'void sleep_until(absolute_time_t t)': (m: Machine, t: number) => after(m, Math.max(0, t - m.time), () => 0),
  'void busy_wait_us(uint64_t us)': (m: Machine, us: number) => after(m, us, () => 0),
  'void busy_wait_us_32(uint32_t us)': (m: Machine, us: number) => after(m, us, () => 0),
  'void busy_wait_ms(uint32_t ms)': (m: Machine, ms: number) => after(m, ms * 1000, () => 0),
  'void busy_wait_until(absolute_time_t t)': (m: Machine, t: number) => after(m, Math.max(0, t - m.time), () => 0),

  'alarm_id_t add_alarm_at(absolute_time_t t, function callback, any data, bool fire_if_past)': (m: Machine, t: number, fn: unknown, data: unknown, _t: unknown, late: number) => alarmAt(m, t, fn, data, late),
  'alarm_id_t add_alarm_in_us(uint64_t us, function callback, any data, bool fire_if_past)': (m: Machine, us: number, fn: unknown, data: unknown, _t: unknown, late: number) => alarmIn(1)(m, us, fn, data, late),
  'alarm_id_t add_alarm_in_ms(uint32_t ms, function callback, any data, bool fire_if_past)': (m: Machine, ms: number, fn: unknown, data: unknown, _t: unknown, late: number) => alarmIn(1000)(m, ms, fn, data, late),
  'bool cancel_alarm(alarm_id_t id)': (m: Machine, id: number) => pool(m).cancel(id),
  'int64_t remaining_alarm_time_us(alarm_id_t id)': (m: Machine, id: number) => {
    const alarm = pool(m).all.get(id);
    return alarm ? Math.max(0, Math.round(alarm.at - m.time)) : -1;
  },
  'bool add_repeating_timer_us(int64_t us, function callback, any data, repeating_timer_t* out)': (m: Machine, us: number, fn: unknown, data: unknown, _t: unknown, out: Ref) => repeatEvery(1)(m, us, fn, data, out),
  'bool add_repeating_timer_ms(int32_t ms, function callback, any data, repeating_timer_t* out)': (m: Machine, ms: number, fn: unknown, data: unknown, _t: unknown, out: Ref) => repeatEvery(1000)(m, ms, fn, data, out),
  'bool cancel_repeating_timer(repeating_timer_t* timer)': (m: Machine, timer: Ref) => pool(m).cancel(Number((timer.at[timer.i] as unknown[])[2])),
};
export const PICO_TIME: Library = {
  ...only('pico/time.h'),
  needs: ['hardware/timer.h'],
  functions: Object.fromEntries(Object.entries(TIME).filter(([text]) => !/time_us_|busy_wait/.test(text))),
  constants: { at_the_end_of_time: ['uint64_t', Number.MAX_SAFE_INTEGER], nil_time: ['uint64_t', 0] },
  code: `typedef uint64_t absolute_time_t;
typedef int32_t alarm_id_t;
typedef int64_t (*alarm_callback_t)(alarm_id_t id, void* user_data);
struct repeating_timer { int64_t delay_us; int pool; alarm_id_t alarm_id; int callback; void* user_data; };
typedef struct repeating_timer repeating_timer_t;
typedef bool (*repeating_timer_callback_t)(repeating_timer_t* rt);`,
};

// ---- the four alarms of the chip: hardware/timer.h

class Hard {
  claimed = 0;
  readonly fns: (FnRef | undefined)[] = [];
  readonly bells: (Bell | undefined)[] = [];
}
const hards = new WeakMap<Pico, Hard>();
const hard = (m: Machine): Hard => {
  const p = pico(m);
  let h = hards.get(p);
  // The SDK keeps the last one for add_alarm_in_ms and the others.
  if (!h) hards.set(p, (h = Object.assign(new Hard(), { claimed: 8 })));
  return h;
};
const four = (m: Machine, n: number): number => (n < 4 ? n : m.stop(`Çipte 0 ile 3 arasında dört alarm var, ${n} yok.`, `The chip has four alarms, 0 to 3. There is no ${n}.`));
export const HARDWARE_TIMER: Library = {
  ...only('hardware/timer.h'),
  functions: {
    ...Object.fromEntries(Object.entries(TIME).filter(([text]) => /time_us_|busy_wait/.test(text)).map(([text, f]) => [text.replace('absolute_time_t', 'uint64_t'), f])),
    'void hardware_alarm_claim(uint n)': (m: Machine, n: number) => {
      const h = hard(m);
      if ((h.claimed >> four(m, n)) & 1) m.stop(`${n} numaralı alarm zaten kullanılıyor. Gerçek kart burada durur. Boş olanı hardware_alarm_claim_unused(true) verir.`, `Alarm ${n} is in use already. A real board stops here. hardware_alarm_claim_unused(true) gives a free one.`);
      h.claimed |= 1 << n;
    },
    'int hardware_alarm_claim_unused(bool required)': (m: Machine, required: number) => {
      const h = hard(m);
      const n = [0, 1, 2, 3].find((k) => !((h.claimed >> k) & 1));
      if (n === undefined) return required ? m.stop('Boş alarm kalmadı. Gerçek kart burada durur.', 'No alarm is free any more. A real board stops here.') : -1;
      h.claimed |= 1 << n;
      return n;
    },
    'void hardware_alarm_unclaim(uint n)': (m: Machine, n: number) => void (hard(m).claimed &= ~(1 << four(m, n))),
    'void hardware_alarm_set_callback(uint n, function callback)': (m: Machine, n: number, fn: unknown) => void (hard(m).fns[four(m, n)] = fn instanceof FnRef ? fn : undefined),
    // True when the moment is over already.
    'bool hardware_alarm_set_target(uint n, uint64_t t)': (m: Machine, n: number, t: number) => {
      const h = hard(m);
      pico(m).silence(h.bells[four(m, n)]);
      if (t <= m.time) return 1;
      h.bells[n] = pico(m).ring(t, () => {
        const fn = h.fns[n];
        if (fn) m.call(fn, n);
      });
      return 0;
    },
    'void hardware_alarm_cancel(uint n)': (m: Machine, n: number) => pico(m).silence(hard(m).bells[four(m, n)]),
  },
  code: 'typedef void (*hardware_alarm_callback_t)(uint alarm_num);',
};

// ---- hardware/clocks.h

/** The names have other numbers on each chip, so programs only use the names. */
const CLOCKS = { clk_gpout0: 0, clk_gpout1: 1, clk_gpout2: 2, clk_gpout3: 3, clk_ref: 4, clk_sys: 5, clk_peri: 6, clk_usb: 7, clk_adc: 8, clk_rtc: 9, clk_hstx: 10 };
/** Kilohertz that the PLL can make from its crystal of 12 MHz: 2.18.2 of the data sheet. */
function reaches(khz: number): boolean {
  for (let by = 16; by <= 320; by++) {
    const vco = by * 12_000;
    if (vco < 750_000 || vco > 1_600_000) continue;
    for (let a = 1; a <= 7; a++) for (let b = 1; b <= a; b++) if (vco / (a * b) === khz) return true;
  }
  return false;
}
function setClock(m: Machine, hertz: number, required: number): number {
  const p = pico(m);
  if (!reaches(hertz / 1000)) {
    if (required) m.stop(`Çip tam ${hertz / 1e6} MHz ile çalışamaz. Gerçek kart burada durur. 125, 133, 150 ya da 200 MHz gibi bir değer seç.`, `The chip cannot run at exactly ${hertz / 1e6} MHz. A real board stops here. Choose a value such as 125, 133, 150 or 200 MHz.`);
    return 0;
  }
  m.world.sync(m.time);
  p.hertz = hertz;
  runAt(m, hertz / 1e6);
  p.pio.paced(m.time);
  p.clocked?.();
  return 1;
}
export const HARDWARE_CLOCKS: Library = {
  ...only('hardware/clocks.h'),
  functions: {
    'uint32_t clock_get_hz(int clock)': (m: Machine, n: number) => {
      if (n === CLOCKS.clk_sys || n === CLOCKS.clk_peri) return pico(m).hertz;
      return n === CLOCKS.clk_ref ? 12e6 : n === CLOCKS.clk_usb || n === CLOCKS.clk_adc ? 48e6 : n === CLOCKS.clk_rtc ? 46_875 : n === CLOCKS.clk_hstx ? 150e6 : 0;
    },
    'bool set_sys_clock_khz(uint32_t khz, bool required)': (m: Machine, khz: number, required: number) => setClock(m, khz * 1000, required),
    'bool set_sys_clock_hz(uint32_t hz, bool required)': (m: Machine, hz: number, required: number) => setClock(m, hz, required),
    'void set_sys_clock_pll(uint32_t vco, uint a, uint b)': (m: Machine, vco: number, a: number, b: number) => void setClock(m, vco / (a * b), 1),
  },
  constants: CLOCKS,
  code: 'typedef int clock_handle_t;\ntypedef int clock_index;',
};

// ---- hardware/watchdog.h

/** Boards that their watchdog has started again. */
const bitten = new WeakSet<World>();
const dogs = new WeakMap<Pico, { us: number; bell: Bell | undefined }>();
export function guard(m: Machine, us?: number): void {
  const p = pico(m);
  let dog = dogs.get(p);
  if (!dog) {
    // Without it nothing has to be fed.
    if (us === undefined) return;
    dogs.set(p, (dog = { us, bell: undefined }));
  }
  if (us !== undefined) dog.us = us;
  p.silence(dog.bell);
  dog.bell = p.ring(m.time + dog.us, () => {
    bitten.add(m.world);
    m.world.restart('watchdog', 'Bekçi (watchdog) kartı yeniden başlattı, çünkü watchdog_update() ya da rp2040.wdt_reset() zamanında çağrılmadı.', 'The watchdog started the board again because watchdog_update() or rp2040.wdt_reset() was not called in time.');
    m.rest();
  });
}
function watchdog(m: Machine, ms: number): void {
  // The counter has 24 bits. That of the RP2040 goes down twice in each microsecond (erratum E1).
  const most = pico(m).version ? 16_777 : 8388;
  if (ms > most) m.world.note('watchdog most', `Bu çipte bekçi en çok ${most} ms bekler, ${ms} verildi.`, `The watchdog of this chip waits for ${most} ms at most, not for ${ms}.`);
  guard(m, Math.min(ms, most) * 1000);
}
export const reboot = (m: Machine): void => {
  m.world.restart();
  m.rest();
};
export const HARDWARE_WATCHDOG: Library = {
  ...only('hardware/watchdog.h'),
  functions: {
    'void watchdog_enable(uint32_t ms, bool pause_on_debug)': watchdog,
    'void watchdog_update()': (m: Machine) => guard(m),
    'void watchdog_reboot(uint32_t pc, uint32_t sp, uint32_t ms)': (m: Machine, _pc: number, _sp: number, ms: number) => (ms ? watchdog(m, ms) : reboot(m)),
    'bool watchdog_caused_reboot()': (m: Machine) => Number(bitten.has(m.world)),
    'bool watchdog_enable_caused_reboot()': (m: Machine) => Number(bitten.has(m.world)),
  },
};

// ---- hardware/sync.h

export const HARDWARE_SYNC: Library = {
  ...only('hardware/sync.h'),
  functions: {
    'uint32_t save_and_disable_interrupts()': (m: Machine) => {
      const before = Number(m.masked > 0);
      m.masked = Math.max(1, m.masked);
      return before;
    },
    'void restore_interrupts(uint32_t before)': (m: Machine, before: number) => void (m.masked = before ? Math.max(1, m.masked) : 0),
    'void restore_interrupts_from_disabled(uint32_t before)': (m: Machine, before: number) => void (m.masked = before ? Math.max(1, m.masked) : 0),
    // They sleep until something happens: the next interrupt or a word of the other core.
    'void __wfi()': (m: Machine) => after(m, 1, () => 0),
    'void __wfe()': (m: Machine) => after(m, 1, () => 0),
    'void __sev()': (m: Machine) => void (m.waits = true),
    'void __dmb()': (m: Machine) => takes(m, 1, 0.02),
    'void __nop()': (m: Machine) => void (m.time += 1e6 / pico(m).hertz),
    'void tight_loop_contents()': (m: Machine) => takes(m, 1, 0.02),
  },
};

import type { Functions, Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { clockOf, CRYSTAL, insideOf, USUAL } from './chips.ts';
import { Gptimer } from './gptimer.ts';
import { ERRORS, fields, isChip, perChip, refuse } from './help.ts';
import { driverOf } from './old.ts';

/** driver/timer.h: the old names for the timers of driver/gptimer.h, with a group and a number in place of a handle. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG } = ERRORS;
const TAG = 'timer_group';
/** Lines of timer_legacy.c, for each function: group, number, never made. */
type Where = readonly [name: string, group: number, line?: number];

/** One of these timers, with what its registers say. */
class Old extends Gptimer {
  divider: number;
  /** Ticks in a second before they are divided. */
  readonly clock: number;
  config: number[];
  aim = 0;
  alarm = false;
  rewinds = false;
  on = false;
  /** The function that it calls, and what it gives along. */
  isr: readonly [fn: FnRef, value: unknown, raw: boolean] | undefined;
  hears = false;
  constructor(m: Machine, clock: number, config: number[]) {
    const [, , , way, , , divider] = config as [number, number, number, number, number, number, number];
    super(m, clock / divider, way === 1);
    [this.clock, this.divider, this.config] = [clock, divider, config];
    this.state = 1;
    this.rang = () => this.ringing(m);
  }
  /** Gives alarm and number to the clock. */
  arm(): void {
    if (this.alarm) this.set(this.aim, 0, this.rewinds);
    else this.clear();
  }
  start(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    this.run(on);
  }
  private ringing(m: Machine): void {
    // The chip takes the alarm off. The driver puts it back when the timer starts over, or when the function has given a new number.
    this.alarm = false;
    const { isr, aim } = this;
    const after = (again: boolean): void => {
      if (!again) this.clear();
      else if (!this.alarm) {
        this.alarm = true;
        if (!this.rewinds || aim !== this.aim) this.arm();
      }
    };
    if (!isr || !this.hears) return after(false);
    const [fn, value, raw] = isr;
    m.serve(fn, [value], () => after(raw ? this.alarm : this.rewinds || aim !== this.aim));
  }
}

const made = perChip(() => new Map<number, Old>());
/** Groups of the chip, and timers in each. */
const size = (m: Machine): [groups: number, each: number] => (insideOf(m).timers === 1 ? [1, 1] : [2, insideOf(m).timers / 2]);
/** The timer with this group and number, or the refusal of the driver. */
function at(m: Machine, group: number, n: number, [name, line, last]: Where): Old | number {
  const [groups, each] = size(m);
  const no = (l: number, text: string, tr = '', en = ''): number => refuse(m, TAG, `${name}(${l})`, text, WRONG, tr, en);
  if (!(group >= 0 && group < groups)) return no(line, 'TIMER GROUP NUM ERROR', `Bu çipte ${groups} zamanlayıcı grubu var: TIMER_GROUP_0${groups > 1 ? ' ve TIMER_GROUP_1' : ''}.`, `This chip has ${groups} timer ${groups > 1 ? 'groups: TIMER_GROUP_0 and TIMER_GROUP_1' : 'group: TIMER_GROUP_0'}.`);
  if (!(n >= 0 && n < each)) return no(line + 1, 'HW TIMER NUM ERROR', `Bu çipin her grubunda ${each} zamanlayıcı var: TIMER_0${each > 1 ? ' ve TIMER_1' : ''}.`, `Each group of this chip has ${each} timer${each > 1 ? 's: TIMER_0 and TIMER_1' : ': TIMER_0'}.`);
  return made(m).get(group * 2 + n) ?? no(last ?? line + 2, 'HW TIMER NEVER INIT ERROR', 'Önce timer_init(…) yaz.', 'Write timer_init(…) first.');
}
const act = (where: Where, what: (t: Old, v: never, m: Machine) => number | void) => (m: Machine, group: number, n: number, v: unknown): number => {
  const t = at(m, group, n, where);
  return typeof t === 'number' ? t : (what(t, v as never, m) ?? OK);
};
/** The short functions for interrupts check nothing. */
const inside = (what: (t: Old, v: never) => number | void) => (m: Machine, group: number, n: number, v: unknown): number => {
  const t = made(m).get(group * 2 + n);
  if (!t) return m.stop('Bu zamanlayıcı daha hazır değil: önce timer_init(…) yaz. Gerçek kart burada hata verip yeniden başlar.', 'This timer is not ready yet: write timer_init(…) first. A real board stops here with an error and starts again.');
  return what(t, v as never) ?? OK;
};
const tell = (name: string, line: number, value: (t: Old) => number): ReturnType<typeof act> => act([name, line, line + 3], (t, to: unknown, m) => {
  if (!(to instanceof Ref)) return refuse(m, TAG, `${name}(${line + 2})`, 'HW TIMER PARAM ADDR ERROR', WRONG);
  to.at[to.i] = value(t);
  return OK;
});
const hook = (raw: boolean) => (m: Machine, group: number, n: number, fn: unknown, value: unknown, _flags: number): number => {
  const t = at(m, group, n, [raw ? 'timer_isr_register' : 'timer_isr_callback_add', raw ? 297 : 314]);
  if (typeof t === 'number') return t;
  t.isr = fn instanceof FnRef ? [fn, value, raw] : undefined;
  if (raw) m.world.note('timer isr', 'timer_isr_register(…) ile bağlanan fonksiyon her seferinde timer_group_clr_intr_status_in_isr(…) ve timer_group_enable_alarm_in_isr(…) yazmalı. timer_isr_callback_add(…) bunları kendisi yapar.', 'A function attached with timer_isr_register(…) has to call timer_group_clr_intr_status_in_isr(…) and timer_group_enable_alarm_in_isr(…) every time. timer_isr_callback_add(…) does that by itself.');
  else t.hears = true;
  return OK;
};

const T = 'timer_group_t group, timer_idx_t timer';
const CALLS: Functions = {
  [`esp_err_t timer_init(${T}, const timer_config_t* config)`]: (m: Machine, group: number, n: number, config: Ref | 0) => {
    driverOf(m, 'timer', true);
    const [groups, each] = size(m);
    if (!(group >= 0 && group < groups && n >= 0 && n < each)) return at(m, group, n, ['timer_init', 345]) as number;
    if (!config) return refuse(m, TAG, 'timer_init(347)', 'HW TIMER PARAM ADDR ERROR', WRONG);
    const c = [...fields(config)];
    const [alarm, counts, , , reload, source, divider] = c as [number, number, number, number, number, number, number];
    if (divider < 2 || divider > 65536) return refuse(m, TAG, 'timer_init(348)', 'HW TIMER divider outside of [2, 65536] range error', WRONG, '.divider 2 ile 65536 arasında olmalı. 80 ile saniyede bir milyon kez sayar.', '.divider has to be between 2 and 65536. With 80 it counts a million times in a second.');
    made(m).get(group * 2 + n)?.start(false);
    const t = new Old(m, clockOf(m, source || USUAL, isChip(m, 'esp32h2') ? 48e6 : 80e6) ?? 80e6, c);
    made(m).set(group * 2 + n, t);
    [t.alarm, t.rewinds] = [!!alarm, !!reload];
    t.arm();
    t.start(!!counts);
    return OK;
  },
  [`esp_err_t timer_deinit(${T})`]: (m: Machine, group: number, n: number) => {
    const t = at(m, group, n, ['timer_deinit', 402]);
    if (typeof t === 'number') return t;
    t.start(false);
    made(m).delete(group * 2 + n);
    return OK;
  },
  [`esp_err_t timer_start(${T})`]: act(['timer_start', 112], (t) => t.start(true)),
  [`esp_err_t timer_pause(${T})`]: act(['timer_pause', 124], (t) => t.start(false)),
  [`esp_err_t timer_set_counter_value(${T}, uint64_t value)`]: act(['timer_set_counter_value', 101], (t, v: number) => t.write(v)),
  [`esp_err_t timer_get_counter_value(${T}, uint64_t* to)`]: tell('timer_get_counter_value', 71, (t) => t.read()),
  [`esp_err_t timer_get_counter_time_sec(${T}, double* to)`]: tell('timer_get_counter_time_sec', 83, (t) => t.read() / t.hertz),
  [`esp_err_t timer_set_counter_mode(${T}, timer_count_dir_t way)`]: act(['timer_set_counter_mode', 136, 139], (t, way: number) => t.turn(t.hertz, way === 1)),
  [`esp_err_t timer_set_auto_reload(${T}, timer_autoreload_t reload)`]: act(['timer_set_auto_reload', 149, 152], (t, v: number) => {
    t.rewinds = !!v;
    t.arm();
  }),
  [`esp_err_t timer_set_divider(${T}, uint32_t divider)`]: act(['timer_set_divider', 162, 165], (t, v: number, m) => {
    if (v < 2 || v > 65536) return refuse(m, TAG, 'timer_set_divider(164)', 'HW TIMER divider outside of [2, 65536] range error', WRONG);
    t.divider = v;
    t.turn(t.clock / v, t.config[3] === 1);
    return OK;
  }),
  [`esp_err_t timer_set_alarm_value(${T}, uint64_t value)`]: act(['timer_set_alarm_value', 176], (t, v: number) => {
    t.aim = v;
    if (t.alarm) t.arm();
  }),
  [`esp_err_t timer_get_alarm_value(${T}, uint64_t* to)`]: tell('timer_get_alarm_value', 188, (t) => t.aim),
  [`esp_err_t timer_set_alarm(${T}, timer_alarm_t on)`]: act(['timer_set_alarm', 201, 204], (t, v: number) => {
    t.alarm = !!v;
    t.arm();
  }),
  [`esp_err_t timer_enable_intr(${T})`]: act(['timer_enable_intr', 274], (t) => void (t.hears = true)),
  [`esp_err_t timer_disable_intr(${T})`]: act(['timer_disable_intr', 285], (t) => void (t.hears = false)),
  [`esp_err_t timer_isr_callback_add(${T}, any fn, any value, int flags)`]: (m: Machine, group: number, n: number, fn: unknown, _t: unknown, value: unknown, _v: unknown, flags: number) => hook(false)(m, group, n, fn, value, flags),
  [`esp_err_t timer_isr_callback_remove(${T})`]: act(['timer_isr_callback_remove', 334], (t) => void ([t.isr, t.hears] = [undefined, false])),
  [`esp_err_t timer_isr_register(${T}, any fn, any value, int flags, timer_isr_handle_t* to)`]: (m: Machine, group: number, n: number, fn: unknown, _t: unknown, value: unknown, _v: unknown, flags: number) => hook(true)(m, group, n, fn, value, flags),
  [`esp_err_t timer_get_config(${T}, timer_config_t* to)`]: act(['timer_get_config', 430], (t, to: Ref) => {
    const own = fields(to);
    [own[0], own[1], own[2], own[3], own[4], own[6]] = [t.config[0]!, Number(t.on), 0, t.config[3]!, Number(t.rewinds), t.divider];
  }),
  'esp_err_t timer_group_intr_enable(timer_group_t group, uint32_t mask)': (m: Machine, group: number, mask: number) => masks(m, group, mask, true),
  'esp_err_t timer_group_intr_disable(timer_group_t group, uint32_t mask)': (m: Machine, group: number, mask: number) => masks(m, group, mask, false),
  [`void timer_group_clr_intr_status_in_isr(${T})`]: inside(() => OK),
  [`void timer_group_enable_alarm_in_isr(${T})`]: inside((t) => void (t.alarm = true)),
  [`uint64_t timer_group_get_counter_value_in_isr(${T})`]: inside((t) => t.read()),
  [`void timer_group_set_alarm_value_in_isr(${T}, uint64_t value)`]: inside((t, v: number) => void (t.aim = v)),
  [`void timer_group_set_counter_enable_in_isr(${T}, timer_start_t on)`]: inside((t, v: number) => t.start(!!v)),
  'uint32_t timer_group_get_intr_status_in_isr(timer_group_t group)': (m: Machine, group: number) => (made(m).has(group * 2) ? 1 : made(m).has(group * 2 + 1) ? 2 : 0),
  [`bool timer_group_get_auto_reload_in_isr(${T})`]: inside((t) => Number(t.rewinds)),
};
function masks(m: Machine, group: number, mask: number, on: boolean): number {
  if (group < 0 || group >= size(m)[0]) return refuse(m, TAG, `timer_group_intr_${on ? 'enable' : 'disable'}(${on ? 445 : 454})`, 'TIMER GROUP NUM ERROR', WRONG);
  for (const n of [0, 1]) {
    const t = made(m).get(group * 2 + n);
    if (t && mask & (1 << n)) t.hears = on;
  }
  return OK;
}

export const OLD_TIMER: Library = {
  functions: CALLS,
  constants: {
    TIMER_GROUP_0: 0, TIMER_GROUP_1: 1, TIMER_GROUP_MAX: 2, TIMER_0: 0, TIMER_1: 1, TIMER_MAX: 2, TIMER_INTR_T0: 1, TIMER_INTR_T1: 2, TIMER_INTR_WDT: 4, TIMER_INTR_NONE: 0,
    TIMER_COUNT_DOWN: 0, TIMER_COUNT_UP: 1, TIMER_COUNT_MAX: 2, TIMER_PAUSE: 0, TIMER_START: 1, TIMER_ALARM_DIS: 0, TIMER_ALARM_EN: 1, TIMER_ALARM_MAX: 2, TIMER_INTR_LEVEL: 0, TIMER_INTR_MAX: 1,
    TIMER_AUTORELOAD_DIS: 0, TIMER_AUTORELOAD_EN: 1, TIMER_AUTORELOAD_MAX: 2, TIMER_SRC_CLK_APB: USUAL, TIMER_SRC_CLK_DEFAULT: USUAL, TIMER_SRC_CLK_XTAL: CRYSTAL, TIMER_BASE_CLK: 80e6,
  },
  code: `typedef int timer_group_t; typedef int timer_idx_t; typedef int timer_intr_t; typedef int timer_count_dir_t; typedef int timer_start_t; typedef int timer_alarm_t; typedef int timer_intr_mode_t; typedef int timer_autoreload_t; typedef int timer_src_clk_t;
typedef bool (*timer_isr_t)(void *); typedef intr_handle_t timer_isr_handle_t;
struct timer_config_t { timer_alarm_t alarm_en; timer_start_t counter_en; timer_intr_mode_t intr_type; timer_count_dir_t counter_dir; timer_autoreload_t auto_reload; timer_src_clk_t clk_src; uint32_t divider; };`,
  needs: ['esp_err.h', 'esp_intr_alloc.h', 'hal/timer_types.h'],
};

import type { Functions, Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { bell } from './beats.ts';
import { clockNames, clockOf, insideOf } from './chips.ts';
import { ERRORS, fields, handle, held, log, perChip, refuse, thingOf } from './help.ts';
import { driverOf } from './old.ts';

/** driver/gptimer.h: clocks that count beside the program and call a function when they arrive at a number. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_NOT_FOUND: MISSING } = ERRORS;
const TAG = 'gptimer';
/** A timer of a program counts with 64 bits. Here a number is exact up to 53 of them. */
const ROUND = 2 ** 53;
/** Microseconds from the moment of an alarm until the function of the program reads the count, and the shortest time between two calls that a program keeps up with. */
const [LATENCY, LEAST] = [2.6, 20];

export class Gptimer {
  private readonly m: Machine;
  hertz: number;
  private up: boolean;
  /** 0: made, 1: enabled, 2: running. */
  state: 0 | 1 | 2 = 0;
  calls: unknown;
  context: unknown = 0;
  /** What the function of the program gets as its timer. */
  self: unknown;
  /** Hears about an alarm in place of `calls`. */
  rang: (() => void) | undefined;
  private count = 0;
  private since = 0;
  private goal = 0;
  private reload = 0;
  private again = false;
  /** An alarm is set, and it has not rung yet. */
  private wanted = false;
  private armed = false;
  constructor(m: Machine, hertz: number, up: boolean) {
    [this.m, this.hertz, this.up] = [m, hertz, up];
  }
  read(time = this.m.time): number {
    const gone = this.state === 2 ? ((time - this.since) * this.hertz) / 1e6 : 0;
    // Half a billionth of a second more: an alarm is exactly at its number.
    return Math.floor((((this.count + (this.up ? gone : -gone) + 5e-4) % ROUND) + ROUND) % ROUND);
  }
  /** Counts at another pace or the other way from now on. */
  turn(hertz: number, up: boolean): void {
    const count = this.read();
    [this.hertz, this.up] = [hertz, up];
    this.write(count);
  }
  write(count: number): void {
    [this.count, this.since] = [count, this.m.time];
    this.plan();
  }
  set(goal: number, reload: number, again: boolean): void {
    Object.assign(this, { goal, reload, again, wanted: true, armed: true });
    this.plan();
  }
  clear(): void {
    this.wanted = this.armed = this.again = false;
    this.plan();
  }
  run(on: boolean): void {
    if (on) this.since = this.m.time;
    else this.count = this.read();
    this.state = on ? 2 : 1;
    this.armed = on && this.wanted;
    this.plan();
  }
  private plan(): void {
    const { m, goal, reload, hertz } = this;
    const each = (Math.abs(goal - reload) * 1e6) / hertz;
    if (this.state === 2 && this.armed && this.again && each < LEAST) m.world.note('gptimer fast', `Bu zamanlayıcı ${each.toFixed(1)} mikrosaniyede bir çağırsın isteniyor: kartın başka bir işe zamanı kalmaz. alarm_count için daha büyük bir sayı ver.`, `This timer is asked to call every ${each.toFixed(1)} microseconds: the board has no time left for anything else. Give alarm_count a larger number.`);
    const left = this.up ? this.goal - this.count : this.count - this.goal;
    // A number that lies behind already rings at once.
    bell(this.m).at(this.ring, this.state === 2 && this.armed ? Math.max(this.m.time, this.since + (Math.max(0, left) * 1e6) / this.hertz) : Infinity);
  }
  private readonly ring = (): void => {
    const { m } = this;
    const alarm = this.goal;
    const due = this.since + (Math.max(0, this.up ? alarm - this.count : this.count - alarm) * 1e6) / this.hertz;
    if (this.again) {
      // It starts again exactly when it arrives, however late the program looks.
      [this.count, this.since] = [this.reload, Math.max(due, this.since)];
      this.plan();
    } else this.armed = false;
    if (this.rang) this.rang();
    else if (this.calls instanceof FnRef) m.serve(this.calls, [this.self, new Ref([[this.read(m.time + LATENCY), alarm]], 0), this.context], () => undefined);
  };
}

const used = perChip(() => new Set<Gptimer>());
const of = (m: Machine, h: unknown): Gptimer => held(m, h, Gptimer, 'gptimer_new_timer');
const tell = (to: unknown, v: number): number => {
  if (!(to instanceof Ref)) return WRONG;
  to.at[to.i] = v;
  return OK;
};

const CALLS: Functions = {
  'esp_err_t gptimer_new_timer(const gptimer_config_t* config, gptimer_handle_t* to)': (m: Machine, config: Ref, to: Ref) => {
    driverOf(m, 'timer', false);
    if (!config || !to) return refuse(m, TAG, 'gptimer_new_timer(128)', 'invalid argument', WRONG);
    const [source, direction, hertz] = fields(config) as [number, number, number];
    if (!hertz) return refuse(m, TAG, 'gptimer_new_timer(129)', `invalid timer resolution:${hertz}`, WRONG, 'resolution_hz yok: bir saniyede kaç kez sayacağını yaz, örneğin 1000000.', 'There is no resolution_hz: write how often it counts in a second, for example 1000000.');
    const all = used(m);
    if (all.size >= insideOf(m).timers) {
      log(m, 1, TAG, 'gptimer_register_to_group(65): no free timer');
      return refuse(m, TAG, 'gptimer_new_timer(144)', 'register timer failed', MISSING, `Bu çipte ${insideOf(m).timers} zamanlayıcı var ve hepsi kullanılıyor.`, `This chip has ${insideOf(m).timers} of these timers, and all of them are in use.`);
    }
    const clock = clockOf(m, source, m.world.chip.model === 'esp32-h2' ? 48e6 : 80e6);
    if (!clock) {
      log(m, 1, 'esp_clk_tree', 'esp_clk_tree_src_get_freq_hz(21): unknown clk src');
      log(m, 1, TAG, 'gptimer_select_periph_clock(104): get clock source frequency failed');
      return refuse(m, TAG, 'gptimer_new_timer(158)', 'set periph clock failed', WRONG, '.clk_src = GPTIMER_CLK_SRC_DEFAULT yaz.', 'Write .clk_src = GPTIMER_CLK_SRC_DEFAULT.');
    }
    const divider = Math.floor(clock / hertz);
    if (divider < 2 || divider > 65536) return m.stop(`resolution_hz ${hertz} olamaz: bu zamanlayıcı saniyede ${Math.ceil(clock / 65536)} ile ${clock / 2} arasında sayar. Gerçek kart burada bir hata yazıp yeniden başlar.`, `resolution_hz cannot be ${hertz}: this timer counts between ${Math.ceil(clock / 65536)} and ${clock / 2} times in a second. A real board writes an error here and starts again.`);
    const real = Math.floor(clock / divider);
    if (real !== hertz) log(m, 2, TAG, `resolution lost, expect ${hertz}, real ${real}`);
    const t = new Gptimer(m, real, direction === 1);
    all.add(t);
    to.at[to.i] = t.self = handle(t);
    return OK;
  },
  'esp_err_t gptimer_del_timer(gptimer_handle_t timer)': (m: Machine, h: unknown) => {
    const t = of(m, h);
    if (t.state) return refuse(m, TAG, 'gptimer_del_timer(190)', 'timer not in init state', STATE);
    used(m).delete(t);
    return OK;
  },
  'esp_err_t gptimer_set_raw_count(gptimer_handle_t timer, uint64_t count)': (m: Machine, h: unknown, count: number) => (of(m, h).write(count), OK),
  'esp_err_t gptimer_get_raw_count(gptimer_handle_t timer, uint64_t* to)': (m: Machine, h: unknown, to: unknown) => tell(to, of(m, h).read()),
  'esp_err_t gptimer_get_captured_count(gptimer_handle_t timer, uint64_t* to)': (m: Machine, h: unknown, to: unknown) => tell(to, of(m, h).read()),
  'esp_err_t gptimer_get_resolution(gptimer_handle_t timer, uint32_t* to)': (m: Machine, h: unknown, to: unknown) => tell(to, of(m, h).hertz),
  'esp_err_t gptimer_register_event_callbacks(gptimer_handle_t timer, const gptimer_event_callbacks_t* calls, void* context)': (m: Machine, h: unknown, calls: Ref, context: unknown) => {
    if (!thingOf(h, Gptimer) || !calls) return refuse(m, TAG, 'gptimer_register_event_callbacks(263)', 'invalid argument', WRONG);
    const t = of(m, h);
    if (t.calls === undefined && t.state) return refuse(m, TAG, 'gptimer_register_event_callbacks(279)', 'timer not in init state', STATE, 'Önce gptimer_register_event_callbacks(…), sonra gptimer_enable(…) yaz.', 'First gptimer_register_event_callbacks(…), then gptimer_enable(…).');
    [t.calls, t.context] = [fields<unknown[]>(calls)[0], context];
    return OK;
  },
  'esp_err_t gptimer_set_alarm_action(gptimer_handle_t timer, const gptimer_alarm_config_t* config)': (m: Machine, h: unknown, config: Ref | 0) => {
    const t = of(m, h);
    if (!config) return t.clear(), OK;
    const [goal, reload, [again]] = fields(config) as unknown as [number, number, [number]];
    if (again && goal === reload) return WRONG;
    t.set(goal, reload, !!again);
    return OK;
  },
  'esp_err_t gptimer_enable(gptimer_handle_t timer)': (m: Machine, h: unknown) => {
    const t = of(m, h);
    if (t.state) return refuse(m, TAG, 'gptimer_enable(347)', 'timer not in init state', STATE);
    t.state = 1;
    return OK;
  },
  'esp_err_t gptimer_disable(gptimer_handle_t timer)': (m: Machine, h: unknown) => {
    const t = of(m, h);
    if (t.state !== 1) return refuse(m, TAG, 'gptimer_disable(368)', 'timer not in enable state', STATE, t.state ? 'Zamanlayıcı daha çalışıyor: önce gptimer_stop(…) yaz.' : '', t.state ? 'The timer is still running: write gptimer_stop(…) first.' : '');
    t.state = 0;
    return OK;
  },
  'esp_err_t gptimer_start(gptimer_handle_t timer)': (m: Machine, h: unknown) => {
    const t = of(m, h);
    if (t.state === 2) return OK;
    if (!t.state) {
      m.world.note('gptimer start', 'gptimer_start(…) için zamanlayıcı önce açılmalı: gptimer_enable(…) yaz.', 'Before gptimer_start(…) the timer has to be enabled: write gptimer_enable(…).');
      return STATE;
    }
    t.run(true);
    return OK;
  },
  'esp_err_t gptimer_stop(gptimer_handle_t timer)': (m: Machine, h: unknown) => {
    const t = of(m, h);
    if (!t.state) return STATE;
    if (t.state === 2) t.run(false);
    return OK;
  },
};

export const GPTIMER: Library = {
  functions: CALLS,
  constants: { ...clockNames('GPTIMER'), GPTIMER_COUNT_DOWN: 0, GPTIMER_COUNT_UP: 1 },
  code: `typedef int gptimer_clock_source_t; typedef int gptimer_count_direction_t;
struct gptimer_t { int id; }; typedef gptimer_t *gptimer_handle_t;
struct gptimer_alarm_event_data_t { uint64_t count_value; uint64_t alarm_value; };
typedef bool (*gptimer_alarm_cb_t)(gptimer_handle_t timer, const gptimer_alarm_event_data_t *edata, void *user_ctx);
struct gptimer_event_callbacks_t { gptimer_alarm_cb_t on_alarm; };
struct gptimer_flags_ { uint32_t intr_shared; uint32_t allow_pd; uint32_t backup_before_sleep; };
struct gptimer_config_t { gptimer_clock_source_t clk_src; gptimer_count_direction_t direction; uint32_t resolution_hz; int intr_priority; gptimer_flags_ flags; };
struct gptimer_alarm_flags_ { uint32_t auto_reload_on_alarm; };
struct gptimer_alarm_config_t { uint64_t alarm_count; uint64_t reload_count; gptimer_alarm_flags_ flags; };`,
  needs: ['esp_err.h'],
};

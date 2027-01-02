import { feels, PADS, touchWakes } from '../esp.ts';
import type { Functions, Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { bell } from './beats.ts';
import { only } from './chips.ts';
import { ERRORS, fields, handle, held, isChip, perChip, play, refuse, type Work } from './help.ts';
import { driverOf } from './old.ts';

/** driver/touch_sens.h: pins that feel a finger. On the first ESP32 a touch makes the number smaller, on the S2 and the S3 larger. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_TIMEOUT: LATE } = ERRORS;
const TAG = 'touch';
/** Microseconds from one look at all channels to the next one. */
const SCAN = 10_000;

/** Is this the first kind of the hardware? */
export const first = (m: Machine): boolean => isChip(m, 'esp32');
/** Smallest and largest channel. Channel 0 of the second kind is only inside of the chip. */
export const channels = (m: Machine): readonly [number, number] => (first(m) ? [0, 9] : [1, 14]);
export const padPin = (m: Machine, channel: number): number => (first(m) ? PADS[channel]! : channel);
/** What a channel counts. `scale`: how long and between which voltages it is charged, 1 for the usual numbers of the Arduino core. */
export function counted(m: Machine, channel: number, scale: number): number {
  const touched = m.world.touched(padPin(m, channel));
  const noise = (m.world.chance() - 0.5) * 0.004;
  return Math.round((first(m) ? (touched ? 14 : 72) : touched ? 98_000 : 31_000) * scale * (1 + noise));
}
/** Upper and lower voltage of the charge, by their numbers. */
const HIGH = [0.9, 1, 1.1, 1.2, 1.4, 1.5, 1.6, 1.7, 1.9, 2, 2.1, 2.2, 2.4, 2.5, 2.6, 2.7];
/** The Arduino core lets the first kind count for 4096 ticks between 0.5 and 2.7 V, and the second kind 500 times between 0.5 and 2.2 V. */
export const scaleOf = (m: Machine, long: number, high: number, low: number): number => (first(m) ? (long / 4096) * (2.2 / (high - low)) : (long / 500) * ((high - low) / 1.7));

class Channel {
  readonly owner: Controller;
  readonly id: number;
  limit = 0;
  /** The newest number, the calm one, and the one without a finger. */
  raw = 0;
  smooth = 0;
  base = 0;
  active = false;
  self: unknown;
  constructor(owner: Controller, id: number) {
    [this.owner, this.id] = [owner, id];
  }
}
class Controller {
  private readonly m: Machine;
  readonly all = new Map<number, Channel>();
  scale = 1;
  /** Microseconds for one channel. */
  each = 500;
  below = true;
  enabled = false;
  scanning = false;
  /** Microseconds between two looks, and the function of the program that calms the numbers. 0: no filter. */
  filter = 0;
  own: FnRef | undefined;
  ownContext: unknown = 0;
  calls: unknown[] = [];
  context: unknown = 0;
  self: unknown;
  constructor(m: Machine) {
    this.m = m;
  }
  private call(n: number, event: unknown[]): void {
    const fn = this.calls[n];
    if (fn instanceof FnRef) this.m.serve(fn, [this.self, new Ref([event], 0), this.context], () => undefined);
  }
  get mask(): number {
    return [...this.all.values()].reduce((sum, c) => sum | (c.active ? 1 << c.id : 0), 0);
  }
  private event(c: Channel): unknown[] {
    return first(this.m) ? [c.self, c.id] : [c.self, c.id, this.mask];
  }
  /** One look at a channel, with the filter behind it. */
  measure(c: Channel, then: () => void = () => undefined): void {
    const { m } = this;
    c.raw = counted(m, c.id, this.scale);
    const done = (smooth: number): void => {
      c.smooth = smooth;
      c.base ||= smooth;
      then();
      // The number without a finger follows slowly, and not at all during a touch.
      if (!c.active) c.base += Math.round((smooth - c.base) / 4);
    };
    if (this.own) m.serve(this.own, [c.self, new Ref([[c.smooth, c.raw]], 0), this.ownContext], (value) => done(Number(value) >>> 0));
    else done(c.smooth && this.filter ? c.smooth - (c.smooth >> 1) + (c.raw >> 1) : c.raw);
  }
  private judge(c: Channel): void {
    const now = first(this.m) ? (this.below ? c.smooth < c.limit : c.smooth >= c.limit) : c.smooth - c.base > c.limit;
    if (first(this.m) && !this.filter) return;
    if (now === c.active) return;
    c.active = now;
    this.call(now ? 0 : 1, this.event(c));
  }
  readonly scan = (): void => {
    const { m } = this;
    let hit = 0;
    for (const c of this.all.values()) {
      this.measure(c, () => this.judge(c));
      if (first(m) && (this.below ? c.raw < c.limit : c.raw >= c.limit)) hit |= 1 << c.id;
      if (!first(m)) this.call(2, this.event(c));
    }
    if (hit) this.call(2, [hit]);
    const last = [...this.all.values()].at(-1);
    if (last && !first(m)) this.call(3, this.event(last));
    bell(m).at(this.scan, m.time + (first(m) && this.filter ? this.filter : SCAN));
  };
  run(on: boolean): void {
    this.scanning = on;
    bell(this.m).at(this.scan, on ? this.m.time + this.each * this.all.size : Infinity);
  }
}
const one = perChip<{ now: Controller | undefined }>(() => ({ now: undefined }));

/** Takes the numbers of a config over. They were put into one row by the code below. */
function setUp(m: Machine, c: Controller, count: number, long: number, high: number, low: number, below: number): number {
  const where = 's_touch_convert_to_hal_config';
  if (!count) {
    refuse(m, TAG, `${where}(${first(m) ? 153 : 157})`, 'at least one sample configuration required', WRONG);
    return WRONG;
  }
  if (count > 1) return refuse(m, TAG, `${where}(${first(m) ? 155 : 159})`, 'at most 1 sample configurations supported', WRONG);
  // The first kind is told milliseconds, and its counter of 8 MHz ends at 0x7fff.
  const ticks = first(m) ? Math.min(0x7fff, long * 8000) : long;
  c.scale = scaleOf(m, ticks, HIGH[high] ?? 2.7, 0.5 + low * 0.1);
  c.each = first(m) ? ticks / 8 : long;
  c.below = !below;
  return OK;
}
const controllerOf = (m: Machine, h: unknown): Controller => held(m, h, Controller, 'touch_sensor_new_controller');
const channelOf = (m: Machine, h: unknown): Channel => held(m, h, Channel, 'touch_sensor_new_channel');
const isNull = (m: Machine, where: string, name: string): number => refuse(m, TAG, where, `input parameter '${name}' is NULL`, WRONG);
const OFF_FIRST = ['Please disable the touch sensor first', 'Önce touch_sensor_disable(…) yaz.', 'Write touch_sensor_disable(…) first.'] as const;
const act = (name: string, lines: readonly [number, number], enabled: boolean | undefined, words: readonly [string, string?, string?], what: (m: Machine, c: Controller, ...values: never[]) => number | void) => (m: Machine, h: unknown, ...values: unknown[]): number => {
  if (!h) return isNull(m, `${name}(${lines[0]})`, 'sens_handle');
  const c = controllerOf(m, h);
  if (enabled !== undefined && c.enabled !== enabled) return refuse(m, TAG, `${name}(${lines[1]})`, words[0], STATE, words[1], words[2]);
  return what(m, c, ...(values as never[])) ?? OK;
};
const limit = (m: Machine, c: Channel, value: number): number => {
  const most = first(m) ? 0xffff : 0x3fffff;
  if (value > most) return refuse(m, TAG, `touch_priv_config_channel(${first(m) ? 222 : 210})`, `the active threshold out of range 0~${most}`, WRONG);
  c.limit = value;
  feels(m, padPin(m, c.id), true);
  return OK;
};
const H = 'touch_sensor_handle_t handle';
const nothing = (tr: string, en: string) => (m: Machine, _h: unknown, config: unknown): number => {
  if (config) m.world.note(`touch ${en}`, `${tr} burada bir şey değiştirmez: dokunma her zaman tam algılanır.`, `${en} changes nothing here: a touch is always felt exactly.`);
  return OK;
};

const CALLS: Functions = {
  'esp_err_t touch_new_(int count, float length, int high, int low, int mode, touch_sensor_handle_t* to)': (m: Machine, count: number, long: number, high: number, low: number, mode: number, to: Ref) => {
    driverOf(m, 'touch', false);
    if (!to) return isNull(m, 'touch_sensor_new_controller(72)', 'ret_sens_handle');
    if (one(m).now) return refuse(m, TAG, 'touch_sensor_new_controller(73)', 'Touch sensor has been allocated', STATE);
    const c = new Controller(m);
    const bad = setUp(m, c, count, long, high, low, mode);
    if (bad) return refuse(m, TAG, 'touch_sensor_new_controller(82)', 'Failed to configure the touch controller', bad);
    one(m).now = c;
    to.at[to.i] = c.self = handle(c);
    return OK;
  },
  [`esp_err_t touch_set_(${H}, int count, float length, int high, int low, int mode)`]: act('touch_sensor_reconfig_controller', [224, 230], false, OFF_FIRST, (m, c, count: number, long: number, high: number, low: number, mode: number) => setUp(m, c, count, long, high, low, mode)),
  [`esp_err_t touch_sensor_del_controller(${H})`]: act('touch_sensor_del_controller', [100, 106], false, ['Touch sensor has not disabled'], (m, c) => {
    if (c.all.size) return refuse(m, TAG, 'touch_sensor_del_controller(108)', 'There are still some touch channels not deleted', STATE);
    one(m).now = undefined;
    return OK;
  }),
  [`esp_err_t touch_pad_new_(${H}, int channel, uint32_t limit, touch_channel_handle_t* to)`]: act('touch_sensor_new_channel', [135, 146], false, OFF_FIRST, (m, c, id: number, value: number, to: Ref) => {
    if (!to) return isNull(m, 'touch_sensor_new_channel(137)', 'ret_chan_handle');
    const [low, high] = channels(m);
    if (id < low || id > high) return refuse(m, TAG, 'touch_sensor_new_channel(138)', 'The channel number is out of supported range', WRONG, `Bu çipte dokunma kanalları ${low} ile ${high} arasıdır. Buraya pin numarasını değil, kanalı yaz.`, `The touch channels of this chip are ${low} to ${high}. Write the channel here and not the number of the pin.`);
    if (c.all.has(id)) return refuse(m, TAG, 'touch_sensor_new_channel(147)', `The channel ${id} has been registered`, STATE);
    const channel = new Channel(c, id);
    const bad = limit(m, channel, value);
    if (bad) return refuse(m, TAG, 'touch_sensor_new_channel(158)', 'Failed to configure the touch channel', bad);
    c.all.set(id, channel);
    to.at[to.i] = channel.self = handle(channel);
    return OK;
  }),
  'esp_err_t touch_pad_limit_(touch_channel_handle_t channel, uint32_t limit)': (m: Machine, h: unknown, value: number) => {
    if (!h) return isNull(m, 'touch_sensor_reconfig_channel(291)', 'chan_handle');
    const c = channelOf(m, h);
    if (c.owner.enabled) return refuse(m, TAG, 'touch_sensor_reconfig_channel(297)', OFF_FIRST[0], STATE, OFF_FIRST[1], OFF_FIRST[2]);
    return limit(m, c, value);
  },
  'esp_err_t touch_sensor_del_channel(touch_channel_handle_t channel)': (m: Machine, h: unknown) => {
    if (!h) return isNull(m, 'touch_sensor_del_channel(179)', 'chan_handle');
    const c = channelOf(m, h);
    if (c.owner.enabled) return refuse(m, TAG, 'touch_sensor_del_channel(184)', OFF_FIRST[0], STATE, OFF_FIRST[1], OFF_FIRST[2]);
    c.owner.all.delete(c.id);
    feels(m, padPin(m, c.id), false);
    return OK;
  },
  'int touch_about_(touch_channel_handle_t channel, int what)': (m: Machine, h: unknown, what: number) => {
    const c = channelOf(m, h);
    return [c.id, padPin(m, c.id), c.limit][what]!;
  },
  [`esp_err_t touch_filter_(${H}, int ms, any own, void* context)`]: act('touch_sensor_config_filter', [332, 334], undefined, OFF_FIRST, (_m, c, ms: number, own: unknown, _type: unknown, context: unknown) => {
    [c.filter, c.own, c.ownContext] = [ms * 1000, own instanceof FnRef ? own : undefined, context];
  }),
  [`esp_err_t touch_sensor_enable(${H})`]: act('touch_sensor_enable', [241, 246], false, ['Touch sensor has already enabled'], (_m, c) => void (c.enabled = true)),
  [`esp_err_t touch_sensor_disable(${H})`]: act('touch_sensor_disable', [272, 276], true, ['Touch sensor has not enabled'], (_m, c) => {
    c.run(false);
    c.enabled = false;
  }),
  [`esp_err_t touch_sensor_start_continuous_scanning(${H})`]: act('touch_sensor_start_continuous_scanning', [308, 311], true, ['Please enable the touch sensor first', 'Önce touch_sensor_enable(…) yaz.', 'Write touch_sensor_enable(…) first.'], (m, c) => (c.scanning ? refuse(m, TAG, 'touch_sensor_start_continuous_scanning(312)', 'Continuous scanning has started already', STATE) : c.run(true))),
  [`esp_err_t touch_sensor_stop_continuous_scanning(${H})`]: act('touch_sensor_stop_continuous_scanning', [333, 336], undefined, [''], (m, c) => (c.scanning ? c.run(false) : refuse(m, TAG, 'touch_sensor_stop_continuous_scanning(336)', 'Continuous scanning not started yet', STATE))),
  [`esp_err_t touch_sensor_trigger_oneshot_scanning(${H}, int ms)`]: act('touch_sensor_trigger_oneshot_scanning', [356, 359], true, ['Please enable the touch sensor first', 'Önce touch_sensor_enable(…) yaz.', 'Write touch_sensor_enable(…) first.'], (m, c, ms: number) => {
    if (c.scanning) return refuse(m, TAG, 'touch_sensor_trigger_oneshot_scanning(360)', 'Failed to trigger oneshot scanning because scanning has started', STATE);
    const end = ms < 0 ? Infinity : m.time + ms * 1000;
    return play(m, (function* (): Work {
      for (const channel of c.all.values()) {
        yield c.each;
        if (m.time > end + 10_000) return refuse(m, TAG, 'touch_sensor_trigger_oneshot_scanning(393)', 'Wait for measurement done timeout', LATE);
        c.measure(channel);
      }
      return OK;
    })());
  }),
  [`esp_err_t touch_calls_(${H}, const touch_event_callbacks_t* calls, void* context)`]: act('touch_sensor_register_callbacks', [418, 436], false, OFF_FIRST, (m, c, calls: Ref, context: unknown) => {
    if (!calls) return isNull(m, 'touch_sensor_register_callbacks(419)', 'callbacks');
    const list = fields<unknown[]>(calls);
    if (first(m) && !c.filter && (list[0] || list[1])) return refuse(m, TAG, 'touch_sensor_register_callbacks(430)', 'filter has not configured', STATE, 'Önce touch_sensor_config_filter(…) yaz: ESP32 bu olayları filtreden sonraki sayıya bakarak verir.', 'Write touch_sensor_config_filter(…) first: the ESP32 takes these events from the number behind the filter.');
    [c.calls, c.context] = [[...list], context];
    return OK;
  }),
  'esp_err_t touch_channel_read_data(touch_channel_handle_t channel, int kind, uint32_t* to)': (m: Machine, h: unknown, kind: number, to: Ref) => {
    const where = (line: number): string => `touch_priv_channel_read_data(${line})`;
    if (!h) return isNull(m, 'touch_channel_read_data(447)', 'chan_handle');
    if (!to) return isNull(m, 'touch_channel_read_data(448)', 'data');
    const c = channelOf(m, h);
    if (kind < 0 || kind > (first(m) ? 1 : 3)) return refuse(m, TAG, where(first(m) ? 251 : 243), 'The channel data type is invalid', WRONG);
    // In 5.5 the first kind says this for the raw number as well.
    if (first(m) && (!kind || !c.owner.filter)) return refuse(m, TAG, where(253), 'The software filter has not configured', STATE, 'ESP32 çipinde touch_sensor_config_filter(…) yaz ve TOUCH_CHAN_DATA_TYPE_SMOOTH oku.', 'On the ESP32 write touch_sensor_config_filter(…) and read TOUCH_CHAN_DATA_TYPE_SMOOTH.');
    if (kind === 3) return refuse(m, TAG, where(245), 'This is not a proximity sensing channel', WRONG);
    to.at[to.i] = [c.raw, c.smooth, c.base][kind]!;
    return OK;
  },
  'esp_err_t touch_base_(touch_channel_handle_t channel, int again)': (m: Machine, h: unknown, again: number) => {
    const c = channelOf(m, h);
    if (again) c.base = c.smooth;
    return OK;
  },
  [`esp_err_t touch_sleep_(${H}, int level)`]: act('touch_sensor_config_sleep_wakeup', [276, 287], false, OFF_FIRST, (m, _c, level: number) => touchWakes(m, level < 0 ? undefined : level ? 'deep' : 'light')),
  [`esp_err_t touch_sensor_config_waterproof(${H}, const void* config)`]: nothing('Su koruması', 'The protection against water'),
  [`esp_err_t touch_sensor_config_denoise_channel(${H}, const void* config)`]: nothing('Gürültü kanalı', 'The channel against noise'),
  [`esp_err_t touch_sensor_config_proximity_sensing(${H}, const void* config)`]: (m: Machine) => m.stop('Yaklaşma algılama burada yok: bir pin yalnız dokunmayı algılar. TOUCH_CHAN_DATA_TYPE_SMOOTH ile dokunmayı oku.', 'Feeling something that comes near is not here: a pin feels a touch only. Read the touch with TOUCH_CHAN_DATA_TYPE_SMOOTH.'),
};
const row = (prefix: string, words: string): Record<string, number> => Object.fromEntries(words.split(' ').map((word, i) => [prefix + word, i]));
export const TOUCH_LACKS = only('touch', 'dokunma algılayan pin yok. TTP223 gibi bir dokunma modülü ya da düğme bağla.', 'has no pins that feel a touch. Connect a touch module such as a TTP223, or a button.');

export const TOUCH: Library = {
  functions: CALLS,
  constants: {
    TOUCH_LIGHT_SLEEP_WAKEUP: 0, TOUCH_DEEP_SLEEP_WAKEUP: 1,
    ...row('TOUCH_CHAN_DATA_TYPE_', 'RAW SMOOTH BENCHMARK PROXIMITY'), ...row('TOUCH_VOLT_LIM_H_', '0V9 1V0 1V1 1V2 1V4 1V5 1V6 1V7 1V9 2V0 2V1 2V2 2V4 2V5 2V6 2V7'), ...row('TOUCH_VOLT_LIM_L_', '0V5 0V6 0V7 0V8'),
    ...row('TOUCH_CHARGE_SPEED_', '0 1 2 3 4 5 6 7'), ...row('TOUCH_INIT_CHARGE_VOLT_', 'LOW HIGH FLOAT'), TOUCH_INIT_CHARGE_VOLT_DEFAULT: 2, ...row('TOUCH_IDLE_CONN_', 'HIGHZ GND'), ...row('TOUCH_BIAS_TYPE_', 'BANDGAP SELF'),
    ...row('TOUCH_INTR_TRIG_ON_', 'BELOW_THRESH ABOVE_THRESH'), ...row('TOUCH_INTR_TRIG_GROUP_', 'BOTH 1'), TOUCH_CHAN_TRIG_GROUP_1: 1, TOUCH_CHAN_TRIG_GROUP_2: 2, TOUCH_CHAN_TRIG_GROUP_BOTH: 3,
    ...row('TOUCH_BM_', 'IIR_FILTER_4 IIR_FILTER_8 IIR_FILTER_16 IIR_FILTER_32 IIR_FILTER_64 IIR_FILTER_128 IIR_FILTER_256 JITTER_FILTER'), ...row('TOUCH_SMOOTH_', 'NO_FILTER IIR_FILTER_2 IIR_FILTER_4 IIR_FILTER_8'),
  },
  // The structs differ between the two kinds of the hardware, as in touch_version_types.h.
  code: `typedef int touch_volt_lim_h_t; typedef int touch_volt_lim_l_t; typedef int touch_charge_speed_t; typedef int touch_init_charge_volt_t; typedef int touch_idle_conn_t; typedef int touch_bias_type_t; typedef int touch_intr_trig_mode_t; typedef int touch_intr_trig_group_t; typedef int touch_chan_data_type_t; typedef int touch_chan_trig_group_t; typedef int touch_benchmark_filter_mode_t; typedef int touch_smooth_filter_mode_t; typedef int touch_sleep_wakeup_level_t;
struct touch_sensor_s { int id; }; typedef touch_sensor_s *touch_sensor_handle_t; struct touch_channel_s { int id; }; typedef touch_channel_s *touch_channel_handle_t;
struct touch_chan_flags_ { uint32_t can_wake_dp_slp : 1; uint32_t is_proxi : 1; uint32_t is_guard : 1; uint32_t is_shield : 1; };
struct touch_chan_info_t { int chan_id; int chan_gpio; union { uint32_t abs_active_thresh[1]; uint32_t active_thresh[1]; }; touch_chan_flags_ flags; };
#if CONFIG_IDF_TARGET_ESP32
#define CHARGE_ charge_duration_ms
#define LIMIT_ abs_active_thresh
struct touch_sensor_sample_config_t { float charge_duration_ms; touch_volt_lim_h_t charge_volt_lim_h; touch_volt_lim_l_t charge_volt_lim_l; };
struct touch_sensor_config_t { uint32_t power_on_wait_us; float meas_interval_us; touch_intr_trig_mode_t intr_trig_mode; touch_intr_trig_group_t intr_trig_group; uint32_t sample_cfg_num; touch_sensor_sample_config_t *sample_cfg; };
struct touch_channel_config_t { uint32_t abs_active_thresh[1]; touch_charge_speed_t charge_speed; touch_init_charge_volt_t init_charge_volt; touch_chan_trig_group_t group; };
struct touch_sw_filter_data_t { uint32_t prev_output; uint32_t curr_input; };
typedef uint32_t (*touch_sw_filter_t)(touch_channel_handle_t chan_handle, const touch_sw_filter_data_t *filter_data, void *user_filter_ctx);
struct touch_sensor_filter_config_t { uint32_t interval_ms; touch_sw_filter_t data_filter_fn; void *user_filter_ctx; };
struct touch_sleep_config_t { touch_sleep_wakeup_level_t slp_wakeup_lvl; touch_sensor_config_t *deep_slp_sens_cfg; };
struct touch_base_event_data_t { touch_channel_handle_t chan; int chan_id; };
struct touch_hw_active_event_data_t { uint32_t active_mask; };
typedef touch_base_event_data_t touch_active_event_data_t; typedef touch_base_event_data_t touch_inactive_event_data_t;
struct touch_event_callbacks_t { bool (*on_active)(touch_sensor_handle_t sens_handle, const touch_active_event_data_t *event, void *user_ctx); bool (*on_inactive)(touch_sensor_handle_t sens_handle, const touch_inactive_event_data_t *event, void *user_ctx); bool (*on_hw_active)(touch_sensor_handle_t sens_handle, const touch_hw_active_event_data_t *event, void *user_ctx); };
int touch_mode_(const touch_sensor_config_t *c) { return c->intr_trig_mode; }
esp_err_t touch_sensor_config_filter(touch_sensor_handle_t handle, const touch_sensor_filter_config_t *config) { return config ? touch_filter_(handle, config->interval_ms, config->data_filter_fn, config->user_filter_ctx) : touch_filter_(handle, 0, 0, 0); }
#else
#define CHARGE_ charge_times
#define LIMIT_ active_thresh
struct touch_sensor_sample_config_t { uint32_t charge_times; touch_volt_lim_h_t charge_volt_lim_h; touch_volt_lim_l_t charge_volt_lim_l; touch_idle_conn_t idle_conn; touch_bias_type_t bias_type; };
struct touch_sensor_config_t { uint32_t power_on_wait_us; float meas_interval_us; uint32_t max_meas_time_us; uint32_t sample_cfg_num; touch_sensor_sample_config_t *sample_cfg; };
struct touch_channel_config_t { uint32_t active_thresh[1]; touch_charge_speed_t charge_speed; touch_init_charge_volt_t init_charge_volt; };
struct touch_filter_benchmark_ { touch_benchmark_filter_mode_t filter_mode; uint32_t jitter_step; int denoise_lvl; };
struct touch_filter_data_ { touch_smooth_filter_mode_t smooth_filter; uint32_t active_hysteresis; uint32_t debounce_cnt; };
struct touch_sensor_filter_config_t { touch_filter_benchmark_ benchmark; touch_filter_data_ data; };
struct touch_sleep_config_t { touch_sleep_wakeup_level_t slp_wakeup_lvl; bool deep_slp_allow_pd; touch_channel_handle_t deep_slp_chan; uint32_t deep_slp_thresh[1]; touch_sensor_config_t *deep_slp_sens_cfg; };
struct touch_base_event_data_t { touch_channel_handle_t chan; int chan_id; uint32_t status_mask; };
typedef touch_base_event_data_t touch_active_event_data_t; typedef touch_base_event_data_t touch_inactive_event_data_t; typedef touch_base_event_data_t touch_meas_done_event_data_t; typedef touch_base_event_data_t touch_scan_done_event_data_t; typedef touch_base_event_data_t touch_timeout_event_data_t; typedef touch_base_event_data_t touch_prox_done_event_data_t;
struct touch_event_callbacks_t { bool (*on_active)(touch_sensor_handle_t sens_handle, const touch_active_event_data_t *event, void *user_ctx); bool (*on_inactive)(touch_sensor_handle_t sens_handle, const touch_inactive_event_data_t *event, void *user_ctx); bool (*on_measure_done)(touch_sensor_handle_t sens_handle, const touch_meas_done_event_data_t *event, void *user_ctx); bool (*on_scan_done)(touch_sensor_handle_t sens_handle, const touch_scan_done_event_data_t *event, void *user_ctx); bool (*on_timeout)(touch_sensor_handle_t sens_handle, const touch_timeout_event_data_t *event, void *user_ctx); bool (*on_proximity_meas_done)(touch_sensor_handle_t sens_handle, const touch_prox_done_event_data_t *event, void *user_ctx); };
struct touch_chan_benchmark_config_t { bool do_reset; };
struct touch_waterproof_flags_ { uint32_t immersion_proof : 1; };
struct touch_waterproof_config_t { touch_channel_handle_t guard_chan; touch_channel_handle_t shield_chan; uint32_t shield_drv; touch_waterproof_flags_ flags; };
struct touch_proximity_config_t { touch_channel_handle_t proximity_chan[3]; uint32_t scan_times; };
struct touch_denoise_chan_config_t { touch_charge_speed_t charge_speed; touch_init_charge_volt_t init_charge_volt; int ref_cap; int resolution; };
int touch_mode_(const touch_sensor_config_t *c) { return 0; }
esp_err_t touch_sensor_config_filter(touch_sensor_handle_t handle, const touch_sensor_filter_config_t *config) { return touch_filter_(handle, config ? 10 : 0, 0, 0); }
esp_err_t touch_channel_config_benchmark(touch_channel_handle_t channel, const touch_chan_benchmark_config_t *config) { return touch_base_(channel, config->do_reset); }
#endif
esp_err_t touch_sensor_new_controller(const touch_sensor_config_t *c, touch_sensor_handle_t *to) { return c->sample_cfg_num && c->sample_cfg ? touch_new_(c->sample_cfg_num, c->sample_cfg->CHARGE_, c->sample_cfg->charge_volt_lim_h, c->sample_cfg->charge_volt_lim_l, touch_mode_(c), to) : touch_new_(0, 0, 0, 0, 0, to); }
esp_err_t touch_sensor_reconfig_controller(touch_sensor_handle_t handle, const touch_sensor_config_t *c) { return c->sample_cfg_num && c->sample_cfg ? touch_set_(handle, c->sample_cfg_num, c->sample_cfg->CHARGE_, c->sample_cfg->charge_volt_lim_h, c->sample_cfg->charge_volt_lim_l, touch_mode_(c)) : touch_set_(handle, 0, 0, 0, 0, 0); }
esp_err_t touch_sensor_new_channel(touch_sensor_handle_t handle, int channel, const touch_channel_config_t *config, touch_channel_handle_t *to) { return touch_pad_new_(handle, channel, config->LIMIT_[0], to); }
esp_err_t touch_sensor_reconfig_channel(touch_channel_handle_t channel, const touch_channel_config_t *config) { return touch_pad_limit_(channel, config->LIMIT_[0]); }
esp_err_t touch_sensor_register_callbacks(touch_sensor_handle_t handle, const touch_event_callbacks_t *calls, void *context) { return touch_calls_(handle, calls, context); }
esp_err_t touch_sensor_config_sleep_wakeup(touch_sensor_handle_t handle, const touch_sleep_config_t *config) { return touch_sleep_(handle, config ? config->slp_wakeup_lvl : -1); }
esp_err_t touch_sensor_get_channel_info(touch_channel_handle_t channel, touch_chan_info_t *to) { to->chan_id = touch_about_(channel, 0); to->chan_gpio = touch_about_(channel, 1); to->active_thresh[0] = touch_about_(channel, 2); to->flags.can_wake_dp_slp = 1; return ESP_OK; }`,
  needs: ['esp_err.h'],
  lacks: TOUCH_LACKS,
};

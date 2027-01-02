import { feels, lastFinger } from '../esp.ts';
import type { Functions, Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { bell } from './beats.ts';
import { ERRORS, fields, perChip, play, refuse, type Work } from './help.ts';
import { driverOf } from './old.ts';
import { channels, counted, first, padPin, scaleOf, TOUCH_LACKS } from './touch.ts';

/** driver/touch_pad.h: the older driver for pins that feel a finger. The first ESP32 and the S2 and S3 have different functions under the same names. */

const { ESP_OK: OK, ESP_FAIL: FAIL, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE } = ERRORS;
const TAG = 'TOUCH_SENSOR';
const SCAN = 10_000;
const ACTIVE = 2;
const INACTIVE = 4;

interface Pad {
  limit: number;
  raw: number;
  smooth: number;
  base: number;
  active: boolean;
}
class Pads {
  private readonly m: Machine;
  ready = false;
  /** What the timer starts by itself, and what the program starts. */
  timer = false;
  running = false;
  readonly all = new Map<number, Pad>();
  /** Cycles of a measurement, and the pause behind it. */
  long: number;
  pause: number;
  /** Upper voltage, lower one, and what goes off the upper one. */
  volts = [3, 0, 2];
  above = false;
  /** Microseconds between two rounds of the filter of the first kind. `stopped`: it is there, and it rests. */
  filter = 0;
  stopped = false;
  own: FnRef | undefined;
  fn: FnRef | undefined;
  context: unknown = 0;
  mask = 0;
  status = 0;
  /** Why the function of the program is called: one for each call that still waits. */
  readonly causes: number[] = [];
  channel = 0;
  shape = [0, 1, 0, 4, 1];
  constructor(m: Machine) {
    this.m = m;
    [this.long, this.pause] = first(m) ? [0x7fff, 0x1000] : [500, 0xf];
  }
  get scale(): number {
    const [high = 3, low = 0, off = 2] = this.volts;
    return scaleOf(this.m, this.long, 2.4 + high * 0.1 - [1.5, 1, 0.5, 0][off]!, 0.5 + low * 0.1);
  }
  read(n: number): number {
    const c = counted(this.m, n, this.scale);
    const pad = this.all.get(n);
    if (pad) pad.raw = c;
    return c;
  }
  private call(cause: number, channel: number): void {
    const { fn } = this;
    if (!fn || !(this.mask & cause)) return;
    this.causes.push(cause);
    this.channel = channel;
    this.m.serve(fn, [this.context], () => void this.causes.shift());
  }
  /** One round over all channels. */
  readonly scan = (): void => {
    const { m } = this;
    const v1 = first(m);
    for (const [n, pad] of this.all) {
      const raw = this.read(n);
      pad.smooth = pad.smooth ? (v1 ? Math.round((pad.smooth * 3 + raw) / 4) : this.shape[4] ? (pad.smooth + raw) >> 1 : raw) : raw;
      pad.base ||= pad.smooth;
      if (v1) {
        if (this.timer && pad.limit && (this.above ? raw > pad.limit : raw < pad.limit)) this.status |= 1 << n;
        continue;
      }
      const now = pad.limit > 0 && pad.smooth - pad.base > pad.limit;
      if (now) this.status |= 1 << n;
      else this.status &= ~(1 << n);
      this.call(1, n);
      if (now !== pad.active) this.call(now ? ACTIVE : INACTIVE, n);
      pad.active = now;
      if (!now) pad.base += Math.round((pad.smooth - pad.base) / 4);
    }
    if (v1 && this.status && this.timer) this.call(1, 0);
    const last = [...this.all.keys()].at(-1);
    if (!v1 && last !== undefined) this.call(8, last);
    if (this.own && this.filter && !this.stopped) {
      const list = (what: 'raw' | 'smooth') => new Ref(Array.from({ length: 10 }, (_, n) => this.all.get(n)?.[what] ?? 0), 0);
      const [raw, smooth] = [list('raw'), list('smooth')];
      m.serve(this.own, [raw, smooth], () => {
        for (const [n, pad] of this.all) pad.smooth = Number(smooth.at[n]);
      });
    }
    this.wind();
  };
  /** Measures in the background only while somebody wants to know. */
  wind(): void {
    const on = first(this.m) ? (this.filter && !this.stopped) || (this.timer && this.mask) : this.running;
    bell(this.m).at(this.scan, on ? this.m.time + (first(this.m) && this.filter ? this.filter : SCAN) : Infinity);
  }
}
const pads = perChip((m) => new Pads(m));

const notReady = (m: Machine, where: string, code: number): number => refuse(m, TAG, where, 'Touch pad not initialized', code, 'Önce touch_pad_init() yaz.', 'Write touch_pad_init() first.');
/** A function of one kind of the hardware only. `instead`: what the other kind has. */
const only = (kind: 1 | 2, instead: string, what: (m: Machine, p: Pads, ...values: never[]) => unknown) => (m: Machine, ...values: unknown[]): unknown => {
  driverOf(m, 'touch', true);
  if (first(m) !== (kind === 1)) {
    const chip = kind === 1 ? 'ESP32' : 'ESP32-S2, ESP32-S3';
    return m.stop(`Bu dokunma fonksiyonu yalnız şu çipte var: ${chip}. ${instead} kullan.`, `This touch function is only there on the ${chip}. Use ${instead}.`);
  }
  return what(m, pads(m), ...(values as never[]));
};
const both = (what: (m: Machine, p: Pads, ...values: never[]) => unknown) => (m: Machine, ...values: unknown[]): unknown => (driverOf(m, 'touch', true), what(m, pads(m), ...(values as never[])));
const bad = (m: Machine, where: string, n: number): number | undefined => {
  const [low, high] = channels(m);
  if (n === 0 && low === 1) return refuse(m, TAG, where, 'TOUCH0 is internal denoise channel', WRONG);
  return n < 0 || n > high ? refuse(m, TAG, where, 'Touch channel error', WRONG, `Bu çipte dokunma kanalları ${low} ile ${high} arasıdır. Buraya pin numarasını değil, kanalı yaz.`, `The touch channels of this chip are ${low} to ${high}. Write the channel here and not the number of the pin.`) : undefined;
};
const put = (to: unknown, value: number): number => {
  const ref = to as Ref;
  ref.at[ref.i] = value;
  return OK;
};
const add = (m: Machine, p: Pads, n: number, limit: number): void => {
  const old = p.all.get(n);
  if (old) old.limit = limit || old.limit;
  else p.all.set(n, { limit, raw: 0, smooth: 0, base: 0, active: false });
  m.world.touched(padPin(m, n));
  p.wind();
};
/** The numbers of a pad, which stand in a field of it. */
const reads = (name: string, line: number, what: 'raw' | 'smooth' | 'base') => only(2, 'touch_pad_read_filtered(…)', (m, p, n: number, to: unknown) => {
  const wrong = bad(m, `${name}(${line})`, n);
  if (wrong !== undefined) return wrong;
  if (!to) return refuse(m, TAG, `${name}(${line + 1})`, `input param '${what === 'raw' ? 'raw_data' : what === 'smooth' ? 'smooth_data' : 'benchmark'}' is NULL`, WRONG);
  return put(to, p.all.get(n)?.[what] ?? 0);
});
const set = (what: (p: Pads, ...values: never[]) => void) => both((_m, p, ...values) => {
  what(p, ...values);
  p.wind();
  return OK;
});
const filtered = (name: string, line: number, what: 'raw' | 'smooth') => only(1, 'touch_pad_filter_read_smooth(…)', (m, p, n: number, to: unknown) => {
  if (!p.ready) return notReady(m, `${name}(${line})`, FAIL);
  const wrong = bad(m, `${name}(${line + 1})`, n);
  if (wrong !== undefined) return wrong;
  if (!p.filter) return refuse(m, TAG, `${name}(${line + 5})`, 'Touch pad filter not initialized', FAIL, 'Önce touch_pad_filter_start(10) yaz.', 'Write touch_pad_filter_start(10) first.');
  const value = p.all.get(n)?.[what] ?? 0;
  put(to, value);
  return value ? OK : STATE;
});
const filters = (name: string, line: number, what: (p: Pads, ...values: never[]) => void) => only(1, 'touch_pad_filter_enable()', (m, p, ...values) => {
  if (!p.filter) return refuse(m, TAG, `${name}(${line})`, 'Touch pad filter not initialized', STATE);
  what(p, ...values);
  p.wind();
  return OK;
});
/** Things that change how the real one copes with water, noise and heat. Here a touch is always clear. */
const calm = (_m: Machine): number => OK;

const CALLS: Functions = {
  'esp_err_t touch_pad_init()': both((_m, p) => ((p.ready = true), OK)),
  'esp_err_t touch_pad_deinit()': both((m, p) => {
    if (!p.ready) return notReady(m, `touch_pad_deinit(${first(m) ? 347 : 295})`, FAIL);
    for (const n of p.all.keys()) feels(m, padPin(m, n), false);
    p.all.clear();
    [p.ready, p.running, p.timer, p.filter, p.mask] = [false, false, false, 0, 0];
    p.wind();
    return OK;
  }),
  'esp_err_t touch_pad_reset()': calm,
  'esp_err_t touch_pad_io_init(int channel)': both((m, _p, n: number) => bad(m, 'touch_pad_io_init(121)', n) ?? OK),
  'esp_err_t touch_pad_config(int channel, int limit)': only(1, 'touch_pad_config(kanal / channel)', (m, p, n: number, limit: number) => {
    if (!p.ready) return notReady(m, 'touch_pad_config(292)', FAIL);
    const wrong = bad(m, 'touch_pad_config(293)', n);
    if (wrong !== undefined) return wrong;
    add(m, p, n, limit & 0xffff);
    feels(m, padPin(m, n), true);
    if (!p.timer) return OK;
    return play(m, (function* (): Work {
      yield SCAN;
      return OK;
    })());
  }),
  'esp_err_t touch_pad_config(int channel)': only(2, 'touch_pad_config(kanal / channel, 0)', (m, p, n: number) => {
    const wrong = bad(m, 'touch_pad_config(268)', n);
    if (wrong === undefined) add(m, p, n, 0);
    return wrong ?? OK;
  }),
  'esp_err_t touch_pad_set_fsm_mode(int mode)': both((m, p, mode: number) => {
    if (mode < 0 || mode > 1) return refuse(m, TAG, 'touch_pad_set_fsm_mode(144)', 'touch fsm mode error', WRONG);
    p.timer = !mode;
    p.wind();
    return OK;
  }),
  'esp_err_t touch_pad_get_fsm_mode(int* mode)': both((_m, p, to: Ref) => put(to, p.timer ? 0 : 1)),
  'esp_err_t touch_pad_fsm_start()': set((p) => void (p.running = true)),
  'esp_err_t touch_pad_fsm_stop()': set((p) => void (p.running = false)),
  'esp_err_t touch_pad_sw_start()': both((m, p) => {
    for (const n of p.all.keys()) p.read(n);
    if (!first(m)) p.scan();
    return OK;
  }),
  'bool touch_pad_meas_is_done()': both(() => true),
  'esp_err_t touch_pad_read(int channel, uint16_t* value)': only(1, 'touch_pad_read_raw_data(…)', (m, p, n: number, to: Ref) => {
    const wrong = bad(m, 'touch_pad_read(401)', n);
    if (wrong !== undefined) return wrong;
    if (!to) return refuse(m, TAG, 'touch_pad_read(402)', "input param 'touch_value' is NULL", WRONG);
    if (!p.ready) return notReady(m, 'touch_pad_read(403)', FAIL);
    if (p.timer) return put(to, p.read(n));
    return play(m, (function* (): Work {
      yield p.long / 8;
      return put(to, p.read(n));
    })());
  }),
  'esp_err_t touch_pad_read_filtered(int channel, uint16_t* value)': filtered('touch_pad_read_filtered', 436, 'smooth'),
  'esp_err_t touch_pad_read_raw_data(int channel, uint16_t* value)': filtered('touch_pad_read_raw_data', 417, 'raw'),
  'esp_err_t touch_pad_read_raw_data(int channel, uint32_t* value)': reads('touch_pad_read_raw_data', 316, 'raw'),
  'esp_err_t touch_pad_filter_read_smooth(int channel, uint32_t* value)': reads('touch_pad_filter_read_smooth', 326, 'smooth'),
  'esp_err_t touch_pad_read_benchmark(int channel, uint32_t* value)': reads('touch_pad_read_benchmark', 336, 'base'),
  'esp_err_t touch_pad_reset_benchmark(int channel)': only(2, 'touch_pad_filter_start(10)', (_m, p, n: number) => {
    for (const [id, pad] of p.all) if (id === n || n === 15) pad.base = pad.smooth;
    return OK;
  }),
  'esp_err_t touch_pad_filter_start(uint32_t ms)': only(1, 'touch_pad_filter_enable()', (m, p, ms: number) => {
    if (ms < 10) return refuse(m, TAG, 'touch_pad_filter_start(488)', 'Touch pad filter period error', WRONG, 'Süre en az bir tik olmalı: 10 milisaniye.', 'The time has to be one tick or more: 10 milliseconds.');
    if (!p.ready) return notReady(m, 'touch_pad_filter_start(489)', STATE);
    if (!p.filter) {
      p.filter = ms * 1000;
      p.scan();
    }
    p.stopped = false;
    p.wind();
    return OK;
  }),
  'esp_err_t touch_pad_filter_stop()': filters('touch_pad_filter_stop', 530, (p) => void (p.stopped = true)),
  'esp_err_t touch_pad_filter_delete()': filters('touch_pad_filter_delete', 543, (p) => void (p.filter = 0)),
  'esp_err_t touch_pad_set_filter_period(uint32_t ms)': filters('touch_pad_set_filter_period', 454, (p, ms: number) => void (p.filter = Math.max(1, ms) * 1000)),
  'esp_err_t touch_pad_get_filter_period(uint32_t* ms)': filters('touch_pad_get_filter_period', 470, (p, to: Ref) => void put(to, p.filter / 1000)),
  'esp_err_t touch_pad_set_filter_read_cb(any fn)': only(1, 'touch_pad_filter_set_config(…)', (_m, p, fn: unknown) => {
    p.own = fn instanceof FnRef ? fn : undefined;
    return OK;
  }),
  'esp_err_t touch_pad_filter_set_config(const void* config)': only(2, 'touch_pad_filter_start(10)', (_m, p, config: Ref) => ((p.shape = [...fields<number[]>(config)]), OK)),
  'esp_err_t touch_pad_filter_get_config(void* config)': only(2, 'touch_pad_get_filter_period(…)', (_m, p, to: Ref) => (p.shape.forEach((n, i) => void (fields<number[]>(to)[i] = n)), OK)),
  'esp_err_t touch_pad_filter_enable()': calm,
  'esp_err_t touch_pad_filter_disable()': calm,
  'esp_err_t touch_pad_set_thresh(int channel, uint32_t limit)': both((m, p, n: number, limit: number) => {
    const wrong = bad(m, `touch_pad_set_thresh(${first(m) ? 176 : 185})`, n);
    if (wrong === undefined) add(m, p, n, limit);
    return wrong ?? OK;
  }),
  'esp_err_t touch_pad_get_thresh(int channel, any limit)': both((m, p, n: number, to: unknown) => bad(m, `touch_pad_get_thresh(${first(m) ? 198 : 205})`, n) ?? put(to, p.all.get(n)?.limit ?? 0)),
  'esp_err_t touch_pad_set_trigger_mode(int mode)': set((p, mode: number) => void (p.above = !!mode)),
  'esp_err_t touch_pad_get_trigger_mode(int* mode)': both((_m, p, to: Ref) => put(to, p.above ? 1 : 0)),
  'esp_err_t touch_pad_set_trigger_source(int source)': calm,
  'esp_err_t touch_pad_set_group_mask(int a, int b, int on)': calm,
  'esp_err_t touch_pad_clear_group_mask(int a, int b, int on)': calm,
  'esp_err_t touch_pad_set_channel_mask(int mask)': calm,
  'esp_err_t touch_pad_clear_channel_mask(int mask)': calm,
  'esp_err_t touch_pad_set_voltage(int high, int low, int off)': set((p, high: number, low: number, off: number) => void (p.volts = [high, low, off].map((v, i) => (v < 0 ? p.volts[i]! : v)))),
  'esp_err_t touch_pad_get_voltage(int* high, int* low, int* off)': both((_m, p, ...to: Ref[]) => (to.forEach((ref, i) => void put(ref, p.volts[i]!)), OK)),
  'esp_err_t touch_pad_set_cnt_mode(int channel, int slope, int start)': calm,
  'esp_err_t touch_pad_set_measurement_interval(int cycles)': set((p, n: number) => void (p.pause = n)),
  'esp_err_t touch_pad_get_measurement_interval(uint16_t* cycles)': both((_m, p, to: Ref) => put(to, p.pause)),
  'esp_err_t touch_pad_set_measurement_clock_cycles(int cycles)': set((p, n: number) => void (p.long = n)),
  'esp_err_t touch_pad_get_measurement_clock_cycles(uint16_t* cycles)': both((_m, p, to: Ref) => put(to, p.long)),
  'esp_err_t touch_pad_set_charge_discharge_times(int times)': set((p, n: number) => void (p.long = n)),
  'esp_err_t touch_pad_get_charge_discharge_times(uint16_t* times)': both((_m, p, to: Ref) => put(to, p.long)),
  'esp_err_t touch_pad_set_meas_time(int pause, int long)': set((p, pause: number, long: number) => void ([p.pause, p.long] = [pause, long])),
  'esp_err_t touch_pad_get_meas_time(uint16_t* pause, uint16_t* long)': both((_m, p, a: Ref, b: Ref) => (put(a, p.pause), put(b, p.long))),
  'esp_err_t touch_pad_set_idle_channel_connect(int type)': calm,
  'esp_err_t touch_pad_isr_register(any fn, void* context)': only(1, 'touch_pad_isr_register(fn, arg, TOUCH_PAD_INTR_MASK_ALL)', (m, p, fn: unknown, _type: unknown, context: unknown) => {
    if (!(fn instanceof FnRef)) return refuse(m, TAG, 'touch_pad_isr_register(79)', 'Touch_Pad ISR null', WRONG);
    [p.fn, p.context] = [fn, context];
    return OK;
  }),
  'esp_err_t touch_pad_isr_register(any fn, void* context, int mask)': only(2, 'touch_pad_isr_register(fn, arg)', (m, p, fn: unknown, _type: unknown, context: unknown, mask: number) => {
    if (!(fn instanceof FnRef)) return refuse(m, TAG, 'touch_pad_isr_register(64)', 'Touch sensor intr_mask error', WRONG);
    if (!(mask & 63)) return refuse(m, TAG, 'touch_pad_isr_register(65)', 'intr mask error', WRONG);
    [p.fn, p.context] = [fn, context];
    return OK;
  }),
  'esp_err_t touch_pad_isr_deregister(any fn, void* context)': both((_m, p) => ((p.fn = undefined), OK)),
  'esp_err_t touch_pad_intr_enable()': only(1, 'touch_pad_intr_enable(TOUCH_PAD_INTR_MASK_ACTIVE)', (_m, p) => ((p.mask = 1), p.wind(), OK)),
  'esp_err_t touch_pad_intr_disable()': only(1, 'touch_pad_intr_disable(TOUCH_PAD_INTR_MASK_ALL)', (_m, p) => ((p.mask = 0), p.wind(), OK)),
  'esp_err_t touch_pad_intr_clear()': calm,
  'esp_err_t touch_pad_intr_enable(int mask)': only(2, 'touch_pad_intr_enable()', (_m, p, mask: number) => ((p.mask |= mask), OK)),
  'esp_err_t touch_pad_intr_disable(int mask)': only(2, 'touch_pad_intr_disable()', (_m, p, mask: number) => ((p.mask &= ~mask), OK)),
  'esp_err_t touch_pad_intr_clear(int mask)': calm,
  'uint32_t touch_pad_read_intr_status_mask()': only(2, 'touch_pad_get_status()', (_m, p) => p.causes[0] ?? 0),
  'int touch_pad_get_current_meas_channel()': only(2, 'touch_pad_get_status()', (_m, p) => p.channel),
  'uint32_t touch_pad_get_status()': both((_m, p) => p.status),
  'esp_err_t touch_pad_clear_status()': both((_m, p) => ((p.status = 0), OK)),
  'esp_err_t touch_pad_get_wakeup_status(int* channel)': both((m, _p, to: Ref) => {
    const n = lastFinger(m);
    put(to, n);
    return bad(m, 'touch_pad_get_wakeup_status(216)', n) ?? OK;
  }),
  'esp_err_t touch_pad_sleep_channel_enable(int channel, bool on)': only(2, 'touch_pad_config(…)', (m, _p, n: number, on: boolean) => {
    const wrong = bad(m, 'touch_pad_sleep_channel_enable(558)', n);
    if (wrong === undefined) feels(m, padPin(m, n), on);
    return wrong ?? OK;
  }),
  'esp_err_t touch_pad_sleep_channel_enable_proximity(int channel, bool on)': calm,
  'esp_err_t touch_pad_sleep_set_threshold(int channel, uint32_t limit)': calm,
  'esp_err_t touch_pad_sleep_channel_set_work_time(int pause, int times)': calm,
  'esp_err_t touch_pad_sleep_channel_reset_benchmark()': calm,
  'esp_err_t touch_pad_timeout_set(bool on, uint32_t limit)': calm,
  'esp_err_t touch_pad_timeout_resume()': calm,
  'esp_err_t touch_pad_denoise_set_config(const void* config)': calm,
  'esp_err_t touch_pad_denoise_enable()': calm,
  'esp_err_t touch_pad_denoise_disable()': calm,
  'esp_err_t touch_pad_denoise_read_data(uint32_t* value)': both((_m, _p, to: Ref) => put(to, 0)),
  'esp_err_t touch_pad_waterproof_set_config(const void* config)': calm,
  'esp_err_t touch_pad_waterproof_enable()': calm,
  'esp_err_t touch_pad_waterproof_disable()': calm,
  'esp_err_t touch_pad_proximity_enable(int channel, bool on)': (m: Machine, _n: number, on: boolean) => (on ? m.stop('Yaklaşma algılama burada yok: bir pin yalnız dokunmayı algılar. touch_pad_filter_read_smooth(…) ile dokunmayı oku.', 'Feeling something that comes near is not here: a pin feels a touch only. Read the touch with touch_pad_filter_read_smooth(…).') : OK),
};

const row = (prefix: string, words: string, from = 0): Record<string, number> => Object.fromEntries(words.split(' ').map((word, i) => [prefix + word, i + from]));
export const OLD_TOUCH: Library = {
  functions: CALLS,
  constants: {
    ...row('TOUCH_PAD_NUM', '0 1 2 3 4 5 6 7 8 9 10 11 12 13 14'), ...row('TOUCH_HVOLT_', 'KEEP 2V4 2V5 2V6 2V7 MAX', -1), ...row('TOUCH_LVOLT_', 'KEEP 0V5 0V6 0V7 0V8 MAX', -1), ...row('TOUCH_HVOLT_ATTEN_', 'KEEP 1V5 1V 0V5 0V MAX', -1),
    ...row('TOUCH_PAD_SLOPE_', '0 1 2 3 4 5 6 7 MAX'), TOUCH_PAD_SLOPE_DEFAULT: 7, ...row('TOUCH_PAD_TIE_OPT_', 'LOW HIGH FLOAT MAX'), TOUCH_PAD_TIE_OPT_DEFAULT: 2, ...row('TOUCH_FSM_MODE_', 'TIMER SW MAX'), TOUCH_FSM_MODE_DEFAULT: 1,
    ...row('TOUCH_TRIGGER_', 'BELOW ABOVE MAX'), TOUCH_TRIGGER_MODE_DEFAULT: 0, ...row('TOUCH_TRIGGER_SOURCE_', 'BOTH SET1 MAX'), TOUCH_TRIGGER_SOURCE_DEFAULT: 1,
    TOUCH_PAD_INTR_MASK_DONE: 1, TOUCH_PAD_INTR_MASK_ACTIVE: 2, TOUCH_PAD_INTR_MASK_INACTIVE: 4, TOUCH_PAD_INTR_MASK_SCAN_DONE: 8, TOUCH_PAD_INTR_MASK_TIMEOUT: 16, TOUCH_PAD_INTR_MASK_PROXI_MEAS_DONE: 32, TOUCH_PAD_INTR_MASK_ALL: 63,
    ...row('TOUCH_PAD_DENOISE_', 'BIT12 BIT10 BIT8 BIT4 MAX'), ...row('TOUCH_PAD_DENOISE_CAP_', 'L0 L1 L2 L3 L4 L5 L6 L7 MAX'), ...row('TOUCH_PAD_SHIELD_DRV_', 'L0 L1 L2 L3 L4 L5 L6 L7 MAX'), ...row('TOUCH_PAD_CONN_', 'HIGHZ GND MAX'), TOUCH_PAD_IDLE_CH_CONNECT_DEFAULT: 1,
    ...row('TOUCH_PAD_FILTER_', 'IIR_4 IIR_8 IIR_16 IIR_32 IIR_64 IIR_128 IIR_256 JITTER MAX'), ...row('TOUCH_PAD_SMOOTH_', 'OFF IIR_2 IIR_4 IIR_8 MAX'), TOUCH_PAD_HIGH_VOLTAGE_THRESHOLD: 3, TOUCH_PAD_LOW_VOLTAGE_THRESHOLD: 0, TOUCH_PAD_ATTEN_VOLTAGE_THRESHOLD: 2,
  },
  code: `typedef int touch_pad_t; typedef int touch_high_volt_t; typedef int touch_low_volt_t; typedef int touch_volt_atten_t; typedef int touch_cnt_slope_t; typedef int touch_tie_opt_t; typedef int touch_fsm_mode_t; typedef int touch_trigger_mode_t; typedef int touch_trigger_src_t; typedef int touch_pad_intr_mask_t; typedef int touch_pad_denoise_grade_t; typedef int touch_pad_denoise_cap_t; typedef int touch_pad_shield_driver_t; typedef int touch_pad_conn_type_t; typedef int touch_filter_mode_t; typedef int touch_smooth_mode_t;
typedef void (*filter_cb_t)(uint16_t *raw_value, uint16_t *filtered_value);
struct touch_pad_denoise_t { touch_pad_denoise_grade_t grade; touch_pad_denoise_cap_t cap_level; };
struct touch_pad_waterproof_t { touch_pad_t guard_ring_pad; touch_pad_shield_driver_t shield_driver; };
struct touch_filter_config_t { touch_filter_mode_t mode; uint32_t debounce_cnt; uint32_t noise_thr; uint32_t jitter_step; touch_smooth_mode_t smh_lvl; };
struct touch_pad_sleep_channel_t { touch_pad_t touch_num; bool en_proximity; };`,
  needs: ['esp_err.h', 'esp_intr_alloc.h'],
  lacks: TOUCH_LACKS,
};

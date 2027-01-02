import { onlyListens } from '../core.ts';
import { capsOf, fade, fits, ledc, proceed, show } from '../esp-ledc.ts';
import type { Functions, Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { ERRORS } from './mode.ts';

/** driver/ledc.h: PWM as ESP-IDF has it. First a timer with a speed, then a channel that takes a pin and a timer. */

const { ESP_OK: OK, ESP_FAIL: FAIL, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE } = ERRORS;

interface Pace {
  hertz: number;
  bits: number;
  rests: boolean;
}
interface Way {
  pin: number;
  timer: number;
  /** What the program has written, until ledc_update_duty() sends it on. */
  next: number;
  target: number;
  ms: number;
  done?: { run: FnRef; value: unknown };
}
interface Driver {
  timers: Map<number, Pace>;
  ways: Map<number, Way>;
  /** ledc_fade_func_install() was there. */
  fades: boolean;
}
const drivers = new WeakMap<Machine, Driver>();
const driver = (m: Machine): Driver => {
  let d = drivers.get(m);
  if (!d) drivers.set(m, (d = { timers: new Map(), ways: new Map(), fades: false }));
  return d;
};
/** Only the first ESP32 has the fast half, whose channels come first. */
const halfOf = (m: Machine, mode: number): number => {
  if (mode || m.world.chip.model === 'esp32') return m.world.chip.model === 'esp32' ? mode : 0;
  return m.stop('LEDC_HIGH_SPEED_MODE yalnız ilk ESP32 çipinde var. Bu kartta LEDC_LOW_SPEED_MODE yaz.', 'Only the first ESP32 has LEDC_HIGH_SPEED_MODE. Write LEDC_LOW_SPEED_MODE for this board.');
};
const channelOf = (m: Machine, mode: number, n: number): number => halfOf(m, mode) * 8 + n;
const timerOf = (m: Machine, mode: number, n: number): number => halfOf(m, mode) * 4 + n;

/** The wave of a channel goes by its timer. Before there is one, the pin stays as it is. */
function renew(m: Machine, channel: number): void {
  const { timers, ways } = driver(m);
  const { channels } = ledc(m);
  const way = ways.get(channel)!;
  const pace = timers.get(way.timer);
  if (!pace) return;
  channels.set(channel, { hertz: pace.hertz, bits: pace.bits, duty: channels.get(channel)?.duty ?? way.next });
  if (!pace.rests) show(m, channel);
}
const wayOf = (m: Machine, channel: number): Way | undefined => {
  const way = driver(m).ways.get(channel);
  if (!way) m.world.note(`ledc way ${channel}`, `${channel & 7} numaralı PWM kanalı daha kurulmadı: önce ledc_channel_config(…) yaz.`, `The PWM channel ${channel & 7} is not set up yet: ledc_channel_config(…) has to come first.`);
  else if (!driver(m).timers.has(way.timer)) m.world.note(`ledc timer ${way.timer}`, `PWM çalışmıyor, çünkü kanalın seçtiği ${way.timer & 3} numaralı zamanlayıcı kurulmadı: önce ledc_timer_config(…) yaz. speed_mode ikisinde de aynı olmalı.`, `There is no PWM, because timer ${way.timer & 3}, which the channel takes, is not set up: ledc_timer_config(…) has to come first, with the same speed_mode in both.`);
  return way;
};
/** What was written becomes the wave. */
function send(m: Machine, channel: number): number {
  const way = wayOf(m, channel);
  const c = ledc(m).channels.get(channel);
  if (!way) return WRONG;
  if (!c) return OK;
  ledc(m).fades.delete(way.pin);
  c.duty = Math.min(way.next, 2 ** c.bits);
  show(m, channel);
  return OK;
}

const fields = (v: unknown): unknown[] => (v instanceof Ref ? (v.at[v.i] as unknown[]) : []);

const FUNCTIONS: Functions = {
  'esp_err_t ledc_timer_config(const ledc_timer_config_t* config)': (m: Machine, config: Ref) => {
    const [mode, bits, n, hertz, clock, away] = fields(config) as number[];
    const { timers, ways } = driver(m);
    const timer = timerOf(m, mode!, n!);
    if (away) return timers.delete(timer) ? OK : STATE;
    const { channels } = ledc(m);
    ledc(m).clock = clock === 2 || (clock === 3 && m.world.chip.model === 'esp32') ? clock : 0;
    if (n! > 3) return WRONG;
    if (!fits(m, hertz!, bits!)) return FAIL;
    timers.set(timer, { hertz: hertz!, bits: bits!, rests: false });
    for (const [channel, way] of ways) if (way.timer === timer) {
      channels.delete(channel);
      renew(m, channel);
    }
    return OK;
  },
  'esp_err_t ledc_channel_config(const ledc_channel_config_t* config)': (m: Machine, config: Ref) => {
    const [pin, mode, n, , n2, duty, , , flags] = fields(config) as [number, number, number, number, number, number, number, number, [number]];
    const channel = channelOf(m, mode, n);
    const most = Math.min(8, capsOf(m).channels);
    if (n >= most) return m.world.note('ledc many', `Bu çipte ${most} PWM kanalı var: LEDC_CHANNEL_0 ile LEDC_CHANNEL_${most - 1} arasını kullan.`, `This chip has ${most} channels for PWM: use LEDC_CHANNEL_0 to LEDC_CHANNEL_${most - 1}.`), WRONG;
    if (onlyListens(m, pin) || !m.world.chip.pins.has(pin)) return m.world.note(`ledc out ${pin}`, `${pin} numaralı pin PWM veremez: ya yalnız giriş olabilir ya da bu kartta yok. Başka bir pin seç.`, `Pin ${pin} cannot give PWM: it can only be an input, or this board does not have it. Choose another pin.`), WRONG;
    const { legs, channels } = ledc(m);
    legs.set(pin, { channel, invert: !!flags[0], old: false });
    driver(m).ways.set(channel, { pin, timer: timerOf(m, mode, n2), next: duty, target: duty, ms: 0 });
    channels.delete(channel);
    renew(m, channel);
    return OK;
  },
  'esp_err_t ledc_set_duty(int mode, int channel, uint32_t duty)': (m: Machine, mode: number, n: number, duty: number) => {
    const channel = channelOf(m, mode, n);
    const way = wayOf(m, channel);
    if (!way) return WRONG;
    way.next = duty;
    way.ms = -1;
    return OK;
  },
  'esp_err_t ledc_set_duty_with_hpoint(int mode, int channel, uint32_t duty, uint32_t start)': (m: Machine, mode: number, n: number, duty: number) => {
    const way = wayOf(m, channelOf(m, mode, n));
    if (way) way.next = duty;
    return way ? OK : WRONG;
  },
  'esp_err_t ledc_update_duty(int mode, int channel)': (m: Machine, mode: number, n: number) => send(m, channelOf(m, mode, n)),
  'esp_err_t ledc_set_duty_and_update(int mode, int channel, uint32_t duty, uint32_t start)': (m: Machine, mode: number, n: number, duty: number) => {
    const channel = channelOf(m, mode, n);
    const way = wayOf(m, channel);
    if (way) way.next = duty;
    return send(m, channel);
  },
  'uint32_t ledc_get_duty(int mode, int channel)': (m: Machine, mode: number, n: number) => (proceed(m), ledc(m).channels.get(channelOf(m, mode, n))?.duty ?? 0),
  'esp_err_t ledc_stop(int mode, int channel, uint32_t level)': (m: Machine, mode: number, n: number, level: number) => {
    const way = wayOf(m, channelOf(m, mode, n));
    if (!way) return WRONG;
    ledc(m).fades.delete(way.pin);
    m.world.drive(way.pin, level ? 'high' : 'low');
    return OK;
  },
  'esp_err_t ledc_set_freq(int mode, int timer, uint32_t hertz)': (m: Machine, mode: number, n: number, hertz: number) => {
    const timer = timerOf(m, mode, n);
    const { timers, ways } = driver(m);
    const pace = timers.get(timer);
    if (!pace) return STATE;
    if (!fits(m, hertz, pace.bits)) return FAIL;
    pace.hertz = hertz;
    for (const [channel, way] of ways) if (way.timer === timer) renew(m, channel);
    return OK;
  },
  'uint32_t ledc_get_freq(int mode, int timer)': (m: Machine, mode: number, n: number) => driver(m).timers.get(timerOf(m, mode, n))?.hertz ?? 0,
  ...Object.fromEntries(([['pause', true], ['resume', false], ['rst', undefined]] as const).map(([name, rests]) => [`esp_err_t ledc_timer_${name}(int mode, int timer)`, (m: Machine, mode: number, n: number) => {
    const timer = timerOf(m, mode, n);
    const pace = driver(m).timers.get(timer);
    if (!pace) return STATE;
    if (rests === undefined) return OK;
    pace.rests = rests;
    // The counter stands still, and the pin with it.
    for (const [channel, way] of driver(m).ways) if (way.timer === timer) rests ? m.world.drive(way.pin, 'low') : renew(m, channel);
    return OK;
  }])),
  'esp_err_t ledc_bind_channel_timer(int mode, int channel, int timer)': (m: Machine, mode: number, n: number, timer: number) => {
    const channel = channelOf(m, mode, n);
    const way = driver(m).ways.get(channel);
    if (!way) return WRONG;
    way.timer = timerOf(m, mode, timer);
    renew(m, channel);
    return OK;
  },
  'esp_err_t ledc_set_pin(int pin, int mode, int channel)': (m: Machine, pin: number, mode: number, n: number) => {
    const channel = channelOf(m, mode, n);
    ledc(m).legs.set(pin, { channel, invert: false, old: false });
    if (ledc(m).channels.has(channel)) show(m, channel);
    return OK;
  },
  'uint32_t ledc_find_suitable_duty_resolution(uint32_t clock, uint32_t hertz)': (m: Machine, clock: number, hertz: number) => Math.max(0, Math.min(capsOf(m).bits, Math.floor(Math.log2(clock / Math.max(1, hertz))))),
  'esp_err_t ledc_fade_func_install(int flags)': (m: Machine) => {
    const d = driver(m);
    return d.fades ? STATE : ((d.fades = true), OK);
  },
  'void ledc_fade_func_uninstall()': (m: Machine) => void (driver(m).fades = false),
  'esp_err_t ledc_set_fade_with_time(int mode, int channel, uint32_t duty, int ms)': (m: Machine, mode: number, n: number, duty: number, ms: number) => {
    const way = wayOf(m, channelOf(m, mode, n));
    if (!way) return WRONG;
    if (!driver(m).fades) return missing(m);
    [way.target, way.ms] = [duty, ms];
    return OK;
  },
  // `scale` up every `rounds` waves.
  'esp_err_t ledc_set_fade_with_step(int mode, int channel, uint32_t duty, uint32_t scale, uint32_t rounds)': (m: Machine, mode: number, n: number, duty: number, scale: number, rounds: number) => {
    const channel = channelOf(m, mode, n);
    const way = wayOf(m, channel);
    const c = ledc(m).channels.get(channel);
    if (!way || !c || !scale) return WRONG;
    if (!driver(m).fades) return missing(m);
    [way.target, way.ms] = [duty, ((Math.abs(duty - c.duty) / scale) * rounds * 1000) / c.hertz];
    return OK;
  },
  'bool ledc_fades_(int mode, int channel)': (m: Machine, mode: number, n: number) => {
    const way = driver(m).ways.get(channelOf(m, mode, n));
    if (!way || !ledc(m).fades.has(way.pin)) return 0;
    m.wait = { until: Infinity, each: 1000, test: () => (ledc(m).fades.has(way.pin) ? undefined : 1) };
    return 0;
  },
  'esp_err_t ledc_go_(int mode, int channel)': (m: Machine, mode: number, n: number) => {
    const channel = channelOf(m, mode, n);
    const way = wayOf(m, channel);
    const c = ledc(m).channels.get(channel);
    if (!way || !c) return WRONG;
    if (!driver(m).fades) return missing(m);
    way.next = way.target;
    const told = (): void => {
      if (way.done) m.call(way.done.run, new Ref([[0, mode, n, c.duty]], 0), way.done.value);
    };
    return fade(m, way.pin, c.duty, way.target, way.ms, told) ? OK : STATE;
  },
  'esp_err_t ledc_fade_stop(int mode, int channel)': (m: Machine, mode: number, n: number) => {
    const way = wayOf(m, channelOf(m, mode, n));
    if (!way) return WRONG;
    if (m.world.chip.model === 'esp32') return m.stop('ledc_fade_stop ilk ESP32 çipinde yok: geçişin bitmesini bekle.', 'The first ESP32 does not have ledc_fade_stop: wait until the fade is over.');
    proceed(m);
    ledc(m).fades.delete(way.pin);
    return OK;
  },
  'esp_err_t ledc_cb_register(int mode, int channel, ledc_cbs_t* calls, void* value)': (m: Machine, mode: number, n: number, calls: Ref, value: unknown) => {
    const way = wayOf(m, channelOf(m, mode, n));
    const [run] = fields(calls);
    if (!way) return WRONG;
    if (run instanceof FnRef) way.done = { run, value };
    return OK;
  },
};
const missing = (m: Machine): number => {
  m.world.note('ledc fade install', 'Geçiş çalışmıyor: önce bir kez ledc_fade_func_install(0); yaz.', 'The fade does not work: write ledc_fade_func_install(0); once before it.');
  return STATE;
};

const numbered = (name: string, count: number, from = 0, end = ''): Record<string, number> => Object.fromEntries(Array.from({ length: count }, (_, i) => [`${name}${i + from}${end}`, i + from]));
export const PWM: Library = {
  functions: FUNCTIONS,
  constants: {
    LEDC_HIGH_SPEED_MODE: 0, LEDC_LOW_SPEED_MODE: 1, LEDC_SPEED_MODE_MAX: 2,
    LEDC_INTR_DISABLE: 0, LEDC_INTR_FADE_END: 1,
    LEDC_DUTY_DIR_DECREASE: 0, LEDC_DUTY_DIR_INCREASE: 1,
    LEDC_AUTO_CLK: 0, LEDC_USE_APB_CLK: 1, LEDC_USE_RC_FAST_CLK: 2, LEDC_USE_REF_TICK: 3, LEDC_USE_XTAL_CLK: 4, LEDC_USE_PLL_DIV_CLK: 1, LEDC_USE_RTC8M_CLK: 2, LEDC_APB_CLK: 1, LEDC_SCLK: 1, LEDC_REF_TICK: 3,
    LEDC_FADE_NO_WAIT: 0, LEDC_FADE_WAIT_DONE: 1, LEDC_FADE_END_EVT: 0, LEDC_TIMER_MAX: 4, LEDC_CHANNEL_MAX: 8, LEDC_TIMER_BIT_MAX: 21,
    LEDC_SLEEP_MODE_NO_ALIVE_NO_PD: 0, LEDC_SLEEP_MODE_NO_ALIVE_ALLOW_PD: 1, LEDC_SLEEP_MODE_KEEP_ALIVE: 2,
    ...numbered('LEDC_TIMER_', 4), ...numbered('LEDC_CHANNEL_', 8), ...numbered('LEDC_TIMER_', 20, 1, '_BIT'),
  },
  code: `typedef int ledc_mode_t; typedef int ledc_channel_t; typedef int ledc_timer_t; typedef int ledc_timer_bit_t; typedef int ledc_intr_type_t; typedef int ledc_clk_cfg_t; typedef int ledc_fade_mode_t; typedef int ledc_sleep_mode_t; typedef int ledc_cb_event_t; typedef int ledc_duty_direction_t;
struct ledc_flags_ { uint32_t output_invert; };
struct ledc_channel_config_t { int gpio_num; ledc_mode_t speed_mode; ledc_channel_t channel; ledc_intr_type_t intr_type; ledc_timer_t timer_sel; uint32_t duty; int hpoint; ledc_sleep_mode_t sleep_mode; ledc_flags_ flags; };
struct ledc_timer_config_t { ledc_mode_t speed_mode; ledc_timer_bit_t duty_resolution; ledc_timer_t timer_num; uint32_t freq_hz; ledc_clk_cfg_t clk_cfg; bool deconfigure; };
struct ledc_cb_param_t { ledc_cb_event_t event; uint32_t speed_mode; uint32_t channel; uint32_t duty; };
typedef bool (*ledc_cb_t)(const ledc_cb_param_t *, void *);
struct ledc_cbs_t { ledc_cb_t fade_cb; };
esp_err_t ledc_fade_start(ledc_mode_t mode, ledc_channel_t channel, ledc_fade_mode_t wait) { ledc_fades_(mode, channel); esp_err_t err = ledc_go_(mode, channel); if (wait) ledc_fades_(mode, channel); return err; }
esp_err_t ledc_set_fade_time_and_start(ledc_mode_t mode, ledc_channel_t channel, uint32_t duty, uint32_t ms, ledc_fade_mode_t wait) { ledc_fades_(mode, channel); esp_err_t err = ledc_set_fade_with_time(mode, channel, duty, ms); return err ? err : ledc_fade_start(mode, channel, wait); }
esp_err_t ledc_set_fade_step_and_start(ledc_mode_t mode, ledc_channel_t channel, uint32_t duty, uint32_t scale, uint32_t rounds, ledc_fade_mode_t wait) { ledc_fades_(mode, channel); esp_err_t err = ledc_set_fade_with_step(mode, channel, duty, scale, rounds); return err ? err : ledc_fade_start(mode, channel, wait); }`,
  needs: ['esp_err.h', 'driver/gpio.h'],
};

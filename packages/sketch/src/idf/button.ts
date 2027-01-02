import { digital, mode } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import { chars } from '../libraries/net-base.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { bell } from './beats.ts';
import { ERRORS, fields, handle, held, log, perChip, refuse, setting } from './help.ts';

/** iot_button.h: the component espressif/button. It looks at a button every 5 ms and tells clicks, double clicks and long presses. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_NOT_FOUND: MISSING } = ERRORS;
const TAG = 'button';
/** What menuconfig has for this component from the start. */
const USUAL = { CONFIG_BUTTON_PERIOD_TIME_MS: 5, CONFIG_BUTTON_DEBOUNCE_TICKS: 2, CONFIG_BUTTON_SHORT_PRESS_TIME_MS: 180, CONFIG_BUTTON_LONG_PRESS_TIME_MS: 1500, CONFIG_BUTTON_LONG_PRESS_HOLD_SERIAL_TIME_MS: 20 };
const set = (m: Machine, name: keyof typeof USUAL): number => setting(m, name, USUAL[name]);
const EVENTS = ['PRESS_DOWN', 'PRESS_UP', 'PRESS_REPEAT', 'PRESS_REPEAT_DONE', 'SINGLE_CLICK', 'DOUBLE_CLICK', 'MULTIPLE_CLICK', 'LONG_PRESS_START', 'LONG_PRESS_HOLD', 'LONG_PRESS_UP', 'PRESS_END', 'EVENT_MAX', 'NONE_PRESS'] as const;
const E = Object.fromEntries(EVENTS.map((name, i) => [name, i])) as Record<(typeof EVENTS)[number], number>;

interface Call {
  fn: FnRef;
  context: unknown;
  /** Milliseconds of a long press, or the number of clicks. */
  about: number;
}
/** What the button says while a function of the program runs. */
interface Told {
  event: number;
  repeat: number;
  ticks: number;
  holds: number;
}
class Button {
  readonly pin: number;
  readonly active: number;
  long: number;
  short: number;
  calls = new Map<number, Call[]>();
  self: unknown;
  now: Told = { event: E.NONE_PRESS, repeat: 0, ticks: 0, holds: 0 };
  /** One for each function that still waits for its turn. */
  readonly told: Told[] = [];
  private readonly m: Machine;
  private state: 'up' | 'down' | 'again' | 'downAgain' | 'long' = 'up';
  private level = false;
  private same = 0;
  /** Long presses whose time has come in this press. */
  private reached = 0;
  /** Milliseconds between two looks, and how many looks in a row must see a change until it counts. */
  readonly tick: number;
  private readonly sure: number;
  constructor(m: Machine, pin: number, active: number, long: number, short: number) {
    [this.m, this.pin, this.active] = [m, pin, active];
    [this.tick, this.sure] = [set(m, 'CONFIG_BUTTON_PERIOD_TIME_MS'), set(m, 'CONFIG_BUTTON_DEBOUNCE_TICKS')];
    this.long = this.ticks(long || set(m, 'CONFIG_BUTTON_LONG_PRESS_TIME_MS'));
    this.short = this.ticks(short || set(m, 'CONFIG_BUTTON_SHORT_PRESS_TIME_MS'));
  }
  ticks(ms: number): number {
    return Math.max(1, Math.floor(ms / this.tick));
  }
  get pressed(): boolean {
    return digital(this.m, this.pin) === this.active;
  }
  private tell(name: (typeof EVENTS)[number], fits: (c: Call) => boolean = () => true): void {
    this.now.event = E[name];
    for (const c of this.calls.get(E[name]) ?? []) {
      if (!fits(c)) continue;
      this.told.push({ ...this.now });
      this.m.serve(c.fn, [this.self, c.context], () => void this.told.shift());
    }
  }
  /** Every long press that is over now, the shorter ones only once. */
  private longer(): void {
    const ms = this.now.ticks * this.tick;
    const before = this.reached;
    this.reached = ms;
    if ((this.calls.get(E.LONG_PRESS_START) ?? []).some((c) => c.about > before && c.about <= ms)) this.tell('LONG_PRESS_START', (c) => c.about > before && c.about <= ms);
  }
  look(): void {
    const { now } = this;
    if (this.state !== 'up') now.ticks++;
    const { pressed } = this;
    if (pressed === this.level) this.same = 0;
    else if (++this.same >= this.sure) [this.level, this.same] = [pressed, 0];
    const to = (state: Button['state'], ticks = 0): void => void ([this.state, now.ticks] = [state, ticks]);
    switch (this.state) {
      case 'up':
        if (!this.level) return void (now.event = E.NONE_PRESS);
        this.tell('PRESS_DOWN');
        now.repeat = 1;
        return to('down');
      case 'down':
        if (!this.level) {
          this.tell('PRESS_UP');
          return to('again');
        }
        if (now.ticks < this.long) return;
        now.event = E.LONG_PRESS_START;
        this.state = 'long';
        this.reached = 0;
        return this.longer();
      case 'again':
        if (this.level) {
          this.tell('PRESS_DOWN');
          now.repeat++;
          this.tell('PRESS_REPEAT');
          return to('downAgain');
        }
        if (now.ticks <= this.short) return;
        if (now.repeat === 1) this.tell('SINGLE_CLICK');
        else if (now.repeat === 2) this.tell('DOUBLE_CLICK');
        this.tell('MULTIPLE_CLICK', (c) => c.about === now.repeat);
        this.tell('PRESS_REPEAT_DONE');
        now.repeat = 0;
        this.state = 'up';
        return this.tell('PRESS_END');
      case 'downAgain':
        if (this.level) return;
        this.tell('PRESS_UP');
        if (now.ticks < this.short) return to('again');
        this.state = 'up';
        return this.tell('PRESS_END');
      case 'long': {
        if (this.level) {
          if (now.ticks >= (now.holds + 1) * this.ticks(set(this.m, 'CONFIG_BUTTON_LONG_PRESS_HOLD_SERIAL_TIME_MS')) + this.long) {
            now.holds++;
            this.tell('LONG_PRESS_HOLD');
          }
          return this.longer();
        }
        // Of several, the longest that this press has reached.
        const most = Math.max(0, ...(this.calls.get(E.LONG_PRESS_UP) ?? []).filter((c) => c.about <= this.reached).map((c) => c.about));
        this.tell('LONG_PRESS_UP', (c) => c.about === most);
        this.tell('PRESS_UP');
        now.holds = 0;
        this.state = 'up';
        return this.tell('PRESS_END');
      }
    }
  }
}
class Buttons {
  private readonly m: Machine;
  readonly all: Button[] = [];
  running = false;
  constructor(m: Machine) {
    this.m = m;
  }
  private next(): number {
    return this.m.time + set(this.m, 'CONFIG_BUTTON_PERIOD_TIME_MS') * 1000;
  }
  private readonly tick = (): void => {
    bell(this.m).at(this.tick, this.next());
    for (const b of this.all) b.look();
  };
  run(on: boolean): void {
    if (on !== this.running) bell(this.m).at(this.tick, on ? this.next() : Infinity);
    this.running = on;
  }
}
const buttons = perChip((m) => new Buttons(m));
const buttonOf = (m: Machine, h: unknown): Button => held(m, h, Button, 'iot_button_new_gpio_device');
const empty = (m: Machine, where: string, name = 'Pointer of handle is invalid'): number => refuse(m, TAG, where, name, WRONG);
/** What the button says now, or said when the function that runs was called. */
const asks = (what: (t: Told, b: Button) => number) => (m: Machine, h: unknown): number => {
  if (!h) return empty(m, 'iot_button_get_event(553)') && E.NONE_PRESS;
  const b = buttonOf(m, h);
  return what(b.told[0] ?? b.now, b);
};
const H = 'button_handle_t button';

const CALLS: Functions = {
  'esp_err_t button_make_(int pin, int active, bool pulls, int long, int short, button_handle_t* to)': (m: Machine, pin: number, active: number, pulls: boolean, long: number, short: number, to: Ref) => {
    const all = buttons(m);
    if (pin < 0 || !m.world.chip.pins.has(pin)) return refuse(m, 'gpio_button', 'iot_button_new_gpio_device(117)', 'GPIO number error', WRONG);
    if (!all.all.length) log(m, 3, TAG, 'IoT Button Version: 4.2.3');
    mode(m, pin, pulls ? (active ? 'down' : 'up') : 'in');
    const b = new Button(m, pin, active ? 1 : 0, long, short);
    all.all.unshift(b);
    all.run(true);
    to.at[to.i] = b.self = handle(b);
    return OK;
  },
  [`esp_err_t iot_button_delete(${H})`]: (m: Machine, h: unknown) => {
    if (!h) return empty(m, 'iot_button_delete(708)');
    const { all } = buttons(m);
    const i = all.indexOf(buttonOf(m, h));
    if (i >= 0) all.splice(i, 1);
    if (!all.length) buttons(m).run(false);
    return OK;
  },
  [`esp_err_t button_call_(${H}, int event, int about, any fn, void* context)`]: (m: Machine, h: unknown, event: number, about: number, fn: unknown, _type: unknown, context: unknown) => {
    const where = (line: number): string => `iot_button_register_cb(${line})`;
    if (!h) return empty(m, where(359));
    const b = buttonOf(m, h);
    if (event < 0 || event >= E.EVENT_MAX) return empty(m, where(361), 'event is invalid');
    if (!(fn instanceof FnRef)) return empty(m, where(362), 'Pointer of cb is invalid');
    if (event === E.MULTIPLE_CLICK && about <= 0) return empty(m, where(363), 'event is invalid');
    const long = event === E.LONG_PRESS_START || event === E.LONG_PRESS_UP;
    if (long) {
      if (about < 0) about = b.long * b.tick;
      if (about <= b.short * b.tick) return empty(m, where(366), 'event_args is invalid');
      b.long = Math.min(b.long, b.ticks(about));
    }
    const list = b.calls.get(event) ?? [];
    list.push({ fn, context, about });
    b.calls.set(event, list);
    return OK;
  },
  [`esp_err_t button_drop_(${H}, int event, int about)`]: (m: Machine, h: unknown, event: number, about: number) => {
    if (!h) return empty(m, 'iot_button_unregister_cb(460)');
    const b = buttonOf(m, h);
    const list = b.calls.get(event);
    if (!list) return refuse(m, TAG, 'iot_button_unregister_cb(463)', 'No callbacks registered for the event', STATE);
    const rest = about > 0 ? list.filter((c) => c.about !== about) : [];
    if (rest.length === list.length) return refuse(m, TAG, 'iot_button_unregister_cb(534)', 'No such callback registered for the event', MISSING);
    if (rest.length) b.calls.set(event, rest);
    else b.calls.delete(event);
    return OK;
  },
  [`size_t iot_button_count_cb(${H})`]: (m: Machine, h: unknown) => [...buttonOf(m, h).calls.values()].reduce((sum, list) => sum + list.length, 0),
  [`size_t iot_button_count_event_cb(${H}, int event)`]: (m: Machine, h: unknown, event: number) => buttonOf(m, h).calls.get(event)?.length ?? 0,
  [`int iot_button_get_event(${H})`]: asks((t) => t.event),
  'const char* iot_button_get_event_str(int event)': (_m: Machine, event: number) => chars(EVENTS[event] ? `BUTTON_${EVENTS[event]}` : 'invalid event'),
  [`esp_err_t iot_button_print_event(${H})`]: (m: Machine, h: unknown) => {
    const b = buttonOf(m, h);
    log(m, 3, TAG, `BUTTON_${EVENTS[(b.told[0] ?? b.now).event]}`);
    return OK;
  },
  [`uint8_t iot_button_get_repeat(${H})`]: asks((t) => t.repeat),
  [`uint32_t iot_button_get_pressed_time(${H})`]: asks((t, b) => t.ticks * b.tick),
  [`uint32_t iot_button_get_ticks_time(${H})`]: asks((t, b) => t.ticks * b.tick),
  [`uint16_t iot_button_get_long_press_hold_cnt(${H})`]: asks((t) => t.holds),
  [`esp_err_t button_time_(${H}, int which, int ms)`]: (m: Machine, h: unknown, which: number, ms: number) => {
    const b = buttonOf(m, h);
    b[which ? 'short' : 'long'] = b.ticks(ms);
    return OK;
  },
  [`uint8_t iot_button_get_key_level(${H})`]: (m: Machine, h: unknown) => (buttonOf(m, h).pressed ? 1 : 0),
  'esp_err_t iot_button_resume()': (m: Machine) => (buttons(m).all.length ? (buttons(m).run(true), OK) : STATE),
  'esp_err_t iot_button_stop()': (m: Machine) => {
    if (!buttons(m).running) return refuse(m, TAG, 'iot_button_stop(637)', 'Button timer is not running', STATE);
    buttons(m).run(false);
    return OK;
  },
  'esp_err_t iot_button_register_power_save_cb(const void* config)': (m: Machine, config: Ref) => {
    if (fields(config)[0]) m.world.note('button sleep', 'Düğme bileşeninin güç tasarrufu burada yok: düğmeye hep bakılır, çip kendiliğinden uyumaz.', 'The button component does not save power here: it always looks at the button, and the chip does not fall asleep by itself.');
    return OK;
  },
  'void button_kind_(int kind)': (m: Machine, kind: number) =>
    kind ? m.stop('Bu düğme türü burada yok. BUTTON_TYPE_GPIO kullan: her düğme kendi pinine bağlanır.', 'This kind of button is not here. Use BUTTON_TYPE_GPIO: each button has a pin of its own.') : undefined,
};

export const BUTTON: Library = {
  functions: CALLS,
  constants: {
    ...USUAL,
    ...Object.fromEntries(EVENTS.map((name, i) => [`BUTTON_${name}`, i])), BUTTON_LONG_PRESS_TIME_MS: 0, BUTTON_SHORT_PRESS_TIME_MS: 1, BUTTON_PARAM_MAX: 2, BUTTON_INACTIVE: 0, BUTTON_ACTIVE: 1,
    BUTTON_TYPE_GPIO: 0, BUTTON_TYPE_ADC: 1, BUTTON_TYPE_MATRIX: 2, BUTTON_TYPE_CUSTOM: 3,
  },
  // Version 4 of the component, and version 3 before it: there the button came with button_config_t, and a call had no event_args.
  code: `typedef int button_event_t; typedef int button_param_t; typedef int button_type_t;
struct button_dev_t { int id; }; typedef button_dev_t *button_handle_t;
typedef void (*button_cb_t)(void *button_handle, void *usr_data); typedef void (*button_power_save_cb_t)(void *usr_data);
struct button_power_save_config_t { button_power_save_cb_t enter_power_save_cb; void *usr_data; };
struct button_long_press_ { uint16_t press_time; }; struct button_clicks_ { uint16_t clicks; };
union button_event_args_t { button_long_press_ long_press; button_clicks_ multiple_clicks; };
struct button_gpio_config_t { int32_t gpio_num; uint8_t active_level; bool enable_power_save; bool disable_pull; int hys_ctrl_mode; };
struct button_config_t { uint16_t long_press_time; uint16_t short_press_time; button_type_t type; button_gpio_config_t gpio_button_config; };
esp_err_t iot_button_new_gpio_device(const button_config_t *config, const button_gpio_config_t *gpio, button_handle_t *to) { return button_make_(gpio->gpio_num, gpio->active_level, !gpio->disable_pull, config->long_press_time, config->short_press_time, to); }
button_handle_t iot_button_create(const button_config_t *config) { button_handle_t made = NULL; button_kind_(config->type); button_make_(config->gpio_button_config.gpio_num, config->gpio_button_config.active_level, !config->gpio_button_config.disable_pull, config->long_press_time, config->short_press_time, &made); return made; }
esp_err_t iot_button_register_cb(button_handle_t button, button_event_t event, button_event_args_t *args, button_cb_t cb, void *usr_data) { return button_call_(button, event, args ? args->long_press.press_time : -1, cb, usr_data); }
esp_err_t iot_button_register_cb(button_handle_t button, button_event_t event, button_cb_t cb, void *usr_data) { return button_call_(button, event, -1, cb, usr_data); }
esp_err_t iot_button_unregister_cb(button_handle_t button, button_event_t event, button_event_args_t *args) { return button_drop_(button, event, args ? args->long_press.press_time : 0); }
esp_err_t iot_button_unregister_cb(button_handle_t button, button_event_t event) { return button_drop_(button, event, 0); }
esp_err_t iot_button_set_param(button_handle_t button, button_param_t param, void *value) { return button_time_(button, param, (int)value); }`,
  needs: ['esp_err.h', 'driver/gpio.h'],
};

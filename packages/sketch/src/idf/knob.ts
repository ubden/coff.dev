import { mode } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import { FnRef, type Machine, type Ref } from '../machine.ts';
import { bell, Ear } from './beats.ts';
import { ERRORS, fields, handle, held, log, perChip, refuse, setting } from './help.ts';

/** iot_knob.h: the component espressif/knob. It looks at the two pins of a rotary encoder every 3 ms and counts. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE } = ERRORS;
const TAG = 'Knob';
/** What menuconfig has for this component from the start. */
const USUAL = { CONFIG_KNOB_PERIOD_TIME_MS: 3, CONFIG_KNOB_DEBOUNCE_TICKS: 2, CONFIG_KNOB_HIGH_LIMIT: 1000, CONFIG_KNOB_LOW_LIMIT: -1000 };
const set = (m: Machine, name: keyof typeof USUAL): number => setting(m, name, USUAL[name]);
/** So many changes wait at most. */
const MOST = 256;
const [LEFT, RIGHT, HIGHEST, LOWEST, ZERO, , NONE] = [0, 1, 2, 3, 4, 5, 6] as const;

class Knob {
  private readonly m: Machine;
  private readonly ears: Ear[];
  private readonly backwards: boolean;
  /** Changes of the pins that no look has seen yet. The knob on the desk turns a notch in 8 ms, quicker than a hand does, so they wait here for their look. */
  private readonly waiting: ('a' | 'b')[] = [];
  private looks = 0;
  private state: 'begin' | 'ready' | 'a' | 'b' = 'begin';
  count = 0;
  event: number = NONE;
  readonly told: number[] = [];
  readonly calls = new Map<number, { fn: FnRef; context: unknown }>();
  self: unknown;
  constructor(m: Machine, a: number, b: number, backwards: boolean) {
    [this.m, this.backwards] = [m, backwards];
    const ear = (pin: number, side: 'a' | 'b'): Ear => new Ear(m, pin, () => void (this.waiting.length < MOST && this.waiting.push(side)));
    this.ears = [ear(a, 'a'), ear(b, 'b')];
  }
  drop(): void {
    for (const e of this.ears) e.drop();
  }
  private tell(event: number): void {
    this.event = event;
    const call = this.calls.get(event);
    if (!call) return;
    this.told.push(event);
    this.m.serve(call.fn, [this.self, call.context], () => void this.told.shift());
  }
  private step(by: 1 | -1): void {
    this.count += by;
    this.tell(by > 0 ? RIGHT : LEFT);
    const end = this.count === set(this.m, 'CONFIG_KNOB_HIGH_LIMIT') ? HIGHEST : this.count === set(this.m, 'CONFIG_KNOB_LOW_LIMIT') ? LOWEST : undefined;
    if (end !== undefined) {
      this.tell(end);
      this.count = 0;
    } else if (!this.count) this.tell(ZERO);
  }
  look(): void {
    // A change counts when some looks in a row see it.
    if (++this.looks < set(this.m, 'CONFIG_KNOB_DEBOUNCE_TICKS')) return;
    this.looks = 0;
    if (this.state === 'begin') {
      if (this.ears[0]!.level === this.ears[1]!.level) this.state = 'ready';
      this.waiting.length = 0;
      return;
    }
    const side = this.waiting.shift();
    if (!side) this.event = NONE;
    else if (this.state === 'ready') this.state = side;
    else {
      // The pin that changes first tells the way.
      if (side !== this.state) this.step((this.state === 'a') === this.backwards ? -1 : 1);
      this.state = 'ready';
    }
  }
}
class Knobs {
  private readonly m: Machine;
  readonly all: Knob[] = [];
  running = false;
  constructor(m: Machine) {
    this.m = m;
  }
  private next(): number {
    return this.m.time + set(this.m, 'CONFIG_KNOB_PERIOD_TIME_MS') * 1000;
  }
  private readonly tick = (): void => {
    bell(this.m).at(this.tick, this.next());
    for (const k of this.all) k.look();
  };
  run(on: boolean): void {
    if (on !== this.running) bell(this.m).at(this.tick, on ? this.next() : Infinity);
    this.running = on;
  }
}
const knobs = perChip((m) => new Knobs(m));
const act = (name: string, line: number, what: (m: Machine, k: Knob, ...values: never[]) => number | void) => (m: Machine, h: unknown, ...values: unknown[]): number =>
  h ? (what(m, held(m, h, Knob, 'iot_knob_create'), ...(values as never[])) ?? OK) : refuse(m, TAG, `${name}(${line})`, 'Pointer of handle is invalid', WRONG);
const H = 'knob_handle_t knob';

const CALLS: Functions = {
  'void* iot_knob_create(const knob_config_t* config)': (m: Machine, config: Ref) => {
    const [backwards = 0, a = 0, b = 0] = fields(config);
    if (a === b) return refuse(m, TAG, 'iot_knob_create_with_hal(283)', "encoder A can't be the same as encoder B", 0);
    for (const pin of [a, b]) mode(m, pin, 'up');
    const all = knobs(m);
    const k = new Knob(m, a, b, !!backwards);
    all.all.unshift(k);
    all.run(true);
    log(m, 3, TAG, `Iot Knob Config Succeed, encoder A:${a}, encoder B:${b}, direction:${backwards}, Version: 1.1.0`);
    return (k.self = handle(k));
  },
  [`esp_err_t iot_knob_delete(${H})`]: act('iot_knob_delete', 407, (m, k) => {
    const all = knobs(m);
    k.drop();
    all.all.splice(all.all.indexOf(k), 1);
    if (!all.all.length) all.run(false);
  }),
  [`esp_err_t iot_knob_register_cb(${H}, int event, any fn, void* context)`]: act('iot_knob_register_cb', 448, (m, k, event: number, fn: unknown, _type: unknown, context: unknown) => {
    if (event < 0 || event > ZERO) return refuse(m, TAG, 'iot_knob_register_cb(449)', 'event is invalid', WRONG);
    if (fn instanceof FnRef) k.calls.set(event, { fn, context });
  }),
  [`esp_err_t iot_knob_unregister_cb(${H}, int event)`]: act('iot_knob_unregister_cb', 458, (_m, k, event: number) => void k.calls.delete(event)),
  [`int iot_knob_get_event(${H})`]: act('iot_knob_get_event', 467, (_m, k) => k.told[0] ?? k.event),
  [`int iot_knob_get_count_value(${H})`]: act('iot_knob_get_count_value', 474, (_m, k) => k.count),
  [`esp_err_t iot_knob_clear_count_value(${H})`]: act('iot_knob_clear_count_value', 481, (_m, k) => void (k.count = 0)),
  'esp_err_t iot_knob_resume()': (m: Machine) => (knobs(m).all.length ? (knobs(m).run(true), OK) : STATE),
  'esp_err_t iot_knob_stop()': (m: Machine) => (knobs(m).running ? (knobs(m).run(false), OK) : STATE),
};

export const KNOB: Library = {
  functions: CALLS,
  constants: { ...USUAL, KNOB_LEFT: LEFT, KNOB_RIGHT: RIGHT, KNOB_H_LIM: HIGHEST, KNOB_L_LIM: LOWEST, KNOB_ZERO: ZERO, KNOB_EVENT_MAX: 5, KNOB_NONE: NONE },
  code: `typedef int knob_event_t; typedef void *knob_handle_t; typedef void (*knob_cb_t)(void *, void *);
struct knob_config_t { uint8_t default_direction; uint8_t gpio_encoder_a; uint8_t gpio_encoder_b; bool enable_power_save; };`,
  needs: ['esp_err.h', 'driver/gpio.h'],
};

import { memory } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import type { Ref, Machine } from '../machine.ts';
import { clockNames, clockOf, insideOf, only, USUAL } from './chips.ts';
import { ERRORS, fields, givesOut, handle, held, isChip, log, perChip, refuse } from './help.ts';
import { driverOf } from './old.ts';

/** driver/sdm.h: pulses that stand close together for a high number and far apart for a low one. Behind a resistor and a capacitor they are a voltage. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_NOT_FOUND: NONE } = ERRORS;
const TAG = 'sdm';

/** -128 to 127 on a pin. `rate`: how often in a second the pin may change. */
export function pulses(m: Machine, pin: number, density: number, rate: number, turned: boolean): void {
  const part = ((((density + 128) % 256) + 256) % 256) / 256;
  const duty = turned ? 1 - part : part;
  m.world.drive(pin, duty === 0 ? 'low' : duty === 1 ? 'high' : { duty, hertz: rate * Math.min(duty, 1 - duty) });
}
class Channel {
  readonly pin: number;
  readonly rate: number;
  readonly turned: boolean;
  on = false;
  constructor(pin: number, rate: number, turned: boolean) {
    [this.pin, this.rate, this.turned] = [pin, rate, turned];
  }
}
const all = perChip(() => new Set<Channel>());
const empty = (m: Machine, where: string): number => refuse(m, TAG, where, 'invalid argument', WRONG);
const act = (name: string, lines: readonly [number, number], needs: boolean | undefined, words: string, what: (m: Machine, c: Channel, value: number) => void) => (m: Machine, h: unknown, value = 0): number => {
  if (!h) return empty(m, `${name}(${lines[0]})`);
  const c = held(m, h, Channel, 'sdm_new_channel');
  if (needs !== undefined && c.on !== needs) return refuse(m, TAG, `${name}(${lines[1]})`, words, STATE);
  what(m, c, value);
  return OK;
};
const density = (name: string) => act(name, [318, 0], undefined, '', (m, c, value) => pulses(m, c.pin, value, c.rate, c.turned));

const CALLS: Functions = {
  'esp_err_t sdm_new_channel(const sdm_config_t* config, sdm_channel_handle_t* to)': (m: Machine, config: Ref, to: Ref) => {
    driverOf(m, 'sdm', false);
    if (!config || !to) return empty(m, 'sdm_new_channel(201)');
    const [pin, source, rate, flags] = fields(config) as unknown as [number, number, number, number[]];
    if (!givesOut(m, pin)) return refuse(m, TAG, 'sdm_new_channel(202)', 'invalid GPIO number', WRONG);
    const count = insideOf(m).deltas;
    if (all(m).size >= count) {
      log(m, 1, TAG, 'sdm_register_to_group(167): no free channels');
      return refuse(m, TAG, 'sdm_new_channel(207)', 'register to group failed', NONE, `Bu çipte ${count} sigma-delta kanalı var, hepsi dolu.`, `This chip has ${count} sigma-delta channels and all of them are in use.`);
    }
    const ticks = clockOf(m, source || USUAL, isChip(m, 'esp32h2') ? 48e6 : 80e6) ?? 80e6;
    const split = Math.round(ticks / rate);
    if (!(split >= 1 && split <= 256)) return refuse(m, TAG, 'sdm_new_channel(252)', `sample rate out of range [${Math.floor(ticks / 256)}, ${ticks}] Hz`, WRONG);
    const real = Math.floor(ticks / split);
    if (real !== rate) log(m, 2, TAG, `precision loss, expected sample rate ${rate} Hz runs at ${real} Hz`);
    const c = new Channel(pin, real, !!flags[0]);
    all(m).add(c);
    memory(m).mode.set(pin, 'out');
    pulses(m, pin, 0, real, c.turned);
    to.at[to.i] = handle(c);
    return OK;
  },
  'esp_err_t sdm_del_channel(sdm_channel_handle_t channel)': act('sdm_del_channel', [278, 279], false, 'channel not in init state', (m, c) => {
    all(m).delete(c);
    m.world.drive(c.pin, undefined);
  }),
  'esp_err_t sdm_channel_enable(sdm_channel_handle_t channel)': act('sdm_channel_enable', [292, 293], false, 'channel not in init state', (_m, c) => void (c.on = true)),
  'esp_err_t sdm_channel_disable(sdm_channel_handle_t channel)': act('sdm_channel_disable', [305, 306], true, 'channel not in enable state', (_m, c) => void (c.on = false)),
  'esp_err_t sdm_channel_set_pulse_density(sdm_channel_handle_t channel, int8_t density)': density('sdm_channel_set_pulse_density'),
  'esp_err_t sdm_channel_set_duty(sdm_channel_handle_t channel, int8_t duty)': density('sdm_channel_set_duty'),
};
const LACKS = only('deltas', 'sigma-delta bölümü yok. PWM için driver/ledc.h kullan.', 'has no sigma-delta part. Use driver/ledc.h for PWM.');
export const SDM: Library = {
  functions: CALLS,
  constants: clockNames('SDM'),
  code: `typedef int sdm_clock_source_t; struct sdm_channel_t { int id; }; typedef sdm_channel_t *sdm_channel_handle_t; struct sdm_flags_ { uint32_t invert_out : 1; uint32_t io_loop_back : 1; };
struct sdm_config_t { int gpio_num; sdm_clock_source_t clk_src; uint32_t sample_rate_hz; sdm_flags_ flags; };`,
  needs: ['esp_err.h'],
  lacks: LACKS,
};

/** driver/sigmadelta.h: the same before ESP-IDF 5. */
interface Old {
  pin: number;
  duty: number;
  rate: number;
}
const olds = perChip(() => new Map<number, Old>());
const change = (m: Machine, n: number, values: Partial<Old>): number => {
  driverOf(m, 'sdm', true);
  const before = olds(m).get(n) ?? { pin: -1, duty: 0, rate: 80e6 };
  const now = { ...before, ...values };
  olds(m).set(n, now);
  if (before.pin >= 0 && before.pin !== now.pin) m.world.drive(before.pin, undefined);
  if (now.pin < 0) return OK;
  if (!givesOut(m, now.pin)) return WRONG;
  memory(m).mode.set(now.pin, 'out');
  pulses(m, now.pin, now.duty, now.rate, false);
  return OK;
};
const slower = (m: Machine, by: number): number => (isChip(m, 'esp32h2') ? 48e6 : 80e6) / (by + 1);
export const OLD_SDM: Library = {
  functions: {
    'esp_err_t sigmadelta_config(const sigmadelta_config_t* config)': (m: Machine, config: Ref) => {
      const [n, duty, by, pin] = fields(config) as [number, number, number, number];
      return change(m, n, { duty, pin, rate: slower(m, by) });
    },
    'esp_err_t sigmadelta_set_duty(sigmadelta_channel_t channel, int8_t duty)': (m: Machine, n: number, duty: number) => change(m, n, { duty }),
    'esp_err_t sigmadelta_set_prescale(sigmadelta_channel_t channel, uint8_t prescale)': (m: Machine, n: number, by: number) => change(m, n, { rate: slower(m, by) }),
    'esp_err_t sigmadelta_set_pin(sigmadelta_channel_t channel, gpio_num_t pin)': (m: Machine, n: number, pin: number) => change(m, n, { pin }),
  },
  constants: { SIGMADELTA_PORT_0: 0, ...Object.fromEntries(Array.from({ length: 8 }, (_, n) => [`SIGMADELTA_CHANNEL_${n}`, n])) },
  code: 'typedef int sigmadelta_port_t; typedef int sigmadelta_channel_t; struct sigmadelta_config_t { sigmadelta_channel_t channel; int8_t sigmadelta_duty; uint8_t sigmadelta_prescale; gpio_num_t sigmadelta_gpio; };',
  needs: ['driver/gpio.h'],
  lacks: LACKS,
};

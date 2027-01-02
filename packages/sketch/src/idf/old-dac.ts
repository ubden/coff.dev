import { memory } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { DAC_ONCE, dacPin, voltsOf } from './dac.ts';
import { Cosine } from './dac-cosine.ts';
import { ERRORS, fields, perChip, refuse } from './help.ts';
import { driverOf } from './old.ts';

/** driver/dac.h: the DAC as programs before ESP-IDF 5 have it. The channels begin with the number 1 there. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG } = ERRORS;
interface Old {
  on: [boolean, boolean];
  value: [number, number];
  /** The wave of each channel, and whether the generator runs. */
  waves: (Cosine | undefined)[];
  turns: boolean;
}
const old = perChip<Old>(() => ({ on: [false, false], value: [0, 0], waves: [], turns: false }));

/** Each channel gives its wave, or the voltage that it was told. */
function show(m: Machine): void {
  const s = old(m);
  for (const n of [0, 1] as const) {
    const wave = s.waves[n];
    const runs = s.on[n] && s.turns && !!wave;
    if (wave && wave.started !== runs) wave.start(runs);
    if (s.on[n] && !runs) m.world.drive(dacPin(m, n), { volts: voltsOf(m, s.value[n]) });
  }
}
const one = (name: string, line: number, what: (m: Machine, channel: 0 | 1, value: number) => void) => (m: Machine, channel: number, value = 0): number => {
  driverOf(m, 'dac', true);
  if (channel !== 0 && channel !== 1) return refuse(m, 'DAC', `${name}(${line})`, 'DAC channel error', WRONG, 'DAC_CHANNEL_1 ya da DAC_CHANNEL_2 yaz.', 'Write DAC_CHANNEL_1 or DAC_CHANNEL_2.');
  what(m, channel, value);
  return OK;
};
const turn = (on: boolean) => (m: Machine): number => {
  driverOf(m, 'dac', true);
  old(m).turns = on;
  show(m);
  return OK;
};

const CALLS: Functions = {
  'esp_err_t dac_pad_get_io_num(dac_channel_t channel, gpio_num_t* pin)': (m: Machine, channel: number, to: Ref) => one('dac_pad_get_io_num', 26, () => void (to.at[to.i] = dacPin(m, channel)))(m, channel),
  'esp_err_t dac_output_enable(dac_channel_t channel)': one('dac_output_enable', 46, (m, n) => {
    old(m).on[n] = true;
    memory(m).mode.set(dacPin(m, n), 'out');
    show(m);
  }),
  'esp_err_t dac_output_disable(dac_channel_t channel)': one('dac_output_disable', 59, (m, n) => {
    old(m).on[n] = false;
    show(m);
    m.world.drive(dacPin(m, n), undefined);
  }),
  'esp_err_t dac_output_voltage(dac_channel_t channel, uint8_t value)': one('dac_output_voltage', 70, (m, n, value) => {
    const s = old(m);
    s.value[n] = value;
    // A number of its own takes the channel away from the wave.
    s.waves[n]?.start(false);
    s.waves[n]?.drop();
    s.waves[n] = undefined;
    show(m);
    if (!s.on[n]) m.world.note(`dac off ${n}`, `DAC_CHANNEL_${n + 1} daha açık değil. Önce dac_output_enable(DAC_CHANNEL_${n + 1}); yaz.`, `DAC_CHANNEL_${n + 1} is not on yet. Write dac_output_enable(DAC_CHANNEL_${n + 1}); first.`);
  }),
  'esp_err_t dac_cw_generator_enable()': turn(true),
  'esp_err_t dac_cw_generator_disable()': turn(false),
  'esp_err_t dac_cw_generator_config(dac_cw_config_t* config)': (m: Machine, config: Ref) => {
    driverOf(m, 'dac', true);
    if (!config) return refuse(m, 'DAC', 'dac_cw_generator_config(112)', 'invalid clock configuration', WRONG);
    const [channel, scale, phase, hertz, offset] = fields(config) as [0 | 1, number, number, number, number];
    const s = old(m);
    s.waves[channel]?.start(false);
    s.waves[channel]?.drop();
    s.waves[channel] = new Cosine(m, channel, Math.max(1, hertz), scale & 3, phase === 3, offset);
    show(m);
    return OK;
  },
};
const gone = (names: string[]): Functions =>
  Object.fromEntries(names.map((name) => [name, (m: Machine) => m.stop('Eski dac.h ile bellekten sürekli çalmak burada yok. driver/dac_continuous.h kullan.', 'Playing from the memory with the old dac.h is not here. Use driver/dac_continuous.h.')]));

export const OLD_DAC: Library = {
  functions: { ...CALLS, ...gone(['esp_err_t dac_i2s_enable()', 'esp_err_t dac_i2s_disable()', 'esp_err_t dac_digi_init()', 'esp_err_t dac_digi_deinit()', 'esp_err_t dac_digi_start()', 'esp_err_t dac_digi_stop()', 'esp_err_t dac_digi_reset()', 'esp_err_t dac_digi_fifo_reset()']) },
  constants: { DAC_CW_SCALE_1: 0, DAC_CW_SCALE_2: 1, DAC_CW_SCALE_4: 2, DAC_CW_SCALE_8: 3, DAC_CW_PHASE_0: 2, DAC_CW_PHASE_180: 3 },
  code: 'typedef int dac_cw_scale_t; typedef int dac_cw_phase_t; struct dac_cw_config_t { dac_channel_t en_ch; dac_cw_scale_t scale; dac_cw_phase_t phase; uint32_t freq; int8_t offset; };',
  needs: ['driver/dac_types.h', 'driver/gpio.h'],
  ...(DAC_ONCE.lacks && { lacks: DAC_ONCE.lacks }),
};

import type { Functions, Library } from '../library.ts';
import { memory } from '../core.ts';
import type { Ref, Machine } from '../machine.ts';
import { clockNames, only } from './chips.ts';
import { ERRORS, fields, handle, held, isChip, log, perChip, refuse } from './help.ts';
import { driverOf } from './old.ts';

/** driver/dac_oneshot.h: a voltage on one of the two pins that can do more than 0 and 1. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE } = ERRORS;
const TAG = 'dac_oneshot';

/** Who has each of the two channels. */
const owners = perChip<[string, string]>(() => ['', '']);
export const dacPin = (m: Machine, channel: number): number => (isChip(m, 'esp32') ? 25 : 17) + channel;
/** Puts a number from 0 to 255 on the pin: the supply of the chip is the largest voltage. */
export const voltsOf = (m: Machine, value: number): number => ((value & 255) / 255) * m.world.chip.volts;
/** Takes a channel for one of the drivers. 0: nobody had it. */
export function claim(m: Machine, channel: number, who: string): number {
  const before = owners(m)[channel];
  if (before) {
    log(m, 1, 'dac_common', `dac channel ${channel} has been registered by ${before}`);
    return STATE;
  }
  owners(m)[channel as 0 | 1] = who;
  memory(m).mode.set(dacPin(m, channel), 'out');
  return OK;
}
export function release(m: Machine, channel: number): void {
  owners(m)[channel as 0 | 1] = '';
  m.world.drive(dacPin(m, channel), undefined);
}
export const noChannel = (m: Machine, tag: string, where: string, text = 'invalid dac channel id'): number =>
  refuse(m, tag, where, text, WRONG, `Bu çipte iki DAC kanalı var: DAC_CHAN_0 (GPIO${dacPin(m, 0)}) ve DAC_CHAN_1 (GPIO${dacPin(m, 1)}).`, `This chip has two DAC channels: DAC_CHAN_0 (GPIO${dacPin(m, 0)}) and DAC_CHAN_1 (GPIO${dacPin(m, 1)}).`);
export const isNull = (m: Machine, tag: string, where: string, name: string): number => refuse(m, tag, where, `input parameter '${name}' is NULL`, WRONG);

class Once {
  readonly channel: number;
  constructor(channel: number) {
    this.channel = channel;
  }
}
const CALLS: Functions = {
  'esp_err_t dac_oneshot_new_channel(const dac_oneshot_config_t* config, dac_oneshot_handle_t* to)': (m: Machine, config: Ref, to: Ref) => {
    driverOf(m, 'dac', false);
    if (!config) return isNull(m, TAG, 'dac_oneshot_new_channel(34)', 'oneshot_cfg');
    if (!to) return isNull(m, TAG, 'dac_oneshot_new_channel(35)', 'ret_handle');
    const [channel] = fields(config) as [number];
    if (!(channel >= 0 && channel < 2)) return noChannel(m, TAG, 'dac_oneshot_new_channel(36)');
    const taken = claim(m, channel, 'dac oneshot');
    if (taken) return refuse(m, TAG, 'dac_oneshot_new_channel(45)', `register dac channel ${channel} failed`, taken);
    m.world.drive(dacPin(m, channel), { volts: 0 });
    to.at[to.i] = handle(new Once(channel));
    return OK;
  },
  'esp_err_t dac_oneshot_output_voltage(dac_oneshot_handle_t handle, uint8_t value)': (m: Machine, h: unknown, value: number) => {
    if (!h) return isNull(m, TAG, 'dac_oneshot_output_voltage(74)', 'handle');
    m.world.drive(dacPin(m, held(m, h, Once, 'dac_oneshot_new_channel').channel), { volts: voltsOf(m, value) });
    return OK;
  },
  'esp_err_t dac_oneshot_del_channel(dac_oneshot_handle_t handle)': (m: Machine, h: unknown) => {
    if (!h) return isNull(m, TAG, 'dac_oneshot_del_channel(60)', 'handle');
    release(m, held(m, h, Once, 'dac_oneshot_new_channel').channel);
    return OK;
  },
};

const LACKS = only('dac', 'DAC yok: pinler gerçek bir ara gerilim veremez. driver/ledc.h ile PWM ya da driver/sdm.h kullan ve gerekirse arkasına bir direnç ile kondansatör koy.', 'has no DAC: its pins cannot give a real voltage in between. Use PWM with driver/ledc.h, or driver/sdm.h, and put a resistor and a capacitor behind it if needed.');
export const DAC_TYPES: Library = {
  constants: {
    DAC_CHAN_0: 0, DAC_CHAN_1: 1, DAC_CHANNEL_1: 0, DAC_CHANNEL_2: 1, DAC_COSINE_ATTEN_DEFAULT: 0, DAC_COSINE_ATTEN_DB_0: 0, DAC_COSINE_ATTEN_DB_6: 1, DAC_COSINE_ATTEN_DB_12: 2, DAC_COSINE_ATTEN_DB_18: 3,
    DAC_COSINE_PHASE_0: 2, DAC_COSINE_PHASE_180: 3, DAC_CHANNEL_MODE_SIMUL: 0, DAC_CHANNEL_MODE_ALTER: 1, ...clockNames('DAC_COSINE'), ...clockNames('DAC_DIGI'), DAC_DIGI_CLK_SRC_APLL: 9,
  },
  code: 'typedef int dac_channel_t; typedef int dac_cosine_atten_t; typedef int dac_cosine_phase_t; typedef int dac_continuous_channel_mode_t; typedef int dac_continuous_digi_clk_src_t; typedef int dac_cosine_clk_src_t;',
  needs: ['esp_err.h', 'esp_bit_defs.h'],
  lacks: LACKS,
};
export const DAC_ONCE: Library = {
  functions: CALLS,
  code: 'struct dac_oneshot_s { int id; }; typedef dac_oneshot_s *dac_oneshot_handle_t; struct dac_oneshot_config_t { dac_channel_t chan_id; };',
  needs: ['driver/dac_types.h'],
  lacks: LACKS,
};

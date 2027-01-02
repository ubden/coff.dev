import { measure, radioHas } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { ERRORS } from './mode.ts';

/** Analog inputs as ESP-IDF has them: a unit with channels, and the older functions that took the channel alone. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_NOT_FOUND: MISSING, ESP_ERR_TIMEOUT: LATE } = ERRORS;

const run = (from: number, count: number): number[] => Array.from({ length: count }, (_, i) => from + i);
/** The pin of each channel, for both units. adc_channel.h of every chip. */
export const CHANNELS: Record<string, readonly [number[], number[]]> = {
  esp32: [[36, 37, 38, 39, 32, 33, 34, 35], [4, 0, 2, 15, 13, 12, 14, 27, 25, 26]],
  'esp32-s2': [run(1, 10), run(11, 10)],
  'esp32-s3': [run(1, 10), run(11, 10)],
  'esp32-c3': [run(0, 5), [5]],
  'esp32-c2': [run(0, 5), []],
  'esp32-c5': [run(1, 6), []],
  'esp32-c6': [run(0, 7), []],
  'esp32-c61': [[1, 3, 4, 5], []],
  'esp32-h2': [run(1, 5), []],
  'esp32-p4': [run(16, 8), run(49, 6)],
};
export const channelsOf = (m: Machine): readonly [number[], number[]] => CHANNELS[m.world.chip.model] ?? CHANNELS['esp32']!;
/** The largest voltage of each range, about. The last one goes up to all that a pin may get. */
const RANGES = [1.1, 1.5, 2.2];
export const topOf = (m: Machine, range: number): number => RANGES[range] ?? m.world.chip.adcVolts;
/** Bits of a result when the program does not say. */
const usual = (m: Machine): number => (m.world.chip.model === 'esp32-s2' ? 13 : 12);

/** One look at a pin. Undefined: the radio has the unit. */
function look(m: Machine, pin: number, range: number, bits: number): number | undefined {
  m.time += 40;
  if (radioHas(m, pin)) return undefined;
  const v = m.world.volts(pin);
  const top = topOf(m, range);
  if (v !== undefined && range < 3 && v > top + 0.05) m.world.note(`atten ${pin}`, `${pin} numaralı pinde ${v.toFixed(1)} V var, ama seçilen aralık en çok ${top} V ölçer: sonuç hep en büyük sayı olur. ADC_ATTEN_DB_12 yaz.`, `There are ${v.toFixed(1)} V on pin ${pin}, but the chosen range goes up to ${top} V, so the result is always the largest number. Write ADC_ATTEN_DB_12.`);
  return measure(m, v, top, 2 ** bits);
}

class Unit {
  readonly n: number;
  readonly channels = new Map<number, { range: number; bits: number }>();
  constructor(n: number) {
    this.n = n;
  }
}
const units = new WeakMap<Machine, Map<number, Unit>>();
const taken = (m: Machine): Map<number, Unit> => {
  let u = units.get(m);
  if (!u) units.set(m, (u = new Map()));
  return u;
};
const handle = (thing: object): Ref => new Ref([[thing]], 0);
const behind = (h: unknown): unknown => (h instanceof Ref ? (h.at[h.i] as unknown[])[0] : undefined);
const unitOf = (m: Machine, h: unknown): Unit => {
  const u = behind(h);
  return u instanceof Unit ? u : m.stop('ADC daha yok: önce adc_oneshot_new_unit(…) yazılmalı.', 'The ADC is not there yet: adc_oneshot_new_unit(…) has to come first.');
};
const tell = (to: unknown, v: number): number => {
  if (to instanceof Ref) to.at[to.i] = v;
  return OK;
};
export const noChannel = (m: Machine, unit: number, channel: number): number => {
  const pins = channelsOf(m)[unit] ?? [];
  m.world.note(`adc channel ${unit} ${channel}`, pins.length ? `Bu çipte ADC${unit + 1} biriminin ${pins.length} kanalı var: ADC_CHANNEL_0 (GPIO${pins[0]}) ile ADC_CHANNEL_${pins.length - 1} (GPIO${pins.at(-1)}) arası.` : `Bu çipte ADC${unit + 1} yok. ADC_UNIT_1 kullan.`, pins.length ? `ADC${unit + 1} of this chip has ${pins.length} channels: ADC_CHANNEL_0 (GPIO${pins[0]}) to ADC_CHANNEL_${pins.length - 1} (GPIO${pins.at(-1)}).` : `This chip has no ADC${unit + 1}. Use ADC_UNIT_1.`);
  return WRONG;
};

const read = (m: Machine, h: unknown, channel: number): number | undefined => {
  const u = unitOf(m, h);
  const pin = channelsOf(m)[u.n]?.[channel];
  if (pin === undefined) return -noChannel(m, u.n, channel);
  const set = u.channels.get(channel);
  if (!set) m.world.note(`adc config ${channel}`, `ADC_CHANNEL_${channel} ayarlanmadan okunuyor, sonucu anlamsız olur: önce adc_oneshot_config_channel(…) yaz.`, `ADC_CHANNEL_${channel} is read without being set up, so the result means nothing: adc_oneshot_config_channel(…) has to come first.`);
  return look(m, pin, set?.range ?? 0, set?.bits ?? usual(m));
};

const ONESHOT: Functions = {
  'esp_err_t adc_oneshot_new_unit(const adc_oneshot_unit_init_cfg_t* config, adc_oneshot_unit_handle_t* to)': (m: Machine, config: Ref, to: Ref) => {
    const [n] = config.at[config.i] as number[];
    if (!channelsOf(m)[n!]?.length) return noChannel(m, n!, 0);
    if (taken(m).has(n!)) return m.world.note(`adc taken ${n}`, `ADC${n! + 1} zaten açık: adc_oneshot_new_unit bir birim için bir kez yazılır, aynı tutamaçla birçok kanal okunur.`, `ADC${n! + 1} is open already: adc_oneshot_new_unit comes once for a unit, and one handle reads many channels.`), MISSING;
    const u = new Unit(n!);
    taken(m).set(n!, u);
    to.at[to.i] = handle(u);
    return OK;
  },
  'esp_err_t adc_oneshot_config_channel(adc_oneshot_unit_handle_t unit, int channel, const adc_oneshot_chan_cfg_t* config)': (m: Machine, h: unknown, channel: number, config: Ref) => {
    const u = unitOf(m, h);
    const [range, bits] = config.at[config.i] as number[];
    if (channelsOf(m)[u.n]?.[channel] === undefined) return noChannel(m, u.n, channel);
    const most = usual(m);
    if (bits && (bits > most || (m.world.chip.model !== 'esp32' && bits !== most))) return m.world.note('adc bits', `Bu çipin ADC'si ${most} bit verir: ADC_BITWIDTH_DEFAULT yaz.`, `The ADC of this chip gives ${most} bits: write ADC_BITWIDTH_DEFAULT.`), WRONG;
    u.channels.set(channel, { range: range!, bits: bits || most });
    return OK;
  },
  'esp_err_t adc_oneshot_read(adc_oneshot_unit_handle_t unit, int channel, int* to)': (m: Machine, h: unknown, channel: number, to: Ref) => {
    const raw = read(m, h, channel);
    return raw === undefined ? LATE : raw < 0 ? -raw : tell(to, raw);
  },
  'esp_err_t adc_oneshot_del_unit(adc_oneshot_unit_handle_t unit)': (m: Machine, h: unknown) => (taken(m).delete(unitOf(m, h).n) ? OK : STATE),
  'esp_err_t adc_oneshot_io_to_channel(int pin, int* unit, int* channel)': (m: Machine, pin: number, unit: Ref, channel: Ref) => {
    const n = channelsOf(m).findIndex((pins) => pins.includes(pin));
    return n < 0 ? MISSING : (tell(unit, n), tell(channel, channelsOf(m)[n]!.indexOf(pin)));
  },
  'esp_err_t adc_oneshot_channel_to_io(int unit, int channel, int* pin)': (m: Machine, unit: number, channel: number, to: Ref) => {
    const pin = channelsOf(m)[unit]?.[channel];
    return pin === undefined ? WRONG : tell(to, pin);
  },
  'esp_err_t adc_oneshot_get_calibrated_result(adc_oneshot_unit_handle_t unit, adc_cali_handle_t scheme, int channel, int* to)': (m: Machine, h: unknown, scheme: unknown, channel: number, to: Ref) => {
    const raw = read(m, h, channel);
    return raw === undefined ? LATE : raw < 0 ? -raw : tell(to, millivolts(m, scheme, raw));
  },
};

// ---- From steps to millivolts

class Scheme {
  readonly range: number;
  readonly bits: number;
  constructor(range: number, bits: number) {
    [this.range, this.bits] = [range, bits];
  }
}
const millivolts = (m: Machine, h: unknown, raw: number): number => {
  const s = behind(h);
  if (!(s instanceof Scheme)) return m.stop('Ayar (calibration) daha yok: önce adc_cali_create_scheme_…(…) yazılmalı.', 'The calibration is not there yet: adc_cali_create_scheme_…(…) has to come first.');
  return Math.round((raw / 2 ** s.bits) * topOf(m, s.range) * 1000);
};
/** The older chips fit a line, the newer ones a curve. */
const straight = (m: Machine): boolean => ['esp32', 'esp32-s2'].includes(m.world.chip.model);
const scheme = (line: boolean) => (m: Machine, config: Ref, to: Ref): number => {
  if (straight(m) !== line) {
    const name = line ? 'adc_cali_create_scheme_curve_fitting' : 'adc_cali_create_scheme_line_fitting';
    return m.stop(`Bu çipte bu yöntem yok. Onun yerine ${name} yaz.`, `This chip does not have this way. Write ${name} instead.`);
  }
  const all = config.at[config.i] as number[];
  const [range, bits] = line ? [all[1]!, all[2]!] : [all[2]!, all[3]!];
  to.at[to.i] = handle(new Scheme(range, bits || usual(m)));
  return OK;
};

export const ONCE: Library = {
  functions: ONESHOT,
  constants: {
    ADC_UNIT_1: 0, ADC_UNIT_2: 1, ADC_ULP_MODE_DISABLE: 0, ADC_ULP_MODE_FSM: 1, ADC_ULP_MODE_RISCV: 2,
    ADC_ATTEN_DB_0: 0, ADC_ATTEN_DB_2_5: 1, ADC_ATTEN_DB_6: 2, ADC_ATTEN_DB_11: 3, ADC_ATTEN_DB_12: 3,
    ADC_BITWIDTH_DEFAULT: 0, ...Object.fromEntries([9, 10, 11, 12, 13].map((n) => [`ADC_BITWIDTH_${n}`, n])), ...Object.fromEntries(run(0, 10).map((n) => [`ADC_CHANNEL_${n}`, n])),
    ADC_RTC_CLK_SRC_DEFAULT: 0, ADC_DIGI_CLK_SRC_DEFAULT: 0,
  },
  code: `typedef int adc_unit_t; typedef int adc_channel_t; typedef int adc_atten_t; typedef int adc_bitwidth_t; typedef int adc_ulp_mode_t; typedef int adc_oneshot_clk_src_t;
struct adc_oneshot_unit_ctx_t { int id; }; typedef adc_oneshot_unit_ctx_t *adc_oneshot_unit_handle_t; struct adc_cali_scheme_t { int id; }; typedef adc_cali_scheme_t *adc_cali_handle_t;
struct adc_oneshot_unit_init_cfg_t { adc_unit_t unit_id; adc_oneshot_clk_src_t clk_src; adc_ulp_mode_t ulp_mode; };
struct adc_oneshot_chan_cfg_t { adc_atten_t atten; adc_bitwidth_t bitwidth; };`,
  needs: ['esp_err.h'],
};
export const CALIBRATION: Library = {
  functions: {
    'esp_err_t adc_cali_raw_to_voltage(adc_cali_handle_t scheme, int raw, int* to)': (m: Machine, h: unknown, raw: number, to: Ref) => tell(to, millivolts(m, h, raw)),
    'esp_err_t adc_cali_check_scheme(int* to)': (m: Machine, to: Ref) => tell(to, straight(m) ? 1 : 2),
    'esp_err_t adc_cali_create_scheme_curve_fitting(const adc_cali_curve_fitting_config_t* config, adc_cali_handle_t* to)': scheme(false),
    'esp_err_t adc_cali_create_scheme_line_fitting(const adc_cali_line_fitting_config_t* config, adc_cali_handle_t* to)': scheme(true),
    'esp_err_t adc_cali_delete_scheme_curve_fitting(adc_cali_handle_t scheme)': () => OK,
    'esp_err_t adc_cali_delete_scheme_line_fitting(adc_cali_handle_t scheme)': () => OK,
    'esp_err_t adc_cali_scheme_line_fitting_check_efuse(int* to)': (_m: Machine, to: Ref) => tell(to, 0),
  },
  constants: { ADC_CALI_SCHEME_VER_LINE_FITTING: 1, ADC_CALI_SCHEME_VER_CURVE_FITTING: 2, ADC_CALI_LINE_FITTING_EFUSE_VAL_EFUSE_VREF: 0, ADC_CALI_LINE_FITTING_EFUSE_VAL_EFUSE_TP: 1, ADC_CALI_LINE_FITTING_EFUSE_VAL_DEFAULT_VREF: 2 },
  code: `typedef int adc_cali_scheme_ver_t; typedef int adc_cali_line_fitting_efuse_val_t;
struct adc_cali_curve_fitting_config_t { adc_unit_t unit_id; adc_channel_t chan; adc_atten_t atten; adc_bitwidth_t bitwidth; };
struct adc_cali_line_fitting_config_t { adc_unit_t unit_id; adc_atten_t atten; adc_bitwidth_t bitwidth; uint32_t default_vref; };`,
  needs: ['esp_adc/adc_oneshot.h'],
};

// ---- driver/adc.h and esp_adc_cal.h, from before ESP-IDF 5

/** What the program chose for each pin, and for the unit. */
const chosen = new WeakMap<Machine, { bits: number; ranges: Map<number, number> }>();
const oldOf = (m: Machine) => {
  let o = chosen.get(m);
  if (!o) chosen.set(m, (o = { bits: usual(m), ranges: new Map() }));
  return o;
};
const width = (n: number): number => (n >= 9 ? n : n + 9);
const old = (unit: number): Functions => ({
  [`esp_err_t adc${unit + 1}_config_channel_atten(int channel, int range)`]: (m: Machine, channel: number, range: number) => {
    const pin = channelsOf(m)[unit]?.[channel];
    return pin === undefined ? noChannel(m, unit, channel) : (oldOf(m).ranges.set(pin, range), OK);
  },
  [`esp_err_t adc${unit + 1}_pad_get_io_num(int channel, int* to)`]: (m: Machine, channel: number, to: Ref) => tell(to, channelsOf(m)[unit]?.[channel] ?? -1),
});
const steps = (m: Machine, unit: number, channel: number, bits: number): number | undefined => {
  const pin = channelsOf(m)[unit]?.[channel];
  return pin === undefined ? -noChannel(m, unit, channel) : look(m, pin, oldOf(m).ranges.get(pin) ?? 0, bits);
};
const calibrated = (v: unknown): number[] => (v instanceof Ref ? (v.at[v.i] as number[]) : []);
export const OLD: Library = {
  functions: {
    ...old(0),
    ...old(1),
    'esp_err_t adc1_config_width(int width)': (m: Machine, w: number) => ((oldOf(m).bits = width(w)), OK),
    'int adc1_get_raw(int channel)': (m: Machine, channel: number) => Math.max(-1, steps(m, 0, channel, oldOf(m).bits) ?? -1),
    'esp_err_t adc2_get_raw(int channel, int width, int* to)': (m: Machine, channel: number, w: number, to: Ref) => {
      const raw = steps(m, 1, channel, width(w));
      return raw === undefined ? LATE : raw < 0 ? WRONG : tell(to, raw);
    },
    'void adc_power_acquire()': () => 0,
    'void adc_power_release()': () => 0,
  },
  constants: {
    ...Object.fromEntries([9, 10, 11, 12, 13].map((n, i) => [`ADC_WIDTH_BIT_${n}`, i])), ADC_WIDTH_BIT_DEFAULT: 3,
    ...Object.fromEntries(run(0, 10).flatMap((n) => [[`ADC1_CHANNEL_${n}`, n], [`ADC2_CHANNEL_${n}`, n]])),
  },
  code: 'typedef int adc1_channel_t; typedef int adc2_channel_t; typedef int adc_bits_width_t;',
  needs: ['esp_adc/adc_oneshot.h'],
};
export const OLD_CALIBRATION: Library = {
  functions: {
    'int esp_adc_cal_characterize(int unit, int range, int width, uint32_t vref, esp_adc_cal_characteristics_t* to)': (m: Machine, unit: number, range: number, w: number, vref: number, to: Ref) => {
      Object.assign(to.at[to.i] as number[], [unit, range, width(w), Math.round((topOf(m, range) * 1000 * 65536) / 2 ** width(w)), 0, vref]);
      return 0;
    },
    'uint32_t esp_adc_cal_raw_to_voltage(uint32_t raw, const esp_adc_cal_characteristics_t* how)': (m: Machine, raw: number, how: Ref) => {
      const [, range = 3, bits = 12] = calibrated(how);
      return Math.round((raw / 2 ** bits) * topOf(m, range) * 1000);
    },
    'esp_err_t esp_adc_cal_get_voltage(int channel, const esp_adc_cal_characteristics_t* how, uint32_t* to)': (m: Machine, channel: number, how: Ref, to: Ref) => {
      const [unit = 0, range = 3, bits = 12] = calibrated(how);
      const raw = steps(m, unit, channel, bits);
      return raw === undefined ? LATE : raw < 0 ? WRONG : tell(to, Math.round((raw / 2 ** bits) * topOf(m, range) * 1000));
    },
    'esp_err_t esp_adc_cal_check_efuse(int what)': () => OK,
  },
  constants: { ESP_ADC_CAL_VAL_EFUSE_VREF: 0, ESP_ADC_CAL_VAL_EFUSE_TP: 1, ESP_ADC_CAL_VAL_DEFAULT_VREF: 2, ESP_ADC_CAL_VAL_EFUSE_TP_FIT: 3 },
  code: 'typedef int esp_adc_cal_value_t; struct esp_adc_cal_characteristics_t { adc_unit_t adc_num; adc_atten_t atten; adc_bits_width_t bit_width; uint32_t coeff_a; uint32_t coeff_b; uint32_t vref; };',
  needs: ['driver/adc.h'],
};

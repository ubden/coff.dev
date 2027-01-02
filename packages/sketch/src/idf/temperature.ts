import type { Functions, Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { bell } from './beats.ts';
import { clockNames, only } from './chips.ts';
import { ERRORS, fields, handle, held, isChip, log, perChip, refuse } from './help.ts';
import { driverOf } from './old.ts';

/** driver/temperature_sensor.h: the thermometer inside of the chip. It feels the chip, not the room. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE } = ERRORS;
const TAG = 'temperature_sensor';
/** °C in the bytes that go over the cable. */
const C = '\u00c2\u00b0C';
/** Lowest and highest temperature of each range and its largest error, from temperature_sensor_periph.c. The best one comes first. */
const RANGES = [[-10, 80, 1], [20, 100, 2], [-30, 50, 2], [50, 125, 3], [-40, 20, 3]] as const;
/** How warm a chip is that works without the radio, about. */
const WARM = 40;
/** Whole degrees, as the sensor counts them. The calibration of each chip adds a part of a degree. */
function celsius(m: Machine): number {
  m.time += 50;
  m.world.note('chip celsius', `Bu sıcaklık çipin içindeki sıcaklıktır, odanınki değil. Coff'ta hep yaklaşık ${WARM} °C gösterir.`, `This is the temperature inside of the chip, not in the room. In Coff it always shows about ${WARM} °C.`);
  return WARM + Math.round(2 * (m.world.chance() - 0.5)) + 0.4;
}

class Sensor {
  on = false;
  /** Above the first and below the second of these it calls the program. */
  limits: readonly [number, number] | undefined;
  call: readonly [fn: unknown, context: unknown] | undefined;
  self: unknown;
}
/** Looks once whether the chip is beyond the limits of the program. It stays as warm as it is, so that says it all. */
function guard(m: Machine, s: Sensor): void {
  const fn = s.call?.[0];
  if (!s.on || !s.limits || !(fn instanceof FnRef)) return;
  const kind = WARM > s.limits[0] ? 0 : WARM < s.limits[1] ? 1 : undefined;
  if (kind === undefined) return m.world.note('chip limits', `Coff'ta çip hep yaklaşık ${WARM} °C kalır, bu yüzden sınırlar aşılmaz ve on_threshold çağrılmaz. Denemek için .high_threshold değerini ${WARM} altına indir.`, `In Coff the chip always stays at about ${WARM} °C, so the limits are not passed and on_threshold is not called. To try it, set .high_threshold below ${WARM}.`);
  bell(m).at(() => m.serve(fn, [s.self, new Ref([[WARM, kind]], 0), s.call![1]], () => undefined), m.time + 1000);
}
/** Only the newer chips can watch a limit by themselves. */
const watches = (m: Machine): void => {
  if (!isChip(m, 'esp32c6', 'esp32h2')) m.stop('Bu çipin sıcaklık sensörü sınırları kendisi izleyemez. Sıcaklığı temperature_sensor_get_celsius(…) ile aralıklarla oku ve programda karşılaştır.', 'The temperature sensor of this chip cannot watch limits by itself. Read the temperature with temperature_sensor_get_celsius(…) from time to time and compare it in the program.');
};
const one = perChip<{ now: Sensor | undefined }>(() => ({ now: undefined }));
const sensor = (m: Machine, h: unknown): Sensor => held(m, h, Sensor, 'temperature_sensor_install');
const turn = (name: string, lines: readonly [number, number], needs: boolean, words: string, what: (m: Machine, s: Sensor) => void) => (m: Machine, h: unknown): number => {
  if (!h) return refuse(m, TAG, `${name}(${lines[0]})`, 'Has not been installed', STATE);
  const s = sensor(m, h);
  if (s.on !== needs) return refuse(m, TAG, `${name}(${lines[1]})`, words, STATE);
  what(m, s);
  return OK;
};
const LACKS = only('heat', 'kullanılabilen bir iç sıcaklık sensörü yok. Oda sıcaklığı için DS18B20, DHT22 ya da BME280 gibi bir sensör bağla.', 'has no temperature sensor inside that a program can use. Connect a sensor such as a DS18B20, a DHT22 or a BME280 for the temperature of the room.');

const CALLS: Functions = {
  'esp_err_t temperature_sensor_install(const temperature_sensor_config_t* config, temperature_sensor_handle_t* to)': (m: Machine, config: Ref, to: Ref) => {
    driverOf(m, 'temperature', false);
    if (!config || !to) return refuse(m, TAG, 'temperature_sensor_install(126)', 'Invalid argument', WRONG);
    if (one(m).now) return refuse(m, TAG, 'temperature_sensor_install(127)', 'Already installed', STATE, 'Çipte bir tek sıcaklık sensörü var.', 'The chip has one temperature sensor only.');
    const [least, most] = fields(config) as [number, number];
    const range = RANGES.find(([low, high]) => least >= low && most <= high);
    if (!range) {
      log(m, 1, TAG, 'temperature_sensor_choose_best_range(73): Out of testing range');
      return refuse(m, TAG, 'temperature_sensor_install(163)', 'Cannot select the correct range', WRONG, 'Bu aralık sensörün hiçbir aralığına sığmıyor. Örneğin -10 ile 80 arası olur.', 'No range of the sensor holds these numbers. -10 to 80 works, for example.');
    }
    log(m, 3, TAG, `Range [${range[0]}${C} ~ ${range[1]}${C}], error < ${range[2]}${C}`);
    const s = (one(m).now = new Sensor());
    to.at[to.i] = s.self = handle(s);
    return OK;
  },
  'esp_err_t temperature_sensor_uninstall(temperature_sensor_handle_t sensor)': turn('temperature_sensor_uninstall', [182, 183], false, 'tsens not in init state', (m) => void (one(m).now = undefined)),
  'esp_err_t temperature_sensor_enable(temperature_sensor_handle_t sensor)': turn('temperature_sensor_enable', [233, 234], false, 'tsens not in init state', (m, s) => {
    s.on = true;
    guard(m, s);
  }),
  'esp_err_t temperature_sensor_disable(temperature_sensor_handle_t sensor)': turn('temperature_sensor_disable', [257, 258], true, 'tsens not in enable state', (_m, s) => void (s.on = false)),
  'esp_err_t temperature_sensor_get_celsius(temperature_sensor_handle_t sensor, float* to)': (m: Machine, h: unknown, to: Ref) => {
    if (!h) return refuse(m, TAG, 'temperature_sensor_get_celsius(295)', 'Has not been installed', WRONG);
    if (!to) return refuse(m, TAG, 'temperature_sensor_get_celsius(296)', 'Celsius points to nothing', WRONG);
    if (!sensor(m, h).on) return refuse(m, TAG, 'temperature_sensor_get_celsius(297)', 'tsens not enabled yet', STATE, 'Önce temperature_sensor_enable(…) yaz.', 'Write temperature_sensor_enable(…) first.');
    to.at[to.i] = celsius(m);
    return OK;
  },
  'esp_err_t temperature_sensor_set_absolute_threshold(temperature_sensor_handle_t sensor, const temperature_sensor_abs_threshold_config_t* config)': (m: Machine, h: unknown, config: Ref) => {
    watches(m);
    const s = sensor(m, h);
    s.limits = fields(config) as [number, number];
    guard(m, s);
    return OK;
  },
  'esp_err_t temperature_sensor_set_delta_threshold(temperature_sensor_handle_t sensor, const temperature_sensor_delta_threshold_config_t* config)': (m: Machine) => {
    watches(m);
    m.world.note('chip delta', `Coff'ta çip hep yaklaşık ${WARM} °C kalır. Sıcaklık hızlı değişmediği için on_threshold çağrılmaz.`, `In Coff the chip always stays at about ${WARM} °C. Its temperature does not change quickly, so on_threshold is not called.`);
    return OK;
  },
  'esp_err_t temperature_sensor_register_callbacks(temperature_sensor_handle_t sensor, const temperature_sensor_event_callbacks_t* calls, void* context)': (m: Machine, h: unknown, calls: Ref, context: unknown) => {
    watches(m);
    const s = sensor(m, h);
    if (s.on) return refuse(m, TAG, 'temperature_sensor_register_callbacks(358)', 'temperature sensor is not in init state', STATE, 'Bunu temperature_sensor_enable(…) satırından önce yaz.', 'Write this before temperature_sensor_enable(…).');
    s.call = [fields(calls)[0], context];
    return OK;
  },
};
export const TEMPERATURE: Library = {
  functions: CALLS,
  constants: { ...clockNames('TEMPERATURE_SENSOR'), TEMPERATURE_VAL_HIGHER_THAN_HIGH_THRESHOLD: 0, TEMPERATURE_VAL_LOWER_THAN_LOW_THRESHOLD: 1 },
  code: `typedef int temperature_sensor_clk_src_t; struct temperature_sensor_obj_t { int id; }; typedef temperature_sensor_obj_t *temperature_sensor_handle_t; struct temperature_sensor_flags_ { uint32_t allow_pd : 1; };
struct temperature_sensor_config_t { int range_min; int range_max; temperature_sensor_clk_src_t clk_src; temperature_sensor_flags_ flags; };
typedef int temperature_val_intr_condition_t; struct temperature_sensor_threshold_event_data_t { int celsius_value; temperature_val_intr_condition_t intr_condition; };
typedef bool (*temperature_thres_cb_t)(temperature_sensor_handle_t tsens, const temperature_sensor_threshold_event_data_t *edata, void *user_data);
struct temperature_sensor_event_callbacks_t { temperature_thres_cb_t on_threshold; };
struct temperature_sensor_abs_threshold_config_t { float high_threshold; float low_threshold; }; struct temperature_sensor_delta_threshold_config_t { float increase_delta; float decrease_delta; };`,
  needs: ['esp_err.h'],
  lacks: LACKS,
};

/** driver/temp_sensor.h: the same before ESP-IDF 5. */
const [OFF, READY, RUNS] = [0, 1, 2];
const before = perChip(() => ({ state: OFF, range: 2, split: 6 }));
const FIRST = [[50, 125, 3], [20, 100, 2], [-10, 80, 1], [-30, 50, 2], [-40, 20, 3]] as const;
const read = (m: Machine, to: Ref, value: () => number): number => {
  driverOf(m, 'temperature', true);
  if (before(m).state !== RUNS) return refuse(m, 'tsens', '', 'Has not been started', STATE, 'Önce temp_sensor_start() yaz.', 'Write temp_sensor_start() first.');
  to.at[to.i] = value();
  return OK;
};
export const OLD_TEMPERATURE: Library = {
  functions: {
    'esp_err_t temp_sensor_set_config(temp_sensor_config_t config)': (m: Machine, [range, split]: [number, number]) => {
      driverOf(m, 'temperature', true);
      const s = before(m);
      const runs = s.state === RUNS;
      if (runs) log(m, 1, 'tsens', "Do not configure the temp sensor when it's running!");
      const [low, high, error] = FIRST[range] ?? FIRST[2];
      log(m, 3, 'tsens', `Config range [${low}${C} ~ ${high}${C}], error < ${error}${C}`);
      Object.assign(s, { range, split, state: READY });
      return runs ? STATE : OK;
    },
    'esp_err_t temp_sensor_get_config(temp_sensor_config_t* to)': (m: Machine, to: Ref) => {
      const s = before(m);
      to.at[to.i] = [s.range, s.split];
      return OK;
    },
    'esp_err_t temp_sensor_start()': (m: Machine) => {
      driverOf(m, 'temperature', true);
      const s = before(m);
      const ready = s.state === READY;
      if (!ready) log(m, 1, 'tsens', 'Is already running or not be configured');
      s.state = RUNS;
      return ready ? OK : STATE;
    },
    'esp_err_t temp_sensor_stop()': (m: Machine) => ((before(m).state = READY), OK),
    'esp_err_t temp_sensor_read_raw(uint32_t* to)': (m: Machine, to: Ref) => read(m, to, () => Math.round((celsius(m) + 20.52) / 0.4386)),
    'esp_err_t temp_sensor_read_celsius(float* to)': (m: Machine, to: Ref) => read(m, to, () => celsius(m)),
  },
  constants: { TSENS_DAC_L0: 0, TSENS_DAC_L1: 1, TSENS_DAC_L2: 2, TSENS_DAC_L3: 3, TSENS_DAC_L4: 4, TSENS_DAC_MAX: 5, TSENS_DAC_DEFAULT: 2 },
  code: 'typedef int temp_sensor_dac_offset_t; struct temp_sensor_config_t { temp_sensor_dac_offset_t dac_offset; uint8_t clk_div; };',
  needs: ['esp_err.h'],
  lacks: LACKS,
};

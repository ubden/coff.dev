import { beside, type Worker } from '../beside.ts';
import { measure, mode, radioHas } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import { bytesInto, typed } from '../libraries/radio-bytes.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import type { Type } from '../types.ts';
import { channelsOf, noChannel, topOf } from './adc.ts';
import { bell } from './beats.ts';
import { ERRORS, fields, handle, held, isChip, log, patient, perChip, refuse } from './help.ts';
import { appOf } from './mode.ts';
import { ADC_LIMITS, CHIPS } from './soc.ts';

/** esp_adc/adc_continuous.h: the converter measures by itself at an even pace and puts the numbers into the memory. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_TIMEOUT: LATE, ESP_ERR_NOT_FOUND: MISSING } = ERRORS;
const TAG = 'adc_continuous';
const BYTE: Type = { k: 'num', name: 'uint8_t', size: 1, signed: false };
const BYTES: Type = { k: 'ptr', to: BYTE };

interface Look {
  readonly range: number;
  readonly channel: number;
  readonly unit: number;
  readonly bits: number;
  readonly pin: number;
}
class Sampler implements Worker {
  private readonly m: Machine;
  /** Bytes that wait for the program at most, and of one frame. */
  private readonly room: number;
  readonly frame: number;
  private readonly flush: boolean;
  /** Bytes of one result. */
  private readonly wide: number;
  pattern: Look[] = [];
  period = 0;
  second = false;
  running = false;
  calls: unknown[] = [];
  context: unknown = 0;
  self: unknown;
  /** Results that the program has not read yet, as bytes. */
  pool: number[] = [];
  private now: number[] = [];
  private from = 0;
  private count = 0;
  private k = 0;
  /** What the pins had in the last moment in which something could have changed. */
  private readonly volts = new Map<number, number | undefined>();
  private looks = -1;
  constructor(m: Machine, room: number, frame: number, flush: boolean) {
    [this.m, this.room, this.frame, this.flush] = [m, room, frame, flush];
    this.wide = CHIPS[m.world.chip.model.replace('-', '')]!.result || 4;
    beside(m.world).add(this);
  }
  get next(): number {
    // A full frame has to be taken away first. The program may come late for it, when it did something long.
    return this.running && this.pattern.length && this.now.length < this.frame / this.wide ? this.from + this.count * this.period : Infinity;
  }
  go(until: number): void {
    const { m } = this;
    const aside = beside(m.world);
    const most = this.frame / this.wide;
    for (let time = this.next; time < until && this.now.length < most; time = this.next) {
      if (time >= aside.calm) aside.look(time);
      if (aside.looks !== this.looks) {
        this.looks = aside.looks;
        this.volts.clear();
      }
      const look = this.pattern[this.k]!;
      this.k = (this.k + 1) % this.pattern.length;
      let v = this.volts.get(look.pin);
      if (v === undefined) this.volts.set(look.pin, (v = m.world.volts(look.pin)));
      const raw = measure(m, v, topOf(m, look.range), 2 ** look.bits);
      const { channel, unit } = look;
      this.now.push(this.wide === 2 ? (this.second ? (raw >> 1) | (channel << 11) | (unit << 15) : raw | (channel << 12)) : raw | (channel << 13) | (unit << (isChip(m, 'esp32c3') ? 16 : 17)));
      this.count++;
    }
  }
  private readonly done = (): void => {
    const { m } = this;
    beside(m.world).run(m.time + 1e-3);
    const bytes = this.now.flatMap((n) => (this.wide === 2 ? [n & 255, n >> 8] : [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24]));
    this.now = [];
    this.wind();
    const fits = this.pool.length + bytes.length <= this.room;
    if (fits) this.pool.push(...bytes);
    if (this.calls[0] instanceof FnRef) m.serve(this.calls[0], [this.self, new Ref([[typed(m, BYTE, bytes), bytes.length]], 0), this.context], () => undefined);
    if (fits) return;
    if (this.flush) this.pool = bytes.length <= this.room ? bytes : [];
    else m.world.note('adc pool', 'ADC ölçümleri programın okuduğundan hızlı geliyor: bellek doldu, yeni ölçümler atılıyor. adc_continuous_read(…) komutunu daha sık çağır ya da max_store_buf_size değerini büyüt.', 'The ADC measures faster than the program reads: the memory is full and new results are lost. Call adc_continuous_read(…) more often, or make max_store_buf_size larger.');
    if (this.calls[1] instanceof FnRef) m.serve(this.calls[1], [this.self, new Ref([[0, 0]], 0), this.context], () => undefined);
  };
  /** The end of the frame that is on its way. */
  private wind(): void {
    bell(this.m).at(this.done, this.running && this.pattern.length ? this.from + (this.count - this.now.length + this.frame / this.wide - 1) * this.period : Infinity);
  }
  run(on: boolean): void {
    this.running = on;
    [this.from, this.count, this.k, this.now] = [this.m.time + this.period, 0, 0, []];
    this.volts.clear();
    this.wind();
  }
  drop(): void {
    this.run(false);
    beside(this.m.world).drop(this);
  }
}
const one = perChip<{ now: Sampler | undefined }>(() => ({ now: undefined }));
const limits = (m: Machine): readonly [pattern: number, slowest: number, fastest: number] => ADC_LIMITS[m.world.chip.model.replace('-', '')] ?? ADC_LIMITS['esp32c3']!;

const act = (name: string, line: number, needs: boolean, what: (m: Machine, s: Sampler, ...values: never[]) => number | void) => (m: Machine, h: unknown, ...values: unknown[]): number => {
  if (!h) return refuse(m, TAG, `${name}(${line})`, "The driver isn't initialised", STATE);
  const s = held(m, h, Sampler, 'adc_continuous_new_handle');
  if (s.running !== needs) return refuse(m, TAG, `${name}(${line + 1})`, needs ? 'The driver is already stopped' : name.endsWith('deinit') ? 'The driver is still running' : "ADC continuous mode isn't in the init state, it's started already", STATE, needs ? 'Önce adc_continuous_start(…) yaz.' : 'Önce adc_continuous_stop(…) yaz.', needs ? 'Write adc_continuous_start(…) first.' : 'Write adc_continuous_stop(…) first.');
  return what(m, s, ...(values as never[])) ?? OK;
};
const H = 'adc_continuous_handle_t handle';

const CALLS: Functions = {
  'esp_err_t adc_continuous_new_handle(const adc_continuous_handle_cfg_t* config, adc_continuous_handle_t* to)': (m: Machine, config: Ref, to: Ref) => {
    const [room, frame, [flush]] = fields<[number, number, number[]]>(config);
    if (!frame || frame % 4) return refuse(m, TAG, 'adc_continuous_new_handle(167)', 'conv_frame_size should be in multiples of `SOC_ADC_DIGI_DATA_BYTES_PER_CONV`', WRONG);
    if (one(m).now) return m.world.note('adc twice', 'adc_continuous_new_handle(…) ikinci kez yazılmış: çipte bu donanımdan bir tane var. Birçok kanalı tek bir tutamaçla ölç.', 'adc_continuous_new_handle(…) is there twice: the chip has this part only once. Measure several channels with one handle.'), MISSING;
    const s = new Sampler(m, room, frame, !!flush);
    one(m).now = s;
    to.at[to.i] = s.self = handle(s);
    return OK;
  },
  [`esp_err_t adc_continuous_config(${H}, const adc_continuous_config_t* config)`]: act('adc_continuous_config', 446, false, (m, s, config: Ref) => {
    const where = (line: number): string => `adc_continuous_config(${line})`;
    const [count, list, hertz, units, format] = fields<[number, Ref, number, number, number]>(config);
    const [most, slow, fast] = limits(m);
    if (count > most) return refuse(m, TAG, where(450), `Max pattern num is ${most}`, WRONG);
    const looks: Look[] = [];
    for (let i = 0; i < count; i++) {
      const [range = 0, channel = 0, unit = 0, bits = 0] = list.at[list.i + i] as number[];
      if (bits < (isChip(m, 'esp32') ? 9 : 12) || bits > 12) return refuse(m, TAG, where(452), 'ADC bitwidth not supported', WRONG, '.bit_width = SOC_ADC_DIGI_MAX_BITWIDTH yaz.', 'Write .bit_width = SOC_ADC_DIGI_MAX_BITWIDTH.');
      if (unit && !isChip(m, 'esp32s2')) {
        if (isChip(m, 'esp32c3', 'esp32s3')) log(m, 1, TAG, 'ADC2 continuous mode is no longer supported, please use ADC1. Search for errata on espressif website for more details. You can enable CONFIG_ADC_CONTINUOUS_FORCE_USE_ADC2_ON_C3_S3 to force use ADC2');
        return refuse(m, TAG, where(468), 'Only support using ADC1 DMA mode', WRONG, 'Sensörü ADC1 biriminin bir pinine bağla.', 'Wire the sensor to a pin of ADC1.');
      }
      const pin = channelsOf(m)[unit]?.[channel];
      if (pin === undefined) return noChannel(m, unit, channel);
      looks.push({ range, channel, unit, bits, pin });
    }
    if (hertz < slow || hertz > fast) return refuse(m, TAG, where(472), 'ADC sampling frequency out of range', WRONG, `Bu çip saniyede ${slow} ile ${fast} arası ölçüm yapabilir.`, `This chip can measure ${slow} to ${fast} times in a second.`);
    const type = isChip(m, 'esp32') || (isChip(m, 'esp32s2') && units < 3) ? 0 : 1;
    if (format !== type) return refuse(m, TAG, where(type ? 483 : 475), `Please use type${type + 1}`, WRONG, `.format = ADC_DIGI_OUTPUT_FORMAT_TYPE${type + 1} yaz.`, `Write .format = ADC_DIGI_OUTPUT_FORMAT_TYPE${type + 1}.`);
    [s.pattern, s.period, s.second] = [looks, 1e6 / hertz, !!type];
    for (const { pin } of looks) {
      mode(m, pin, 'in');
      radioHas(m, pin);
    }
    return OK;
  }),
  [`esp_err_t adc_continuous_register_event_callbacks(${H}, const adc_continuous_evt_cbs_t* calls, void* context)`]: (m: Machine, h: unknown, calls: Ref, context: unknown) => {
    if (!h || !calls) return refuse(m, TAG, 'adc_continuous_register_event_callbacks(538)', 'invalid argument', WRONG);
    const s = held(m, h, Sampler, 'adc_continuous_new_handle');
    if (s.running) return refuse(m, TAG, 'adc_continuous_register_event_callbacks(539)', "ADC continuous mode isn't in the init state, it's started already", STATE);
    [s.calls, s.context] = [[...fields<unknown[]>(calls)], context];
    return OK;
  },
  [`esp_err_t adc_continuous_start(${H})`]: act('adc_continuous_start', 257, false, (m, s) => {
    if (!s.pattern.length) m.world.note('adc pattern', 'adc_continuous_start(…) çağrıldı ama hangi kanalların ölçüleceği belli değil: önce adc_continuous_config(…) yaz.', 'adc_continuous_start(…) was called, but nobody said which channels to measure: write adc_continuous_config(…) first.');
    s.run(true);
  }),
  [`esp_err_t adc_continuous_stop(${H})`]: act('adc_continuous_stop', 349, true, (_m, s) => s.run(false)),
  [`esp_err_t adc_continuous_read(${H}, uint8_t* to, uint32_t most, uint32_t* length, uint32_t ms)`]: act('adc_continuous_read', 384, true, (m, s, to: Ref, most: number, length: Ref, ms: number) =>
    patient(
      m,
      // Less than one tick is no wait at all, as on the real chip.
      ms === 0xffffffff ? ms : Math.floor((ms * (appOf(m)?.hertz ?? 1000)) / 1000),
      () => {
        if (!s.pool.length) return undefined;
        const bytes = s.pool.splice(0, most);
        bytesInto(m, to, BYTES, bytes);
        length.at[length.i] = bytes.length;
        return OK;
      },
      () => {
        length.at[length.i] = 0;
        return LATE;
      },
    )),
  [`esp_err_t adc_continuous_flush_pool(${H})`]: act('adc_continuous_flush_pool', 559, false, (_m, s) => void (s.pool = [])),
  [`esp_err_t adc_continuous_deinit(${H})`]: act('adc_continuous_deinit', 415, false, (m, s) => {
    s.drop();
    one(m).now = undefined;
  }),
  'esp_err_t adc_continuous_io_to_channel(int pin, int* unit, int* channel)': (m: Machine, pin: number, unit: Ref, channel: Ref) => {
    const n = channelsOf(m).findIndex((pins) => pins.includes(pin));
    if (n < 0) return MISSING;
    unit.at[unit.i] = n;
    channel.at[channel.i] = channelsOf(m)[n]!.indexOf(pin);
    return OK;
  },
  'esp_err_t adc_continuous_channel_to_io(int unit, int channel, int* pin)': (m: Machine, unit: number, channel: number, to: Ref) => {
    const pin = channelsOf(m)[unit]?.[channel];
    if (pin === undefined) return WRONG;
    to.at[to.i] = pin;
    return OK;
  },
};

export const SAMPLES: Library = {
  functions: CALLS,
  constants: { ADC_MAX_DELAY: 0xffffffff, ADC_CONV_SINGLE_UNIT_1: 1, ADC_CONV_SINGLE_UNIT_2: 2, ADC_CONV_BOTH_UNIT: 3, ADC_CONV_ALTER_UNIT: 7, ADC_DIGI_OUTPUT_FORMAT_TYPE1: 0, ADC_DIGI_OUTPUT_FORMAT_TYPE2: 1 },
  code: `typedef int adc_digi_convert_mode_t; typedef int adc_digi_output_format_t;
struct adc_continuous_ctx_t { int id; }; typedef adc_continuous_ctx_t *adc_continuous_handle_t;
struct adc_continuous_flags_ { uint32_t flush_pool : 1; };
struct adc_continuous_handle_cfg_t { uint32_t max_store_buf_size; uint32_t conv_frame_size; adc_continuous_flags_ flags; };
struct adc_digi_pattern_config_t { uint8_t atten; uint8_t channel; uint8_t unit; uint8_t bit_width; };
struct adc_continuous_config_t { uint32_t pattern_num; adc_digi_pattern_config_t *adc_pattern; uint32_t sample_freq_hz; adc_digi_convert_mode_t conv_mode; adc_digi_output_format_t format; };
struct adc_continuous_evt_data_t { uint8_t *conv_frame_buffer; uint32_t size; };
typedef bool (*adc_continuous_callback_t)(adc_continuous_handle_t handle, const adc_continuous_evt_data_t *edata, void *user_data);
struct adc_continuous_evt_cbs_t { adc_continuous_callback_t on_conv_done; adc_continuous_callback_t on_pool_ovf; };
#if CONFIG_IDF_TARGET_ESP32 || CONFIG_IDF_TARGET_ESP32S2
struct adc_digi_type1_ { uint16_t data : 12; uint16_t channel : 4; };
struct adc_digi_type2_ { uint16_t data : 11; uint16_t channel : 4; uint16_t unit : 1; };
struct adc_digi_output_data_t { union { adc_digi_type1_ type1; adc_digi_type2_ type2; uint16_t val; }; };
#elif CONFIG_IDF_TARGET_ESP32C3
struct adc_digi_type2_ { uint32_t data : 12; uint32_t reserved12 : 1; uint32_t channel : 3; uint32_t unit : 1; uint32_t reserved17_31 : 15; };
struct adc_digi_output_data_t { union { adc_digi_type2_ type2; uint32_t val; }; };
#else
struct adc_digi_type2_ { uint32_t data : 12; uint32_t reserved12 : 1; uint32_t channel : 4; uint32_t unit : 1; uint32_t reserved18_31 : 14; };
struct adc_digi_output_data_t { union { adc_digi_type2_ type2; uint32_t val; }; };
#endif`,
  needs: ['esp_err.h', 'esp_adc/adc_oneshot.h'],
};

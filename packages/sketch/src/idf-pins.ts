import type { PinUse } from '@coff/project';
import { PADS } from './esp.ts';
import { CHANNELS } from './idf/adc.ts';

/** Where a program for ESP-IDF names its pins: in the fields of structs, in calls, as bits of a mask, and as channels of the ADC, the DAC and the touch pins. */

/** What a number there counts. */
export type Kind = 'gpio' | 'adc1' | 'adc2' | 'dac' | 'touch';
type Span = [from: number, to: number];
/** One place that takes a pin: the word it belongs to, the value between its tokens, and what is done there. */
export interface IdfPin {
  i: number;
  by: string;
  value?: string;
  arg: Span;
  how: PinUse;
  kind: Kind;
  mode?: number;
  /** It is an address on the I2C bus and no pin. */
  address?: true;
}
/** The program in tokens, as `move.ts` has read it. */
interface Tokens {
  code: string;
  tokens: readonly { t: string; k: string; at: number }[];
  is(i: number, text: string): boolean;
  closes(i: number): number;
  split(a: number, b: number): Span[];
  bracket(i: number): number | undefined;
  endOf(i: number): number;
}

const IN: PinUse = {};
const OUT: PinUse = { drives: true };
const PWM: PinUse = { drives: true, pulses: true };
const WAKES: PinUse = { wakes: true };
const HOW: Record<string, PinUse> = { '>': OUT, '<': IN, '~': PWM, '!': WAKES };

/** The fields that hold a pin, for each struct. `>` the chip sends, `<` it listens, `~` it sends pulses. */
const FIELDS = new Map(
  `spi_bus_config_t mosi_io_num> miso_io_num< sclk_io_num> quadwp_io_num> quadhd_io_num> data0_io_num> data1_io_num>
spi_device_interface_config_t spics_io_num>
spi_slave_interface_config_t spics_io_num<
sdspi_device_config_t gpio_cs> gpio_cd<
sdmmc_slot_config_t clk> cmd> d0> d1> d2> d3> cd<
esp_lcd_panel_io_spi_config_t cs_gpio_num> dc_gpio_num>
esp_lcd_panel_dev_config_t reset_gpio_num>
i2c_master_bus_config_t sda_io_num> scl_io_num>
i2c_slave_config_t sda_io_num> scl_io_num>
i2c_config_t sda_io_num> scl_io_num>
ledc_channel_config_t gpio_num~
pcnt_chan_config_t edge_gpio_num< level_gpio_num<
pcnt_config_t pulse_gpio_num< ctrl_gpio_num<
mcpwm_generator_config_t gen_gpio_num~
mcpwm_capture_channel_config_t gpio_num<
mcpwm_gpio_fault_config_t gpio_num<
mcpwm_gpio_sync_src_config_t gpio_num<
mcpwm_pin_config_t mcpwm0a_out_num~ mcpwm0b_out_num~ mcpwm1a_out_num~ mcpwm1b_out_num~ mcpwm2a_out_num~ mcpwm2b_out_num~
rmt_tx_channel_config_t gpio_num>
rmt_rx_channel_config_t gpio_num<
rmt_config_t gpio_num>
led_strip_config_t strip_gpio_num>
i2s_std_gpio_config_t mclk> bclk> ws> dout> din<
i2s_pdm_rx_gpio_config_t clk> din<
i2s_pdm_tx_gpio_config_t clk> dout>
i2s_pin_config_t bck_io_num> ws_io_num> data_out_num> data_in_num<
button_gpio_config_t gpio_num<
knob_config_t gpio_encoder_a< gpio_encoder_b<
servo_config_t gpio_num~ servo_pin~
sdm_config_t gpio_num~
dedic_gpio_bundle_config_t gpio_array>`.split('\n').map((row) => {
    const [name, ...fields] = row.split(' ') as [string, ...string[]];
    return [name, new Map(fields.map((f) => [f.slice(0, -1), HOW[f.at(-1)!]!]))];
  }),
);
/** Structs with such a struct inside. */
const INSIDE: Record<string, string> = { i2s_std_config_t: 'i2s_std_gpio_config_t', i2s_pdm_rx_config_t: 'i2s_pdm_rx_gpio_config_t', i2s_pdm_tx_config_t: 'i2s_pdm_tx_gpio_config_t', button_config_t: 'button_gpio_config_t' };
/** Fields that only one struct has tell by themselves which one it is. */
const ALONE = new Map<string, string>();
for (const [name, fields] of FIELDS) for (const f of fields.keys()) ALONE.set(f, ALONE.has(f) ? '' : name);
const ADDRESS: Record<string, string> = { device_address: 'i2c_device_config_t', dev_addr: 'esp_lcd_panel_io_i2c_config_t' };

/** Values of calls that are pins: which one, and what the library calls it. */
const CALLS = new Map<string, [k: number, value: string, how: PinUse][]>(
  `gpio_set_level 0>
gpio_get_level 0<
gpio_set_direction 0>
gpio_reset_pin 0<
gpio_set_pull_mode 0<
gpio_pullup_en 0<
gpio_pullup_dis 0<
gpio_pulldown_en 0<
gpio_pulldown_dis 0<
gpio_set_intr_type 0!
gpio_intr_enable 0!
gpio_intr_disable 0!
gpio_isr_handler_add 0!
gpio_isr_handler_remove 0!
gpio_wakeup_enable 0!
gpio_hold_en 0<
gpio_hold_dis 0<
gpio_set_drive_capability 0>
rtc_gpio_init 0<
rtc_gpio_deinit 0<
rtc_gpio_set_direction 0>
rtc_gpio_set_level 0>
rtc_gpio_get_level 0<
rtc_gpio_pullup_en 0<
rtc_gpio_pullup_dis 0<
rtc_gpio_pulldown_en 0<
rtc_gpio_pulldown_dis 0<
rtc_gpio_hold_en 0<
rtc_gpio_hold_dis 0<
esp_sleep_enable_ext0_wakeup 0!
uart_set_pin 1tx> 2rx< 3rts> 4cts<
ledc_set_pin 0~
mcpwm_gpio_init 2~
rmt_set_gpio 2>
RMT_DEFAULT_CONFIG_TX 0>
RMT_DEFAULT_CONFIG_RX 0<
pcnt_set_pin 2< 3<`.split('\n').map((row) => {
    const [name, ...args] = row.split(' ') as [string, ...string[]];
    return [name, args.map((a) => [Number(a[0]), a.slice(1, -1), HOW[a.at(-1)!]!])];
  }),
);
/** Calls that take a mask with one bit for each pin. */
const MASKS = /^(?:esp_sleep_enable_ext1_wakeup(?:_io)?|esp_deep_sleep_enable_gpio_wakeup)$/;
const TOUCHES: Record<string, number> = { touch_sensor_new_channel: 1, touch_pad_config: 0, touch_pad_read: 0, touch_pad_read_filtered: 0, touch_pad_read_raw_data: 0, touch_pad_set_thresh: 0, touch_pad_sleep_channel_enable: 0 };
/** Calls that take a channel of the ADC: which value it is. */
const MEASURES: Record<string, number> = { adc_oneshot_config_channel: 1, adc_oneshot_read: 1, adc_oneshot_get_calibrated_result: 2, adc1_config_channel_atten: 0, adc1_get_raw: 0, adc2_config_channel_atten: 0, adc2_get_raw: 0 };
const CHANNEL = /^(?:ADC([12]?)_CHANNEL_|(DAC)_CHAN(?:NEL)?_|(TOUCH)_PAD_NUM)\d+$/;

/** The number behind a name of ESP-IDF: GPIO_NUM_18, ADC_CHANNEL_6, TOUCH_PAD_NUM4. */
export function idfNumber(name: string): number | undefined {
  const m = /^(GPIO_NUM_|ADC[12]?_CHANNEL_|TOUCH_PAD_NUM|DAC_CHAN_|DAC_CHANNEL_)(\d+)$/.exec(name);
  return m ? Number(m[2]) - Number(m[1] === 'DAC_CHANNEL_') : undefined;
}
const listOf = (model: string, kind: Kind): readonly number[] =>
  kind === 'dac' ? { esp32: [25, 26], 'esp32-s2': [17, 18] }[model] ?? [] : kind === 'touch' ? (model === 'esp32' ? PADS : /^esp32-s[23]$/.test(model) ? [-1, ...Array.from({ length: 14 }, (_, i) => i + 1)] : []) : CHANNELS[model]?.[kind === 'adc2' ? 1 : 0] ?? [];
/** The pin that a channel of this chip belongs to. */
export function idfPin(model: string, kind: Kind, n: number): number | undefined {
  if (kind === 'gpio') return n;
  const pin = listOf(model, kind)[n];
  return pin === undefined || pin < 0 ? undefined : pin;
}
/** How a program for this chip writes a pin, in the manner of what stands there now. Undefined: no channel leads to it. */
export function idfWord(model: string, kind: Kind, pin: number, now = ''): string | undefined {
  if (kind === 'gpio') return /^\d+$/.test(now) ? String(pin) : `GPIO_NUM_${pin}`;
  const n = listOf(model, kind).indexOf(pin);
  if (n < 0) return undefined;
  const name = /^(ADC[12]?_CHANNEL_|TOUCH_PAD_NUM|DAC_CHAN_|DAC_CHANNEL_)/.exec(now)?.[1] ?? (kind === 'dac' ? 'DAC_CHAN_' : kind === 'touch' ? '' : 'ADC_CHANNEL_');
  return `${name}${n + Number(name === 'DAC_CHANNEL_')}`;
}

/** Every place for a pin in a program that uses the drivers of ESP-IDF. */
export function* idfPins({ code, tokens, is, closes, split, bracket, endOf }: Tokens): Generator<IdfPin> {
  const word = (i: number): string => (tokens[i]?.k === 'name' ? tokens[i]!.t : '');
  /** The type in front of a name: `static const spi_bus_config_t buscfg`. */
  const typeOf = (name: string, before: number): string => {
    for (let i = before; i > 0; i--) {
      if (word(i) !== name) continue;
      let j = i - 1;
      while (is(j, '*')) j--;
      if (/_t$/.test(word(j)) && !is(j - 1, '.')) return word(j);
    }
    return '';
  };
  /** The struct that a field is filled in: between the brackets behind `=`, or as `config.field = …`. */
  const structOf = (i: number): string => {
    if (!is(i - 2, '{') && !is(i - 2, ',')) {
      let j = i - 2;
      for (;;) {
        if (is(j, ']')) j = closes(j) - 1;
        if (!is(j - 1, '.') && !is(j - 1, '->')) break;
        j -= 2;
      }
      return typeOf(word(j), j);
    }
    let o = bracket(i);
    while (o !== undefined && ((is(o - 1, '=') && is(o - 3, '.')) || is(o - 1, '{') || is(o - 1, ',') || (is(o - 1, '(') && is(o - 2, '=')))) o = bracket(o);
    if (o === undefined) return '';
    if (is(o - 1, ')')) return word(o - 2);
    let j = is(o - 1, '=') ? o - 2 : o - 1;
    while (is(j, ']')) j = closes(j) - 1;
    return typeOf(word(j), j);
  };
  /** The pins in a mask, also behind a name: `(1ULL << 4) | (1ULL << BUTTON)`. */
  const bits = function* ([a, b]: Span, deep = 0): Generator<Span> {
    if (b - a === 1 && word(a) && deep < 4) {
      const i = tokens.findIndex((x, j) => x.t === tokens[a]!.t && x.k === 'name' && is(j + 1, '='));
      if (i >= 0) yield* bits([i + 2, endOf(i + 2)], deep + 1);
      return;
    }
    for (let i = a; i < b; i++) {
      if (/^BIT(?:64)?$/.test(word(i)) && is(i + 1, '(')) yield [i + 2, closes(i + 1)];
      else if (is(i, '<<') && i + 1 < b) yield is(i + 1, '(') ? [i + 2, closes(i + 1)] : [i + 1, i + 2];
      else if (word(i) && !is(i + 1, '(') && !is(i - 1, '<<') && !(is(i - 1, '(') && is(i - 2, '<<'))) yield* bits([i, i + 1], deep + 1);
    }
  };
  /** The value behind a field. Somebody who is still writing may have left out the comma. */
  const value = (i: number): Span => {
    const end = endOf(i + 2);
    for (let j = i + 3; j < end; j++) if (is(j, '.') && /\n\s*$/.test(code.slice(0, tokens[j]!.at))) return [i + 2, j];
    return [i + 2, end];
  };
  /** The mode beside a mask, in the same brackets or before the next gpio_config(). */
  const modeBeside = (i: number): number | undefined => {
    const o = is(i - 2, '{') || is(i - 2, ',') ? bracket(i) : undefined;
    const call = (j: number): boolean => word(j) === 'gpio_config';
    const [from, to] = o !== undefined ? [o, closes(o)] : [tokens.findLastIndex((_, j) => j < i && call(j)) + 1, tokens.findIndex((_, j) => j > i && call(j))];
    const at = tokens.findIndex((x, j) => j > from && (to < 0 || j < to) && x.t === 'mode' && is(j - 1, '.') && is(j + 1, '='));
    return at < 0 ? undefined : at + 2;
  };
  const adc: Kind | undefined = !/\bADC_UNIT_2\b/.test(code) ? 'adc1' : /\bADC_UNIT_1\b/.test(code) ? undefined : 'adc2';

  for (let i = 0; i < tokens.length; i++) {
    const name = word(i);
    if (!name) continue;
    const channel = CHANNEL.exec(name);
    if (channel) {
      const kind: Kind | undefined = channel[2] ? 'dac' : channel[3] ? 'touch' : channel[1] ? `adc${channel[1] as '1' | '2'}` : adc;
      if (kind) yield { i, by: kind.replace(/\d$/, ''), arg: [i, i + 1], how: channel[2] ? OUT : channel[3] ? IN : { reads: true }, kind };
      continue;
    }
    if ((is(i - 1, '.') || is(i - 1, '->')) && is(i + 1, '=')) {
      if (name === 'pin_bit_mask') {
        const mode = modeBeside(i);
        for (const arg of bits(value(i))) yield { i, by: 'gpio_config', arg, how: mode !== undefined && !/OUTPUT/.test(word(mode)) ? IN : OUT, kind: 'gpio', ...(mode !== undefined && { mode }) };
      } else if (ADDRESS[name]) yield { i, by: ADDRESS[name], arg: value(i), how: IN, kind: 'gpio', address: true };
      else if (ALONE.has(name)) {
        const found = structOf(i);
        const by = FIELDS.has(INSIDE[found] ?? found) ? INSIDE[found] ?? found : ALONE.get(name)!;
        const how = FIELDS.get(by)?.get(name);
        if (how) yield { i, by, value: name, arg: value(i), how, kind: 'gpio' };
      }
      continue;
    }
    if (!is(i + 1, '(') || is(i - 1, '.') || word(i - 1)) continue;
    const args = split(i + 2, closes(i + 1));
    for (const [k, label, how] of CALLS.get(name) ?? []) {
      const arg = args[k];
      if (!arg) continue;
      const mode = /_set_direction$/.test(name) ? args[1]?.[0] : undefined;
      yield { i, by: name, arg, how: mode !== undefined && !/OUTPUT/.test(word(mode)) ? IN : how, kind: 'gpio', ...(label && { value: label }), ...(mode !== undefined && { mode }) };
    }
    if (MASKS.test(name) && args[0]) for (const arg of bits(args[0])) yield { i, by: name, arg, how: WAKES, kind: 'gpio' };
    const touch = args[TOUCHES[name] ?? -1];
    if (touch && !(touch[1] - touch[0] === 1 && CHANNEL.test(word(touch[0])))) yield { i, by: 'touch', arg: touch, how: IN, kind: 'touch' };
    const measured = args[MEASURES[name] ?? -1];
    const unit: Kind | undefined = /^adc[12]_/.test(name) ? (name.slice(0, 4) as Kind) : adc;
    // A name of a channel is found by itself.
    if (measured && unit && !(measured[1] - measured[0] === 1 && CHANNEL.test(word(measured[0])))) yield { i, by: 'adc', arg: measured, how: { reads: true }, kind: unit };
    if (name === 'i2c_master_probe' && args[1]) yield { i, by: 'i2c_device_config_t', arg: args[1], how: IN, kind: 'gpio', address: true };
  }
}

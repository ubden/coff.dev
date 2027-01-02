import { isApp, type Words } from '@coff/sketch';

/** What the editor knows of programs for ESP-IDF: their headers, the fields of their structs and the values that belong there. */

/** Headers that stand in a folder, those of most programs first. */
const HEADERS = `freertos/FreeRTOS.h freertos/task.h driver/gpio.h driver/ledc.h esp_log.h esp_timer.h esp_adc/adc_oneshot.h driver/i2c_master.h driver/spi_master.h driver/uart.h
  freertos/queue.h freertos/semphr.h freertos/event_groups.h freertos/timers.h esp_adc/adc_cali.h esp_adc/adc_cali_scheme.h esp_adc/adc_continuous.h driver/gptimer.h driver/pulse_cnt.h driver/mcpwm_prelude.h
  driver/rmt_tx.h driver/rmt_rx.h driver/rmt_encoder.h driver/i2s_std.h driver/i2s_pdm.h driver/dac_oneshot.h driver/dac_cosine.h driver/dac_continuous.h driver/touch_sens.h driver/temperature_sensor.h driver/sdm.h
  driver/rtc_io.h driver/dedic_gpio.h driver/sdspi_host.h driver/sdmmc_host.h lwip/sockets.h ping/ping_sock.h`.split(/\s+/);
const OWN = /^(?:esp_|nvs|led_strip|iot_|cJSON|mqtt_client|mdns|sdmmc)/;

/** The headers for a program: those of ESP-IDF first when it is written for it. Elsewhere one in a folder waits for its first letter. */
export function idfHeaders(source: string, names: readonly string[], typed: string): string[] {
  if (!isApp(source) && !/^\s*#\s*include\s*<?"?(?:freertos|driver)\//m.test(source)) return typed ? [...names, ...HEADERS.filter((n) => n.includes('/') && n.toLowerCase().includes(typed))] : [...names];
  const first = HEADERS.filter((n) => n.toLowerCase().includes(typed));
  const rest = names.filter((n) => !first.includes(n));
  return [...first, ...rest.filter((n) => OWN.test(n)), ...rest.filter((n) => !OWN.test(n))];
}

/** Values of calls whose parameter says nothing but that it is a number. The first is the usual one. */
const MODES = ['GPIO_MODE_OUTPUT', 'GPIO_MODE_INPUT', 'GPIO_MODE_INPUT_OUTPUT', 'GPIO_MODE_OUTPUT_OD', 'GPIO_MODE_INPUT_OUTPUT_OD', 'GPIO_MODE_DISABLE'];
const EDGES = ['GPIO_INTR_NEGEDGE', 'GPIO_INTR_POSEDGE', 'GPIO_INTR_ANYEDGE', 'GPIO_INTR_LOW_LEVEL', 'GPIO_INTR_HIGH_LEVEL', 'GPIO_INTR_DISABLE'];
const HOSTS = ['SPI2_HOST', 'SPI3_HOST'];
const TICKS = ['pdMS_TO_TICKS(1000)', 'pdMS_TO_TICKS(100)', 'pdMS_TO_TICKS(10)', 'portMAX_DELAY'];
export const IDF_VALUES: Record<string, readonly string[]> = {
  'gpio_set_direction.mode': MODES,
  'gpio_set_level.level': ['1', '0'],
  'gpio_set_pull_mode.pull': ['GPIO_PULLUP_ONLY', 'GPIO_PULLDOWN_ONLY', 'GPIO_PULLUP_PULLDOWN', 'GPIO_FLOATING'],
  'gpio_set_intr_type.kind': EDGES,
  'gpio_install_isr_service.flags': ['0', 'ESP_INTR_FLAG_IRAM'],
  'vTaskDelay.ticks': TICKS.slice(0, 3),
  'spi_bus_initialize.host': HOSTS,
  'spi_bus_initialize.dma': ['SPI_DMA_CH_AUTO', 'SPI_DMA_DISABLED'],
  'spi_bus_add_device.host': HOSTS,
  'ledc_set_duty.mode': ['LEDC_LOW_SPEED_MODE'],
  'ledc_update_duty.mode': ['LEDC_LOW_SPEED_MODE'],
  'ledc_set_freq.mode': ['LEDC_LOW_SPEED_MODE'],
  'ledc_set_duty.channel': ['LEDC_CHANNEL_0', 'LEDC_CHANNEL_1', 'LEDC_CHANNEL_2', 'LEDC_CHANNEL_3'],
  'ledc_update_duty.channel': ['LEDC_CHANNEL_0', 'LEDC_CHANNEL_1', 'LEDC_CHANNEL_2', 'LEDC_CHANNEL_3'],
  'nvs_open.mode': ['NVS_READWRITE', 'NVS_READONLY'],
  'esp_log_level_set.level': ['ESP_LOG_INFO', 'ESP_LOG_DEBUG', 'ESP_LOG_WARN', 'ESP_LOG_ERROR', 'ESP_LOG_NONE'],
  ...Object.fromEntries(['uart_param_config', 'uart_driver_install', 'uart_set_pin', 'uart_write_bytes', 'uart_read_bytes'].map((n) => [`${n}.port`, ['UART_NUM_1', 'UART_NUM_2', 'UART_NUM_0']])),
  ...Object.fromEntries(['i2c_master_transmit', 'i2c_master_receive', 'i2c_master_transmit_receive', 'i2c_master_probe'].map((n) => [`${n}.ms`, ['100', '-1']])),
};

/** Kinds whose values are not called as the kind itself is. */
const KINDS: readonly [kind: RegExp, names: RegExp][] = [
  [/^gpio_int_type_t$/, /^GPIO_INTR_(?!MAX)/],
  [/^gpio_pull(up|down)_t$/, /^GPIO_PULL(?:UP|DOWN)_(?:EN|DIS)ABLE$/],
  [/^adc_oneshot_clk_src_t$/, /^ADC_RTC_CLK_SRC_DEFAULT$/],
  [/^adc_digi_convert_mode_t$/, /^ADC_CONV_/],
  [/^gptimer_count_direction_t$/, /^GPTIMER_COUNT_/],
  [/^i2c_port_num_t$/, /^I2C_NUM_[01]$/],
  [/^i2s_(pdm|std)_slot_mask_t$/, /^I2S_(?:PDM|STD)_SLOT_/],
  [/^i2s_pdm_sig_scale_t$/, /^I2S_PDM_SIG_SCALING_/],
  [/^i2s_pdm_tx_line_mode_t$/, /^I2S_PDM_TX_\w+_LINE_/],
  [/^lcd_color_rgb_endian_t$/, /^LCD_RGB_ENDIAN_/],
  [/^led_color_component_format_t$/, /^LED_STRIP_COLOR_COMPONENT_FMT_/],
  [/^ledc_mode_t$/, /^LEDC_(?:LOW|HIGH)_SPEED_MODE$/],
  [/^ledc_clk_cfg_t$/, /^LEDC_(?:AUTO_CLK|USE_\w+_CLK)$/],
  [/^ledc_intr_type_t$/, /^LEDC_INTR_/],
  [/^ledc_fade_mode_t$/, /^LEDC_FADE_(?:NO_WAIT|WAIT_DONE)$/],
  [/^ledc_timer_bit_t$/, /^LEDC_TIMER_\d+_BIT$/],
  [/^mcpwm_generator_action_t$/, /^MCPWM_GEN_ACTION_/],
  [/^mcpwm_operator_brake_mode_t$/, /^MCPWM_OPER_BRAKE_MODE_(?!INVALID)/],
  [/^mcpwm_timer_start_stop_cmd_t$/, /^MCPWM_TIMER_(?:START|STOP)_/],
  [/^touch_sleep_wakeup_level_t$/, /^TOUCH_(?:LIGHT|DEEP)_SLEEP_WAKEUP$/],
  [/^touch_benchmark_filter_mode_t$/, /^TOUCH_BM_/],
  [/^touch_smooth_filter_mode_t$/, /^TOUCH_SMOOTH_/],
  [/^uart_hw_flowcontrol_t$/, /^UART_HW_FLOWCTRL_/],
  [/^uart_word_length_t$/, /^UART_DATA_\d_BITS$/],
  [/^button_event_t$/, /^BUTTON_(?:PRESS_(?:DOWN|UP|REPEAT|REPEAT_DONE|END)|\w+_CLICK|LONG_PRESS_(?:START|HOLD|UP))$/],
  [/^wifi_auth_mode_t$/, /^WIFI_AUTH_(?!MAX)/],
  [/^wifi_cipher_type_t$/, /^WIFI_CIPHER_TYPE_/],
];
/** Kinds with plain numbers behind their name: `LEDC_TIMER_0`, where `LEDC_TIMER_10_BIT` is something else. */
const NUMBERED = /^(?:ledc_timer|ledc_channel|rmt_channel|pcnt_unit|pcnt_channel|dac_channel|timer_group)_t$/;
/** Values that nearly everybody writes there. They come first. */
const USUAL: Record<string, readonly string[]> = {
  resolution_hz: ['1000000', '10000000'],
  intr_priority: ['0'],
  duty_resolution: ['LEDC_TIMER_10_BIT', 'LEDC_TIMER_13_BIT'],
  speed_mode: ['LEDC_LOW_SPEED_MODE'],
  clk_cfg: ['LEDC_AUTO_CLK'],
  data_bits: ['UART_DATA_8_BITS'],
  baud_rate: ['115200', '9600'],
  atten: ['ADC_ATTEN_DB_12'],
  bitwidth: ['ADC_BITWIDTH_DEFAULT'],
  lcd_cmd_bits: ['8'],
  lcd_param_bits: ['8'],
  bits_per_pixel: ['16', '1'],
  scl_speed_hz: ['100000', '400000'],
  glitch_ignore_cnt: ['7'],
  mem_block_symbols: ['64'],
  trans_queue_depth: ['4', '10'],
  queue_size: ['7', '1'],
  miso_io_num: ['-1'],
  quadwp_io_num: ['-1'],
  quadhd_io_num: ['-1'],
  max_transfer_sz: ['0'],
  mode: ['GPIO_MODE_OUTPUT', 'GPIO_MODE_INPUT'],
  enable_internal_pullup: ['true', 'false'],
  with_dma: ['true', 'false'],
};

/** All values of a kind such as `gpio_mode_t`, as far as the headers of the program bring them. */
export function valuesOf(kind: string, words: Words): string[] {
  const type = kind.replace(/^const /, '').replace(/\s*\*$/, '').trim();
  if (type === 'bool') return ['true', 'false'];
  if (!type.endsWith('_t') || /^u?int/.test(type)) return [];
  // The clock that the chip takes by itself is the right one nearly always.
  const clock = /^(\w+?)_(?:clock_source|clk_src|clock_src)_t$/.exec(type)?.[1]?.toUpperCase();
  const names = KINDS.find(([k]) => k.test(type))?.[1] ?? new RegExp(clock ? `^${clock}_CLK_SRC_DEFAULT$` : `^${type.slice(0, -1).toUpperCase()}${NUMBERED.test(type) ? '\\d+$' : ''}`);
  return [...words.all.values()].filter((w) => w.kind === 'constant' && names.test(w.name) && !w.name.endsWith('_MAX')).map((w) => w.name);
}

export interface Field {
  /** Where the word begins that is written. */
  from: number;
  /** The fields that can follow, or the values of the one that stands there. */
  fields?: { name: string; way: string; deep: boolean }[];
  values?: string[];
}

/** The struct whose braces a place stands in: `pcnt_unit_config_t c = { .high_limit = …, | }`, also inside of one of its fields. */
function bracesAt(bare: string, at: number): { type: string; path: string[]; open: number } | undefined {
  const path: string[] = [];
  let depth = 0;
  for (let i = at - 1; i >= 0; i--) {
    const c = bare[i]!;
    if (c === '}' || c === ')' || c === ']') depth++;
    else if (c === '(' || c === '[') depth--;
    else if (c === ';' && !depth) return undefined;
    else if (c === '{' && depth-- === 0) {
      const before = bare.slice(Math.max(0, i - 200), i);
      const inner = /\.((?:\w+\.)*\w+)\s*=\s*$/.exec(before);
      if (inner) {
        path.unshift(...inner[1]!.split('.'));
        depth = 0;
        continue;
      }
      const made = /(?:^|[;{}()\s])(\w+)\s+\w+\s*(?:\[[^\]]*\]\s*)?=\s*(?:\{[^;]*)?$/.exec(before) ?? /\(\s*(?:const\s+)?(\w+)\s*\)\s*$/.exec(before);
      return made ? { type: made[1]!, path, open: i } : undefined;
    }
    if (depth < 0) return undefined;
  }
  return undefined;
}

/** What can be written at a place inside of a struct: the names of its fields behind a dot, their values behind the sign. */
export function fieldAt(bare: string, at: number, words: Words): Field | undefined {
  const row = /(?:^|[{,\n])[^\S\n]*\.((?:\w+\.)*)(\w*)(?:(\s*=\s*)(\w*))?$/.exec(bare.slice(0, at));
  if (!row) return undefined;
  const start = row.index + row[0].lastIndexOf('.', row[0].length - 1 - (row[4] ?? '').length - (row[3] ?? '').length);
  const braces = bracesAt(bare, start);
  if (!braces) return undefined;
  let fields = words.members.get(braces.type);
  let type: string | undefined = braces.type;
  for (const name of [...braces.path, ...row[1]!.split('.').filter(Boolean)]) {
    type = fields?.get(name)?.ways[0]?.replace(/\s*\w+$/, '');
    fields = type ? words.members.get(type) : undefined;
  }
  if (!fields) return undefined;
  if (row[3] === undefined) {
    const typed = row[2]!.toLowerCase();
    const done = new Set([...bare.slice(braces.open, start).matchAll(/(?:^|[{,\n])\s*\.([\w.]+)\s*=/g)].map((m) => m[1]!));
    const list = [...fields.values()].filter((w) => w.name.toLowerCase().includes(typed) && !done.has(row[1]! + w.name));
    return { from: at - row[2]!.length, fields: list.map((w) => ({ name: w.name, way: w.ways[0]!.replace(/\s*\w+$/, '').replace(/^.*(?:\.\w+|_)$/, '…'), deep: words.members.has(w.ways[0]!.replace(/\s*\w+$/, '')) })) };
  }
  const field = fields.get(row[2]!);
  if (!field) return undefined;
  const kinds = valuesOf(field.ways[0]!.replace(/\s*\w+$/, ''), words);
  const usual = (USUAL[row[2]!] ?? []).filter((v) => /^-?\d|^(?:true|false)$/.test(v) || kinds.includes(v));
  const typed = row[4]!.toLowerCase();
  const values = [...new Set([...usual, ...kinds])].filter((v) => v.toLowerCase().startsWith(typed));
  return values.length && !(values.length === 1 && values[0]!.toLowerCase() === typed) ? { from: at - row[4]!.length, values } : undefined;
}

/** Values for the place in a call, by the kind of its parameter: `pcnt_channel_set_edge_action(chan, |)`. */
export function kindAt(way: string, index: number, words: Words): string[] {
  const param = way.slice(way.indexOf('(') + 1, way.lastIndexOf(')')).split(',')[index];
  return param && !param.includes('*') ? valuesOf(param.trim().replace(/\s*\w+$/, ''), words) : [];
}

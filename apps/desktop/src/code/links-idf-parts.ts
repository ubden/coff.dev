import { itemLights, itemScreens } from '@coff/catalog';
import { idfWord } from '@coff/sketch';
import { ACTS } from '../texts-links-code.ts';
import { IDF_ACTS } from '../texts-links-idf.ts';
import type { Does, Spot } from './links-desk.ts';
import { hex, jobOn, Names, type Act, type Kit, type Part } from './links-kit.ts';
import { constantFor, type Read } from './links-read.ts';
import type { Change, Edit, Pieces } from './types.ts';
import { mask, stepOf } from './weave.ts';

/** What stands behind @ in a program for ESP-IDF: the calls of its drivers for the parts on the desk, and where their lines go in C. */

/** A kit here only holds what the program does not have yet. `top` stands behind the #include lines, `setup` at the start of app_main(). */
type Maker = (part: Part, names: Names) => Kit | undefined;

const has = (read: Read, call: string): boolean => new RegExp(`\\b${call}\\s*\\(`).test(read.source);
const on = (part: Part, ...does: Does[]) => part.on.find((x) => does.includes(x.hang.does[0]!));
const chip = (read: Read): string => read.desk.board.chip.model;
/** Is this pin made ready somewhere in the program? */
const ready = (read: Read, spot: Spot, by: RegExp): boolean => read.pins.asks.some((a) => by.test(a.by) && a.pins.some((p) => p.pin === spot.n));

/** A pin with its name. In C that is a #define, because a struct that is filled at the top takes no variable. */
function pin(names: Names, spot: Spot, base: string): string {
  const known = constantFor(names.read, spot.n);
  if (known) return known;
  const name = names.fresh(base);
  names.top.push(`#define ${name} GPIO_NUM_${spot.n}`);
  return name;
}

/** It has no sound of its own and needs a tone. */
const sings = (hang: Part['on'][number]['hang']): boolean => !hang.low && !/active/.test(hang.item.id);
const GPIO = 'driver/gpio.h';
const TASK = ['freertos/FreeRTOS.h', 'freertos/task.h'];
const wait = (ms: number): string => `vTaskDelay(pdMS_TO_TICKS(${ms}));`;

/** Lights, relays and other things that are switched. */
const switched: Maker = (part, names) => {
  const out = on(part, 'light', 'gate', 'motor', 'drive', 'sound');
  if (!out || part.on.length > 1) return undefined;
  const { spot, hang } = out;
  if (hang.does[0] === 'sound' && sings(hang)) return undefined;
  const light = hang.does[0] === 'light';
  const name = pin(names, spot, light ? 'LED_PIN' : hang.does[0] === 'sound' ? 'BUZZER_PIN' : 'OUT_PIN');
  const [yes, no] = hang.low ? [0, 1] : [1, 0];
  const set = (v: number) => `gpio_set_level(${name}, ${v});`;
  return {
    include: [GPIO],
    ...(!ready(names.read, spot, /^gpio_(?:set_direction|config)$/) && { setup: `gpio_reset_pin(${name});\ngpio_set_direction(${name}, GPIO_MODE_OUTPUT);` }),
    acts: [
      { say: light ? ACTS.on : ACTS.open, code: set(yes) },
      { say: light ? ACTS.off : ACTS.close, code: set(no) },
      { say: light ? ACTS.blink : hang.does[0] === 'sound' ? ACTS.beep : ACTS.change, code: `${set(yes)}\n${wait(light ? 500 : 200)}\n${set(no)}\n${wait(light ? 500 : 200)}`, include: TASK },
    ],
  };
};

/** Buttons, and sensors that say yes or no. */
const pressed: Maker = (part, names) => {
  const way = on(part, 'button', 'sense');
  if (!way || part.on.length > 1) return undefined;
  const { spot, hang } = way;
  const button = hang.does[0] === 'button';
  const name = pin(names, spot, button ? 'BUTTON_PIN' : 'SENSOR_PIN');
  const inside = button && !spot.up && !spot.down ? `\n  .${hang.low ? 'pull_up_en = GPIO_PULLUP_ENABLE' : 'pull_down_en = GPIO_PULLDOWN_ENABLE'},` : '';
  const io = names.fresh(name.toLowerCase().replace(/_pin$/, '_io'));
  const value = `gpio_get_level(${name}) == ${hang.low ? 0 : 1}`;
  return {
    include: [GPIO],
    ...(!ready(names.read, spot, /^gpio_(?:set_direction|config)$/) && { setup: `gpio_config_t ${io} = {\n  .pin_bit_mask = 1ULL << ${name},\n  .mode = GPIO_MODE_INPUT,${inside}\n};\nESP_ERROR_CHECK(gpio_config(&${io}));` }),
    acts: [
      { say: button ? ACTS.whenPressed : ACTS.whenSensed, code: `if (${value}) {\n  $0\n}` },
      { say: button ? ACTS.pressed : ACTS.sensed, value, into: ['bool', names.local(button ? 'pressed' : 'sensed')] },
    ],
  };
};

/** Knobs and sensors that give a voltage. One unit of the ADC serves all of them. */
const analog: Maker = (part, names) => {
  const way = on(part, 'analog');
  const { read } = names;
  // The second unit shares its wires with WiFi.
  const word = way && idfWord(chip(read), 'adc1', way.spot.n);
  if (!word) return undefined;
  const { source } = read;
  const unit = /\badc_oneshot_new_unit\s*\([^,;]+,\s*&\s*(\w+)\s*\)/.exec(source)?.[1];
  // A handle that only one function knows is of no use to the others.
  if (unit && !new RegExp(`^(?:static\\s+)?adc_oneshot_unit_handle_t\\s[^;]*\\b${unit}\\b`, 'm').test(source)) return undefined;
  const adc = unit ?? names.fresh('adc');
  if (!unit) names.top.push(`static adc_oneshot_unit_handle_t ${adc};`);
  const known = new RegExp(`#define\\s+(\\w+)\\s+\\(?${word}\\b`).exec(source)?.[1];
  const name = known ?? names.fresh('SENSOR_CHANNEL');
  if (!known) names.top.push(`#define ${name} ${word}`);
  const [config, value] = [names.fresh('adc_way'), names.local('value')];
  const code = `int ${value} = 0;\nESP_ERROR_CHECK(adc_oneshot_read(${adc}, ${name}, &${value}));`;
  const first = names.fresh('adc_unit');
  const setup = [
    ...(unit ? [] : [`adc_oneshot_unit_init_cfg_t ${first} = {\n  .unit_id = ADC_UNIT_1,\n};\nESP_ERROR_CHECK(adc_oneshot_new_unit(&${first}, &${adc}));`]),
    ...(new RegExp(`\\badc_oneshot_config_channel\\s*\\([^,;]+,\\s*(?:${word}${known ? `|${known}` : ''})\\b`).test(source) ? [] : [`adc_oneshot_chan_cfg_t ${config} = {\n  .atten = ADC_ATTEN_DB_12,\n  .bitwidth = ADC_BITWIDTH_DEFAULT,\n};\nESP_ERROR_CHECK(adc_oneshot_config_channel(${adc}, ${name}, &${config}));`]),
  ].join('\n');
  return { include: ['esp_adc/adc_oneshot.h'], ...(setup && { setup }), acts: [{ say: IDF_ACTS.measure, code }] };
};

/** A servo with MCPWM as the guide of ESP-IDF shows it, and with LEDC on the chips that have no MCPWM. */
const servo: Maker = (part, names) => {
  const way = on(part, 'servo');
  if (!way || names.read.pins.asks.some((a) => /^(?:mcpwm|ledc|servo)_/.test(a.by) && a.pins.some((p) => p.pin === way.spot.n))) return undefined;
  const name = pin(names, way.spot, 'SERVO_PIN');
  const arm = names.fresh('servo');
  const model = chip(names.read);
  const width = '500 + degrees * 2000 / 180';
  const acts: Act[] = [
    { say: ACTS.turnTo, code: `${arm}_turn(90);` },
    { say: ACTS.sweep, code: `for (int angle = 0; angle <= 180; angle += 5) {\n  ${arm}_turn(angle);\n  ${wait(50)}\n}`, include: TASK },
  ];
  if (model === 'esp32-s2' || model === 'esp32-c3') {
    names.top.push(`
static void ${arm}_start(void) {
  ledc_timer_config_t timer = {
    .speed_mode = LEDC_LOW_SPEED_MODE,
    .duty_resolution = LEDC_TIMER_14_BIT,
    .timer_num = LEDC_TIMER_0,
    .freq_hz = 50,
    .clk_cfg = LEDC_AUTO_CLK,
  };
  ESP_ERROR_CHECK(ledc_timer_config(&timer));
  ledc_channel_config_t channel = {
    .gpio_num = ${name},
    .speed_mode = LEDC_LOW_SPEED_MODE,
    .channel = LEDC_CHANNEL_0,
    .timer_sel = LEDC_TIMER_0,
  };
  ESP_ERROR_CHECK(ledc_channel_config(&channel));
}

static void ${arm}_turn(int degrees) {
  int width = ${width};
  ESP_ERROR_CHECK(ledc_set_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_0, width * 16384 / 20000));
  ESP_ERROR_CHECK(ledc_update_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_0));
}`);
    return has(names.read, 'ledc_channel_config') ? undefined : { include: ['driver/ledc.h'], setup: `${arm}_start();`, acts };
  }
  const group = (names.read.source.match(/\bmcpwm_new_timer\s*\(/g) ?? []).length;
  names.top.push(`static mcpwm_cmpr_handle_t ${arm};

static void ${arm}_start(void) {
  mcpwm_timer_handle_t timer = NULL;
  mcpwm_timer_config_t timer_config = {
    .group_id = 0,
    .clk_src = MCPWM_TIMER_CLK_SRC_DEFAULT,
    .resolution_hz = 1000000,
    .count_mode = MCPWM_TIMER_COUNT_MODE_UP,
    .period_ticks = 20000,
  };
  ESP_ERROR_CHECK(mcpwm_new_timer(&timer_config, &timer));
  mcpwm_oper_handle_t oper = NULL;
  mcpwm_operator_config_t operator_config = {
    .group_id = 0,
  };
  ESP_ERROR_CHECK(mcpwm_new_operator(&operator_config, &oper));
  ESP_ERROR_CHECK(mcpwm_operator_connect_timer(oper, timer));
  mcpwm_comparator_config_t comparator_config = {
    .flags.update_cmp_on_tez = true,
  };
  ESP_ERROR_CHECK(mcpwm_new_comparator(oper, &comparator_config, &${arm}));
  mcpwm_gen_handle_t generator = NULL;
  mcpwm_generator_config_t generator_config = {
    .gen_gpio_num = ${name},
  };
  ESP_ERROR_CHECK(mcpwm_new_generator(oper, &generator_config, &generator));
  ESP_ERROR_CHECK(mcpwm_comparator_set_compare_value(${arm}, 1500));
  ESP_ERROR_CHECK(mcpwm_generator_set_action_on_timer_event(generator, MCPWM_GEN_TIMER_EVENT_ACTION(MCPWM_TIMER_DIRECTION_UP, MCPWM_TIMER_EVENT_EMPTY, MCPWM_GEN_ACTION_HIGH)));
  ESP_ERROR_CHECK(mcpwm_generator_set_action_on_compare_event(generator, MCPWM_GEN_COMPARE_EVENT_ACTION(MCPWM_TIMER_DIRECTION_UP, ${arm}, MCPWM_GEN_ACTION_LOW)));
  ESP_ERROR_CHECK(mcpwm_timer_enable(timer));
  ESP_ERROR_CHECK(mcpwm_timer_start_stop(timer, MCPWM_TIMER_START_NO_STOP));
}

static void ${arm}_turn(int degrees) {
  ESP_ERROR_CHECK(mcpwm_comparator_set_compare_value(${arm}, ${width}));
}`);
  // One group has three timers.
  return group >= 3 ? undefined : { include: ['driver/mcpwm_prelude.h'], setup: `${arm}_start();`, acts };
};

/** A knob that turns without an end, counted by the pulse counter. */
const encoder: Maker = (part, names) => {
  const [a, b] = [jobOn(part, /^encoder\.a$/), jobOn(part, /^encoder\.b$/)];
  const model = chip(names.read);
  if (!a || !b || model === 'esp32-c3' || ready(names.read, a, /^(?:pcnt|knob)_/)) return undefined;
  const [first, second] = [pin(names, a, 'KNOB_A_PIN'), pin(names, b, 'KNOB_B_PIN')];
  const knob = names.fresh('knob');
  names.top.push(`static pcnt_unit_handle_t ${knob};

static void ${knob}_start(void) {
  pcnt_unit_config_t unit_config = {
    .high_limit = 1000,
    .low_limit = -1000,
    .flags.accum_count = true,
  };
  ESP_ERROR_CHECK(pcnt_new_unit(&unit_config, &${knob}));
  pcnt_glitch_filter_config_t filter_config = {
    .max_glitch_ns = 1000,
  };
  ESP_ERROR_CHECK(pcnt_unit_set_glitch_filter(${knob}, &filter_config));
  pcnt_channel_handle_t channel_a = NULL;
  pcnt_chan_config_t config_a = {
    .edge_gpio_num = ${first},
    .level_gpio_num = ${second},
  };
  ESP_ERROR_CHECK(pcnt_new_channel(${knob}, &config_a, &channel_a));
  pcnt_channel_handle_t channel_b = NULL;
  pcnt_chan_config_t config_b = {
    .edge_gpio_num = ${second},
    .level_gpio_num = ${first},
  };
  ESP_ERROR_CHECK(pcnt_new_channel(${knob}, &config_b, &channel_b));
  ESP_ERROR_CHECK(pcnt_channel_set_edge_action(channel_a, PCNT_CHANNEL_EDGE_ACTION_DECREASE, PCNT_CHANNEL_EDGE_ACTION_INCREASE));
  ESP_ERROR_CHECK(pcnt_channel_set_level_action(channel_a, PCNT_CHANNEL_LEVEL_ACTION_KEEP, PCNT_CHANNEL_LEVEL_ACTION_INVERSE));
  ESP_ERROR_CHECK(pcnt_channel_set_edge_action(channel_b, PCNT_CHANNEL_EDGE_ACTION_INCREASE, PCNT_CHANNEL_EDGE_ACTION_DECREASE));
  ESP_ERROR_CHECK(pcnt_channel_set_level_action(channel_b, PCNT_CHANNEL_LEVEL_ACTION_KEEP, PCNT_CHANNEL_LEVEL_ACTION_INVERSE));
  ESP_ERROR_CHECK(pcnt_unit_add_watch_point(${knob}, 1000));
  ESP_ERROR_CHECK(pcnt_unit_add_watch_point(${knob}, -1000));
  ESP_ERROR_CHECK(pcnt_unit_enable(${knob}));
  ESP_ERROR_CHECK(pcnt_unit_clear_count(${knob}));
  ESP_ERROR_CHECK(pcnt_unit_start(${knob}));
}

static int ${knob}_count(void) {
  int count = 0;
  ESP_ERROR_CHECK(pcnt_unit_get_count(${knob}, &count));
  return count;
}`);
  return {
    include: ['driver/pulse_cnt.h'],
    setup: `${knob}_start();`,
    acts: [
      { say: IDF_ACTS.turned, value: `${knob}_count()`, into: ['int', names.local('count')] },
      { say: IDF_ACTS.zero, code: `ESP_ERROR_CHECK(pcnt_unit_clear_count(${knob}));` },
    ],
  };
};

/** Lights with a chip inside, over the component led_strip. */
const pixels: Maker = (part, names) => {
  const way = on(part, 'pixels');
  const { read } = names;
  if (!way || ready(read, way.spot, /^(?:led_strip|rmt)_/)) return undefined;
  const name = pin(names, way.spot, 'LIGHTS_PIN');
  const strip = names.fresh('strip');
  const lights = part.own ? 1 : itemLights(part.item, part.placed.props).length || 1;
  names.top.push(`static led_strip_handle_t ${strip};

static void ${strip}_start(void) {
  led_strip_config_t strip_config = {
    .strip_gpio_num = ${name},
    .max_leds = ${lights},
  };
  led_strip_rmt_config_t rmt_config = {
    .resolution_hz = 10 * 1000 * 1000,
  };
  ESP_ERROR_CHECK(led_strip_new_rmt_device(&strip_config, &rmt_config, &${strip}));
  ESP_ERROR_CHECK(led_strip_clear(${strip}));
}`);
  const show = `ESP_ERROR_CHECK(led_strip_refresh(${strip}));`;
  return {
    include: ['led_strip.h'],
    setup: `${strip}_start();`,
    acts: [
      { say: lights > 1 ? ACTS.pixel : ACTS.color, code: `ESP_ERROR_CHECK(led_strip_set_pixel(${strip}, 0, 40, 0, 0));\n${show}` },
      ...(lights > 1 ? [{ say: IDF_ACTS.allBlue, code: `for (int i = 0; i < ${lights}; i++) {\n  ESP_ERROR_CHECK(led_strip_set_pixel(${strip}, i, 0, 0, 40));\n}\n${show}` }] : []),
      { say: lights > 1 ? ACTS.dark : ACTS.off, code: `ESP_ERROR_CHECK(led_strip_clear(${strip}));` },
    ],
  };
};

/** The sensor that listens to its own echo. */
const distance: Maker = (part, names) => {
  const [trig, echo] = [on(part, 'trigger')?.spot, on(part, 'echo')?.spot];
  if (!trig || !echo || ready(names.read, echo, /./)) return undefined;
  const [a, b] = [pin(names, trig, 'TRIG_PIN'), pin(names, echo, 'ECHO_PIN')];
  const name = names.fresh('distance_cm');
  names.top.push(`
static int ${name}(void) {
  gpio_set_level(${a}, 1);
  esp_rom_delay_us(10);
  gpio_set_level(${a}, 0);
  int64_t asked = esp_timer_get_time();
  while (gpio_get_level(${b}) == 0) {
    if (esp_timer_get_time() - asked > 30000) return -1;
  }
  int64_t start = esp_timer_get_time();
  while (gpio_get_level(${b}) == 1) {
    if (esp_timer_get_time() - start > 30000) return -1;
  }
  return (esp_timer_get_time() - start) / 58;
}`);
  return {
    include: [GPIO, 'esp_rom_sys.h', 'esp_timer.h'],
    setup: `gpio_set_direction(${a}, GPIO_MODE_OUTPUT);\ngpio_set_direction(${b}, GPIO_MODE_INPUT);`,
    acts: [{ say: ACTS.distance, value: `${name}()`, into: ['int', names.local('distance')] }],
  };
};

/** A buzzer without a sound of its own. */
const buzzer: Maker = (part, names) => {
  const way = on(part, 'sound');
  if (!way || !sings(way.hang) || ready(names.read, way.spot, /^ledc_/) || has(names.read, 'ledc_timer_config')) return undefined;
  const name = pin(names, way.spot, 'BUZZER_PIN');
  const tone = names.fresh('buzzer');
  names.top.push(`
static void ${tone}_tone(int hertz) {
  ledc_timer_config_t timer = {
    .speed_mode = LEDC_LOW_SPEED_MODE,
    .duty_resolution = LEDC_TIMER_10_BIT,
    .timer_num = LEDC_TIMER_0,
    .freq_hz = hertz > 0 ? hertz : 1000,
    .clk_cfg = LEDC_AUTO_CLK,
  };
  ESP_ERROR_CHECK(ledc_timer_config(&timer));
  ledc_channel_config_t channel = {
    .gpio_num = ${name},
    .speed_mode = LEDC_LOW_SPEED_MODE,
    .channel = LEDC_CHANNEL_0,
    .timer_sel = LEDC_TIMER_0,
    .duty = hertz > 0 ? 512 : 0,
  };
  ESP_ERROR_CHECK(ledc_channel_config(&channel));
}`);
  return {
    include: ['driver/ledc.h'],
    acts: [
      { say: ACTS.tone, code: `${tone}_tone(880);` },
      { say: ACTS.toneTime, code: `${tone}_tone(880);\n${wait(200)}\n${tone}_tone(0);`, include: TASK },
      { say: ACTS.silence, code: `${tone}_tone(0);` },
    ],
  };
};

/** The bus that all parts on SDA and SCL share. Undefined: the program has one that only one of its functions knows. */
function i2cBus(part: Part, names: Names): { name: string; setup: string[] } | undefined {
  const { source } = names.read;
  const there = /\bi2c_new_master_bus\s*\([^,;]+,\s*&\s*(\w+)\s*\)/.exec(source)?.[1];
  if (there) return new RegExp(`^(?:static\\s+)?i2c_master_bus_handle_t\\s[^;]*\\b${there}\\b`, 'm').test(source) ? { name: there, setup: [] } : undefined;
  const { sda, scl } = part.bus!;
  const [a, b] = [pin(names, sda, 'SDA_PIN'), pin(names, scl, 'SCL_PIN')];
  const name = names.fresh('i2c_bus');
  names.top.push(`static i2c_master_bus_handle_t ${name};

static void ${name}_start(void) {
  i2c_master_bus_config_t bus_config = {
    .i2c_port = I2C_NUM_0,
    .sda_io_num = ${a},
    .scl_io_num = ${b},
    .clk_source = I2C_CLK_SRC_DEFAULT,
    .glitch_ignore_cnt = 7,
    .flags.enable_internal_pullup = true,
  };
  ESP_ERROR_CHECK(i2c_new_master_bus(&bus_config, &${name}));
}`);
  return { name, setup: [`${name}_start();`] };
}

const wakeScreen = (screen: string, rest = ''): string => `  ESP_ERROR_CHECK(esp_lcd_panel_reset(${screen}));
  ESP_ERROR_CHECK(esp_lcd_panel_init(${screen}));${rest}
  ESP_ERROR_CHECK(esp_lcd_panel_disp_on_off(${screen}, true));`;

/** A small display with one colour on the I2C bus, over esp_lcd. */
const oled: Maker = (part, names) => {
  const { item, placed, bus } = part;
  const pixels = itemScreens(item, placed.props)[0]?.pixels;
  if (!bus?.address || !pixels || !/ssd1306/.test(item.id) || has(names.read, 'esp_lcd_new_panel_ssd1306')) return undefined;
  const wires = i2cBus(part, names);
  if (!wires) return undefined;
  const screen = names.fresh('screen');
  const [w, h] = pixels;
  names.top.push(`static esp_lcd_panel_handle_t ${screen};
static uint8_t ${screen}_dots[${w} * ${h} / 8];

static void ${screen}_start(void) {
  esp_lcd_panel_io_handle_t io = NULL;
  esp_lcd_panel_io_i2c_config_t io_config = {
    .dev_addr = ${hex(bus.address)},
    .scl_speed_hz = 400000,
    .control_phase_bytes = 1,
    .dc_bit_offset = 6,
    .lcd_cmd_bits = 8,
    .lcd_param_bits = 8,
  };
  ESP_ERROR_CHECK(esp_lcd_new_panel_io_i2c(${wires.name}, &io_config, &io));
  esp_lcd_panel_ssd1306_config_t kind = {
    .height = ${h},
  };
  esp_lcd_panel_dev_config_t panel_config = {
    .reset_gpio_num = -1,
    .bits_per_pixel = 1,
    .vendor_config = &kind,
  };
  ESP_ERROR_CHECK(esp_lcd_new_panel_ssd1306(io, &panel_config, &${screen}));
${wakeScreen(screen)}
}

static void ${screen}_dot(int x, int y, bool on) {
  if (x < 0 || x >= ${w} || y < 0 || y >= ${h}) return;
  if (on) ${screen}_dots[x + y / 8 * ${w}] |= 1 << (y % 8);
  else ${screen}_dots[x + y / 8 * ${w}] &= ~(1 << (y % 8));
}

static void ${screen}_show(void) {
  ESP_ERROR_CHECK(esp_lcd_panel_draw_bitmap(${screen}, 0, 0, ${w}, ${h}, ${screen}_dots));
}`);
  return {
    include: ['string.h', 'driver/i2c_master.h', 'esp_lcd_panel_io.h', 'esp_lcd_panel_ops.h', 'esp_lcd_panel_vendor.h'],
    setup: [...wires.setup, `${screen}_start();`].join('\n'),
    acts: [
      { say: ACTS.dot, code: `${screen}_dot(20, 10, true);\n${screen}_show();` },
      { say: IDF_ACTS.bar, code: `for (int x = 0; x < ${w / 2}; x++) {\n  for (int y = 24; y < 32; y++) ${screen}_dot(x, y, true);\n}\n${screen}_show();` },
      { say: ACTS.clear, code: `memset(${screen}_dots, 0, sizeof(${screen}_dots));\n${screen}_show();` },
    ],
  };
};

/** Every other part on the I2C bus: its registers, which the datasheet of the part explains. */
const registers: Maker = (part, names) => {
  const { bus } = part;
  if (!bus?.address || names.read.pins.called.some((c) => c.address === bus.address)) return undefined;
  const wires = i2cBus(part, names);
  if (!wires) return undefined;
  const device = names.fresh('sensor');
  names.top.push(`static i2c_master_dev_handle_t ${device};

static void ${device}_start(void) {
  i2c_device_config_t device_config = {
    .dev_addr_length = I2C_ADDR_BIT_LEN_7,
    .device_address = ${hex(bus.address)},
    .scl_speed_hz = 100000,
  };
  ESP_ERROR_CHECK(i2c_master_bus_add_device(${wires.name}, &device_config, &${device}));
}`);
  const [place, data] = [names.local('place'), names.local('data')];
  return {
    include: ['driver/i2c_master.h'],
    setup: [...wires.setup, `${device}_start();`].join('\n'),
    acts: [
      { say: IDF_ACTS.readRegister, code: `uint8_t ${place} = 0x00;\nuint8_t ${data}[2];\nESP_ERROR_CHECK(i2c_master_transmit_receive(${device}, &${place}, 1, ${data}, sizeof(${data}), 100));` },
      { say: IDF_ACTS.writeRegister, code: `uint8_t ${data}[] = {0x00, 0x00};\nESP_ERROR_CHECK(i2c_master_transmit(${device}, ${data}, sizeof(${data}), 100));` },
    ],
  };
};

/** How the glass is joined to its chip: some show every colour turned over, and some count their columns from the right. */
const PANELS: [RegExp, name: string, header: string, order: string, inverted: boolean, mirrored: boolean][] = [
  [/st7789/, 'st7789', 'esp_lcd_panel_vendor.h', 'RGB', true, false],
  [/gc9a01/, 'gc9a01', 'esp_lcd_gc9a01.h', 'BGR', true, true],
  [/ili9341/, 'ili9341', 'esp_lcd_ili9341.h', 'BGR', false, true],
];
/** A display with colours on the SPI bus, over esp_lcd. */
const tft: Maker = (part, names) => {
  const { item, placed } = part;
  const kind = PANELS.find(([re]) => re.test(item.id));
  const pixels = itemScreens(item, placed.props)[0]?.pixels;
  const [data, clock, command] = [on(part, 'mosi')?.spot, on(part, 'sck')?.spot, jobOn(part, /\.command$/)];
  if (!kind || !pixels || !data || !clock || !command || has(names.read, 'spi_bus_initialize')) return undefined;
  const [, panel, header, order, inverted, mirrored] = kind;
  const [select, reset, light] = [jobOn(part, /\.select$/), jobOn(part, /\.reset$/), jobOn(part, /\.(?:light|backlight)$/)];
  const [w, h] = pixels;
  const maybe = (spot: Spot | undefined, base: string) => (spot ? pin(names, spot, base) : '-1');
  const [mosi, sck, dc, cs, rst] = [pin(names, data, 'MOSI_PIN'), pin(names, clock, 'SCK_PIN'), pin(names, command, 'DC_PIN'), maybe(select, 'CS_PIN'), maybe(reset, 'RESET_PIN')];
  const screen = names.fresh('screen');
  const lamp = light && pin(names, light, 'LIGHT_PIN');
  names.top.push(`static esp_lcd_panel_handle_t ${screen};

static void ${screen}_box(int x, int y, int width, int height, uint16_t color) {
  static uint16_t row[${w}];
  for (int i = 0; i < width; i++) row[i] = color << 8 | color >> 8;
  for (int i = 0; i < height; i++) ESP_ERROR_CHECK(esp_lcd_panel_draw_bitmap(${screen}, x, y + i, x + width, y + i + 1, row));
}

static void ${screen}_start(void) {${lamp ? `\n  gpio_reset_pin(${lamp});\n  gpio_set_direction(${lamp}, GPIO_MODE_OUTPUT);\n  gpio_set_level(${lamp}, 1);` : ''}
  spi_bus_config_t bus_config = {
    .sclk_io_num = ${sck},
    .mosi_io_num = ${mosi},
    .miso_io_num = -1,
    .quadwp_io_num = -1,
    .quadhd_io_num = -1,
    .max_transfer_sz = ${w} * 40 * sizeof(uint16_t),
  };
  ESP_ERROR_CHECK(spi_bus_initialize(SPI2_HOST, &bus_config, SPI_DMA_CH_AUTO));
  esp_lcd_panel_io_handle_t io = NULL;
  esp_lcd_panel_io_spi_config_t io_config = {
    .cs_gpio_num = ${cs},
    .dc_gpio_num = ${dc},
    .spi_mode = ${select ? 0 : 3},
    .pclk_hz = 20 * 1000 * 1000,
    .trans_queue_depth = 10,
    .lcd_cmd_bits = 8,
    .lcd_param_bits = 8,
  };
  ESP_ERROR_CHECK(esp_lcd_new_panel_io_spi((esp_lcd_spi_bus_handle_t)SPI2_HOST, &io_config, &io));
  esp_lcd_panel_dev_config_t panel_config = {
    .reset_gpio_num = ${rst},
    .rgb_ele_order = LCD_RGB_ELEMENT_ORDER_${order},
    .bits_per_pixel = 16,
  };
  ESP_ERROR_CHECK(esp_lcd_new_panel_${panel}(io, &panel_config, &${screen}));
${wakeScreen(screen, `${inverted ? `\n  ESP_ERROR_CHECK(esp_lcd_panel_invert_color(${screen}, true));` : ''}${mirrored ? `\n  ESP_ERROR_CHECK(esp_lcd_panel_mirror(${screen}, true, false));` : ''}\n  ${screen}_box(0, 0, ${w}, ${h}, 0x0000);`)}
}`);
  return {
    include: [GPIO, 'driver/spi_master.h', 'esp_lcd_panel_io.h', 'esp_lcd_panel_ops.h', header],
    setup: `${screen}_start();`,
    acts: [
      { say: IDF_ACTS.box, code: `${screen}_box(20, 20, 60, 40, 0xF800);` },
      { say: ACTS.clear, code: `${screen}_box(0, 0, ${w}, ${h}, 0x0000);` },
    ],
  };
};

const MAKERS: readonly Maker[] = [servo, encoder, pixels, distance, oled, tft, registers, buzzer, analog, pressed, switched];

const included = (source: string, header: string): boolean => new RegExp(`#\\s*include\\s*[<"]${header.replace(/[.+]/g, '\\$&')}[>"]`).test(source);

/** What the program can do with this part, and the lines that it needs for it. Nothing for a part that no driver here fits. */
export function idfKit(part: Part, read: Read, lang: 'tr' | 'en'): Kit | undefined {
  for (const make of MAKERS) {
    const names = new Names(read, lang);
    const kit = make(part, names);
    if (!kit) continue;
    const include = (kit.include ?? []).filter((h) => !included(read.source, h));
    const [defines, rest] = [names.top.filter((l) => l.startsWith('#')), names.top.filter((l) => !l.startsWith('#'))];
    const top = [defines.join('\n'), rest.map((l) => l.trim()).join('\n\n')].filter(Boolean).join('\n\n');
    return { acts: kit.acts, ...(include.length && { include }), ...(top && { top }), ...(kit.setup && { setup: kit.setup }) };
  }
  return undefined;
}

// ---- where the lines go

const LOOP = /\b(?:while\s*\(\s*(?:1|true)\s*\)|for\s*\(\s*;\s*;\s*\)|xTaskCreate\w*\s*\()/;

/** Takes the sign away and writes the action there, the rest where C wants it: at the top, and in app_main() in front of what goes on for ever. */
export function idfCompose(source: string, from: number, to: number, bodies: ReadonlyMap<string, [number, number]>, missing: Pieces, act: Act): Edit {
  const blank = source.slice(0, from) + ' '.repeat(to - from) + source.slice(to);
  const bare = mask(blank, false);
  const step = stepOf(blank, false);
  const steps = (code: string, indent: string) => code.replaceAll(/^(?: {2})+/gm, (s) => step.repeat(s.length / 2)).split('\n').map((l) => (l ? indent + l : l)).join('\n');
  const lineAt = (at: number) => source.lastIndexOf('\n', at - 1) + 1;
  const changes: Change[] = [];

  const include = [...new Set([...(missing.include ?? []), ...(act.include ?? [])])].filter((h) => !included(source, h)).map((h) => (h === 'string.h' ? `#include <${h}>` : `#include "${h}"`));
  const last = [...blank.matchAll(/^[^\S\n]*#[^\S\n]*include\b[^\n]*$/gm)].filter((m) => m.index < from).at(-1);
  const top = [...(include.length ? [include.join('\n')] : []), ...(missing.top ? [`${last || include.length ? '\n' : ''}${steps(missing.top, '')}`] : [])].join('\n');
  if (top) {
    const at = last ? last.index + last[0].length : 0;
    const behind = /^\n(?!\n)/.test(source.slice(at)) && missing.top ? '\n' : '';
    changes.push({ from: at, to: at, insert: last ? `\n${top}${behind}` : `${top}\n${missing.top ? '\n' : ''}` });
  }

  const main = bodies.get('app_main');
  const here = [...bodies].find(([, [a, b]]) => from > a && from <= b)?.[0];
  const endless = main && LOOP.exec(bare.slice(main[0], main[1]));
  const indentAt = (at: number) => /^[^\S\n]*/.exec(source.slice(lineAt(at)))![0];
  const body = act.code ?? (act.into ? `${act.into[0]} ${act.into[1]} = ${act.value};` : act.value!);
  /** In front of the endless loop, or of the line with the sign when that comes first. Else the end of app_main(). */
  const spot = main && (() => {
    const loop = endless ? main[0] + endless.index : undefined;
    const at = here === 'app_main' && (loop === undefined || from < loop) ? from : loop;
    return at === undefined ? { at: lineAt(main[1]) > main[0] ? lineAt(main[1]) : main[1], indent: step } : { at: lineAt(at) > main[0] ? lineAt(at) : at, indent: indentAt(at) || step };
  })();
  if (missing.setup && spot) changes.push({ from: spot.at, to: spot.at, insert: `${steps(missing.setup, spot.indent)}\n` });

  const text = body.replace(/^(?: {2})+/gm, (s) => step.repeat(s.length / 2));
  // Between two functions nothing can run. The lines go into app_main().
  if (!here && main && text) {
    const end = source.indexOf('\n', to);
    const alone = !source.slice(lineAt(from), from).trim() && end >= 0 && !source.slice(to, end).trim();
    changes.push(alone ? { from: lineAt(from), to: end + 1, insert: '' } : { from, to, insert: '' });
    const loop = endless && !endless[0].startsWith('xTask') ? bare.indexOf('{', main[0] + endless.index) : -1;
    const at = loop >= 0 && loop < main[1] ? loop + 1 : spot!.at;
    const inset = loop >= 0 ? indentAt(loop) + step : spot!.indent;
    changes.push({ from: at, to: at, insert: loop >= 0 ? `\n${steps(body.replace('$0', ''), inset)}` : `${steps(body.replace('$0', ''), inset)}\n` });
    return sorted(changes);
  }

  const indent = indentAt(from);
  const rows = text.split('\n');
  // Behind `if (…)` several lines stand between brackets.
  const lead = rows.filter((l) => /^[^\s}]/.test(l)).length > 1 && /(?:\)|\belse)\s*$/.test(bare.slice(lineAt(from), from));
  const inset = lead ? indent + step : indent;
  const lines = (lead ? ['{', ...rows.map((l) => inset + l), `${indent}}`] : rows.map((l, i) => (i && l ? inset + l : l))).join('\n');
  const mark = lines.indexOf('$0');
  const clean = lines.replace('$0', '');
  if (!clean) {
    const end = source.indexOf('\n', to);
    changes.push(!source.slice(lineAt(from), from).trim() && end >= 0 && !source.slice(to, end).trim() ? { from: lineAt(from), to: end + 1, insert: '' } : { from, to, insert: '' });
    return sorted(changes);
  }
  const mine: Change = { from, to, insert: clean };
  const edit = sorted([...changes, mine]);
  const before = edit.changes.slice(0, edit.changes.indexOf(mine)).reduce((n, c) => n + c.insert.length - (c.to - c.from), 0);
  return { ...edit, cursor: from + before + (mark < 0 ? clean.length : mark) };
}

/** In the order of the text. What stands at the same place keeps its order. */
const sorted = (changes: Change[]): Edit => ({ changes: changes.map((c, i) => ({ c, i })).sort((a, b) => a.c.from - b.c.from || a.c.to - b.c.to || a.i - b.i).map((x) => x.c) });

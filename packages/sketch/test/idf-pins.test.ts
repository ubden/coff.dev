import { readFileSync } from 'node:fs';
import type { Item } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import { moveProgram, pinsUsed, readPins } from '../src/index.ts';
import { Trial } from './show.ts';

/** The pins of programs for ESP-IDF: what the editor shows beside them, and what happens to them on another board. */

const item = (id: string): Item => JSON.parse(readFileSync(new URL(`../../../boards/${id}/board.json`, import.meta.url), 'utf8'));
const KIT = item('espressif/esp32-devkitc-v4');
const S3 = item('espressif/esp32-s3-devkitc-1');
const told = (source: string, board = KIT): string[] => readPins(source, board)!.asks.map((a) => `${a.by}${a.value ? `.${a.value}` : ''} ${a.pins.map((p) => p.pin).join('+')}${a.mode ? ` ${a.mode.text}` : ''}${a.open ? ' ?' : ''}`);

const ENCODER = `#include "driver/pulse_cnt.h"
#include "driver/mcpwm_prelude.h"
#define EC11_A 26
#define EC11_B GPIO_NUM_27
#define SERVO_PULSE_GPIO 18
void app_main(void) {
  pcnt_chan_config_t chan_a_config = {
    .edge_gpio_num = EC11_A,
    .level_gpio_num = EC11_B,
  };
  mcpwm_generator_config_t generator_config = { .gen_gpio_num = SERVO_PULSE_GPIO };
}`;

describe('pins in a program for ESP-IDF', () => {
  it('are found in the fields of structs, through names', () => {
    expect(told(ENCODER)).toEqual(['pcnt_chan_config_t.edge_gpio_num 26', 'pcnt_chan_config_t.level_gpio_num 27', 'mcpwm_generator_config_t.gen_gpio_num 18']);
    expect(readPins(ENCODER, KIT)!.names.map((n) => `${n.name} ${n.pin}`)).toEqual(['EC11_A 26', 'EC11_B 27', 'SERVO_PULSE_GPIO 18']);
    expect([...pinsUsed(ENCODER, KIT)].map(([id, how]) => `${id} ${Object.keys(how).join()}`)).toEqual(['GPIO26 ', 'GPIO27 ', 'GPIO18 drives,pulses']);
  });

  it('are told apart by the struct where the same name stands in many', () => {
    expect(
      told(`static void start(void) {
  ledc_channel_config_t led[2] = { { .gpio_num = 18, .duty = 0 }, { .gpio_num = GPIO_NUM_19 } };
  rmt_rx_channel_config_t rx;
  rx.gpio_num = 4;
  i2s_std_config_t std_cfg = { .clk_cfg = I2S_STD_CLK_DEFAULT_CONFIG(16000), .gpio_cfg = { .mclk = I2S_GPIO_UNUSED, .bclk = 26, .din = 32 } };
  std_cfg.gpio_cfg.ws = 25;
  ESP_ERROR_CHECK(led_strip_new_rmt_device(&(led_strip_config_t){ .strip_gpio_num = 5, .max_leds = 8 }, &rmt, &strip));
  struct lamp other = { .gpio_num = 7 };
}`),
    ).toEqual(['ledc_channel_config_t.gpio_num 18', 'ledc_channel_config_t.gpio_num 19', 'rmt_rx_channel_config_t.gpio_num 4', 'i2s_std_gpio_config_t.mclk  ?', 'i2s_std_gpio_config_t.bclk 26', 'i2s_std_gpio_config_t.din 32', 'i2s_std_gpio_config_t.ws 25', 'led_strip_config_t.strip_gpio_num 5']);
  });

  it('are found in a mask, with the mode beside it', () => {
    expect(
      told(`#define OUT_0 GPIO_NUM_18
#define OUT_1 19
#define OUTPUTS ((1ULL<<OUT_0) | (1ULL<<OUT_1))
void app_main(void) {
  gpio_config_t io_conf = {};
  io_conf.mode = GPIO_MODE_OUTPUT;
  io_conf.pin_bit_mask = OUTPUTS;
  gpio_config(&io_conf);
  io_conf.pin_bit_mask = BIT64(GPIO_NUM_4);
  io_conf.mode = GPIO_MODE_INPUT;
  gpio_config(&io_conf);
  gpio_set_level(OUT_0, 1);
}`),
    ).toEqual(['gpio_config 18 GPIO_MODE_OUTPUT', 'gpio_config 19 GPIO_MODE_OUTPUT', 'gpio_config 4 GPIO_MODE_INPUT', 'gpio_set_level 18']);
  });

  it('are known behind the channels of a chip', () => {
    const source = `void app_main(void) {
  adc_oneshot_unit_init_cfg_t cfg = { .unit_id = ADC_UNIT_1 };
  adc_oneshot_config_channel(adc, ADC_CHANNEL_6, &config);
  touch_sensor_new_channel(sens, 4, &chan, &pad);
  dac_oneshot_config_t dac = { .chan_id = DAC_CHAN_0 };
}`;
    expect(told(source)).toEqual(['adc 34', 'touch 13', 'dac 25']);
    expect(told(source, S3)).toEqual(['adc 7', 'touch 4', 'dac ']);
    expect(readPins(source, KIT)!.names).toEqual([]);
    expect(readPins(source, KIT)!.asks[0]!.writes!(35)).toBe('ADC_CHANNEL_7');
    expect(readPins(source, KIT)!.asks[0]!.writes!(18)).toBeUndefined();
    // Two units: the name alone does not say which one.
    expect(told('int a = ADC_UNIT_1, b = ADC_UNIT_2, c = ADC_CHANNEL_0;')).toEqual([]);
  });

  it('are still read while somebody writes', () => {
    expect(told('void app_main(void) {\n  spi_bus_config_t bus = {\n    .mosi_io_num = 23\n    .sclk_io_num = 18,\n  };\n}')).toEqual(['spi_bus_config_t.mosi_io_num 23', 'spi_bus_config_t.sclk_io_num 18']);
  });

  it('gives the address of a part on the I2C bus', () => {
    const { called } = readPins('#define OLED 0x3C\nvoid app_main(void) { i2c_device_config_t dev = { .device_address = OLED, .scl_speed_hz = 400000 }; }', KIT)!;
    expect(called.map((c) => [c.by, c.address])).toEqual([['i2c_device_config_t', 0x3c]]);
  });

  it('are written anew for another board', () => {
    const moved = moveProgram('void app_main(void) {\n  gpio_set_level(GPIO_NUM_18, 1);\n  pcnt_chan_config_t c = { .edge_gpio_num = 26 };\n  adc_oneshot_config_channel(adc, ADC_CHANNEL_6, &config);\n}', KIT, S3, [['GPIO18', 'GPIO12'], ['GPIO26', 'GPIO13'], ['GPIO34', 'GPIO5']], 'en');
    expect(moved.code).toBe('void app_main(void) {\n  gpio_set_level(GPIO_NUM_12, 1);\n  pcnt_chan_config_t c = { .edge_gpio_num = 13 };\n  adc_oneshot_config_channel(adc, ADC_CHANNEL_4, &config);\n}');
    expect(moved.left).toEqual([]);
  });
});

describe('the numbers of a board that counts in two ways', () => {
  // The Arduino core of the Nano ESP32 counts as the header is printed, ESP-IDF counts as the chip does.
  const NANO = 'arduino/nano-esp32';

  it('are those of the chip in a program for ESP-IDF', () => {
    const light = 'void app_main(void) { gpio_set_direction(48, GPIO_MODE_OUTPUT); gpio_set_level(48, 1); }';
    expect(told(light, item(NANO)).every((t) => t.startsWith('pin 48') || t.includes('48'))).toBe(true);
    expect([...pinsUsed(light, item(NANO)).keys()]).toEqual(['D13']);
    expect([...pinsUsed('void setup() { pinMode(48, OUTPUT); }\nvoid loop() {}', item(NANO)).keys()]).not.toContain('D13');
  });

  it('reach the pins of the board when it runs', () => {
    const t = new Trial({ u: NANO, d: 'generic/ssd1306-128x64-i2c' }, ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:A4 d:SDA', 'u:A5 d:SCL'], `#include <stdio.h>
#include "driver/gpio.h"
#include "driver/i2c_master.h"
void app_main(void) {
  gpio_reset_pin(48);
  gpio_set_direction(48, GPIO_MODE_OUTPUT);
  gpio_set_level(48, 1);
  i2c_master_bus_config_t c = { .i2c_port = -1, .sda_io_num = 11, .scl_io_num = 12, .clk_source = I2C_CLK_SRC_DEFAULT, .glitch_ignore_cnt = 7, .flags.enable_internal_pullup = true };
  i2c_master_bus_handle_t bus;
  ESP_ERROR_CHECK(i2c_new_master_bus(&c, &bus));
  printf("found %d\\n", i2c_master_probe(bus, 0x3c, 100) == ESP_OK);
}`).run(0.5);
    expect(t.text).toContain('found 1');
    expect(t.board.hands.get('D13')).toBe('high');
  });
});

import { expect, test } from 'vitest';
import { Trial } from './show.ts';

/** Components that people add to ESP-IDF projects: espressif/button, espressif/knob and espressif/servo. */

const ESP32 = 'espressif/esp32-devkitc-v4';
const plain = (text: string): string => text.replace(/^([EWI]) \(\d+\)/gm, '$1');

const BUTTON = `
#include <stdio.h>
#include "iot_button.h"
#include "button_gpio.h"
static void cb(void *arg, void *data) {
  button_event_t event = iot_button_get_event((button_handle_t)arg);
  printf("%s %s %d %lu\\n", (const char *)data, iot_button_get_event_str(event), iot_button_get_repeat((button_handle_t)arg), iot_button_get_pressed_time((button_handle_t)arg));
}
`;
const press = (t: Trial, seconds: number): void => {
  t.hold('u', { pressed: ['GPIO0'] }).run(seconds);
  t.hold('u', { pressed: [] }).run(0.1);
};

test('iot_button tells clicks, double clicks and long presses apart', () => {
  const t = new Trial({ u: ESP32 }, [], `${BUTTON}
void app_main(void) {
  const button_config_t btn_cfg = {0};
  const button_gpio_config_t btn_gpio_cfg = { .gpio_num = 0, .active_level = 0 };
  button_handle_t btn = NULL;
  ESP_ERROR_CHECK(iot_button_new_gpio_device(&btn_cfg, &btn_gpio_cfg, &btn));
  iot_button_register_cb(btn, BUTTON_SINGLE_CLICK, NULL, cb, "a");
  iot_button_register_cb(btn, BUTTON_DOUBLE_CLICK, NULL, cb, "a");
  button_event_args_t args = { .multiple_clicks.clicks = 3 };
  iot_button_register_cb(btn, BUTTON_MULTIPLE_CLICK, &args, cb, "three");
  button_event_args_t two = { .long_press.press_time = 2000 };
  iot_button_register_cb(btn, BUTTON_LONG_PRESS_START, NULL, cb, "long");
  iot_button_register_cb(btn, BUTTON_LONG_PRESS_START, &two, cb, "longer");
  iot_button_register_cb(btn, BUTTON_LONG_PRESS_UP, NULL, cb, "a");
}`);
  const since = (): string => {
    const text = t.text.slice(seen);
    seen = t.text.length;
    return plain(text).trim();
  };
  let seen = 0;
  t.run(0.1);
  expect(since()).toBe('I button: IoT Button Version: 4.2.3');
  press(t, 0.08);
  t.run(0.3);
  expect(since()).toMatch(/^a BUTTON_SINGLE_CLICK 1 \d+$/);
  press(t, 0.08);
  press(t, 0.08);
  t.run(0.3);
  expect(since()).toMatch(/^a BUTTON_DOUBLE_CLICK 2 \d+$/);
  for (let i = 0; i < 3; i++) press(t, 0.06);
  t.run(0.3);
  expect(since()).toMatch(/^three BUTTON_MULTIPLE_CLICK 3 \d+$/);
  press(t, 1.7);
  expect(since()).toMatch(/^long BUTTON_LONG_PRESS_START 1 1500\na BUTTON_LONG_PRESS_UP 1 \d+$/);
  press(t, 2.2);
  expect(since()).toMatch(/^long BUTTON_LONG_PRESS_START 1 1500\nlonger BUTTON_LONG_PRESS_START 1 2000\na BUTTON_LONG_PRESS_UP 1 \d+$/);
});

test('version 3 of iot_button works as well', () => {
  const t = new Trial({ u: ESP32 }, [], `#include <stdio.h>
#include "iot_button.h"
static void down(void *button_handle, void *usr_data) { printf("down %d\\n", (int)usr_data); }
void app_main(void) {
  button_config_t cfg = { .type = BUTTON_TYPE_GPIO, .long_press_time = CONFIG_BUTTON_LONG_PRESS_TIME_MS, .short_press_time = CONFIG_BUTTON_SHORT_PRESS_TIME_MS, .gpio_button_config = { .gpio_num = 0, .active_level = 0 } };
  button_handle_t btn = iot_button_create(&cfg);
  iot_button_register_cb(btn, BUTTON_PRESS_DOWN, down, (void *)7);
}`).run(0.1);
  press(t, 0.1);
  expect(t.text).toContain('down 7');
});

test('iot_knob counts an encoder: both pins change twice in each notch', () => {
  const t = new Trial({ u: ESP32, k: 'generic/rotary-encoder-ky-040' }, ['u:3V3 k:VCC', 'u:GND1 k:GND', 'u:GPIO26 k:CLK', 'u:GPIO27 k:DT'], `#include <stdio.h>
#include "iot_knob.h"
static knob_handle_t knob;
static void turned(void *arg, void *data) { printf("%s %d\\n", (const char *)data, iot_knob_get_count_value(knob)); }
void app_main(void) {
  knob_config_t cfg = { .default_direction = 0, .gpio_encoder_a = 26, .gpio_encoder_b = 27 };
  knob = iot_knob_create(&cfg);
  iot_knob_register_cb(knob, KNOB_LEFT, turned, "left");
  iot_knob_register_cb(knob, KNOB_RIGHT, turned, "right");
}`).run(0.2);
  expect(plain(t.text)).toBe('I Knob: Iot Knob Config Succeed, encoder A:26, encoder B:27, direction:0, Version: 1.1.0');
  t.sense('k', { notches: 2 }).run(0.5);
  t.sense('k', { notches: 1 }).run(0.5);
  expect(t.text.split('\n').slice(1)).toEqual(['right 1', 'right 2', 'right 3', 'right 4', 'left 3', 'left 2']);
});

const TURN = `#include <stdio.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "iot_servo.h"
`;
test.each([
  ['1', `servo_config_t cfg = SERVO_CONFIG_DEFAULT(LEDC_LOW_SPEED_MODE, LEDC_TIMER_0, LEDC_CHANNEL_0, GPIO_NUM_18);
  servo_handle_t servo = NULL;
  ESP_ERROR_CHECK(iot_servo_new(&cfg, &servo));
  ESP_ERROR_CHECK(iot_servo_write_angle(servo, 90));
  float angle;
  iot_servo_read_angle(servo, &angle);
  printf("%.0f\\n", angle);
  printf("%s\\n", esp_err_to_name(iot_servo_write_angle(servo, 200)));`],
  ['0.1', `servo_config_t cfg = { .max_angle = 180, .min_width_us = 500, .max_width_us = 2500, .freq = 50, .timer_number = LEDC_TIMER_0, .channels = { .servo_pin = { 18 }, .ch = { LEDC_CHANNEL_0 } }, .channel_number = 1 };
  ESP_ERROR_CHECK(iot_servo_init(LEDC_LOW_SPEED_MODE, &cfg));
  ESP_ERROR_CHECK(iot_servo_write_angle(LEDC_LOW_SPEED_MODE, 0, 90.0f));
  float angle;
  iot_servo_read_angle(LEDC_LOW_SPEED_MODE, 0, &angle);
  printf("%.0f\\n", angle);`],
])('iot_servo of version %s turns a servo', (version, code) => {
  const t = new Trial({ u: ESP32, s: 'towerpro/sg90' }, ['u:5V s:VCC', 'u:GND1 s:GND', 'u:GPIO18 s:Signal'], `${TURN}void app_main(void) {\n  ${code}\n}`).run(1);
  const [angle, error, name] = plain(t.text).split('\n');
  expect(Number(angle)).toBeGreaterThan(87);
  expect(Number(angle)).toBeLessThan(91);
  // 1500 microseconds are a little more than the middle of this servo.
  expect(t.rig.bench.turn('s')!.shows).toBeGreaterThan(92);
  expect(t.rig.bench.turn('s')!.shows).toBeLessThan(97);
  if (version === '1') expect([error, name]).toEqual(['E servo: iot_servo_write_angle(209): Angle out of servo range', 'ESP_ERR_INVALID_ARG']);
});

test.each([
  ['driver/twai.h', 'The CAN bus (TWAI) is not here'],
  ['ulp_lp_core.h', 'Wake up with esp_sleep.h'],
  ['esp32/ulp.h', 'Wake up with esp_sleep.h'],
  ['button_adc.h', 'esp_adc/adc_oneshot.h'],
  ['lvgl.h', 'LVGL is not here'],
])('%s says what to do instead', (header, text) => {
  expect(() => new Trial({ u: ESP32 }, [], `#include "${header}"\nvoid app_main(void) {}`)).toThrow(text);
});

import { expect, test } from 'vitest';
import { Trial } from './show.ts';

/** The parts of ESP-IDF that give a voltage or feel one: DAC, sigma-delta, the thermometer in the chip, pins that sleep. */

const IDF = '#include <stdio.h>\n#include "freertos/FreeRTOS.h"\n#include "freertos/task.h"\n#include "driver/gpio.h"\n#include "esp_err.h"\n#include "esp_log.h"\n';
const ADC = `#include "esp_adc/adc_oneshot.h"
static adc_oneshot_unit_handle_t adc;
static void adc_up(adc_channel_t channel) {
  adc_oneshot_unit_init_cfg_t unit = { .unit_id = ADC_UNIT_1 };
  ESP_ERROR_CHECK(adc_oneshot_new_unit(&unit, &adc));
  adc_oneshot_chan_cfg_t how = { .atten = ADC_ATTEN_DB_12, .bitwidth = ADC_BITWIDTH_DEFAULT };
  ESP_ERROR_CHECK(adc_oneshot_config_channel(adc, channel, &how));
}
static int look(adc_channel_t channel) { int raw = 0; adc_oneshot_read(adc, channel, &raw); return raw; }
`;
const ESP32 = 'espressif/esp32-devkitc-v4';
const plain = (text: string): string => text.replace(/\u001b\[[\d;]*m/g, '').replace(/^([EWI]) \(\d+\)/gm, '$1').replaceAll('\r', '');

test('the DAC gives a voltage in between', () => {
  const t = new Trial({ u: ESP32 }, ['u:GPIO25 u:GPIO34'], `${IDF}${ADC}#include "driver/dac_oneshot.h"
void app_main(void) {
  adc_up(ADC_CHANNEL_6);
  dac_oneshot_handle_t dac, other;
  dac_oneshot_config_t config = { .chan_id = DAC_CHAN_0 };
  ESP_ERROR_CHECK(dac_oneshot_new_channel(&config, &dac));
  for (int i = 0; i < 4; i++) {
    ESP_ERROR_CHECK(dac_oneshot_output_voltage(dac, i * 64));
    vTaskDelay(pdMS_TO_TICKS(20));
    printf("%d %d\\n", i, look(ADC_CHANNEL_6));
  }
  printf("%s\\n", esp_err_to_name(dac_oneshot_new_channel(&config, &other)));
  config.chan_id = 2;
  printf("%s\\n", esp_err_to_name(dac_oneshot_new_channel(&config, &other)));
  ESP_ERROR_CHECK(dac_oneshot_del_channel(dac));
}`).run(0.5);
  const text = plain(t.text);
  const all = [...text.matchAll(/^\d (\d+)$/gm)].map((x) => Number(x[1]));
  expect(all).toHaveLength(4);
  for (const [i, v] of all.entries()) expect(Math.abs(v - (i * 64 * 4095) / 255)).toBeLessThan(160);
  expect(text).toContain('E dac_common: dac channel 0 has been registered by dac oneshot');
  expect(text).toContain('E dac_oneshot: dac_oneshot_new_channel(45): register dac channel 0 failed');
  expect(text).toContain('E dac_oneshot: dac_oneshot_new_channel(36): invalid dac channel id');
  expect(text).toMatch(/ESP_ERR_INVALID_STATE\n[\s\S]*ESP_ERR_INVALID_ARG/);
});

test('a wave of the DAC goes up and down, half as high with 6 dB less', () => {
  const t = new Trial({ u: ESP32 }, ['u:GPIO25 u:GPIO34', 'u:GPIO26 u:GPIO35'], `${IDF}${ADC}#include "driver/dac_cosine.h"
void app_main(void) {
  adc_up(ADC_CHANNEL_6);
  adc_up_(ADC_CHANNEL_7);
  dac_cosine_handle_t one, two;
  dac_cosine_config_t first = { .chan_id = DAC_CHAN_0, .freq_hz = 200, .clk_src = DAC_COSINE_CLK_SRC_DEFAULT, .offset = 0, .phase = DAC_COSINE_PHASE_0, .atten = DAC_COSINE_ATTEN_DEFAULT, .flags.force_set_freq = false };
  dac_cosine_config_t second = { .chan_id = DAC_CHAN_1, .freq_hz = 200, .clk_src = DAC_COSINE_CLK_SRC_DEFAULT, .offset = 0, .phase = DAC_COSINE_PHASE_180, .atten = DAC_COSINE_ATTEN_DB_6, .flags.force_set_freq = false };
  ESP_ERROR_CHECK(dac_cosine_new_channel(&first, &one));
  ESP_ERROR_CHECK(dac_cosine_new_channel(&second, &two));
  ESP_ERROR_CHECK(dac_cosine_start(one));
  ESP_ERROR_CHECK(dac_cosine_start(two));
  int low[2] = { 9999, 9999 }, high[2] = { 0, 0 };
  for (int i = 0; i < 400; i++) for (int k = 0; k < 2; k++) {
    int v = look(k ? ADC_CHANNEL_7 : ADC_CHANNEL_6);
    if (v < low[k]) low[k] = v;
    if (v > high[k]) high[k] = v;
  }
  printf("%d %d %d %d\\n", low[0], high[0], low[1], high[1]);
  printf("%s\\n", esp_err_to_name(dac_cosine_start(one)));
  printf("%s\\n", esp_err_to_name(dac_cosine_del_channel(one)));
  first.freq_hz = 100;
  printf("%s\\n", esp_err_to_name(dac_cosine_new_channel(&first, &one)));
}`.replace('adc_up_(ADC_CHANNEL_7)', 'adc_oneshot_chan_cfg_t how = { .atten = ADC_ATTEN_DB_12, .bitwidth = ADC_BITWIDTH_DEFAULT }; adc_oneshot_config_channel(adc, ADC_CHANNEL_7, &how)')).run(0.5);
  const text = plain(t.text);
  const [a, b, c, d] = /^(\d+) (\d+) (\d+) (\d+)$/m.exec(text)!.slice(1).map(Number) as [number, number, number, number];
  expect(a).toBeLessThan(150);
  expect(b).toBeGreaterThan(3900);
  expect(Math.abs(c - 1024)).toBeLessThan(200);
  expect(Math.abs(d - 3072)).toBeLessThan(200);
  expect(text).toContain('dac_cosine_start(110): the dac channel has already started');
  expect(text).toContain('dac_cosine_del_channel(93): the dac cosine generator is not stopped yet');
  expect(text).toContain('dac_cosine_new_channel(47): The cosine wave frequency is too low');
  expect(text).toContain('ESP_ERR_NOT_SUPPORTED');
});

test('the DAC plays a list, over and over or with a function that fills it', () => {
  const t = new Trial({ u: ESP32 }, ['u:GPIO25 u:GPIO34'], `${IDF}${ADC}#include "driver/dac_continuous.h"
static uint8_t steps[1000];
static size_t place;
static volatile int done;
static bool fill(dac_continuous_handle_t handle, const dac_event_data_t *event, void *user_data) {
  static uint8_t flat[256];
  size_t loaded = 0;
  for (int i = 0; i < 256; i++) flat[i] = 200;
  dac_continuous_write_asynchronously(handle, event->buf, event->buf_size, flat, sizeof(flat), &loaded);
  done++;
  return false;
}
void app_main(void) {
  adc_up(ADC_CHANNEL_6);
  for (int i = 0; i < 1000; i++) steps[i] = i < 500 ? 50 : 150;
  dac_continuous_handle_t dac;
  dac_continuous_config_t config = { .chan_mask = DAC_CHANNEL_MASK_CH0, .desc_num = 4, .buf_size = 2048, .freq_hz = 20000, .offset = 0, .clk_src = DAC_DIGI_CLK_SRC_DEFAULT, .chan_mode = DAC_CHANNEL_MODE_SIMUL };
  ESP_ERROR_CHECK(dac_continuous_new_channels(&config, &dac));
  size_t loaded = 0;
  printf("%s\\n", esp_err_to_name(dac_continuous_write(dac, steps, sizeof(steps), &loaded, -1)));
  ESP_ERROR_CHECK(dac_continuous_enable(dac));
  // 1000 numbers take 50 ms, and the same list again and again has both halves in turns.
  ESP_ERROR_CHECK(dac_continuous_write_cyclically(dac, steps, sizeof(steps), &loaded));
  printf("loaded %d\\n", (int)loaded);
  vTaskDelay(1);
  for (int i = 0; i < 8; i++) { vTaskDelay(pdMS_TO_TICKS(20)); printf("c %d\\n", look(ADC_CHANNEL_6)); }
  ESP_ERROR_CHECK(dac_continuous_disable(dac));
  dac_event_callbacks_t calls = { .on_convert_done = fill, .on_stop = NULL };
  printf("%s\\n", esp_err_to_name(dac_continuous_start_async_writing(dac)));
  ESP_ERROR_CHECK(dac_continuous_register_event_callback(dac, &calls, NULL));
  ESP_ERROR_CHECK(dac_continuous_enable(dac));
  ESP_ERROR_CHECK(dac_continuous_start_async_writing(dac));
  vTaskDelay(pdMS_TO_TICKS(500));
  printf("f %d %d\\n", look(ADC_CHANNEL_6), done);
  ESP_ERROR_CHECK(dac_continuous_stop_async_writing(dac));
  ESP_ERROR_CHECK(dac_continuous_disable(dac));
  ESP_ERROR_CHECK(dac_continuous_del_channels(dac));
}`).run(2);
  const text = plain(t.text);
  expect(text).toContain('dac_continuous: dac_continuous_write(584): This set of DAC channels has not been enabled');
  expect(text).toContain('loaded 1000');
  const seen = [...text.matchAll(/^c (\d+)$/gm)].map((x) => Math.round((Number(x[1]) * 255) / 4095 / 10) * 10);
  expect(new Set(seen)).toEqual(new Set([50, 150]));
  expect(text).toContain('dac_continuous has not been enabled'.replace('_', ' '));
  const [, v, n] = /^f (\d+) (\d+)$/m.exec(text)!;
  expect(Math.abs((Number(v) * 255) / 4095 - 200)).toBeLessThan(10);
  // At first four buffers of 1024 zeros, then those with 256 numbers.
  expect(Number(n)).toBeGreaterThan(20);
});

test('sigma-delta pulses are as close together as the number says', () => {
  const t = new Trial({ u: 'espressif/esp32-c3-devkitm-1' }, [], `${IDF}#include "driver/sdm.h"
void app_main(void) {
  sdm_channel_handle_t one = NULL, more[4];
  sdm_config_t config = { .clk_src = SDM_CLK_SRC_DEFAULT, .gpio_num = 4, .sample_rate_hz = 1 * 1000 * 1000 };
  ESP_ERROR_CHECK(sdm_new_channel(&config, &one));
  ESP_ERROR_CHECK(sdm_channel_enable(one));
  ESP_ERROR_CHECK(sdm_channel_set_pulse_density(one, -90));
  vTaskDelay(pdMS_TO_TICKS(500));
  ESP_ERROR_CHECK(sdm_channel_set_pulse_density(one, 90));
  vTaskDelay(pdMS_TO_TICKS(500));
  for (int i = 0; i < 4; i++) { config.gpio_num = 5 + i; printf("%s\\n", esp_err_to_name(sdm_new_channel(&config, &more[i]))); }
}`);
  t.run(0.4);
  expect(t.board.hands.get('GPIO4')).toEqual({ duty: 38 / 256, hertz: expect.closeTo((1e6 * 38) / 256, 3) as number });
  t.run(0.5);
  expect(t.board.hands.get('GPIO4')).toMatchObject({ duty: 218 / 256 });
  t.run(0.3);
  expect(plain(t.text)).toContain('sdm: sdm_register_to_group(167): no free channels');
  expect(plain(t.text)).toContain('ESP_ERR_NOT_FOUND');
});

test('the thermometer in the chip, and a message on the chip that has none', () => {
  const source = `${IDF}#include "driver/temperature_sensor.h"
void app_main(void) {
  temperature_sensor_handle_t sensor = NULL;
  temperature_sensor_config_t config = TEMPERATURE_SENSOR_CONFIG_DEFAULT(10, 50);
  ESP_ERROR_CHECK(temperature_sensor_install(&config, &sensor));
  float value = 0;
  printf("%s\\n", esp_err_to_name(temperature_sensor_get_celsius(sensor, &value)));
  ESP_ERROR_CHECK(temperature_sensor_enable(sensor));
  ESP_ERROR_CHECK(temperature_sensor_get_celsius(sensor, &value));
  printf("Temperature value %.02f C\\n", value);
}`;
  const t = new Trial({ u: 'espressif/esp32-s3-devkitc-1' }, [], source).run(0.2);
  expect(plain(t.text)).toContain('I temperature_sensor: Range [-10°C ~ 80°C], error < 1°C');
  expect(plain(t.text)).toContain('temperature_sensor_get_celsius(297): tsens not enabled yet');
  expect(plain(t.text)).toMatch(/Temperature value (39|40|41)\.\d\d C/);
  expect(() => new Trial({ u: ESP32 }, [], source)).toThrow(/temperature sensor/);
});

test('a pin that is held keeps its level while the chip sleeps', () => {
  const t = new Trial({ u: ESP32 }, [], `${IDF}#include "driver/rtc_io.h"
#include "esp_sleep.h"
void app_main(void) {
  printf("%d %d %s\\n", rtc_gpio_is_valid_gpio(4), rtc_gpio_is_valid_gpio(18), esp_err_to_name(rtc_gpio_init(18)));
  ESP_ERROR_CHECK(rtc_gpio_init(4));
  ESP_ERROR_CHECK(rtc_gpio_set_direction(4, RTC_GPIO_MODE_OUTPUT_ONLY));
  ESP_ERROR_CHECK(rtc_gpio_set_level(4, 1));
  ESP_ERROR_CHECK(rtc_gpio_hold_en(4));
  gpio_set_direction(GPIO_NUM_18, GPIO_MODE_OUTPUT);
  gpio_set_level(GPIO_NUM_18, 1);
  esp_sleep_enable_timer_wakeup(5000000);
  vTaskDelay(10);
  esp_deep_sleep_start();
}`).run(1);
  expect(plain(t.text)).toContain('1 0 ESP_ERR_INVALID_ARG');
  expect(plain(t.text)).toContain('E RTCIO: rtc_gpio_init(46): RTCIO number error');
  expect(t.board.hands.get('GPIO4')).toBe('high');
  expect(t.board.hands.get('GPIO18')).toBeUndefined();
});

test('dedicated pins change all at once', () => {
  const t = new Trial({ u: 'espressif/esp32-s3-devkitc-1' }, ['u:GPIO4 u:GPIO10', 'u:GPIO5 u:GPIO11'], `${IDF}#include "driver/dedic_gpio.h"
void app_main(void) {
  const int out_pins[] = { 4, 5, 6 };
  const int in_pins[] = { 10, 11 };
  dedic_gpio_bundle_handle_t out = NULL, in = NULL;
  dedic_gpio_bundle_config_t config = { .gpio_array = out_pins, .array_size = sizeof(out_pins) / sizeof(out_pins[0]), .flags = { .out_en = 1 } };
  ESP_ERROR_CHECK(dedic_gpio_new_bundle(&config, &out));
  dedic_gpio_bundle_config_t listen = { .gpio_array = in_pins, .array_size = 2, .flags = { .in_en = 1 } };
  ESP_ERROR_CHECK(dedic_gpio_new_bundle(&listen, &in));
  for (int i = 0; i < 4; i++) {
    dedic_gpio_bundle_write(out, 0x3, i);
    printf("%d %d\\n", (int)dedic_gpio_bundle_read_out(out), (int)dedic_gpio_bundle_read_in(in));
  }
}`).run(0.2);
  expect(plain(t.text)).toContain('0 0\n1 1\n2 2\n3 3');
});

test('the sensor of an ESP32-C6 calls the program when it is too warm', () => {
  const source = (high: number): string => `${IDF}#include "driver/temperature_sensor.h"
static volatile int seen;
static bool hot(temperature_sensor_handle_t sensor, const temperature_sensor_threshold_event_data_t *edata, void *user_data) {
  if (edata->intr_condition == TEMPERATURE_VAL_HIGHER_THAN_HIGH_THRESHOLD) seen = edata->celsius_value;
  return false;
}
void app_main(void) {
  temperature_sensor_handle_t sensor = NULL;
  temperature_sensor_config_t config = TEMPERATURE_SENSOR_CONFIG_DEFAULT(10, 50);
  ESP_ERROR_CHECK(temperature_sensor_install(&config, &sensor));
  temperature_sensor_event_callbacks_t cbs = { .on_threshold = hot };
  ESP_ERROR_CHECK(temperature_sensor_register_callbacks(sensor, &cbs, NULL));
  temperature_sensor_abs_threshold_config_t limits = { .high_threshold = ${high}, .low_threshold = -10 };
  ESP_ERROR_CHECK(temperature_sensor_set_absolute_threshold(sensor, &limits));
  ESP_ERROR_CHECK(temperature_sensor_enable(sensor));
  vTaskDelay(pdMS_TO_TICKS(50));
  printf("seen %d\\n", seen);
}`;
  const C6 = 'espressif/esp32-c6-devkitc-1';
  expect(new Trial({ u: C6 }, [], source(30)).run(0.2).text).toContain('seen 40');
  const calm = new Trial({ u: C6 }, [], source(50)).run(0.2);
  expect(calm.text).toContain('seen 0');
  expect(JSON.stringify(calm.notes)).toContain('on_threshold');
  expect(() => new Trial({ u: 'espressif/esp32-s3-devkitc-1' }, [], source(30)).run(0.2)).toThrow(/cannot watch limits/);
});

import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

/** What programs in the manner of the official examples call beside the big drivers. */

const ESP32 = 'espressif/esp32-devkitc-v4';
const run = (headers: string, body: string, seconds = 0.5): Trial => new Trial({ u: ESP32 }, [], `#include <stdio.h>\n#include <string.h>\n${headers}\nvoid app_main(void) {\n${body}\n}`).run(seconds);

describe('letters of an address', () => {
  const HEAD = '#include "protocol_examples_utils.h"';
  it('are written with %, and read again', () => {
    const t = run(HEAD, 'char a[40] = {0}, b[40] = {0}; uint32_t n = example_uri_encode(a, "red & 5 m~", 10); printf("%lu %s\\n", n, a); example_uri_decode(b, a, strlen(a)); printf("%s\\n", b); example_uri_decode(b, "50%zz%4", 7); printf("%s\\n", b);');
    expect(t.text.split('\n')).toEqual(['18 red%20%26%205%20m~', 'red & 5 m~', '50%zz%4']);
  });
  it('need room for three letters in place of one', () => {
    expect(() => run(HEAD, 'char a[8]; example_uri_encode(a, "a b c d", 7);')).toThrow('%20');
  });
});

it('the sums of esp_tls_crypto.h', () => {
  const t = run('#include "esp_tls_crypto.h"', 'unsigned char s[20], b[32]; size_t n = 0; esp_crypto_sha1((const unsigned char *)"abc", 3, s); printf("%02x%02x\\n", s[0], s[19]); esp_crypto_base64_encode(b, sizeof(b), &n, (const unsigned char *)"tea", 3); printf("%.*s\\n", (int)n, b);');
  expect(t.text.split('\n')).toEqual(['a99d', 'dGVh']);
});

it('a program that reads the analog samples late gets those that fitted, and then hears that there are no more', () => {
  const t = run(
    '#include "freertos/FreeRTOS.h"\n#include "freertos/task.h"\n#include "esp_adc/adc_continuous.h"',
    `adc_continuous_handle_t h; adc_continuous_handle_cfg_t c = { .max_store_buf_size = 1024, .conv_frame_size = 256 };
ESP_ERROR_CHECK(adc_continuous_new_handle(&c, &h));
adc_digi_pattern_config_t p = { .atten = ADC_ATTEN_DB_12, .channel = ADC_CHANNEL_6, .unit = ADC_UNIT_1, .bit_width = ADC_BITWIDTH_12 };
adc_continuous_config_t d = { .pattern_num = 1, .adc_pattern = &p, .sample_freq_hz = 20000, .conv_mode = ADC_CONV_SINGLE_UNIT_1, .format = ADC_DIGI_OUTPUT_FORMAT_TYPE1 };
ESP_ERROR_CHECK(adc_continuous_config(h, &d)); ESP_ERROR_CHECK(adc_continuous_start(h));
vTaskDelay(pdMS_TO_TICKS(200));
static uint8_t out[256]; uint32_t got = 0; int reads = 0;
while (adc_continuous_read(h, out, 256, &got, 0) == ESP_OK) reads++;
printf("%d\\n", reads); ESP_ERROR_CHECK(adc_continuous_stop(h)); ESP_ERROR_CHECK(adc_continuous_deinit(h));`,
  );
  expect(t.text).toBe('4');
  expect(t.notes.join()).toContain('max_store_buf_size');
});

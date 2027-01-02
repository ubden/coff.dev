import { expect, test } from 'vitest';
import { Trial } from './show.ts';

/** driver/i2s_std.h and driver/i2s_pdm.h: a tone for an amplifier, and a microphone. */

const PARTS = { u: 'espressif/esp32-devkitc-v4', a: 'adafruit/max98357a-breakout', s: 'generic/speaker-8ohm' };
const WIRES = ['u:5V a:Vin', 'u:GND1 a:GND', 'u:GPIO26 a:BCLK', 'u:GPIO25 a:LRC', 'u:GPIO22 a:DIN', 'a:SPK+ s:+', 'a:SPK- s:-'];
const HEAD = `#include <stdio.h>
#include <math.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "driver/i2s_std.h"
#include "esp_log.h"
static i2s_chan_handle_t tx_chan, rx_chan;
`;
const plain = (text: string): string => text.replace(/^([EWI]) \(\d+\)/gm, '$1');

test('a tone goes out with the calls of the official example', () => {
  const t = new Trial(PARTS, WIRES, `${HEAD}
#define RATE 16000
static int sent;
static bool gone(i2s_chan_handle_t handle, i2s_event_data_t *event, void *user_ctx) { sent += event->size; return false; }
static void write_task(void *args) {
  int16_t *buf = (int16_t *)calloc(512, sizeof(int16_t));
  assert(buf);
  size_t bytes = 1024;
  while (bytes == 1024) ESP_ERROR_CHECK(i2s_channel_preload_data(tx_chan, buf, 1024, &bytes));
  printf("last preload %d\\n", bytes);
  printf("%s\\n", esp_err_to_name(i2s_channel_write(tx_chan, buf, 1024, &bytes, 10)));
  ESP_ERROR_CHECK(i2s_channel_enable(tx_chan));
  float phase = 0;
  while (1) {
    for (int i = 0; i < 512; i += 2) {
      buf[i] = buf[i + 1] = 8000 * sinf(phase);
      phase += 2 * M_PI * 440 / RATE;
    }
    if (i2s_channel_write(tx_chan, buf, 1024, &bytes, 1000) != ESP_OK || bytes != 1024) printf("write failed\\n");
  }
}
void app_main(void) {
  i2s_chan_config_t chan_cfg = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_AUTO, I2S_ROLE_MASTER);
  chan_cfg.auto_clear = true;
  ESP_ERROR_CHECK(i2s_new_channel(&chan_cfg, &tx_chan, NULL));
  i2s_std_config_t std_cfg = {
    .clk_cfg = I2S_STD_CLK_DEFAULT_CONFIG(RATE),
    .slot_cfg = I2S_STD_PHILIPS_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO),
    .gpio_cfg = { .mclk = I2S_GPIO_UNUSED, .bclk = GPIO_NUM_26, .ws = GPIO_NUM_25, .dout = GPIO_NUM_22, .din = I2S_GPIO_UNUSED, .invert_flags = { .mclk_inv = false, .bclk_inv = false, .ws_inv = false } },
  };
  ESP_ERROR_CHECK(i2s_channel_init_std_mode(tx_chan, &std_cfg));
  i2s_event_callbacks_t cbs = { .on_sent = gone };
  ESP_ERROR_CHECK(i2s_channel_register_event_callback(tx_chan, &cbs, NULL));
  xTaskCreate(write_task, "write", 4096, NULL, 5, NULL);
  vTaskDelay(pdMS_TO_TICKS(400));
  printf("sent %d\\n", sent);
}`).run(0.5);
  const [preload, error, name, sent] = plain(t.text).split('\n');
  expect(preload).toBe('last preload 640');
  expect(error).toBe('E i2s_common: i2s_channel_write(1317): The channel is not enabled');
  expect(name).toBe('ESP_ERR_INVALID_STATE');
  // 64,000 bytes in a second, for a little less than 0.39 s.
  expect(Number(sent!.slice(5))).toBeGreaterThan(22_000);
  expect(Number(sent!.slice(5))).toBeLessThan(25_600);
  expect(t.rig.bench.sound('s')!.hertz).toBeGreaterThan(425);
  expect(t.rig.bench.sound('s')!.hertz).toBeLessThan(455);
});

test('a microphone is read, and two channels share a unit as on the chip', () => {
  const t = new Trial({ u: 'espressif/esp32-s3-devkitc-1', m: 'generic/inmp441-module' }, ['u:3V3_1 m:VDD', 'u:GND1 m:GND', 'u:GPIO4 m:SCK', 'u:GPIO5 m:WS', 'u:GPIO6 m:SD', 'm:L/R u:GND2'], `${HEAD}
void app_main(void) {
  i2s_chan_config_t chan_cfg = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_0, I2S_ROLE_MASTER);
  ESP_ERROR_CHECK(i2s_new_channel(&chan_cfg, NULL, &rx_chan));
  ESP_ERROR_CHECK(i2s_new_channel(&chan_cfg, &tx_chan, NULL));
  i2s_chan_handle_t more;
  printf("%s\\n", esp_err_to_name(i2s_new_channel(&chan_cfg, &more, NULL)));
  i2s_std_config_t std_cfg = {
    .clk_cfg = I2S_STD_CLK_DEFAULT_CONFIG(16000),
    .slot_cfg = I2S_STD_PHILIPS_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_32BIT, I2S_SLOT_MODE_MONO),
    .gpio_cfg = { .mclk = I2S_GPIO_UNUSED, .bclk = 4, .ws = 5, .dout = I2S_GPIO_UNUSED, .din = 6 },
  };
  ESP_ERROR_CHECK(i2s_channel_init_std_mode(rx_chan, &std_cfg));
  ESP_ERROR_CHECK(i2s_channel_enable(rx_chan));
  static int32_t samples[512];
  while (1) {
    size_t bytes = 0;
    if (i2s_channel_read(rx_chan, samples, sizeof(samples), &bytes, portMAX_DELAY) != ESP_OK) continue;
    int64_t top = 0;
    for (int i = 0; i < bytes / 4; i++) if (llabs(samples[i] >> 16) > top) top = llabs(samples[i] >> 16);
    printf("%d %lld\\n", bytes, top);
  }
}`);
  t.sense('m', { loudness: 0 }).run(0.3);
  const loudness = (): number => Number(t.text.split(' ').at(-1));
  const calm = loudness();
  t.sense('m', { loudness: 80 }).run(0.3);
  expect(plain(t.text).split('\n')[1]).toBe('ESP_ERR_NOT_FOUND');
  expect(t.text).toMatch(/\n2048 \d+$/);
  expect(loudness()).toBeGreaterThan(calm * 10 + 100);
  expect(t.notes).toHaveLength(1);
});

test('the ESP32-S2 has no PDM, and the C3 reads only its raw bits', () => {
  const source = `#include <stdio.h>
#include "driver/i2s_pdm.h"
void app_main(void) {
  i2s_chan_handle_t rx;
  i2s_chan_config_t c = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_0, I2S_ROLE_MASTER);
  ESP_ERROR_CHECK(i2s_new_channel(&c, NULL, &rx));
  i2s_pdm_rx_config_t cfg = { .clk_cfg = I2S_PDM_RX_CLK_DEFAULT_CONFIG(16000), .slot_cfg = I2S_PDM_RX_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_MONO), .gpio_cfg = { .clk = 4, .din = 5, .invert_flags = { .clk_inv = false } } };
  printf("%s\\n", esp_err_to_name(i2s_channel_init_pdm_rx_mode(rx, &cfg)));
}`;
  expect(() => new Trial({ u: 'espressif/esp32-s2-saola-1' }, [], source)).toThrow(/has no PDM/);
  const c3 = new Trial({ u: 'espressif/esp32-c3-devkitm-1' }, [], source).run(0.1);
  expect(c3.text).toContain('ESP_ERR_NOT_SUPPORTED');
  expect(JSON.stringify(c3.notes)).toContain('raw bits of PDM');
  expect(new Trial({ u: 'espressif/esp32-s3-devkitc-1' }, [], source).run(0.1).text).toBe('ESP_OK');
});

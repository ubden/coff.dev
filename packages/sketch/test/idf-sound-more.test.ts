import { expect, it } from 'vitest';
import { Trial } from './show.ts';

/** driver/i2s_std.h: a chip that hears itself, and what it sends when nothing new comes. */

const program = (clear: boolean, into: number): string => `#include <stdio.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "driver/i2s_std.h"
void app_main(void) {
  i2s_chan_handle_t tx, rx;
  i2s_chan_config_t cc = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_0, I2S_ROLE_MASTER);
  cc.auto_clear = ${clear};
  ESP_ERROR_CHECK(i2s_new_channel(&cc, &tx, &rx));
  i2s_std_config_t c = {
    .clk_cfg = I2S_STD_CLK_DEFAULT_CONFIG(16000),
    .slot_cfg = I2S_STD_PHILIPS_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO),
    .gpio_cfg = { .mclk = I2S_GPIO_UNUSED, .bclk = GPIO_NUM_4, .ws = GPIO_NUM_5, .dout = GPIO_NUM_18, .din = ${into} },
  };
  ESP_ERROR_CHECK(i2s_channel_init_std_mode(tx, &c));
  ESP_ERROR_CHECK(i2s_channel_init_std_mode(rx, &c));
  ESP_ERROR_CHECK(i2s_channel_enable(tx));
  ESP_ERROR_CHECK(i2s_channel_enable(rx));
  static int16_t out[3200], in[400];
  for (int i = 0; i < 3200; i++) out[i] = i + 1;
  size_t n = 0;
  i2s_channel_write(tx, out, sizeof(out), &n, 1000);
  vTaskDelay(pdMS_TO_TICKS(60));
  // The input listens since the line above the list, so it has a little silence first.
  i2s_channel_read(rx, in, sizeof(in), &n, 1000);
  printf("%d %d %d\\n", n, in[398] > 0 && in[398] < 400, in[399] - in[398]);
  vTaskDelay(pdMS_TO_TICKS(300));
  i2s_channel_read(rx, in, sizeof(in), &n, 1000);
  printf("%d %d\\n", in[10] != 0, in[399] != 0);
}`;
const run = (clear: boolean, into: number): Trial => new Trial({ u: 'espressif/esp32-devkitc-v4' }, [], program(clear, into)).run(1);

it('an input on the pin of the output hears it, and the old sound again after its end', () => {
  const t = run(false, 18);
  expect(t.text).toBe('800 1 1\n1 1');
  expect(t.notes).toEqual([]);
});
it('with auto_clear there is silence after the end', () => {
  const t = run(true, 18);
  expect(t.text).toBe('800 1 1\n0 0');
  expect(t.notes).toEqual([]);
});
it('without it a note says that the speaker would sound stuck', () => {
  const t = run(false, 19);
  expect(t.text).toBe('800 0 0\n0 0');
  expect(t.notes.join()).toContain('auto_clear');
  expect(run(true, 19).notes).toEqual([]);
});

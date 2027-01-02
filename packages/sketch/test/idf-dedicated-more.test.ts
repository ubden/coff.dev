import { expect, it } from 'vitest';
import { Trial } from './show.ts';

/** driver/dedic_gpio.h with pins that have their own resistor and an open drain, and the interrupt that only the ESP32-S2 has. */

const program = `#include <stdio.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "driver/gpio.h"
#include "driver/dedic_gpio.h"
#include "esp_private/gpio.h"
static dedic_gpio_bundle_handle_t row, col;
static volatile int calls, which = -1;
static bool edge(dedic_gpio_bundle_handle_t b, uint32_t i, void *arg) { calls++; which = i; return false; }
void app_main(void) {
  int rows[] = { 14, 15 }, cols[] = { 10 };
  dedic_gpio_bundle_config_t c = { .gpio_array = rows, .array_size = 2, .flags = { .in_en = 1, .out_en = 1 } };
  ESP_ERROR_CHECK(dedic_gpio_new_bundle(&c, &row));
  c.gpio_array = cols; c.array_size = 1;
  ESP_ERROR_CHECK(dedic_gpio_new_bundle(&c, &col));
  for (int i = 0; i < 2; i++) { gpio_pullup_en(rows[i]); gpio_od_enable(rows[i]); }
  dedic_gpio_bundle_write(row, 3, 3);
  dedic_gpio_bundle_write(col, 1, 0);
  printf("%d\\n", dedic_gpio_bundle_read_in(row));
  ESP_ERROR_CHECK(dedic_gpio_bundle_set_interrupt_and_callback(row, 3, DEDIC_GPIO_INTR_NEG_EDGE, edge, NULL));
  vTaskDelay(pdMS_TO_TICKS(200));
  printf("%d %d %d %d\\n", dedic_gpio_bundle_read_in(row), dedic_gpio_bundle_read_out(row), calls, which);
}`;
const parts = (board: string) => ({ u: board, k: 'generic/push-button-6mm' });

it('an open drain lets a button pull the row low, and the interrupt says which one', () => {
  const t = new Trial(parts('espressif/esp32-s2-saola-1'), ['u:GPIO15 k:1', 'u:GPIO10 k:3'], program).run(0.1);
  expect(t.text).toBe('3');
  t.hold('k', { closed: [0] });
  t.run(0.3);
  expect(t.text).toBe('3\n1 3 1 1');
  expect(t.notes).toEqual([]);
});
it('the other chips have no such interrupt, and the program is told', () => {
  expect(() => new Trial(parts('espressif/esp32-s3-devkitc-1'), [], program).run(0.1)).toThrow('Only the ESP32-S2 has interrupts for dedicated pins');
});

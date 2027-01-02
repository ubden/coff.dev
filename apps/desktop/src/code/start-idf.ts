import { colorLight, type Item } from '@coff/catalog';
import { boardOf } from '@coff/sketch';
import type { Block } from './types.ts';

/** First programs for ESP-IDF, the kit that the maker of the ESP32 has for it. They begin with app_main(). */

type Words = { tr: string; en: string };
const both = (write: (say: (tr: string, en: string) => string) => string): Words => ({ tr: write((tr) => tr), en: write((_, en) => en) });

/** Whether a board can run a program for ESP-IDF. */
export const takesIdf = (item: Item): boolean => boardOf(item)?.chip.family === 'esp32';

/** What somebody starts with who writes everything alone. */
export const STARTER_IDF = both(
  (say) => `#include <stdio.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

void app_main(void) {
  // ${say('Buradaki komutlar kart açılınca bir kez çalışır.', 'These commands run once when the board starts.')}

  while (1) {
    // ${say('Buradakiler durmadan tekrarlanır.', 'These run again and again.')}
    vTaskDelay(pdMS_TO_TICKS(100));
  }
}
`,
);

const wait = (say: (tr: string, en: string) => string): string => `vTaskDelay(pdMS_TO_TICKS(500));  // ${say('yarım saniye bekle', 'wait for half a second')}`;

/** Blinks the light on the board itself, so nothing has to be wired. Undefined for a board without a light. */
export function blinkIdf(item: Item): Words | undefined {
  // ESP-IDF counts the pins as the chip does, also where a board has names of its own for them.
  const board = takesIdf(item) ? boardOf(item, 'python') : undefined;
  const light = board?.names['LED_BUILTIN'];
  if (!board || light === undefined) return undefined;
  const color = light === board.chip.rgb?.alias ? colorLight(item) : undefined;
  const at = color && [...board.ids].find(([, ids]) => ids.includes(color.data))?.[0];
  if (at === undefined)
    return both(
      (say) => `#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "driver/gpio.h"

#define LIGHT GPIO_NUM_${light}  // ${say('kartın üstündeki ışık', 'the light on the board')}

void app_main(void) {
  gpio_reset_pin(LIGHT);
  gpio_set_direction(LIGHT, GPIO_MODE_OUTPUT);

  while (1) {
    gpio_set_level(LIGHT, 1);
    ${wait(say)}
    gpio_set_level(LIGHT, 0);
    vTaskDelay(pdMS_TO_TICKS(500));
  }
}
`,
    );
  // On some boards the light gets its power from a pin, and nothing but the program switches it on.
  const power = board.chip.light?.data === at ? board.chip.light.feeds : undefined;
  return both(
    (say) => `#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
${power === undefined ? '' : '#include "driver/gpio.h"\n'}#include "led_strip.h"

#define LIGHT GPIO_NUM_${at}  // ${say('kartın üstündeki ışık', 'the light on the board')}${power === undefined ? '' : `
#define POWER GPIO_NUM_${power}  // ${say('ışığa elektrik veren pin', 'the pin that powers the light')}`}

void app_main(void) {${power === undefined ? '' : `
  gpio_reset_pin(POWER);
  gpio_set_direction(POWER, GPIO_MODE_OUTPUT);
  gpio_set_level(POWER, 1);
`}
  led_strip_handle_t strip;
  led_strip_config_t lights = { .strip_gpio_num = LIGHT, .max_leds = 1 };
  led_strip_rmt_config_t line = { .resolution_hz = 10 * 1000 * 1000 };
  ESP_ERROR_CHECK(led_strip_new_rmt_device(&lights, &line, &strip));

  while (1) {
    led_strip_set_pixel(strip, 0, 0, 40, 0);  // ${say('sıra numarası, kırmızı, yeşil, mavi', 'place in the row, red, green, blue')}
    led_strip_refresh(strip);
    ${wait(say)}
    led_strip_clear(strip);
    vTaskDelay(pdMS_TO_TICKS(500));
  }
}
`,
  );
}

/** For a board without a light: it counts the seconds in the serial monitor. */
export const countIdf = both(
  (say) => `#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_log.h"

static const char *TAG = "${say('merhaba', 'hello')}";

void app_main(void) {
  for (int seconds = 1;; seconds++) {
    vTaskDelay(pdMS_TO_TICKS(1000));
    ESP_LOGI(TAG, "${say('%d saniye geçti', '%d seconds have passed')}", seconds);
  }
}
`,
);

/** The start among the ready blocks. It is a whole program, because those of Arduino have another shape. */
export function startBlock(item: Item): Block | undefined {
  if (!takesIdf(item)) return undefined;
  const light = blinkIdf(item);
  const { tr, en } = light ?? countIdf;
  return {
    id: 'start-with-esp-idf',
    topic: 'start',
    title: { tr: 'ESP-IDF ile başla', en: 'Start with ESP-IDF' },
    summary: light
      ? { tr: 'ESP-IDF, ESP32 üreticisinin kendi araç takımıdır. app_main() burada kartın ışığını yakıp söndürür.', en: 'ESP-IDF is the kit of the maker of the ESP32. Here app_main() blinks the light on the board.' }
      : { tr: 'ESP-IDF, ESP32 üreticisinin kendi araç takımıdır. app_main() burada saniyeleri sayıp seri ekrana yazar.', en: 'ESP-IDF is the kit of the maker of the ESP32. Here app_main() counts the seconds in the serial monitor.' },
    order: 99,
    chips: ['esp32'],
    arduino: { tr: { whole: tr }, en: { whole: en } },
  };
}

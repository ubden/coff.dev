import { describe, expect, it } from 'vitest';
import { ESP32 } from './net-lab.ts';
import { Trial } from './show.ts';

/** Sleep, restarts and what stays over them, in programs for ESP-IDF and for Arduino. */

const C3 = 'espressif/esp32-c3-devkitm-1';
const C6 = 'espressif/esp32-c6-devkitc-1';
const HEADS = '#include <stdio.h>\n#include <string.h>\n#include <time.h>\n#include <sys/time.h>\n#include "freertos/FreeRTOS.h"\n#include "freertos/task.h"\n#include "esp_sleep.h"\n#include "esp_system.h"\n#include "esp_timer.h"\n#include "esp_attr.h"\n#include "driver/gpio.h"\n#include "driver/uart.h"\n';
const app = (body: string, head = '', board = ESP32, settings = '', parts = {}, wires: string[] = []): Trial => new Trial({ u: board, ...parts }, wires, `${HEADS}${head}\nvoid app_main(void) {\n${body}\n}`, undefined, settings ? [{ name: 'sdkconfig.defaults', text: settings }] : []);
const lines = (t: Trial): string[] => t.text.split(/\r?\n/);

describe('why the board started', () => {
  it('after the plug, after a restart and after the functions that run before it', () => {
    const t = app('printf("%d\\n", esp_reset_reason()); if (esp_reset_reason() == ESP_RST_POWERON) { esp_register_shutdown_handler(bye); vTaskDelay(5); esp_restart(); }', 'static void bye(void) { printf("bye\\n"); }').run(0.5);
    expect(lines(t)).toEqual(['1', 'bye', '3']);
  });
  it('numbers without a starting value outlive a restart, the others only a sleep', () => {
    const t = app('if (magic != 77) { magic = 77; left = 0; }\nprintf("%d %d\\n", ++left, ++slept); vTaskDelay(1); if (left < 3) esp_restart(); if (left < 5) esp_deep_sleep(100000);', 'RTC_NOINIT_ATTR int magic, left;\nRTC_DATA_ATTR int slept;').run(1);
    expect(lines(t)).toEqual(['1 1', '2 1', '3 1', '4 2', '5 3']);
  });
  it('the same in a sketch', () => {
    const t = new Trial({ u: ESP32 }, [], 'RTC_NOINIT_ATTR int left;\nRTC_DATA_ATTR int slept;\nvoid setup() { Serial.begin(115200); if (esp_reset_reason() == ESP_RST_POWERON) left = 0; Serial.printf("%d %d\\n", ++left, ++slept); delay(20); if (left < 3) ESP.restart(); }\nvoid loop() {}').run(0.5);
    expect(lines(t)).toEqual(['1 1', '2 1', '3 1']);
  });
});

describe('deep sleep', () => {
  it('the clock goes on', () => {
    const t = app('struct timeval now; gettimeofday(&now, NULL);\nif (esp_sleep_get_wakeup_cause()) printf("slept %d ms\\n", (int)((now.tv_sec - from.tv_sec) * 1000 + (now.tv_usec - from.tv_usec) / 1000));\ngettimeofday(&from, NULL); esp_deep_sleep(400000);', 'static RTC_DATA_ATTR struct timeval from;').run(1.1);
    expect(Number(/slept (\d+)/.exec(t.text)![1])).toBeGreaterThanOrEqual(400);
    expect(Number(/slept (\d+)/.exec(t.text)![1])).toBeLessThan(650);
  });
  const BUTTON = { b: 'generic/push-button-6mm' };
  it('a pin with a resistor inside wakes it, and the program sees which one', () => {
    const body = 'if (esp_sleep_get_wakeup_cause() == ESP_SLEEP_WAKEUP_EXT1) { printf("pin %d\\n", __builtin_ffsll(esp_sleep_get_ext1_wakeup_status()) - 1); return; }\nESP_ERROR_CHECK(esp_sleep_enable_ext1_wakeup_io((1ULL << 4) | (1ULL << 2), ESP_EXT1_WAKEUP_ANY_HIGH));\nfor (int p = 2; p <= 4; p += 2) { rtc_gpio_pulldown_en(p); rtc_gpio_pullup_dis(p); }\nesp_sleep_pd_config(ESP_PD_DOMAIN_RTC_PERIPH, ESP_PD_OPTION_ON); printf("night\\n"); esp_deep_sleep_start();';
    const t = app(body, '#include "driver/rtc_io.h"', ESP32, '', BUTTON, ['u:GPIO4 b:1', 'u:3V3 b:3']).run(0.5);
    expect(lines(t)).toEqual(['night']);
    t.hold('b', { closed: [0] }).run(0.3);
    expect(lines(t)).toEqual(['night', 'pin 4']);
  });
  it('a chip says which pins cannot wake it', () => {
    const ask = (board: string) => lines(app('printf("%s\\n", esp_err_to_name(esp_sleep_enable_ext1_wakeup_io(1ULL << 20, ESP_EXT1_WAKEUP_ANY_HIGH)));', '', board).run(0.2)).at(-1);
    expect(ask(ESP32)).toBe('ESP_ERR_INVALID_ARG');
    expect(ask(C6)).toBe('ESP_ERR_INVALID_ARG');
  });
});

describe('light sleep', () => {
  const NAP = 'esp_sleep_enable_timer_wakeup(300000); ESP_ERROR_CHECK(uart_set_wakeup_threshold(UART_NUM_0, 3)); ESP_ERROR_CHECK(esp_sleep_enable_uart_wakeup(UART_NUM_0));\nfor (int i = 0; i < 3; i++) { int64_t from = esp_timer_get_time(); esp_light_sleep_start(); printf("%s after %d\\n", esp_sleep_get_wakeup_cause() == ESP_SLEEP_WAKEUP_UART ? "text" : "time", (int)((esp_timer_get_time() - from) / 1000)); uart_wait_tx_idle_polling(UART_NUM_0); }';
  it('ends with the time or with a text', () => {
    const t = app(NAP).run(0.45);
    t.board.send('hey', '\n');
    t.run(0.5);
    const [first, second, third] = lines(t);
    expect(first).toMatch(/^time after 30\d$/);
    expect(second).toMatch(/^text after 1\d\d$/);
    expect(third).toMatch(/^time after 30\d$/);
  });
  it('one way to wake up can be taken back', () => {
    const t = app('esp_sleep_enable_timer_wakeup(100000); esp_sleep_enable_uart_wakeup(0); printf("%s ", esp_err_to_name(esp_sleep_disable_wakeup_source(ESP_SLEEP_WAKEUP_UART))); printf("%s\\n", esp_err_to_name(esp_sleep_disable_wakeup_source(ESP_SLEEP_WAKEUP_EXT1)));').run(0.2);
    expect(t.text).toMatch(/ESP_OK E \(\d+\) sleep: Incorrect wakeup source \(3\) to disable\.\s+ESP_ERR_INVALID_STATE$/);
  });
});

describe('power management', () => {
  const BODY = 'esp_pm_config_t c = { .max_freq_mhz = 160, .min_freq_mhz = 40 }; printf("%s ", esp_err_to_name(esp_pm_configure(&c))); c.min_freq_mhz = 9; printf("%s\\n", esp_err_to_name(esp_pm_configure(&c)));\nesp_pm_lock_handle_t l; if (esp_pm_lock_create(ESP_PM_CPU_FREQ_MAX, 0, "quick", &l) == ESP_OK) { esp_pm_lock_acquire(l); printf("%s ", esp_err_to_name(esp_pm_lock_delete(l))); esp_pm_lock_release(l); printf("%s\\n", esp_err_to_name(esp_pm_lock_delete(l))); }';
  it('takes the speeds that the chip has, and keeps a lock that is in use', () => {
    const t = app(BODY, '#include "esp_pm.h"', ESP32, 'CONFIG_PM_ENABLE=y\n').run(0.2);
    expect(t.text.replace(/\s+/g, ' ')).toMatch(/ESP_OK .*ESP_ERR_INVALID_ARG ESP_ERR_INVALID_STATE ESP_OK$/);
  });
  it('is not there without its setting', () => {
    expect(app(BODY, '#include "esp_pm.h"', C3).run(0.2).text).toContain('ESP_ERR_NOT_SUPPORTED ESP_ERR_NOT_SUPPORTED');
  });
});

import { Bench } from '@coff/project';
import type { Item } from '@coff/catalog';
import { describe, expect, it, test } from 'vitest';
import { build as desk } from '../../project/test/desk.ts';
import { build, Rig } from '../src/index.ts';
import { Trial } from './show.ts';

const ESP32 = 'espressif/esp32-devkitc-v4';
const LED = { l: 'generic/led-5mm', r: 'generic/resistor' };
const WIRES = ['u:GPIO2 r:1', 'r:2 l:A', 'l:K u:GND1'];

test('blink as ESP-IDF has it: app_main, ticks of 10 milliseconds and lines with a time', () => {
  const t = new Trial({ u: ESP32, ...LED }, WIRES, `
#include <stdio.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "driver/gpio.h"
#include "esp_log.h"
#include "sdkconfig.h"

static const char *TAG = "example";
#define BLINK_GPIO GPIO_NUM_2

static uint8_t s_led_state = 0;

static void blink_led(void)
{
    gpio_set_level(BLINK_GPIO, s_led_state);
}

static void configure_led(void)
{
    ESP_LOGI(TAG, "Example configured to blink GPIO LED!");
    gpio_reset_pin(BLINK_GPIO);
    /* Set the GPIO as a push/pull output */
    gpio_set_direction(BLINK_GPIO, GPIO_MODE_OUTPUT);
}

void app_main(void)
{
    configure_led();
    while (1) {
        ESP_LOGI(TAG, "Turning the LED %s!", s_led_state == true ? "ON" : "OFF");
        ESP_LOGD(TAG, "nobody sees this");
        blink_led();
        s_led_state = !s_led_state;
        vTaskDelay(1000 / portTICK_PERIOD_MS);
    }
}
`);
  t.run(0.5);
  expect(t.text).toBe('I (0) example: Example configured to blink GPIO LED!\nI (0) example: Turning the LED OFF!');
  t.run(1);
  expect(t.text).toContain('I (1000) example: Turning the LED ON!');
  expect(t.notes).toEqual([]);
});

test('tasks, a queue and an interrupt, as the example generic_gpio has them', () => {
  const t = new Trial({ u: ESP32, b: 'generic/push-button-6mm', ...LED }, [...WIRES, 'u:GPIO4 b:1', 'b:3 u:GND2'], `
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include <inttypes.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/queue.h"
#include "driver/gpio.h"

#define GPIO_OUTPUT_IO_0    2
#define GPIO_OUTPUT_PIN_SEL  (1ULL<<GPIO_OUTPUT_IO_0)
#define GPIO_INPUT_IO_0     4
#define GPIO_INPUT_PIN_SEL  (1ULL<<GPIO_INPUT_IO_0)
#define ESP_INTR_FLAG_DEFAULT 0

static QueueHandle_t gpio_evt_queue = NULL;

static void IRAM_ATTR gpio_isr_handler(void* arg)
{
    uint32_t gpio_num = (uint32_t) arg;
    xQueueSendFromISR(gpio_evt_queue, &gpio_num, NULL);
}

static void gpio_task_example(void* arg)
{
    uint32_t io_num;
    for (;;) {
        if (xQueueReceive(gpio_evt_queue, &io_num, portMAX_DELAY)) {
            printf("GPIO[%"PRIu32"] intr, val: %d\\n", io_num, gpio_get_level(io_num));
        }
    }
}

void app_main(void)
{
    //zero-initialize the config structure.
    gpio_config_t io_conf = {};
    io_conf.intr_type = GPIO_INTR_DISABLE;
    io_conf.mode = GPIO_MODE_OUTPUT;
    io_conf.pin_bit_mask = GPIO_OUTPUT_PIN_SEL;
    io_conf.pull_down_en = 0;
    io_conf.pull_up_en = 0;
    gpio_config(&io_conf);

    io_conf.intr_type = GPIO_INTR_POSEDGE;
    io_conf.pin_bit_mask = GPIO_INPUT_PIN_SEL;
    io_conf.mode = GPIO_MODE_INPUT;
    io_conf.pull_up_en = 1;
    gpio_config(&io_conf);
    gpio_set_intr_type(GPIO_INPUT_IO_0, GPIO_INTR_ANYEDGE);

    gpio_evt_queue = xQueueCreate(10, sizeof(uint32_t));
    xTaskCreate(gpio_task_example, "gpio_task_example", 2048, NULL, 10, NULL);

    gpio_install_isr_service(ESP_INTR_FLAG_DEFAULT);
    gpio_isr_handler_add(GPIO_INPUT_IO_0, gpio_isr_handler, (void*) GPIO_INPUT_IO_0);

    printf("Minimum free heap size: %"PRIu32" bytes\\n", esp_get_minimum_free_heap_size());

    int cnt = 0;
    while (1) {
        printf("cnt: %d\\n", cnt++);
        vTaskDelay(1000 / portTICK_PERIOD_MS);
        gpio_set_level(GPIO_OUTPUT_IO_0, cnt % 2);
    }
}
`);
  t.run(0.5);
  t.hold('b', { closed: [0] }).run(0.2);
  t.hold('b', { closed: [] }).run(0.2);
  expect(t.text.split('\n')).toEqual(['Minimum free heap size: 285000 bytes', 'cnt: 0', 'GPIO[4] intr, val: 0', 'GPIO[4] intr, val: 1']);
  t.run(1);
  expect(t.board.hands.get('GPIO2')).toBe('high');
});

test('app_main may end: its task goes, timers and other tasks stay', () => {
  const t = new Trial({ u: ESP32 }, [], `
#include <stdio.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_timer.h"
#include "esp_log.h"
#include "esp_check.h"
#include "esp_mac.h"
#include "esp_chip_info.h"
#include "esp_heap_caps.h"

static const char *TAG = "main";
static int rounds;

static void on_tick(void *arg) {
  const char *what = (const char *)arg;
  ESP_LOGI(TAG, "%s %lld", what, esp_timer_get_time() / 1000);
}
static void worker(void *pv) {
  for (int i = 0; i < 3; i++) { rounds++; vTaskDelay(pdMS_TO_TICKS(100)); }
  ESP_LOGW(TAG, "worker done on core %d", xPortGetCoreID());
  vTaskDelete(NULL);
}
static esp_err_t set_up(int n) {
  ESP_RETURN_ON_FALSE(n > 0, ESP_ERR_INVALID_ARG, TAG, "n is %d", n);
  ESP_RETURN_ON_ERROR(n > 5 ? ESP_ERR_NO_MEM : ESP_OK, TAG, "too many: %d", n);
  return ESP_OK;
}

void app_main(void) {
  const esp_timer_create_args_t args = { .callback = &on_tick, .arg = (void *)"tick", .name = "periodic" };
  esp_timer_handle_t timer;
  ESP_ERROR_CHECK(esp_timer_create(&args, &timer));
  ESP_ERROR_CHECK(esp_timer_start_periodic(timer, 250000));
  xTaskCreatePinnedToCore(worker, "worker", 2048, NULL, 5, NULL, 1);
  esp_chip_info_t info;
  esp_chip_info(&info);
  printf("%s, %d cores, %s\\n", CONFIG_IDF_TARGET, info.cores, (info.features & CHIP_FEATURE_BT) ? "BT" : "no BT");
  uint8_t mac[6];
  esp_read_mac(mac, ESP_MAC_WIFI_STA);
  printf("MAC " MACSTR "\\n", MAC2STR(mac));
  printf("%s %s %s\\n", esp_err_to_name(set_up(0)), esp_err_to_name(set_up(9)), esp_err_to_name(set_up(2)));
  printf("%s, tick %d Hz, %lu\\n", pcTaskGetName(NULL), configTICK_RATE_HZ, (unsigned long)pdMS_TO_TICKS(55));
}
`);
  t.run(1.1);
  expect(t.text.split('\n')).toEqual([
    'esp32, 2 cores, BT',
    expect.stringMatching(/^MAC ([0-9a-f]{2}:){5}[0-9a-f]{2}$/),
    'E (0) main: set_up(25): n is 0',
    'E (0) main: set_up(26): too many: 9',
    'ESP_ERR_INVALID_ARG ESP_ERR_NO_MEM ESP_OK',
    'main, tick 100 Hz, 5',
    'I (250) main: tick 250',
    'W (300) main: worker done on core 1',
    'I (500) main: tick 500',
    'I (750) main: tick 750',
    'I (1000) main: tick 1000',
  ]);
});

test('names of Arduino are not there, and the message says what is', () => {
  const says = (body: string, head = ''): string => {
    try {
      new Trial({ u: ESP32 }, [], `#include "driver/gpio.h"\n${head}\nvoid app_main(void) { ${body} }`);
      return '';
    } catch (e) {
      return (e as Error).message;
    }
  };
  expect(says('digitalWrite(2, 1);')).toBe('3: "digitalWrite" belongs to Arduino. A program for ESP-IDF, which starts with app_main(), has this in its place: gpio_set_level(GPIO_NUM_2, 1);');
  expect(says('Serial.println("x");')).toContain('printf("%d\\n", value);');
  expect(says('gpio_set_level(GPIO_NUM_2, HIGH);')).toContain('"HIGH" belongs to Arduino');
  // A program may have functions of its own with these names.
  expect(says('delay(5);', 'static void delay(int ms) { esp_rom_delay_us(ms * 1000); }')).toBe('');
  expect(says('digitalWrite(2, 1); delay(5);', '#include "Arduino.h"')).toBe('');
});

/** What a program without parts prints, or why it does not start. */
function prints(source: string, files: { name: string; text: string }[] = [], board = 'espressif/esp32-devkitc-v4', seconds = 0.3): string {
  const { project, items } = desk({ u: board }, []);
  const built = build(source, items.get(board) as Item, 'arduino', { files });
  if (built.problem) return `${built.problem.line}: ${built.problem.text.en}`;
  const rig = new Rig(new Bench(project, items), new Map([['u', built.program]]));
  rig.run(seconds);
  const [c] = rig.controllers;
  return c!.problem ? `${c!.text}${c!.problem.line}: ${c!.problem.text.en}` : c!.text.trimEnd();
}

describe('the C of ESP-IDF programs', () => {
  it('takes lists with fields of fields, and values made on the spot', () => {
    expect(prints(`#include <stdio.h>
typedef struct { int a; struct { unsigned up: 1; unsigned pd: 1; } flags; } conf_t;
typedef struct { conf_t c; int z; } outer_t;
void app_main(void) {
  conf_t c = { .a = 3, .flags.up = true };
  outer_t o = (outer_t){ .c = { .flags.pd = 1 }, .z = 7 };
  printf("%d %d %d, %d %d %d\\n", c.a, c.flags.up, c.flags.pd, o.c.flags.up, o.c.flags.pd, o.z);
}`)).toBe('3 1 0, 0 1 7');
  });

  it('goes to the place where a function cleans up', () => {
    const source = (more: string): string => `#include <stdio.h>
#include "esp_check.h"
static const char *TAG = "pump";
static esp_err_t start(int speed) {
  esp_err_t ret = ESP_OK;
  ESP_GOTO_ON_FALSE(speed > 0, ESP_ERR_INVALID_ARG, err, TAG, "speed %d", speed);
  printf("runs\\n");
  return ESP_OK;
err:
  printf("cleans up\\n");
  return ret;
}
void app_main(void) { ${more} }`;
    expect(prints(source('start(1); printf("%s\\n", esp_err_to_name(start(-1)));')).replace(/\(\d+\)/, '(t)')).toBe('runs\nE (t) pump: start(6): speed -1\ncleans up\nESP_ERR_INVALID_ARG');
    expect(prints(source('ESP_ERROR_CHECK(start(0)); printf("never");'))).toMatch(/13: ESP_ERROR_CHECK stopped the program: the function in it gave ESP_ERR_INVALID_ARG/);
    // Round and round, and out of two loops at once.
    expect(prints('#include <stdio.h>\nvoid app_main(void) {\n int n = 0;\nagain:\n n++;\n if (n < 3) goto again;\n for (int i = 0; i < 9; i++) for (int k = 0; k < 9; k++) if (i * k == 6) { n += i * 10 + k * 100; goto out; }\nout:\n printf("%d\\n", n);\n}')).toBe('613');
    expect(prints('void app_main(void) { goto nowhere; }')).toMatch(/^1: .*nowhere/);
  });

  it('writes and reads through stdio', () => {
    expect(prints(`#include <stdio.h>
#include <string.h>
void app_main(void) {
  puts("one"); putchar('2'); putchar('\\n'); fputs("three\\n", stdout); fprintf(stderr, "%05.1f|%-4s|\\n", 4.25, "x");
  char line[16];
  printf("%d\\n", getchar());
  fflush(stdout);
}`)).toBe('one\n2\nthree\n004.2|x   |\n-1');
  });

  it('hands bytes from task to task', () => {
    expect(prints(`#include <stdio.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/event_groups.h"
#include "freertos/stream_buffer.h"
#include "freertos/timers.h"
static StreamBufferHandle_t stream;
static EventGroupHandle_t group;
#define DONE BIT1
static void on_time(TimerHandle_t t) { xEventGroupSetBits(group, DONE | BIT(0)); }
static void sender(void *arg) { for (int i = 0; i < 3; i++) { xStreamBufferSend(stream, "ab", 2, 0); vTaskDelay(pdMS_TO_TICKS(20)); } vTaskDelete(NULL); }
void app_main(void) {
  stream = xStreamBufferCreate(32, 4);
  group = xEventGroupCreate();
  xTaskCreate(sender, "sender", 2048, NULL, 5, NULL);
  char got[8] = {0};
  size_t n = xStreamBufferReceive(stream, got, sizeof(got) - 1, portMAX_DELAY);
  printf("%d %s\\n", (int)n, got);
  xTimerStart(xTimerCreate("t", pdMS_TO_TICKS(50), pdFALSE, NULL, on_time), 0);
  printf("%d\\n", (int)xEventGroupWaitBits(group, DONE, pdTRUE, pdFALSE, portMAX_DELAY));
}`)).toBe('4 abab\n3');
  });
});

describe('a project of ESP-IDF with its folders', () => {
  const files = [
    { name: 'CMakeLists.txt', text: 'cmake_minimum_required(VERSION 3.16)\n' },
    { name: 'main/Kconfig.projbuild', text: 'menu "Example Configuration"\n\n    choice BLINK_LED\n        prompt "Blink LED type"\n        default BLINK_LED_GPIO\n        config BLINK_LED_GPIO\n            bool "GPIO"\n        config BLINK_LED_STRIP\n            bool "LED strip"\n    endchoice\n\n    config BLINK_GPIO\n        int "Blink GPIO number"\n        default 8 if IDF_TARGET_ESP32C3 || IDF_TARGET_ESP32C6\n        default 48 if IDF_TARGET_ESP32S3\n        default 5\n        help\n            GPIO number (IOxx) to blink on and off the LED.\n\n    config GREETING\n        string "What to say"\n        default "good day"\n\nendmenu\n' },
    { name: 'main/main.c', text: '#include <stdio.h>\n#include "lamp.h"\n#include "sdkconfig.h"\nvoid app_main(void) {\n#ifdef CONFIG_BLINK_LED_GPIO\n  printf("%s, pin %d, %d\\n", CONFIG_GREETING, CONFIG_BLINK_GPIO, lamp_twice(4));\n#endif\n}\n' },
    { name: 'components/lamp/lamp.c', text: '#include "lamp.h"\nint lamp_twice(int n) { return n * 2; }\n' },
    { name: 'components/lamp/include/lamp.h', text: '#pragma once\nint lamp_twice(int n);\n' },
  ];

  it('finds its parts and its settings', () => {
    expect(prints('', files)).toBe('good day, pin 5, 8');
    expect(prints('', files, 'espressif/esp32-s3-devkitc-1')).toBe('good day, pin 48, 8');
    expect(prints('', [...files, { name: 'sdkconfig.defaults', text: 'CONFIG_BLINK_GPIO=13\nCONFIG_GREETING="hello"\n' }])).toBe('hello, pin 13, 8');
  });

  it('says where a setting comes from', () => {
    expect(prints('#include <stdio.h>\nvoid app_main(void) { printf("%d\\n", CONFIG_PUMP_GPIO); }')).toBe('2: "CONFIG_PUMP_GPIO" comes from the settings of the project (menuconfig). Add a file "sdkconfig.defaults" with a line such as CONFIG_PUMP_GPIO=5. A text stands in quotes.');
  });
});

import { describe, expect, it } from 'vitest';
import { ESP32 } from './net-lab.ts';
import { Trial } from './show.ts';

/** Tasks that share things, how much each of them worked, and the watchdog that looks after them. */

const HEADS = '#include <stdio.h>\n#include <string.h>\n#include "freertos/FreeRTOS.h"\n#include "freertos/task.h"\n#include "freertos/queue.h"\n#include "esp_task_wdt.h"\n#include "esp_timer.h"\n#include "esp_log.h"\n';
const C3 = 'espressif/esp32-c3-devkitm-1';
const begin = (source: string, settings = '', board = ESP32): Trial => new Trial({ u: board }, [], HEADS + source, undefined, settings ? [{ name: 'sdkconfig.defaults', text: settings }] : []);
const lines = (t: Trial): string[] => t.text.split(/\r?\n/);

describe('parts that nobody may interrupt', () => {
  const COUNT = (enter: string, leave: string) => `
static portMUX_TYPE lock = portMUX_INITIALIZER_UNLOCKED;
static volatile int all, done;
static void add(void *arg) {
  for (int i = 0; i < 1500; i++) { ${enter}; int v = all; v = v + 1; all = v; ${leave}; }
  done++;
  vTaskDelete(NULL);
}
void app_main(void) {
  xTaskCreatePinnedToCore(add, "a", 4096, NULL, 3, NULL, 0);
  xTaskCreatePinnedToCore(add, "b", 4096, NULL, 3, NULL, 1);
  while (done < 2) vTaskDelay(1);
  printf("%d\\n", all);
}`;
  it('two tasks on two cores count right with a lock', () => {
    expect(lines(begin(COUNT('portENTER_CRITICAL(&lock)', 'portEXIT_CRITICAL(&lock)')).run(1))).toEqual(['3000']);
    expect(lines(begin(COUNT('taskENTER_CRITICAL(&lock)', 'taskEXIT_CRITICAL(&lock)')).run(1))).toEqual(['3000']);
  });
  it('a timer waits until the part is over', () => {
    const source = `static volatile int ticks;
static void IRAM_ATTR on(void *arg) { ticks++; }
static portMUX_TYPE lock = portMUX_INITIALIZER_UNLOCKED;
void app_main(void) {
  esp_timer_handle_t t; esp_timer_create_args_t a = { .callback = on, .name = "t" };
  esp_timer_create(&a, &t); esp_timer_start_periodic(t, 1000);
  portENTER_CRITICAL(&lock);
  int64_t end = esp_timer_get_time() + 5000; while (esp_timer_get_time() < end) { }
  int inside = ticks;
  portEXIT_CRITICAL(&lock);
  vTaskDelay(1);
  printf("%d %d\\n", inside, ticks > 0);
}`;
    expect(lines(begin(source).run(0.5))).toEqual(['0 1']);
  });
});

describe('what the tasks do', () => {
  const STATS = 'CONFIG_FREERTOS_USE_TRACE_FACILITY=y\nCONFIG_FREERTOS_USE_STATS_FORMATTING_FUNCTIONS=y\nCONFIG_FREERTOS_GENERATE_RUN_TIME_STATS=y\n';
  const SHOW = 'static char text[900];\nvoid app_main(void) { vTaskDelay(5); vTaskList(text); printf("%s", text); vTaskGetRunTimeStats(text); printf("%s", text); }';
  it('a list with state, priority, free stack and number, and one with the time', () => {
    const text = lines(begin(SHOW, STATS).run(0.5));
    expect(text.find((l) => l.startsWith('main'))).toMatch(/^main +\tX\t1\t\d+\t\d+$/);
    expect(text.filter((l) => /^(IDLE0|IDLE1|ipc0|ipc1|esp_timer|Tmr Svc) /.test(l))).toHaveLength(12);
    expect(text.find((l) => /^IDLE1 +\t\d+\t/.test(l))).toMatch(/\t\t?(9\d|100)%$/);
  });
  it('a chip with one core has one idle task', () => {
    const text = lines(begin(SHOW, STATS, C3).run(0.5));
    expect(text.some((l) => /^IDLE +\t/.test(l))).toBe(true);
    expect(text.some((l) => l.startsWith('ipc') || l.startsWith('IDLE1'))).toBe(false);
  });
  it('without the settings it says which lines are missing', () => {
    expect(() => begin(SHOW).run(0.5)).toThrow('CONFIG_FREERTOS_USE_TRACE_FACILITY=y');
  });
  it('the state of every task as numbers', () => {
    const source = `static void work(void *arg) { while (1) { int64_t end = esp_timer_get_time() + 3000; while (esp_timer_get_time() < end) { } vTaskDelay(1); } }
void app_main(void) {
  TaskHandle_t h; xTaskCreatePinnedToCore(work, "work", 2048, NULL, 5, &h, 0); vTaskDelay(50);
  static TaskStatus_t list[20]; configRUN_TIME_COUNTER_TYPE all; UBaseType_t n = uxTaskGetSystemState(list, 20, &all);
  for (int i = 0; i < n; i++) if (list[i].xHandle == h) printf("%s %d %d\\n", list[i].pcTaskName, (int)list[i].uxCurrentPriority, (int)(list[i].ulRunTimeCounter * 100 / all));
  printf("%d %d\\n", n == uxTaskGetNumberOfTasks(), (int)uxTaskGetSystemState(list, 2, NULL));
}`;
    const [work, rest] = lines(begin(source, STATS).run(1));
    expect(work).toMatch(/^work 5 (2[5-9]|3\d)$/);
    expect(rest).toBe('1 0');
  });
});

describe('the watchdog of the tasks', () => {
  const BUSY = 'void app_main(void) { printf("go\\n"); while (1) { } }';
  it('says which idle task did not run, and goes on', () => {
    const t = begin(BUSY).run(6);
    const text = t.text;
    expect(text).toMatch(/E \(5\d\d\d\) task_wdt: Task watchdog got triggered\. The following tasks\/users did not reset the watchdog in time:/);
    expect(text).toMatch(/task_wdt: {2}- IDLE0 \(CPU 0\)/);
    expect(text).toMatch(/task_wdt: CPU 0: main/);
    expect(text).toMatch(/task_wdt: Print CPU 0 \(current core\) backtrace/);
    expect(text.match(/^go/gm)).toHaveLength(1);
  });
  it('an empty endless loop holds its core, and the other tasks go on', () => {
    const t = begin('static void side(void *arg) { for (int i = 0; i < 3; i++) { printf("side %d\\n", i); vTaskDelay(10); } while (1) { } }\nvoid app_main(void) { xTaskCreatePinnedToCore(side, "side", 2048, NULL, 1, NULL, 1); while (1) { } }').run(1);
    expect(lines(t)).toEqual(['side 0', 'side 1', 'side 2']);
    const arduino = new Trial({ u: ESP32 }, [], 'void side(void *) { for (int i = 0; i < 3; i++) { Serial.println(i); vTaskDelay(10); } while (1); }\nvoid setup() { Serial.begin(115200); xTaskCreatePinnedToCore(side, "side", 2048, NULL, 1, NULL, 0); }\nvoid loop() { while (true) { } }').run(1);
    expect(lines(arduino)).toEqual(['0', '1', '2']);
  });
  it('starts the board again when the setting says so', () => {
    const t = begin(BUSY, 'CONFIG_ESP_TASK_WDT_PANIC=y\nCONFIG_ESP_TASK_WDT_TIMEOUT_S=1\n').run(2.5);
    expect(t.text.match(/^go/gm)!.length).toBeGreaterThan(1);
  });
  it('watches a task and a user that the program names', () => {
    const source = `void app_main(void) {
  esp_task_wdt_config_t c = { .timeout_ms = 500, .idle_core_mask = 0, .trigger_panic = false };
  ESP_ERROR_CHECK(esp_task_wdt_reconfigure(&c)); ESP_ERROR_CHECK(esp_task_wdt_add(NULL));
  esp_task_wdt_user_handle_t a, b; ESP_ERROR_CHECK(esp_task_wdt_add_user("near", &a)); ESP_ERROR_CHECK(esp_task_wdt_add_user("far", &b));
  for (int i = 0; i < 10; i++) { esp_task_wdt_reset(); esp_task_wdt_reset_user(a); if (i < 5) esp_task_wdt_reset_user(b); vTaskDelay(20); }
  printf("%s %s\\n", esp_err_to_name(esp_task_wdt_delete_user(b)), esp_err_to_name(esp_task_wdt_status(NULL)));
}`;
    const text = begin(source).run(2.5).text;
    expect(text).toMatch(/task_wdt: {2}- far/);
    expect(text).not.toMatch(/task_wdt: {2}- (near|main)/);
    expect(text).toContain('ESP_OK ESP_OK');
  });
  it('a queue made the general way keeps its order', () => {
    const source = 'void app_main(void) { QueueHandle_t q = xQueueGenericCreate(3, sizeof(int), 0); int a = 1, b = 2, c = 0; xQueueGenericSend(q, &a, 0, queueSEND_TO_BACK); xQueueGenericSend(q, &b, 0, queueSEND_TO_FRONT); xQueueReceive(q, &c, 0); printf("%d %d\\n", c, (int)uxQueueMessagesWaiting(q)); }';
    expect(lines(begin(source).run(0.2))).toEqual(['2 1']);
  });
});

describe('waiting for a time', () => {
  it('a loop that only looks at the clock ends at the right moment', () => {
    const source = 'void app_main(void) { int64_t from = esp_timer_get_time(); while (esp_timer_get_time() - from < 250000) { } int64_t now = esp_timer_get_time(); printf("%d\\n", (int)(now - from)); }';
    const took = Number(lines(begin(source).run(0.5))[0]);
    expect(took).toBeGreaterThanOrEqual(250000);
    expect(took).toBeLessThan(250005);
  });
});

describe('the console', () => {
  it('takes as long as its 115200 bits a second', () => {
    const t = begin('void app_main(void) { int64_t from = esp_timer_get_time(); for (int i = 0; i < 128; i++) printf("%039d\\n", i); printf("took %d\\n", (int)((esp_timer_get_time() - from) / 1000)); }').run(1);
    const ms = Number(/took (\d+)/.exec(t.text)![1]);
    expect(ms).toBeGreaterThan(380);
    expect(ms).toBeLessThan(520);
  });
});

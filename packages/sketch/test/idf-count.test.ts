import { expect, test } from 'vitest';
import { Trial } from './show.ts';

const ESP32 = 'espressif/esp32-devkitc-v4';
const IDF = `#include <stdio.h>
#include <inttypes.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/queue.h"
#include "freertos/semphr.h"
#include "driver/gpio.h"
#include "esp_timer.h"
#include "esp_log.h"
#include "esp_check.h"
`;
const plain = (text: string) => text.replace(/\u001b\[[\d;]*m/g, '').replace(/^([EWI]) \(\d+\)/gm, '$1');

test('a timer calls a function at its numbers, stops, starts from zero and gets a new number while it runs', () => {
  const t = new Trial({ u: ESP32 }, [], `${IDF}
#include "driver/gptimer.h"
static QueueHandle_t queue;
static int way;
static bool IRAM_ATTR on_alarm(gptimer_handle_t timer, const gptimer_alarm_event_data_t *edata, void *user_ctx)
{
    BaseType_t woken = pdFALSE;
    uint64_t v[2] = { edata->count_value, edata->alarm_value };
    if (way == 0) gptimer_stop(timer);
    if (way == 2) {
        gptimer_alarm_config_t next = { .alarm_count = edata->alarm_value + 250 };
        gptimer_set_alarm_action(timer, &next);
    }
    xQueueSendFromISR(queue, v, &woken);
    return woken == pdTRUE;
}
void app_main(void)
{
    queue = xQueueCreate(10, sizeof(uint64_t) * 2);
    gptimer_handle_t timer = NULL;
    gptimer_config_t config = { .clk_src = GPTIMER_CLK_SRC_DEFAULT, .direction = GPTIMER_COUNT_UP, .resolution_hz = 1000000 };
    ESP_ERROR_CHECK(gptimer_new_timer(&config, &timer));
    printf("%s\\n", esp_err_to_name(gptimer_start(timer)));
    gptimer_event_callbacks_t cbs = { .on_alarm = on_alarm };
    ESP_ERROR_CHECK(gptimer_register_event_callbacks(timer, &cbs, NULL));
    ESP_ERROR_CHECK(gptimer_enable(timer));
    gptimer_alarm_config_t alarm = { .alarm_count = 30000 };
    ESP_ERROR_CHECK(gptimer_set_alarm_action(timer, &alarm));
    int64_t from = esp_timer_get_time();
    ESP_ERROR_CHECK(gptimer_start(timer));
    uint64_t v[2];
    xQueueReceive(queue, v, portMAX_DELAY);
    printf("%llu %llu %d\\n", v[0], v[1], (int)((esp_timer_get_time() - from + 500) / 1000));
    uint64_t count;
    gptimer_get_raw_count(timer, &count);
    vTaskDelay(3);
    uint64_t still;
    gptimer_get_raw_count(timer, &still);
    printf("%d\\n", count == still);

    way = 1;
    gptimer_set_raw_count(timer, 0);
    alarm.alarm_count = 250;
    alarm.flags.auto_reload_on_alarm = true;
    gptimer_set_alarm_action(timer, &alarm);
    from = esp_timer_get_time();
    gptimer_start(timer);
    for (int i = 0; i < 40; i++) xQueueReceive(queue, v, portMAX_DELAY);
    int took = esp_timer_get_time() - from;
    printf("%d %d\\n", v[0] < 10, (took + 25) / 50);

    way = 2;
    alarm.flags.auto_reload_on_alarm = false;
    gptimer_stop(timer);
    xQueueReset(queue);
    gptimer_set_raw_count(timer, 0);
    gptimer_set_alarm_action(timer, &alarm);
    gptimer_start(timer);
    for (int i = 0; i < 3; i++) xQueueReceive(queue, v, portMAX_DELAY);
    printf("%llu\\n", v[1]);
    printf("%s\\n", esp_err_to_name(gptimer_disable(timer)));
}`).run(0.3);
  expect(plain(t.text)).toBe('ESP_ERR_INVALID_STATE\n30002 30000 30\n1\n1 200\n750\nE gptimer: gptimer_disable(368): timer not in enable state\nESP_ERR_INVALID_STATE');
  expect(t.notes.some((n) => n.includes('gptimer_enable'))).toBe(true);
});

test('so many timers as the chip has, and a clock that it does not lead there', () => {
  const program = (source = 'GPTIMER_CLK_SRC_DEFAULT') => `${IDF}
#include "driver/gptimer.h"
void app_main(void)
{
    gptimer_config_t config = { .clk_src = ${source}, .direction = GPTIMER_COUNT_UP, .resolution_hz = 3000000 };
    for (int i = 0; i < 5; i++) {
        gptimer_handle_t timer;
        esp_err_t err = gptimer_new_timer(&config, &timer);
        if (err) { printf("%d %s\\n", i, esp_err_to_name(err)); break; }
    }
}`;
  const lost = 'W gptimer: resolution lost, expect 3000000, real 3076923';
  const full = (n: number) => `E gptimer: gptimer_register_to_group(65): no free timer\nE gptimer: gptimer_new_timer(144): register timer failed\n${n} ESP_ERR_NOT_FOUND`;
  expect(plain(new Trial({ u: ESP32 }, [], program()).run(0.1).text)).toBe(`${Array(4).fill(lost).join('\n')}\n${full(4)}`);
  expect(plain(new Trial({ u: 'espressif/esp32-c3-devkitm-1' }, [], program()).run(0.1).text)).toBe(`${lost}\n${lost}\n${full(2)}`);
  expect(plain(new Trial({ u: ESP32 }, [], program('0')).run(0.1).text)).toContain('0 ESP_ERR_INVALID_ARG');
});

const KNOB = ['u:3V3 k:VCC', 'u:GND1 k:GND', 'u:GPIO25 k:CLK', 'u:GPIO26 k:DT'];
/** A unit with two channels that reads an encoder in all four steps, as the official example does it. */
const encoder = (more: string) => `${IDF}
#include "driver/pulse_cnt.h"
static bool on_reach(pcnt_unit_handle_t unit, const pcnt_watch_event_data_t *edata, void *user_ctx)
{
    BaseType_t high_task_wakeup;
    QueueHandle_t queue = (QueueHandle_t)user_ctx;
    xQueueSendFromISR(queue, &(edata->watch_point_value), &high_task_wakeup);
    return (high_task_wakeup == pdTRUE);
}
void app_main(void)
{
    pcnt_unit_config_t unit_config = { .high_limit = 12, .low_limit = -12, .flags.accum_count = LONG };
    pcnt_unit_handle_t pcnt_unit = NULL;
    ESP_ERROR_CHECK(pcnt_new_unit(&unit_config, &pcnt_unit));
    pcnt_glitch_filter_config_t filter_config = { .max_glitch_ns = 1000 };
    ESP_ERROR_CHECK(pcnt_unit_set_glitch_filter(pcnt_unit, &filter_config));
    pcnt_chan_config_t chan_a_config = { .edge_gpio_num = 25, .level_gpio_num = 26 };
    pcnt_channel_handle_t pcnt_chan_a = NULL;
    ESP_ERROR_CHECK(pcnt_new_channel(pcnt_unit, &chan_a_config, &pcnt_chan_a));
    pcnt_chan_config_t chan_b_config = { .edge_gpio_num = 26, .level_gpio_num = 25 };
    pcnt_channel_handle_t pcnt_chan_b = NULL;
    ESP_ERROR_CHECK(pcnt_new_channel(pcnt_unit, &chan_b_config, &pcnt_chan_b));
    ESP_ERROR_CHECK(pcnt_channel_set_edge_action(pcnt_chan_a, PCNT_CHANNEL_EDGE_ACTION_DECREASE, PCNT_CHANNEL_EDGE_ACTION_INCREASE));
    ESP_ERROR_CHECK(pcnt_channel_set_level_action(pcnt_chan_a, PCNT_CHANNEL_LEVEL_ACTION_KEEP, PCNT_CHANNEL_LEVEL_ACTION_INVERSE));
    ESP_ERROR_CHECK(pcnt_channel_set_edge_action(pcnt_chan_b, PCNT_CHANNEL_EDGE_ACTION_INCREASE, PCNT_CHANNEL_EDGE_ACTION_DECREASE));
    ESP_ERROR_CHECK(pcnt_channel_set_level_action(pcnt_chan_b, PCNT_CHANNEL_LEVEL_ACTION_KEEP, PCNT_CHANNEL_LEVEL_ACTION_INVERSE));
${more}
}`;
const start = `
    int watch_points[] = {-12, -6, 0, 6, 12};
    for (size_t i = 0; i < sizeof(watch_points) / sizeof(watch_points[0]); i++) ESP_ERROR_CHECK(pcnt_unit_add_watch_point(pcnt_unit, watch_points[i]));
    pcnt_event_callbacks_t cbs = { .on_reach = on_reach };
    QueueHandle_t queue = xQueueCreate(10, sizeof(int));
    ESP_ERROR_CHECK(pcnt_unit_register_event_callbacks(pcnt_unit, &cbs, queue));
    ESP_ERROR_CHECK(pcnt_unit_enable(pcnt_unit));
    ESP_ERROR_CHECK(pcnt_unit_clear_count(pcnt_unit));
    ESP_ERROR_CHECK(pcnt_unit_start(pcnt_unit));
    int pulse_count = 0, event_count = 0;
    while (1) {
        if (xQueueReceive(queue, &event_count, pdMS_TO_TICKS(100))) printf("at %d\\n", event_count);
        else {
            ESP_ERROR_CHECK(pcnt_unit_get_count(pcnt_unit, &pulse_count));
            printf("%d\\n", pulse_count);
        }
    }`;

test('a rotary encoder on a pulse counter: four steps for a click, both ways, with numbers that are watched', () => {
  const t = new Trial({ u: ESP32, k: 'generic/rotary-encoder-ky-040' }, KNOB, encoder(start).replace('LONG', 'false')).run(0.15);
  const after = (notches: number) => {
    const before = t.text.length;
    const lines = t.sense('k', { notches }).run(0.15).text.slice(before).trim().split('\n');
    return lines.filter((l, i) => l.startsWith('at') || i === lines.length - 1);
  };
  expect(t.text).toBe('0');
  expect(after(1).at(-1)).toBe('4');
  expect(after(2)).toEqual(['at 6', '8']);
  // At the limit the count starts again from zero.
  expect(after(3)).toEqual(['at 12', 'at 0', '0']);
  expect(after(2).at(-1)).toBe('-4');
  expect(after(3)).toEqual(['at 0', '0']);
  expect(after(-3)).toContain('at -12');
  expect(t.notes).toEqual([]);
});

test('with accum_count the count goes on over the limits', () => {
  const t = new Trial({ u: ESP32, k: 'generic/rotary-encoder-ky-040' }, KNOB, encoder(start).replace('LONG', 'true')).run(0.15);
  t.sense('k', { notches: 7 }).run(0.3);
  expect(t.text.split('\n').at(-1)).toBe('28');
  t.sense('k', { notches: -4 }).run(0.3);
  expect(t.text.split('\n').at(-1)).toBe('-16');
});

test('counts the waves of another pin, and two filters decide what is a pulse', () => {
  const t = new Trial({ u: ESP32 }, ['u:GPIO18 u:GPIO27'], `${IDF}
#include "driver/pulse_cnt.h"
#include "driver/ledc.h"
static pcnt_unit_handle_t unit(int glitch)
{
    pcnt_unit_handle_t u;
    pcnt_unit_config_t c = { .high_limit = 32767, .low_limit = -1 };
    ESP_ERROR_CHECK(pcnt_new_unit(&c, &u));
    pcnt_glitch_filter_config_t f = { .max_glitch_ns = glitch };
    ESP_ERROR_CHECK(pcnt_unit_set_glitch_filter(u, &f));
    pcnt_chan_config_t cc = { .edge_gpio_num = 27, .level_gpio_num = -1 };
    pcnt_channel_handle_t ch;
    ESP_ERROR_CHECK(pcnt_new_channel(u, &cc, &ch));
    ESP_ERROR_CHECK(pcnt_channel_set_edge_action(ch, PCNT_CHANNEL_EDGE_ACTION_INCREASE, PCNT_CHANNEL_EDGE_ACTION_HOLD));
    printf("%s\\n", esp_err_to_name(pcnt_unit_start(u)));
    ESP_ERROR_CHECK(pcnt_unit_enable(u));
    ESP_ERROR_CHECK(pcnt_unit_clear_count(u));
    ESP_ERROR_CHECK(pcnt_unit_start(u));
    return u;
}
void app_main(void)
{
    ledc_timer_config_t lt = { .speed_mode = LEDC_LOW_SPEED_MODE, .timer_num = LEDC_TIMER_0, .duty_resolution = LEDC_TIMER_10_BIT, .freq_hz = 2000, .clk_cfg = LEDC_AUTO_CLK };
    ESP_ERROR_CHECK(ledc_timer_config(&lt));
    // High for 5 microseconds of 500.
    ledc_channel_config_t lc = { .gpio_num = 18, .speed_mode = LEDC_LOW_SPEED_MODE, .channel = LEDC_CHANNEL_0, .timer_sel = LEDC_TIMER_0, .duty = 10 };
    ESP_ERROR_CHECK(ledc_channel_config(&lc));
    pcnt_unit_handle_t a = unit(1000), b = unit(10000);
    vTaskDelay(pdMS_TO_TICKS(100));
    int n, m;
    pcnt_unit_get_count(a, &n);
    pcnt_unit_get_count(b, &m);
    printf("%d %d\\n", (n + 5) / 10, m);
}`).run(0.3);
  expect(plain(t.text)).toBe('E pcnt: pcnt_unit_start(460): unit not enabled yet\nESP_ERR_INVALID_STATE\nE pcnt: pcnt_unit_start(460): unit not enabled yet\nESP_ERR_INVALID_STATE\n20 0');
});

test('what a pulse counter refuses, and chips without one', () => {
  const t = new Trial({ u: ESP32 }, [], encoder(`
    pcnt_channel_handle_t third;
    printf("%s\\n", esp_err_to_name(pcnt_new_channel(pcnt_unit, &chan_a_config, &third)));
    for (int p = 1; p < 4; p++) printf("%s\\n", esp_err_to_name(pcnt_unit_add_watch_point(pcnt_unit, p)));
    printf("%s\\n", esp_err_to_name(pcnt_unit_add_watch_point(pcnt_unit, 13)));
    printf("%s\\n", esp_err_to_name(pcnt_unit_remove_watch_point(pcnt_unit, 5)));
    printf("%s\\n", esp_err_to_name(pcnt_del_unit(pcnt_unit)));`).replace('LONG', 'false')).run(0.1);
  expect(plain(t.text).split('\n')).toEqual([
    'E pcnt: pcnt_new_channel(797): no free channel in unit (0,0)',
    'ESP_ERR_NOT_FOUND',
    'ESP_OK',
    'ESP_OK',
    'E pcnt: pcnt_unit_add_watch_point(634): add watchpoint 3 failed',
    'ESP_ERR_NOT_FOUND',
    'E pcnt: pcnt_unit_add_watch_point(564): watch_point out of limit',
    'ESP_ERR_INVALID_ARG',
    'E pcnt: pcnt_unit_remove_watch_point(675): watch point 5 not added yet',
    'ESP_ERR_INVALID_STATE',
    'E pcnt: pcnt_del_unit(337): channel 0 still in working',
    'ESP_ERR_INVALID_STATE',
  ]);
  expect(() => new Trial({ u: 'espressif/esp32-c3-devkitm-1' }, [], encoder('').replace('LONG', 'false'))).toThrow('The ESP32-C3 has no pulse counter');
});

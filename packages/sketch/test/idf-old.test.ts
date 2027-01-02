import { expect, test } from 'vitest';
import { Trial } from './show.ts';

/** The drivers that ESP-IDF 5.5 still has from older versions, in programs as people wrote them. */

const ESP32 = 'espressif/esp32-devkitc-v4';
const IDF = `#include <stdio.h>
#include <string.h>
#include <inttypes.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/queue.h"
#include "freertos/ringbuf.h"
#include "esp_log.h"
#include "esp_check.h"
#include "driver/gpio.h"
`;
const plain = (text: string) => text.replace(/\u001b\[[\d;]*m/g, '').replace(/^([EWI]) \(\d+\)/gm, '$1');

test('a timer of a group calls a function that sends its numbers through a queue', () => {
  const t = new Trial({ u: ESP32 }, [], `${IDF}
#include "driver/timer.h"
#define TIMER_DIVIDER (16)
#define TIMER_SCALE (TIMER_BASE_CLK / TIMER_DIVIDER)
typedef struct { int timer_group; int timer_idx; int alarm_interval; bool auto_reload; } info_t;
typedef struct { info_t info; uint64_t count; } event_t;
static QueueHandle_t queue;
static bool IRAM_ATTR on_timer(void *args)
{
    BaseType_t woken = pdFALSE;
    info_t *info = (info_t *)args;
    uint64_t count = timer_group_get_counter_value_in_isr(info->timer_group, info->timer_idx);
    event_t evt = { .info = { .timer_group = info->timer_group, .timer_idx = info->timer_idx, .alarm_interval = info->alarm_interval, .auto_reload = info->auto_reload }, .count = count };
    if (!info->auto_reload) {
        count += info->alarm_interval * TIMER_SCALE;
        timer_group_set_alarm_value_in_isr(info->timer_group, info->timer_idx, count);
    }
    xQueueSendFromISR(queue, &evt, &woken);
    return woken == pdTRUE;
}
static void start(int group, int timer, bool auto_reload, int interval)
{
    timer_config_t config = { .divider = TIMER_DIVIDER, .counter_dir = TIMER_COUNT_UP, .counter_en = TIMER_PAUSE, .alarm_en = TIMER_ALARM_EN, .auto_reload = auto_reload };
    ESP_ERROR_CHECK(timer_init(group, timer, &config));
    timer_set_counter_value(group, timer, 0);
    timer_set_alarm_value(group, timer, interval * TIMER_SCALE);
    timer_enable_intr(group, timer);
    info_t *info = calloc(1, sizeof(info_t));
    info->timer_group = group; info->timer_idx = timer; info->auto_reload = auto_reload; info->alarm_interval = interval;
    timer_isr_callback_add(group, timer, on_timer, info, 0);
    timer_start(group, timer);
}
void app_main(void)
{
    queue = xQueueCreate(10, sizeof(event_t));
    start(TIMER_GROUP_0, TIMER_0, true, 1);
    start(TIMER_GROUP_1, TIMER_0, false, 2);
    while (1) {
        event_t evt;
        xQueueReceive(queue, &evt, portMAX_DELAY);
        double now; timer_get_counter_time_sec(evt.info.timer_group, evt.info.timer_idx, &now);
        printf("%d %s %.1f %.1f\\n", evt.info.timer_group, evt.info.auto_reload ? "reload" : "go on", (double)evt.count / TIMER_SCALE, now);
    }
}`).run(4.5);
  const [warning, ...lines] = plain(t.text).trim().split('\n');
  expect(warning).toBe('W timer_group: legacy driver is deprecated, please migrate to `driver/gptimer.h`');
  expect(lines.sort()).toEqual(['0 reload 0.0 0.0', '0 reload 0.0 0.0', '0 reload 0.0 0.0', '0 reload 0.0 0.0', '1 go on 2.0 2.0', '1 go on 4.0 4.0']);
  expect(t.notes).toHaveLength(1);
  expect(t.notes[0]).toContain('driver/gptimer.h');
});

test('a counter tells about its limits and its own numbers', () => {
  const t = new Trial({ u: ESP32 }, ['u:GPIO18 u:GPIO4'], `${IDF}
#include "driver/pcnt.h"
#include "driver/ledc.h"
static QueueHandle_t events;
static void IRAM_ATTR on_count(void *arg)
{
    uint32_t status = 0;
    pcnt_get_event_status((pcnt_unit_t)(int)arg, &status);
    xQueueSendFromISR(events, &status, NULL);
}
void app_main(void)
{
    ledc_timer_config_t timer = { .speed_mode = LEDC_LOW_SPEED_MODE, .duty_resolution = LEDC_TIMER_10_BIT, .timer_num = LEDC_TIMER_1, .freq_hz = 100 };
    ledc_timer_config(&timer);
    ledc_channel_config_t channel = { .gpio_num = 18, .speed_mode = LEDC_LOW_SPEED_MODE, .channel = LEDC_CHANNEL_1, .timer_sel = LEDC_TIMER_1, .duty = 512 };
    ledc_channel_config(&channel);
    events = xQueueCreate(10, sizeof(uint32_t));
    pcnt_config_t config = { .pulse_gpio_num = 4, .ctrl_gpio_num = 5, .channel = PCNT_CHANNEL_0, .unit = PCNT_UNIT_0, .pos_mode = PCNT_COUNT_INC, .neg_mode = PCNT_COUNT_DIS, .lctrl_mode = PCNT_MODE_REVERSE, .hctrl_mode = PCNT_MODE_KEEP, .counter_h_lim = 10, .counter_l_lim = -10 };
    pcnt_unit_config(&config);
    pcnt_set_filter_value(PCNT_UNIT_0, 100);
    pcnt_filter_enable(PCNT_UNIT_0);
    pcnt_set_event_value(PCNT_UNIT_0, PCNT_EVT_THRES_1, 5);
    pcnt_event_enable(PCNT_UNIT_0, PCNT_EVT_THRES_1);
    pcnt_event_enable(PCNT_UNIT_0, PCNT_EVT_H_LIM);
    pcnt_counter_pause(PCNT_UNIT_0);
    pcnt_counter_clear(PCNT_UNIT_0);
    pcnt_isr_service_install(0);
    pcnt_isr_handler_add(PCNT_UNIT_0, on_count, (void *)PCNT_UNIT_0);
    pcnt_counter_resume(PCNT_UNIT_0);
    for (int i = 0; i < 4; i++) {
        uint32_t status;
        xQueueReceive(events, &status, portMAX_DELAY);
        int16_t count; pcnt_get_counter_value(PCNT_UNIT_0, &count);
        printf("%s%s %d\\n", status & PCNT_EVT_THRES_1 ? "half" : "", status & PCNT_EVT_H_LIM ? "full" : "", count);
    }
}`).run(0.5);
  expect(plain(t.text).trim().split('\n').slice(1)).toEqual(['half 5', 'full 0', 'half 5', 'full 0']);
});

test('a servo, two turned waves with a pause between them, and the echo of a distance sensor', () => {
  const t = new Trial({ u: ESP32, s: 'towerpro/sg90', d: 'generic/hc-sr04' }, ['u:5V s:VCC', 'u:GND1 s:GND', 'u:GPIO18 s:Signal', 'u:5V d:VCC', 'u:GND1 d:GND', 'u:GPIO4 d:Trig', 'u:GPIO5 d:Echo'], `${IDF}
#include "driver/mcpwm.h"
static uint32_t begin_, length_;
static bool on_edge(mcpwm_unit_t mcpwm, mcpwm_capture_channel_id_t cap_sig, const cap_event_data_t *edata, void *arg)
{
    if (edata->cap_edge == MCPWM_POS_EDGE) begin_ = edata->cap_value;
    else length_ = edata->cap_value - begin_;
    return false;
}
void app_main(void)
{
    mcpwm_gpio_init(MCPWM_UNIT_0, MCPWM0A, 18);
    mcpwm_config_t servo = { .frequency = 50, .cmpr_a = 0, .counter_mode = MCPWM_UP_COUNTER, .duty_mode = MCPWM_DUTY_MODE_0 };
    mcpwm_init(MCPWM_UNIT_0, MCPWM_TIMER_0, &servo);
    ESP_ERROR_CHECK(mcpwm_set_duty_in_us(MCPWM_UNIT_0, MCPWM_TIMER_0, MCPWM_OPR_A, 1500));
    mcpwm_config_t bridge = { .frequency = 1000, .cmpr_a = 40.0, .cmpr_b = 40.0, .counter_mode = MCPWM_UP_COUNTER, .duty_mode = MCPWM_DUTY_MODE_0 };
    mcpwm_gpio_init(MCPWM_UNIT_1, MCPWM1A, 25);
    mcpwm_gpio_init(MCPWM_UNIT_1, MCPWM1B, 26);
    mcpwm_init(MCPWM_UNIT_1, MCPWM_TIMER_1, &bridge);
    mcpwm_deadtime_enable(MCPWM_UNIT_1, MCPWM_TIMER_1, MCPWM_ACTIVE_HIGH_COMPLIMENT_MODE, 1000, 1000);
    printf("%lu Hz, %.1f %%, %lu us\\n", mcpwm_get_frequency(MCPWM_UNIT_1, MCPWM_TIMER_1), mcpwm_get_duty(MCPWM_UNIT_1, MCPWM_TIMER_1, MCPWM_OPR_A), mcpwm_get_duty_in_us(MCPWM_UNIT_1, MCPWM_TIMER_1, MCPWM_OPR_A));
    mcpwm_gpio_init(MCPWM_UNIT_0, MCPWM_CAP_0, 5);
    mcpwm_capture_config_t capture = { .cap_edge = MCPWM_BOTH_EDGE, .cap_prescale = 1, .capture_cb = on_edge, .user_data = NULL };
    ESP_ERROR_CHECK(mcpwm_capture_enable_channel(MCPWM_UNIT_0, MCPWM_SELECT_CAP0, &capture));
    gpio_set_direction(4, GPIO_MODE_OUTPUT);
    gpio_set_level(4, 1);
    esp_rom_delay_us(10);
    gpio_set_level(4, 0);
    vTaskDelay(pdMS_TO_TICKS(100));
    printf("%.0f cm\\n", (float)length_ * (1000000.0 / mcpwm_capture_get_resolution(MCPWM_UNIT_0)) / 58);
    vTaskDelay(pdMS_TO_TICKS(1000));
    mcpwm_set_signal_high(MCPWM_UNIT_1, MCPWM_TIMER_1, MCPWM_GEN_A);
    printf("%s\\n", esp_err_to_name(mcpwm_set_duty(MCPWM_UNIT_0, MCPWM_TIMER_2, MCPWM_GEN_A, 10)));
}`).sense('d', { centimetres: 30 }).run(1);
  expect(t.board.hands.get('GPIO18')).toEqual({ duty: 0.075, hertz: 50 });
  // 40 % less 0.1 ms on one side, the rest less 0.1 ms on the other one
  expect(t.board.hands.get('GPIO25')).toEqual({ duty: expect.closeTo(0.3, 3) as number, hertz: 1000 });
  expect(t.board.hands.get('GPIO26')).toEqual({ duty: expect.closeTo(0.5, 3) as number, hertz: 1000 });
  t.run(0.5);
  expect(t.board.hands.get('GPIO25')).toBe('high');
  expect(plain(t.text).trim().split('\n').slice(1)).toEqual(['1000 Hz, 40.0 %, 400 us', '30 cm', 'E mcpwm(legacy): mcpwm_set_duty(341): MCPWM DRIVER NOT INITIALIZED', 'ESP_ERR_INVALID_STATE']);
});

test('lights with a translator, and a remote control over a ring buffer', () => {
  const lights = new Trial({ u: ESP32, d: 'generic/ws2812-ring-12-50mm' }, ['u:5V d:5V', 'u:GND1 d:GND', 'u:GPIO18 d:DI'], `${IDF}
#include "driver/rmt.h"
static uint32_t t0h, t1h, t0l, t1l;
static void IRAM_ATTR adapter(const void *src, rmt_item32_t *dest, size_t src_size, size_t wanted_num, size_t *translated_size, size_t *item_num)
{
    if (src == NULL || dest == NULL) { *translated_size = 0; *item_num = 0; return; }
    const rmt_item32_t bit0 = {{{ t0h, 1, t0l, 0 }}};
    const rmt_item32_t bit1 = {{{ t1h, 1, t1l, 0 }}};
    size_t size = 0, num = 0;
    uint8_t *psrc = (uint8_t *)src;
    rmt_item32_t *pdest = dest;
    while (size < src_size && num < wanted_num) {
        for (int i = 0; i < 8; i++) {
            if (*psrc & (1 << (7 - i))) pdest->val = bit1.val;
            else pdest->val = bit0.val;
            num++; pdest++;
        }
        size++; psrc++;
    }
    *translated_size = size;
    *item_num = num;
}
void app_main(void)
{
    rmt_config_t config = RMT_DEFAULT_CONFIG_TX(18, RMT_CHANNEL_0);
    config.clk_div = 2;
    ESP_ERROR_CHECK(rmt_config(&config));
    ESP_ERROR_CHECK(rmt_driver_install(config.channel, 0, 0));
    uint32_t hertz = 0;
    ESP_ERROR_CHECK(rmt_get_counter_clock(RMT_CHANNEL_0, &hertz));
    float ratio = (float)hertz / 1e9;
    t0h = (uint32_t)(ratio * 350); t0l = (uint32_t)(ratio * 1000); t1h = (uint32_t)(ratio * 1000); t1l = (uint32_t)(ratio * 350);
    rmt_translator_init(RMT_CHANNEL_0, adapter);
    uint8_t pixels[36] = {0};
    for (int i = 0; i < 12; i++) { pixels[3 * i] = 0; pixels[3 * i + 1] = i % 2 ? 0 : 200; pixels[3 * i + 2] = i % 2 ? 100 : 0; }
    ESP_ERROR_CHECK(rmt_write_sample(RMT_CHANNEL_0, pixels, sizeof(pixels), true));
    printf("%lu %s\\n", hertz, esp_err_to_name(rmt_wait_tx_done(RMT_CHANNEL_0, pdMS_TO_TICKS(100))));
}`).run(0.2);
  expect(plain(lights.text)).toContain('40000000 ESP_OK');
  const color = (i: number) => lights.rig.wiring.device('d')!.light(String(i))!;
  expect([(color(0).color! >> 16) & 255, color(0).color! & 0xffff]).toEqual([expect.any(Number), 0]);
  expect([color(1).color! >> 8, (color(1).color! & 255) > 0]).toEqual([0, true]);

  const remote = new Trial({ u: ESP32, d: 'vishay/tsop38238' }, ['u:3V3 d:VS', 'u:GND1 d:GND', 'u:GPIO19 d:OUT'], `${IDF}
#include "driver/rmt.h"
void app_main(void)
{
    rmt_config_t config = RMT_DEFAULT_CONFIG_RX(19, RMT_CHANNEL_4);
    ESP_ERROR_CHECK(rmt_config(&config));
    ESP_ERROR_CHECK(rmt_driver_install(config.channel, 1000, 0));
    RingbufHandle_t rb = NULL;
    rmt_get_ringbuf_handle(RMT_CHANNEL_4, &rb);
    rmt_rx_start(RMT_CHANNEL_4, true);
    while (1) {
        size_t length = 0;
        rmt_item32_t *items = (rmt_item32_t *)xRingbufferReceive(rb, &length, portMAX_DELAY);
        if (items) {
            length /= 4;
            uint32_t code = 0;
            if (length > 32) for (int i = 0; i < 32; i++) if (items[i + 1].duration1 > 1000) code |= 1UL << i;
            printf("%d %d %d %08lX\\n", length, items[0].level0, items[0].duration0 / 100, code);
            vRingbufferReturnItem(rb, (void *)items);
        }
    }
}`).run(0.05).sense('d', { remote: 1 }).run(0.3);
  expect(plain(remote.text).trim().split('\n').slice(1)).toEqual(['34 0 90 BA45FF00', '2 0 90 00000000', '2 0 90 00000000']);
});

test('sends a list of pulses by hand and waits for its end', () => {
  const t = new Trial({ u: ESP32 }, [], `${IDF}
#include "driver/rmt.h"
static void on_end(rmt_channel_t channel, void *arg) { *(int *)arg += 1; }
void app_main(void)
{
    static int ends = 0;
    static const rmt_item32_t morse[] = { {{{ 32767, 1, 32767, 0 }}}, {{{ 32767, 1, 32767, 0 }}}, {{{ 0, 1, 0, 0 }}} };
    rmt_register_tx_end_callback(on_end, &ends);
    printf("%s\\n", esp_err_to_name(rmt_write_items(RMT_CHANNEL_0, morse, 3, true)));
    rmt_config_t config = RMT_DEFAULT_CONFIG_TX(18, RMT_CHANNEL_0);
    config.clk_div = 255;
    ESP_ERROR_CHECK(rmt_config(&config));
    ESP_ERROR_CHECK(rmt_driver_install(config.channel, 0, 0));
    int64_t from = esp_timer_get_time();
    ESP_ERROR_CHECK(rmt_write_items(RMT_CHANNEL_0, morse, sizeof(morse) / sizeof(morse[0]), false));
    printf("%s\\n", esp_err_to_name(rmt_wait_tx_done(RMT_CHANNEL_0, pdMS_TO_TICKS(50))));
    ESP_ERROR_CHECK(rmt_wait_tx_done(RMT_CHANNEL_0, portMAX_DELAY));
    printf("%d ms, %d\\n", (int)((esp_timer_get_time() - from) / 1000), ends);
}`).run(0.6);
  expect(plain(t.text).trim().split('\n').slice(1)).toEqual([
    'E rmt(legacy): rmt_write_items(1119): RMT DRIVER ERR',
    'ESP_FAIL',
    'E rmt(legacy): Timeout on wait_tx_done',
    'ESP_ERR_TIMEOUT',
    expect.stringMatching(/^4\d\d ms, 1$/) as string,
  ]);
});

test('the old and the new driver of a part do not go together', () => {
  const t = new Trial({ u: ESP32 }, [], `${IDF}
#include "driver/timer.h"
#include "driver/gptimer.h"
void app_main(void)
{
    timer_config_t config = { .divider = 80, .counter_dir = TIMER_COUNT_UP };
    timer_init(TIMER_GROUP_0, TIMER_0, &config);
    gptimer_handle_t gptimer = NULL;
    gptimer_config_t newer = { .clk_src = GPTIMER_CLK_SRC_DEFAULT, .direction = GPTIMER_COUNT_UP, .resolution_hz = 1000000 };
    gptimer_new_timer(&newer, &gptimer);
    printf("never\\n");
}`);
  expect(() => t.run(0.1)).toThrow('driver/timer.h and driver/gptimer.h');
  expect(plain(t.text)).toContain('CONFLICT! driver_ng is not allowed to be used with the legacy driver');
  expect(t.text).not.toContain('never');
});

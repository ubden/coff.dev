import { expect, test } from 'vitest';
import { Trial } from './show.ts';

/** driver/touch_sens.h and the older driver/touch_pad.h: pins that feel a finger. */

const ESP32 = 'espressif/esp32-devkitc-v4';
const S3 = 'espressif/esp32-s3-devkitc-1';
const plain = (text: string): string => text.replace(/^([EWI]) \(\d+\)/gm, '$1');
const finger = (t: Trial, ...pins: string[]) => t.hold('u', { touched: pins });

/** The steps of the official example: look at the channels without a finger, set the limits from that, then wait for events. */
const NEW = (sample: string, limit: string, ratio: string): string => `
#include <stdio.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "driver/touch_sens.h"
#include "esp_log.h"
#include "esp_check.h"

#define CHANNELS 2
static const char *TAG = "pads";
static const int s_ids[CHANNELS] = {TOUCH_MIN_CHAN_ID + 3, TOUCH_MIN_CHAN_ID + 4};
static touch_channel_handle_t s_chan[CHANNELS];

static bool IRAM_ATTR on_active(touch_sensor_handle_t sens, const touch_active_event_data_t *event, void *ctx)
{
    ESP_EARLY_LOGI(TAG, "[CH %d] active", (int)event->chan_id);
    return false;
}
static bool IRAM_ATTR on_inactive(touch_sensor_handle_t sens, const touch_inactive_event_data_t *event, void *ctx)
{
    ESP_EARLY_LOGI(TAG, "[CH %d] inactive", (int)event->chan_id);
    return false;
}

void app_main(void)
{
    touch_sensor_handle_t sens = NULL;
    touch_sensor_sample_config_t sample[TOUCH_SAMPLE_CFG_NUM] = { ${sample} };
    touch_sensor_config_t sens_cfg = TOUCH_SENSOR_DEFAULT_BASIC_CONFIG(TOUCH_SAMPLE_CFG_NUM, sample);
    ESP_ERROR_CHECK(touch_sensor_new_controller(&sens_cfg, &sens));
    touch_channel_config_t chan_cfg = { .${limit} = {1000}, .charge_speed = TOUCH_CHARGE_SPEED_7, .init_charge_volt = TOUCH_INIT_CHARGE_VOLT_DEFAULT };
    for (int i = 0; i < CHANNELS; i++) {
        ESP_ERROR_CHECK(touch_sensor_new_channel(sens, s_ids[i], &chan_cfg, &s_chan[i]));
        touch_chan_info_t info = {};
        ESP_ERROR_CHECK(touch_sensor_get_channel_info(s_chan[i], &info));
        printf("channel %d is GPIO%d\\n", info.chan_id, info.chan_gpio);
    }
    touch_sensor_filter_config_t filter_cfg = TOUCH_SENSOR_DEFAULT_FILTER_CONFIG();
    ESP_ERROR_CHECK(touch_sensor_config_filter(sens, &filter_cfg));
    ESP_ERROR_CHECK(touch_sensor_enable(sens));
    for (int i = 0; i < 3; i++) ESP_ERROR_CHECK(touch_sensor_trigger_oneshot_scanning(sens, 2000));
    ESP_ERROR_CHECK(touch_sensor_disable(sens));
    for (int i = 0; i < CHANNELS; i++) {
        uint32_t calm[TOUCH_SAMPLE_CFG_NUM] = {};
        ESP_ERROR_CHECK(touch_channel_read_data(s_chan[i], TOUCH_CHAN_DATA_TYPE_SMOOTH, calm));
        printf("calm %lu\\n", calm[0]);
        chan_cfg.${limit}[0] = (uint32_t)(calm[0] * ${ratio});
        ESP_ERROR_CHECK(touch_sensor_reconfig_channel(s_chan[i], &chan_cfg));
    }
    touch_event_callbacks_t callbacks = { .on_active = on_active, .on_inactive = on_inactive };
    ESP_ERROR_CHECK(touch_sensor_register_callbacks(sens, &callbacks, NULL));
    ESP_ERROR_CHECK(touch_sensor_enable(sens));
    ESP_ERROR_CHECK(touch_sensor_start_continuous_scanning(sens));
    while (1) {
        uint32_t now = 0;
        ESP_ERROR_CHECK(touch_channel_read_data(s_chan[0], TOUCH_CHAN_DATA_TYPE_SMOOTH, &now));
        vTaskDelay(pdMS_TO_TICKS(200));
    }
}`;

test.each([
  ['the first ESP32', ESP32, NEW('TOUCH_SENSOR_V1_DEFAULT_SAMPLE_CONFIG(5.0, TOUCH_VOLT_LIM_L_0V5, TOUCH_VOLT_LIM_H_1V7)', 'abs_active_thresh', '(1 - 0.15f)'), [3, 15, 4, 13], [1000, 1120]],
  ['the S3', S3, NEW('TOUCH_SENSOR_V2_DEFAULT_SAMPLE_CONFIG(500, TOUCH_VOLT_LIM_L_0V5, TOUCH_VOLT_LIM_H_2V2)', 'active_thresh', '0.15f'), [4, 4, 5, 5], [30000, 32000]],
])('a finger comes and goes on %s', (_name, board, program, [c0, g0, c1, g1], [least, most]) => {
  const t = new Trial({ u: board }, [], program).run(0.5);
  expect(t.text).toContain(`channel ${c0} is GPIO${g0}\nchannel ${c1} is GPIO${g1}`);
  const calm = [...t.text.matchAll(/calm (\d+)/g)].map((m) => Number(m[1]));
  expect(calm).toHaveLength(2);
  for (const n of calm) expect(n).toSatisfy((v: number) => v > least! && v < most!);
  expect(t.text).not.toContain('active');
  finger(t, `GPIO${g1}`).run(0.3);
  expect(plain(t.text)).toMatch(new RegExp(`I pads: \\[CH ${c1}\\] active$`));
  finger(t).run(0.3);
  expect(plain(t.text)).toMatch(new RegExp(`\\[CH ${c1}\\] active\\nI pads: \\[CH ${c1}\\] inactive$`));
});

const START = `#include <stdio.h>
#include "driver/touch_sens.h"
#include "esp_err.h"
static touch_sensor_handle_t sens;
static void begin(void) {
  touch_sensor_sample_config_t sample[1] = { TOUCH_SENSOR_V1_DEFAULT_SAMPLE_CONFIG(5.0, TOUCH_VOLT_LIM_L_0V5, TOUCH_VOLT_LIM_H_1V7) };
  touch_sensor_config_t cfg = TOUCH_SENSOR_DEFAULT_BASIC_CONFIG(1, sample);
  printf("%s\\n", esp_err_to_name(touch_sensor_new_controller(&cfg, &sens)));
}
static bool seen(touch_sensor_handle_t h, const touch_active_event_data_t *e, void *c) { return false; }
`;

test('the new driver refuses what the real one refuses', () => {
  const t = new Trial({ u: ESP32 }, [], `${START}void app_main(void) {
  begin();
  begin();
  touch_channel_config_t cfg = { .abs_active_thresh = {500} };
  touch_channel_handle_t a, b;
  printf("%s\\n", esp_err_to_name(touch_sensor_new_channel(sens, 2, &cfg, &a)));
  printf("%s\\n", esp_err_to_name(touch_sensor_new_channel(sens, 2, &cfg, &b)));
  printf("%s\\n", esp_err_to_name(touch_sensor_new_channel(sens, 27, &cfg, &b)));
  printf("%s\\n", esp_err_to_name(touch_sensor_start_continuous_scanning(sens)));
  touch_event_callbacks_t calls = { .on_active = seen };
  printf("%s\\n", esp_err_to_name(touch_sensor_register_callbacks(sens, &calls, NULL)));
  printf("%s\\n", esp_err_to_name(touch_sensor_del_controller(sens)));
}`).run(0.2);
  expect(plain(t.text)).toBe(`ESP_OK
E touch: touch_sensor_new_controller(73): Touch sensor has been allocated
ESP_ERR_INVALID_STATE
ESP_OK
E touch: touch_sensor_new_channel(147): The channel 2 has been registered
ESP_ERR_INVALID_STATE
E touch: touch_sensor_new_channel(138): The channel number is out of supported range
ESP_ERR_INVALID_ARG
E touch: touch_sensor_start_continuous_scanning(311): Please enable the touch sensor first
ESP_ERR_INVALID_STATE
E touch: touch_sensor_register_callbacks(430): filter has not configured
ESP_ERR_INVALID_STATE
E touch: touch_sensor_del_controller(108): There are still some touch channels not deleted
ESP_ERR_INVALID_STATE`);
  expect(t.notes.join('\n')).toContain('not the number of the pin');
});

test('the old driver of the first ESP32 reads, filters and calls', () => {
  const t = new Trial({ u: ESP32 }, [], `#include <stdio.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "driver/touch_pad.h"
#include "esp_log.h"
static bool s_hit[TOUCH_PAD_MAX];
static void tp_intr(void *arg) {
  uint32_t status = touch_pad_get_status();
  touch_pad_clear_status();
  for (int i = 0; i < TOUCH_PAD_MAX; i++) if ((status >> i) & 0x01) s_hit[i] = true;
}
void app_main(void) {
  ESP_ERROR_CHECK(touch_pad_init());
  touch_pad_set_fsm_mode(TOUCH_FSM_MODE_TIMER);
  touch_pad_set_voltage(TOUCH_HVOLT_2V7, TOUCH_LVOLT_0V5, TOUCH_HVOLT_ATTEN_1V);
  touch_pad_config(TOUCH_PAD_NUM6, 0);
  touch_pad_filter_start(10);
  uint16_t calm;
  ESP_ERROR_CHECK(touch_pad_read_filtered(TOUCH_PAD_NUM6, &calm));
  printf("calm %d\\n", calm);
  ESP_ERROR_CHECK(touch_pad_set_thresh(TOUCH_PAD_NUM6, calm * 2 / 3));
  touch_pad_isr_register(tp_intr, NULL);
  touch_pad_intr_enable();
  while (1) {
    if (s_hit[6]) { printf("T6 touched\\n"); vTaskDelay(pdMS_TO_TICKS(200)); s_hit[6] = false; }
    vTaskDelay(1);
  }
}`).run(0.3);
  expect(plain(t.text)).toContain('W legacy_touch_driver: legacy touch driver is deprecated, please migrate to use driver/touch_sens.h');
  expect(Number(/calm (\d+)/.exec(t.text)![1])).toBeGreaterThan(1000);
  expect(t.text).not.toContain('touched');
  finger(t, 'GPIO14').run(0.15);
  expect(t.text).toContain('T6 touched');
});

test('the old driver of the S3 tells why it calls', () => {
  const t = new Trial({ u: S3 }, [], `#include <stdio.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/queue.h"
#include "driver/touch_pad.h"
typedef struct { touch_pad_intr_mask_t mask; uint32_t num, status; } event_t;
static QueueHandle_t que;
static void touch_cb(void *arg) {
  int woken = pdFALSE;
  event_t evt;
  evt.mask = touch_pad_read_intr_status_mask();
  evt.status = touch_pad_get_status();
  evt.num = touch_pad_get_current_meas_channel();
  xQueueSendFromISR(que, &evt, &woken);
  if (woken == pdTRUE) portYIELD_FROM_ISR();
}
void app_main(void) {
  que = xQueueCreate(10, sizeof(event_t));
  touch_pad_init();
  touch_pad_config(TOUCH_PAD_NUM9);
  touch_filter_config_t filter = { .mode = TOUCH_PAD_FILTER_IIR_16, .debounce_cnt = 1, .noise_thr = 0, .jitter_step = 4, .smh_lvl = TOUCH_PAD_SMOOTH_IIR_2 };
  touch_pad_filter_set_config(&filter);
  touch_pad_filter_enable();
  touch_pad_isr_register(touch_cb, NULL, TOUCH_PAD_INTR_MASK_ALL);
  touch_pad_intr_enable(TOUCH_PAD_INTR_MASK_ACTIVE | TOUCH_PAD_INTR_MASK_INACTIVE);
  touch_pad_set_fsm_mode(TOUCH_FSM_MODE_TIMER);
  touch_pad_fsm_start();
  vTaskDelay(50 / portTICK_PERIOD_MS);
  uint32_t value;
  touch_pad_read_benchmark(TOUCH_PAD_NUM9, &value);
  touch_pad_set_thresh(TOUCH_PAD_NUM9, value * 0.2);
  event_t evt;
  while (1) {
    xQueueReceive(que, &evt, portMAX_DELAY);
    printf("%s %lu %lu\\n", evt.mask & TOUCH_PAD_INTR_MASK_ACTIVE ? "on" : "off", evt.num, evt.status);
  }
}`).run(0.3);
  finger(t, 'GPIO9').run(0.2);
  finger(t).run(0.2);
  expect(t.text.split('\n').slice(-2)).toEqual(['on 9 512', 'off 9 0']);
});

test('a finger wakes the chip from deep sleep', () => {
  const t = new Trial({ u: ESP32 }, [], `#include <stdio.h>
#include "driver/touch_sens.h"
#include "esp_sleep.h"
static touch_sensor_handle_t sens;
void app_main(void) {
  printf("cause %d\\n", esp_sleep_get_wakeup_cause());
  touch_sensor_sample_config_t sample[1] = { TOUCH_SENSOR_V1_DEFAULT_SAMPLE_CONFIG(5.0, TOUCH_VOLT_LIM_L_0V5, TOUCH_VOLT_LIM_H_1V7) };
  touch_sensor_config_t cfg = TOUCH_SENSOR_DEFAULT_BASIC_CONFIG(1, sample);
  ESP_ERROR_CHECK(touch_sensor_new_controller(&cfg, &sens));
  touch_channel_config_t chan = { .abs_active_thresh = {500} };
  touch_channel_handle_t a;
  ESP_ERROR_CHECK(touch_sensor_new_channel(sens, 0, &chan, &a));
  touch_sleep_config_t sleep = TOUCH_SENSOR_DEFAULT_DSLP_CONFIG();
  ESP_ERROR_CHECK(touch_sensor_config_sleep_wakeup(sens, &sleep));
  ESP_ERROR_CHECK(touch_sensor_enable(sens));
  ESP_ERROR_CHECK(touch_sensor_start_continuous_scanning(sens));
  esp_deep_sleep_start();
}`).run(1);
  expect(t.text.match(/cause/g)).toHaveLength(1);
  finger(t, 'GPIO4').run(0.1);
  finger(t).run(1);
  expect(t.text).toContain('cause 5');
});

test('a chip without such pins says so', () => {
  expect(() => new Trial({ u: 'espressif/esp32-c3-devkitm-1' }, [], '#include "driver/touch_sens.h"\nvoid app_main(void) {}')).toThrow(/TTP223/);
});

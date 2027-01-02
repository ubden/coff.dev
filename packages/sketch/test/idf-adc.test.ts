import { expect, test } from 'vitest';
import { Trial } from './show.ts';

/** esp_adc/adc_continuous.h: the converter measures by itself and fills the memory. */

const ESP32 = 'espressif/esp32-devkitc-v4';
const plain = (text: string): string => text.replace(/^([EWI]) \(\d+\)/gm, '$1');

const program = (channels: string, hertz: number, type: number, then: string): string => `
#include <stdio.h>
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_adc/adc_continuous.h"
#if SOC_DAC_SUPPORTED
#include "driver/dac_cosine.h"
#endif
#define READ_LEN 256
static TaskHandle_t s_task;
static adc_continuous_handle_t handle;
static const adc_channel_t s_channels[] = {${channels}};
static bool IRAM_ATTR on_done(adc_continuous_handle_t h, const adc_continuous_evt_data_t *edata, void *ctx)
{
    BaseType_t yield = pdFALSE;
    vTaskNotifyGiveFromISR(s_task, &yield);
    return yield == pdTRUE;
}
static esp_err_t start(uint32_t hertz)
{
    adc_digi_pattern_config_t pattern[SOC_ADC_PATT_LEN_MAX] = {0};
    int n = sizeof(s_channels) / sizeof(adc_channel_t);
    for (int i = 0; i < n; i++) {
        pattern[i].atten = ADC_ATTEN_DB_12;
        pattern[i].channel = s_channels[i] & 0x7;
        pattern[i].unit = ADC_UNIT_1;
        pattern[i].bit_width = SOC_ADC_DIGI_MAX_BITWIDTH;
    }
    adc_continuous_config_t cfg = { .pattern_num = n, .adc_pattern = pattern, .sample_freq_hz = hertz, .conv_mode = ADC_CONV_SINGLE_UNIT_1, .format = ADC_DIGI_OUTPUT_FORMAT_TYPE${type} };
    return adc_continuous_config(handle, &cfg);
}
void app_main(void)
{
    s_task = xTaskGetCurrentTaskHandle();
    adc_continuous_handle_cfg_t cfg = { .max_store_buf_size = 1024, .conv_frame_size = READ_LEN };
    ESP_ERROR_CHECK(adc_continuous_new_handle(&cfg, &handle));
    uint8_t result[READ_LEN];
    uint32_t length = 0;
    printf("%s\\n", esp_err_to_name(adc_continuous_read(handle, result, READ_LEN, &length, 0)));
    printf("%s\\n", esp_err_to_name(start(100)));
    ESP_ERROR_CHECK(start(${hertz}));
    adc_continuous_evt_cbs_t cbs = { .on_conv_done = on_done };
    ESP_ERROR_CHECK(adc_continuous_register_event_callbacks(handle, &cbs, NULL));
    ${then}
}`;

test('two channels take turns, and the numbers are the voltages', () => {
  const t = new Trial(
    { u: 'espressif/esp32-c3-devkitm-1', p: 'generic/potentiometer' },
    ['u:3V3_1 p:3', 'u:GND1 p:1', 'p:2 u:GPIO2'],
    program('ADC_CHANNEL_2, ADC_CHANNEL_3', 1000, 2, `ESP_ERROR_CHECK(adc_continuous_start(handle));
    while (1) {
        ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
        ESP_ERROR_CHECK(adc_continuous_read(handle, result, READ_LEN, &length, 0));
        uint32_t sum = 0, count = 0;
        for (int i = 0; i < length; i += SOC_ADC_DIGI_RESULT_BYTES) {
            adc_digi_output_data_t *p = (adc_digi_output_data_t *)&result[i];
            if (p->type2.channel == 2) { sum += p->type2.data; count++; }
        }
        printf("%lu bytes %lu of them: %lu\\n", length, count, sum / count);
    }`),
  );
  t.hold('p', { turned: 0.5 }).run(0.1);
  expect(plain(t.text)).toContain("E adc_continuous: adc_continuous_read(385): The driver is already stopped\nESP_ERR_INVALID_STATE\nE adc_continuous: adc_continuous_config(472): ADC sampling frequency out of range\nESP_ERR_INVALID_ARG");
  const [, count, mean] = /256 bytes (\d+) of them: (\d+)/.exec(t.text)!.map(Number);
  expect(count).toBe(32);
  expect(mean).toBeGreaterThan(1900);
  expect(mean).toBeLessThan(2300);
});

test('a wave stands in the memory, sample by sample', () => {
  const t = new Trial(
    { u: ESP32 },
    ['u:GPIO25 u:GPIO34'],
    program('ADC_CHANNEL_6', 20000, 1, `dac_cosine_handle_t dac;
    dac_cosine_config_t wave = { .chan_id = DAC_CHAN_0, .freq_hz = 1000, .clk_src = DAC_COSINE_CLK_SRC_DEFAULT, .atten = DAC_COSINE_ATTEN_DEFAULT, .phase = DAC_COSINE_PHASE_0 };
    ESP_ERROR_CHECK(dac_cosine_new_channel(&wave, &dac));
    ESP_ERROR_CHECK(dac_cosine_start(dac));
    ESP_ERROR_CHECK(adc_continuous_start(handle));
    ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
    ESP_ERROR_CHECK(adc_continuous_read(handle, result, READ_LEN, &length, 0));
    ESP_ERROR_CHECK(adc_continuous_stop(handle));
    int ups = 0, before = 4095, low = 4095, high = 0;
    for (int i = 0; i < length; i += SOC_ADC_DIGI_RESULT_BYTES) {
        int v = ((adc_digi_output_data_t *)&result[i])->type1.data;
        if (v >= 2048 && before < 2048) ups++;
        before = v;
        if (v < low) low = v;
        if (v > high) high = v;
    }
    printf("%lu results, %d times up, from %d to %d\\n", length / 2, ups, low, high);`),
  ).run(0.2);
  const [, count, ups, low, high] = /(\d+) results, (\d+) times up, from (\d+) to (\d+)/.exec(t.text)!.map(Number);
  expect(count).toBe(128);
  // 128 results at 20 kHz are 6.4 ms, and so are 6 or 7 waves of 1 kHz.
  expect([6, 7]).toContain(ups);
  expect(low).toBeLessThan(150);
  expect(high).toBeGreaterThan(3900);
});

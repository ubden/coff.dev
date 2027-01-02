import { describe, expect, it } from 'vitest';
import { ESP32 } from './net-lab.ts';
import { Trial } from './show.ts';

/** The temperature sensor DS18B20 with the components onewire_bus and ds18b20. */

const SOURCE = `
#include <stdio.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_log.h"
#include "onewire_bus.h"
#include "ds18b20.h"
static const char *TAG = "water";
void app_main(void) {
  onewire_bus_handle_t wire;
  onewire_bus_config_t config = { .bus_gpio_num = 4 };
  onewire_bus_rmt_config_t rmt = { .max_rx_bytes = 10 };
  ESP_ERROR_CHECK(onewire_new_bus_rmt(&config, &rmt, &wire));
  ds18b20_device_handle_t list[3];
  int count = 0;
  onewire_device_iter_handle_t walk;
  onewire_device_t one;
  ESP_ERROR_CHECK(onewire_new_device_iter(wire, &walk));
  while (count < 3 && onewire_device_iter_get_next(walk, &one) == ESP_OK) {
    ds18b20_config_t how = {};
    if (ds18b20_new_device_from_enumeration(&one, &how, &list[count]) != ESP_OK) continue;
    uint8_t *b = (uint8_t *)&one.address;
    ESP_LOGI(TAG, "%016llX %d", one.address, onewire_crc8(0, b, 7) == b[7]);
    count++;
  }
  onewire_del_device_iter(walk);
  ESP_LOGI(TAG, "count %d", count);
  float t = 0;
  if (count) ESP_LOGI(TAG, "%s", esp_err_to_name(ds18b20_get_temperature(list[0], &t)));
  for (int i = 0; i < count; i++) {
    ds18b20_set_resolution(list[i], i ? DS18B20_RESOLUTION_9B : DS18B20_RESOLUTION_12B);
    TickType_t from = xTaskGetTickCount();
    ESP_ERROR_CHECK(ds18b20_trigger_temperature_conversion(list[i]));
    ESP_ERROR_CHECK(ds18b20_get_temperature(list[i], &t));
    ESP_LOGI(TAG, "%.4f in %d00 ms", t, (int)((xTaskGetTickCount() - from) / 10));
  }
}`;
const PARTS = { u: ESP32, a: 'analog-devices/ds18b20', b: 'analog-devices/ds18b20', r: 'generic/resistor' };
const SENSORS = ['a', 'b'].flatMap((s) => [`u:GPIO4 ${s}:DQ`, `u:3V3 ${s}:VDD`, `u:GND1 ${s}:GND`]);
const said = (t: Trial): string[] => t.text.split(/\r?\n/).filter((l) => l.includes('water: ')).map((l) => l.replace(/^.*?water: /, ''));

describe('the component ds18b20', () => {
  it('finds two sensors on one wire and reads each', () => {
    const t = new Trial(PARTS, [...SENSORS, 'u:3V3 r:1', 'u:GPIO4 r:2'], SOURCE).sense('a', { celsius: 21.0625 }).sense('b', { celsius: -7.3 }).run(3);
    const [a, b, count, , ...read] = said(t);
    for (const line of [a!, b!]) expect(line).toMatch(/^[0-9A-F]{14}28 1$/);
    expect(a).not.toBe(b);
    expect(count).toBe('count 2');
    const values = read.map((l) => l.split(' in '));
    const warmth = values.map((v) => Number(v[0])).sort((x, y) => x - y);
    expect(warmth[0]).toBeCloseTo(-7.3, 0);
    expect(warmth[1]).toBeCloseTo(21, 0);
    // With 12 bits the chip gets 800 ms to measure, with 9 bits 100.
    expect(values.map((v) => v[1])).toEqual(['800 ms', '100 ms']);
  });
  it('without the resistor nothing answers, and a note says why', () => {
    const t = new Trial(PARTS, SENSORS, SOURCE).run(3);
    expect(said(t)).toEqual(['count 0']);
    expect(t.notes.join(' ')).toMatch(/resistor/i);
  });
  it('a wire with no sensor', () => {
    const t = new Trial(PARTS, ['u:3V3 r:1', 'u:GPIO4 r:2'], SOURCE).run(2);
    expect(said(t)).toEqual(['count 0']);
  });
});

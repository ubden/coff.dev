import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import { LIBRARIES, wordsFor } from '@coff/sketch';
import { describe, expect, it } from 'vitest';
import { bareOf, headersAt, patternOf } from '../src/code/cm-calls.ts';
import { values } from '../src/code/cm-complete.ts';
import { findingsIn } from '../src/code/cm-findings.ts';
import { fieldAt } from '../src/code/cm-idf.ts';
import { COMMANDS } from '../src/commands.ts';
import { IDF } from '../src/commands-idf.ts';
import { helpAt, suggest } from '../src/writing.ts';

const esp32 = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../boards/espressif/esp32-devkitc-v4/board.json'), 'utf8')) as Item;

const at = (marked: string) => {
  const place = marked.indexOf('|');
  const source = marked.slice(0, place) + marked.slice(place + 1);
  return { source, place, words: wordsFor(esp32, source) };
};
const field = (marked: string) => {
  const { source, place, words } = at(marked);
  return fieldAt(bareOf(source, false), place, words);
};
const inMain = (head: string, body: string): string => `#include "${head}"\nvoid app_main(void) {\n  ${body}\n}\n`;

describe('a program for ESP-IDF while it is written', () => {
  it('is offered the fields of a struct that are not there yet', () => {
    const timer = field(inMain('driver/gptimer.h', 'gptimer_config_t c = { .clk_src = GPTIMER_CLK_SRC_DEFAULT, .| };'))!;
    expect(timer.fields!.map((f) => f.name)).toEqual(['direction', 'resolution_hz', 'intr_priority', 'flags']);
    expect(field(inMain('driver/gptimer.h', 'gptimer_config_t c = {\n    .res|\n  };'))!.fields).toEqual([{ name: 'resolution_hz', way: 'uint32_t', deep: false }]);
    // Inside of a field that is a struct itself, in both ways to write it.
    expect(field(inMain('driver/i2c_master.h', 'i2c_master_bus_config_t c = { .flags.| };'))!.fields!.map((f) => f.name)).toContain('enable_internal_pullup');
    expect(field(inMain('driver/i2s_std.h', 'i2s_std_config_t c = { .gpio_cfg = { .bclk = 5, .d| } };'))!.fields!.map((f) => f.name)).toEqual(['dout', 'din']);
    // A dot somewhere else belongs to an object.
    expect(field(inMain('driver/gptimer.h', 'gptimer_config_t c = {};\n  c.|'))).toBeUndefined();
  });

  it('is offered the values that belong to a field', () => {
    const one = (head: string, body: string) => field(inMain(head, body))?.values;
    expect(one('driver/gptimer.h', 'gptimer_config_t c = { .direction = | };')).toEqual(['GPTIMER_COUNT_DOWN', 'GPTIMER_COUNT_UP']);
    expect(one('driver/gptimer.h', 'gptimer_config_t c = { .clk_src = | };')).toEqual(['GPTIMER_CLK_SRC_DEFAULT']);
    expect(one('driver/gptimer.h', 'gptimer_config_t c = { .resolution_hz = | };')![0]).toBe('1000000');
    expect(one('driver/gpio.h', 'gpio_config_t c = { .mode = | };')!.slice(0, 2)).toEqual(['GPIO_MODE_OUTPUT', 'GPIO_MODE_INPUT']);
    expect(one('driver/gpio.h', 'gpio_config_t c = { .pull_up_en = GPIO_PULLUP_E| };')).toEqual(['GPIO_PULLUP_ENABLE']);
    expect(one('driver/ledc.h', 'ledc_timer_config_t c = { .timer_num = | };')).toEqual(['LEDC_TIMER_0', 'LEDC_TIMER_1', 'LEDC_TIMER_2', 'LEDC_TIMER_3']);
    expect(one('driver/ledc.h', 'ledc_timer_config_t c = { .duty_resolution = | };')![0]).toBe('LEDC_TIMER_10_BIT');
    expect(one('esp_adc/adc_oneshot.h', 'adc_oneshot_chan_cfg_t c = { .atten = | };')![0]).toBe('ADC_ATTEN_DB_12');
    expect(one('driver/mcpwm_prelude.h', 'mcpwm_timer_config_t c = { .count_mode = | };')).toContain('MCPWM_TIMER_COUNT_MODE_UP');
    // A name of the program is no value from a list.
    expect(one('driver/gptimer.h', 'gptimer_config_t c = { .intr_priority = speed| };')).toBeUndefined();
  });

  it('is offered the values of a call', () => {
    const of = (head: string, body: string) => {
      const { source, place, words } = at(inMain(head, body));
      return values(source, place, false, words, true)?.names;
    };
    expect(of('driver/gpio.h', 'gpio_set_direction(GPIO_NUM_5, |);')![0]).toBe('GPIO_MODE_OUTPUT');
    expect(of('driver/pulse_cnt.h', 'pcnt_channel_set_edge_action(chan, |, 0);')).toEqual(['PCNT_CHANNEL_EDGE_ACTION_HOLD', 'PCNT_CHANNEL_EDGE_ACTION_INCREASE', 'PCNT_CHANNEL_EDGE_ACTION_DECREASE']);
    expect(of('driver/mcpwm_prelude.h', 'mcpwm_timer_start_stop(timer, MCPWM_TIMER_START_N|);')).toEqual(['MCPWM_TIMER_START_NO_STOP']);
    expect(of('driver/spi_master.h', 'spi_bus_initialize(|);')).toEqual(['SPI2_HOST', 'SPI3_HOST']);
  });

  it('knows its functions, also those with a config, and writes what is usual', () => {
    const words = wordsFor(esp32, '#include "driver/gpio.h"\n#include "driver/rmt_encoder.h"\n#include "iot_servo.h"\nvoid app_main(void) {}');
    expect(words.all.get('rmt_new_bytes_encoder')!.ways[0]).toContain('rmt_bytes_encoder_config_t');
    expect(words.all.get('iot_servo_write_angle')!.kind).toBe('function');
    expect([...words.all.keys()].filter((n) => /_$/.test(n))).toEqual([]);
    const source = '#include "driver/gpio.h"\nvoid app_main(void) {\n  gpio_set_dir\n}';
    const end = source.indexOf('dir\n') + 3;
    const [first] = suggest(wordsFor(esp32, source), source, end - 12, end, false, esp32);
    expect(patternOf(first!, source, end - 12, end, false)).toContain('GPIO_MODE_OUTPUT');
  });

  it('finds the headers that stand in a folder', () => {
    const app = 'void app_main(void) {}\n#include "';
    expect(headersAt(app, app.length)!.names.slice(0, 3)).toEqual(['freertos/FreeRTOS.h', 'freertos/task.h', 'driver/gpio.h']);
    expect(headersAt('#include "driver/gp', 19)!.names).toEqual(['driver/gpio.h', 'driver/gptimer.h']);
    // In a program for Arduino they wait until somebody asks for them.
    expect(headersAt('#include <', 10)!.names.some((n) => n.includes('/'))).toBe(false);
  });

  it('explains its calls in both languages, and only those that a library has', () => {
    const source = '#include "driver/gptimer.h"\nvoid app_main(void) { gptimer_start(t); }';
    expect(helpAt(wordsFor(esp32, source), source, 55, false)).toMatchObject({ name: 'gptimer_start', way: 'gptimer_start(timer)' });
    const heads = Object.keys(LIBRARIES).filter((n) => /^(?:driver|esp_|hal|iot_|led_strip|nvs|freertos)/.test(n));
    const { all } = wordsFor(esp32, `${heads.map((h) => `#include <${h}>`).join('\n')}\nvoid app_main(void) {}`);
    expect(Object.keys(IDF).filter((n) => all.get(n)?.kind !== 'function' && n !== 'app_main')).toEqual([]);
    for (const [name, { tr, en }] of Object.entries(IDF)) expect([COMMANDS[name], !!tr && !!en && tr !== en], name).toEqual([{ tr, en }, true]);
  });
});

describe('a mistake in a program for ESP-IDF', () => {
  const found = (line: string) => findingsIn(`#include <stdio.h>\n\nvoid app_main(void) {\n  ${line}\n}\n`, esp32, 'arduino').map((f) => [f.text.en, f.fixes[0]?.label.en]);

  it('is put right with the words of ESP-IDF, not those of Arduino', () => {
    for (const line of ['println("a");', 'print("a");']) expect(found(line)[0]![0]).toContain('In ESP-IDF printf writes');
    expect(found('println("a");')[0]![1]).toContain('printf');
    for (const line of ['Serial.println("a");', 'digitalWrite(2, HIGH);']) expect(JSON.stringify(found(line))).not.toMatch(/Serial\.print/);
    expect(found('digitalWrite(2, HIGH);')[0]![0]).toContain('gpio_set_level');
  });
});

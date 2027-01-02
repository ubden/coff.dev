import { describe, expect, it } from 'vitest';
import { ESP32 } from './net-lab.ts';
import { Trial } from './show.ts';

/** What the uart driver of ESP-IDF tells by its queue, and reading the keyboard of the serial line. */

const WATCH = (setup = '', buffer = 1024) => `
#include <stdio.h>
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/queue.h"
#include "driver/uart.h"
static QueueHandle_t news;
void app_main(void) {
  uart_driver_install(UART_NUM_0, ${buffer}, 0, 20, &news, 0);
  ${setup}
  uart_event_t e;
  while (1) {
    if (!xQueueReceive(news, &e, portMAX_DELAY)) continue;
    uint8_t text[600] = {0};
    if (e.type == UART_DATA) { int n = uart_read_bytes(UART_NUM_0, text, e.size, 0); printf("data %d %s%s\\n", (int)e.size, n > 40 ? "" : (char *)text, e.timeout_flag ? " end" : ""); }
    else if (e.type == UART_PATTERN_DET) { int at = uart_pattern_pop_pos(UART_NUM_0); size_t all; uart_get_buffered_data_len(UART_NUM_0, &all); uart_read_bytes(UART_NUM_0, text, all, 0); printf("pattern at %d of %d: %s\\n", at, (int)all, text); }
    else printf("event %d\\n", e.type);
  }
}`;
const begin = (source: string, files: { name: string; text: string }[] = []) => new Trial({ u: ESP32 }, [], source, undefined, files).run(0.2);
const send = (t: Trial, text: string, end: string) => (t.board.send(text, end as never), t.run(0.3));
const lines = (t: Trial): string[] => t.text.split(/\r?\n/).filter((l) => !l.includes('uart: queue free spaces'));

describe('events of the uart', () => {
  it('a text, and a pattern in the middle of one', () => {
    const t = begin(WATCH('uart_enable_pattern_det_baud_intr(UART_NUM_0, \'+\', 3, 9, 0, 0); uart_pattern_queue_reset(UART_NUM_0, 10);'));
    send(t, 'pears', '');
    send(t, 'on+++', '');
    expect(lines(t)).toEqual(['data 5 pears end', 'pattern at 2 of 5: on+++']);
  });
  it('a long text comes in pieces', () => {
    const t = begin(WATCH());
    send(t, 'x'.repeat(250), '');
    expect(lines(t)).toEqual(['data 120 ', 'data 120 ', `data 10 ${'x'.repeat(10)} end`]);
    const short = begin(WATCH('uart_set_rx_full_threshold(UART_NUM_0, 4); uart_set_rx_timeout(UART_NUM_0, 0);'));
    send(short, 'abcdefghij', '');
    expect(lines(short)).toEqual(['data 4 abcd', 'data 4 efgh']);
  });
});

describe('reading the keyboard', () => {
  const LOOP = (setup = '') => `
#include <stdio.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "driver/uart.h"
#include "driver/uart_vfs.h"
void app_main(void) {
  ${setup}
  int none = 0, n;
  while (getchar() == EOF && none < 5) { none++; vTaskDelay(1); }
  printf("none %d\\n", none);
  while (scanf("%d", &n) != 1) vTaskDelay(1);
  printf("got %d\\n", n);
}`;
  it('without a driver getchar() does not wait, with one it does', () => {
    const quick = begin(LOOP());
    expect(lines(quick)).toEqual(['none 5']);
    send(quick, '42', '\n');
    expect(lines(quick)).toEqual(['none 5', 'got 42']);
    const waits = begin(LOOP('setvbuf(stdin, NULL, _IONBF, 0); uart_driver_install(UART_NUM_0, 256, 0, 0, NULL, 0); uart_vfs_dev_use_driver(UART_NUM_0);'));
    expect(waits.text).toBe('');
    send(waits, 'a7', '\n');
    expect(lines(waits)).toEqual(['none 0', 'got 7']);
  });
});

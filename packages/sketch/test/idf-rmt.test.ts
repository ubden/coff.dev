import { expect, test } from 'vitest';
import { Trial } from './show.ts';

const ESP32 = 'espressif/esp32-devkitc-v4';
const S3 = 'espressif/esp32-s3-devkitc-1';
const IDF = `#include <stdio.h>
#include <string.h>
#include <inttypes.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/queue.h"
#include "esp_log.h"
#include "esp_check.h"
#include "driver/gpio.h"
#include "driver/rmt_tx.h"
#include "driver/rmt_rx.h"
#include "driver/rmt_encoder.h"
`;
const plain = (text: string) => text.replace(/\u001b\[[\d;]*m/g, '').replace(/^([EWI]) \(\d+\)/gm, '$1');
/** The light that each pixel gives, as rrggbb. */
const colors = (t: Trial, count: number) =>
  Array.from({ length: count }, (_, i) => {
    const { level, color = 0 } = t.rig.wiring.device('d')!.light(String(i))!;
    return [16, 8, 0].map((shift) => Math.round(((color >> shift) & 255) * level ** 2).toString(16).padStart(2, '0')).join('');
  });
const RING = ['u:5V d:5V', 'u:GND1 d:GND', 'u:GPIO18 d:DI'];

/** An encoder of the program itself, built from two others as people write it for WS2812 lights. */
const LIGHTS = `
typedef struct {
    rmt_encoder_t base;
    rmt_encoder_handle_t colors;
    rmt_encoder_handle_t pause;
    int step;
    rmt_symbol_word_t quiet;
} lights_encoder_t;

static size_t lights_encode(rmt_encoder_t *encoder, rmt_channel_handle_t channel, const void *data, size_t size, rmt_encode_state_t *ret_state)
{
    lights_encoder_t *lights = __containerof(encoder, lights_encoder_t, base);
    rmt_encode_state_t part = RMT_ENCODING_RESET;
    rmt_encode_state_t state = RMT_ENCODING_RESET;
    size_t symbols = 0;
    switch (lights->step) {
    case 0:
        symbols += lights->colors->encode(lights->colors, channel, data, size, &part);
        if (part & RMT_ENCODING_COMPLETE) {
            lights->step = 1;
        }
        if (part & RMT_ENCODING_MEM_FULL) {
            state |= RMT_ENCODING_MEM_FULL;
            goto out;
        }
    // fall through
    case 1:
        symbols += lights->pause->encode(lights->pause, channel, &lights->quiet, sizeof(lights->quiet), &part);
        if (part & RMT_ENCODING_COMPLETE) {
            lights->step = 0;
            state |= RMT_ENCODING_COMPLETE;
        }
        if (part & RMT_ENCODING_MEM_FULL) {
            state |= RMT_ENCODING_MEM_FULL;
            goto out;
        }
    }
out:
    *ret_state = state;
    return symbols;
}
static esp_err_t lights_delete(rmt_encoder_t *encoder)
{
    lights_encoder_t *lights = __containerof(encoder, lights_encoder_t, base);
    rmt_del_encoder(lights->colors);
    rmt_del_encoder(lights->pause);
    free(lights);
    return ESP_OK;
}
static esp_err_t lights_reset(rmt_encoder_t *encoder)
{
    lights_encoder_t *lights = __containerof(encoder, lights_encoder_t, base);
    rmt_encoder_reset(lights->colors);
    rmt_encoder_reset(lights->pause);
    lights->step = 0;
    return ESP_OK;
}
static esp_err_t new_lights_encoder(uint32_t resolution, rmt_encoder_handle_t *out)
{
    esp_err_t ret = ESP_OK;
    lights_encoder_t *lights = NULL;
    ESP_GOTO_ON_FALSE(out, ESP_ERR_INVALID_ARG, err, "lights", "no place for the encoder");
    lights = rmt_alloc_encoder_mem(sizeof(lights_encoder_t));
    ESP_GOTO_ON_FALSE(lights, ESP_ERR_NO_MEM, err, "lights", "no memory");
    lights->base.encode = lights_encode;
    lights->base.del = lights_delete;
    lights->base.reset = lights_reset;
    rmt_bytes_encoder_config_t bits = {
        .bit0 = { .level0 = 1, .duration0 = 0.3 * resolution / 1000000, .level1 = 0, .duration1 = 0.9 * resolution / 1000000 },
        .bit1 = { .level0 = 1, .duration0 = 0.9 * resolution / 1000000, .level1 = 0, .duration1 = 0.3 * resolution / 1000000 },
        .flags.msb_first = 1,
    };
    ESP_GOTO_ON_ERROR(rmt_new_bytes_encoder(&bits, &lights->colors), err, "lights", "no encoder for bytes");
    rmt_copy_encoder_config_t copy = {};
    ESP_GOTO_ON_ERROR(rmt_new_copy_encoder(&copy, &lights->pause), err, "lights", "no encoder that copies");
    uint32_t ticks = resolution / 1000000 * 50 / 2;
    lights->quiet = (rmt_symbol_word_t) { .level0 = 0, .duration0 = ticks, .level1 = 0, .duration1 = ticks };
    *out = &lights->base;
    return ESP_OK;
err:
    return ret;
}`;
const OUT = (more = '') => `
    rmt_channel_handle_t tx = NULL;
    rmt_tx_channel_config_t tx_config = { .clk_src = RMT_CLK_SRC_DEFAULT, .gpio_num = 18, .mem_block_symbols = 64, .resolution_hz = 1000000, .trans_queue_depth = 4, ${more} };
    ESP_ERROR_CHECK(rmt_new_tx_channel(&tx_config, &tx));`;

test('an encoder of its own sends colors to a ring of lights', () => {
  const t = new Trial({ u: ESP32, d: 'generic/ws2812-ring-12-50mm' }, RING, `${IDF}${LIGHTS}
static uint8_t grb[12 * 3];
void app_main(void)
{${OUT().replace('.resolution_hz = 1000000', '.resolution_hz = 10 * 1000 * 1000')}
    rmt_encoder_handle_t lights = NULL;
    ESP_ERROR_CHECK(new_lights_encoder(10 * 1000 * 1000, &lights));
    ESP_ERROR_CHECK(rmt_enable(tx));
    rmt_transmit_config_t how = { .loop_count = 0 };
    for (int i = 0; i < 12; i++) { grb[i * 3] = i * 20; grb[i * 3 + 1] = 255 - i; grb[i * 3 + 2] = 1 << (i % 8); }
    ESP_ERROR_CHECK(rmt_transmit(tx, lights, grb, sizeof(grb), &how));
    ESP_ERROR_CHECK(rmt_tx_wait_all_done(tx, portMAX_DELAY));
    vTaskDelay(pdMS_TO_TICKS(50));
    memset(grb, 0, sizeof(grb));
    grb[4] = 255;
    ESP_ERROR_CHECK(rmt_transmit(tx, lights, grb, sizeof(grb), &how));
    ESP_ERROR_CHECK(rmt_tx_wait_all_done(tx, 10));
    ESP_ERROR_CHECK(rmt_del_encoder(lights));
    printf("done\\n");
}`).run(0.02);
  const hex = (n: number) => n.toString(16).padStart(2, '0');
  expect(colors(t, 12)).toEqual(Array.from({ length: 12 }, (_, i) => hex(255 - i) + hex(i * 20) + hex(1 << (i % 8))));
  t.run(0.1);
  expect(colors(t, 12)).toEqual(['000000', 'ff0000', ...Array<string>(10).fill('000000')]);
  expect(t.text).toBe('done');
  expect(t.notes).toEqual([]);
});

test('a simple encoder asks a function for more until it says that it is done', () => {
  const t = new Trial({ u: S3, d: 'generic/ws2812-ring-12-50mm' }, RING, `${IDF}
static const rmt_symbol_word_t zero = { .level0 = 1, .duration0 = 3, .level1 = 0, .duration1 = 9 };
static const rmt_symbol_word_t one = { .level0 = 1, .duration0 = 9, .level1 = 0, .duration1 = 3 };
static const rmt_symbol_word_t quiet = { .level0 = 0, .duration0 = 250, .level1 = 0, .duration1 = 250 };
static int refused;
static size_t give(const void *data, size_t size, size_t written, size_t room, rmt_symbol_word_t *symbols, bool *done, void *arg)
{
    if (room < 8) { refused++; return 0; }
    size_t at = written / 8;
    const uint8_t *bytes = (const uint8_t *)data;
    if (at >= size) { symbols[0] = quiet; *done = true; return 1; }
    size_t n = 0;
    for (int mask = 0x80; mask; mask >>= 1) symbols[n++] = bytes[at] & mask ? one : zero;
    return n;
}
void app_main(void)
{${OUT().replace('.resolution_hz = 1000000', '.resolution_hz = 10000000').replace('= 64', '= 48')}
    const rmt_simple_encoder_config_t config = { .callback = give };
    rmt_encoder_handle_t encoder = NULL;
    ESP_ERROR_CHECK(rmt_new_simple_encoder(&config, &encoder));
    ESP_ERROR_CHECK(rmt_enable(tx));
    rmt_transmit_config_t how = { .loop_count = 0 };
    uint8_t grb[6] = { 0x10, 0x20, 0x30, 0xff, 0x81, 0x01 };
    for (int i = 0; i < 2; i++) {
        ESP_ERROR_CHECK(rmt_transmit(tx, encoder, grb, sizeof(grb), &how));
        ESP_ERROR_CHECK(rmt_tx_wait_all_done(tx, portMAX_DELAY));
        grb[0] = 0xc0;
    }
}`).run(0.02);
  expect(colors(t, 3)).toEqual(['20c030', '81ff01', '000000']);
  expect(t.notes).toEqual([]);
});

const NEC_IN = `
static QueueHandle_t queue;
static bool heard(rmt_channel_handle_t channel, const rmt_rx_done_event_data_t *edata, void *user)
{
    BaseType_t woken = pdFALSE;
    xQueueSendFromISR((QueueHandle_t)user, edata, &woken);
    return woken == pdTRUE;
}
static bool near(uint32_t ticks, uint32_t want) { return ticks < want + 200 && ticks > want - 200; }
static void tell(rmt_symbol_word_t *s, size_t n)
{
    if (n == 2 && near(s[0].duration0, 9000) && near(s[0].duration1, 2250)) { printf("again\\n"); return; }
    if (n != 34 || !near(s[0].duration0, 9000) || !near(s[0].duration1, 4500)) { printf("%d?\\n", (int)n); return; }
    uint32_t code = 0;
    for (int i = 0; i < 32; i++) if (near(s[i + 1].duration1, 1690)) code |= 1UL << i;
    printf("%04X %04X\\n", (unsigned)(code & 0xffff), (unsigned)(code >> 16));
}`;
test('a remote control is read: the lengths of the pulses arrive with the function that is called', () => {
  const t = new Trial({ u: ESP32, d: 'vishay/tsop38238' }, ['u:GPIO19 d:OUT', 'd:VS u:3V3', 'd:GND u:GND1'], `${IDF}${NEC_IN}
void app_main(void)
{
    rmt_rx_channel_config_t config = { .clk_src = RMT_CLK_SRC_DEFAULT, .resolution_hz = 1000000, .mem_block_symbols = 64, .gpio_num = 19 };
    rmt_channel_handle_t rx = NULL;
    ESP_ERROR_CHECK(rmt_new_rx_channel(&config, &rx));
    queue = xQueueCreate(1, sizeof(rmt_rx_done_event_data_t));
    rmt_rx_event_callbacks_t calls = { .on_recv_done = heard };
    ESP_ERROR_CHECK(rmt_rx_register_event_callbacks(rx, &calls, queue));
    rmt_receive_config_t how = { .signal_range_min_ns = 1250, .signal_range_max_ns = 12000000 };
    ESP_ERROR_CHECK(rmt_enable(rx));
    rmt_symbol_word_t symbols[64];
    rmt_rx_done_event_data_t data;
    ESP_ERROR_CHECK(rmt_receive(rx, symbols, sizeof(symbols), &how));
    while (1) {
        if (xQueueReceive(queue, &data, pdMS_TO_TICKS(1000)) == pdPASS) {
            tell(data.received_symbols, data.num_symbols);
            ESP_ERROR_CHECK(rmt_receive(rx, symbols, sizeof(symbols), &how));
        }
    }
}`).run(0.05);
  t.sense('d', { remote: 1 }).run(0.3);
  expect(t.text.split('\n').slice(0, 2)).toEqual(['FF00 BA45', 'again']);
});

test('what is sent can be heard on another pin, with the level at the end and the number of symbols', () => {
  const t = new Trial({ u: ESP32 }, ['u:GPIO18 u:GPIO19'], `${IDF}
static QueueHandle_t sent, got;
static bool on_sent(rmt_channel_handle_t c, const rmt_tx_done_event_data_t *e, void *user) { int n = e->num_symbols; xQueueSendFromISR(sent, &n, NULL); return false; }
static bool on_got(rmt_channel_handle_t c, const rmt_rx_done_event_data_t *e, void *user) { xQueueSendFromISR(got, e, NULL); return false; }
void app_main(void)
{${OUT()}
    sent = xQueueCreate(4, sizeof(int));
    got = xQueueCreate(1, sizeof(rmt_rx_done_event_data_t));
    rmt_rx_channel_config_t in = { .clk_src = RMT_CLK_SRC_DEFAULT, .resolution_hz = 2000000, .mem_block_symbols = 64, .gpio_num = 19 };
    rmt_channel_handle_t rx = NULL;
    ESP_ERROR_CHECK(rmt_new_rx_channel(&in, &rx));
    rmt_rx_event_callbacks_t hears = { .on_recv_done = on_got };
    rmt_rx_register_event_callbacks(rx, &hears, NULL);
    rmt_tx_event_callbacks_t calls = { .on_trans_done = on_sent };
    rmt_tx_register_event_callbacks(tx, &calls, NULL);
    rmt_encoder_handle_t copy;
    rmt_copy_encoder_config_t none = {};
    rmt_new_copy_encoder(&none, &copy);
    rmt_enable(rx);
    rmt_enable(tx);
    rmt_symbol_word_t list[3] = { { .duration0 = 100, .level0 = 1, .duration1 = 200, .level1 = 0 }, { .duration0 = 300, .level0 = 1, .duration1 = 50, .level1 = 0 }, { .val = 0x80288014 } };
    rmt_symbol_word_t buffer[16];
    rmt_receive_config_t how = { .signal_range_min_ns = 1000, .signal_range_max_ns = 1000000 };
    ESP_ERROR_CHECK(rmt_receive(rx, buffer, sizeof(buffer), &how));
    rmt_transmit_config_t once = { .loop_count = 0, .flags.eot_level = 1 };
    ESP_ERROR_CHECK(rmt_transmit(tx, copy, list, sizeof(list), &once));
    printf("%s\\n", esp_err_to_name(rmt_tx_wait_all_done(tx, 0)));
    rmt_rx_done_event_data_t data;
    int n;
    xQueueReceive(sent, &n, portMAX_DELAY);
    ESP_ERROR_CHECK(rmt_tx_wait_all_done(tx, 0));
    printf("%d %d %d\\n", n, (int)uxQueueMessagesWaiting(got), gpio_get_level(18));
    printf("%s %s\\n", esp_err_to_name(rmt_disable(tx)), esp_err_to_name(rmt_disable(tx)));
    xQueueReceive(got, &data, portMAX_DELAY);
    for (int i = 0; i < data.num_symbols; i++) printf("%d:%d %d:%d\\n", buffer[i].level0, buffer[i].duration0, buffer[i].level1, buffer[i].duration1);
}`).run(0.02);
  // 0x8028 8014: 20 ticks high and 40 ticks high. They melt together with the level at the end.
  expect(plain(t.text).replace(/\r/g, '')).toBe(`ESP_ERR_TIMEOUT
4 0 1
E rmt: rmt_tx_disable(842): channel can't be disabled in state 0
ESP_OK ESP_ERR_INVALID_STATE
1:200 0:400
1:600 0:100
1:0 0:0`.replace(/^ESP_ERR_TIMEOUT/, 'E rmt: rmt_tx_wait_all_done(592): flush timeout\nESP_ERR_TIMEOUT'));
});

test('lists are repeated, carried by 38 kHz, turned around and started together', () => {
  const program = (chip: string, body: string) => new Trial({ u: chip }, [], `${IDF}
static void one(int pin, bool flip, rmt_channel_handle_t *to)
{
    rmt_tx_channel_config_t config = { .clk_src = RMT_CLK_SRC_DEFAULT, .gpio_num = pin, .mem_block_symbols = SOC_RMT_MEM_WORDS_PER_CHANNEL, .resolution_hz = 1000000, .trans_queue_depth = 2, .flags.invert_out = flip };
    ESP_ERROR_CHECK(rmt_new_tx_channel(&config, to));
}
void app_main(void)
{
    rmt_encoder_handle_t copy, copy2;
    rmt_copy_encoder_config_t none = {};
    rmt_new_copy_encoder(&none, &copy);
    rmt_new_copy_encoder(&none, &copy2);
    rmt_channel_handle_t a, b;
    rmt_symbol_word_t wave = { .level0 = 1, .duration0 = 100, .level1 = 0, .duration1 = 300 };
    rmt_symbol_word_t mark = { .level0 = 1, .duration0 = 9000, .level1 = 0, .duration1 = 4500 };
    ${body}
}`);
  const loop = program(ESP32, `one(18, false, &a);
    rmt_enable(a);
    rmt_transmit_config_t how = { .loop_count = -1 };
    rmt_transmit(a, copy, &wave, sizeof(wave), &how);
    vTaskDelay(5);
    rmt_disable(a);
    vTaskDelay(5);`);
  expect(loop.run(0.02).board.hands.get('GPIO18')).toMatchObject({ duty: 0.25, hertz: 2500 });
  expect(loop.run(0.05).board.hands.get('GPIO18')).toBe('low');
  const carried = program(ESP32, `one(18, false, &a);
    rmt_carrier_config_t carrier = { .duty_cycle = 0.33, .frequency_hz = 38000 };
    ESP_ERROR_CHECK(rmt_apply_carrier(a, &carrier));
    rmt_enable(a);
    rmt_transmit_config_t how = { .loop_count = 0 };
    rmt_transmit(a, copy, &mark, sizeof(mark), &how);`);
  expect(carried.run(0.005).board.hands.get('GPIO18')).toMatchObject({ hertz: 38_000, duty: expect.closeTo(0.33, 5) });
  const turned = program(ESP32, `one(18, true, &a);
    rmt_enable(a);
    vTaskDelay(1);
    rmt_transmit_config_t how = { .loop_count = 0 };
    rmt_transmit(a, copy, &mark, sizeof(mark), &how);`);
  expect(turned.run(0.005).board.hands.get('GPIO18')).toBe('high');
  expect(turned.run(0.01).board.hands.get('GPIO18')).toBe('low');
  expect(turned.run(0.02).board.hands.get('GPIO18')).toBe('high');
  const together = program(S3, `one(4, false, &a);
    one(5, false, &b);
    rmt_enable(a);
    rmt_enable(b);
    rmt_channel_handle_t both[] = { a, b };
    rmt_sync_manager_config_t config = { .tx_channel_array = both, .array_size = 2 };
    rmt_sync_manager_handle_t sync = NULL;
    ESP_ERROR_CHECK(rmt_new_sync_manager(&config, &sync));
    rmt_transmit_config_t how = { .loop_count = 0 };
    rmt_transmit(a, copy, &mark, sizeof(mark), &how);
    vTaskDelay(2);
    printf("%d %d\\n", gpio_get_level(4), gpio_get_level(5));
    rmt_transmit(b, copy2, &mark, sizeof(mark), &how);
    printf("%d %d\\n", gpio_get_level(4), gpio_get_level(5));`);
  expect(together.run(0.04).text.replace(/\r/g, '')).toBe('0 0\n1 1');
});

test('it refuses what the chip refuses, with the words of the driver', () => {
  const t = new Trial({ u: ESP32 }, [], `${IDF}
static void say(esp_err_t err) { printf("%s\\n", esp_err_to_name(err)); }
void app_main(void)
{
    rmt_channel_handle_t tx, rx, more;
    rmt_tx_channel_config_t out = { .clk_src = RMT_CLK_SRC_DEFAULT, .gpio_num = 18, .mem_block_symbols = 48, .resolution_hz = 1000000, .trans_queue_depth = 1 };
    say(rmt_new_tx_channel(&out, &tx));
    out.mem_block_symbols = 64;
    out.gpio_num = 34;
    say(rmt_new_tx_channel(&out, &tx));
    out.gpio_num = 18;
    out.resolution_hz = 1000;
    say(rmt_new_tx_channel(&out, &tx));
    out.resolution_hz = 1000000;
    ESP_ERROR_CHECK(rmt_new_tx_channel(&out, &tx));
    rmt_rx_channel_config_t in = { .clk_src = RMT_CLK_SRC_DEFAULT, .resolution_hz = 1000000, .mem_block_symbols = 448, .gpio_num = 19 };
    ESP_ERROR_CHECK(rmt_new_rx_channel(&in, &rx));
    say(rmt_new_rx_channel(&in, &more));
    rmt_symbol_word_t list[2] = { { .level0 = 1, .duration0 = 30000, .duration1 = 30000 }, { .val = 0 } };
    rmt_receive_config_t how = { .signal_range_min_ns = 1250, .signal_range_max_ns = 12000000 };
    say(rmt_receive(rx, list, sizeof(list), &how));
    how.signal_range_min_ns = 4000;
    say(rmt_receive(rx, list, sizeof(list), &how));
    how.signal_range_min_ns = 1000;
    how.signal_range_max_ns = 70000000;
    say(rmt_receive(rx, list, sizeof(list), &how));
    rmt_encoder_handle_t copy;
    rmt_copy_encoder_config_t none = {};
    rmt_new_copy_encoder(&none, &copy);
    rmt_transmit_config_t times = { .loop_count = 3 };
    say(rmt_transmit(tx, copy, list, sizeof(list), &times));
    say(rmt_transmit(rx, copy, list, sizeof(list), &times));
    times.loop_count = 0;
    times.flags.queue_nonblocking = 1;
    ESP_ERROR_CHECK(rmt_enable(tx));
    say(rmt_transmit(tx, copy, list, 4, &times));
    say(rmt_transmit(tx, copy, list, 4, &times));
    say(rmt_tx_wait_all_done(tx, 20));
    say(rmt_del_channel(tx));
}`).run(0.4);
  expect(plain(t.text).replace(/\r/g, '').split('\n')).toEqual([
    'E rmt: rmt_new_tx_channel(244): mem_block_symbols must be even and at least 64', 'ESP_ERR_INVALID_ARG',
    'E rmt: rmt_new_tx_channel(243): invalid GPIO number 34', 'ESP_ERR_INVALID_ARG',
    'E rmt: s_rmt_set_group_prescale(174): channel prescale out of the range', 'E rmt: rmt_new_tx_channel(324): set clock resolution failed', 'ESP_ERR_INVALID_ARG',
    'E rmt: rmt_rx_register_to_group(125): no free rx channels', 'E rmt: rmt_new_rx_channel(230): register channel failed', 'ESP_ERR_NOT_FOUND',
    'E rmt: rmt_receive(401): channel not in enable state', 'ESP_ERR_INVALID_STATE',
    'E rmt: rmt_receive(396): signal_range_min_ns too big, should be less than 3187 ns', 'ESP_ERR_INVALID_ARG',
    'E rmt: rmt_receive(397): signal_range_max_ns too big, should be less than 65535000 ns', 'ESP_ERR_INVALID_ARG',
    'E rmt: rmt_transmit(530): loop count is not supported', 'ESP_ERR_NOT_SUPPORTED',
    'E rmt: rmt_transmit(528): invalid channel direction', 'ESP_ERR_INVALID_ARG',
    'ESP_OK',
    'E rmt: rmt_transmit(548): no free transaction descriptor, please consider increasing trans_queue_depth', 'ESP_ERR_INVALID_STATE',
    'E rmt: rmt_tx_wait_all_done(592): flush timeout', 'ESP_ERR_TIMEOUT',
    'E rmt: rmt_del_tx_channel(382): channel not in init state', 'ESP_ERR_INVALID_STATE',
  ]);
});

import { expect, test } from 'vitest';
import { Trial } from './show.ts';

const ESP32 = 'espressif/esp32-devkitc-v4';
const C3 = 'espressif/esp32-c3-devkitm-1';
const IDF = `#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_err.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "driver/gpio.h"
#include "driver/spi_master.h"
`;
/** The pins that go to SPI3 directly. */
const BUS = '.miso_io_num = 19, .mosi_io_num = 23, .sclk_io_num = 18, .quadwp_io_num = -1, .quadhd_io_num = -1';
const open = (device: string, bus = '', dma = 'SPI_DMA_CH_AUTO') => `
    spi_device_handle_t spi;
    spi_bus_config_t buscfg = { ${BUS}, ${bus} };
    spi_device_interface_config_t devcfg = { .queue_size = 3, .spics_io_num = 5, ${device} };
    ESP_ERROR_CHECK(spi_bus_initialize(SPI3_HOST, &buscfg, ${dma}));
    ESP_ERROR_CHECK(spi_bus_add_device(SPI3_HOST, &devcfg, &spi));
`;
const bare = (body: string, before = '', board = ESP32) => new Trial({ u: board }, [], `${IDF}${before}\nvoid app_main(void) {\n${body}\n}`);

test('a matrix with a MAX7219: bytes in tx_data, a function before and after each transaction, and a queue', () => {
  const t = new Trial({ u: ESP32, d: 'generic/max7219-8x8' }, ['u:5V d:VCC', 'u:GND1 d:GND', 'u:GPIO23 d:DIN', 'u:GPIO18 d:CLK', 'u:GPIO5 d:CS'], `${IDF}
static int before, after;
static void IRAM_ATTR on_before(spi_transaction_t *t) { before += (int)t->user; }
static void IRAM_ATTR on_after(spi_transaction_t *t) { after++; }

static void max7219_write(spi_device_handle_t spi, uint8_t reg, uint8_t value)
{
    spi_transaction_t t = { .length = 16, .flags = SPI_TRANS_USE_TXDATA, .tx_data = { reg, value }, .user = (void *)2 };
    ESP_ERROR_CHECK(spi_device_polling_transmit(spi, &t));
}

void app_main(void)
{
    ${open('.clock_speed_hz = 10 * 1000 * 1000, .mode = 0, .pre_cb = on_before, .post_cb = on_after', '.max_transfer_sz = 32')}
    max7219_write(spi, 0x0C, 1);
    max7219_write(spi, 0x0B, 7);
    max7219_write(spi, 0x0A, 8);
    for (int i = 0; i < 8; i++) max7219_write(spi, i + 1, 0);
    int khz;
    ESP_ERROR_CHECK(spi_device_get_actual_freq(spi, &khz));
    printf("%d %d %d kHz\\n", before, after, khz);

    static uint8_t rows[3][2] = { {1, 0xff}, {2, 0x81}, {3, 0x0f} };
    static spi_transaction_t trans[3];
    memset(trans, 0, sizeof(trans));
    for (int i = 0; i < 3; i++) {
        trans[i].length = 8 * 2;
        trans[i].tx_buffer = rows[i];
        trans[i].user = (void *)i;
        ESP_ERROR_CHECK(spi_device_queue_trans(spi, &trans[i], portMAX_DELAY));
    }
    spi_transaction_t *done;
    for (int i = 0; i < 3; i++) {
        ESP_ERROR_CHECK(spi_device_get_trans_result(spi, &done, portMAX_DELAY));
        printf("%d%s ", (int)done->user, done == &trans[i] ? "" : "!");
    }
    printf("%s %d\\n", esp_err_to_name(spi_device_get_trans_result(spi, &done, pdMS_TO_TICKS(50))), after);
}`).run(0.3);
  expect(t.text).toBe('22 11 10000 kHz\n0 1 2 ESP_ERR_TIMEOUT 14');
  expect(t.notes).toEqual([]);
  // The rows that came from the queue shine, the others were cleared.
  const rows = [0, 1, 2, 3].map((y) => Array.from({ length: 8 }, (_, x) => (t.rig.wiring.device('d')!.light(`${y},${x}`)?.level ? '#' : '.')).join(''));
  expect(rows).toEqual(['########', '#......#', '....####', '........']);
});

test('a converter with an MCP3008: what comes back lies in rx_data and in rx_buffer', () => {
  const t = new Trial({ u: ESP32, a: 'microchip/mcp3008', p: ['generic/potentiometer', { value: 10000 }] }, ['u:3V3 a:VDD', 'a:VDD a:VREF', 'u:GND1 a:DGND', 'a:DGND a:AGND', 'u:GPIO23 a:DIN', 'u:GPIO19 a:DOUT', 'u:GPIO18 a:SCLK', 'u:GPIO5 a:CS', 'a:VREF p:1', 'p:3 u:GND2', 'p:2 a:CH3'], `${IDF}
void app_main(void)
{
    ${open('.clock_speed_hz = 1000000')}
    spi_transaction_t t = { .flags = SPI_TRANS_USE_TXDATA | SPI_TRANS_USE_RXDATA, .length = 24, .tx_data = { 1, (8 + 3) << 4, 0 } };
    ESP_ERROR_CHECK(spi_device_transmit(spi, &t));
    printf("%d %d\\n", ((t.rx_data[1] & 3) << 8) | t.rx_data[2], t.rxlength);
    // The same as one command of 5 bits, and the answer after it. The chip gives one empty bit first.
    spi_device_interface_config_t half = { .queue_size = 1, .spics_io_num = -1, .clock_speed_hz = 1000000, .flags = SPI_DEVICE_HALFDUPLEX, .command_bits = 5, .dummy_bits = 2 };
    spi_device_handle_t other;
    ESP_ERROR_CHECK(spi_bus_add_device(SPI3_HOST, &half, &other));
    ESP_ERROR_CHECK(spi_bus_remove_device(spi));
    gpio_set_direction(5, GPIO_MODE_OUTPUT);
    gpio_set_level(5, 0);
    uint8_t two[4] = {0};
    spi_transaction_t r = { .cmd = 0b11011, .rxlength = 10, .rx_buffer = two };
    ESP_ERROR_CHECK(spi_device_polling_transmit(other, &r));
    gpio_set_level(5, 1);
    printf("%d\\n", (two[0] << 2) | (two[1] >> 6));
}`).run(0.1);
  const [first, second] = t.text.split('\n');
  const [value, length] = first!.split(' ').map(Number);
  expect(value).toBeGreaterThan(480);
  expect(value).toBeLessThan(545);
  expect(length).toBe(24);
  expect(Math.abs(Number(second) - value!)).toBeLessThan(3);
});

test('a flash chip: a command, an address of 24 bits and data, written and read again', () => {
  const t = new Trial({ u: ESP32, f: 'adafruit/w25q64-breakout' }, ['u:3V3 f:VIN', 'u:GND1 f:GND', 'u:GPIO23 f:MOSI', 'u:GPIO19 f:MISO', 'u:GPIO18 f:SCK', 'u:GPIO5 f:CS'], `${IDF}
static spi_device_handle_t flash;
static void command(uint8_t cmd)
{
    spi_transaction_ext_t t = { .base = { .flags = SPI_TRANS_VARIABLE_ADDR, .cmd = cmd }, .address_bits = 0 };
    ESP_ERROR_CHECK(spi_device_polling_transmit(flash, (spi_transaction_t *)&t));
}
static void ready(void)
{
    spi_transaction_ext_t t = { .base = { .flags = SPI_TRANS_VARIABLE_ADDR | SPI_TRANS_USE_RXDATA, .cmd = 0x05, .rxlength = 8 }, .address_bits = 0 };
    do {
        ESP_ERROR_CHECK(spi_device_polling_transmit(flash, (spi_transaction_t *)&t));
    } while (t.base.rx_data[0] & 1);
}
void app_main(void)
{
    ${open('.clock_speed_hz = SPI_MASTER_FREQ_20M, .command_bits = 8, .address_bits = 24, .flags = SPI_DEVICE_HALFDUPLEX')}
    flash = spi;
    spi_transaction_ext_t id = { .base = { .flags = SPI_TRANS_VARIABLE_ADDR | SPI_TRANS_USE_RXDATA, .cmd = 0x9F, .rxlength = 24 } };
    ESP_ERROR_CHECK(spi_device_transmit(spi, &id.base));
    printf("%02x %02x %02x\\n", id.base.rx_data[0], id.base.rx_data[1], id.base.rx_data[2]);
    command(0x06);
    spi_transaction_t erase = { .cmd = 0x20, .addr = 0x12000 };
    ESP_ERROR_CHECK(spi_device_polling_transmit(spi, &erase));
    ready();
    command(0x06);
    const char *text = "hello flash";
    spi_transaction_t w = { .cmd = 0x02, .addr = 0x12003, .length = 8 * strlen(text), .tx_buffer = text };
    ESP_ERROR_CHECK(spi_device_polling_transmit(spi, &w));
    ready();
    char back[16] = {0};
    spi_transaction_t r = { .cmd = 0x03, .addr = 0x12002, .rxlength = 8 * 12, .rx_buffer = back };
    ESP_ERROR_CHECK(spi_device_polling_transmit(spi, &r));
    printf("%02x %s\\n", (uint8_t)back[0], back + 1);
}`).run(1);
  expect(t.text).toBe('ef 40 17\nff hello flash');
});

test('a card reader RC522 tells its version, and the lines of the bus can belong to one device alone', () => {
  const t = new Trial({ u: ESP32, r: 'generic/rfid-rc522' }, ['u:3V3 r:3.3V', 'u:GND1 r:GND', 'u:GPIO23 r:MOSI', 'u:GPIO19 r:MISO', 'u:GPIO18 r:SCK', 'u:GPIO5 r:SDA', 'u:GPIO22 r:RST'], `${IDF}
void app_main(void)
{
    gpio_set_direction(22, GPIO_MODE_OUTPUT);
    gpio_set_level(22, 1);
    vTaskDelay(pdMS_TO_TICKS(50));
    ${open('.clock_speed_hz = 5000000')}
    ESP_ERROR_CHECK(spi_device_acquire_bus(spi, portMAX_DELAY));
    uint8_t ask[2] = { 0x80 | (0x37 << 1), 0 }, got[2];
    spi_transaction_t t = { .length = 16, .tx_buffer = ask, .rx_buffer = got };
    ESP_ERROR_CHECK(spi_device_polling_start(spi, &t, portMAX_DELAY));
    ESP_ERROR_CHECK(spi_device_polling_end(spi, portMAX_DELAY));
    printf("%02x\\n", got[1]);
    // One byte, and the next one while the chip is still selected.
    uint8_t one[4] = { 0x80 | (0x37 << 1) };
    spi_transaction_t a = { .length = 8, .tx_buffer = one, .flags = SPI_TRANS_CS_KEEP_ACTIVE };
    ESP_ERROR_CHECK(spi_device_polling_transmit(spi, &a));
    spi_transaction_t b = { .length = 8, .flags = SPI_TRANS_USE_TXDATA | SPI_TRANS_USE_RXDATA };
    ESP_ERROR_CHECK(spi_device_polling_transmit(spi, &b));
    printf("%02x\\n", b.rx_data[0]);
    spi_device_release_bus(spi);
    spi_transaction_t c = { .length = 8, .tx_buffer = one, .flags = SPI_TRANS_CS_KEEP_ACTIVE };
    printf("%s\\n", esp_err_to_name(spi_device_polling_transmit(spi, &c)));
}`).run(0.3);
  expect(t.text.split('\n').filter((l) => !l.includes('spi_master'))).toEqual(['92', '92', 'ESP_ERR_INVALID_ARG']);
});

test('a colour display with commands of its own: the function before each transaction moves the D/C pin', () => {
  const t = new Trial({ u: ESP32, d: 'adafruit/st7789-tft-13' }, ['u:3V3 d:VIN', 'u:GND1 d:GND', 'u:GPIO23 d:MOSI', 'u:GPIO18 d:SCK', 'u:GPIO5 d:TFT_CS', 'u:GPIO21 d:DC', 'u:GPIO22 d:RST'], `${IDF}
#define PIN_NUM_DC 21
#define PIN_NUM_RST 22
#define PARALLEL_LINES 16

typedef struct { uint8_t cmd; uint8_t data[16]; uint8_t databytes; } lcd_init_cmd_t;
DRAM_ATTR static const lcd_init_cmd_t init_cmds[] = {
    {0x36, {0x00}, 1}, {0x3A, {0x55}, 1}, {0x21, {0}, 0}, {0x11, {0}, 0x80}, {0x29, {0}, 0x80}, {0, {0}, 0xff}
};

static void lcd_cmd(spi_device_handle_t spi, const uint8_t cmd, bool keep_cs_active)
{
    spi_transaction_t t;
    memset(&t, 0, sizeof(t));
    t.length = 8;
    t.tx_buffer = &cmd;
    t.user = (void*)0;
    if (keep_cs_active) t.flags = SPI_TRANS_CS_KEEP_ACTIVE;
    esp_err_t ret = spi_device_polling_transmit(spi, &t);
    assert(ret == ESP_OK);
}
static void lcd_data(spi_device_handle_t spi, const uint8_t *data, int len)
{
    spi_transaction_t t;
    if (len == 0) return;
    memset(&t, 0, sizeof(t));
    t.length = len * 8;
    t.tx_buffer = data;
    t.user = (void*)1;
    esp_err_t ret = spi_device_polling_transmit(spi, &t);
    assert(ret == ESP_OK);
}
static void lcd_spi_pre_transfer_callback(spi_transaction_t *t)
{
    int dc = (int)t->user;
    gpio_set_level(PIN_NUM_DC, dc);
}
static void send_lines(spi_device_handle_t spi, int ypos, uint16_t *linedata)
{
    esp_err_t ret;
    int x;
    static spi_transaction_t trans[6];
    for (x = 0; x < 6; x++) {
        memset(&trans[x], 0, sizeof(spi_transaction_t));
        if ((x & 1) == 0) {
            trans[x].length = 8;
            trans[x].user = (void*)0;
        } else {
            trans[x].length = 8 * 4;
            trans[x].user = (void*)1;
        }
        trans[x].flags = SPI_TRANS_USE_TXDATA;
    }
    trans[0].tx_data[0] = 0x2A;
    trans[1].tx_data[2] = 239 >> 8;
    trans[1].tx_data[3] = 239 & 0xff;
    trans[2].tx_data[0] = 0x2B;
    trans[3].tx_data[0] = ypos >> 8;
    trans[3].tx_data[1] = ypos & 0xff;
    trans[3].tx_data[2] = (ypos + PARALLEL_LINES - 1) >> 8;
    trans[3].tx_data[3] = (ypos + PARALLEL_LINES - 1) & 0xff;
    trans[4].tx_data[0] = 0x2C;
    trans[5].tx_buffer = linedata;
    trans[5].length = 240 * 2 * 8 * PARALLEL_LINES;
    trans[5].flags = 0;
    for (x = 0; x < 6; x++) {
        ret = spi_device_queue_trans(spi, &trans[x], portMAX_DELAY);
        assert(ret == ESP_OK);
    }
}
static void send_line_finish(spi_device_handle_t spi)
{
    spi_transaction_t *rtrans;
    for (int x = 0; x < 6; x++) {
        esp_err_t ret = spi_device_get_trans_result(spi, &rtrans, portMAX_DELAY);
        assert(ret == ESP_OK);
    }
}
void app_main(void)
{
    ${open('.clock_speed_hz = SPI_MASTER_FREQ_26M, .flags = SPI_DEVICE_NO_DUMMY, .queue_size = 7, .pre_cb = lcd_spi_pre_transfer_callback', '.max_transfer_sz = PARALLEL_LINES * 240 * 2 + 8')}
    gpio_config_t io_conf = {};
    io_conf.pin_bit_mask = ((1ULL << PIN_NUM_DC) | (1ULL << PIN_NUM_RST));
    io_conf.mode = GPIO_MODE_OUTPUT;
    gpio_config(&io_conf);
    gpio_set_level(PIN_NUM_RST, 0);
    vTaskDelay(100 / portTICK_PERIOD_MS);
    gpio_set_level(PIN_NUM_RST, 1);
    vTaskDelay(100 / portTICK_PERIOD_MS);
    int cmd = 0;
    while (init_cmds[cmd].databytes != 0xff) {
        lcd_cmd(spi, init_cmds[cmd].cmd, false);
        lcd_data(spi, init_cmds[cmd].data, init_cmds[cmd].databytes & 0x1F);
        if (init_cmds[cmd].databytes & 0x80) vTaskDelay(100 / portTICK_PERIOD_MS);
        cmd++;
    }
    uint16_t *lines[2];
    for (int i = 0; i < 2; i++) {
        lines[i] = spi_bus_dma_memory_alloc(SPI3_HOST, 240 * PARALLEL_LINES * sizeof(uint16_t), 0);
        assert(lines[i] != NULL);
    }
    for (int i = 0; i < 240 * PARALLEL_LINES; i++) { lines[0][i] = SPI_SWAP_DATA_TX(0xF800, 16); lines[1][i] = SPI_SWAP_DATA_TX(0x001F, 16); }
    int64_t from = esp_timer_get_time();
    for (int n = 0; n < 240 / PARALLEL_LINES; n++) {
        send_lines(spi, n * PARALLEL_LINES, lines[n & 1]);
        send_line_finish(spi);
    }
    printf("%d ms\\n", (int)((esp_timer_get_time() - from) / 1000));
}`).run(0.6);
  const p = t.screen('d')!;
  const at = (x: number, y: number) => [...p.pixels.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 3)].map((v) => (v > 128 ? 1 : 0)).join('');
  expect([at(0, 0), at(239, 15), at(0, 16), at(120, 239)]).toEqual(['100', '100', '001', '100']);
  // 240 × 240 × 16 bits at 26.67 MHz take 34.6 ms, and the 90 transactions something more.
  const ms = Number(t.text.split(' ')[0]);
  expect(ms).toBeGreaterThanOrEqual(35);
  expect(ms).toBeLessThan(42);
}, 20_000);

test('a transaction takes as long as on a real board', () => {
  const t = bare(`${open('.clock_speed_hz = 1000000')}
    uint8_t data[4] = {0};
    spi_transaction_t t = { .length = 8, .tx_buffer = data };
    int64_t a = esp_timer_get_time();
    spi_device_transmit(spi, &t);
    int64_t b = esp_timer_get_time();
    spi_device_polling_transmit(spi, &t);
    int64_t c = esp_timer_get_time();
    printf("%d %d\\n", (int)(b - a), (int)(c - b));`).run(0.05);
  const [queued, polled] = t.text.split(' ').map(Number);
  // One byte at 1 MHz are 8 µs. The rest is the work of the driver, as on the page of the SPI master driver.
  expect(queued).toBeGreaterThan(30);
  expect(queued).toBeLessThan(45);
  expect(polled).toBeGreaterThan(14);
  expect(polled).toBeLessThan(24);
});

const said = (t: Trial) => t.text.split('\n').map((l) => l.replace(/^E \(\d+\) /, ''));

test('the errors of a real board: limits of DMA, wrong order and wrong fields', () => {
  const t = bare(`
    spi_device_handle_t spi;
    spi_bus_config_t buscfg = { ${BUS} };
    spi_device_interface_config_t devcfg = { .clock_speed_hz = 1000000, .spics_io_num = 5, .queue_size = 1 };
    printf("%s\\n", esp_err_to_name(spi_bus_add_device(SPI3_HOST, &devcfg, &spi)));
    spi_bus_initialize(SPI3_HOST, &buscfg, SPI_DMA_DISABLED);
    printf("%s\\n", esp_err_to_name(spi_bus_initialize(SPI3_HOST, &buscfg, SPI_DMA_CH_AUTO)));
    spi_bus_add_device(SPI3_HOST, &devcfg, &spi);
    static uint8_t many[100];
    spi_transaction_t t = { .length = 100 * 8, .tx_buffer = many };
    printf("%s\\n", esp_err_to_name(spi_device_transmit(spi, &t)));
    spi_transaction_t u = { .length = 40, .flags = SPI_TRANS_USE_TXDATA };
    printf("%s\\n", esp_err_to_name(spi_device_transmit(spi, &u)));
    spi_transaction_t v = { .length = 8, .rxlength = 16, .tx_buffer = many, .rx_buffer = many };
    printf("%s\\n", esp_err_to_name(spi_device_transmit(spi, &v)));
    printf("%s\\n", esp_err_to_name(spi_bus_free(SPI3_HOST)));
    ESP_ERROR_CHECK(spi_bus_remove_device(spi));
    printf("%s\\n", esp_err_to_name(spi_bus_free(SPI3_HOST)));`).run(0.1);
  expect(said(t)).toEqual([
    'spi_master: spi_master_init_driver(280): host_id not initialized', 'ESP_ERR_INVALID_STATE',
    'spi: spi_bus_initialize(809): SPI bus already initialized.', 'ESP_ERR_INVALID_STATE',
    'spi_master: check_trans_valid(1087): txdata transfer > host maximum', 'ESP_ERR_INVALID_ARG',
    'spi_master: check_trans_valid(1086): SPI_TRANS_USE_TXDATA only available for txdata transfer <= 32 bits', 'ESP_ERR_INVALID_ARG',
    'spi_master: check_trans_valid(1089): rx length > tx length in full duplex mode', 'ESP_ERR_INVALID_ARG',
    'spi_master: spi_master_deinit_driver(355): not all CSses freed', 'ESP_ERR_INVALID_STATE', 'ESP_OK',
  ]);
  expect(t.notes.some((n) => n.includes('SPI_DMA_CH_AUTO'))).toBe(true);
});

test('a speed that the first ESP32 cannot read at, and a chip without SPI3', () => {
  const fast = (flags: string, board = ESP32, host = 'SPI2_HOST') => bare(`
    spi_device_handle_t spi;
    spi_bus_config_t buscfg = { .mosi_io_num = 4, .miso_io_num = 5, .sclk_io_num = 6, .quadwp_io_num = -1, .quadhd_io_num = -1 };
    ESP_ERROR_CHECK_WITHOUT_ABORT(spi_bus_initialize(${host}, &buscfg, SPI_DMA_CH_AUTO));
    spi_device_interface_config_t devcfg = { .clock_speed_hz = 40 * 1000 * 1000, .spics_io_num = 7, .queue_size = 1, .flags = ${flags} };
    esp_err_t code = spi_bus_add_device(${host}, &devcfg, &spi);
    int khz = 0;
    if (code == ESP_OK) spi_device_get_actual_freq(spi, &khz);
    printf("%s %d\\n", esp_err_to_name(code), khz);`.replace(/= 6,/, board === ESP32 ? '= 14,' : '= 6,'), '', board).run(0.1);
  const slow = fast('0');
  expect(said(slow).slice(-3)).toEqual(['spi_hal: The clock_speed_hz should less than 26666666', 'spi_master: spi_bus_add_device(491): assigned clock speed not supported', 'ESP_ERR_NOT_SUPPORTED 0']);
  expect(slow.notes.some((n) => n.includes('SPI_DEVICE_NO_DUMMY'))).toBe(true);
  expect(said(fast('SPI_DEVICE_NO_DUMMY'))).toEqual(['ESP_OK 40000']);
  expect(said(fast('0', C3))).toEqual(['ESP_OK 40000']);
  expect(() => bare('spi_device_handle_t spi; spi_bus_config_t b = { .mosi_io_num = 4 }; spi_bus_initialize(SPI3_HOST, &b, SPI_DMA_CH_AUTO);', '', C3).run(0.1)).not.toThrow();
  expect(bare('spi_bus_config_t b = { .mosi_io_num = 4 }; spi_bus_initialize(SPI3_HOST, &b, SPI_DMA_CH_AUTO);', '', C3).run(0.1).notes).toEqual(['This chip has no SPI3_HOST. Write SPI2_HOST.']);
});

test('a forgotten queue_size stops the board, as the assert of the driver does', () => {
  expect(() => bare(open('.queue_size = 0, .clock_speed_hz = 1000000')).run(0.1)).toThrow('queue_size');
});

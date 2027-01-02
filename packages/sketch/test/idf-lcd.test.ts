import { expect, test } from 'vitest';
import { Trial } from './show.ts';

const ESP32 = 'espressif/esp32-devkitc-v4';
const IDF = `#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/semphr.h"
#include "esp_timer.h"
#include "esp_heap_caps.h"
#include "esp_lcd_panel_io.h"
#include "esp_lcd_panel_vendor.h"
#include "esp_lcd_panel_ops.h"
#include "driver/gpio.h"
#include "driver/spi_master.h"
#include "driver/i2c_master.h"
#include "esp_err.h"
#include "esp_log.h"
`;
const SPI_WIRES = ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GPIO23 d:SDA', 'u:GPIO18 d:SCL', 'u:GPIO5 d:CS', 'u:GPIO21 d:DC', 'u:GPIO22 d:RES', 'u:GPIO4 d:BLK'];
/** A bus, the way to the display and the panel, as the official example sets them up. */
const panel = (make: string, { clock = '20 * 1000 * 1000', size = 240, done = '', config = '.rgb_ele_order = LCD_RGB_ELEMENT_ORDER_RGB,' } = {}) => `
    gpio_config_t bk_gpio_config = { .mode = GPIO_MODE_OUTPUT, .pin_bit_mask = 1ULL << 4 };
    ESP_ERROR_CHECK(gpio_config(&bk_gpio_config));
    spi_bus_config_t buscfg = { .sclk_io_num = 18, .mosi_io_num = 23, .miso_io_num = -1, .quadwp_io_num = -1, .quadhd_io_num = -1, .max_transfer_sz = ${size} * 80 * sizeof(uint16_t) };
    ESP_ERROR_CHECK(spi_bus_initialize(SPI2_HOST, &buscfg, SPI_DMA_CH_AUTO));
    esp_lcd_panel_io_handle_t io_handle = NULL;
    esp_lcd_panel_io_spi_config_t io_config = { .dc_gpio_num = 21, .cs_gpio_num = 5, .pclk_hz = ${clock}, .lcd_cmd_bits = 8, .lcd_param_bits = 8, .spi_mode = 0, .trans_queue_depth = 10, };
    ESP_ERROR_CHECK(esp_lcd_new_panel_io_spi((esp_lcd_spi_bus_handle_t)SPI2_HOST, &io_config, &io_handle));
    ${done}
    esp_lcd_panel_handle_t panel_handle = NULL;
    esp_lcd_panel_dev_config_t panel_config = { .reset_gpio_num = 22, .bits_per_pixel = 16, ${config} };
    ESP_ERROR_CHECK(${make}(io_handle, &panel_config, &panel_handle));
    ESP_ERROR_CHECK(esp_lcd_panel_reset(panel_handle));
    ESP_ERROR_CHECK(esp_lcd_panel_init(panel_handle));
`;
const color = (t: Trial, x: number, y: number) => {
  const p = t.screen('d')!;
  return [...p.pixels.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 3)].map((v) => (v > 128 ? 1 : 0)).join('');
};

test('ST7789 over SPI: a picture goes out beside the program, and a function says when its colors are sent', () => {
  const t = new Trial({ u: ESP32, d: 'generic/st7789-ips-154' }, SPI_WIRES, `${IDF}
static int sent;
static SemaphoreHandle_t ready;
static bool on_done(esp_lcd_panel_io_handle_t panel_io, esp_lcd_panel_io_event_data_t *edata, void *user_ctx)
{
    BaseType_t woken = pdFALSE;
    sent += *(int *)user_ctx;
    xSemaphoreGiveFromISR(ready, &woken);
    return woken == pdTRUE;
}
void app_main(void)
{
    static int one = 1;
    ready = xSemaphoreCreateBinary();
    ${panel('esp_lcd_new_panel_st7789', {
      done: `const esp_lcd_panel_io_callbacks_t cbs = { .on_color_trans_done = on_done };
    ESP_ERROR_CHECK(esp_lcd_panel_io_register_event_callbacks(io_handle, &cbs, &one));`,
      config: '.rgb_ele_order = LCD_RGB_ELEMENT_ORDER_RGB, .data_endian = LCD_RGB_DATA_ENDIAN_LITTLE,',
    })}
    ESP_ERROR_CHECK(esp_lcd_panel_invert_color(panel_handle, true));
    ESP_ERROR_CHECK(esp_lcd_panel_disp_on_off(panel_handle, true));
    gpio_set_level(4, 1);
    uint16_t *buffer = heap_caps_malloc(240 * 80 * sizeof(uint16_t), MALLOC_CAP_DMA);
    const uint16_t colors[3] = { 0xF800, 0x07E0, 0x001F };
    for (int part = 0; part < 3; part++) {
        for (int i = 0; i < 240 * 80; i++) buffer[i] = colors[part];
        int64_t from = esp_timer_get_time();
        ESP_ERROR_CHECK(esp_lcd_panel_draw_bitmap(panel_handle, 0, part * 80, 240, (part + 1) * 80, buffer));
        int64_t queued = esp_timer_get_time();
        xSemaphoreTake(ready, portMAX_DELAY);
        int64_t over = esp_timer_get_time();
        printf("%d %d %d\\n", queued - from < 1000, (int)((over - from) / 1000), sent);
    }
    // One white line of its own, upside down.
    for (int i = 0; i < 240; i++) buffer[i] = 0xFFFF;
    ESP_ERROR_CHECK(esp_lcd_panel_mirror(panel_handle, true, true));
    ESP_ERROR_CHECK(esp_lcd_panel_set_gap(panel_handle, 0, 80));
    ESP_ERROR_CHECK(esp_lcd_panel_draw_bitmap(panel_handle, 0, 0, 240, 1, buffer));
}`).run(0.5);
  expect([color(t, 0, 0), color(t, 239, 79), color(t, 100, 80), color(t, 239, 238), color(t, 7, 239)]).toEqual(['100', '100', '010', '001', '111']);
  // 240 × 80 × 16 bits at 20 MHz are 15.4 ms.
  expect(t.text).toBe('1 15 1\n1 15 2\n1 15 3');
  expect(t.notes).toEqual([]);
}, 20_000);

test('without data_endian the two bytes of a color trade places, as on a real display', () => {
  const t = new Trial({ u: ESP32, d: 'generic/st7789-ips-154' }, SPI_WIRES, `${IDF}
void app_main(void)
{
    ${panel('esp_lcd_new_panel_st7789')}
    esp_lcd_panel_invert_color(panel_handle, true);
    esp_lcd_panel_disp_on_off(panel_handle, true);
    gpio_set_level(4, 1);
    static uint16_t buffer[2] = { 0xF800, 0x00F8 };
    ESP_ERROR_CHECK(esp_lcd_panel_draw_bitmap(panel_handle, 0, 0, 2, 1, buffer));
}`).run(0.3);
  expect([color(t, 0, 0), color(t, 1, 0)]).toEqual(['001', '100']);
});

test('SSD1306 over I2C, as the official example for an OLED sets it up', () => {
  const t = new Trial({ u: ESP32, d: 'generic/ssd1306-128x64-i2c' }, ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GPIO21 d:SDA', 'u:GPIO22 d:SCL'], `${IDF}
static int sent;
static bool on_done(esp_lcd_panel_io_handle_t io_panel, esp_lcd_panel_io_event_data_t *edata, void *user_ctx) { sent++; return false; }
void app_main(void)
{
    i2c_master_bus_handle_t i2c_bus = NULL;
    i2c_master_bus_config_t bus_config = { .clk_source = I2C_CLK_SRC_DEFAULT, .glitch_ignore_cnt = 7, .i2c_port = 0, .sda_io_num = 21, .scl_io_num = 22, .flags.enable_internal_pullup = true, };
    ESP_ERROR_CHECK(i2c_new_master_bus(&bus_config, &i2c_bus));
    esp_lcd_panel_io_handle_t io_handle = NULL;
    esp_lcd_panel_io_i2c_config_t io_config = {
        .dev_addr = 0x3C,
        .scl_speed_hz = 400 * 1000,
        .control_phase_bytes = 1,
        .lcd_cmd_bits = 8,
        .lcd_param_bits = 8,
        .dc_bit_offset = 6,
        .on_color_trans_done = on_done,
    };
    ESP_ERROR_CHECK(esp_lcd_new_panel_io_i2c(i2c_bus, &io_config, &io_handle));
    esp_lcd_panel_handle_t panel_handle = NULL;
    esp_lcd_panel_dev_config_t panel_config = { .bits_per_pixel = 1, .reset_gpio_num = -1, };
    esp_lcd_panel_ssd1306_config_t ssd1306_config = { .height = 64, };
    panel_config.vendor_config = &ssd1306_config;
    ESP_ERROR_CHECK(esp_lcd_new_panel_ssd1306(io_handle, &panel_config, &panel_handle));
    ESP_ERROR_CHECK(esp_lcd_panel_reset(panel_handle));
    ESP_ERROR_CHECK(esp_lcd_panel_init(panel_handle));
    // The glass is mounted upside down on these modules.
    ESP_ERROR_CHECK(esp_lcd_panel_mirror(panel_handle, true, true));
    ESP_ERROR_CHECK(esp_lcd_panel_disp_on_off(panel_handle, true));
    static uint8_t all[128 * 64 / 8];
    memset(all, 0, sizeof(all));
    ESP_ERROR_CHECK(esp_lcd_panel_draw_bitmap(panel_handle, 0, 0, 128, 64, all));
    uint8_t box[8] = { 0xFF, 0x81, 0x81, 0x81, 0x81, 0x81, 0x81, 0x0F };
    ESP_ERROR_CHECK(esp_lcd_panel_draw_bitmap(panel_handle, 8, 16, 16, 24, box));
    printf("%d\\n", sent);
}`).run(0.5);
  expect(t.text).toBe('2');
  expect(t.dots('d', 7, 16, 10, 8)).toEqual(['.########.', '.#......#.', '.#......#.', '.#......#.', '.#........', '.#........', '.#........', '.#######..']);
  expect(t.dots('d').join('').replaceAll('.', '').length).toBe(8 + 6 + 6 + 4);
});

test('a display that does not answer: the lines in the log tell the place', () => {
  const t = new Trial({ u: ESP32 }, [], `${IDF}
void app_main(void)
{
    i2c_master_bus_handle_t bus;
    i2c_master_bus_config_t bus_config = { .clk_source = I2C_CLK_SRC_DEFAULT, .sda_io_num = 21, .scl_io_num = 22 };
    i2c_new_master_bus(&bus_config, &bus);
    esp_lcd_panel_io_handle_t io;
    esp_lcd_panel_io_i2c_config_t io_config = { .dev_addr = 0x3C, .scl_speed_hz = 400000, .control_phase_bytes = 1, .lcd_cmd_bits = 8, .lcd_param_bits = 8, .dc_bit_offset = 6 };
    esp_lcd_new_panel_io_i2c(bus, &io_config, &io);
    esp_lcd_panel_handle_t panel;
    esp_lcd_panel_dev_config_t panel_config = { .bits_per_pixel = 1, .reset_gpio_num = -1 };
    esp_lcd_new_panel_ssd1306(io, &panel_config, &panel);
    printf("%s\\n", esp_err_to_name(esp_lcd_panel_init(panel)));
    printf("%s\\n", esp_err_to_name(esp_lcd_panel_draw_bitmap(panel, 0, 0, 0, 8, NULL)));
    printf("%s\\n", esp_err_to_name(esp_lcd_panel_disp_sleep(panel, true)));
}`).run(0.3);
  expect(t.text.split('\n').map((l) => l.replace(/^E \(\d+\) /, '')).filter((l) => !l.startsWith('i2c'))).toEqual([
    'lcd_panel.io.i2c: panel_io_i2c_tx_buffer(193): i2c transaction failed',
    'lcd_panel.ssd1306: panel_ssd1306_init(153): io tx param SSD1306_CMD_SET_MULTIPLEX failed',
    'ESP_ERR_INVALID_STATE',
    'lcd_panel: esp_lcd_panel_draw_bitmap(35): start position must be smaller than end position',
    'ESP_ERR_INVALID_ARG',
    'lcd_panel: esp_lcd_panel_disp_sleep(83): sleep is not supported by this panel',
    'ESP_ERR_NOT_SUPPORTED',
  ]);
});

test('the components for ILI9341 and GC9A01, one with commands of its own', () => {
  const draw = `
    ESP_ERROR_CHECK(esp_lcd_panel_disp_on_off(panel_handle, true));
    gpio_set_level(4, 1);
    static uint16_t buffer[240 * 4];
    for (int i = 0; i < 240 * 4; i++) buffer[i] = SPI_SWAP_DATA_TX(0xF800, 16);
    for (int y = 0; y < 240; y += 4) ESP_ERROR_CHECK(esp_lcd_panel_draw_bitmap(panel_handle, 0, y, 240, y + 4, buffer));`;
  const ili = new Trial({ u: ESP32, d: 'generic/ili9341-tft-22' }, ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GPIO23 d:MOSI', 'u:GPIO18 d:SCK', 'u:GPIO5 d:CS', 'u:GPIO21 d:DC', 'u:GPIO22 d:RESET', 'u:GPIO4 d:LED'], `${IDF}
#include "esp_lcd_ili9341.h"
static const ili9341_lcd_init_cmd_t own[] = { {0xB6, (uint8_t []){0x08, 0x82, 0x27}, 3, 0}, {0x13, NULL, 0, 20} };
void app_main(void)
{
    ${panel('esp_lcd_new_panel_ili9341', { config: '.rgb_ele_order = LCD_RGB_ELEMENT_ORDER_BGR, .vendor_config = &(ili9341_vendor_config_t){ .init_cmds = own, .init_cmds_size = 2 },' })}
    ESP_ERROR_CHECK(esp_lcd_panel_mirror(panel_handle, true, false));
    ${draw}
}`).run(0.6);
  expect([color(ili, 0, 0), color(ili, 239, 239)]).toEqual(['100', '100']);
  const gc = new Trial({ u: ESP32, d: 'generic/gc9a01-round-128' }, SPI_WIRES, `${IDF}
#include "esp_lcd_gc9a01.h"
void app_main(void)
{
    const spi_bus_config_t b = GC9A01_PANEL_BUS_SPI_CONFIG(18, 23, 240 * 80 * 2);
    printf("%d %d %d\\n", b.sclk_io_num, b.mosi_io_num, b.max_transfer_sz);
    ${panel('esp_lcd_new_panel_gc9a01', { config: '.rgb_ele_order = LCD_RGB_ELEMENT_ORDER_BGR,' })}
    ESP_ERROR_CHECK(esp_lcd_panel_invert_color(panel_handle, true));
    ${draw}
}`).run(0.6);
  expect(gc.text).toBe('18 23 38400');
  expect(color(gc, 120, 120)).toBe('100');
  expect([...ili.notes, ...gc.notes]).toEqual([]);
}, 20_000);

test('SH1107 with its component', () => {
  const t = new Trial({ u: ESP32, d: 'seeed/grove-oled-112' }, ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GPIO21 d:SDA', 'u:GPIO22 d:SCL'], `${IDF}
#include "esp_lcd_sh1107.h"
void app_main(void)
{
    i2c_master_bus_handle_t bus;
    i2c_master_bus_config_t bus_config = { .clk_source = I2C_CLK_SRC_DEFAULT, .sda_io_num = 21, .scl_io_num = 22 };
    ESP_ERROR_CHECK(i2c_new_master_bus(&bus_config, &bus));
    esp_lcd_panel_io_handle_t io;
    esp_lcd_panel_io_i2c_config_t io_config = ESP_LCD_IO_I2C_SH1107_CONFIG();
    ESP_ERROR_CHECK(esp_lcd_new_panel_io_i2c(bus, &io_config, &io));
    esp_lcd_panel_handle_t panel;
    esp_lcd_panel_sh1107_config_t vendor = { .contrast = 0x40, .offset = 0 };
    esp_lcd_panel_dev_config_t panel_config = { .bits_per_pixel = 1, .reset_gpio_num = -1, .vendor_config = &vendor };
    ESP_ERROR_CHECK(esp_lcd_new_panel_sh1107(io, &panel_config, &panel));
    ESP_ERROR_CHECK(esp_lcd_panel_reset(panel));
    ESP_ERROR_CHECK(esp_lcd_panel_init(panel));
    ESP_ERROR_CHECK(esp_lcd_panel_disp_on_off(panel, true));
    static uint8_t all[128 * 128 / 8];
    all[0] = 0x0F;
    all[128 * 15 + 127] = 0x80;
    ESP_ERROR_CHECK(esp_lcd_panel_draw_bitmap(panel, 0, 0, 128, 128, all));
}`).run(1);
  const lit = t.dots('d').flatMap((row, y) => [...row].flatMap((c, x) => (c === '#' ? [`${x},${y}`] : [])));
  expect(lit.length).toBe(5);
  expect(t.notes).toEqual([]);
});

test('a program with the driver of another chip, a loose D/C wire and LVGL get a clear word', () => {
  const t = new Trial({ u: ESP32, d: 'generic/ili9341-tft-22' }, ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GPIO23 d:MOSI', 'u:GPIO18 d:SCK', 'u:GPIO5 d:CS', 'u:GPIO22 d:RESET', 'u:3V3 d:LED'], `${IDF}
void app_main(void) { ${panel('esp_lcd_new_panel_st7789')} }`).run(0.3);
  expect(t.notes.some((n) => n.includes('esp_lcd_new_panel_ili9341'))).toBe(true);
  expect(t.notes.some((n) => n.includes('its DC belongs to pin'))).toBe(true);
  expect(() => new Trial({ u: ESP32 }, [], '#include "lvgl.h"\nvoid app_main(void) { lv_init(); }')).toThrow('esp_lcd_panel_draw_bitmap');
});

import { expect, test } from 'vitest';
import { Trial } from './show.ts';

/** C as the examples of ESP-IDF write it. */
const run = (body: string, before = '') => new Trial({ u: 'espressif/esp32-devkitc-v4' }, [], `#include <stdio.h>\n#include <string.h>\n#include "esp_err.h"\n#include "driver/spi_master.h"\n${before}\nvoid app_main(void) {\n${body}\n}`).run(0.05).text;

test('fields of a union without a name can be set by name, one of them or all', () => {
  expect(run(`
    struct packet { int id; union { const void *list; uint8_t data[4]; }; struct { int x, y; }; };
    struct packet p = { .id = 3, .data = {7, 8}, .y = 5 };
    printf("%d %d %d %d %d\\n", p.id, p.data[0], p.data[1], p.x, p.y);
    spi_bus_config_t bus = { .data0_io_num = 23, .data1_io_num = 19, .sclk_io_num = 18 };
    printf("%d %d %d\\n", bus.mosi_io_num, bus.miso_io_num, bus.sclk_io_num);`)).toBe('3 7 8 0 5\n23 19 18');
});

test('a list of structs begins with {0}', () => {
  expect(run('struct lamp { int pin; uint8_t on; }; struct lamp all[3] = {0}; struct lamp some[2] = {4, 1, 5}; printf("%d %d %d %d\\n", all[2].pin, some[0].on, some[1].pin, some[1].on);')).toBe('0 1 5 0');
});

test('an address without a type knows what lies there', () => {
  expect(run(`
    uint16_t colors[2] = { 0x1234, 0xABCD };
    const void *any = colors;
    const uint8_t *bytes = any;
    const uint16_t *words = (const uint16_t *)any;
    printf("%02x %02x %02x %04x\\n", bytes[0], bytes[1], ((uint8_t *)any)[3], words[1]);`)).toBe('34 12 ab abcd');
});

test('a struct and its first field have the same address, and a field leads back to its struct', () => {
  expect(run(`
    shape_t s = { .base = { .sides = 4, .area = square_area }, .width = 3 };
    base_t *b = (base_t *)&s;
    shape_t *again = (shape_t *)b;
    again->width = 5;
    printf("%d %d\\n", b->area(b), s.width);
    other_t o = { .id = 9, .base = { .sides = 3 } };
    other_t *found = __containerof(&o.base, other_t, base);
    printf("%d %d\\n", found->id, found == &o);`, `
typedef struct base_t base_t;
struct base_t { int sides; int (*area)(base_t *b); };
typedef struct { base_t base; int width; } shape_t;
typedef struct { int id; base_t base; } other_t;
static int square_area(base_t *b) { shape_t *s = __containerof(b, shape_t, base); return s->width * s->width; }`)).toBe('25 5\n9 1');
});

test('assert writes the line of a real board and stops', () => {
  expect(run('assert(1 + 1 == 2); printf("on\\n");')).toBe('on');
  expect(() => run('esp_err_t ret = ESP_FAIL; assert(ret == ESP_OK);')).toThrow('"ret == ESP_OK" is not true');
});

test('the compiler brings functions for bits, also in the numbers of a list', () => {
  expect(run(`
    printf("%04x %04x %08lx\\n", COLORS[0], COLORS[1], (unsigned long)__builtin_bswap32(0x12345678));
    printf("%d %d %d %d %d\\n", __builtin_popcount(0xF0F0), __builtin_clz(1), __builtin_ctz(0x80), __builtin_ffs(0), __builtin_ffs(8));`, `
#define COLOR(r, g, b) __builtin_bswap16(((r) & 0xF8) << 8 | ((g) & 0xFC) << 3 | (b) >> 3)
static const uint16_t COLORS[] = { COLOR(255, 0, 0), COLOR(0, 0, 255) };`)).toBe('00f8 1f00 78563412\n8 31 7 0 4');
});

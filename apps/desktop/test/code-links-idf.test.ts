import { build } from '@coff/sketch';
import { describe, expect, it } from 'vitest';
import { Trial } from '../../../packages/sketch/test/show.ts';
import { labels, mismatches, offersAt, pinAt } from '../src/code/links.ts';
import type { Offer, Place } from '../src/code/types.ts';
import { apply, desk } from './code-links-place.ts';

/** What ties a program for ESP-IDF to the circuit: the pins in its structs, and what stands behind @ and #. */

const KIT = 'espressif/esp32-devkitc-v4';
const main = (line = '|', loop = true): string => `#include "esp_log.h"\n\nstatic const char *TAG = "app";\n\nvoid app_main(void)\n{\n    ESP_LOGI(TAG, "ready");\n${loop ? `    while (1) {\n        ${line}\n        vTaskDelay(pdMS_TO_TICKS(100));\n    }\n` : `    ${line}\n`}}\n`.replace('#include "esp_log.h"\n', '#include "esp_log.h"\n#include "freertos/FreeRTOS.h"\n#include "freertos/task.h"\n');

function list(text: string, place: Place) {
  const [source, at] = [text.replace('|', ''), text.indexOf('|')];
  const r = offersAt(source, at, place, 'en');
  const choose = (o: Offer): string => {
    const edit = o.apply(source, r!.from, r!.to);
    const out = apply(source, edit);
    return edit.cursor === undefined ? out : `${out.slice(0, edit.cursor)}¦${out.slice(edit.cursor)}`;
  };
  return { offers: r?.offers ?? [], words: r?.offers.map((o) => o.label) ?? [], choose };
}

/** The board, one part and its wires. */
type Desk = [board: string, part: string, wires: [string, string][]];
const DESKS: Record<string, Desk> = {
  lamp: [KIT, 'generic/led-5mm', [['board.GPIO4', 'p.A'], ['p.K', 'board.GND1']]],
  button: [KIT, 'generic/push-button-6mm', [['board.GPIO18', 'p.1'], ['p.3', 'board.GND1']]],
  knob: [KIT, 'generic/potentiometer', [['board.3V3', 'p.1'], ['board.GPIO34', 'p.2'], ['p.3', 'board.GND1']]],
  servo: [KIT, 'towerpro/sg90', [['board.5V', 'p.VCC'], ['p.GND', 'board.GND1'], ['board.GPIO18', 'p.Signal']]],
  'servo on a C3': ['espressif/esp32-c3-devkitm-1', 'towerpro/sg90', [['board.5V_1', 'p.VCC'], ['p.GND', 'board.GND1'], ['board.GPIO4', 'p.Signal']]],
  encoder: [KIT, 'generic/rotary-encoder-ky-040', [['board.3V3', 'p.VCC'], ['p.GND', 'board.GND1'], ['board.GPIO25', 'p.CLK'], ['board.GPIO26', 'p.DT']]],
  ring: [KIT, 'generic/ws2812-ring-12-50mm', [['board.5V', 'p.5V'], ['p.GND', 'board.GND1'], ['board.GPIO13', 'p.DI']]],
  distance: [KIT, 'generic/hc-sr04', [['board.5V', 'p.VCC'], ['p.GND', 'board.GND1'], ['board.GPIO5', 'p.Trig'], ['p.Echo', 'board.GPIO19']]],
  oled: [KIT, 'generic/ssd1306-128x64-i2c', [['board.3V3', 'p.VCC'], ['p.GND', 'board.GND1'], ['board.GPIO21', 'p.SDA'], ['board.GPIO22', 'p.SCL']]],
  colours: [KIT, 'generic/st7789-ips-154', [['board.3V3', 'p.VCC'], ['p.GND', 'board.GND1'], ['board.GPIO18', 'p.SCL'], ['board.GPIO23', 'p.SDA'], ['board.GPIO17', 'p.RES'], ['board.GPIO16', 'p.DC'], ['board.GPIO5', 'p.CS'], ['board.GPIO4', 'p.BLK']]],
  round: [KIT, 'generic/gc9a01-round-128', [['board.3V3', 'p.VCC'], ['p.GND', 'board.GND1'], ['board.GPIO18', 'p.SCL'], ['board.GPIO23', 'p.SDA'], ['board.GPIO17', 'p.RES'], ['board.GPIO16', 'p.DC'], ['board.GPIO5', 'p.CS'], ['board.3V3', 'p.BLK']]],
  tall: [KIT, 'generic/ili9341-tft-22', [['board.3V3', 'p.VCC'], ['p.GND', 'board.GND1'], ['board.GPIO18', 'p.SCK'], ['board.GPIO23', 'p.MOSI'], ['board.GPIO17', 'p.RESET'], ['board.GPIO16', 'p.DC'], ['board.GPIO5', 'p.CS'], ['board.GPIO4', 'p.LED']]],
  pressure: [KIT, 'generic/bme280-module', [['board.3V3', 'p.VIN'], ['p.GND', 'board.GND1'], ['board.GPIO21', 'p.SDA'], ['board.GPIO22', 'p.SCL']]],
  buzzer: [KIT, 'generic/buzzer-passive', [['board.GPIO25', 'p.+'], ['p.-', 'board.GND1']]],
};
const deskOf = ([board, part, wires]: Desk): Place => desk(board, { p: part }, wires);
const trial = ([board, part, wires]: Desk, source: string): Trial => new Trial({ u: board, p: part }, wires.map((w) => w.map((end) => end.replace('board.', 'u:').replace('p.', 'p:')).join(' ')), source);

describe('behind @ in a program with app_main()', () => {
  for (const [name, d] of Object.entries(DESKS))
    it(`there is something to do for: ${name}`, () => {
      const place = deskOf(d);
      const { offers, choose } = list(main(name.startsWith('servo') ? '@servo|' : '@|'), place);
      const real = offers.filter((o) => !o.more && !/board/i.test(o.group!.en));
      expect(real.length).toBeGreaterThan(1);
      for (const o of real) {
        const out = choose(o);
        const source = out.replace('¦', '');
        expect(build(source, place.item).problem, `${o.label}\n${source}`).toBeUndefined();
        expect(mismatches(source, place).map((m) => m.text.en), o.label).toEqual([]);
      }
      // And it runs.
      for (const o of real.slice(0, 2)) expect(() => trial(d, choose(o).replace('¦', '')).run(0.5), `${o.label}\n${choose(o)}`).not.toThrow();
    });

  /** The program after the offer that says this. */
  const after = (d: Desk, text: string, says: RegExp): string => {
    const { offers, choose } = list(text, deskOf(d));
    const offer = offers.find((o) => says.test(o.detail!.en));
    if (!offer) throw new Error(offers.map((o) => `${o.label}: ${o.detail?.en}`).join('\n'));
    return choose(offer).replace('¦', '');
  };

  it('turns a servo, on a chip with MCPWM and on one without', () => {
    for (const d of [DESKS['servo']!, DESKS['servo on a C3']!]) {
      const made = after(d, main('@servo|', false), /turn to 90/);
      const t = trial(d, made).run(1);
      expect([...t.board.hands.values()]).toEqual([{ duty: expect.closeTo(0.075, 3) as number, hertz: 50 }]);
    }
  });

  it('counts a knob and shows a red box in the right colour', () => {
    const knob = DESKS['encoder']!;
    const t = trial(knob, after(knob, main('@|'), /how far it was turned/).replace('int count = knob_count();', 'printf("%d\\n", knob_count());')).run(0.3);
    expect(t.text.trim().endsWith('\n0')).toBe(true);
    t.sense('p', { notches: 1 }).run(0.3);
    expect(Math.abs(Number(t.text.trim().split('\n').at(-1)))).toBe(4);
    for (const d of [DESKS['colours']!, DESKS['round']!, DESKS['tall']!]) {
      const made = after(d, main('@|', false), /red box/);
      const shown = trial(d, made).run(0.5).screen('p')!;
      const at = (x: number, y: number) => [...shown.pixels.slice((y * shown.width + x) * 4, (y * shown.width + x) * 4 + 3)].map((v) => (v > 128 ? 1 : 0)).join('');
      expect([at(50, 40), at(100, 100)]).toEqual(['100', '000']);
    }
  });

  it('puts everything where C wants it, also from a task and from between two functions', () => {
    const d = DESKS['servo']!;
    const task = '#include "freertos/FreeRTOS.h"\n#include "freertos/task.h"\n\nstatic void work(void *arg)\n{\n    while (1) {\n        @servo|\n        vTaskDelay(10);\n    }\n}\n\nvoid app_main(void)\n{\n    xTaskCreate(work, "work", 4096, NULL, 5, NULL);\n}\n';
    const source = after(d, task, /turn to 90/);
    expect(build(source, deskOf(d).item).problem).toBeUndefined();
    expect(source).toMatch(/void app_main\(void\)\n\{\n {4}servo_start\(\);\n {4}xTaskCreate/);
    expect(source).toMatch(/while \(1\) \{\n {8}servo_turn\(90\);\n {8}vTaskDelay/);
    expect(trial(d, source).run(1).board.hands.get('GPIO18')).toEqual({ duty: 0.075, hertz: 50 });

    const between = 'void app_main(void)\n{\n  while (1) {\n    vTaskDelay(10);\n  }\n}\n\n@|\n'.replace('void app', '#include "freertos/FreeRTOS.h"\n#include "freertos/task.h"\n\nvoid app');
    const lamp = DESKS['lamp']!;
    const on = after(lamp, between, /^switch on$/);
    expect(on).toMatch(/gpio_set_direction\(LED_PIN, GPIO_MODE_OUTPUT\);\n {2}while \(1\) \{\n {4}gpio_set_level\(LED_PIN, 1\);/);
    expect(build(on, deskOf(lamp).item).problem).toBeUndefined();
  });

  it('writes nothing twice, and uses the names that are there', () => {
    const d = DESKS['lamp']!;
    const first = after(d, main('@|'), /^switch on$/);
    const again = after(d, first.replace('gpio_set_level(LED_PIN, 1);\n', 'gpio_set_level(LED_PIN, 1);\n        vTaskDelay(10);\n        @|\n'), /^switch off$/);
    expect(again.match(/#define/g)).toHaveLength(1);
    expect(again.match(/gpio_set_direction/g)).toHaveLength(1);
    expect(again.match(/driver\/gpio\.h/g)).toHaveLength(1);
    expect(again).toContain('gpio_set_level(LED_PIN, 0);');
  });
});

describe('the pins of a program for ESP-IDF', () => {
  const place = deskOf(DESKS['colours']!);
  const screen = (dc: string) => `#include "driver/spi_master.h"
#include "esp_lcd_panel_io.h"

void app_main(void)
{
    spi_bus_config_t buscfg = {
        .sclk_io_num = 18,
        .mosi_io_num = GPIO_NUM_23,
        .miso_io_num = -1,
        .quadwp_io_num = -1,
        .quadhd_io_num = -1,
    };
    ESP_ERROR_CHECK(spi_bus_initialize(SPI2_HOST, &buscfg, SPI_DMA_CH_AUTO));
    esp_lcd_panel_io_handle_t io = NULL;
    esp_lcd_panel_io_spi_config_t io_config = {
        .dc_gpio_num = ${dc},
        .cs_gpio_num = 5,
        .pclk_hz = 20 * 1000 * 1000,
        .lcd_cmd_bits = 8,
        .lcd_param_bits = 8,
        .trans_queue_depth = 10,
    };
    ESP_ERROR_CHECK(esp_lcd_new_panel_io_spi((esp_lcd_spi_bus_handle_t)SPI2_HOST, &io_config, &io));
}
`;

  it('have a label in the structs, and light up', () => {
    const source = screen('16');
    const all = labels(source, place).map((l) => `${source.slice(source.lastIndexOf('\n', l.at) + 1, l.at).trim()}: ${l.text.en}`);
    expect(all).toHaveLength(4);
    expect(all[0]).toMatch(/^\.sclk_io_num = 18: .*display.*SCL/i);
    expect(pinAt(source, source.indexOf('GPIO_NUM_23') + 3, place)).toContainEqual(['p', 'SDA']);
  });

  it('are put right when another wire is meant', () => {
    const source = screen('GPIO_NUM_19');
    const [wrong, ...more] = mismatches(source, place);
    expect(more).toEqual([]);
    expect(source.slice(wrong!.from, wrong!.to)).toBe('GPIO_NUM_19');
    expect(apply(source, wrong!.fixes![0]!.edit)).toContain('.dc_gpio_num = GPIO_NUM_16,');
    expect(mismatches(apply(source, wrong!.fixes![0]!.edit), place)).toEqual([]);
  });

  it('stand behind # with their own names', () => {
    const { offers, choose } = list(screen('#|'), place);
    expect(offers[0]!.detail!.en).toMatch(/display/i);
    expect(choose(offers[0]!)).toContain('.dc_gpio_num = GPIO_NUM_16¦,');
    const knob = list('#include "esp_adc/adc_oneshot.h"\n\nvoid app_main(void)\n{\n    adc_oneshot_unit_handle_t adc;\n    adc_oneshot_unit_init_cfg_t unit = {.unit_id = ADC_UNIT_1};\n    adc_oneshot_new_unit(&unit, &adc);\n    int value;\n    adc_oneshot_read(adc, #|, &value);\n}\n', deskOf(DESKS['knob']!));
    expect(knob.choose(knob.offers[0]!)).toContain('adc_oneshot_read(adc, ADC_CHANNEL_6¦, &value)');
  });

  it('are changed with the board', () => {
    const wrong = mismatches('#include "driver/gpio.h"\n\nvoid app_main(void)\n{\n    gpio_set_direction(GPIO_NUM_34, GPIO_MODE_OUTPUT);\n    gpio_set_level(GPIO_NUM_34, 1);\n}\n', place);
    expect(wrong.map((m) => m.text.en).join()).toMatch(/only listens/);
  });
});

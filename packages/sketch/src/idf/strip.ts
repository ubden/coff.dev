import { mode, takes } from '../core.ts';
import { shine, wheel } from '../libraries/lights-neopixel.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { ERRORS } from './mode.ts';

/** led_strip.h, the component espressif/led_strip for lights with a color of their own. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG } = ERRORS;

class Strip {
  readonly pin: number;
  readonly count: number;
  /** Places of red, green, blue and white in the bytes of one light. */
  readonly order: readonly number[];
  readonly each: number;
  readonly bytes: number[];
  constructor(pin: number, count: number, order: readonly number[], each: number) {
    [this.pin, this.count, this.order, this.each] = [pin, count, order, each];
    this.bytes = new Array<number>(count * each).fill(0);
  }
  set(m: Machine, n: number, ...colors: number[]): number {
    takes(m, 10, 2);
    if (n >= this.count) return m.world.note('strip index', `Şeritte ${this.count} ışık var, ilki 0: ${n} numaralı ışık yok.`, `The strip has ${this.count} lights and the first one is 0: there is no light ${n}.`), WRONG;
    colors.forEach((c, i) => i < this.each && (this.bytes[n * this.each + this.order[i]!] = c & 255));
    return OK;
  }
  show(m: Machine): number {
    shine(m, this.pin, this.bytes);
    m.time += this.bytes.length * 8 * 1.25 + 280;
    return OK;
  }
}
const stripOf = (m: Machine, h: unknown): Strip => {
  const s = h instanceof Ref ? (h.at[h.i] as unknown[])[0] : undefined;
  return s instanceof Strip ? s : m.stop('Işık şeridi daha yok: önce led_strip_new_rmt_device(…) yazılmalı.', 'The strip is not there yet: led_strip_new_rmt_device(…) has to come first.');
};
const make = (m: Machine, config: Ref, _how: unknown, to: Ref): number => {
  const [pin, count, , format] = config.at[config.i] as [number, number, number, number];
  if (!count || !m.world.chip.pins.has(pin)) return WRONG;
  // Without a format these lights want green first.
  const code = format || GRB;
  const order = [0, 2, 4, 6].map((shift) => (code >> shift) & 3);
  mode(m, pin, 'out');
  to.at[to.i] = new Ref([[new Strip(pin, count, order, code >> 8 === 4 ? 4 : 3)]], 0);
  return OK;
};
/** As one number: two bits for the place of each color, and how many there are. */
const format = (order: string): number => ['R', 'G', 'B', 'W'].reduce((sum, c, i) => sum | ((order.includes(c) ? order.indexOf(c) : 3) << (2 * i)), order.length << 8);
const GRB = format('GRB');

const FUNCTIONS: Functions = {
  'esp_err_t led_strip_new_rmt_device(const led_strip_config_t* config, const led_strip_rmt_config_t* how, led_strip_handle_t* to)': make,
  'esp_err_t led_strip_new_spi_device(const led_strip_config_t* config, const led_strip_spi_config_t* how, led_strip_handle_t* to)': make,
  'esp_err_t led_strip_set_pixel(led_strip_handle_t strip, uint32_t n, uint32_t red, uint32_t green, uint32_t blue)': (m: Machine, h: unknown, n: number, r: number, g: number, b: number) => stripOf(m, h).set(m, n, r, g, b, 0),
  'esp_err_t led_strip_set_pixel_rgbw(led_strip_handle_t strip, uint32_t n, uint32_t red, uint32_t green, uint32_t blue, uint32_t white)': (m: Machine, h: unknown, n: number, r: number, g: number, b: number, w: number) => (stripOf(m, h).each < 4 ? WRONG : stripOf(m, h).set(m, n, r, g, b, w)),
  'esp_err_t led_strip_set_pixel_hsv(led_strip_handle_t strip, uint32_t n, uint16_t hue, uint8_t saturation, uint8_t value)': (m: Machine, h: unknown, n: number, hue: number, s: number, v: number) => stripOf(m, h).set(m, n, ...wheel((hue % 360) / 360, s, v), 0),
  'esp_err_t led_strip_refresh(led_strip_handle_t strip)': (m: Machine, h: unknown) => stripOf(m, h).show(m),
  'esp_err_t led_strip_refresh_async(led_strip_handle_t strip)': (m: Machine, h: unknown) => stripOf(m, h).show(m),
  'esp_err_t led_strip_refresh_async_done(led_strip_handle_t strip)': () => OK,
  'esp_err_t led_strip_refresh_wait_async_done(led_strip_handle_t strip)': () => OK,
  // It also sends: the lights are dark at once.
  'esp_err_t led_strip_clear(led_strip_handle_t strip)': (m: Machine, h: unknown) => {
    const s = stripOf(m, h);
    s.bytes.fill(0);
    return s.show(m);
  },
  'esp_err_t led_strip_del(led_strip_handle_t strip)': () => OK,
};
export const STRIP: Library = {
  functions: FUNCTIONS,
  constants: {
    LED_MODEL_WS2812: 0, LED_MODEL_SK6812: 1, LED_MODEL_WS2811: 2, LED_MODEL_WS2816: 3, LED_MODEL_CUSTOM: 4,
    ...Object.fromEntries(['GRB', 'GRBW', 'RGB', 'RGBW'].flatMap((o) => [[`LED_STRIP_COLOR_COMPONENT_FMT_${o}`, format(o)], [`LED_PIXEL_FORMAT_${o}`, format(o)]])),
    RMT_CLK_SRC_DEFAULT: 4, SPI_CLK_SRC_DEFAULT: 4, SPI2_HOST: 1, SPI3_HOST: 2,
  },
  code: `struct led_strip_t { int id; }; typedef led_strip_t *led_strip_handle_t; typedef int led_model_t; typedef int led_color_component_format_t; typedef int led_pixel_format_t;
struct led_strip_timings_t { uint32_t t0h_ns; uint32_t t1h_ns; uint32_t t0l_ns; uint32_t t1l_ns; uint32_t reset_us; };
struct led_strip_flags_ { uint32_t invert_out; }; struct led_strip_dma_ { uint32_t with_dma; };
struct led_strip_config_t { int strip_gpio_num; uint32_t max_leds; led_model_t led_model; led_color_component_format_t color_component_format; led_strip_timings_t timings; led_strip_flags_ flags; };
struct led_strip_rmt_config_t { int clk_src; uint32_t resolution_hz; size_t mem_block_symbols; led_strip_dma_ flags; };
struct led_strip_spi_config_t { int clk_src; int spi_bus; led_strip_dma_ flags; };`,
  aliases: { led_strip_config_t: { led_pixel_format: 'color_component_format' } },
  needs: ['esp_err.h', 'driver/gpio.h'],
};

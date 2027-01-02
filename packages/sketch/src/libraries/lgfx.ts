import { takes } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import type { Struct, Type } from '../types.ts';
import { FONT_CODE } from './gfx-fonts.ts';
import { listedColors, Picture, Screen } from './lgfx-display.ts';
import { FACES_BY_NAME } from './lgfx-fonts.ts';
import { moreClasses, moreMethods } from './lgfx-more.ts';
import { CHIPS, type Plan } from './lgfx-plan.ts';
import { Sheet, sheetMethods } from './lgfx-sheet.ts';
import { put, TOUCH_CODE, type TouchPlan } from './lgfx-touch.ts';
import { color565 } from './tft-color.ts';

// LovyanGFX and M5GFX: two names for the same library. M5GFX knows the boards of M5Stack, and with LovyanGFX a program
// describes its display in a class LGFX.

/** How a program describes a display. The names and the numbers at the start are those of the library (Panel_Device.hpp, Bus_SPI.hpp, Bus_Parallel8.hpp, Light_PWM.hpp). */
const CODE = `${FONT_CODE}
namespace lgfx {
  struct Bus_SPI {
    struct config_t {
      uint32_t freq_write = 16000000; uint32_t freq_read = 8000000;
      int16_t pin_sclk = -1; int16_t pin_miso = -1; int16_t pin_mosi = -1; int16_t pin_dc = -1;
      uint8_t spi_mode = 0; bool spi_3wire = true; bool use_lock = true; int dma_channel = 0; int spi_host = 2;
    };
    config_t _cfg;
    config_t config() { return _cfg; }
    void config(config_t c) { _cfg = c; }
  };
  struct Bus_Parallel8 {
    struct config_t {
      int port = 0; uint32_t freq_write = 16000000; uint32_t freq_read = 8000000;
      int16_t pin_wr = -1; int16_t pin_rd = -1; int16_t pin_rs = -1;
      int16_t pin_d0 = -1; int16_t pin_d1 = -1; int16_t pin_d2 = -1; int16_t pin_d3 = -1;
      int16_t pin_d4 = -1; int16_t pin_d5 = -1; int16_t pin_d6 = -1; int16_t pin_d7 = -1;
    };
    config_t _cfg;
    config_t config() { return _cfg; }
    void config(config_t c) { _cfg = c; }
  };
  struct Light_PWM {
    struct config_t { uint32_t freq = 1200; int16_t pin_bl = -1; uint8_t offset = 0; uint8_t pwm_channel = 7; bool invert = false; };
    config_t _cfg;
    config_t config() { return _cfg; }
    void config(config_t c) { _cfg = c; }
  };${TOUCH_CODE}
  struct Panel_Device {
    struct config_t {
      int16_t pin_cs = -1; int16_t pin_rst = -1; int16_t pin_busy = -1;
      uint16_t memory_width = 240; uint16_t memory_height = 240; uint16_t panel_width = 240; uint16_t panel_height = 240;
      uint16_t offset_x = 0; uint16_t offset_y = 0; uint8_t offset_rotation = 0;
      uint8_t dummy_read_pixel = 8; uint8_t dummy_read_bits = 1; uint16_t end_read_delay_us = 0;
      bool readable = true; bool invert = false; bool rgb_order = false; bool dlen_16bit = false; bool bus_shared = true;
    };
    config_t _cfg;
    Bus_SPI *_spi = nullptr;
    Bus_Parallel8 *_eight = nullptr;
    Light_PWM *_lamp = nullptr;
    ITouch *_touch = nullptr;
    config_t config() { return _cfg; }
    void config(config_t c) { _cfg = c; }
    void setBus(Bus_SPI *b) { _spi = b; _eight = nullptr; }
    void setBus(Bus_Parallel8 *b) { _eight = b; _spi = nullptr; }
    void bus(Bus_SPI *b) { setBus(b); }
    void bus(Bus_Parallel8 *b) { setBus(b); }
    void setLight(Light_PWM *l) { _lamp = l; }
    void light(Light_PWM *l) { _lamp = l; }
    void setTouch(ITouch *t) { _touch = t; }
    void touch(ITouch *t) { _touch = t; }
  };
${[['ST7735', 132, 162], ['ST7735S', 132, 162], ['ST7789', 240, 320], ['ILI9341', 240, 320], ['ILI9342', 320, 240], ['ILI9488', 320, 480], ['GC9A01', 240, 240], ['GC9107', 128, 160]]
  .map(([name, w, h]) => `  struct Panel_${name} : public Panel_Device { Panel_${name}() { _cfg.panel_width = _cfg.memory_width = ${w}; _cfg.panel_height = _cfg.memory_height = ${h}; } };`)
  .join('\n')}
  typedef GFXfont GFXfont;
  typedef LovyanGFX LovyanGFX;
  typedef LGFX_Device LGFX_Device;
  typedef LGFX_Sprite LGFX_Sprite;
  typedef IFont IFont;
  typedef TextStyle TextStyle;
  typedef LGFX_Button LGFX_Button;
  enum fill_style_t { HLINEAR = 0, VLINEAR = 1, RADIAL = 2, horizontal_linear = 0, vertical_linear = 1, radial_center = 2 };
  namespace v1 { typedef LovyanGFX LovyanGFX; typedef LGFX_Device LGFX_Device; typedef LGFX_Sprite LGFX_Sprite; typedef IFont IFont; }
  enum textdatum_t { top_left = 0, top_center = 1, top_right = 2, middle_left = 4, middle_center = 5, middle_right = 6, bottom_left = 8, bottom_center = 9, bottom_right = 10, baseline_left = 16, baseline_center = 17, baseline_right = 18 };
}
typedef lgfx::textdatum_t textdatum_t;`;

/** A struct as an object with names, and the pointers in it that lead somewhere. */
function named(type: Type, value: unknown): Record<string, unknown> {
  const fields = type.k === 'struct' ? type.fields : [];
  return Object.fromEntries(fields.flatMap((f, i) => {
    const v = (value as unknown[])[i];
    if (f.type.k === 'struct') return [[f.name, named(f.type, v)]];
    if (f.type.k === 'ptr' && f.type.to.k === 'struct') return v instanceof Ref ? [[f.name, named(f.type.to, v.at[v.i])]] : [];
    return [[f.name, v]];
  }));
}

/** What a panel of the program says, with its bus and its light. */
function planOf(m: Machine, type: Struct, panel: unknown): Plan | undefined {
  const chip = type.name.replace(/^.*Panel_/, '').replace(/S$/, '').toLowerCase();
  const all = named(type, panel) as Record<string, Record<string, Record<string, number>> | undefined>;
  const cfg = all['_cfg'] as unknown as Record<string, number>;
  const bus = all['_spi']?.['_cfg'] ?? all['_eight']?.['_cfg'];
  if (!CHIPS[chip]) return void m.world.note('lgfx chip', `Bu ekran çipi (${type.name}) burada yok.`, `This display chip (${type.name}) is not here.`);
  if (!bus) return void m.world.note('lgfx bus', 'Ekranın hangi kablolarla bağlı olduğu yazılmamış: LGFX sınıfının içinde _panel_instance.setBus(&_bus_instance); eksik.', 'The program does not say over which wires the display is connected: _panel_instance.setBus(&_bus_instance); is missing in the class LGFX.');
  const lamp = all['_lamp']?.['_cfg'];
  const n = (from: Record<string, number>, key: string): number => Number(from[key] ?? -1);
  const hand = all['_touch']?.['_cfg'];
  // On the bus of the display the program may leave out its pins.
  const wire = (key: string): number => (hand && n(hand, key) >= 0 ? n(hand, key) : n(bus, key));
  const touch: TouchPlan | undefined = hand && {
    known: !!all['_touch']!['_known'],
    spi: { sck: wire('pin_sclk'), mosi: wire('pin_mosi'), miso: wire('pin_miso') },
    cs: n(hand, 'pin_cs'),
    irq: n(hand, 'pin_int'),
    hertz: Math.max(1, Math.min(2.5e6, n(hand, 'freq'))),
    x: [n(hand, 'x_min'), n(hand, 'x_max')],
    y: [n(hand, 'y_min'), n(hand, 'y_max')],
    turned: n(hand, 'offset_rotation') & 7,
  };
  const pins = { cs: n(cfg, 'pin_cs'), dc: n(bus, all['_spi'] ? 'pin_dc' : 'pin_rs'), rst: n(cfg, 'pin_rst') };
  return {
    chip,
    memory: [n(cfg, 'memory_width'), n(cfg, 'memory_height')],
    glass: [n(cfg, 'panel_width'), n(cfg, 'panel_height')],
    offset: [n(cfg, 'offset_x'), n(cfg, 'offset_y')],
    turned: n(cfg, 'offset_rotation') & 7,
    invert: !!cfg['invert'],
    rgb: !!cfg['rgb_order'],
    pins,
    hertz: Math.max(1, Math.min(80e6, n(bus, 'freq_write'))),
    ...(all['_spi']
      ? { spi: { sck: n(bus, 'pin_sclk'), mosi: n(bus, 'pin_mosi'), miso: n(bus, 'pin_miso') } }
      : { eight: { ...pins, wr: n(bus, 'pin_wr'), rd: n(bus, 'pin_rd'), data: Array.from({ length: 8 }, (_, i) => n(bus, `pin_d${i}`)) } }),
    ...(touch && { touch }),
    ...(lamp && { light: { pin: n(lamp, 'pin_bl'), hertz: n(lamp, 'freq'), invert: !!lamp['invert'], least: n(lamp, 'offset') } }),
  };
}

const panel = (m: Machine, s: Screen, value: unknown, type: Type): void => {
  const to = type.k === 'ptr' ? type.to : undefined;
  if (to?.k !== 'struct' || !/Panel_/.test(to.name) || !(value instanceof Ref)) return m.stop('setPanel burada bir ekran nesnesinin adresini ister, örneğin setPanel(&_panel_instance);', 'setPanel needs the address of a display object here, such as setPanel(&_panel_instance);');
  s.said = (now) => planOf(now, to, value.at[value.i]);
};

const order = (m: Machine, s: Screen, command: number): void => void s.ready(m)?.order(m, command);
const begin = (m: Machine, s: Screen): number => s.begin(m);

/** Functions of a display. `M5GFX` has the same. */
export const screenMethods: Functions = {
  ...sheetMethods,
  ...moreMethods,
  'bool init()': begin,
  'bool begin()': begin,
  'bool init_without_reset(bool clear = false)': begin,
  'void setPanel(any panel)': panel,
  'void panel(any panel)': panel,
  'void setRotation(uint8_t rotation)': (m: Machine, s: Screen, r: number) => s.turn(m, r),
  'void setBrightness(uint8_t brightness)': (m: Machine, s: Screen, b: number) => s.shine(m, b),
  'uint8_t getBrightness()': (_m: Machine, s: Screen) => s.bright,
  'void invertDisplay(bool on)': (m: Machine, s: Screen, on: number) => s.flip(m, !!on),
  'bool getInvert()': (_m: Machine, s: Screen) => Number(s.upside),
  'void sleep()': (m: Machine, s: Screen) => {
    order(m, s, 0x10);
    const { bright } = s;
    s.shine(m, 0);
    s.bright = bright;
  },
  'void wakeup()': (m: Machine, s: Screen) => {
    order(m, s, 0x11);
    s.shine(m, s.bright);
  },
  // The power saving of the chip only takes away some colors, and that little is left out.
  'void powerSave(bool on)': (m: Machine) => takes(m, 1),
  'void powerSaveOn()': (m: Machine) => takes(m, 1),
  'void powerSaveOff()': (m: Machine) => takes(m, 1),
  'void setColorDepth(uint8_t bits)': (_m: Machine, s: Screen, bits: number) => void (s.depth = bits > 16 ? 24 : 16),
  'uint8_t getColorDepth()': (_m: Machine, s: Screen) => s.depth,
  'bool isEPD()': () => 0,
  'void setEpdMode(int mode)': () => undefined,
  'bool isReadable()': (_m: Machine, s: Screen) => Number(!!s.cable),
  'int getBoard()': (_m: Machine, s: Screen) => s.here?.board ?? 0,
  'void setAddrWindow(int32_t x, int32_t y, int32_t w, int32_t h)': (m: Machine, s: Screen, x: number, y: number, w: number, h: number) => s.window(m, x, y, w, h),
  'void setWindow(int32_t x0, int32_t y0, int32_t x1, int32_t y1)': (m: Machine, s: Screen, a: number, b: number, c: number, d: number) => s.window(m, a, b, c - a + 1, d - b + 1),
  ...Object.fromEntries(
    ['pushBlock', 'writeColor', 'pushColor'].flatMap((name) => [
      [`void ${name}(any color, uint32_t count)`, (m: Machine, s: Screen, c: unknown, t: Type, n: number) => s.ready(m)?.flood(m, s.shade(c, t), n)],
      ...(name === 'pushBlock' ? [] : [[`void ${name}(any color)`, (m: Machine, s: Screen, c: unknown, t: Type) => s.ready(m)?.flood(m, s.shade(c, t), 1)] as const]),
    ]),
  ),
  ...Object.fromEntries(
    ['pushPixels', 'writePixels', 'pushColors', 'pushPixelsDMA', 'writePixelsDMA'].map((name) => [
      `void ${name}(any colors, int32_t count, bool swap = false)`,
      (m: Machine, s: Screen, r: unknown, t: Type, n: number, swap: number) => {
        if (!(r instanceof Ref)) return;
        const list = Uint16Array.from(listedColors(r, t, n));
        s.ready(m)?.pour(m, swap || s.swaps ? list : list.map((c) => (c >> 8) | (c << 8)), n);
      },
    ]),
  ),
  'uint8_t getTouch(any x, any y)': (m: Machine, s: Screen, x: unknown, t: Type, y: unknown) => touched(m, s, x, t, y, true),
  'uint8_t getTouch(any point)': (m: Machine, s: Screen, x: unknown, t: Type) => touched(m, s, x, t, undefined, true),
  'uint8_t getTouchRaw(any x, any y)': (m: Machine, s: Screen, x: unknown, t: Type, y: unknown) => touched(m, s, x, t, y, false),
  'uint8_t getTouchRaw(any point)': (m: Machine, s: Screen, x: unknown, t: Type) => touched(m, s, x, t, undefined, false),
  'void calibrateTouch(uint16_t* numbers, any color, any back, uint8_t size = 10)': (m: Machine) => place(m),
  'void setTouchCalibrate(uint16_t* numbers)': (m: Machine) => place(m),
};
const place = (m: Machine): void => m.world.note('lgfx place', 'Dokunma ayarı (calibrateTouch, setTouchCalibrate) burada yok. Kenarların sayılarını LGFX sınıfındaki Touch_XPT2046 ayarına yaz: cfg.x_min, cfg.x_max, cfg.y_min ve cfg.y_max.', 'Setting up the touch panel (calibrateTouch, setTouchCalibrate) is not here. Write the numbers of the edges into the settings of Touch_XPT2046 in the class LGFX: cfg.x_min, cfg.x_max, cfg.y_min and cfg.y_max.');
/** Where the finger is, in two numbers or in one `touch_point_t`. */
function touched(m: Machine, s: Screen, x: unknown, type: Type, y: unknown, dots: boolean): number {
  const at = s.touch(m, dots);
  if (!at) return 0;
  if (type.k === 'ptr' && type.to.k === 'struct' && x instanceof Ref) x.at[x.i] = [at[0], at[1], at[2], 0];
  else [put(x, at[0]), put(y, at[1])];
  return 1;
}

type Put = (m: Machine, s: Picture, to: Sheet | undefined, values: number[], clear?: number) => void;
/** The same function in up to four ways: to the display or into another picture, with a color that stays away or without. */
const ways = (ret: string, name: string, list: string, put: Put): Functions => {
  const count = list.split(',').length;
  const clear = (s: Picture, v: unknown[]): number => s.shade(v[0], v[1] as Type);
  return {
    [`${ret} ${name}(${list})`]: (m: Machine, s: Picture, ...v: number[]) => put(m, s, undefined, v),
    [`${ret} ${name}(${list}, any clear)`]: (m: Machine, s: Picture, ...v: unknown[]) => put(m, s, undefined, v.slice(0, count) as number[], clear(s, v.slice(count))),
    [`${ret} ${name}(LovyanGFX to, ${list})`]: (m: Machine, s: Picture, to: Sheet, ...v: number[]) => put(m, s, to, v),
    [`${ret} ${name}(LovyanGFX to, ${list}, any clear)`]: (m: Machine, s: Picture, to: Sheet, ...v: unknown[]) => put(m, s, to, v.slice(0, count) as number[], clear(s, v.slice(count))),
  };
};

const pictureMethods: Functions = {
  ...sheetMethods,
  ...moreMethods,
  'void setRotation(uint8_t rotation)': (_m: Machine, s: Picture, r: number) => {
    s.rotation = r & 7;
    s.spot = [s.width >> 1, s.height >> 1];
    s.clip = undefined;
  },
  'void* createSprite(int32_t w, int32_t h)': (m: Machine, s: Picture, w: number, h: number) => s.create(m, w, h),
  'void deleteSprite()': (_m: Machine, s: Picture) => s.remove(),
  'void* setColorDepth(uint8_t bits)': (m: Machine, s: Picture, bits: number) => s.depth(m, bits),
  'uint8_t getColorDepth()': (_m: Machine, s: Picture) => s.bits,
  'void setPsram(bool on)': (m: Machine) => takes(m, 1),
  'bool createPalette()': (_m: Machine, s: Picture) => Number(s.gray()),
  'bool createPalette(const uint16_t* colors, uint32_t count)': (_m: Machine, s: Picture, r: Ref, n: number) => {
    if (!s.gray()) return 0;
    for (let i = 0; i < Math.min(n, s.palette!.length); i++) s.palette![i] = Number(r.at[r.i + i] ?? 0);
    return 1;
  },
  'void deletePalette()': (_m: Machine, s: Picture) => void (s.palette = undefined),
  'void setPaletteColor(size_t number, any color)': (_m: Machine, s: Picture, i: number, c: unknown, t: Type) => {
    const { palette } = s;
    s.palette = undefined;
    if (palette && i < palette.length) palette[i] = s.shade(c, t);
    s.palette = palette;
  },
  'void setPaletteColor(size_t number, uint8_t r, uint8_t g, uint8_t b)': (_m: Machine, s: Picture, i: number, r: number, g: number, b: number) => void (s.palette && i < s.palette.length && (s.palette[i] = color565(r, g, b))),
  'void setPaletteGrayscale()': (_m: Machine, s: Picture) => void (s.palette && s.gray()),
  'void setBitmapColor(uint16_t color, uint16_t back)': (_m: Machine, s: Picture, c: number, b: number) => void (s.palette && ([s.palette[0], s.palette[1]] = [b, c])),
  'void fillSprite(any color)': (m: Machine, s: Picture, c: unknown, t: Type) => s.draw(m, () => s.rect(0, 0, s.width, s.height, s.shade(c, t))),
  ...ways('void', 'pushSprite', 'int32_t x, int32_t y', (m, s, to, [x, y], clear) => s.push(m, to, x!, y!, clear)),
  ...Object.fromEntries(
    // With soft edges or without: the dots are the same size here, so both look alike.
    ['', 'WithAA'].flatMap((more) =>
      Object.entries({
        ...ways('void', `pushRotated${more}`, 'float angle', (m, s, to, [angle], clear) => s.turned(m, to, undefined, angle!, 1, 1, clear)),
        ...ways('void', `pushRotateZoom${more}`, 'float angle, float zx, float zy', (m, s, to, [angle, zx, zy], clear) => s.turned(m, to, undefined, angle!, zx!, zy!, clear)),
        ...ways('void', `pushRotateZoom${more}`, 'float x, float y, float angle, float zx, float zy', (m, s, to, [x, y, angle, zx, zy], clear) => s.turned(m, to, [x!, y!], angle!, zx!, zy!, clear)),
      }),
    ),
  ),
};

/** Names of colors, with the numbers of 16 bits that the library gives them (misc/enum.hpp). */
export const COLORS: Record<string, number> = { BLACK: 0x0000, NAVY: 0x000f, DARKGREEN: 0x03e0, DARKCYAN: 0x03ef, MAROON: 0x7800, PURPLE: 0x780f, OLIVE: 0x7be0, LIGHTGREY: 0xd69a, LIGHTGRAY: 0xd69a, DARKGREY: 0x7bef, DARKGRAY: 0x7bef, BLUE: 0x001f, GREEN: 0x07e0, CYAN: 0x07ff, RED: 0xf800, MAGENTA: 0xf81f, YELLOW: 0xffe0, WHITE: 0xffff, ORANGE: 0xfda0, GREENYELLOW: 0xb7e0, PINK: 0xfe19, BROWN: 0x9a60, GOLD: 0xfea0, SILVER: 0xc618, SKYBLUE: 0x867d, VIOLET: 0x915c, TRANSPARENT: 0x0120 };
const PLACES = { TL_DATUM: 0, TC_DATUM: 1, TR_DATUM: 2, ML_DATUM: 4, CL_DATUM: 4, MC_DATUM: 5, CC_DATUM: 5, MR_DATUM: 6, CR_DATUM: 6, BL_DATUM: 8, BC_DATUM: 9, BR_DATUM: 10, L_BASELINE: 16, C_BASELINE: 17, R_BASELINE: 18 };
const DATUMS = { top_left: 0, top_center: 1, top_centre: 1, top_right: 2, middle_left: 4, middle_center: 5, middle_centre: 5, middle_right: 6, bottom_left: 8, bottom_center: 9, bottom_centre: 9, bottom_right: 10, baseline_left: 16, baseline_center: 17, baseline_right: 18 };

const into = (_m: Machine, to: Sheet): Picture => new Picture(to);
const LOVYAN: Library = {
  classes: {
    LovyanGFX: { make: {}, methods: { ...sheetMethods, ...moreMethods } },
    LGFX_Device: { make: { '()': () => new Screen() }, methods: screenMethods, is: ['LovyanGFX'], base: true },
    LGFX_Sprite: { make: { '()': () => new Picture(), '(LovyanGFX to)': into }, methods: pictureMethods, is: ['LovyanGFX'], base: true },
    IFont: { make: {}, methods: {} },
    ...moreClasses,
  },
  constants: {
    ...Object.fromEntries(Object.entries(COLORS).map(([k, v]) => [`TFT_${k}`, v])),
    ...PLACES,
    ...DATUMS,
    VSPI_HOST: 2,
    HSPI_HOST: 1,
    SPI2_HOST: 1,
    SPI3_HOST: 2,
    SPI_DMA_CH_AUTO: 3,
  },
  objects: Object.fromEntries(Object.entries(FACES_BY_NAME).flatMap(([name, face]) => [name, `fonts::${name}`].map((n) => [n, ['IFont', face] as [string, () => unknown]]))),
  code: CODE,
  functions: {
    'uint16_t lgfx::color565(uint8_t r, uint8_t g, uint8_t b)': (_m: Machine, r: number, g: number, b: number) => color565(r, g, b),
    'uint32_t lgfx::color888(uint8_t r, uint8_t g, uint8_t b)': (_m: Machine, r: number, g: number, b: number) => r * 65536 + g * 256 + b,
  },
  instead: { avr: 'Adafruit_ILI9341.h', other: 'TFT_eSPI.h' },
  // The real library runs on an RP2040 too, with other names for its bus.
  lacks: (macros) =>
    macros['ARDUINO_ARCH_RP2040'] ? { tr: 'LovyanGFX burada yalnız ESP32 taşıyan kartlarda çalışır. Gerçek kütüphane RP2040 kartlarında da vardır. Burada TFT_eSPI.h ya da Arduino_GFX_Library.h kullan.', en: 'LovyanGFX works here only on boards with an ESP32. The real library also runs on boards with an RP2040. Use TFT_eSPI.h or Arduino_GFX_Library.h here.' } : undefined,
};

/** The libraries of M5Stack are for its own boards, which all carry an ESP32. */
export const m5Only = (name: string): NonNullable<Library['lacks']> => (macros) =>
  macros['ESP32'] ? undefined : { tr: `"${name}" ESP32 taşıyan M5Stack kartları içindir, bu kartta çalışmaz. Bir M5Stack kartı seç ya da bağladığın ekranın kendi kütüphanesini kullan.`, en: `"${name}" is for the boards of M5Stack with an ESP32 and does not work on this board. Choose a board of M5Stack, or use the library of the display that you connected.` };

/** M5GFX: the display finds out by itself on which board of M5Stack it is. */
export const M5GFX: Library = {
  ...LOVYAN,
  lacks: m5Only('M5GFX.h'),
  classes: { ...LOVYAN.classes, M5GFX: { make: { '()': () => new Screen(false) }, methods: screenMethods, is: ['LGFX_Device', 'LovyanGFX'], base: true } },
  constants: { ...LOVYAN.constants, ...COLORS, ...Object.fromEntries(Object.entries(COLORS).map(([k, v]) => [`ILI9341_${k}`, v])) },
  code: `${CODE}\ntypedef LGFX_Sprite M5Canvas;\nnamespace m5gfx { typedef M5GFX M5GFX; typedef LGFX_Sprite M5Canvas; typedef LovyanGFX LovyanGFX; }`,
};

export const LGFX: Record<string, Library> = {
  'LovyanGFX.hpp': LOVYAN,
  'LGFX_AUTODETECT.hpp': { ...LOVYAN, code: 'typedef LGFX_Device LGFX;', needs: ['LovyanGFX.hpp'], classes: {}, constants: {}, objects: {}, functions: {} },
  'M5GFX.h': M5GFX,
};

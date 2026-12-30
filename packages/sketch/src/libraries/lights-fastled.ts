import { mode, takes } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { shine } from './lights-neopixel.ts';

/** Red, green, blue. This is also how a CRGB of the program looks here. */
type Color = [r: number, g: number, b: number];

const byte = (v: number): number => Math.max(0, Math.min(255, Math.round(v)));
const pack = ([r, g, b]: Color): number => r * 65536 + g * 256 + b;
/** A part of a value: 255 leaves it as it is. */
const part = (v: number, of: number): number => (v * (of + 1)) >> 8;
/** The same, but what was not dark does not go dark. */
const kept = (v: number, of: number): number => ((v * of) >> 8) + (v && of ? 1 : 0);

/** Eight colors around the wheel, 32 steps apart. Yellow gets more room here than on a plain wheel, because the eye sees so little of it. */
const RAINBOW: readonly Color[] = [[255, 0, 0], [171, 85, 0], [171, 170, 0], [0, 255, 0], [0, 171, 85], [0, 0, 255], [85, 0, 171], [170, 0, 85]];
function hsv(hue: number, saturation: number, value: number): Color {
  const [a, b] = [RAINBOW[hue >> 5]!, RAINBOW[((hue >> 5) + 1) % 8]!];
  const way = (hue & 31) / 32;
  // Saturation and brightness follow the eye, so half the number is about a quarter of the light.
  const white = ((255 - saturation) / 255) ** 2;
  const light = (value / 255) ** 2;
  return a.map((v, i) => byte(((v + (b[i]! - v) * way) * (1 - white) + 255 * white) * light)) as Color;
}

interface Strip {
  pin: number;
  /** Which color comes first, second and third, a digit each. */
  order: number;
  leds: Ref;
  count: number;
  correction: number;
  temperature: number;
}

/** What the library keeps between two calls. */
class Show {
  strips: Strip[] = [];
  bright = 255;
  /** Milliwatts that the lights may take. */
  power = Infinity;
  /** Microseconds between two pictures. 400 a second is the most that the lights show well. */
  pause = 2500;
  started = -Infinity;
  /** Microsecond at which the last byte was out. */
  done = -Infinity;
  seed = 1;
  /** When each EVERY_N… of the program was due the last time, by its place in the program. */
  due = new Map<number, number>();
}
const shows = new WeakMap<Machine, Show>();
const the = (m: Machine): Show => shows.get(m) ?? shows.set(m, new Show()).get(m)!;

/** The colors in a list of the program. */
function colors(m: Machine, leds: Ref, count: number): Color[] {
  const room = leds.at.length - leds.i;
  if (count > room) m.stop(`Listede ${room} ışık için yer var, ${count} ışık istendi.`, `The list has room for ${room} lights, but ${count} were asked for.`);
  return leds.at.slice(leds.i, leds.i + Math.max(0, count)) as Color[];
}
/** Changes the colors in a list of the program. */
function each(m: Machine, leds: Ref, count: number, f: (c: Color, i: number) => readonly number[]): void {
  for (const [i, c] of colors(m, leds, count).entries()) [c[0], c[1], c[2]] = f(c, i) as Color;
  takes(m, count * 3);
}
const scaled = (m: Machine, leds: Ref, count: number, to: number): void => each(m, leds, count, (c) => c.map((v) => part(v, to)));

function add(m: Machine, chip: number, pin: number, order: number, leds: Ref, from: number, count: number): Strip {
  const s = the(m);
  mode(m, pin, 'out');
  const strip: Strip = { pin, order: chip === NEOPIXEL ? ORDERS.GRB : order, leds: new Ref(leds.at, leds.i + from), count, correction: 0xffffff, temperature: 0xffffff };
  s.strips = [...s.strips.filter((x) => x.pin !== pin), strip];
  return strip;
}

function show(m: Machine, bright = the(m).bright): void {
  const s = the(m);
  if (!s.strips.length) return m.world.note('fastled leds', 'Işıklar yanmıyor, çünkü setup içinde FastLED.addLeds<…>(…) yok.', 'The lights stay dark because FastLED.addLeds<…>(…) is missing in setup.');
  m.time = Math.max(m.time, s.started + s.pause, s.done + 300);
  s.started = m.time;
  const lists = s.strips.map((strip) => colors(m, strip.leds, strip.count));
  // How much the lights would take at full brightness, with the numbers the library reckons with.
  const need = 125 + lists.flat().reduce((sum, [r, g, b]) => sum + 5 + (r * 80 + g * 55 + b * 75) / 256, 0);
  const level = Math.min(bright, Math.floor((s.power / need) * 256));
  for (const [i, strip] of s.strips.entries()) {
    const scale = [16, 8, 0].map((shift) => Math.round((level * ((strip.correction >> shift) & 255) * ((strip.temperature >> shift) & 255)) / 65025));
    const order = [6, 3, 0].map((shift) => (strip.order >> shift) & 7);
    const bytes = lists[i]!.flatMap((c) => order.map((k) => part(c[k]!, scale[k]!)));
    const there = shine(m, strip.pin, bytes);
    if (there && strip.order !== ORDERS.GRB && lists[i]!.some(([r, g, b]) => r !== g || g !== b)) m.world.note('fastled order', 'Renkler karışıyor, çünkü bu ışıklar önce yeşili bekler. addLeds içinde sıra olarak GRB yaz.', 'The colors are mixed up because these lights expect green first. Write GRB as the order in addLeds.');
    m.time += bytes.length * 10;
  }
  s.done = m.time;
}

/** A random number below `end`. */
const random = (m: Machine, end: number): number => {
  const s = the(m);
  s.seed = (s.seed * 25173 + 13849) & 0xffff;
  return Math.floor((s.seed * end) / 65536);
};
/** Where a wave with so many beats a minute is, from 0 to 1. Above 255 the number counts 256 for one beat. */
const beat = (m: Machine, speed: number, since = 0): number => (((Math.floor(m.time / 1000) - since) * (speed < 256 ? speed : speed / 256)) / 60000) % 1;
const between = (low: number, high: number, turn: number): number => Math.round(low + ((high - low) * (1 + Math.sin(turn * 2 * Math.PI))) / 2);
const sine8 = (x: number): number => Math.round(128 + 127 * Math.sin((x / 128) * Math.PI));
const triangle = (x: number): number => (x < 128 ? x : 255 - x) * 2;
const square = (x: number): number => byte(x < 128 ? (2 * x * x) / 255 : 255 - (2 * (255 - x) ** 2) / 255);
const cubic = (x: number): number => byte(255 * (3 * (x / 255) ** 2 - 2 * (x / 255) ** 3));
const mixed = (a: Color, b: Color, amount: number): Color => a.map((v, i) => Math.round(v + ((b[i]! - v) * amount) / 255)) as Color;

/** Colors from one to the next, spread over the list. */
function spread(m: Machine, leds: Ref, count: number, ...stops: Color[]): void {
  const sides = stops.length - 1;
  each(m, leds, count, (_, i) => {
    const at = count < 2 ? 0 : (i / (count - 1)) * sides;
    const side = Math.min(sides - 1, Math.floor(at));
    return mixed(stops[side]!, stops[side + 1]!, (at - side) * 255);
  });
}

const quick = (f: (...values: number[]) => number) => (m: Machine, ...values: number[]) => (takes(m, 1), f(...values));
const MATHS: Functions = {
  'uint8_t scale8(uint8_t value, uint8_t scale)': quick(part),
  'uint8_t scale8_video(uint8_t value, uint8_t scale)': quick(kept),
  'uint8_t qadd8(uint8_t a, uint8_t b)': quick((a, b) => Math.min(255, a + b)),
  'uint8_t qsub8(uint8_t a, uint8_t b)': quick((a, b) => Math.max(0, a - b)),
  'uint8_t lerp8by8(uint8_t a, uint8_t b, uint8_t amount)': quick((a, b, amount) => Math.round(a + ((b - a) * amount) / 255)),
  'uint8_t map8(uint8_t value, uint8_t low, uint8_t high)': quick((value, low, high) => low + part(value, high - low)),
  'uint8_t dim8_raw(uint8_t x)': quick((x) => part(x, x)),
  'uint8_t dim8_video(uint8_t x)': quick((x) => kept(x, x)),
  'uint8_t brighten8_raw(uint8_t x)': quick((x) => 255 - part(255 - x, 255 - x)),
  'uint8_t sin8(uint8_t x)': quick(sine8),
  'uint8_t cos8(uint8_t x)': quick((x) => sine8(x + 64)),
  'int16_t sin16(uint16_t x)': quick((x) => Math.round(32767 * Math.sin((x / 32768) * Math.PI))),
  'int16_t cos16(uint16_t x)': quick((x) => Math.round(32767 * Math.cos((x / 32768) * Math.PI))),
  'uint8_t triwave8(uint8_t x)': quick(triangle),
  'uint8_t quadwave8(uint8_t x)': quick((x) => square(triangle(x))),
  'uint8_t cubicwave8(uint8_t x)': quick((x) => cubic(triangle(x))),
  'uint8_t ease8InOutQuad(uint8_t x)': quick(square),
  'uint8_t ease8InOutCubic(uint8_t x)': quick(cubic),
  'uint8_t random8()': (m: Machine) => random(m, 256),
  'uint8_t random8(uint8_t end)': random,
  'uint8_t random8(uint8_t start, uint8_t end)': (m: Machine, start: number, end: number) => start + random(m, end - start),
  'uint16_t random16()': (m: Machine) => random(m, 65536),
  'uint16_t random16(uint16_t end)': random,
  'uint16_t random16(uint16_t start, uint16_t end)': (m: Machine, start: number, end: number) => start + random(m, end - start),
  'void random16_set_seed(uint16_t seed)': (m: Machine, seed: number) => void (the(m).seed = seed),
  'void random16_add_entropy(uint16_t entropy)': (m: Machine, entropy: number) => void (the(m).seed = (the(m).seed + entropy) & 0xffff),
  'uint8_t beat8(uint16_t speed, uint32_t since = 0)': (m: Machine, speed: number, since: number) => Math.floor(beat(m, speed, since) * 256),
  'uint16_t beat16(uint16_t speed, uint32_t since = 0)': (m: Machine, speed: number, since: number) => Math.floor(beat(m, speed, since) * 65536),
  'uint8_t beatsin8(uint16_t speed, uint8_t low = 0, uint8_t high = 255, uint32_t since = 0, uint8_t shift = 0)': (m: Machine, speed: number, low: number, high: number, since: number, shift: number) => (takes(m, 10), between(low, high, beat(m, speed, since) + shift / 256)),
  'uint16_t beatsin16(uint16_t speed, uint16_t low = 0, uint16_t high = 65535, uint32_t since = 0, uint16_t shift = 0)': (m: Machine, speed: number, low: number, high: number, since: number, shift: number) => (takes(m, 15), between(low, high, beat(m, speed, since) + shift / 65536)),
};

/** What stands behind `leds[i] += CRGB(20, 0, 0)` and the like: each of the three colors for itself. */
const together = (f: (a: number, b: number) => number) => (m: Machine, to: Ref, by: Color) => each(m, to, 1, (c) => c.map((v, i) => f(v, by[i]!)));
const SUMS: Functions = {
  'void operator+=(CRGB& to, CRGB by)': together((a, b) => Math.min(255, a + b)),
  'void operator-=(CRGB& to, CRGB by)': together((a, b) => Math.max(0, a - b)),
  'void operator|=(CRGB& to, CRGB by)': together(Math.max),
  'void operator&=(CRGB& to, CRGB by)': together(Math.min),
  'CRGB operator+(CRGB a, CRGB b)': (_m: Machine, a: Color, b: Color) => a.map((v, i) => Math.min(255, v + b[i]!)),
  'CRGB operator-(CRGB a, CRGB b)': (_m: Machine, a: Color, b: Color) => a.map((v, i) => Math.max(0, v - b[i]!)),
  'bool operator==(CRGB a, CRGB b)': (_m: Machine, a: Color, b: Color) => Number(a.every((v, i) => v === b[i])),
  'bool operator!=(CRGB a, CRGB b)': (_m: Machine, a: Color, b: Color) => Number(a.some((v, i) => v !== b[i])),
};

/** Lights that all listen in the same way. The numbers only tell them apart. */
const NEOPIXEL = 1;
const CHIPS = { NEOPIXEL, WS2811: 2, WS2812: 3, WS2812B: 4, WS2813: 5, WS2815: 6, WS2852: 7, SK6812: 8 };
const ORDERS = { RGB: 0o012, RBG: 0o021, GRB: 0o102, GBR: 0o120, BRG: 0o201, BGR: 0o210 };

/** The names that colors have on web pages. Green there is only half as bright as Lime. */
const NAMES = `
AliceBlue f0f8ff, AntiqueWhite faebd7, Aqua 00ffff, Aquamarine 7fffd4, Azure f0ffff, Beige f5f5dc, Bisque ffe4c4, Black 000000, BlanchedAlmond ffebcd, Blue 0000ff
BlueViolet 8a2be2, Brown a52a2a, BurlyWood deb887, CadetBlue 5f9ea0, Chartreuse 7fff00, Chocolate d2691e, Coral ff7f50, CornflowerBlue 6495ed, Cornsilk fff8dc
Crimson dc143c, Cyan 00ffff, DarkBlue 00008b, DarkCyan 008b8b, DarkGoldenrod b8860b, DarkGray a9a9a9, DarkGrey a9a9a9, DarkGreen 006400, DarkKhaki bdb76b
DarkMagenta 8b008b, DarkOliveGreen 556b2f, DarkOrange ff8c00, DarkOrchid 9932cc, DarkRed 8b0000, DarkSalmon e9967a, DarkSeaGreen 8fbc8f, DarkSlateBlue 483d8b
DarkSlateGray 2f4f4f, DarkSlateGrey 2f4f4f, DarkTurquoise 00ced1, DarkViolet 9400d3, DeepPink ff1493, DeepSkyBlue 00bfff, DimGray 696969, DimGrey 696969
DodgerBlue 1e90ff, FireBrick b22222, FloralWhite fffaf0, ForestGreen 228b22, Fuchsia ff00ff, Gainsboro dcdcdc, GhostWhite f8f8ff, Gold ffd700, Goldenrod daa520
Gray 808080, Grey 808080, Green 008000, GreenYellow adff2f, Honeydew f0fff0, HotPink ff69b4, IndianRed cd5c5c, Indigo 4b0082, Ivory fffff0, Khaki f0e68c, Lavender e6e6fa
LavenderBlush fff0f5, LawnGreen 7cfc00, LemonChiffon fffacd, LightBlue add8e6, LightCoral f08080, LightCyan e0ffff, LightGoldenrodYellow fafad2, LightGreen 90ee90
LightGrey d3d3d3, LightPink ffb6c1, LightSalmon ffa07a, LightSeaGreen 20b2aa, LightSkyBlue 87cefa, LightSlateGray 778899, LightSlateGrey 778899, LightSteelBlue b0c4de
LightYellow ffffe0, Lime 00ff00, LimeGreen 32cd32, Linen faf0e6, Magenta ff00ff, Maroon 800000, MediumAquamarine 66cdaa, MediumBlue 0000cd, MediumOrchid ba55d3
MediumPurple 9370db, MediumSeaGreen 3cb371, MediumSlateBlue 7b68ee, MediumSpringGreen 00fa9a, MediumTurquoise 48d1cc, MediumVioletRed c71585, MidnightBlue 191970
MintCream f5fffa, MistyRose ffe4e1, Moccasin ffe4b5, NavajoWhite ffdead, Navy 000080, OldLace fdf5e6, Olive 808000, OliveDrab 6b8e23, Orange ffa500, OrangeRed ff4500
Orchid da70d6, PaleGoldenrod eee8aa, PaleGreen 98fb98, PaleTurquoise afeeee, PaleVioletRed db7093, PapayaWhip ffefd5, PeachPuff ffdab9, Peru cd853f, Pink ffc0cb
Plum dda0dd, PowderBlue b0e0e6, Purple 800080, Red ff0000, RosyBrown bc8f8f, RoyalBlue 4169e1, SaddleBrown 8b4513, Salmon fa8072, SandyBrown f4a460, SeaGreen 2e8b57
Seashell fff5ee, Sienna a0522d, Silver c0c0c0, SkyBlue 87ceeb, SlateBlue 6a5acd, SlateGray 708090, SlateGrey 708090, Snow fffafa, SpringGreen 00ff7f, SteelBlue 4682b4
Tan d2b48c, Teal 008080, Thistle d8bfd8, Tomato ff6347, Turquoise 40e0d0, Violet ee82ee, Wheat f5deb3, White ffffff, WhiteSmoke f5f5f5, Yellow ffff00, YellowGreen 9acd32`;

export const FASTLED: Library = {
  // `CRGB::Red` is a number. The first way to make a CRGB is the one for "=", so numbers have to go through a CHSV as well: it carries them along.
  code: `
struct CHSV {
  uint8_t h; uint8_t s; uint8_t v;
  bool ready_; uint32_t code_;
  CHSV() {}
  CHSV(uint8_t hue, uint8_t saturation, uint8_t value) { h = hue; s = saturation; v = value; ready_ = false; }
  CHSV(uint32_t code) { ready_ = true; code_ = code; }
  void setHSV(uint8_t hue, uint8_t saturation, uint8_t value) { h = hue; s = saturation; v = value; ready_ = false; }
};
struct CRGB {
  uint8_t r; uint8_t g; uint8_t b;
  CRGB() {}
  CRGB(CHSV color) { if (color.ready_) setColorCode(color.code_); else setHSV(color.h, color.s, color.v); }
  CRGB(uint8_t red, uint8_t green, uint8_t blue) { r = red; g = green; b = blue; }
  CRGB(uint32_t code) { setColorCode(code); }
  CRGB(int32_t code) { setColorCode(code); }
  CRGB(int code) { setColorCode(code); }
  void setRGB(uint8_t red, uint8_t green, uint8_t blue) { r = red; g = green; b = blue; }
  void setColorCode(uint32_t code) { r = code >> 16; g = code >> 8; b = code; }
  void setHSV(uint8_t hue, uint8_t saturation, uint8_t value) { setColorCode(hsv_code_(hue, saturation, value)); }
  void setHue(uint8_t hue) { setHSV(hue, 255, 255); }
  void nscale8(uint8_t scale) { r = scale8(r, scale); g = scale8(g, scale); b = scale8(b, scale); }
  void nscale8_video(uint8_t scale) { r = scale8_video(r, scale); g = scale8_video(g, scale); b = scale8_video(b, scale); }
  void fadeToBlackBy(uint8_t amount) { nscale8(255 - amount); }
  void fadeLightBy(uint8_t amount) { nscale8_video(255 - amount); }
  void addToRGB(uint8_t more) { r = qadd8(r, more); g = qadd8(g, more); b = qadd8(b, more); }
  void subtractFromRGB(uint8_t less) { r = qsub8(r, less); g = qsub8(g, less); b = qsub8(b, less); }
  uint8_t getLuma() { return scale8(r, 54) + scale8(g, 183) + scale8(b, 18); }
  uint8_t getAverageLight() { return scale8(r, 85) + scale8(g, 85) + scale8(b, 85); }
  CRGB lerp8(CRGB other, uint8_t amount) { return blend(CRGB(r, g, b), other, amount); }
};
CRGB nblend(CRGB& color, CRGB other, uint8_t amount) { color = blend(color, other, amount); return color; }`,
  functions: {
    ...MATHS,
    ...SUMS,
    'uint32_t hsv_code_(uint8_t h, uint8_t s, uint8_t v)': (m: Machine, h: number, s: number, v: number) => (takes(m, 10), pack(hsv(h, s, v))),
    'void hsv2rgb_rainbow(CHSV color, CRGB& to)': (m: Machine, [h, s, v]: number[], to: Ref) => each(m, to, 1, () => hsv(h!, s!, v!)),
    'void fill_solid(CRGB* leds, int count, CRGB color)': (m: Machine, leds: Ref, count: number, color: Color) => each(m, leds, count, () => color),
    'void fill_rainbow(CRGB* leds, int count, uint8_t hue, uint8_t step = 5)': (m: Machine, leds: Ref, count: number, hue: number, step: number) => (takes(m, count * 10), each(m, leds, count, (_, i) => hsv((hue + i * step) & 255, 240, 255))),
    'void fill_gradient_RGB(CRGB* leds, uint16_t count, CRGB a, CRGB b)': (m: Machine, leds: Ref, count: number, a: Color, b: Color) => spread(m, leds, count, a, b),
    'void fill_gradient_RGB(CRGB* leds, uint16_t count, CRGB a, CRGB b, CRGB c)': (m: Machine, leds: Ref, count: number, a: Color, b: Color, c: Color) => spread(m, leds, count, a, b, c),
    'void fadeToBlackBy(CRGB* leds, uint16_t count, uint8_t amount)': (m: Machine, leds: Ref, count: number, amount: number) => scaled(m, leds, count, 255 - amount),
    'void fadeLightBy(CRGB* leds, uint16_t count, uint8_t amount)': (m: Machine, leds: Ref, count: number, amount: number) => each(m, leds, count, (c) => c.map((v) => kept(v, 255 - amount))),
    'void nscale8(CRGB* leds, uint16_t count, uint8_t scale)': scaled,
    'void nscale8_video(CRGB* leds, uint16_t count, uint8_t scale)': (m: Machine, leds: Ref, count: number, scale: number) => each(m, leds, count, (c) => c.map((v) => kept(v, scale))),
    'CRGB blend(CRGB a, CRGB b, uint8_t amount)': (m: Machine, a: Color, b: Color, amount: number) => (takes(m, 3), mixed(a, b, amount)),
    // From black over red and yellow to white, as something that gets hot.
    'CRGB HeatColor(uint8_t heat)': (m: Machine, heat: number) => (takes(m, 2), [0, 1, 2].map((i) => byte(heat * 3 - i * 255))),
    /** True once in so many milliseconds. The macros EVERY_N_MILLISECONDS and EVERY_N_SECONDS use it. */
    'bool every_n_(uint32_t ms)': (m: Machine, ms: number) => {
      const { due } = the(m);
      const { line, col } = m.spot();
      const [key, now] = [line * 65536 + col, Math.floor(m.time / 1000)];
      takes(m, 3);
      const last = due.get(key);
      if (last !== undefined && now - last < ms) return 0;
      due.set(key, now);
      return Number(last !== undefined);
    },
  },
  classes: {
    CLEDController: {
      make: {},
      methods: {
        'CLEDController setCorrection(uint32_t color)': (_m: Machine, s: Strip, color: number) => Object.assign(s, { correction: color }),
        'CLEDController setTemperature(uint32_t color)': (_m: Machine, s: Strip, color: number) => Object.assign(s, { temperature: color }),
        // Dithering makes dark colors finer by quick changes that nobody sees. The lights here have no need for it.
        'CLEDController setDither(uint8_t kind = 1)': (_m: Machine, s: Strip) => s,
        'int size()': (_m: Machine, s: Strip) => s.count,
      },
    },
    CFastLED: {
      make: {},
      methods: {
        'CLEDController addLeds(int chip, uint8_t pin, CRGB* leds, int count)': (m: Machine, _: unknown, chip: number, pin: number, leds: Ref, count: number) => add(m, chip, pin, ORDERS.RGB, leds, 0, count),
        'CLEDController addLeds(int chip, uint8_t pin, CRGB* leds, int first, int count)': (m: Machine, _: unknown, chip: number, pin: number, leds: Ref, first: number, count: number) => add(m, chip, pin, ORDERS.RGB, leds, first, count),
        'CLEDController addLeds(int chip, uint8_t pin, int order, CRGB* leds, int count)': (m: Machine, _: unknown, chip: number, pin: number, order: number, leds: Ref, count: number) => add(m, chip, pin, order, leds, 0, count),
        'CLEDController addLeds(int chip, uint8_t pin, int order, CRGB* leds, int first, int count)': (m: Machine, _: unknown, chip: number, pin: number, order: number, leds: Ref, first: number, count: number) => add(m, chip, pin, order, leds, first, count),
        'void show()': (m: Machine) => show(m),
        'void show(uint8_t brightness)': (m: Machine, _: unknown, brightness: number) => show(m, brightness),
        'void clear(bool now = false)': (m: Machine, _: unknown, now: number) => {
          for (const s of the(m).strips) each(m, s.leds, s.count, () => [0, 0, 0]);
          if (now) show(m);
        },
        'void clearData()': (m: Machine) => the(m).strips.forEach((s) => each(m, s.leds, s.count, () => [0, 0, 0])),
        'void showColor(CRGB color)': (m: Machine, _: unknown, color: Color) => {
          // The list of the program stays as it is.
          const lists = the(m).strips.map((s) => colors(m, s.leds, s.count).map((c) => [...c] as Color));
          for (const s of the(m).strips) each(m, s.leds, s.count, () => color);
          show(m);
          the(m).strips.forEach((s, i) => each(m, s.leds, s.count, (_c, k) => lists[i]![k]!));
        },
        'void delay(unsigned long ms)': (m: Machine, _: unknown, ms: number) => {
          const until = m.time + ms * 1000;
          show(m);
          m.wait = { until: Math.max(m.time, until) };
        },
        'void setBrightness(uint8_t brightness)': (m: Machine, _: unknown, brightness: number) => void (the(m).bright = brightness),
        'uint8_t getBrightness()': (m: Machine) => the(m).bright,
        'void setCorrection(uint32_t color)': (m: Machine, _: unknown, color: number) => the(m).strips.forEach((s) => (s.correction = color)),
        'void setTemperature(uint32_t color)': (m: Machine, _: unknown, color: number) => the(m).strips.forEach((s) => (s.temperature = color)),
        'void setDither(uint8_t kind = 1)': () => undefined,
        'void setMaxPowerInVoltsAndMilliamps(uint8_t volts, uint32_t milliamps)': (m: Machine, _: unknown, volts: number, milliamps: number) => void (the(m).power = volts * milliamps),
        'void setMaxPowerInMilliWatts(uint32_t milliwatts)': (m: Machine, _: unknown, milliwatts: number) => void (the(m).power = milliwatts),
        'void setMaxRefreshRate(uint16_t times, bool only_lower = false)': (m: Machine, _: unknown, times: number, only: number) => {
          const pause = times ? 1e6 / times : 0;
          if (!only || pause > the(m).pause) the(m).pause = pause;
        },
        'int count()': (m: Machine) => the(m).strips.length,
        'int size()': (m: Machine) => the(m).strips[0]?.count ?? 0,
      },
    },
  },
  objects: { FastLED: ['CFastLED', () => ({})] },
  constants: {
    ...CHIPS,
    ...ORDERS,
    ...Object.fromEntries(
      NAMES.trim()
        .split(/,\s*|\n/)
        .map((c) => c.split(' ') as [string, string])
        .map(([name, code]) => [`CRGB::${name}`, ['uint32_t', parseInt(code, 16)] as [string, number]]),
    ),
    ...Object.fromEntries(['RED', 'ORANGE', 'YELLOW', 'GREEN', 'AQUA', 'BLUE', 'PURPLE', 'PINK'].map((name, i) => [`HUE_${name}`, i * 32])),
    UncorrectedColor: ['uint32_t', 0xffffff],
    TypicalLEDStrip: ['uint32_t', 0xffb0f0],
    TypicalSMD5050: ['uint32_t', 0xffb0f0],
    Typical8mmPixel: ['uint32_t', 0xffe08c],
    TypicalPixelString: ['uint32_t', 0xffe08c],
    UncorrectedTemperature: ['uint32_t', 0xffffff],
    Candle: ['uint32_t', 0xff9329],
    Tungsten40W: ['uint32_t', 0xffc58f],
    Tungsten100W: ['uint32_t', 0xffd6aa],
    Halogen: ['uint32_t', 0xfff1e0],
    CarbonArc: ['uint32_t', 0xfffaf4],
    HighNoonSun: ['uint32_t', 0xfffffb],
    DirectSunlight: ['uint32_t', 0xffffff],
    OvercastSky: ['uint32_t', 0xc9e2ff],
    ClearBlueSky: ['uint32_t', 0x409cff],
    DISABLE_DITHER: 0,
    BINARY_DITHER: 1,
  },
};

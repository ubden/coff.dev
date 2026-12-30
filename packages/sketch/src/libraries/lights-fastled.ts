import { mode, takes } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { dots } from './glow-dotstar.ts';
import { byte, colors, each, hsv, kept, mixed, NAMES, pack, part, scaled, type Color } from './lights-colors.ts';
import { shine } from './lights-neopixel.ts';
import { SPI_OBJECT, type Spi } from './spi.ts';
import { NOISE, PALETTE_CODE, PALETTES, PRESETS } from './lights-palettes.ts';

interface Strip {
  pin: number;
  /** Second wire of lights that have one: a pin, or the wires of SPI. */
  clock?: number | Spi;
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
  /** When the last pictures began, for getFPS. */
  times: number[] = [];
  /** When each EVERY_N… of the program was due the last time, by its place in the program. */
  due = new Map<number, number>();
}
const shows = new WeakMap<Machine, Show>();
const the = (m: Machine): Show => shows.get(m) ?? shows.set(m, new Show()).get(m)!;

function add(m: Machine, chip: number, pin: number, order: number, leds: Ref, from: number, count: number, clock?: number | Spi): Strip {
  const s = the(m);
  if (typeof clock === 'number') mode(m, clock, 'out');
  if (typeof clock === 'object') clock.begin(m);
  else mode(m, pin, 'out');
  const strip: Strip = { pin, order: chip === NEOPIXEL ? ORDERS.GRB : order, leds: new Ref(leds.at, leds.i + from), count, correction: 0xffffff, temperature: 0xffffff, ...(clock === undefined ? {} : { clock }) };
  s.strips = [...s.strips.filter((x) => x.pin !== pin), strip];
  return strip;
}

/** Lights with two wires. A program that names no pins sends over SPI. */
const wired = (m: Machine, chip: number, leds: Ref, count: number, order: number = ORDERS.RGB, pins?: [data: number, clock: number]): Strip => {
  if (chip < TWO_WIRES) m.world.note('fastled pin', 'addLeds içinde bu ışıkların pini eksik.', 'The pin of these lights is missing in addLeds.');
  return pins ? add(m, chip, pins[0], order, leds, 0, count, pins[1]) : add(m, chip, -1, order, leds, 0, count, SPI_OBJECT);
};

function show(m: Machine, bright = the(m).bright): void {
  const s = the(m);
  if (!s.strips.length) return m.world.note('fastled leds', 'Işıklar yanmıyor, çünkü setup içinde FastLED.addLeds<…>(…) yok.', 'The lights stay dark because FastLED.addLeds<…>(…) is missing in setup.');
  m.time = Math.max(m.time, s.started + s.pause, s.done + 300);
  s.started = m.time;
  s.times = [...s.times.slice(-25), m.time];
  const lists = s.strips.map((strip) => colors(m, strip.leds, strip.count));
  // How much the lights would take at full brightness, with the numbers the library reckons with.
  const need = 125 + lists.flat().reduce((sum, [r, g, b]) => sum + 5 + (r * 80 + g * 55 + b * 75) / 256, 0);
  const level = Math.min(bright, Math.floor((s.power / need) * 256));
  for (const [i, strip] of s.strips.entries()) {
    const scale = [16, 8, 0].map((shift) => Math.round((level * ((strip.correction >> shift) & 255) * ((strip.temperature >> shift) & 255)) / 65025));
    const order = [6, 3, 0].map((shift) => (strip.order >> shift) & 7);
    if (strip.clock !== undefined) {
      dots(m, typeof strip.clock === 'number' ? { data: strip.pin, clock: strip.clock } : strip.clock, lists[i]!.map((c) => [255, ...order.map((k) => part(c[k]!, scale[k]!))]));
      if (strip.order !== ORDERS.BGR && lists[i]!.some(([r, g, b]) => r !== g || g !== b)) m.world.note('fastled order', 'Renkler karışıyor, çünkü bu ışıklar önce maviyi bekler. addLeds içinde sıra olarak BGR yaz.', 'The colors are mixed up because these lights expect blue first. Write BGR as the order in addLeds.');
      continue;
    }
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
  'void operator*=(CRGB& to, uint8_t by)': (m: Machine, to: Ref, by: number) => each(m, to, 1, (c) => c.map((v) => Math.min(255, v * by))),
  'void operator/=(CRGB& to, uint8_t by)': (m: Machine, to: Ref, by: number) => each(m, to, 1, (c) => c.map((v) => (by ? Math.floor(v / by) : 255))),
  'void operator%=(CRGB& to, uint8_t by)': (m: Machine, to: Ref, by: number) => each(m, to, 1, (c) => c.map((v) => kept(v, by))),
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
const CHIPS = { NEOPIXEL, WS2811: 2, WS2812: 3, WS2812B: 4, WS2813: 5, WS2815: 6, WS2852: 7, SK6812: 8, APA102: 9, SK9822: 10, DOTSTAR: 11 };
/** From this number on the lights have a wire for the clock too. */
const TWO_WIRES = 9;
const ORDERS = { RGB: 0o012, RBG: 0o021, GRB: 0o102, GBR: 0o120, BRG: 0o201, BGR: 0o210 };

export const FASTLED: Library = {
  aliases: { CRGB: { red: 'r', green: 'g', blue: 'b' }, CHSV: { hue: 'h', sat: 's', saturation: 's', val: 'v', value: 'v' } },
  // `CRGB::Red` is a number. The first way to make a CRGB is the one for "=", so numbers have to go through a CHSV as well: it carries them along.
  code: `
typedef uint8_t fract8; typedef uint16_t fract16; typedef uint16_t accum88; typedef int8_t sfract7; typedef int16_t sfract15;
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
CRGB nblend(CRGB& color, CRGB other, uint8_t amount) { color = blend(color, other, amount); return color; }
${PALETTE_CODE}`,
  functions: {
    ...MATHS,
    ...SUMS,
    ...PALETTES,
    ...NOISE,
    'uint32_t hsv_code_(uint8_t h, uint8_t s, uint8_t v)': (m: Machine, h: number, s: number, v: number) => (takes(m, 10), pack(hsv(h, s, v))),
    'void hsv2rgb_rainbow(CHSV color, CRGB& to)': (m: Machine, [h, s, v]: number[], to: Ref) => each(m, to, 1, () => hsv(h!, s!, v!)),
    'void fill_solid(CRGB* leds, int count, CRGB color)': (m: Machine, leds: Ref, count: number, color: Color) => each(m, leds, count, () => color),
    'void fill_rainbow(CRGB* leds, int count, uint8_t hue, uint8_t step = 5)': (m: Machine, leds: Ref, count: number, hue: number, step: number) => (takes(m, count * 10), each(m, leds, count, (_, i) => hsv((hue + i * step) & 255, 240, 255))),
    'void fill_rainbow_circular(CRGB* leds, int count, uint8_t hue, bool back = false)': (m: Machine, leds: Ref, count: number, hue: number, back: number) => (takes(m, count * 10), each(m, leds, count, (_, i) => hsv((hue + Math.floor(((back ? -i : i) * 256) / count)) & 255, 240, 255))),
    'void fill_gradient_RGB(CRGB* leds, uint16_t count, CRGB a, CRGB b)': (m: Machine, leds: Ref, count: number, a: Color, b: Color) => spread(m, leds, count, a, b),
    'void fill_gradient_RGB(CRGB* leds, uint16_t count, CRGB a, CRGB b, CRGB c)': (m: Machine, leds: Ref, count: number, a: Color, b: Color, c: Color) => spread(m, leds, count, a, b, c),
    'void fill_gradient_RGB(CRGB* leds, uint16_t count, CRGB a, CRGB b, CRGB c, CRGB d)': (m: Machine, leds: Ref, count: number, a: Color, b: Color, c: Color, d: Color) => spread(m, leds, count, a, b, c, d),
    'void fill_gradient(CRGB* leds, uint16_t count, CHSV a, CHSV b, int way = 2)': (m: Machine, leds: Ref, count: number, a: number[], b: number[], way: number) => {
      // Around the wheel of colors there are two ways from one hue to the other.
      const up = (b[0]! - a[0]!) & 255;
      const rise = way === 0 || (way === 2 && up <= 128) || (way === 3 && up > 128);
      const steps = [rise ? up : up - 256, b[1]! - a[1]!, b[2]! - a[2]!];
      takes(m, count * 10);
      each(m, leds, count, (_, i) => hsv(...(steps.map((by, k) => Math.round(a[k]! + (count < 2 ? 0 : (by * i) / (count - 1))) & 255) as Color)));
    },
    'void fadeToBlackBy(CRGB* leds, uint16_t count, uint8_t amount)': (m: Machine, leds: Ref, count: number, amount: number) => scaled(m, leds, count, 255 - amount),
    'void fadeLightBy(CRGB* leds, uint16_t count, uint8_t amount)': (m: Machine, leds: Ref, count: number, amount: number) => each(m, leds, count, (c) => c.map((v) => kept(v, 255 - amount))),
    'void nscale8(CRGB* leds, uint16_t count, uint8_t scale)': scaled,
    'void nscale8_video(CRGB* leds, uint16_t count, uint8_t scale)': (m: Machine, leds: Ref, count: number, scale: number) => each(m, leds, count, (c) => c.map((v) => kept(v, scale))),
    'void blur1d(CRGB* leds, uint16_t count, uint8_t amount)': (m: Machine, leds: Ref, count: number, amount: number) => {
      const before = colors(m, leds, count).map((c) => [...c]);
      // Every light keeps a part and gives half of the rest to each of its neighbors.
      each(m, leds, count, (c, i) => c.map((v, k) => Math.min(255, part(v, 255 - amount) + part(before[i - 1]?.[k] ?? 0, amount >> 1) + part(before[i + 1]?.[k] ?? 0, amount >> 1))));
      takes(m, count * 6);
    },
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
        'CLEDController addLeds(int chip, CRGB* leds, int count)': (m: Machine, _: unknown, chip: number, leds: Ref, count: number) => wired(m, chip, leds, count),
        'CLEDController addLeds(int chip, uint8_t data, uint8_t clock, int order, CRGB* leds, int count)': (m: Machine, _: unknown, chip: number, data: number, clock: number, order: number, leds: Ref, count: number) => wired(m, chip, leds, count, order, [data, clock]),
        'CLEDController addLeds(int chip, uint8_t pin, CRGB* leds, int count)': (m: Machine, _: unknown, chip: number, pin: number, leds: Ref, count: number) => chip >= TWO_WIRES ? wired(m, chip, leds, count, pin) : add(m, chip, pin, ORDERS.RGB, leds, 0, count),
        'CLEDController addLeds(int chip, uint8_t pin, CRGB* leds, int first, int count)': (m: Machine, _: unknown, chip: number, pin: number, leds: Ref, first: number, count: number) => add(m, chip, pin, ORDERS.RGB, leds, first, count),
        'CLEDController addLeds(int chip, uint8_t pin, int order, CRGB* leds, int count)': (m: Machine, _: unknown, chip: number, pin: number, order: number, leds: Ref, count: number) => chip >= TWO_WIRES ? wired(m, chip, leds, count, ORDERS.RGB, [pin, order]) : add(m, chip, pin, order, leds, 0, count),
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
        'uint16_t getFPS()': (m: Machine) => {
          const { times } = the(m);
          return times.length > 1 ? Math.floor(((times.length - 1) * 1e6) / (times.at(-1)! - times[0]!)) : 0;
        },
        'int count()': (m: Machine) => the(m).strips.length,
        'int size()': (m: Machine) => the(m).strips[0]?.count ?? 0,
      },
    },
  },
  objects: { FastLED: ['CFastLED', () => ({})], ...PRESETS },
  constants: {
    ...CHIPS,
    ...ORDERS,
    ...Object.fromEntries([...NAMES].map(([name, code]) => [`CRGB::${name}`, ['uint32_t', code] as [string, number]])),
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
    FORWARD_HUES: 0,
    BACKWARD_HUES: 1,
    SHORTEST_HUES: 2,
    LONGEST_HUES: 3,
    DISABLE_DITHER: 0,
    BINARY_DITHER: 1,
  },
};

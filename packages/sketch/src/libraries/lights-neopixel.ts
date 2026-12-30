import { mode, takes } from '../core.ts';
import { Ws2812 } from '../devices/lights.ts';
import type { Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { explain, partsAt, type Asked } from './lights-find.ts';

/** Sends bytes to the first strip at a pin. The strips hand them on by themselves. False when none is there. */
export function shine(m: Machine, pin: number, bytes: readonly number[]): boolean {
  const asked: Asked<Ws2812> = [pin, (d) => d.data];
  const parts = partsAt(m, Ws2812, asked);
  for (const d of parts) d.receive(bytes);
  if (!parts.length) explain(m, Ws2812, 'NeoPixel', ['DIN'], asked);
  return parts.length > 0;
}

/** The color of an angle: 0 is red, a third of the way green, two thirds blue. All three numbers are 0 to 255. */
export function wheel(turn: number, saturation: number, value: number): [r: number, g: number, b: number] {
  // 1530 steps lead around: six sides with 255 steps each.
  const step = Math.round(turn * 1530) % 1530;
  const [side, up] = [Math.floor(step / 255), step % 255];
  const down = 255 - up;
  const [r, g, b] = ([[255, up, 0], [down, 255, 0], [0, 255, up], [0, down, 255], [up, 0, 255], [255, 0, down]] as const)[side]!;
  const mix = (c: number) => Math.round(((255 - ((255 - c) * saturation) / 255) * value) / 255);
  return [mix(r), mix(g), mix(b)];
}

const pack = (r: number, g: number, b: number, w = 0): number => (((w & 255) << 24) | ((r & 255) << 16) | ((g & 255) << 8) | (b & 255)) >>> 0;
/** The eye sees half the current as much more than half as bright. This makes up for it. */
const gamma = (v: number): number => Math.floor((v / 255) ** 2.6 * 255 + 0.5);

/** The numbers behind names like NEO_GRB: two bits for the place of each color. Without white its place is the one of red. */
const place = (order: string, color: string): number => Math.max(0, order.indexOf(color));
const typeOf = (order: string): number => (place(order, order.includes('W') ? 'W' : 'R') << 6) | (place(order, 'R') << 4) | (place(order, 'G') << 2) | place(order, 'B');
const orders = (letters: string): string[] => (letters.length < 2 ? [letters] : [...letters].flatMap((c) => orders(letters.replace(c, '')).map((rest) => c + rest)));

/** A strip of lights with a color for each one. */
class Strip {
  pin: number;
  type = 0;
  count = 0;
  /** As they go out: scaled by the brightness, in the order of the colors on the strip. */
  bytes: number[] = [];
  /** 256: as bright as asked for. */
  scale = 256;
  private begun = false;
  /** Microsecond at which the last byte was out. */
  private done = -300;

  constructor(count: number, pin: number, type: number) {
    this.pin = pin;
    this.type = type;
    this.resize(count);
  }

  /** Bytes for each light. */
  get each(): number {
    return ((this.type >> 6) & 3) === ((this.type >> 4) & 3) ? 3 : 4;
  }
  resize(count: number): void {
    this.count = count;
    this.bytes = new Array<number>(count * this.each).fill(0);
  }

  begin(m: Machine): void {
    if (this.pin >= 0) mode(m, this.pin, 'out');
    this.begun = true;
  }

  show(m: Machine): void {
    if (!this.count) return;
    if (!this.begun) return m.world.note('neopixel begin', 'Işıklar yanmıyor, çünkü setup içinde begin() yok.', 'The lights stay dark because begin() is missing in setup.');
    // The strip takes a break of 300 µs as the end of the data.
    m.time = Math.max(m.time, this.done + 300);
    if (this.pin >= 0) shine(m, this.pin, this.bytes);
    m.time += this.bytes.length * 8 * (this.type & 0x100 ? 2.5 : 1.25);
    this.done = m.time;
  }

  set(n: number, r: number, g: number, b: number, w = 0): void {
    if (n < 0 || n >= this.count) return;
    const { type, each, scale } = this;
    const put = (shift: number, v: number) => (this.bytes[n * each + ((type >> shift) & 3)] = ((v & 255) * scale) >> 8);
    if (each === 4) put(6, w);
    put(4, r);
    put(2, g);
    put(0, b);
  }
  paint(n: number, color: number): void {
    this.set(n, color >>> 16, color >>> 8, color, color >>> 24);
  }
  /** What was set is stored darker, so it comes back only about the same. */
  get(n: number): number {
    if (n < 0 || n >= this.count) return 0;
    const { type, each, scale } = this;
    const [w, r, g, b] = [6, 4, 2, 0].map((shift) => Math.min(255, Math.floor((this.bytes[n * each + ((type >> shift) & 3)]! * 256) / scale))) as [number, number, number, number];
    return pack(r, g, b, each === 4 ? w : 0);
  }

  bright(m: Machine, level: number): void {
    const next = level + 1;
    if (next === this.scale) return;
    // What is already stored is made darker or brighter too. Brighter does not bring back what was lost.
    this.bytes.forEach((v, i) => (this.bytes[i] = Math.min(255, Math.floor((v * next) / this.scale))));
    takes(m, this.bytes.length * 2);
    this.scale = next;
  }

  fill(m: Machine, color: number, first: number, count: number): void {
    const end = count ? Math.min(this.count, first + count) : this.count;
    for (let n = first; n < end; n++) this.paint(n, color);
    takes(m, Math.max(0, end - first) * 5);
  }

  rainbow(m: Machine, first: number, rounds: number, saturation: number, value: number, soft: number): void {
    for (let n = 0; n < this.count; n++) {
      const turn = first / 65536 + (n * rounds) / this.count;
      const [r, g, b] = wheel(turn - Math.floor(turn), saturation, value);
      if (soft) this.set(n, gamma(r), gamma(g), gamma(b));
      else this.set(n, r, g, b);
    }
    takes(m, this.count * 60);
  }
}

const words = (c: number, f: (v: number) => number): number => pack(f((c >>> 16) & 255), f((c >>> 8) & 255), f(c & 255), f(c >>> 24));

export const NEOPIXEL: Library = {
  classes: {
    Adafruit_NeoPixel: {
      make: {
        '()': () => new Strip(0, -1, typeOf('RGB')),
        '(uint16_t count, int16_t pin = 6, uint16_t type = 82)': (_m: Machine, count: number, pin: number, type: number) => new Strip(count, pin, type),
      },
      methods: {
        'void begin()': (m: Machine, s: Strip) => s.begin(m),
        'void show()': (m: Machine, s: Strip) => s.show(m),
        'bool canShow()': () => 1,
        'void clear()': (_m: Machine, s: Strip) => void s.bytes.fill(0),
        'void setPixelColor(uint16_t n, uint32_t color)': (m: Machine, s: Strip, n: number, color: number) => (takes(m, 5), s.paint(n, color)),
        'void setPixelColor(uint16_t n, uint8_t r, uint8_t g, uint8_t b)': (m: Machine, s: Strip, n: number, r: number, g: number, b: number) => (takes(m, 5), s.set(n, r, g, b)),
        'void setPixelColor(uint16_t n, uint8_t r, uint8_t g, uint8_t b, uint8_t w)': (m: Machine, s: Strip, n: number, r: number, g: number, b: number, w: number) => (takes(m, 6), s.set(n, r, g, b, w)),
        'uint32_t getPixelColor(uint16_t n)': (_m: Machine, s: Strip, n: number) => s.get(n),
        'void fill(uint32_t color = 0, uint16_t first = 0, uint16_t count = 0)': (m: Machine, s: Strip, color: number, first: number, count: number) => s.fill(m, color, first, count),
        'void setBrightness(uint8_t level)': (m: Machine, s: Strip, level: number) => s.bright(m, level),
        'uint8_t getBrightness()': (_m: Machine, s: Strip) => s.scale - 1,
        'uint16_t numPixels()': (_m: Machine, s: Strip) => s.count,
        'void updateLength(uint16_t count)': (_m: Machine, s: Strip, count: number) => s.resize(count),
        'void updateType(uint16_t type)': (_m: Machine, s: Strip, type: number) => {
          s.type = type;
          s.resize(s.count);
        },
        'void setPin(int16_t pin)': (m: Machine, s: Strip, pin: number) => {
          s.pin = pin;
          s.begin(m);
        },
        'int16_t getPin()': (_m: Machine, s: Strip) => s.pin,
        'uint8_t* getPixels()': (_m: Machine, s: Strip) => new Ref(s.bytes, 0),
        'uint32_t Color(uint8_t r, uint8_t g, uint8_t b)': (_m: Machine, _s: Strip, r: number, g: number, b: number) => pack(r, g, b),
        'uint32_t Color(uint8_t r, uint8_t g, uint8_t b, uint8_t w)': (_m: Machine, _s: Strip, r: number, g: number, b: number, w: number) => pack(r, g, b, w),
        'uint32_t ColorHSV(uint16_t hue, uint8_t saturation = 255, uint8_t value = 255)': (m: Machine, _s: Strip, hue: number, saturation: number, value: number) => (takes(m, 20), pack(...wheel(hue / 65536, saturation, value))),
        'uint8_t sine8(uint8_t x)': (_m: Machine, _s: Strip, x: number) => Math.floor((Math.sin((x / 128) * Math.PI) + 1) * 127.5 + 0.5),
        'uint8_t gamma8(uint8_t x)': (_m: Machine, _s: Strip, x: number) => gamma(x),
        'uint32_t gamma32(uint32_t color)': (_m: Machine, _s: Strip, color: number) => words(color, gamma),
        'void rainbow(uint16_t first = 0, int8_t rounds = 1, uint8_t saturation = 255, uint8_t value = 255, bool soft = true)': (m: Machine, s: Strip, first: number, rounds: number, saturation: number, value: number, soft: number) => s.rainbow(m, first, rounds, saturation, value, soft),
      },
    },
  },
  constants: {
    ...Object.fromEntries([...orders('RGB'), ...orders('RGBW')].map((o) => [`NEO_${o}`, typeOf(o)])),
    NEO_KHZ800: 0,
    NEO_KHZ400: 0x100,
  },
};

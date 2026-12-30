import { takes } from '../core.ts';
import { Apa102 } from '../devices/glow-apa102.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { wheel } from './lights-neopixel.ts';
import { outputs, shift, SPI_OBJECT, type Spi } from './spi.ts';

type Way = Spi | { data: number; clock: number };

/** Sends whole lights over two wires: 32 zeros, then for each light 111, five bits of current, blue, green, red, then ones. For FastLED too. */
export function dots(m: Machine, way: Way, lights: readonly (readonly number[])[], hertz = 8e6): void {
  const bytes = [0, 0, 0, 0, ...lights.flat(), ...new Array<number>((lights.length + 15) >> 4).fill(255)];
  if ('swap' in way) {
    const state = way.of(m);
    const before = state.hertz;
    way.speed(m, hertz);
    way.swap(m, bytes);
    state.hertz = before;
  } else shift(m, { clock: way.clock, out: way.data }, bytes, m.world.chip.kind === 'avr' ? 8e5 : 8e6);
}

const pack = (r: number, g: number, b: number): number => ((r & 255) << 16) | ((g & 255) << 8) | (b & 255);
/** The eye sees half the current as much more than half as bright. This makes up for it. */
const gamma = (v: number): number => Math.floor((v / 255) ** 2.6 * 255 + 0.5);

/** The numbers behind names like DOTSTAR_BGR: two bits for the place of red, green and blue. */
const typeOf = (order: string): number => order.indexOf('R') | (order.indexOf('G') << 2) | (order.indexOf('B') << 4);
const ORDERS = ['RGB', 'RBG', 'GRB', 'GBR', 'BRG', 'BGR'];

class Dots {
  way: Way;
  count = 0;
  /** Three bytes for each light, as the program set them. */
  bytes: number[] = [];
  /** 0: as bright as asked for. */
  scale = 0;
  private readonly type: number;
  private begun = false;
  private waiting: number | undefined;

  constructor(count: number, way: Way, type: number) {
    this.way = way;
    this.type = type;
    this.resize(count);
  }

  resize(count: number): void {
    this.count = count;
    this.bytes = new Array<number>(count * 3).fill(0);
  }

  begin(m: Machine): void {
    if ('swap' in this.way) this.way.begin(m);
    else outputs(m, undefined, this.way.data, this.way.clock);
    this.begun = true;
  }

  show(m: Machine): void {
    this.waiting = Infinity;
    if (!this.count) return;
    if (!this.begun) return m.world.note('dotstar begin', 'Işıklar yanmıyor, çünkü setup içinde strip.begin(); yok.', 'The lights stay dark because strip.begin(); is missing in setup.');
    const { bytes, scale } = this;
    dots(m, this.way, Array.from({ length: this.count }, (_, n) => [255, ...bytes.slice(n * 3, n * 3 + 3).map((v) => (scale ? (v * scale) >> 8 : v))]));
    this.compare(m);
  }

  /** APA102 and SK9822 want blue first. */
  private compare(m: Machine): void {
    if (this.type === typeOf('BGR') || !this.bytes.some((v, i) => v !== this.bytes[i - (i % 3)])) return;
    const n = 'swap' in this.way ? this.way.of(m).pins.mosi : this.way.data;
    if (n !== undefined && m.world.bus.at(n).some((c) => c.device instanceof Apa102))
      m.world.note('dotstar order', 'Renkler karışıyor, çünkü bu ışıklar önce maviyi bekler. Şeridi kurarken sona DOTSTAR_BGR yaz.', 'The colors are mixed up because these lights expect blue first. Write DOTSTAR_BGR at the end when you make the strip.');
  }

  /** A color is set, which takes some microseconds. Without show() it only stands in the memory of the board. */
  wait(m: Machine, micros: number): void {
    takes(m, micros, micros * 0.05);
    this.waiting ??= m.time;
    if (m.time - this.waiting > 1e6) m.world.note('dotstar show', 'Renkler ayarlandı ama ışıklara gönderilmedi. setPixelColor satırlarından sonra strip.show(); yaz.', 'The colors were set but not sent to the lights. Write strip.show(); after the lines with setPixelColor.');
  }

  paint(n: number, color: number): void {
    if (n < 0 || n >= this.count) return;
    for (const [i, s] of [16, 8, 0].entries()) this.bytes[n * 3 + ((this.type >> (2 * i)) & 3)] = (color >>> s) & 255;
  }

  get(n: number): number {
    if (n < 0 || n >= this.count) return 0;
    const [r, g, b] = [0, 2, 4].map((s) => this.bytes[n * 3 + ((this.type >> s) & 3)]!) as [number, number, number];
    return pack(r, g, b);
  }

  fill(m: Machine, color: number, first: number, count: number): void {
    const end = count ? Math.min(this.count, first + count) : this.count;
    for (let n = first; n < end; n++) this.paint(n, color);
    this.wait(m, Math.max(0, end - first) * 5);
  }

  rainbow(m: Machine, first: number, rounds: number, saturation: number, value: number, soft: number): void {
    for (let n = 0; n < this.count; n++) {
      const turn = first / 65536 + (n * rounds) / this.count;
      const [r, g, b] = wheel(turn - Math.floor(turn), saturation, value);
      this.paint(n, soft ? pack(gamma(r), gamma(g), gamma(b)) : pack(r, g, b));
    }
    this.wait(m, this.count * 60);
  }
}

/** What needs no strip. Programs write `strip.Color(…)` or `Adafruit_DotStar::Color(…)`. */
const FREE: Record<string, (m: Machine, ...values: number[]) => number> = {
  'uint32_t Color(uint8_t r, uint8_t g, uint8_t b)': (_m, r, g, b) => pack(r!, g!, b!),
  'uint32_t ColorHSV(uint16_t hue, uint8_t saturation = 255, uint8_t value = 255)': (m, hue, saturation, value) => (takes(m, 20, 1), pack(...wheel(hue! / 65536, saturation!, value!))),
  'uint8_t sine8(uint8_t x)': (_m, x) => Math.floor((Math.sin((x! / 128) * Math.PI) + 1) * 127.5 + 0.5),
  'uint8_t gamma8(uint8_t x)': (_m, x) => gamma(x!),
  'uint32_t gamma32(uint32_t color)': (_m, c) => pack(gamma((c! >> 16) & 255), gamma((c! >> 8) & 255), gamma(c! & 255)),
};
const free = (as: (text: string, f: (m: Machine, ...values: number[]) => number) => [string, Functions[string]]): Functions => Object.fromEntries(Object.entries(FREE).map(([text, f]) => as(text, f)));

export const DOTSTAR: Library = {
  functions: free((text, f) => [text.replace(' ', ' Adafruit_DotStar::'), f]),
  classes: {
    Adafruit_DotStar: {
      make: {
        '(uint16_t count, uint8_t type = 9)': (_m: Machine, count: number, type: number) => new Dots(count, SPI_OBJECT, type),
        '(uint16_t count, uint8_t type, SPIClass spi)': (_m: Machine, count: number, type: number, spi: Spi) => new Dots(count, spi, type),
        '(uint16_t count, uint8_t data, uint8_t clock, uint8_t type = 9)': (_m: Machine, count: number, data: number, clock: number, type: number) => new Dots(count, { data, clock }, type),
      },
      methods: {
        'void begin()': (m: Machine, s: Dots) => s.begin(m),
        'void show()': (m: Machine, s: Dots) => s.show(m),
        'void clear()': (_m: Machine, s: Dots) => void s.bytes.fill(0),
        'void setPixelColor(uint16_t n, uint32_t color)': (m: Machine, s: Dots, n: number, color: number) => (s.wait(m, 5), s.paint(n, color)),
        'void setPixelColor(uint16_t n, uint8_t r, uint8_t g, uint8_t b)': (m: Machine, s: Dots, n: number, r: number, g: number, b: number) => (s.wait(m, 5), s.paint(n, pack(r, g, b))),
        'uint32_t getPixelColor(uint16_t n)': (_m: Machine, s: Dots, n: number) => s.get(n),
        'void fill(uint32_t color = 0, uint16_t first = 0, uint16_t count = 0)': (m: Machine, s: Dots, color: number, first: number, count: number) => s.fill(m, color, first, count),
        // Unlike with NeoPixels the stored colors stay as they are.
        'void setBrightness(uint8_t level)': (_m: Machine, s: Dots, level: number) => void (s.scale = (level + 1) & 255),
        'uint8_t getBrightness()': (_m: Machine, s: Dots) => (s.scale - 1) & 255,
        'uint16_t numPixels()': (_m: Machine, s: Dots) => s.count,
        'void updateLength(uint16_t count)': (_m: Machine, s: Dots, count: number) => s.resize(count),
        'void updatePins()': (m: Machine, s: Dots) => ((s.way = SPI_OBJECT), s.begin(m)),
        'void updatePins(uint8_t data, uint8_t clock)': (m: Machine, s: Dots, data: number, clock: number) => ((s.way = { data, clock }), s.begin(m)),
        'uint8_t* getPixels()': (_m: Machine, s: Dots) => new Ref(s.bytes, 0),
        ...free((text, f) => [text, (m: Machine, _s: Dots, ...values: number[]) => f(m, ...values)]),
        'void rainbow(uint16_t first = 0, int8_t rounds = 1, uint8_t saturation = 255, uint8_t value = 255, bool soft = true)': (m: Machine, s: Dots, first: number, rounds: number, saturation: number, value: number, soft: number) => s.rainbow(m, first, rounds, saturation, value, soft),
      },
    },
  },
  constants: Object.fromEntries(ORDERS.map((o) => [`DOTSTAR_${o}`, typeOf(o)])),
  needs: ['SPI.h'],
};

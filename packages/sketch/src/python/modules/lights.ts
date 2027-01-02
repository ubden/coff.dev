import { Tm1637, Ws2812 } from '../../devices/lights.ts';
import { explain, partsAt, type Asked } from '../../libraries/lights-find.ts';
import { shine } from '../../libraries/lights-neopixel.ts';
import { data, field, int, kind, register, type Table } from '../native.ts';
import { wait, type Steps } from '../later.ts';
import type { Runner } from '../runner.ts';
import { Bytes, Class, hinted, INDEX_ERROR, Instance, raise, TYPE_ERROR, VALUE_ERROR, type Value } from '../value.ts';
import { core } from './board.ts';
import { Frame, FRAMEBUFFER } from './framebuf.ts';
import { type Pin, pinObject } from './pins.ts';
import { spiOf, type Spi } from './spi.ts';

/** Lights and digits: neopixel, tm1637 and max7219. */

/** Makes a pin an output. */
const output = (m: Runner, p: Pin, high: boolean): Pin => {
  Object.assign(p, { way: 'OUT', alt: '', out: high ? 1 : 0 });
  p.show(m);
  return p;
};

// ---- colour lights

/** Where red, green, blue and white stand among the bytes of one light. */
const ORDER: readonly number[] = [1, 0, 2, 3];

export class Strip extends Instance {
  readonly pin: Pin;
  readonly n: number;
  readonly bpp: number;
  readonly slow: boolean;
  readonly buf: Bytes;
  /** For lights that want their colours in another order: `np.ORDER = (0, 1, 2)`. */
  order = ORDER;
  /** When a colour was set that has not been sent yet. */
  waiting: number | undefined;
  private done = -Infinity;
  constructor(cls: Class, pin: Pin, n: number, bpp: number, slow: boolean) {
    super(cls);
    this.pin = pin;
    this.n = n;
    this.bpp = bpp;
    this.slow = slow;
    this.buf = new Bytes(new Uint8Array(n * bpp), false);
  }

  private at(i: number): number {
    if (i < -this.n || i >= this.n) hinted(INDEX_ERROR, `${i} numaralı ışık yok: ${this.n} ışık var ve saymak 0'dan başlar, son ışık ${this.n - 1}.`, `There is no light ${i}: there are ${this.n}, and counting starts at 0, so the last one is ${this.n - 1}.`, 'bytearray index out of range');
    return (i < 0 ? i + this.n : i) * this.bpp;
  }
  get(m: Runner, i: number): Value {
    const at = this.at(i);
    return m.tuple(Array.from({ length: this.bpp }, (_, k) => this.buf.data[at + this.order[k]!]!));
  }
  private color(m: Runner, v: Value): number[] {
    const list = m.items(v);
    if (!list) hinted(TYPE_ERROR, 'Renk üç sayıdır: (kırmızı, yeşil, mavi). Örnek: (255, 0, 0)', 'A colour is three numbers: (red, green, blue). Example: (255, 0, 0)', `'${typeof v === 'number' ? 'int' : 'object'}' object isn't subscriptable`);
    if (list!.length < this.bpp) hinted(INDEX_ERROR, `Bu ışıklar için renk ${this.bpp} sayıdır, ${list!.length} sayı verildi.`, `A colour has ${this.bpp} numbers for these lights, but ${list!.length} were given.`, 'tuple index out of range');
    return list!.slice(0, this.bpp).map((x) => int(x) & 255);
  }
  private later(m: Runner): void {
    this.waiting ??= m.time;
    if (m.time - this.waiting > 1e6) m.world.note('neopixel write', 'Renkler ayarlandı ama ışıklara gönderilmedi. Renk satırlarından sonra write() yaz.', 'The colours were set but not sent to the lights. Write write() after the lines with the colours.');
  }
  set(m: Runner, i: number, v: Value): void {
    const at = this.at(i);
    this.color(m, v).forEach((c, k) => (this.buf.data[at + this.order[k]!] = c));
    m.took(20);
    this.later(m);
  }
  fill(m: Runner, v: Value): void {
    const c = this.color(m, v);
    for (let i = 0; i < this.n; i++) c.forEach((x, k) => (this.buf.data[i * this.bpp + this.order[k]!] = x));
    m.took(20 + this.n * this.bpp * 4);
    this.later(m);
  }
  write(m: Runner): void {
    this.waiting = undefined;
    // The lights take a break of 300 us as the end of the data.
    if (m.time < this.done + 300) m.pause(this.done + 300 - m.time);
    const bytes = Array.from(this.buf.data);
    if (shine(core(m), this.pin.n, bytes)) this.compare(m, bytes);
    m.took(bytes.length * 8 * (this.slow ? 2.5 : 1.25));
    this.done = m.time;
  }
  private compare(m: Runner, bytes: number[]): void {
    if (this.bpp === 4 && bytes.some((v, i) => v !== bytes[i - (i % 4)])) m.world.note('neopixel white', 'Renkler yanlış ışıklara gidiyor: program her ışık için dört değer gönderiyor (bpp=4), ama bu ışıkların beyazı yok ve üç değer bekliyor. bpp=4 yazısını sil.', 'The colours go to the wrong lights: the program sends four values for each light (bpp=4), but these have no white of their own and expect three. Take bpp=4 out.');
    const parts = partsAt(core(m), Ws2812, [this.pin.n, (d) => d.data]);
    const there = Math.max(...parts.map((d) => d.count));
    const chained = parts.some((d) => d.next !== undefined && d.site.others(d.next).length > 0);
    if (!chained && this.n < there && bytes.some((b) => b)) m.world.note('neopixel count', `Parçada ${there} ışık var, program ise ${this.n} ışık yazıyor. Gerisi karanlık kalır.`, `The part has ${there} lights, but the program says ${this.n}. The others stay dark.`);
  }
}
/** What a strip of lights can do. */
export const STRIP: Table = {
  n: field((_, s: Strip) => s.n),
  bpp: field((_, s: Strip) => s.bpp),
  buf: field((_, s: Strip) => s.buf),
  '__len__()': (_: Runner, s: Strip) => s.n,
  '__getitem__(i)': (m: Runner, s: Strip, i: Value) => s.get(m, int(i)),
  '__setitem__(i, v)': (m: Runner, s: Strip, i: Value, v: Value) => s.set(m, int(i), v),
  'fill(v)': (m: Runner, s: Strip, v: Value) => s.fill(m, v),
  'write()': (m: Runner, s: Strip) => s.write(m),
};
register('neopixel', {
  NeoPixel: kind(
    'NeoPixel(pin, n, bpp=3, timing=1)',
    (m: Runner, cls: Class, pin: Value, n: Value, bpp: Value, timing: Value) => new Strip(cls, output(m, pinObject(m, pin, (p) => `NeoPixel(Pin(${p}), ${Number(n)})`), false), int(n), int(bpp), !m.truth(timing) && typeof timing !== 'object'),
    {
      ORDER: field(
        (m, s: Strip) => m.tuple([...s.order]),
        (m, s: Strip, v) => {
          const all = (m.items(v) ?? raise(TYPE_ERROR, 'object is not a tuple or list')).map((x) => int(x));
          if (all.length < s.bpp || all.slice(0, s.bpp).some((x) => x < 0 || x >= s.bpp)) hinted(VALUE_ERROR, `Sıra ${s.bpp} sayıdır: kırmızı, yeşil ve mavi bir ışığın kaçıncı baytında dursun, 0'dan sayarak. Örnek: (0, 1, 2)`, `The order has ${s.bpp} numbers: in which byte of a light red, green and blue stand, counted from 0. Example: (0, 1, 2)`, 'bad order');
          s.order = all;
        },
      ),
      pin: field((_, s: Strip) => s.pin),
      ...STRIP,
    },
  ),
});

// ---- four digits

/** Bars of the signs. Bit 0 is the bar on top, then clockwise, bit 6 is the one in the middle. */
const BARS: Record<string, number> = {
  0: 0x3f, 1: 0x06, 2: 0x5b, 3: 0x4f, 4: 0x66, 5: 0x6d, 6: 0x7d, 7: 0x07, 8: 0x7f, 9: 0x6f,
  a: 0x77, b: 0x7c, c: 0x39, d: 0x5e, e: 0x79, f: 0x71, g: 0x3d, h: 0x76, i: 0x06, j: 0x1e, k: 0x76, l: 0x38, m: 0x55,
  n: 0x54, o: 0x3f, p: 0x73, q: 0x67, r: 0x50, s: 0x6d, t: 0x78, u: 0x3e, v: 0x1c, w: 0x2a, x: 0x76, y: 0x6e, z: 0x5b,
  ' ': 0, '-': 0x40, '*': 0x63,
};
const DEGREES = 0x63;
const barsOf = (sign: string): number => {
  const bars = BARS[sign.toLowerCase()];
  if (bars === undefined) hinted(VALUE_ERROR, `Bu ekran "${sign}" gösteremez. Rakamlar, İngilizce harfler, boşluk ve - olur.`, `This display cannot show "${sign}". Digits, plain letters, spaces and - work.`, `Character out of range: ${sign.codePointAt(0)} '${sign}'`);
  return bars!;
};
const clamp = (v: number, low: number, high: number): number => Math.max(low, Math.min(high, v));

class Digits extends Instance {
  readonly clk: Pin;
  readonly dio: Pin;
  bright = 7;
  constructor(cls: Class, clk: Pin, dio: Pin) {
    super(cls);
    this.clk = clk;
    this.dio = dio;
  }
  private send(m: Runner, messages: number[][]): void {
    const asked: Asked<Tm1637>[] = [[this.clk.n, (d) => d.clock], [this.dio.n, (d) => d.data]];
    const parts = partsAt(core(m), Tm1637, ...asked);
    for (const d of parts) for (const bytes of messages) d.receive(bytes);
    if (!parts.length) explain(core(m), Tm1637, 'TM1637', ['CLK', 'DIO'], ...asked);
    // Every step of the wires waits 10 us, and MicroPython needs about as long again.
    m.took(messages.reduce((sum, b) => sum + b.length * 640 + 90, 0));
  }
  write(m: Runner, bars: ArrayLike<number>, place: number): void {
    if (place < 0 || place > 5) raise(VALUE_ERROR, 'Position out of range');
    this.send(m, [[0x40], [0xc0 | place, ...Array.from(bars)], [0x88 | this.bright]]);
  }
  setBright(m: Runner, v: number): void {
    if (v < 0 || v > 7) hinted(VALUE_ERROR, `Parlaklık 0 ile 7 arasında bir sayıdır, ${v} verildi.`, `The brightness is a number from 0 to 7, but ${v} was given.`, 'Brightness out of range');
    this.bright = v;
    this.send(m, [[0x40], [0x88 | v]]);
  }
  show(m: Runner, text: string, colon: boolean): void {
    const bars = this.word(text);
    if (bars.length > 1 && colon) bars[1]! |= 0x80;
    this.write(m, bars.slice(0, 4), 0);
  }
  word = (text: string): number[] => Array.from(text, barsOf);
}
const bytesOf = (bars: readonly number[]): Bytes => new Bytes(Uint8Array.from(bars), false);

register('tm1637', {
  TM1637: kind(
    'TM1637(clk, dio, brightness=7)',
    (m: Runner, cls: Class, clk: Value, dio: Value, bright: Value) => {
      const d = new Digits(cls, output(m, pinObject(m, clk, (p) => `TM1637(clk=Pin(${p}), dio=...)`), false), output(m, pinObject(m, dio, (p) => `TM1637(clk=..., dio=Pin(${p}))`), false));
      d.setBright(m, int(bright));
      return d;
    },
    {
      clk: field((_, d: Digits) => d.clk),
      dio: field((_, d: Digits) => d.dio),
      'brightness(val=None)': (m: Runner, d: Digits, v: Value) => (v === null ? d.bright : d.setBright(m, int(v))),
      'write(segments, pos=0)': (m: Runner, d: Digits, v: Value, place: Value) => d.write(m, m.items(v)?.map(int) ?? data(v), int(place)),
      'encode_digit(digit)': (_: Runner, _d: Digits, v: Value) => BARS[(int(v) & 15).toString(16)]!,
      'encode_char(char)': (_: Runner, _d: Digits, v: Value) => barsOf(String(v)),
      'encode_string(string)': (_: Runner, d: Digits, v: Value) => bytesOf(d.word(String(v))),
      'hex(val)': (m: Runner, d: Digits, v: Value) => d.write(m, d.word((int(v) & 0xffff).toString(16).padStart(4, '0')), 0),
      'number(num)': (m: Runner, d: Digits, v: Value) => d.show(m, String(clamp(int(v), -999, 9999)).padStart(4), false),
      'numbers(num1, num2, colon=True)': (m: Runner, d: Digits, a: Value, b: Value, colon: Value) => {
        const two = (v: Value) => {
          const n = clamp(int(v), -9, 99);
          return n < 0 ? `-${-n}` : String(n).padStart(2, '0');
        };
        d.show(m, two(a) + two(b), m.truth(colon));
      },
      'temperature(num)': (m: Runner, d: Digits, v: Value) => {
        const n = int(v);
        d.show(m, n < -9 ? 'lo' : n > 99 ? 'hi' : String(n).padStart(2), false);
        d.write(m, [DEGREES, BARS['c']!], 2);
      },
      'show(string, colon=False)': (m: Runner, d: Digits, v: Value, colon: Value) => {
        if (typeof v !== 'string') hinted(TYPE_ERROR, 'show(...) bir metin gösterir. Sayı için number(...) yaz.', 'show(...) shows a text. Write number(...) for a number.', "object of type 'int' has no len()");
        d.show(m, v as string, m.truth(colon));
      },
      *'scroll(string, delay=250)'(m: Runner, d: Digits, v: Value, delay: Value): Steps {
        const bars = [0, 0, 0, 0, ...d.word(String(v)), 0, 0, 0, 0];
        for (let i = 0; i + 4 <= bars.length; i++) {
          d.write(m, bars.slice(i, i + 4), 0);
          yield* wait(m.time + int(delay) * 1000);
        }
        return null;
      },
    },
  ),
});

// ---- eight times eight lights

class Matrix extends Frame {
  readonly spi: Spi;
  readonly cs: Pin;
  readonly count: number;
  constructor(cls: Class, spi: Spi, cs: Pin, count: number) {
    super(cls);
    this.spi = spi;
    this.cs = cs;
    this.count = count;
    this.setup(new Uint8Array(8 * count), 8 * count, 8, 3);
  }
  /** Every chip in the row gets a register and its value. */
  send(m: Runner, pairs: number[]): void {
    this.cs.set(m, false);
    this.spi.swap(m, pairs);
    this.cs.set(m, true);
  }
  all(m: Runner, place: number, value: number): void {
    this.send(m, Array.from({ length: this.count }, () => [place, value]).flat());
  }
  show(m: Runner): void {
    for (let y = 0; y < 8; y++) this.send(m, Array.from({ length: this.count }, (_, i) => [y + 1, this.bytes[y * this.count + i]!]).flat());
  }
}
register('max7219', {
  Matrix8x8: kind(
    'Matrix8x8(spi, cs, num)',
    (m: Runner, cls: Class, spi: Value, cs: Value, num: Value) => {
      const x = new Matrix(cls, spiOf(spi, 'SPI(0, sck=Pin(2), mosi=Pin(3))'), output(m, pinObject(m, cs, (p) => `Matrix8x8(spi, Pin(${p}), 1)`), true), Math.max(1, int(num)));
      // Off, no test, all rows, no digits, and on again.
      for (const [place, value] of [[12, 0], [15, 0], [11, 7], [9, 0], [12, 1]] as const) x.all(m, place, value);
      return x;
    },
    {
      num: field((_, x: Matrix) => x.count),
      'brightness(value)': (m: Runner, x: Matrix, v: Value) => {
        const n = int(v);
        if (n < 0 || n > 15) hinted(VALUE_ERROR, `Parlaklık 0 ile 15 arasında bir sayıdır, ${n} verildi.`, `The brightness is a number from 0 to 15, but ${n} was given.`, 'Brightness out of range');
        x.all(m, 10, n);
      },
      'show()': (m: Runner, x: Matrix) => x.show(m),
    } satisfies Table,
    FRAMEBUFFER,
  ),
});

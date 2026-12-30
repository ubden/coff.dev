import { mode, takes, write } from '../core.ts';
import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { drawing, Gfx } from './gfx.ts';
import { Draft, drafts } from './glow-draft.ts';
import { SPI_OBJECT, type Spi } from './spi.ts';
import { Cable } from './tft-cable.ts';

const WIDE = 84;
const TALL = 48;

/** The glass of old Nokia phones. The picture is drawn in the memory of the board, and only the part that changed is sent. */
class Nokia extends Gfx {
  readonly buffer = new Uint8Array((WIDE * TALL) / 8);
  readonly cable: Cable;
  readonly draft = new Draft('display.display()');
  contrast = 40;
  bias = 4;
  /** After this many pictures the chip is set up again, in case it lost its settings. */
  again = 0;
  private count = 0;
  private box = [0, 0, WIDE - 1, TALL - 1];

  constructor(way: ConstructorParameters<typeof Cable>[0], dc: number, cs: number, rst: number) {
    super(WIDE, TALL);
    Object.assign(this, { color: 1, ground: 1 });
    this.cable = new Cable(way, { cs, dc, rst }, 4e6);
  }

  protected dot(x: number, y: number, color: number): void {
    const at = x + (y >> 3) * WIDE;
    if (color) this.buffer[at]! |= 1 << (y & 7);
    else this.buffer[at]! &= ~(1 << (y & 7));
    this.touch(x, y, x, y);
  }

  /** Makes the part that will be sent larger. */
  touch(x0: number, y0: number, x1: number, y1: number): void {
    const [a, b, c, d] = this.box as [number, number, number, number];
    this.box = [Math.min(a, x0), Math.min(b, y0), Math.max(c, x1), Math.max(d, y1)];
  }

  order(m: Machine, ...commands: number[]): void {
    if (!this.cable.begun) return m.world.note('nokia begin', 'Ekran çalışmıyor, çünkü setup içinde display.begin(); yok.', 'The display does not work because display.begin(); is missing in setup.');
    for (const c of commands) this.cable.order(m, c);
  }

  setUp(m: Machine): void {
    const { rst } = this.cable.pins;
    if (rst >= 0) {
      mode(m, rst, 'out');
      write(m, rst, 0);
      m.time += 1000;
      write(m, rst, 1);
    }
    this.setBias(m, this.bias);
    this.setContrast(m, this.contrast);
    this.order(m, 0x20, 0x0c);
  }

  begin(m: Machine, contrast: number, bias: number): number {
    Object.assign(this, { contrast, bias, again: 0, count: 0 });
    this.cable.begin(m);
    this.setUp(m);
    this.box = [0, 0, WIDE - 1, TALL - 1];
    this.show(m);
    this.cable.check(m, 'pcd8544');
    return 1;
  }

  setContrast(m: Machine, value: number): void {
    this.contrast = Math.min(127, value);
    this.order(m, 0x21, 0x80 | this.contrast, 0x20);
    if (this.cable.begun && this.bias === 4 && (this.contrast < 38 || this.contrast > 80))
      m.world.note('nokia contrast', `setContrast(${this.contrast}) ile ${this.contrast < 38 ? 'noktalar görünmez' : 'bütün ekran kararır'}. 50 ile 60 arasında bir sayı dene.`, `With setContrast(${this.contrast}) ${this.contrast < 38 ? 'the dots cannot be seen' : 'the whole display turns dark'}. Try a number between 50 and 60.`);
  }

  setBias(m: Machine, value: number): void {
    this.bias = Math.min(7, value);
    this.order(m, 0x21, 0x10 | this.bias, 0x20);
  }

  show(m: Machine): void {
    if (this.again && ++this.count >= this.again) {
      this.count = 0;
      this.setUp(m);
    }
    const [x0, y0, x1, y1] = this.box as [number, number, number, number];
    for (let page = y0 >> 3; page <= y1 >> 3; page++) {
      this.order(m, 0x40 | page, 0x80 | x0);
      if (!this.cable.begun) return;
      // The pin for commands is high again by now.
      if (x1 >= x0) this.cable.send(m, this.buffer.subarray(page * WIDE + x0, page * WIDE + x1 + 1));
    }
    this.order(m, 0x40);
    this.box = [WIDE - 1, TALL - 1, 0, 0];
  }

  clear(m: Machine): void {
    this.buffer.fill(0);
    this.box = [0, 0, WIDE - 1, TALL - 1];
    [this.x, this.y] = [0, 0];
    takes(m, this.buffer.length * 0.4, 1);
  }

  /** Whether a dot of the turned picture is set. */
  has(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return 0;
    const [i, j] = this.rotation === 0 ? [x, y] : this.rotation === 1 ? [WIDE - 1 - y, x] : this.rotation === 2 ? [WIDE - 1 - x, TALL - 1 - y] : [y, TALL - 1 - x];
    return (this.buffer[i + (j >> 3) * WIDE]! >> (j & 7)) & 1;
  }

  /** Moves the picture. What leaves on one side comes back on the other. */
  shift(m: Machine, dx: number, dy: number): void {
    const { width, height } = this;
    const dots: [number, number][] = [];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (this.has(x, y)) dots.push([x, y]);
    this.buffer.fill(0);
    this.draw(m, () => {
      for (const [x, y] of dots) this.pixel((((x + dx) % width) + width) % width, (((y + dy) % height) + height) % height, 1);
    });
    this.box = [0, 0, WIDE - 1, TALL - 1];
    takes(m, WIDE * TALL * 5, WIDE * TALL * 0.05);
  }
}

/** This library turns the picture the other way round than the other ones of Adafruit. */
const turned = (r: number): number => (4 - (r & 3)) & 3;

export const PCD8544: Library = {
  classes: {
    Adafruit_PCD8544: {
      make: {
        '(int8_t sclk, int8_t din, int8_t dc, int8_t cs, int8_t rst)': (_m: Machine, clock: number, out: number, dc: number, cs: number, rst: number) => new Nokia({ clock, out }, dc, cs, rst),
        '(int8_t dc, int8_t cs, int8_t rst)': (_m: Machine, dc: number, cs: number, rst: number) => new Nokia(SPI_OBJECT, dc, cs, rst),
        '(int8_t dc, int8_t cs, int8_t rst, SPIClass spi)': (_m: Machine, dc: number, cs: number, rst: number, spi: Spi) => new Nokia(spi, dc, cs, rst),
      },
      methods: {
        ...drafts((d: Nokia) => d.draft, drawing),
        'void setRotation(uint8_t rotation)': (_m: Machine, d: Nokia, r: number) => void (d.rotation = turned(r)),
        'uint8_t getRotation()': (_m: Machine, d: Nokia) => turned(d.rotation),
        'bool begin(uint8_t contrast = 40, uint8_t bias = 4)': (m: Machine, d: Nokia, contrast: number, bias: number) => d.begin(m, contrast, bias),
        'void initDisplay()': (m: Machine, d: Nokia) => d.setUp(m),
        'void command(uint8_t c)': (m: Machine, d: Nokia, c: number) => d.order(m, c),
        'void data(uint8_t c)': (m: Machine, d: Nokia, c: number) => void d.cable.send(m, [c]),
        'void setContrast(uint8_t value)': (m: Machine, d: Nokia, v: number) => d.setContrast(m, v),
        'uint8_t getContrast()': (_m: Machine, d: Nokia) => d.contrast,
        'void setBias(uint8_t value)': (m: Machine, d: Nokia, v: number) => d.setBias(m, v),
        'uint8_t getBias()': (_m: Machine, d: Nokia) => d.bias,
        'void setReinitInterval(uint8_t pictures)': (_m: Machine, d: Nokia, n: number) => void (d.again = n),
        'uint8_t getReinitInterval()': (_m: Machine, d: Nokia) => d.again,
        'void updateBoundingBox(uint8_t x0, uint8_t y0, uint8_t x1, uint8_t y1)': (_m: Machine, d: Nokia, a: number, b: number, c: number, e: number) => d.touch(a, b, c, e),
        'void display()': (m: Machine, d: Nokia) => (d.draft.done(), d.show(m)),
        'void clearDisplay()': (m: Machine, d: Nokia) => d.clear(m),
        'void invertDisplay(bool on)': (m: Machine, d: Nokia, on: number) => d.order(m, 0x20, on ? 0x0d : 0x0c),
        'bool getPixel(int16_t x, int16_t y)': (_m: Machine, d: Nokia, x: number, y: number) => d.has(x, y),
        'void scroll(int8_t x, int8_t y)': (m: Machine, d: Nokia, x: number, y: number) => d.shift(m, x, y),
      },
    },
  },
  constants: {
    BLACK: 1, WHITE: 0, LCDWIDTH: WIDE, LCDHEIGHT: TALL,
    PCD8544_POWERDOWN: 4, PCD8544_ENTRYMODE: 2, PCD8544_EXTENDEDINSTRUCTION: 1, PCD8544_DISPLAYBLANK: 0, PCD8544_DISPLAYNORMAL: 4, PCD8544_DISPLAYALLON: 1, PCD8544_DISPLAYINVERTED: 5,
    PCD8544_FUNCTIONSET: 0x20, PCD8544_DISPLAYCONTROL: 8, PCD8544_SETYADDR: 0x40, PCD8544_SETXADDR: 0x80, PCD8544_SETTEMP: 4, PCD8544_SETBIAS: 0x10, PCD8544_SETVOP: 0x80,
  },
  needs: ['Adafruit_GFX.h', 'SPI.h'],
};

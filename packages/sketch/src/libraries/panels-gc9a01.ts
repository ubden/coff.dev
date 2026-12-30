import type { Functions, Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { drawing } from './gfx.ts';
import { BGR, MV, MX, MY, Shown, tftMethods, words, type Step, type Turn, type Way } from './panels-display.ts';
import { SPI_OBJECT, type Spi } from './spi.ts';
import { Cable } from './tft-cable.ts';

/** Both libraries use the same four directions: the first column of these displays lies at the right. */
const TURNS: readonly Turn[] = [[MX | BGR, 0, 0], [MV | BGR, 0, 0], [MY | BGR, 0, 0], [MX | MY | MV | BGR, 0, 0]];
/** The glass is dark without a picture, so its colors are sent the other way round: 0x21. */
const WAKE: readonly Step[] = [[0xb6, 0x00, 0x00], [0x36, MX | BGR], [0x3a, 0x05], [0x21], [0x11], 150, [0x29], 150];

const make = (way: Way, cs: number, dc: number, rst: number) => new Shown('gc9a01', 'tft.begin();', 240, 240, new Cable(way, { cs, dc, rst }, 24e6));

const ways: Functions = {
  '(int8_t cs, int8_t dc, int8_t rst = -1)': (_m: Machine, cs: number, dc: number, rst: number) => make(SPI_OBJECT, cs, dc, rst),
  '(int8_t cs, int8_t dc, int8_t mosi, int8_t sclk, int8_t rst = -1, int8_t miso = -1)': (_m: Machine, cs: number, dc: number, out: number, clock: number, rst: number) => make({ clock, out }, cs, dc, rst),
  '(SPIClass spi, int8_t dc, int8_t cs = -1, int8_t rst = -1)': (_m: Machine, spi: Spi, dc: number, cs: number, rst: number) => make(spi, cs, dc, rst),
};

const COLORS = { BLACK: 0x0000, NAVY: 0x000f, DARKGREEN: 0x03e0, DARKCYAN: 0x03ef, MAROON: 0x7800, PURPLE: 0x780f, OLIVE: 0x7be0, LIGHTGREY: 0xc618, DARKGREY: 0x7bef, BLUE: 0x001f, GREEN: 0x07e0, CYAN: 0x07ff, RED: 0xf800, MAGENTA: 0xf81f, YELLOW: 0xffe0, WHITE: 0xffff, ORANGE: 0xfd20, GREENYELLOW: 0xafe5, PINK: 0xfc18 };

/** The round display GC9A01 with the library of Adafruit. */
export const GC9A01A: Library = {
  classes: {
    Adafruit_GC9A01A: {
      make: ways,
      methods: {
        ...drawing,
        ...tftMethods,
        'void begin(uint32_t hertz = 0)': (m: Machine, d: Shown, hertz: number) => {
          if (hertz) d.cable.hertz = hertz;
          // Without a reset pin the library restarts the chip with a command.
          d.start(m, [100, 100, 200], [...(d.cable.pins.rst < 0 ? [[0x01], 150] : []), ...WAKE], TURNS);
        },
      },
    },
  },
  constants: { ...words('GC9A01A_', COLORS), GC9A01A_TFTWIDTH: 240, GC9A01A_TFTHEIGHT: 240, GC9A01A_SLPIN: 0x10, GC9A01A_SLPOUT: 0x11, GC9A01A_INVOFF: 0x20, GC9A01A_INVON: 0x21, GC9A01A_DISPOFF: 0x28, GC9A01A_DISPON: 0x29 },
  needs: ['Adafruit_GFX.h', 'SPI.h'],
};

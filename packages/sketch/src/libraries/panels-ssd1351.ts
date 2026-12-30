import type { Functions, Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { drawing } from './gfx.ts';
import { Shown, tftMethods, type Step, type Way } from './panels-display.ts';
import { SPI_OBJECT, type Spi } from './spi.ts';
import { Cable } from './tft-cable.ts';

/** Command 0xA0 for each direction: colors of 16 bits with red first, then where the columns and lines begin. */
const WALKS = [0x74, 0x77, 0x66, 0x65];
/** Opens the closed commands, chooses clock, lines, voltages and currents, and switches the light of the dots on. */
const WAKE: readonly Step[] = [[0xfd, 0x12], [0xfd, 0xb1], [0xae], [0xb3, 0xf1], [0xca, 127], [0xa2, 0], [0xb5, 0], [0xab, 1], [0xb1, 0x32], [0xbe, 0x05], [0xa6], [0xc1, 0xc8, 0x80, 0xc8], [0xc7, 0x0f], [0xb4, 0xa0, 0xb5, 0x55], [0xb6, 0x01], [0xaf]];

/** A display with the chip SSD1351, which has other commands for direction, inverting and switching off. */
export class SsdShown extends Shown {
  constructor(call: string, wide: number, tall: number, cable: Cable) {
    super('ssd1351', call, wide, tall, cable);
  }

  override turn(m: Machine, rotation: number): void {
    this.rotation = rotation & 3;
    if (!this.cable.begun) return;
    this.order(m, 0xa0, WALKS[this.rotation]!);
    // On a glass with fewer lines the first two directions begin further down in the memory.
    this.order(m, 0xa1, this.rotation < 2 ? this.tall & 127 : 0);
  }

  wake(m: Machine, rotation = 0): void {
    this.start(m, [100, 100, 200], WAKE, [], rotation);
  }
  invert(m: Machine, on: boolean): void {
    this.order(m, on ? 0xa7 : 0xa6);
  }
  light(m: Machine, on: boolean): void {
    this.order(m, on ? 0xaf : 0xae);
  }
}

const make = (w: number, h: number, way: Way, cs: number, dc: number, rst: number) => new SsdShown('tft.begin();', w, h, new Cable(way, { cs, dc, rst }, 8e6));

const ways: Functions = {
  '(uint16_t w, uint16_t h, SPIClass spi, int8_t cs, int8_t dc, int8_t rst = -1)': (_m: Machine, w: number, h: number, spi: Spi, cs: number, dc: number, rst: number) => make(w, h, spi, cs, dc, rst),
  '(uint16_t w, uint16_t h, int8_t cs, int8_t dc, int8_t mosi, int8_t sclk, int8_t rst = -1)': (_m: Machine, w: number, h: number, cs: number, dc: number, out: number, clock: number, rst: number) => make(w, h, { clock, out }, cs, dc, rst),
  '(int8_t cs, int8_t dc, int8_t rst = -1)': (_m: Machine, cs: number, dc: number, rst: number) => make(128, 128, SPI_OBJECT, cs, dc, rst),
  '(int8_t cs, int8_t dc, int8_t mosi, int8_t sclk, int8_t rst = -1)': (_m: Machine, cs: number, dc: number, out: number, clock: number, rst: number) => make(128, 128, { clock, out }, cs, dc, rst),
};

/** The color OLED SSD1351 with the library of Adafruit. */
export const SSD1351: Library = {
  classes: {
    Adafruit_SSD1351: {
      make: ways,
      methods: {
        ...drawing,
        ...tftMethods,
        'void begin(uint32_t hertz = 0)': (m: Machine, d: SsdShown, hertz: number) => {
          if (hertz) d.cable.hertz = hertz;
          d.wake(m);
        },
        'void invertDisplay(bool on)': (m: Machine, d: SsdShown, on: number) => d.invert(m, !!on),
        'void invert(bool on)': (m: Machine, d: SsdShown, on: number) => d.invert(m, !!on),
        'void enableDisplay(bool on)': (m: Machine, d: SsdShown, on: number) => d.light(m, !!on),
      },
    },
  },
  constants: { SSD1351WIDTH: 128, SSD1351HEIGHT: 128 },
  needs: ['Adafruit_GFX.h', 'SPI.h'],
};

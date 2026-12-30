import { mode, write } from '../core.ts';
import type { Machine } from '../machine.ts';
import { outputs, shift, type Spi } from './spi.ts';
import { Cable } from './tft-cable.ts';

/** Bits in a second that the library U8g2 asks these chips for. */
const PACE = { st7920: 1e6, pcd8544: 4e6 };

/**
 * Displays without I2C for the library U8g2: how each chip is started and gets its picture. The picture
 * is the one of U8g2 here: rows of bytes, each byte eight dots high with the top one in the lowest bit.
 */
export class Glass {
  readonly kind: 'st7920' | 'pcd8544';
  readonly wide: number;
  readonly tall: number;
  private readonly way: Spi | { clock: number; out: number };
  private readonly cs: number;
  private readonly reset: number;
  private readonly cable: Cable;

  /** Pins as U8g2 counts them: 255 is none. */
  constructor(kind: 'st7920' | 'pcd8544', way: Spi | { clock: number; out: number }, pins: { cs: number; dc?: number; reset: number }) {
    const real = (n: number | undefined) => (n === undefined || n === 255 ? -1 : n);
    this.kind = kind;
    [this.wide, this.tall] = kind === 'st7920' ? [128, 64] : [84, 48];
    this.way = way;
    this.cs = real(pins.cs);
    this.reset = real(pins.reset);
    this.cable = new Cable(way, { cs: this.cs, dc: real(pins.dc), rst: this.reset }, PACE[kind]);
  }

  /** Bytes for the ST7920. It listens while its select pin is 1, and every byte is sent in two halves. */
  private halves(m: Machine, data: boolean, bytes: ArrayLike<number>): void {
    const { way, cs } = this;
    const all = [data ? 0xfa : 0xf8];
    for (let i = 0; i < bytes.length; i++) all.push(bytes[i]! & 0xf0, (bytes[i]! << 4) & 0xf0);
    if (cs >= 0) write(m, cs, 1);
    if ('swap' in way) {
      const { sck, mosi, miso } = way.of(m).pins;
      shift(m, { clock: sck ?? -1, out: mosi, in: miso }, all, Math.min(PACE.st7920, m.world.chip.kind === 'avr' ? 1e6 : PACE.st7920));
    } else shift(m, way, all, m.world.chip.kind === 'avr' ? 60_000 : PACE.st7920);
    if (cs >= 0) write(m, cs, 0);
  }

  private orders(m: Machine, ...bytes: number[]): void {
    for (const b of bytes) {
      if (this.kind === 'st7920') {
        this.halves(m, false, [b]);
        m.time += 72;
      } else this.cable.order(m, b);
    }
  }

  start(m: Machine): void {
    const { kind, cs, reset, way, cable } = this;
    if (kind === 'st7920') {
      outputs(m, undefined, ...(cs >= 0 ? [cs] : []), ...('swap' in way ? [] : [way.clock, way.out]));
      if (cs >= 0) write(m, cs, 0);
      if ('swap' in way) way.begin(m);
      if (reset >= 0) mode(m, reset, 'out');
      for (const level of [1, 0, 1] as const) {
        if (reset >= 0) write(m, reset, level);
        m.time += 100_000;
      }
      this.orders(m, 0x38, 0x08, 0x06, 0x02, 0x01);
      m.time += 10_000;
      return;
    }
    cable.begin(m);
    cable.reset(m, 100, 100, 100);
    cable.check(m, kind);
    this.orders(m, 0x21, 0x06, 0x13, 0xc0, 0x20, 0x08, 0x24);
  }

  sleep(m: Machine, on: boolean): void {
    if (this.kind === 'st7920') this.orders(m, 0x38, ...(on ? [0x08, 0x34, 0x01] : [0x0c]));
    else this.orders(m, 0x20, ...(on ? [0x08, 0x24] : [0x0c]));
  }

  /** `value`: 0 to 255. The ST7920 has a small screw for that instead. */
  contrast(m: Machine, value: number): void {
    if (this.kind === 'pcd8544') this.orders(m, 0x21, 0x80 | (value >> 1), 0x20);
  }

  /** Sends `count` rows of bytes from the row `page` on, and of each row `wide` bytes from the byte `from` on. */
  show(m: Machine, picture: ArrayLike<number>, page: number, count: number, from = 0, wide = this.wide): void {
    const end = Math.min(this.tall >> 3, page + count);
    const right = Math.min(this.wide, from + wide);
    if (this.kind === 'pcd8544') {
      for (let p = page; p < end; p++) {
        this.orders(m, 0x20, 0x40 | p, 0x80 | from);
        this.cable.send(m, Array.from({ length: right - from }, (_, i) => picture[p * this.wide + from + i]!));
      }
      return;
    }
    // This chip keeps rows of sixteen dots side by side.
    const [first, last] = [from >> 4, (right + 15) >> 4];
    this.orders(m, 0x3e);
    for (let y = page * 8; y < end * 8; y++) {
      this.orders(m, 0x80 | (y & 31), 0x80 | ((y >> 5) * 8 + first));
      const row: number[] = [];
      for (let x = first * 16; x < last * 16; x += 8) {
        let byte = 0;
        for (let i = 0; i < 8; i++) byte = (byte << 1) | ((picture[(y >> 3) * this.wide + x + i]! >> (y & 7)) & 1);
        row.push(byte);
      }
      this.halves(m, true, row);
    }
  }
}

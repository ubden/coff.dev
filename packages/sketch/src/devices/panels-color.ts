import { itemScreens } from '@coff/catalog';
import { Canvas, type Site } from './device.ts';
import { Bits } from './glow-screen.ts';
import { Panel } from './tft-panel.ts';

/** What differs between the chips and the glass on them, in the same words as in tft-panel.ts. */
export interface Glass {
  wide: number;
  tall: number;
  right: boolean;
  bottom: boolean;
  bgr: boolean;
  ips: boolean;
  /** Where the glass begins in an upright picture of the whole memory. In the middle if nothing is said. */
  left?: number;
  top?: number;
}

/** The place of the memory on the glass, for the two new chips while bits 5 and 6 of the command 0xB6 are 0. */
const GLASSES: Record<string, Readonly<Glass>> = {
  gc9a01: { wide: 240, tall: 240, right: true, bottom: false, bgr: true, ips: true },
  ili9488: { wide: 320, tall: 480, right: true, bottom: false, bgr: true, ips: false },
  // Its memory lies, as the glass does. The picture of the program stands on it without any turning.
  ili9342: { wide: 320, tall: 240, right: false, bottom: false, bgr: true, ips: true },
  st7735: { wide: 128, tall: 160, right: true, bottom: true, bgr: false, ips: false },
  // Two pins of the chip tell it which glass it drives. With this one it walks through 132 x 132 places.
  'st7735 128x128': { wide: 132, tall: 132, right: true, bottom: true, bgr: true, ips: false, left: 2, top: 3 },
  // The newer glass of the smallest size.
  'st7735 80x160 ips': { wide: 132, tall: 162, right: true, bottom: true, bgr: true, ips: true },
  st7789: { wide: 240, tall: 320, right: false, bottom: false, bgr: false, ips: true },
  // The square glass hangs at the first line, the others in the middle.
  'st7789 240x240': { wide: 240, tall: 320, right: false, bottom: false, bgr: false, ips: true, top: 0 },
};

/** The part as a panel sees it that only knows the chips of its own file: with the name of one of them. */
export const known = (site: Site): Site => Object.create(site, { item: { value: { ...site.item, works: { ...site.item.works!, as: 'st7789' } } } }) as Site;

/**
 * Color displays that need more than tft-panel.ts has: the chips GC9A01 (round) and ILI9488, and glass
 * that shows only a part of the memory of an ST7735 or ST7789. All of them understand the same commands,
 * so nearly everything is done there. The ILI9488 counts its colors in another way.
 * Left out: its answers over SDO, and rows that begin further down with the rest of the command 0xB6.
 */
export class WidePanel extends Panel {
  private readonly wires = new Bits();
  private pane!: Glass;
  private born!: Readonly<Glass>;
  /** The picture of the whole memory, and what the glass shows of it. */
  private whole!: Canvas;
  private picked!: Canvas;
  private corner = 0;
  /** First column on a round glass, for each row. */
  private readonly rim: number[] | undefined;
  private cut = -1;
  /** The last command. */
  protected last = 0;
  private count = 0;
  /** The ILI9488 is set to three bits for a color, two of them in each byte. */
  private pairs = false;

  /** `own`: its place in the memory, for a class that knows more than the table. */
  constructor(site: Site, own?: Readonly<Glass>) {
    super(known(site));
    const { as: kind, glass: sort } = site.item.works!;
    const screen = itemScreens(site.item)[0];
    const name = `${kind} ${screen?.pixels.join('x')}`;
    Object.assign(this, { site, kind });
    this.fit(own ?? GLASSES[`${name} ${sort}`] ?? GLASSES[name] ?? GLASSES[kind]!);
    const { width: w, height: h } = this.picked;
    const r = w / 2;
    if (screen?.round) this.rim = Array.from({ length: h }, (_, y) => Math.ceil(r - 0.5 - Math.sqrt(Math.max(0, r * r - (y + 0.5 - r) ** 2))));
  }

  /** Lays a memory of this size behind the glass. */
  protected fit(first: Readonly<Glass>): void {
    const glass = { ...first };
    const { wide, tall } = glass;
    const [w, h] = itemScreens(this.site.item)[0]?.pixels ?? [wide, tall];
    const whole = new Canvas(wide, tall);
    Object.assign(this, { glass, size: [wide, tall], ram: new Uint32Array(wide * tall), canvas: whole, dots: new Uint32Array(whole.pixels.buffer) });
    this.born = first;
    this.pane = glass;
    this.whole = whole;
    const { left = (wide - w) >> 1, top = (tall - h) >> 1 } = glass;
    this.corner = top * wide + left;
    this.picked = w === wide && h === tall ? whole : new Canvas(w, h);
    this.cut = -1;
  }

  /** Programs may also move the wires one by one. */
  override edge(pin: string, high: boolean): void {
    super.edge(pin, high);
    const byte = this.wires.edge(this, this.ports[0], pin, high);
    if (byte !== undefined) this.swap(byte, this.ports[0]!);
  }

  protected override restart(): void {
    super.restart();
    this.last = 0;
    this.pairs = false;
    this.turnGlass(0);
  }

  /** Command 0xB6 chooses at which end the lines and the columns begin. */
  private turnGlass(byte: number): void {
    this.pane.right = this.born.right !== ((byte & 0x20) !== 0);
    this.pane.bottom = this.born.bottom !== ((byte & 0x40) !== 0);
  }

  protected override order(byte: number): void {
    const { pairs } = this;
    super.order(byte);
    // The number of bits survives a restart with 0x01, as in the other panels.
    if (byte === 0x01) this.pairs = pairs;
    this.last = byte;
    this.count = 0;
  }

  protected override data(byte: number): number | undefined {
    const n = this.count++;
    if (this.last === 0xb6 && n === 1 && (this.kind === 'gc9a01' || this.kind === 'ili9488')) this.turnGlass(byte);
    if (this.kind !== 'ili9488') return super.data(byte);
    if (this.last === 0x3a) {
      if (n) return undefined;
      const form = byte & 7;
      if (form === 1 || form === 6) this.pairs = form === 1;
      // Over SPI this chip takes 3 or 18 bits for a color. Asked for 16 it stays as it was.
      return form === 6 ? super.data(byte) : undefined;
    }
    if ((this.last === 0x2c || this.last === 0x3c) && this.pairs) {
      for (const bit of [32, 16, 8, 4, 2, 1]) super.data(byte & bit ? 255 : 0);
      return undefined;
    }
    return super.data(byte);
  }

  /** `count` times a color of 16 bits that the library has already turned into three bytes. */
  floodWide(color: number, count: number): void {
    this.widely(() => super.flood(color, count));
  }

  pourWide(colors: ArrayLike<number>, count: number): void {
    this.widely(() => super.pour(colors, count));
  }

  /** The bytes do not have to be cut and put together again: the result is the same. */
  private widely(what: () => void): void {
    if (this.pairs) return;
    Object.assign(this, { bits: 16 });
    what();
    Object.assign(this, { bits: 18 });
  }

  override picture(): Canvas | undefined {
    if (!super.picture()) return undefined;
    const { whole, picked, rim } = this;
    if (this.cut === whole.version) return picked;
    this.cut = whole.version;
    const { width, height } = picked;
    const dots = new Uint32Array(picked.pixels.buffer);
    if (picked !== whole) {
      const from = new Uint32Array(whole.pixels.buffer);
      for (let y = 0; y < height; y++) {
        const at = this.corner + y * whole.width;
        dots.set(from.subarray(at, at + width), y * width);
      }
      picked.version++;
    }
    if (rim)
      for (let y = 0; y < height; y++) {
        dots.fill(0, y * width, y * width + rim[y]!);
        dots.fill(0, (y + 1) * width - rim[y]!, (y + 1) * width);
      }
    return picked;
  }
}

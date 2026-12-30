import type { Item } from '@coff/catalog';
import type { Picture } from '@coff/project';
import { Canvas } from './device.ts';
import { SlowScreen } from './glow-screen.ts';

const COLUMNS = 84;
const PAGES = 6;
/** Colors of the glass: without a light, and with the light behind it. */
const GLASS = 0xa9b5a0;
const LIGHTS = { white: 0xdfeef2, blue: 0x5fa8f0, green: 0xb4e04e, red: 0xf07a5f } as const;
const INK = 0x1c2622;

/** What the drawing says about the glass. */
interface Glass {
  pixels: [number, number];
  shines?: string;
  /** Radius of the corners, in dots. */
  corner?: number;
}
const glassOf = ({ drawing }: Item): Glass => (drawing.find((p) => p.use === 'screen') as unknown as Glass | undefined) ?? { pixels: [COLUMNS, PAGES * 8] };

/** One number between two, for each of the three bytes of a color. */
const mix = (a: number, b: number, share: number): number => [16, 8, 0].reduce((sum, s) => sum | (Math.round(((a >> s) & 255) * (1 - share) + ((b >> s) & 255) * share) << s), 0);

/**
 * PCD8544, the chip behind the glass of old Nokia phones: 84 x 48 dots, eight of them in a byte. The
 * glass only blocks light, so it can be read in daylight without the light behind it. How dark a dot
 * gets depends on the voltage that the program sets. The change of this voltage with the temperature
 * is taken over but has no effect here.
 */
export class Pcd8544 extends SlowScreen {
  private readonly ram = new Uint8Array(COLUMNS * PAGES);
  private readonly glass = glassOf(this.site.item);
  /** The glass may be larger than the field of dots, and the light behind it shines there too. */
  private readonly canvas = new Canvas(...this.glass.pixels);
  private readonly lit = LIGHTS[this.glass.shines as keyof typeof LIGHTS] ?? LIGHTS.white;
  private drawn = '';
  /** Until the first reset the chip does not know what it is doing. */
  private ready = false;
  private asleep = true;
  private upright = false;
  private extended = false;
  private mode = 0;
  private x = 0;
  private y = 0;
  private bias = 0;
  private volts = 0;

  override start(): void {
    super.start();
    // Nothing is said about the picture in the memory after switching on.
    for (let i = 0; i < this.ram.length; i++) this.ram[i] = (i * 57 + (i >> 4) * 139 + 41) & 255;
    this.ready = this.held;
    this.eat();
  }

  override feel(): void {
    super.feel();
    // On the reset pin of a board it gets its reset together with the board.
    const pin = this.job('reset');
    if (this.held || (pin !== undefined && this.site.others(pin).some((c) => /^(RST|RESET|EN|RUN)\d*$/.test(c.pin)))) this.ready = true;
    this.version++;
  }

  override edge(pin: string, high: boolean): void {
    super.edge(pin, high);
    if (pin === this.job('reset')) this.ready = true;
    if (pin === this.job('light')) this.version++;
  }

  protected restart(): void {
    Object.assign(this, { asleep: true, upright: false, extended: false, mode: 0, x: 0, y: 0, bias: 0, volts: 0 });
    this.version++;
    this.eat();
  }

  /** The chip alone: 240 millionths of an ampere awake, 1.5 asleep. The light has its own pin. */
  private eat(): void {
    this.site.load(this.asleep ? 1.5e-6 : 240e-6);
  }

  protected order(c: number): void {
    if (!this.ready) return;
    this.version++;
    if ((c & 0xf8) === 0x20) {
      this.asleep = (c & 4) > 0;
      this.upright = (c & 2) > 0;
      this.extended = (c & 1) > 0;
      this.eat();
    } else if (this.extended) {
      if (c & 0x80) this.volts = c & 127;
      else if ((c & 0xf8) === 0x10) this.bias = c & 7;
    } else if (c & 0x80) {
      if ((c & 127) < COLUMNS) this.x = c & 127;
    } else if ((c & 0xf8) === 0x40) {
      if ((c & 7) < PAGES) this.y = c & 7;
    } else if ((c & 0xf8) === 0x08) this.mode = c & 5;
  }

  protected data(byte: number): undefined {
    if (!this.ready) return;
    this.ram[this.y * COLUMNS + this.x] = byte;
    this.version++;
    if (this.upright) {
      if (++this.y === PAGES) {
        this.y = 0;
        this.x = (this.x + 1) % COLUMNS;
      }
    } else if (++this.x === COLUMNS) {
      this.x = 0;
      this.y = (this.y + 1) % PAGES;
    }
  }

  /** How dark a dot is that is on, and one that is off. Too much voltage makes all of them dark. */
  get ink(): [on: number, off: number] {
    if (this.asleep || !this.volts || !this.ready) return [0, 0];
    // The rows get their turn one after the other, so each dot sees a mixture of voltages.
    const steps = 11 - this.bias;
    const high = 3.06 + 0.06 * this.volts;
    const rest = 47 / steps ** 2;
    // With 75, the number of the best known example, a text can still be read on the dark glass.
    const dark = (peak: number) => Math.min(1, Math.max(0, (high * Math.sqrt((peak ** 2 + rest) / 48) - 1.08) / 0.3));
    return [dark(1), dark((steps - 2) / steps)];
  }

  override picture(): Picture | undefined {
    const pin = this.job('light');
    const light = pin === undefined ? 0 : (this.site.level(pin) ?? 0);
    const stamp = `${this.version} ${light}`;
    if (stamp === this.drawn) return this.canvas;
    this.drawn = stamp;
    const { ram, canvas, mode } = this;
    const ground = mix(GLASS, this.lit, Math.min(1, light) ** (1 / 2.2));
    const [on, off] = this.ink.map((share) => mix(ground, INK, share)) as [number, number];
    const { width, height } = canvas;
    const [left, top] = [(width - COLUMNS) >> 1, (height - PAGES * 8) >> 1];
    const r = this.glass.corner ?? 0;
    for (let j = 0; j < height; j++)
      for (let i = 0; i < width; i++) {
        const [x, y] = [i - left, j - top];
        const [dx, dy] = [Math.max(r - i, i - (width - 1 - r), 0), Math.max(r - j, j - (height - 1 - r), 0)];
        const inside = x >= 0 && y >= 0 && x < COLUMNS && y < PAGES * 8;
        const bit = inside && ((ram[(y >> 3) * COLUMNS + x]! >> (y & 7)) & 1) === 1;
        const dark = mode === 0 ? false : mode === 1 ? true : bit !== (mode === 5);
        canvas.set(i, j, !inside ? ground : dark ? on : off, Math.hypot(dx, dy) > r ? 0 : 255);
      }
    canvas.version++;
    return canvas;
  }
}

import { itemScreens } from '@coff/catalog';
import { Canvas, type Site } from './device.ts';
import { Bits } from './glow-screen.ts';
import { known } from './panels-color.ts';
import { Panel } from './tft-panel.ts';

/** Commands that stay closed until 0xFD 0xB1 opens them. */
const CLOSED = new Set([0xa2, 0xb1, 0xb3, 0xbb, 0xbe, 0xc1]);
/** Strength of the colors A, B and C after switching on. On these displays they are blue, green and red. */
const STRENGTH = [0x8a, 0x51, 0x8a];

/**
 * The color OLED chip SSD1351. It has other commands than the TFT chips, but its memory works alike:
 * windows, directions, colors of 16 or 18 bits. So its commands are told to a panel in the panel's words.
 * Left out: the tables for shades of gray, a program that drives fewer lines than 128, rolling text sideways.
 */
export class OledPanel extends Panel {
  /** The memory of the chip has these lines. */
  private readonly pane = { wide: 128, tall: 128, right: false, bottom: true, bgr: true, ips: true, spare: 0 };
  private readonly wires = new Bits();
  private readonly picked: Canvas;
  private readonly shown: Uint32Array;
  private last = 0;
  private list: number[] = [];
  private open = false;
  private locked = false;
  private cols: [number, number] = [0, 127];
  private rows: [number, number] = [0, 127];
  /** Lines are counted before columns. */
  private down = false;
  /** Colors of 18 bits, in three bytes. */
  private deep = false;
  private line = 0;
  private offset = 0x60;
  private mode = 0xa6;
  private lit = false;
  /** Set currents: 1 is the strongest for all colors together. */
  private master = 1;
  private strength = STRENGTH;
  private stamp = -1;

  constructor(site: Site) {
    super(known(site));
    const { pane } = this;
    const canvas = new Canvas(...(itemScreens(site.item)[0]?.pixels ?? [128, 128]));
    this.picked = canvas;
    // A glass with fewer lines has them at the first outputs of the chip.
    pane.spare = pane.tall - canvas.height;
    this.shown = new Uint32Array(canvas.pixels.buffer);
    Object.assign(this, { site, kind: 'ssd1351', glass: pane, size: [canvas.width, canvas.height], ram: new Uint32Array(pane.wide * pane.tall), canvas, dots: this.shown });
  }

  override start(): void {
    super.start();
    // The noise stays, but this chip waits for colors of 16 bits.
    Object.assign(this, { bits: 16, walk: 0 });
  }

  /** Programs may also move the wires one by one. */
  override edge(pin: string, high: boolean): void {
    super.edge(pin, high);
    const byte = this.wires.edge(this, this.ports[0], pin, high);
    if (byte !== undefined) this.swap(byte, this.ports[0]!);
  }

  protected override restart(): void {
    super.restart();
    Object.assign(this, { last: 0, list: [], open: false, locked: false, cols: [0, 127], rows: [0, 127], down: false, deep: false, line: 0, offset: 0x60, mode: 0xa6, lit: false, master: 1, strength: STRENGTH, bits: 16, walk: 0, asleep: false });
    this.pane.bottom = true;
    this.settle();
  }

  protected override order(byte: number): void {
    this.last = byte;
    this.list = [];
    if (this.locked && byte !== 0xfd) this.last = 0;
    else if (byte === 0x5c) super.order(0x3c);
    else if (byte >= 0xa4 && byte <= 0xa7) this.mode = byte;
    else if (byte === 0xae || byte === 0xaf) this.lit = byte === 0xaf;
    this.settle();
  }

  /** What a panel needs to know for the picture. */
  private settle(): void {
    const first = (this.line + this.offset) & 127;
    Object.assign(this, { on: this.lit && this.mode !== 0xa4, inverse: this.mode !== 0xa7, first });
    this.version++;
  }

  protected override data(byte: number): number | undefined {
    const { last, list } = this;
    if (last === 0x5c) return super.data(this.deep ? byte << 2 : byte);
    if (list.length > 8 || (CLOSED.has(last) && !this.open)) return undefined;
    list.push(byte);
    const [a = 0, b = 0, c = 0] = list;
    const n = list.length;
    if (last === 0x15 && n === 2) this.span(true, a & 127, b & 127);
    else if (last === 0x75 && n === 2) this.span(false, a & 127, b & 127);
    else if (last === 0xa0 && n === 1) this.remap(a);
    else if (last === 0xa1 && n === 1) this.line = a & 127;
    else if (last === 0xa2 && n === 1) this.offset = a & 127;
    else if (last === 0xc1 && n === 3) this.strength = [a, b, c];
    else if (last === 0xc7 && n === 1) this.master = ((a & 15) + 1) / 16;
    else if (last === 0xfd && n === 1) {
      if (a === 0x12 || a === 0x16) this.locked = a === 0x16;
      if (a === 0xb0 || a === 0xb1) this.open = a === 0xb1;
    } else return undefined;
    this.settle();
    return undefined;
  }

  /** First and last column or row of the window. The place to write goes back to the first one. */
  private span(column: boolean, from: number, to: number): void {
    if (column) this.cols = [from, to];
    else this.rows = [from, to];
    // A panel calls the direction x in which the places are counted first.
    Object.assign(this, column !== this.down ? { x0: from, x1: to, x: from } : { y0: from, y1: to, y: from });
  }

  /** Bits of the command 0xA0, as the command 0x36 of a panel has them. */
  private remap(byte: number): void {
    this.down = (byte & 1) !== 0;
    this.deep = byte >> 7 === 1;
    this.pane.bottom = (byte & 0x10) === 0;
    Object.assign(this, { walk: (byte & 1 ? 0x20 : 0) | (byte & 2 ? 0x40 : 0) | (byte & 4 ? 0x08 : 0), bits: this.deep ? 18 : 16 });
    this.span(true, ...this.cols);
    this.span(false, ...this.rows);
  }

  override window(x0: number, y0: number, x1: number, y1: number): void {
    if (this.held || this.locked) return;
    super.window(x0, y0, x1, y1);
    this.last = 0x5c;
    [this.cols, this.rows] = this.down ? [[y0, y1], [x0, x1]] : [[x0, x1], [y0, y1]];
  }

  override picture(): Canvas | undefined {
    // There is no light behind the dots: a switched off OLED is simply black.
    if (!super.picture() || !this.lit || this.mode === 0xa4) return undefined;
    const { picked, shown } = this;
    if (this.stamp === picked.version) return picked;
    this.stamp = picked.version;
    if (this.lit && this.mode === 0xa5) shown.fill(0xffffffff);
    // Less current makes the colors darker. An eye sees half of the light as a little darker only.
    const [b = 1, g = 1, r = 1] = this.strength.map((s, i) => Math.min(1, (this.master * s) / STRENGTH[i]!) ** (1 / 2.2));
    if (r === 1 && g === 1 && b === 1) return picked;
    const { pixels } = picked;
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = pixels[i]! * r;
      pixels[i + 1] = pixels[i + 1]! * g;
      pixels[i + 2] = pixels[i + 2]! * b;
    }
    return picked;
  }
}

import type { Picture } from '@coff/project';
import { Canvas, Device, pinWith, type Port } from './device.ts';
import { LETTERS } from './text-letters.ts';

/** Colors of the blue glass: without and with the light behind it, and a dot that lets the light through. */
const [DARK, LIT, GREY, WHITE] = [0x0b154a, 0x1f43e0, 0x26336e, 0xeef4ff];
/** Amperes of the chip, in standby, and of the light at full brightness. */
const [AWAKE, STANDBY, LAMP] = [0.00045, 0.00003, 0.06];
/** Seconds that a blinking letter shows and hides. The data sheet does not say it; this is the usual pace. */
const BLINK = 0.5;
/** Seconds that filling the memory with spaces takes. */
const CLEARING = 0.0016;

const mix = (from: number, to: number, share: number): number => [16, 8, 0].reduce((sum, at) => sum | (Math.round(((from >> at) & 255) * (1 - share) + ((to >> at) & 255) * share) << at), 0);

/**
 * The display chip ST7920 with a glass of 128 x 64 dots, on its serial wires. It is a text display with
 * letters of 8 x 16 dots and a graphic display in one, and both pictures lie on top of each other.
 * Left out: the parallel wires, reading, the 8192 Chinese signs (a frame stands in their place) and the
 * icons, which this glass does not have. Apart from clearing, it takes every command at once.
 */
export class St7920 extends Device {
  private readonly ports7920: Port[] = [{ clock: this.job('clock') ?? '', hears: this.job('data') }];
  private readonly select = this.job('select');
  private readonly plus = pinWith(this.site.item, 'Backlight +')?.id;
  private readonly minus = pinWith(this.site.item, 'Backlight -')?.id;
  private readonly canvas = new Canvas(128, 64);
  /** Letters: 64 places with two bytes each. */
  private readonly text = new Uint8Array(128);
  /** Dots: 64 rows with 256 dots each. The lower half of the glass shows the right half of the upper 32 rows. */
  private readonly dots = new Uint8Array(64 * 32);
  /** Four signs that a program can draw, 16 rows with two bytes each. */
  private readonly own = new Uint8Array(4 * 32);
  private drawn = '';
  // The wires.
  private bits = 0;
  private count = 0;
  private ones = 0;
  private data = false;
  private half: number | undefined;
  private synced = false;
  // The chip.
  private extended = false;
  private graphic = false;
  private standby = false;
  private on = false;
  private cursor = false;
  private blink = false;
  private step = 1;
  private follow = false;
  private scrolls = false;
  private scroll = 0;
  private shift = 0;
  private reversed = 0;
  private target: 'text' | 'own' | 'dots' | 'icons' = 'text';
  /** Place in the text or among the own signs. */
  private place = 0;
  private x = 0;
  private y = 0;
  /** The next address is the one of the column. */
  private across = false;
  /** The next byte is the second one of its pair. */
  private second = false;
  /** Until then it fills its memory and hears nothing. */
  private deaf = -1;

  /** The library may not select it for one byte alone, because it is selected with a 1. */
  override get ports(): Port[] {
    return this.ports7920;
  }

  override start(): void {
    this.text.fill(0x20);
    // After switching on there is noise in the memory for dots.
    for (let i = 0; i < this.dots.length; i++) this.dots[i] = (i * 73 + (i >> 4) * 151 + 37) & 255;
    this.reset();
  }

  private reset(): void {
    Object.assign(this, { bits: 0, count: 0, ones: 0, data: false, half: undefined, synced: false, extended: false, graphic: false, standby: false, on: false, cursor: false, blink: false });
    Object.assign(this, { step: 1, follow: false, scrolls: false, scroll: 0, shift: 0, reversed: 0, target: 'text', place: 0, x: 0, y: 0, across: false, second: false, deaf: -1 });
    this.version++;
    this.eat();
  }

  private get held(): boolean {
    return !this.high('reset', true);
  }

  override feel(): void {
    if (this.held) this.reset();
    this.version++;
    this.eat();
  }

  /** The light behind the glass, 0 to 1. */
  private get glow(): number {
    const { site, plus, minus } = this;
    if (plus === undefined || minus === undefined) return 0;
    const [up, down] = [site.level(plus), site.level(minus)];
    if (up === undefined || down === undefined) return 0;
    if (up > 0 && up < 1) return down > 0 ? 0 : up;
    if (down > 0 && down < 1) return up < 1 ? 0 : 1 - down;
    // White lights with a resistor of about 33 ohms. They begin at 2.7 V.
    return Math.max(0, Math.min(1, ((site.volts(plus) ?? 0) - (site.volts(minus) ?? 0) - 2.7) / 2.1));
  }

  private eat(): void {
    this.site.load((this.standby ? STANDBY : AWAKE) + LAMP * this.glow);
  }

  override edge(pin: string, high: boolean): void {
    if (pin === this.plus || pin === this.minus) {
      this.version++;
      return this.eat();
    }
    if (pin === this.job('reset') && !high) return this.reset();
    if (pin === this.select && !high) Object.assign(this, { count: 0, ones: 0, half: undefined, synced: false });
    const [port] = this.ports7920;
    if (pin !== port!.clock || !high || !this.listens()) return;
    const bit = (this.site.level(port!.hears ?? '') ?? 0) > 0.5 ? 1 : 0;
    this.bits = ((this.bits << 1) | bit) & 255;
    this.count++;
    // Five ones in a row never happen in a message, so they always mark its beginning.
    this.ones = bit ? this.ones + 1 : 0;
    if (this.ones === 5) this.count = 5;
    if (this.count < 8) return;
    this.count = 0;
    this.whole(this.bits);
  }

  override swap(byte: number, _port: Port): undefined {
    if (this.listens()) this.whole(byte);
  }

  private listens(): boolean {
    if (this.held || (this.select !== undefined && (this.site.level(this.select) ?? 0) < 0.5)) return false;
    const mode = this.job('mode');
    const serial = mode === undefined || (this.site.level(mode) ?? 1) < 0.5;
    this.advice = serial
      ? undefined
      : { tr: `Ekran sekiz veri kablosu bekliyor, bu yüzden üç kabloyla gelenleri dinlemiyor. ${mode} ucunu GND'ye bağla.`, en: `The display waits for eight data wires, so it does not listen to what comes over three. Connect ${mode} to GND.` };
    return serial;
  }

  /** Eight bits. The first ones say what follows; after that each byte comes in two halves. */
  private whole(byte: number): void {
    if ((byte & 0xf8) === 0xf8) {
      Object.assign(this, { data: (byte & 2) > 0, half: undefined, synced: (byte & 4) === 0 });
      return;
    }
    if (!this.synced) return;
    if (this.half === undefined) {
      this.half = byte & 0xf0;
      return;
    }
    const all = this.half | (byte >> 4);
    this.half = undefined;
    if (this.site.now() < this.deaf) {
      this.advice = { tr: 'Ekran silme komutundan sonra yaklaşık 2 ms meşgul olur ve bu sırada gelenleri kaçırır. Silmeden sonra delay(2); yaz.', en: 'After the command to clear, the display is busy for about 2 ms and misses what comes meanwhile. Write delay(2); after clearing.' };
      return;
    }
    if (this.data) this.store(all);
    else this.order(all);
    this.version++;
  }

  private store(byte: number): void {
    const at = this.second ? 1 : 0;
    this.second = !this.second;
    if (this.target === 'dots') {
      this.dots[this.y * 32 + this.x * 2 + at] = byte;
      if (at) this.x = (this.x + 1) & 15;
      return;
    }
    if (this.target === 'text') this.text[this.place * 2 + at] = byte;
    else if (this.target === 'own') this.own[this.place * 2 + at] = byte;
    if (!at) return;
    this.place = (this.place + this.step) & 63;
    if (this.follow && this.target === 'text') this.shift += this.step;
  }

  private order(c: number): void {
    const { extended } = this;
    this.standby = extended && c === 1;
    this.eat();
    if (c & 0x80) {
      this.second = false;
      if (!extended) [this.target, this.place] = ['text', c & 63];
      else if (this.across) [this.target, this.x, this.across] = ['dots', c & 15, false];
      else [this.target, this.y, this.across] = ['dots', c & 63, true];
      return;
    }
    this.across = false;
    if (c & 0x40) {
      this.second = false;
      if (extended && this.scrolls) this.scroll = c & 63;
      else if (extended) this.target = 'icons';
      else if (!this.scrolls) [this.target, this.place] = ['own', c & 63];
    } else if (c & 0x20) {
      this.extended = (c & 4) > 0;
      // Only a command of the second set can switch the dots.
      if (this.extended) this.graphic = (c & 2) > 0;
    } else if (extended) {
      if (c & 4 && c < 8) this.reversed ^= 1 << (c & 3);
      else if (c === 2 || c === 3) this.scrolls = c === 3;
    } else if (c & 0x10) {
      const way = c & 4 ? 1 : -1;
      if (c & 8) this.shift -= way;
      else this.place = (this.place + way) & 63;
    } else if (c & 8) [this.on, this.cursor, this.blink] = [(c & 4) > 0, (c & 2) > 0, (c & 1) > 0];
    else if (c & 4) [this.step, this.follow] = [c & 2 ? 1 : -1, (c & 1) > 0];
    else if (c) {
      if (c === 1) {
        this.text.fill(0x20);
        this.step = 1;
        this.deaf = this.site.now() + CLEARING;
      }
      Object.assign(this, { target: 'text', place: 0, shift: 0, second: false });
    }
  }

  /** Sixteen dots of a row of the text, the left one in the highest bit. */
  private letters(line: number, column: number, row: number): number {
    const place = line * 16 + ((column + this.shift) & 15);
    const [a, b] = [this.text[place * 2]!, this.text[place * 2 + 1]!];
    if (a >= 0xa1) return row === 1 || row === 14 ? 0x7ffe : row > 1 && row < 14 ? 0x4002 : 0;
    if (a === 0 && !(b & 0xf0)) return (this.own[((b >> 1) & 3) * 32 + row * 2]! << 8) | this.own[((b >> 1) & 3) * 32 + row * 2 + 1]!;
    // The letters of this display are 7 dots wide and 14 high. These have the same place and height.
    const half = (code: number) => (row > 0 && row < 15 && code >= 0x20 && code < 0x7f ? LETTERS[code * 8 + ((row - 1) >> 1)]! << 1 : 0);
    return (half(a) << 8) | half(b);
  }

  override picture(): Picture | undefined {
    const glow = Math.round(this.glow * 32) / 32;
    const beat = this.blink && this.on ? Math.floor(this.site.now() / BLINK) & 1 : 0;
    const stamp = `${this.version} ${glow} ${beat}`;
    if (stamp === this.drawn) return this.canvas;
    this.drawn = stamp;
    const ground = mix(DARK, LIT, glow);
    const dot = mix(GREY, WHITE, glow);
    const shows = this.on && !this.standby;
    for (let y = 0; y < 64; y++) {
      // One long line of 256 dots is folded in the middle.
      const [low, row] = [y >> 5, ((y & 31) + this.scroll) & 63];
      for (let column = 0; column < 8; column++) {
        const [line, along] = [row >> 4, column + low * 8];
        let word = shows ? this.letters(line, along, row & 15) : 0;
        if (shows && this.target === 'text' && this.place === line * 16 + ((along + this.shift) & 15)) {
          if (this.cursor && (row & 15) === 15) word = 0xffff;
          if (beat) word ^= 0xffff;
        }
        if (shows && this.reversed & (1 << line)) word ^= 0xffff;
        if (shows && this.graphic) word ^= (this.dots[row * 32 + along * 2]! << 8) | this.dots[row * 32 + along * 2 + 1]!;
        for (let i = 0; i < 16; i++) this.canvas.set(column * 16 + i, y, word & (0x8000 >> i) ? dot : ground, 255);
      }
    }
    this.canvas.version++;
    return this.canvas;
  }
}

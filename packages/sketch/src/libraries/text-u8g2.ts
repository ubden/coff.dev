import { mode, printing, takes, write } from '../core.ts';
import { fromBytes, toBytes } from '../lex.ts';
import type { Functions, Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { Gfx } from './gfx.ts';
import { Glass } from './glow-glass.ts';
import { SPI_OBJECT } from './spi.ts';
import { Cable } from './tft-cable.ts';
import { drawable, FONTS, glyph, has, type Letters } from './text-fonts.ts';
import { theWire, TwoWire } from './wire.ts';

/** No pin. */
const NONE = 255;
/** The four quarters of a circle: to the right and up, and the bits for them. */
const QUARTERS = [[1, 1, 1], [-1, 1, 2], [-1, -1, 4], [1, -1, 8]] as const;
type Chip = 'ssd1306' | 'sh1106';
type Slow = Glass['kind'];

/** A small glass: what it needs after switching on, from the datasheets, and its first column in the memory. */
interface Small {
  chip: Chip;
  size: readonly [number, number];
  left: number;
  start: readonly number[];
}
/** The glasses by the names that the library gives them. The place is set for each row of bytes. */
const SMALL: Record<string, Small> = {
  SSD1306_128X64_NONAME: { chip: 'ssd1306', size: [128, 64], left: 0, start: [0xae, 0xd5, 0x80, 0xa8, 63, 0xd3, 0, 0x40, 0x8d, 0x14, 0x20, 2, 0xda, 0x12, 0x81, 0xcf, 0xd9, 0xf1, 0xdb, 0x40, 0x2e, 0xa4, 0xa6] },
  SSD1306_128X32_UNIVISION: { chip: 'ssd1306', size: [128, 32], left: 0, start: [0xae, 0xd5, 0x80, 0xa8, 31, 0xd3, 0, 0x40, 0x8d, 0x14, 0x20, 2, 0xda, 0x02, 0x81, 0x8f, 0xd9, 0xf1, 0xdb, 0x40, 0x2e, 0xa4, 0xa6] },
  SSD1306_72X40_ER: { chip: 'ssd1306', size: [72, 40], left: 28, start: [0xae, 0xd5, 0x80, 0xa8, 39, 0xd3, 0, 0xad, 0x30, 0x8d, 0x14, 0x40, 0x20, 2, 0xda, 0x12, 0x81, 0xaf, 0xd9, 0x22, 0xdb, 0x20, 0x2e, 0xa4, 0xa6] },
  // The memory of the SH1106 begins two dots left of the glass.
  SH1106_128X64_NONAME: { chip: 'sh1106', size: [128, 64], left: 2, start: [0xae, 0xd5, 0x80, 0xa8, 63, 0xd3, 0, 0x40, 0xad, 0x8b, 0xda, 0x12, 0x81, 0x80, 0xd9, 0x1f, 0xdb, 0x40, 0x32, 0xa4, 0xa6] },
};

/** A display with dots as the library U8g2 uses it. The board remembers the whole picture or only a few rows of it. */
class U8g2 extends Gfx {
  private readonly small: Small | undefined;
  /** The wires of SPI. Without them the display listens to I2C. */
  private readonly cable: Cable | undefined;
  /** A display without I2C, which has its own way to get the picture. */
  private readonly glass: Glass | undefined;
  private readonly pins: { reset: number; clock: number; data: number };
  /** Rows of bytes that the board remembers; each has the height of eight dots. */
  private readonly pages: number;
  private readonly rows: number;
  private readonly buffer: Uint8Array;
  /** The first row of bytes that is drawn right now. */
  private page = 0;
  private address = 0x3c;
  private hertz = 400_000;
  /** Two wires that the library moves by itself. Without it the ones of Wire are used. */
  private readonly own: TwoWire | undefined;
  private begun = false;
  private flipped = false;
  private font: Letters | undefined;
  /** Where the y of a text is: on the line under the letters, at their top, in the middle or at the bottom. */
  place: 'line' | 'top' | 'centre' | 'bottom' = 'line';
  /** Direction of the text in quarter turns to the right. */
  way = 0;
  /** The ground of letters and pictures stays as it is. */
  clearLetters = false;
  clearPictures = false;
  utf8 = false;
  /** Nothing is drawn outside: left, top, right and bottom, the last two not included. */
  private window: readonly [number, number, number, number] | undefined;
  private told = false;

  constructor(what: Small | Glass, pages: number, rotation: number, reset: number, clock: number, data: number, soft = false, cable?: Cable) {
    const glass = what instanceof Glass ? what : undefined;
    super(...(what instanceof Glass ? ([what.wide, what.tall] as const) : what.size));
    this.glass = glass;
    this.small = what instanceof Glass ? undefined : what;
    this.cable = cable;
    this.rows = this.tall / 8;
    this.buffer = new Uint8Array(this.wide * this.rows);
    this.pages = Math.min(pages, this.rows);
    this.rotation = rotation & 3;
    this.pins = { reset, clock, data };
    this.own = soft ? new TwoWire(0) : undefined;
    this.color = 1;
  }

  protected dot(x: number, y: number, color: number): void {
    const page = y >> 3;
    if (page < this.page || page >= this.page + this.pages) return;
    const at = page * this.wide + x;
    const bit = 1 << (y & 7);
    if (color === 1) this.buffer[at]! |= bit;
    else if (color === 0) this.buffer[at]! &= ~bit;
    else this.buffer[at]! ^= bit;
  }

  override pixel(x: number, y: number, color: number): void {
    const w = this.window;
    if (!w || (x >= w[0] && y >= w[1] && x < w[2] && y < w[3])) super.pixel(x, y, color);
  }
  override rect(x: number, y: number, w: number, h: number, color: number): void {
    const { window } = this;
    if (window && w > 0 && h > 0) {
      const [left, top] = [Math.max(x, window[0]), Math.max(y, window[1])];
      [w, h, x, y] = [Math.min(x + w, window[2]) - left, Math.min(y + h, window[3]) - top, left, top];
    }
    // Lines without a length are not drawn.
    if (w > 0 && h > 0) super.rect(x, y, w, h, color);
  }

  limit(x0: number, y0: number, x1: number, y1: number): void {
    this.window = [x0, y0, x1, y1];
  }
  free(): void {
    this.window = undefined;
  }

  private order(m: Machine, ...bytes: number[]): void {
    this.message(m, 0, bytes);
  }

  /** Sends bytes in messages of 24, which fit on every board. `kind`: 0 for commands, 0x40 for the picture. */
  private message(m: Machine, kind: number, bytes: ArrayLike<number>): void {
    const { cable } = this;
    if (cable) {
      if (kind) cable.send(m, bytes);
      else for (let i = 0; i < bytes.length; i++) cable.order(m, bytes[i]!);
      return;
    }
    const wire = this.own ?? theWire(m);
    const state = wire.of(m);
    const before = state.hertz;
    // Without the I2C part of the chip each bit takes some calls of digitalWrite, about 30 microseconds on the small chips.
    state.hertz = this.own ? Math.min(this.hertz, m.world.chip.kind === 'avr' ? 33_000 : 100_000) : this.hertz;
    for (let i = 0; i < bytes.length; i += 24) wire.send(m, this.address, [kind, ...Array.prototype.slice.call(bytes, i, i + 24)]);
    state.hertz = before;
  }

  /** False: the program has not started the display. */
  private ready(m: Machine): boolean {
    if (!this.begun) m.world.note('u8g2 begin', 'Ekran çalışmıyor, çünkü setup içinde u8g2.begin(); yok.', 'The display does not work because u8g2.begin(); is missing in setup.');
    return this.begun;
  }

  start(m: Machine): void {
    if (this.glass) {
      this.begun = true;
      return this.glass.start(m);
    }
    const { cable } = this;
    if (cable) {
      cable.begin(m);
      cable.reset(m, 100, 100, 100);
      cable.check(m, this.small!.chip);
      return this.awake(m);
    }
    const { reset, clock, data } = this.pins;
    const wire = this.own ?? theWire(m);
    if (clock !== NONE && data !== NONE) wire.begin(m, data, clock);
    else wire.begin(m);
    const wired = reset !== NONE && m.world.chip.pins.has(reset);
    if (wired) mode(m, reset, 'out');
    // The library waits a tenth of a second before, during and after the reset, also without a pin for it.
    for (const level of [1, 0, 1]) {
      if (wired) write(m, reset, level);
      m.time += 100_000;
    }
    this.awake(m);
  }

  private awake(m: Machine): void {
    this.begun = true;
    this.order(m, ...this.small!.start);
    this.flip(m, this.flipped);
  }

  begin(m: Machine): number {
    this.start(m);
    this.wipe(m);
    this.sleep(m, false);
    return 1;
  }

  flip(m: Machine, on: boolean): void {
    this.flipped = on;
    if (this.begun && !this.glass) this.order(m, on ? 0xa0 : 0xa1, on ? 0xc0 : 0xc8);
  }
  sleep(m: Machine, on: boolean): void {
    if (!this.ready(m)) return;
    if (this.glass) this.glass.sleep(m, on);
    else this.order(m, on ? 0xae : 0xaf);
  }
  contrast(m: Machine, value: number): void {
    if (!this.ready(m)) return;
    if (this.glass) this.glass.contrast(m, value);
    else this.order(m, 0x81, value);
  }

  /** Sends a part of the picture: rows of bytes, and columns in them. */
  private sendPart(m: Machine, page: number, count: number, from = 0, wide = this.wide): void {
    if (!this.ready(m)) return;
    if (this.glass) return this.glass.show(m, this.buffer, page, count, from, wide);
    const left = from + this.small!.left;
    for (let p = page; p < Math.min(this.rows, page + count); p++) {
      this.order(m, 0x10 | (left >> 4), left & 15, 0xb0 | p);
      this.message(m, 0x40, this.buffer.subarray(p * this.wide + from, p * this.wide + Math.min(this.wide, from + wide)));
    }
  }

  /** Makes the glass empty without touching the memory of the board. */
  wipe(m: Machine): void {
    const kept = this.buffer.slice();
    this.buffer.fill(0);
    this.sendPart(m, 0, this.rows);
    this.buffer.set(kept);
  }

  clear(m: Machine): void {
    this.buffer.fill(0, this.page * this.wide, (this.page + this.pages) * this.wide);
    takes(m, this.pages * 50, this.pages);
  }

  send(m: Machine): void {
    if (this.pages < this.rows) m.world.note('u8g2 rows', `Adında _${this.pages}_ olan sınıf resmin yalnız ${this.pages * 8} satırını aklında tutar, sendBuffer bu yüzden ekranın yalnız üstünü çizer. Adında _F_ olan sınıfı seç ya da u8g2.firstPage(); do { … } while (u8g2.nextPage()); yaz.`, `The class with _${this.pages}_ in its name remembers only ${this.pages * 8} rows of the picture, so sendBuffer draws only the top of the display. Choose the class with _F_ in its name, or write u8g2.firstPage(); do { … } while (u8g2.nextPage());`);
    this.sendPart(m, this.page, this.pages);
  }

  sendArea(m: Machine, x: number, y: number, w: number, h: number): void {
    this.sendPart(m, y, h, x * 8, w * 8);
  }

  first(m: Machine): void {
    this.page = 0;
    this.clear(m);
  }
  next(m: Machine): number {
    this.sendPart(m, this.page, this.pages);
    this.page += this.pages;
    if (this.page < this.rows) {
      this.clear(m);
      return 1;
    }
    this.page = 0;
    return 0;
  }

  choose(m: Machine, font: Letters): void {
    this.font = font;
    takes(m, 20, 1);
  }

  /** Height of a capital letter, and how far letters such as g go down. */
  get ascent(): number {
    return this.font?.tall ?? 0;
  }
  get descent(): number {
    return this.font ? -Math.max(1, Math.round(this.font.tall / 7)) : 0;
  }
  get highest(): number {
    return this.ascent - this.descent + 1;
  }
  get widest(): number {
    return this.font ? (this.font.cell ?? glyph(this.font, 87).width) : 0;
  }

  /** Numbers of the signs in a text. */
  private codes(bytes: string, utf8: boolean): number[] {
    return Array.from(utf8 ? fromBytes(bytes) : bytes, (c) => c.codePointAt(0)!);
  }

  measure(m: Machine, bytes: string, utf8: boolean): number {
    const { font } = this;
    if (!font) return 0;
    takes(m, 10 + bytes.length * 30, 1 + bytes.length);
    const codes = this.codes(bytes, utf8).filter((c) => has(font, c));
    // Behind the last letter there is no gap any more.
    return codes.reduce((sum, c, i) => sum + (i === codes.length - 1 && font.cell === undefined ? glyph(font, c).right : glyph(font, c).width), 0);
  }

  /** Draws a text and gives its length. */
  words(m: Machine, x: number, y: number, bytes: string, utf8: boolean, scale = 1): number {
    const { font } = this;
    if (!font) {
      m.world.note('u8g2 font', 'Yazı görünmüyor, çünkü yazı tipi seçilmedi. setup içine örneğin u8g2.setFont(u8g2_font_ncenB08_tr); yaz.', 'There is no text because no font was chosen. Write for example u8g2.setFont(u8g2_font_ncenB08_tr); in setup.');
      return 0;
    }
    this.advise(m, font, bytes, utf8, y);
    y += this.place === 'top' ? this.ascent + 1 : this.place === 'bottom' ? this.descent : this.place === 'centre' ? Math.trunc((this.ascent - this.descent) / 2) + this.descent : 0;
    let along = 0;
    this.draw(m, () => {
      for (const code of this.codes(bytes, utf8)) {
        if (!has(font, code)) continue;
        const g = glyph(font, code);
        if (!this.clearLetters && this.color < 2) this.box(x, y, along + g.left * scale, g.bottom * scale, (g.right - g.left) * scale, (g.top - g.bottom) * scale, 1 - this.color);
        for (const [i, up, w, h] of g.boxes) this.box(x, y, along + i * scale, up * scale, w * scale, h * scale, this.color);
        along += g.width * scale;
      }
    });
    return along;
  }

  /** A rectangle beside the beginning of a text: along its line, and up from it. */
  private box(x: number, y: number, along: number, up: number, w: number, h: number, color: number): void {
    if (this.way === 0) this.rect(x + along, y - up - h, w, h, color);
    else if (this.way === 1) this.rect(x + up, y + along, h, w, color);
    else if (this.way === 2) this.rect(x - along - w, y + up, w, h, color);
    else this.rect(x - up - h, y - along - w, h, w, color);
  }

  private advise(m: Machine, font: Letters, bytes: string, utf8: boolean, y: number): void {
    const { note } = m.world;
    const tell = note.bind(m.world);
    if (font.set === 's' && !this.codes(bytes, utf8).every((c) => drawable(font, c))) tell('u8g2 pictures', 'Bu yazı tipinin küçük resimlerinin çoğu burada çizilmiyor, yerlerinde boş bir kutu görünür. Gerçek ekranda resimler çıkar.', 'Most of the small pictures of this font are not drawn here, an empty box stands in their place. A real display shows the pictures.');
    if (!this.told && font.set !== 's') tell('u8g2 letters', 'U8g2 yazı tiplerinin kendi çizimleri burada yok. Harfler sade bir yazı tipiyle aynı yükseklikte çizilir; gerçek ekranda biçimleri ve genişlikleri biraz başkadır.', 'The fonts of U8g2 are not drawn with their own shapes here. The letters come from a plain font of the same height; on the real display their shape and width are a little different.');
    this.told ||= font.set !== 's';
    if (y === 0 && this.way === 0 && this.place === 'line') tell('u8g2 line', `Yazı ekranın üstünde kalıyor: y, harflerin alt kenarıdır. En üst satır için y olarak ${font.tall} yaz ya da u8g2.setFontPosTop(); kullan.`, `The text is above the display: y is the lower edge of the letters. For the top row write ${font.tall} for y, or use u8g2.setFontPosTop();.`);
    if (!/[\xc2-\xf4][\x80-\xbf]/.test(bytes)) return;
    if (!utf8) return tell('u8g2 utf8', 'ş, ğ, ° gibi işaretler için print yazmadan önce u8g2.enableUTF8Print(); gerekir, drawStr yerine de u8g2.drawUTF8(…) yazılır.', 'Signs such as ş, é or ° need u8g2.enableUTF8Print(); before print, and u8g2.drawUTF8(…) in place of drawStr.');
    const missing = [...new Set(fromBytes(bytes))].filter((c) => !has(font, c.codePointAt(0)!) && c.codePointAt(0)! > 127);
    if (!missing.length) return;
    // The letter behind the last _ says which signs a font has.
    const other = ['f', 'e'].map((set) => FONTS.get(font.name.replace(/.$/, set))).find((f) => f && missing.every((c) => has(f, c.codePointAt(0)!)));
    tell(`u8g2 missing ${font.name}`, `${font.name} yazı tipinde ${missing.join(' ')} yok, ekranda yerleri boş kalır. ${other ? `${other.name} yazı tipinde var.` : 'Sonu _te ile biten bir yazı tipi seç, örneğin u8g2_font_helvB08_te.'}`, `The font ${font.name} has no ${missing.join(' ')}, so nothing is drawn there. ${other ? `The font ${other.name} has.` : 'Choose a font whose name ends in _te, for example u8g2_font_helvB08_te.'}`);
  }

  /** What print does. */
  type(m: Machine, bytes: string): number {
    if (/\n/.test(bytes)) m.world.note('u8g2 println', 'println bu ekranda alt satıra geçmez. Her satırdan önce u8g2.setCursor(x, y); yaz.', 'println does not go to the next line on this display. Write u8g2.setCursor(x, y); before each line.');
    const words = bytes.replace(/[\r\n]/g, '');
    if (!words) return bytes.length;
    const along = this.words(m, this.x, this.y, words, this.utf8);
    if (this.way & 1) this.y += this.way === 1 ? along : -along;
    else this.x += this.way === 0 ? along : -along;
    return bytes.length;
  }

  /** A circle or some quarters of it. */
  ring(m: Machine, x: number, y: number, r: number, parts: number, full: boolean): void {
    const color = Math.min(1, this.color);
    const shape = () => (full ? this.disc(x, y, r, color) : this.circle(x, y, r, color));
    this.draw(m, () => {
      if ((parts & 15) === 15) return shape();
      const { window } = this;
      const [l, t, right, bottom] = window ?? [0, 0, this.width, this.height];
      for (const [across, up, bit] of QUARTERS) {
        if (!(parts & bit)) continue;
        this.window = [Math.max(l, across > 0 ? x : 0), Math.max(t, up > 0 ? 0 : y), Math.min(right, across > 0 ? this.width : x + 1), Math.min(bottom, up > 0 ? y + 1 : this.height)];
        shape();
      }
      this.window = window;
    });
  }

  image(m: Machine, x: number, y: number, w: number, h: number, bytes: Ref, turned: boolean): void {
    this.draw(m, () => this.bitmap(x, y, bytes, w, h, this.color, this.clearPictures || this.color > 1 ? undefined : 1 - this.color, turned));
  }

  speed(hertz: number): void {
    this.hertz = Math.max(1000, hertz);
  }
  /** U8g2 writes the address with the bit for reading behind it: 0x78 is 0x3C. */
  call(address: number): void {
    this.address = address >> 1;
  }
}

type Of = [m: Machine, d: U8g2];
const shape = (what: (d: U8g2, ...values: number[]) => void) => (m: Machine, d: U8g2, ...values: number[]) => d.draw(m, () => what(d, ...values));
const set = (what: (d: U8g2, ...values: number[]) => void) => (m: Machine, d: U8g2, ...values: number[]) => {
  takes(m, 1);
  what(d, ...values);
};

const methods: Functions = {
  ...printing<U8g2>((m, d, bytes) => d.type(m, bytes)),
  'bool begin()': (...[m, d]: Of) => d.begin(m),
  'void initDisplay()': (...[m, d]: Of) => d.start(m),
  'void clearDisplay()': (...[m, d]: Of) => d.wipe(m),
  'void clear()': (...[m, d]: Of) => {
    [d.x, d.y] = [0, 0];
    d.wipe(m);
    d.clear(m);
  },
  'void home()': set((d) => ([d.x, d.y] = [0, 0])),
  'void clearBuffer()': (...[m, d]: Of) => d.clear(m),
  'void sendBuffer()': (...[m, d]: Of) => d.send(m),
  'void updateDisplay()': (...[m, d]: Of) => d.send(m),
  'void updateDisplayArea(uint8_t x, uint8_t y, uint8_t w, uint8_t h)': (m: Machine, d: U8g2, x: number, y: number, w: number, h: number) => d.sendArea(m, x, y, w, h),
  'void firstPage()': (...[m, d]: Of) => d.first(m),
  'uint8_t nextPage()': (...[m, d]: Of) => d.next(m),
  'void setPowerSave(uint8_t on)': (m: Machine, d: U8g2, on: number) => d.sleep(m, on > 0),
  'void setContrast(uint8_t value)': (m: Machine, d: U8g2, value: number) => d.contrast(m, value),
  'void setFlipMode(uint8_t on)': (m: Machine, d: U8g2, on: number) => d.flip(m, on > 0),
  'void setBusClock(uint32_t hertz)': set((d, hertz) => d.speed(hertz!)),
  'void setI2CAddress(uint8_t address)': set((d, address) => d.call(address!)),
  'void setDisplayRotation(uint8_t rotation)': set((d, rotation) => (d.rotation = rotation! & 3)),

  'void setFont(u8g2_font_t font)': (m: Machine, d: U8g2, font: Letters) => d.choose(m, font),
  'void setFontMode(uint8_t transparent)': set((d, on) => (d.clearLetters = on! > 0)),
  'void setBitmapMode(uint8_t transparent)': set((d, on) => (d.clearPictures = on! > 0)),
  'void setDrawColor(uint8_t color)': set((d, color) => (d.color = Math.min(2, color!))),
  'uint8_t getDrawColor()': (...[, d]: Of) => d.color,
  // Names from the older library U8glib, which U8g2 still knows.
  'void setColorIndex(uint8_t color)': set((d, color) => (d.color = Math.min(2, color!))),
  'uint8_t getColorIndex()': (...[, d]: Of) => d.color,
  'void display()': (...[m, d]: Of) => d.sleep(m, false),
  'void noDisplay()': (...[m, d]: Of) => d.sleep(m, true),
  'void sleepOn()': (...[m, d]: Of) => d.sleep(m, true),
  'void sleepOff()': (...[m, d]: Of) => d.sleep(m, false),
  'uint16_t getWidth()': (...[, d]: Of) => d.width,
  'uint16_t getHeight()': (...[, d]: Of) => d.height,
  'void setFontDirection(uint8_t direction)': set((d, way) => (d.way = way! & 3)),
  'void setFontPosBaseline()': set((d) => (d.place = 'line')),
  'void setFontPosTop()': set((d) => (d.place = 'top')),
  'void setFontPosCenter()': set((d) => (d.place = 'centre')),
  'void setFontPosBottom()': set((d) => (d.place = 'bottom')),
  // The letters that are drawn here are all as high as an A, brackets too.
  'void setFontRefHeightText()': set(() => undefined),
  'void setFontRefHeightExtendedText()': set(() => undefined),
  'void setFontRefHeightAll()': set(() => undefined),
  'int8_t getAscent()': (...[, d]: Of) => d.ascent,
  'int8_t getDescent()': (...[, d]: Of) => d.descent,
  'int8_t getFontAscent()': (...[, d]: Of) => d.ascent,
  'int8_t getFontDescent()': (...[, d]: Of) => d.descent,
  'int8_t getMaxCharHeight()': (...[, d]: Of) => d.highest,
  'int8_t getMaxCharWidth()': (...[, d]: Of) => d.widest,
  'uint16_t getDisplayWidth()': (...[, d]: Of) => d.width,
  'uint16_t getDisplayHeight()': (...[, d]: Of) => d.height,
  'uint16_t getStrWidth(text words)': (m: Machine, d: U8g2, words: string) => d.measure(m, words, false),
  'uint16_t getUTF8Width(text words)': (m: Machine, d: U8g2, words: string) => d.measure(m, words, true),
  'void enableUTF8Print()': set((d) => (d.utf8 = true)),
  'void disableUTF8Print()': set((d) => (d.utf8 = false)),

  'void setCursor(int16_t x, int16_t y)': set((d, x, y) => ([d.x, d.y] = [x!, y!])),
  'uint16_t drawStr(int16_t x, int16_t y, text words)': (m: Machine, d: U8g2, x: number, y: number, words: string) => d.words(m, x, y, words, false),
  'uint16_t drawUTF8(int16_t x, int16_t y, text words)': (m: Machine, d: U8g2, x: number, y: number, words: string) => d.words(m, x, y, words, true),
  'uint16_t drawStrX2(int16_t x, int16_t y, text words)': (m: Machine, d: U8g2, x: number, y: number, words: string) => d.words(m, x, y, words, false, 2),
  'uint16_t drawUTF8X2(int16_t x, int16_t y, text words)': (m: Machine, d: U8g2, x: number, y: number, words: string) => d.words(m, x, y, words, true, 2),
  'uint16_t drawGlyph(int16_t x, int16_t y, uint16_t code)': (m: Machine, d: U8g2, x: number, y: number, code: number) => d.words(m, x, y, toBytes(String.fromCodePoint(code)), true),
  'uint16_t drawGlyphX2(int16_t x, int16_t y, uint16_t code)': (m: Machine, d: U8g2, x: number, y: number, code: number) => d.words(m, x, y, toBytes(String.fromCodePoint(code)), true, 2),
  'void drawPixel(int16_t x, int16_t y)': shape((d, x, y) => d.pixel(x!, y!, d.color)),
  'void drawHLine(int16_t x, int16_t y, int16_t w)': shape((d, x, y, w) => d.rect(x!, y!, w!, 1, d.color)),
  'void drawVLine(int16_t x, int16_t y, int16_t h)': shape((d, x, y, h) => d.rect(x!, y!, 1, h!, d.color)),
  'void drawLine(int16_t x0, int16_t y0, int16_t x1, int16_t y1)': shape((d, a, b, c, e) => d.line(a!, b!, c!, e!, d.color)),
  'void drawBox(int16_t x, int16_t y, int16_t w, int16_t h)': shape((d, x, y, w, h) => d.rect(x!, y!, w!, h!, d.color)),
  'void drawFrame(int16_t x, int16_t y, int16_t w, int16_t h)': shape((d, x, y, w, h) => d.frame(x!, y!, w!, h!, d.color)),
  'void drawRBox(int16_t x, int16_t y, int16_t w, int16_t h, int16_t r)': shape((d, x, y, w, h, r) => d.roundDisc(x!, y!, w!, h!, r!, d.color)),
  'void drawRFrame(int16_t x, int16_t y, int16_t w, int16_t h, int16_t r)': shape((d, x, y, w, h, r) => d.round(x!, y!, w!, h!, r!, d.color)),
  'void drawCircle(int16_t x, int16_t y, int16_t r, uint8_t parts = 15)': (m: Machine, d: U8g2, x: number, y: number, r: number, parts: number) => d.ring(m, x, y, r, parts, false),
  'void drawDisc(int16_t x, int16_t y, int16_t r, uint8_t parts = 15)': (m: Machine, d: U8g2, x: number, y: number, r: number, parts: number) => d.ring(m, x, y, r, parts, true),
  'void drawTriangle(int16_t x0, int16_t y0, int16_t x1, int16_t y1, int16_t x2, int16_t y2)': shape((d, a, b, c, e, f, g) => d.fullTriangle(a!, b!, c!, e!, f!, g!, d.color)),
  'void drawXBM(int16_t x, int16_t y, int16_t w, int16_t h, const uint8_t* bitmap)': (m: Machine, d: U8g2, x: number, y: number, w: number, h: number, bytes: Ref) => d.image(m, x, y, w, h, bytes, true),
  'void drawXBMP(int16_t x, int16_t y, int16_t w, int16_t h, const uint8_t* bitmap)': (m: Machine, d: U8g2, x: number, y: number, w: number, h: number, bytes: Ref) => d.image(m, x, y, w, h, bytes, true),
  // An older way with the first dot in the upper bit. The width counts in bytes.
  'void drawBitmap(int16_t x, int16_t y, int16_t bytes, int16_t h, const uint8_t* bitmap)': (m: Machine, d: U8g2, x: number, y: number, count: number, h: number, bytes: Ref) => d.image(m, x, y, count * 8, h, bytes, false),
  'void setClipWindow(int16_t x0, int16_t y0, int16_t x1, int16_t y1)': set((d, a, b, c, e) => d.limit(a!, b!, c!, e!)),
  'void setMaxClipWindow()': set((d) => d.free()),
};

/** `way`: HW uses the wires of Wire, SW any two pins. */
const kind = (chip: Small, pages: number, way: 'HW' | 'SW') => ({
  make:
    way === 'HW'
      ? { [`(uint8_t rotation, uint8_t reset = ${NONE}, uint8_t clock = ${NONE}, uint8_t data = ${NONE})`]: (_m: Machine, rotation: number, reset: number, clock: number, data: number) => new U8g2(chip, pages, rotation, reset, clock, data) }
      : { [`(uint8_t rotation, uint8_t clock, uint8_t data, uint8_t reset = ${NONE})`]: (_m: Machine, rotation: number, clock: number, data: number, reset: number) => new U8g2(chip, pages, rotation, reset, clock, data, true) },
  methods,
});

/** The same displays on SPI, with the pin D/C. */
const fast = (chip: Small, pages: number, way: 'HW' | 'SW') => {
  const real = (n: number) => (n === NONE ? -1 : n);
  const make = (own: { clock: number; out: number } | undefined, rotation: number, [cs, dc, reset]: number[]) =>
    new U8g2(chip, pages, rotation, NONE, NONE, NONE, false, new Cable(own ?? SPI_OBJECT, { cs: real(cs!), dc: real(dc!), rst: real(reset!) }, chip.chip === 'sh1106' ? 4e6 : 8e6));
  return { make: waysOver(make, way, true), methods };
};
type Making = (own: { clock: number; out: number } | undefined, rotation: number, pins: number[]) => U8g2;
const waysOver = (make: Making, way: 'HW' | 'SW', dc: boolean) => {
  const pins = `uint8_t cs, ${dc ? 'uint8_t dc, ' : ''}uint8_t reset = ${NONE}`;
  return way === 'HW'
    ? { [`(uint8_t rotation, ${pins})`]: (_m: Machine, rotation: number, ...rest: number[]) => make(undefined, rotation, rest) }
    : { [`(uint8_t rotation, uint8_t clock, uint8_t data, ${pins})`]: (_m: Machine, rotation: number, clock: number, out: number, ...rest: number[]) => make({ clock, out }, rotation, rest) };
};

/** Displays without I2C. Only the PCD8544 has a pin D/C. `way`: HW uses the wires of SPI, SW any two pins. */
const slow = (chip: Slow, pages: number, way: 'HW' | 'SW') => {
  const dc = chip === 'pcd8544';
  const make = (own: { clock: number; out: number } | undefined, rotation: number, [cs, ...rest]: number[]) =>
    new U8g2(new Glass(chip, own ?? SPI_OBJECT, dc ? { cs: cs!, dc: rest[0]!, reset: rest[1]! } : { cs: cs!, reset: rest[0]! }), pages, rotation, NONE, NONE, NONE);
  return { make: waysOver(make, way, dc), methods };
};

export const U8G2: Library = {
  classes: {
    // The names of the fonts are objects of this kind.
    u8g2_font_t: { make: {}, methods: {} },
    ...Object.fromEntries(
      Object.entries(SMALL).flatMap(([name, small]) =>
        ([['1', 1], ['2', 2], ['F', 8]] as const).flatMap(([size, pages]) =>
          (['HW', 'SW'] as const).flatMap((way) => [
            [`U8G2_${name}_${size}_${way}_I2C`, kind(small, pages, way)],
            ...(small.size[0] === 128 ? [[`U8G2_${name}_${size}_4W_${way}_SPI`, fast(small, pages, way)]] : []),
          ]),
        ),
      ),
    ),
    ...Object.fromEntries((['HW', 'SW'] as const).flatMap((way) => ([['1', 1], ['2', 2], ['F', 8]] as const).flatMap(([name, pages]) => [[`U8G2_ST7920_128X64_${name}_${way}_SPI`, slow('st7920', pages, way)], [`U8G2_PCD8544_84X48_${name}_4W_${way}_SPI`, slow('pcd8544', pages, way)]]))),
  },
  constants: { U8G2_R0: 0, U8G2_R1: 1, U8G2_R2: 2, U8G2_R3: 3, U8X8_PIN_NONE: NONE, U8G2_DRAW_UPPER_RIGHT: 1, U8G2_DRAW_UPPER_LEFT: 2, U8G2_DRAW_LOWER_LEFT: 4, U8G2_DRAW_LOWER_RIGHT: 8, U8G2_DRAW_ALL: 15 },
  objects: Object.fromEntries([...FONTS].map(([name, font]) => [name, ['u8g2_font_t', () => font] as [string, () => unknown]])),
  needs: ['Wire.h'],
};

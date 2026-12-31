import { printing, takes } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { FONT } from './font.ts';
import { FONT_CODE, letterOf, lineOf } from './gfx-fonts.ts';

/**
 * Lines, circles and letters on a display, dot for dot as the Adafruit GFX library draws them. A display
 * only has to say how it sets one dot and how it fills a rectangle.
 */
export abstract class Gfx {
  /** Size of the glass, before it is turned. */
  readonly wide: number;
  readonly tall: number;
  rotation = 0;
  x = 0;
  y = 0;
  sizeX = 1;
  sizeY = 1;
  color = 0xffff;
  ground = 0xffff;
  wrap = true;
  fixed = false;
  /** A font of its own. Without it the letters are the classic ones. */
  face: Ref | undefined;
  /** The program that draws right now. */
  protected m!: Machine;
  /** Dots that were worked out since the last count, for the time it takes. */
  protected work = 0;

  constructor(wide: number, tall: number) {
    this.wide = wide;
    this.tall = tall;
  }

  get width(): number {
    return this.rotation & 1 ? this.tall : this.wide;
  }
  get height(): number {
    return this.rotation & 1 ? this.wide : this.tall;
  }

  /** Sets a dot of the glass. The place is on it. */
  protected abstract dot(x: number, y: number, color: number): void;
  /** Fills a rectangle of the glass. All of it lies on it. */
  protected fill(x: number, y: number, w: number, h: number, color: number): void {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.dot(i, j, color);
  }
  /** Lets the time pass that this drawing takes. */
  protected spend(m: Machine): void {
    takes(m, 8 + this.work * 6, 1 + this.work * 0.05);
  }

  /** Runs one command of the program. */
  draw(m: Machine, what: () => void): void {
    this.m = m;
    this.work = 0;
    what();
    this.spend(m);
  }

  pixel(x: number, y: number, color: number): void {
    this.work++;
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const [i, j] = this.rotation === 0 ? [x, y] : this.rotation === 1 ? [this.wide - 1 - y, x] : this.rotation === 2 ? [this.wide - 1 - x, this.tall - 1 - y] : [y, this.tall - 1 - x];
    this.dot(i, j, color);
  }

  rect(x: number, y: number, w: number, h: number, color: number): void {
    // Negative sizes go to the other side.
    if (w < 0) [x, w] = [x + w + 1, -w];
    if (h < 0) [y, h] = [y + h + 1, -h];
    const [left, top] = [Math.max(0, x), Math.max(0, y)];
    const [right, bottom] = [Math.min(this.width, x + w), Math.min(this.height, y + h)];
    [w, h] = [right - left, bottom - top];
    if (w <= 0 || h <= 0) return;
    this.work += (w * h) / 4;
    if (this.rotation === 0) this.fill(left, top, w, h, color);
    else if (this.rotation === 1) this.fill(this.wide - bottom, left, h, w, color);
    else if (this.rotation === 2) this.fill(this.wide - right, this.tall - bottom, w, h, color);
    else this.fill(top, this.tall - right, h, w, color);
  }

  line(x0: number, y0: number, x1: number, y1: number, color: number): void {
    if (x0 === x1) return this.rect(x0, Math.min(y0, y1), 1, Math.abs(y1 - y0) + 1, color);
    if (y0 === y1) return this.rect(Math.min(x0, x1), y0, Math.abs(x1 - x0) + 1, 1, color);
    const steep = Math.abs(y1 - y0) > Math.abs(x1 - x0);
    if (steep) [x0, y0, x1, y1] = [y0, x0, y1, x1];
    if (x0 > x1) [x0, x1, y0, y1] = [x1, x0, y1, y0];
    const [dx, dy] = [x1 - x0, Math.abs(y1 - y0)];
    let rest = Math.trunc(dx / 2);
    for (; x0 <= x1; x0++) {
      steep ? this.pixel(y0, x0, color) : this.pixel(x0, y0, color);
      rest -= dy;
      if (rest < 0) {
        y0 += y0 < y1 ? 1 : -1;
        rest += dx;
      }
    }
  }

  frame(x: number, y: number, w: number, h: number, color: number): void {
    this.rect(x, y, w, 1, color);
    this.rect(x, y + h - 1, w, 1, color);
    this.rect(x, y, 1, h, color);
    this.rect(x + w - 1, y, 1, h, color);
  }

  /** The dots of an eighth of a circle. */
  private *arc(r: number): Generator<[x: number, y: number]> {
    let [f, dx, dy, x, y] = [1 - r, 1, -2 * r, 0, r];
    while (x < y) {
      if (f >= 0) {
        y--;
        dy += 2;
        f += dy;
      }
      x++;
      dx += 2;
      f += dx;
      yield [x, y];
    }
  }

  circle(x: number, y: number, r: number, color: number): void {
    for (const [i, j] of [[0, r], [0, -r], [r, 0], [-r, 0]] as const) this.pixel(x + i, y + j, color);
    this.corners(x, y, x, y, r, color);
  }

  /**
   * Quarters of a circle around the centres of the corners: left and top, right and bottom. `which` adds up the
   * quarters to draw: 1 for left above, 2 right above, 4 right below, 8 left below.
   */
  corners(left: number, top: number, right: number, bottom: number, r: number, color: number, which = 15): void {
    for (const [i, j] of this.arc(r))
      for (const [a, b] of [[i, j], [j, i]] as const) {
        if (which & 4) this.pixel(right + a, bottom + b, color);
        if (which & 2) this.pixel(right + a, top - b, color);
        if (which & 8) this.pixel(left - a, bottom + b, color);
        if (which & 1) this.pixel(left - a, top - b, color);
      }
  }

  disc(x: number, y: number, r: number, color: number): void {
    this.rect(x, y - r, 1, 2 * r + 1, color);
    this.sides(x, x, y, r, 0, color);
  }

  /** Fills the round sides of a disc, whose halves may be apart and longer by `more`. `which` is 1 for the right one, 2 for the left one, 3 for both. */
  sides(left: number, right: number, y: number, r: number, more: number, color: number, which = 3): void {
    let [px, py] = [0, r];
    for (const [i, j] of this.arc(r)) {
      // Every column only once, so that inverted colors come out right.
      if (i < j + 1) {
        if (which & 1) this.rect(right + i, y - j, 1, 2 * j + 1 + more, color);
        if (which & 2) this.rect(left - i, y - j, 1, 2 * j + 1 + more, color);
      }
      if (j !== py) {
        if (which & 1) this.rect(right + py, y - px, 1, 2 * px + 1 + more, color);
        if (which & 2) this.rect(left - py, y - px, 1, 2 * px + 1 + more, color);
        py = j;
      }
      px = i;
    }
  }

  round(x: number, y: number, w: number, h: number, r: number, color: number): void {
    r = Math.min(r, Math.trunc(Math.min(w, h) / 2));
    this.rect(x + r, y, w - 2 * r, 1, color);
    this.rect(x + r, y + h - 1, w - 2 * r, 1, color);
    this.rect(x, y + r, 1, h - 2 * r, color);
    this.rect(x + w - 1, y + r, 1, h - 2 * r, color);
    this.corners(x + r, y + r, x + w - r - 1, y + h - r - 1, r, color);
  }

  roundDisc(x: number, y: number, w: number, h: number, r: number, color: number): void {
    r = Math.min(r, Math.trunc(Math.min(w, h) / 2));
    this.rect(x + r, y, w - 2 * r, h, color);
    this.sides(x + r, x + w - r - 1, y + r, r, h - 2 * r - 1, color);
  }

  triangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, color: number): void {
    this.line(x0, y0, x1, y1, color);
    this.line(x1, y1, x2, y2, color);
    this.line(x2, y2, x0, y0, color);
  }

  fullTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, color: number): void {
    const [[ax, ay], [bx, by], [cx, cy]] = ([[x0, y0], [x1, y1], [x2, y2]] as [number, number][]).sort((p, q) => p[1] - q[1]) as [[number, number], [number, number], [number, number]];
    if (ay === cy) {
      const [from, to] = [Math.min(ax, bx, cx), Math.max(ax, bx, cx)];
      return this.rect(from, ay, to - from + 1, 1, color);
    }
    // The long side against the two short ones, line by line. A flat bottom is drawn with the upper part.
    const last = by === cy ? by : by - 1;
    for (let y = ay; y <= cy; y++) {
      const a = y <= last ? ax + Math.trunc(((bx - ax) * (y - ay)) / (by - ay || 1)) : bx + Math.trunc(((cx - bx) * (y - by)) / (cy - by || 1));
      const b = ax + Math.trunc(((cx - ax) * (y - ay)) / (cy - ay));
      this.rect(Math.min(a, b), y, Math.abs(b - a) + 1, 1, color);
    }
  }

  /** A picture with one bit for each dot. `back`: color of the zeros, left out they stay as they are. */
  bitmap(x: number, y: number, bytes: Ref, w: number, h: number, color: number, back?: number, turned = false): void {
    const row = Math.ceil(w / 8);
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const byte = this.byte(bytes, j * row + (i >> 3));
        if ((turned ? byte >> (i & 7) : byte >> (7 - (i & 7))) & 1) this.pixel(x + i, y + j, color);
        else if (back !== undefined) this.pixel(x + i, y + j, back);
      }
  }

  /** A picture with a color for each dot. */
  colors(x: number, y: number, list: Ref, w: number, h: number): void {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.pixel(x + i, y + j, this.byte(list, j * w + i));
  }

  protected byte(list: Ref, i: number): number {
    const v = list instanceof Ref ? list.at[list.i + i] : undefined;
    if (typeof v !== 'number') return this.m.stop(`Resmin verisi bitti: listede ${list instanceof Ref ? list.at.length - list.i : 0} öğe var, ${i + 1}. öğe istendi. Genişlik ve yükseklik resme uyuyor mu?`, `The picture has no more data: the list has ${list instanceof Ref ? list.at.length - list.i : 0} items and item ${i + 1} was asked for. Do width and height fit the picture?`);
    return v;
  }

  /** One letter in the font that is chosen. */
  sign(x: number, y: number, c: number, color: number, back: number, sx: number, sy: number): void {
    if (this.face) this.faceLetter(this.face, x, y, c, color, sx, sy);
    else this.letter(x, y, c, color, back, sx, sy);
  }

  letter(x: number, y: number, c: number, color: number, back: number, sx: number, sy: number): void {
    if (x >= this.width || y >= this.height || x + 6 * sx - 1 < 0 || y + 8 * sy - 1 < 0) return;
    // An old mistake of the library that many programs count on: the upper characters are off by one.
    if (!this.fixed && c >= 176) c = Math.min(255, c + 1);
    for (let i = 0; i < 6; i++) {
      const column = i < 5 ? FONT[c * 5 + i]! : 0;
      for (let j = 0; j < 8; j++) {
        const lit = (column >> j) & 1;
        if (!lit && back === color) continue;
        if (sx === 1 && sy === 1) this.pixel(x + i, y + j, lit ? color : back);
        else this.rect(x + i * sx, y + j * sy, sx, sy, lit ? color : back);
      }
    }
  }

  /** Chooses a font. Its letters stand on the line of the cursor, the classic ones hang below it. */
  useFace(face: Ref | undefined): void {
    if (!face !== !this.face) this.y += face ? 6 : -6;
    this.face = face;
  }

  /** A letter of such a font. What lies behind it stays, whatever the color of the ground is. */
  faceLetter(face: Ref, x: number, y: number, c: number, color: number, sx: number, sy: number): void {
    const g = letterOf(face, c);
    if (!g) return;
    const lit = (i: number, j: number): boolean => {
      const bit = j * g.w + i;
      return i < g.w && ((this.byte(g.bits, g.offset + (bit >> 3)) >> (7 - (bit & 7))) & 1) === 1;
    };
    for (let j = 0; j < g.h; j++)
      for (let i = 0; i < g.w; i++) {
        const from = i;
        while (lit(i, j)) i++;
        if (i > from) this.rect(x + (g.left + from) * sx, y + (g.top + j) * sy, (i - from) * sx, sy, color);
      }
  }

  text(bytes: string): void {
    const { face } = this;
    for (let i = 0; i < bytes.length; i++) {
      const c = bytes.charCodeAt(i) & 255;
      if (face) {
        if (c === 10) [this.x, this.y] = [0, this.y + lineOf(face) * this.sizeY];
        const g = c === 10 || c === 13 ? undefined : letterOf(face, c);
        if (!g) continue;
        if (g.w && this.wrap && this.x + this.sizeX * (g.left + g.w) > this.width) [this.x, this.y] = [0, this.y + lineOf(face) * this.sizeY];
        this.faceLetter(face, this.x, this.y, c, this.color, this.sizeX, this.sizeY);
        this.x += g.step * this.sizeX;
      } else if (c === 10) [this.x, this.y] = [0, this.y + 8 * this.sizeY];
      else if (c !== 13) {
        if (this.wrap && this.x + 6 * this.sizeX > this.width) [this.x, this.y] = [0, this.y + 8 * this.sizeY];
        this.letter(this.x, this.y, c, this.color, this.ground, this.sizeX, this.sizeY);
        this.x += 6 * this.sizeX;
      }
    }
  }

  /** Smallest rectangle around a text. */
  bounds(text: string, x: number, y: number): [x: number, y: number, w: number, h: number] {
    let [left, top, right, bottom] = [32767, 32767, -32768, -32768];
    const { face } = this;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (face) {
        if (c === 10) [x, y] = [0, y + lineOf(face) * this.sizeY];
        const g = c === 10 || c === 13 ? undefined : letterOf(face, c);
        if (!g) continue;
        if (this.wrap && x + (g.left + g.w) * this.sizeX > this.width) [x, y] = [0, y + lineOf(face) * this.sizeY];
        const [i0, j0] = [x + g.left * this.sizeX, y + g.top * this.sizeY];
        [left, top] = [Math.min(left, i0), Math.min(top, j0)];
        [right, bottom] = [Math.max(right, i0 + g.w * this.sizeX - 1), Math.max(bottom, j0 + g.h * this.sizeY - 1)];
        x += g.step * this.sizeX;
      } else if (c === 10) [x, y] = [0, y + 8 * this.sizeY];
      else if (c !== 13) {
        if (this.wrap && x + 6 * this.sizeX > this.width) [x, y] = [0, y + 8 * this.sizeY];
        [left, top] = [Math.min(left, x), Math.min(top, y)];
        [right, bottom] = [Math.max(right, x + 6 * this.sizeX - 1), Math.max(bottom, y + 8 * this.sizeY - 1)];
        x += 6 * this.sizeX;
      }
    }
    return right < left ? [x, y, 0, 0] : [left, top, right - left + 1, bottom - top + 1];
  }
}

const put = (to: Ref, v: number) => {
  if (to instanceof Ref) to.at[to.i] = v;
};

/** What every display with this library can do. */
export const drawing: Functions = {
  ...printing<Gfx>((m, g, bytes) => {
    if (/[\x80-\xff]{2}/.test(bytes)) m.world.note('gfx utf8', 'Bu yazı tipinde Türkçe harfler ve ° gibi işaretler yok. Derece işareti için (char)247 yaz.', 'This font has no letters with accents and no signs such as °. Write (char)247 for the degree sign.');
    g.draw(m, () => g.text(bytes));
    return bytes.length;
  }),
  'void drawPixel(int16_t x, int16_t y, uint16_t color)': (m: Machine, g: Gfx, x: number, y: number, c: number) => g.draw(m, () => g.pixel(x, y, c)),
  'void drawLine(int16_t x0, int16_t y0, int16_t x1, int16_t y1, uint16_t color)': (m: Machine, g: Gfx, a: number, b: number, c: number, d: number, e: number) => g.draw(m, () => g.line(a, b, c, d, e)),
  'void drawFastHLine(int16_t x, int16_t y, int16_t w, uint16_t color)': (m: Machine, g: Gfx, x: number, y: number, w: number, c: number) => g.draw(m, () => g.rect(x, y, w, 1, c)),
  'void drawFastVLine(int16_t x, int16_t y, int16_t h, uint16_t color)': (m: Machine, g: Gfx, x: number, y: number, h: number, c: number) => g.draw(m, () => g.rect(x, y, 1, h, c)),
  'void drawRect(int16_t x, int16_t y, int16_t w, int16_t h, uint16_t color)': (m: Machine, g: Gfx, x: number, y: number, w: number, h: number, c: number) => g.draw(m, () => g.frame(x, y, w, h, c)),
  'void fillRect(int16_t x, int16_t y, int16_t w, int16_t h, uint16_t color)': (m: Machine, g: Gfx, x: number, y: number, w: number, h: number, c: number) => g.draw(m, () => g.rect(x, y, w, h, c)),
  'void fillScreen(uint16_t color)': (m: Machine, g: Gfx, c: number) => g.draw(m, () => g.rect(0, 0, g.width, g.height, c)),
  'void drawCircle(int16_t x, int16_t y, int16_t r, uint16_t color)': (m: Machine, g: Gfx, x: number, y: number, r: number, c: number) => g.draw(m, () => g.circle(x, y, r, c)),
  'void fillCircle(int16_t x, int16_t y, int16_t r, uint16_t color)': (m: Machine, g: Gfx, x: number, y: number, r: number, c: number) => g.draw(m, () => g.disc(x, y, r, c)),
  'void drawCircleHelper(int16_t x, int16_t y, int16_t r, uint8_t which, uint16_t color)': (m: Machine, g: Gfx, x: number, y: number, r: number, which: number, c: number) => g.draw(m, () => g.corners(x, y, x, y, r, c, which)),
  'void fillCircleHelper(int16_t x, int16_t y, int16_t r, uint8_t which, int16_t more, uint16_t color)': (m: Machine, g: Gfx, x: number, y: number, r: number, which: number, more: number, c: number) => g.draw(m, () => g.sides(x, x, y, r, more, c, which)),
  'void drawRoundRect(int16_t x, int16_t y, int16_t w, int16_t h, int16_t r, uint16_t color)': (m: Machine, g: Gfx, x: number, y: number, w: number, h: number, r: number, c: number) => g.draw(m, () => g.round(x, y, w, h, r, c)),
  'void fillRoundRect(int16_t x, int16_t y, int16_t w, int16_t h, int16_t r, uint16_t color)': (m: Machine, g: Gfx, x: number, y: number, w: number, h: number, r: number, c: number) => g.draw(m, () => g.roundDisc(x, y, w, h, r, c)),
  'void drawTriangle(int16_t x0, int16_t y0, int16_t x1, int16_t y1, int16_t x2, int16_t y2, uint16_t color)': (m: Machine, g: Gfx, a: number, b: number, c: number, d: number, e: number, f: number, k: number) => g.draw(m, () => g.triangle(a, b, c, d, e, f, k)),
  'void fillTriangle(int16_t x0, int16_t y0, int16_t x1, int16_t y1, int16_t x2, int16_t y2, uint16_t color)': (m: Machine, g: Gfx, a: number, b: number, c: number, d: number, e: number, f: number, k: number) => g.draw(m, () => g.fullTriangle(a, b, c, d, e, f, k)),
  'void drawBitmap(int16_t x, int16_t y, const uint8_t* bitmap, int16_t w, int16_t h, uint16_t color)': (m: Machine, g: Gfx, x: number, y: number, r: Ref, w: number, h: number, c: number) => g.draw(m, () => g.bitmap(x, y, r, w, h, c)),
  'void drawBitmap(int16_t x, int16_t y, const uint8_t* bitmap, int16_t w, int16_t h, uint16_t color, uint16_t back)': (m: Machine, g: Gfx, x: number, y: number, r: Ref, w: number, h: number, c: number, b: number) => g.draw(m, () => g.bitmap(x, y, r, w, h, c, b)),
  'void drawXBitmap(int16_t x, int16_t y, const uint8_t* bitmap, int16_t w, int16_t h, uint16_t color)': (m: Machine, g: Gfx, x: number, y: number, r: Ref, w: number, h: number, c: number) => g.draw(m, () => g.bitmap(x, y, r, w, h, c, undefined, true)),
  'void drawRGBBitmap(int16_t x, int16_t y, const uint16_t* bitmap, int16_t w, int16_t h)': (m: Machine, g: Gfx, x: number, y: number, r: Ref, w: number, h: number) => g.draw(m, () => g.colors(x, y, r, w, h)),
  'void drawChar(int16_t x, int16_t y, unsigned char c, uint16_t color, uint16_t back, uint8_t size)': (m: Machine, g: Gfx, x: number, y: number, c: number, color: number, back: number, size: number) => g.draw(m, () => g.sign(x, y, c, color, back, size, size)),
  'void drawChar(int16_t x, int16_t y, unsigned char c, uint16_t color, uint16_t back, uint8_t sizeX, uint8_t sizeY)': (m: Machine, g: Gfx, x: number, y: number, c: number, color: number, back: number, sx: number, sy: number) => g.draw(m, () => g.sign(x, y, c, color, back, sx, sy)),
  'void setCursor(int16_t x, int16_t y)': (_m: Machine, g: Gfx, x: number, y: number) => void ([g.x, g.y] = [x, y]),
  'int16_t getCursorX()': (_m: Machine, g: Gfx) => g.x,
  'int16_t getCursorY()': (_m: Machine, g: Gfx) => g.y,
  // With one color the ground stays as it is, which is written as twice the same color.
  'void setTextColor(uint16_t color)': (_m: Machine, g: Gfx, c: number) => void ([g.color, g.ground] = [c, c]),
  'void setTextColor(uint16_t color, uint16_t back)': (_m: Machine, g: Gfx, c: number, b: number) => void ([g.color, g.ground] = [c, b]),
  'void setTextSize(uint8_t size)': (_m: Machine, g: Gfx, s: number) => void (g.sizeX = g.sizeY = Math.max(1, s)),
  'void setTextSize(uint8_t x, uint8_t y)': (_m: Machine, g: Gfx, x: number, y: number) => void ([g.sizeX, g.sizeY] = [Math.max(1, x), Math.max(1, y)]),
  'void setTextWrap(bool on)': (_m: Machine, g: Gfx, on: number) => void (g.wrap = !!on),
  'void cp437(bool on = true)': (_m: Machine, g: Gfx, on: number) => void (g.fixed = !!on),
  'void setRotation(uint8_t rotation)': (_m: Machine, g: Gfx, r: number) => void (g.rotation = r & 3),
  'uint8_t getRotation()': (_m: Machine, g: Gfx) => g.rotation,
  'int16_t width()': (_m: Machine, g: Gfx) => g.width,
  'int16_t height()': (_m: Machine, g: Gfx) => g.height,
  'void getTextBounds(text words, int16_t x, int16_t y, int16_t* left, int16_t* top, uint16_t* w, uint16_t* h)': (_m: Machine, g: Gfx, text: string, x: number, y: number, a: Ref, b: Ref, c: Ref, d: Ref) => {
    const box = g.bounds(text, x, y);
    [a, b, c, d].forEach((to, i) => put(to, box[i]!));
  },
  'void setFont(const GFXfont* font = 0)': (_m: Machine, g: Gfx, font: unknown) => g.useFace(font instanceof Ref ? font : undefined),
};

export const GFX: Library = { code: FONT_CODE };

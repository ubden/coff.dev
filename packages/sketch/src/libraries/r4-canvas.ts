import { charsText } from '../compile.ts';
import { printing } from '../core.ts';
import type { Functions, LibClass } from '../library.ts';
import { Ref, type Machine, type Wait } from '../machine.ts';
import { Font, FONT_4X6, FONT_5X7 } from './r4-letters.ts';

/** What ArduinoGraphics can do, as far as it concerns lights that are on or off: of a color only matters whether it is black. */

const SCROLL = ['NO_SCROLL', 'SCROLL_LEFT', 'SCROLL_RIGHT', 'SCROLL_UP', 'SCROLL_DOWN'];
const ENCODINGS = ['ENCODING_RGB', 'ENCODING_RGB24', 'ENCODING_RGB16'];
/** Letters that wait to be shown. The chip has 32 KB for everything. */
const MOST = 20_000;

const whole = Math.trunc;
/** `0xRRGGBB` is what the library takes of a color, the rest falls away. */
const bright = (color: number): number => ((color & 0xffffff) !== 0 ? 1 : 0);
const three = (r: number, g: number, b: number): number => (((r | g | b) & 255) !== 0 ? 1 : 0);

/** A picture in the memory of the program. */
class Image {
  readonly way: number;
  readonly data: Ref;
  readonly unit: number;
  readonly width: number;
  readonly height: number;
  /** `unit`: bytes of one number in the list. */
  constructor(way: number, data: Ref, unit: number, width: number, height: number) {
    this.way = way;
    this.data = data;
    this.unit = unit;
    this.width = width;
    this.height = height;
  }
  /** Whether this dot has any light in it. */
  dot(m: Machine, i: number): number {
    const size = [4, 3, 2][this.way] ?? 4;
    // Of four bytes the last one stays unused.
    for (let k = i * size; k < i * size + Math.min(3, size); k++) {
      const v = this.data.at[this.data.i + Math.floor(k / this.unit)] as number | undefined;
      if (v === undefined) return m.stop('Resmin listesinde Image satırında yazılan boydan az sayı var.', 'The list of the picture has fewer numbers than the size in the line with Image says.');
      if ((v >>> (8 * (k % this.unit))) & 255) return 1;
    }
    return 0;
  }
}

/** Where pictures of a running text go that a program wants to keep. */
export type Keep = (lit: readonly number[]) => void;

/** Lights to draw on, with letters that can run through them. */
export abstract class Canvas {
  readonly wide: number;
  readonly high: number;
  /** Row after row. */
  protected dots: number[];
  private ground = 0;
  private groundColor = 0;
  private filled: number | undefined;
  private stroked: number | undefined;
  private font: Font | undefined;
  private size: readonly [x: number, y: number] = [1, 1];
  private words = '';
  private at: readonly [x: number, y: number] = [0, 0];
  private ink = 0;
  private inked = false;
  /** Milliseconds between two steps of a running text. Nobody sets it when the matrix begins, so it starts with 0. */
  private pace = 0;
  private paced = false;

  constructor(wide: number, high: number) {
    this.wide = wide;
    this.high = high;
    this.dots = new Array<number>(wide * high).fill(0);
  }

  /** Brings what was drawn to the lights. */
  abstract present(m: Machine): void;

  set(x: number, y: number, on: number): void {
    if (x >= 0 && y >= 0 && x < this.wide && y < this.high) this.dots[y * this.wide + x] = on;
  }
  wipe(): void {
    this.dots = new Array<number>(this.wide * this.high).fill(0);
  }

  background(color: number): void {
    this.groundColor = color & 0xffffff;
    this.ground = bright(color);
  }
  get backgroundColor(): number {
    return this.groundColor;
  }
  clear(): void {
    this.dots.fill(this.ground);
  }
  clearDot(x: number, y: number): void {
    this.set(x, y, this.ground);
  }
  fill(on: number | undefined): void {
    this.filled = on;
  }
  stroke(on: number | undefined): void {
    this.stroked = on;
  }

  point(x: number, y: number): void {
    if (this.stroked !== undefined) this.set(x, y, this.stroked);
  }
  line(x1: number, y1: number, x2: number, y2: number): void {
    const on = this.stroked;
    if (on === undefined) return;
    // Straight lines only go right and down: one that is written the other way round is not drawn at all.
    if (x1 === x2) for (let y = Math.max(0, y1); y <= Math.min(y2, this.high); y++) this.set(x1, y, on);
    else if (y1 === y2) for (let x = Math.max(0, x1); x <= Math.min(x2, this.wide); x++) this.set(x, y1, on);
    else {
      const flat = Math.abs(y2 - y1) < Math.abs(x2 - x1);
      // Along `a` there is a dot at each step, along `b` only now and then.
      let [a1, b1, a2, b2] = flat ? [x1, y1, x2, y2] : [y1, x1, y2, x2];
      if (a1 > a2) [a1, b1, a2, b2] = [a2, b2, a1, b1];
      const long = a2 - a1;
      const side = Math.abs(b2 - b1);
      let rest = 2 * side - long;
      for (let [a, b, left] = [a1, b1, MOST]; a <= a2 && left > 0; a++, left--) {
        if (flat) this.set(a, b, on);
        else this.set(b, a, on);
        if (rest > 0) [b, rest] = [b + Math.sign(b2 - b1), rest - 2 * long];
        rest += 2 * side;
      }
    }
  }
  rect(x: number, y: number, width: number, height: number): void {
    if (this.stroked === undefined && this.filled === undefined) return;
    const [right, bottom] = [x + width - 1, y + height - 1];
    for (let j = Math.max(0, y); j <= Math.min(bottom, this.high - 1); j++)
      for (let i = Math.max(0, x); i <= Math.min(right, this.wide - 1); i++) {
        const on = (i === x || i === right || j === y || j === bottom ? this.stroked : undefined) ?? this.filled;
        if (on !== undefined) this.set(i, j, on);
      }
  }
  /** `x` and `y` are the middle. */
  ellipse(x: number, y: number, width: number, height: number): void {
    const [a, b] = [whole(width / 2), whole(height / 2)];
    const [aa, bb] = [a * a, b * b];
    if (this.filled !== undefined)
      for (let j = 0; j < this.high; j++) for (let i = 0; i < this.wide; i++) if (Math.abs(j - y) <= b && Math.abs(i - x) <= a && (i - x) ** 2 * bb + (j - y) ** 2 * aa <= aa * bb) this.set(i, j, this.filled);
    const on = this.stroked;
    if (on === undefined) return;
    for (let i = 0; i < this.wide; i++) {
      const up = Math.abs(i - x) <= a && aa ? whole(b * Math.sqrt(1 - (i - x) ** 2 / aa)) : undefined;
      if (up !== undefined) this.set(i, y + up, on), this.set(i, y - up, on);
    }
    for (let j = 0; j < this.high; j++) {
      const out = Math.abs(j - y) <= b && bb ? whole(a * Math.sqrt(1 - (j - y) ** 2 / bb)) : undefined;
      if (out !== undefined) this.set(x + out, j, on), this.set(x - out, j, on);
    }
  }
  image(m: Machine, image: Image, x: number, y: number, width = image.width, height = image.height): void {
    if (image.way < 0 || image.width <= 0 || image.height <= 0) return;
    for (let j = Math.max(0, -y); j < Math.min(height, this.high - y); j++) for (let i = Math.max(0, -x); i < Math.min(width, this.wide - x); i++) this.set(x + i, y + j, image.dot(m, j * image.width + i));
  }

  textFont(font: Font): void {
    this.font = font;
  }
  textSize(x: number, y: number): void {
    this.size = [x || 1, y || 1];
  }
  /** Width and height of a letter. */
  get letter(): readonly [number, number] {
    return this.font ? [this.font.width * this.size[0], this.font.height * this.size[1]] : [0, 0];
  }
  /** `bytes`: a letter outside of English has two of them in a program. */
  text(m: Machine, bytes: string, x: number, y: number): void {
    const { font } = this;
    if (!font) return m.world.note('graphics font', 'Yazı görünmez, çünkü harf boyu seçilmemiş. Önce matrix.textFont(Font_5x7); yaz.', 'The text stays invisible because no font is chosen. Write matrix.textFont(Font_5x7); first.');
    if (this.stroked === undefined) return m.world.note('graphics stroke', 'Yazı görünmez, çünkü text() çizgi rengiyle yazar. Önce matrix.stroke(0xFFFFFF); yaz.', 'The text stays invisible because text() writes in the color of lines. Write matrix.stroke(0xFFFFFF); first.');
    const [wide, high] = this.letter;
    for (const c of bytes) {
      const code = c.charCodeAt(0) & 255;
      if (code === 10) y += high;
      else if (code === 13) x = 0;
      else if (code !== 0xc2 && code !== 0xc3) {
        if (x + wide >= 0 && y + high >= 0 && x <= this.wide && y <= this.high) this.stamp(font.rows(code), x, y, font.width);
        x += wide;
      }
    }
  }
  /** The dots of a letter, those between them in the color of the background. */
  private stamp(rows: readonly number[], x: number, y: number, columns: number): void {
    const [sx, sy] = this.size;
    rows.forEach((row, j) => {
      for (let i = 0; i < columns; i++) for (let v = 0; v < sy; v++) for (let u = 0; u < sx; u++) this.set(x + i * sx + u, y + j * sy + v, row & (16 >> i) ? this.stroked! : this.ground);
    });
  }

  beginText(x: number, y: number, ink?: number): void {
    this.words = '';
    this.at = [x, y];
    if (ink !== undefined) [this.ink, this.inked] = [ink, true];
  }
  write(m: Machine, bytes: string): number {
    if (this.words.length + bytes.length > MOST) return m.stop('Matrise yazılacak metin kartın belleğine sığmaz. Daha kısa bir metin yaz.', 'The text for the matrix does not fit into the memory of the board. Write a shorter one.');
    this.words += bytes.replace(/[\xc2\xc3]/g, '');
    return bytes.length;
  }
  scrollSpeed(ms: number): void {
    [this.pace, this.paced] = [ms, true];
  }

  /** Shows the text, or lets it run through step by step. `keep`: the steps go there at once and nothing waits. */
  endText(m: Machine, way: number, keep?: Keep): void {
    const before = this.stroked;
    const { words, ink, ground } = this;
    const [x, y] = this.at;
    if (!this.inked && words.trim()) m.world.note('graphics ink', 'Yazı görünmez, çünkü ona renk verilmemiş. Rengi beginText içine yaz: matrix.beginText(0, 1, 0xFFFFFF);', 'The text stays invisible because it has no color. Write the color into beginText: matrix.beginText(0, 1, 0xFFFFFF);');
    const [wide, high] = this.letter;
    const long = words.length * wide;
    const steps = way === 1 ? long + x + 1 : way === 2 ? long + x : way === 3 ? high + y + 1 : way === 4 ? high + y : 1;
    /** One picture, with the line behind the text wiped out. */
    const draw = (i: number): void => {
      const [left, top] = [way === 1 ? x - i : way === 2 ? x - (steps - i - 1) : x, way === 3 ? y - i : way === 4 ? y - (steps - i - 1) : y];
      this.stroked = ink;
      this.text(m, words, left, top);
      this.stroked = ground;
      if (way === 1) this.line(left + long, y, left + long, y + high - 1);
      else if (way === 2) this.line(left - 1, y, left - 1, y + high - 1);
      else if (way === 3) this.line(x, top + high, x + long - 1, top + high);
      else if (way === 4) this.line(x, top - 1, x + long - 1, top - 1);
      if (keep) keep(this.dots);
      else this.present(m);
    };
    const end = (): void => {
      this.stroked = before;
      this.words = '';
      // The library shows the last picture once more.
      if (!keep) this.present(m);
    };
    if (way < 1 || way > 4 || keep) {
      for (let i = 0; i < Math.min(steps, MOST); i++) draw(i);
      return end();
    }
    if (steps <= 0) return end();
    if (!this.paced) m.world.note('graphics pace', 'Yazı çok hızlı akıyor, çünkü hızı yazılmamış. Önce matrix.textScrollSpeed(100); yaz: her adım 100 milisaniye sürer.', 'The text runs by much too fast because its speed is not set. Write matrix.textScrollSpeed(100); first: then each step takes 100 milliseconds.');
    // The program stands still meanwhile, as in delay().
    const pause = Math.max(50, this.pace * 1000);
    let i = 0;
    draw(i++);
    const wait: Wait = {
      until: m.time + pause,
      silent: true,
      test: () => {
        if (m.time < wait.until) return undefined;
        if (i >= steps) return end(), 0;
        draw(i++);
        wait.until += pause;
        return undefined;
      },
    };
    m.wait = wait;
  }
}

const object = <T>(r: unknown): T => (r instanceof Ref ? r.at[r.i] : r) as T;
const byte = (v: number): number => v & 255;

/** The functions for drawing. */
export const DRAWS: Functions = {
  ...printing<Canvas>((m, c, bytes) => c.write(m, bytes)),
  'void flush()': (_m: Machine, c: Canvas) => c.beginText(0, 0),
  'int width()': (_m: Machine, c: Canvas) => c.wide,
  'int height()': (_m: Machine, c: Canvas) => c.high,
  'void beginDraw()': () => undefined,
  'void endDraw()': (m: Machine, c: Canvas) => c.present(m),
  'uint32_t background()': (_m: Machine, c: Canvas) => c.backgroundColor,
  'void background(uint8_t r, uint8_t g, uint8_t b)': (_m: Machine, c: Canvas, r: number, g: number, b: number) => c.background(byte(r) * 65536 + byte(g) * 256 + byte(b)),
  'void background(uint32_t color)': (_m: Machine, c: Canvas, color: number) => c.background(color),
  'void clear(int x, int y)': (_m: Machine, c: Canvas, x: number, y: number) => c.clearDot(x, y),
  'void fill(uint8_t r, uint8_t g, uint8_t b)': (_m: Machine, c: Canvas, r: number, g: number, b: number) => c.fill(three(r, g, b)),
  'void fill(uint32_t color)': (_m: Machine, c: Canvas, color: number) => c.fill(bright(color)),
  'void noFill()': (_m: Machine, c: Canvas) => c.fill(undefined),
  'void stroke(uint8_t r, uint8_t g, uint8_t b)': (_m: Machine, c: Canvas, r: number, g: number, b: number) => c.stroke(three(r, g, b)),
  'void stroke(uint32_t color)': (_m: Machine, c: Canvas, color: number) => c.stroke(bright(color)),
  'void noStroke()': (_m: Machine, c: Canvas) => c.stroke(undefined),
  'void circle(int x, int y, int diameter)': (_m: Machine, c: Canvas, x: number, y: number, d: number) => c.ellipse(x, y, d, d),
  'void ellipse(int x, int y, int width, int height)': (_m: Machine, c: Canvas, x: number, y: number, w: number, h: number) => c.ellipse(x, y, w, h),
  'void line(int x1, int y1, int x2, int y2)': (_m: Machine, c: Canvas, a: number, b: number, d: number, e: number) => c.line(a, b, d, e),
  'void point(int x, int y)': (_m: Machine, c: Canvas, x: number, y: number) => c.point(x, y),
  'void rect(int x, int y, int width, int height)': (_m: Machine, c: Canvas, x: number, y: number, w: number, h: number) => c.rect(x, y, w, h),
  'void text(const char* words, int x = 0, int y = 0)': (m: Machine, c: Canvas, words: unknown, x: number, y: number) => c.text(m, charsText(m, words), x, y),
  'void text(const String& words, int x = 0, int y = 0)': (m: Machine, c: Canvas, words: unknown, x: number, y: number) => c.text(m, object<string>(words), x, y),
  'void textFont(const Font& font)': (_m: Machine, c: Canvas, font: unknown) => c.textFont(object<Font>(font)),
  'void textSize(uint8_t size)': (_m: Machine, c: Canvas, size: number) => c.textSize(size, size),
  'void textSize(uint8_t x, uint8_t y)': (_m: Machine, c: Canvas, x: number, y: number) => c.textSize(x, y),
  'int textFontWidth()': (_m: Machine, c: Canvas) => c.letter[0],
  'int textFontHeight()': (_m: Machine, c: Canvas) => c.letter[1],
  'void image(const Image& image, int x, int y)': (m: Machine, c: Canvas, image: unknown, x: number, y: number) => c.image(m, object<Image>(image), x, y),
  'void image(const Image& image, int x, int y, int width, int height)': (m: Machine, c: Canvas, image: unknown, x: number, y: number, w: number, h: number) => c.image(m, object<Image>(image), x, y, w, h),
  'void set(int x, int y, uint8_t r, uint8_t g, uint8_t b)': (_m: Machine, c: Canvas, x: number, y: number, r: number, g: number, b: number) => c.set(x, y, three(r, g, b)),
  'void set(int x, int y, uint32_t color)': (_m: Machine, c: Canvas, x: number, y: number, color: number) => c.set(x, y, bright(color)),
  'void beginText(int x = 0, int y = 0)': (_m: Machine, c: Canvas, x: number, y: number) => c.beginText(x, y),
  'void beginText(int x, int y, uint8_t r, uint8_t g, uint8_t b)': (_m: Machine, c: Canvas, x: number, y: number, r: number, g: number, b: number) => c.beginText(x, y, three(r, g, b)),
  'void beginText(int x, int y, uint32_t color)': (_m: Machine, c: Canvas, x: number, y: number, color: number) => c.beginText(x, y, bright(color)),
  'void endText(int way = 0)': (m: Machine, c: Canvas, way: number) => c.endText(m, way),
  'void textScrollSpeed(unsigned long ms = 150)': (_m: Machine, c: Canvas, ms: number) => c.scrollSpeed(ms),
};

export const CANVAS_CLASSES: Record<string, LibClass> = {
  Font: { make: {}, methods: {} },
  Image: {
    make: {
      '()': () => new Image(-1, new Ref([], 0), 1, 0, 0),
      ...Object.fromEntries([['uint8_t', 1], ['uint16_t', 2], ['uint32_t', 4]].map(([type, unit]) => [`(int encoding, const ${type}* data, int width, int height)`, (_m: Machine, way: number, data: Ref, width: number, height: number) => new Image(way, data, unit as number, width, height)])),
    },
    methods: {
      'int encoding()': (_m: Machine, i: Image) => i.way,
      'int width()': (_m: Machine, i: Image) => i.width,
      'int height()': (_m: Machine, i: Image) => i.height,
    },
  },
};
export const CANVAS_CONSTANTS: Record<string, number> = { ...Object.fromEntries([...SCROLL.entries(), ...ENCODINGS.entries()].map(([i, name]) => [name, i])), ENCODING_NONE: -1 };
export const FONTS: Record<string, [string, () => unknown]> = { Font_4x6: ['Font', () => FONT_4X6], Font_5x7: ['Font', () => FONT_5X7] };

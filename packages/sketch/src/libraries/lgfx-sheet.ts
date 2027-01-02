import { printing, takes } from '../core.ts';
import { decimals } from '../decimals.ts';
import type { Functions } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { isNum, type Num, type Type } from '../types.ts';
import { CLASSIC, freeFace, lettersOf, numberedFace, type Face } from './lgfx-fonts.ts';
import { color565 } from './tft-color.ts';
import { around, blend, Paint, smooth, UNDER } from './tft-espi.ts';
import { distance } from './tft-letters.ts';

// What M5GFX and LovyanGFX can draw, on a display or on a picture in the memory.

/** The color of a byte with three bits for red, three for green and two for blue. */
export const from332 = (c: number): number => color565(((c >> 5) * 255) / 7, (((c >> 2) & 7) * 255) / 7, ((c & 3) * 255) / 3);
const from888 = (c: number): number => color565((c >> 16) & 255, (c >> 8) & 255, c & 255);

/** A color means something else with every type: a byte has 8 bits of color, a plain number 16, an `uint32_t` 24. */
export function colorOf(v: unknown, t: Type): number {
  const n = Number(v);
  const { size, signed } = (isNum(t) ? t : { size: 4, signed: true }) as Num;
  return size === 1 ? from332(n & 255) : size === 2 || signed ? n & 0xffff : from888(n);
}

/** Bits of the numbers for `setTextDatum`. */
const CENTER = 1;
const RIGHT = 2;
const MIDDLE = 4;
const BOTTOM = 8;
const BASELINE = 16;

export abstract class Sheet extends Paint {
  /** The color of drawing without a color, and the one of an empty picture. */
  pen = 0xffff;
  base = 0;
  letters: Face = CLASSIC;
  /** How much larger the letters are. It may be half a dot. */
  across = 1;
  down = 1;
  /** Text goes on at the top when the bottom is reached, or the picture moves up. */
  wrapDown = false;
  rolls = false;
  /** The part that `scroll` moves. */
  roll: readonly [x: number, y: number, w: number, h: number] | undefined;
  clip: readonly [x: number, y: number, w: number, h: number] | undefined;
  spot: readonly [number, number] | undefined;
  /** Colors are numbers in a list of colors. */
  get listed(): boolean {
    return false;
  }

  /** Puts a color into an area that lies in the picture, and colors line by line. */
  protected abstract lay(x: number, y: number, w: number, h: number, color: number): void;
  protected abstract place(x: number, y: number, w: number, h: number, colors: Uint16Array): void;

  /** A color as the program gave it. */
  shade(v: unknown, t: Type): number {
    return this.listed ? Number(v) & 255 : colorOf(v, t);
  }

  private cut(x: number, y: number, w: number, h: number): [x: number, y: number, w: number, h: number] {
    const { clip } = this;
    if (!clip) return [x, y, w, h];
    const [left, top] = [Math.max(x, clip[0]), Math.max(y, clip[1])];
    return [left, top, Math.min(x + w, clip[0] + clip[2]) - left, Math.min(y + h, clip[1] + clip[3]) - top];
  }

  protected block(x: number, y: number, w: number, h: number, color: number): void {
    const [a, b, c, d] = this.cut(x, y, w, h);
    if (c > 0 && d > 0) this.lay(a, b, c, d, color);
  }

  protected image(x: number, y: number, w: number, h: number, colors: Uint16Array): void {
    const [a, b, c, d] = this.cut(x, y, w, h);
    if (c <= 0 || d <= 0) return;
    if (c === w && d === h) return this.place(x, y, w, h, colors);
    const part = new Uint16Array(c * d);
    for (let j = 0; j < d; j++) part.set(colors.subarray((b - y + j) * w + a - x, (b - y + j) * w + a - x + c), j * c);
    this.place(a, b, c, d, part);
  }

  // Letters

  override get tallness(): number {
    return Math.trunc(this.letters.tall * this.down);
  }

  private known(c: number): { left: number; wide: number; step: number; runs: readonly (readonly [number, number, number])[] | undefined } {
    const sign = this.letters.sign(c);
    if (sign) return sign;
    // A letter that the font does not have leaves an empty box, as wide as a space.
    const { step } = this.letters.sign(32)!;
    if (!this.letters.lacks) this.m.world.note('lgfx letter', `Bu yazı tipinde "${String.fromCharCode(c)}" harfi yok, yerine boş bir kutu çıkar. İçinde bu harf olan başka bir yazı tipi kullan ya da harfi değiştir.`, `This font has no letter "${String.fromCharCode(c)}", so an empty box is shown. Use a font that has it, or another letter.`);
    return { left: 0, wide: step, step, runs: undefined };
  }

  /** Draws one letter, and gives the dots to the next one. */
  private letterAt(x: number, y: number, c: number): number {
    const { across, down, color, ground } = this;
    const { left, wide, step, runs } = this.known(c);
    const [next, high] = [Math.trunc(step * across), Math.trunc(this.letters.tall * down)];
    const solid = ground !== color;
    if (!runs) {
      if (solid) this.rect(x, y, next, high, ground);
      if (next > 2 && high > 2) this.frame(x + 1, y + 1, next - 2, high - 2, color);
      return next;
    }
    const first = Math.min(0, Math.trunc(left * across));
    const room = Math.max(next, Math.trunc((left + wide) * across)) - first;
    const pieces = runs.map(([i, j, n]) => {
      const [a, b] = [Math.trunc(i * across), Math.trunc(j * down)];
      return [a, b, Math.max(1, Math.trunc((i + n) * across) - a), Math.max(1, Math.trunc((j + 1) * down) - b)] as const;
    });
    if (!solid || room <= 0) for (const [i, j, w, h] of pieces) this.rect(x + i, y + j, w, h, color);
    else {
      // With a ground the whole place of the letter goes out at once, so that nothing flickers.
      const dots = new Uint16Array(room * high).fill(ground);
      for (const [i, j, w, h] of pieces) for (let k = j; k < Math.min(high, j + h); k++) dots.fill(color, k * room + Math.max(0, i - first), k * room + Math.min(room, i - first + w));
      this.colors(x + first, y, new Ref(dots as unknown as unknown[], 0), room, high);
    }
    return next;
  }

  private measure(list: readonly number[]): number {
    let [left, right] = [0, 0];
    for (const [i, c] of list.entries()) {
      const s = this.known(c);
      const over = Math.trunc(s.left * this.across);
      if (!i && over < 0) left = -over;
      right = left + Math.max(Math.trunc(s.step * this.across), Math.trunc(s.wide * this.across) + over);
      left += Math.trunc(s.step * this.across);
    }
    return right;
  }

  override span(words: string): number {
    return this.measure(lettersOf(words).filter((c) => c > 31));
  }
  /** The same for a program that only asks. */
  measured(m: Machine, words: string, face: Face | undefined): number {
    this.m = m;
    return this.lettered(face, () => this.span(words));
  }

  /** Lines between the place that the program gave and the top of the letters. */
  private above(datum: number): number {
    const high = this.tallness;
    return datum & MIDDLE ? high >> 1 : datum & BOTTOM ? high : datum & BASELINE ? Math.trunc(this.letters.base * this.down) : 0;
  }

  override words(text: string, x: number, y: number, datum = this.datum): number {
    const list = lettersOf(text).filter((c) => c > 31);
    const wide = this.measure(list);
    y -= this.above(datum);
    const more = this.padding - wide;
    if (more > 0 && this.ground !== this.color) {
      const [before, half] = [this.padding >> 1, wide >> 1];
      if (datum & CENTER) {
        this.rect(x - before, y, before - half, this.tallness, this.ground);
        this.rect(x + wide - half, y, more - before + half, this.tallness, this.ground);
      } else if (datum & RIGHT) this.rect(x - this.padding, y, more, this.tallness, this.ground);
      else this.rect(x + wide, y, more, this.tallness, this.ground);
    }
    x -= datum & CENTER ? wide >> 1 : datum & RIGHT ? wide : 0;
    const first = list.length ? Math.trunc(this.known(list[0]!).left * this.across) : 0;
    if (first < 0) x -= first;
    for (const c of list) x += this.letterAt(x, y, c);
    return wide;
  }

  override text(bytes: string): void {
    const [x0, y0, w0, h0] = this.rolls ? (this.roll ?? [0, 0, this.width, this.height]) : (this.clip ?? [0, 0, this.width, this.height]);
    const line = Math.trunc(this.letters.line * this.down);
    for (const c of lettersOf(bytes)) {
      if (c === 10) [this.x, this.y] = [this.rolls ? x0 : 0, this.y + line];
      if (c < 32) continue;
      const s = this.known(c);
      const over = Math.trunc(s.left * this.across);
      if (this.wrap || this.rolls) {
        if (this.x + Math.max(over + Math.trunc(s.wide * this.across), Math.trunc(s.step * this.across)) > x0 + w0) [this.x, this.y] = [x0 - Math.min(0, over), this.y + line];
        this.x = Math.max(this.x, x0 - over);
      }
      const above = this.above(this.datum);
      let top = this.y - above;
      if (this.rolls) {
        const out = top + this.tallness - (y0 + h0);
        if (top < y0) top = y0;
        else if (out > 0) {
          this.move(0, -out);
          top -= out;
        }
      } else if (this.wrapDown && (top + this.tallness > y0 + h0 || top < y0)) top = y0;
      this.y = top + above;
      this.x += this.letterAt(this.x, top, c);
    }
  }

  /** Runs something with another font. */
  lettered<T>(face: Face | undefined, what: () => T): T {
    const before = this.letters;
    this.letters = face ?? before;
    const value = what();
    this.letters = before;
    return value;
  }

  choose(m: Machine, face: Face): void {
    this.letters = face;
    const { lacks } = face;
    if (lacks) m.world.note(`lgfx font ${lacks}`, `${lacks} yazı tipi burada yok, yerine benzer boyda başka bir yazı tipi gösteriliyor. Gerçek kartta ${lacks} çıkar. Burada da aynı görünsün istersen fonts::FreeSans12pt7b gibi bir yazı tipi seç.`, `The font ${lacks} is not here, and another one of about its size is shown. The real board shows ${lacks}. Choose a font such as fonts::FreeSans12pt7b to see the same here.`);
  }

  // Shapes

  /** A ring or a piece of it. Angles go with the clock and start on the right. `edge`: only its outline. */
  ring(x: number, y: number, rx: readonly [number, number], ry: readonly [number, number], from: number, to: number, color: number, edge: boolean): void {
    const [ax, bx] = [Math.max(...rx), Math.min(...rx)];
    const [ay, by] = [Math.max(...ry), Math.min(...ry)];
    if (bx < 0 || by < 0) return;
    const round = Math.abs(to - from) >= 360;
    const turn = (v: number): number => ((v % 360) + 360) % 360;
    const [start, span] = [turn(from), round ? 360 : turn(to - from)];
    const near = (i: number, j: number, a: number, b: number): number => (a && b ? Math.hypot(i / (a + 0.5), j / (b + 0.5)) : Math.hypot(i, j) * 2);
    const inside = (i: number, j: number): boolean => round || turn((Math.atan2(j, i) * 180) / Math.PI - start) <= span;
    const lit = (i: number, j: number): boolean => near(i, j, ax, ay) <= 1 && (!bx || !by || Math.hypot(i / (bx - 0.5), j / (by - 0.5)) >= 1) && inside(i, j);
    for (let j = -ay; j <= ay; j++)
      for (let i = -ax; i <= ax; i++) {
        const on = (k: number): boolean => lit(k, j) && (!edge || !lit(k - 1, j) || !lit(k + 1, j) || !lit(k, j - 1) || !lit(k, j + 1));
        const first = i;
        while (i <= ax && on(i)) i++;
        if (i > first) this.rect(x + first, y + j, i - first, 1, color);
      }
  }

  /** A curve between its two ends. The points between them pull at it. */
  curve(points: readonly (readonly [number, number])[], color: number): void {
    const at = (t: number): readonly [number, number] => {
      let list = points;
      while (list.length > 1) list = list.slice(1).map(([x, y], i) => [list[i]![0] * (1 - t) + x * t, list[i]![1] * (1 - t) + y * t] as const);
      return list[0]!;
    };
    const steps = Math.max(4, Math.min(200, Math.ceil(points.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - points[i]![0], y - points[i]![1]), 0) / 4)));
    let [x, y] = points[0]!;
    for (let k = 1; k <= steps; k++) {
      const [i, j] = at(k / steps).map(Math.round) as [number, number];
      this.line(x, y, i, j, color);
      [x, y] = [i, j];
    }
  }

  /** Fills everything that hangs together and has the color of this place. */
  flood(x: number, y: number, color: number): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const old = this.look(x, y);
    if (old === color) return;
    const { width } = this;
    const open = [[x, y]];
    const seen = new Uint8Array(width * this.height);
    const free = (i: number, j: number): boolean => i >= 0 && j >= 0 && i < width && j < this.height && !seen[j * width + i] && this.look(i, j) === old;
    while (open.length) {
      const [i, j] = open.pop() as [number, number];
      if (!free(i, j)) continue;
      let [left, right] = [i, i];
      while (free(left - 1, j)) left--;
      while (free(right + 1, j)) right++;
      for (let k = left; k <= right; k++) seen[j * width + k] = 1;
      for (const n of [j - 1, j + 1]) for (let k = left; k <= right; k++) if (free(k, n) && (k === left || !free(k - 1, n))) open.push([k, n]);
      this.rect(left, j, right - left + 1, 1, color);
    }
  }

  /** A line with round ends that may be thicker at one end. `r0` and `r1`: half of how thick it is. */
  wedge(m: Machine, a: number, b: number, c: number, d: number, r0: number, r1: number, color: number): void {
    const r = Math.max(r0, r1) + 1;
    const long = Math.hypot(c - a, d - b);
    const thick = (i: number, j: number): number => (long && r0 !== r1 ? r0 + (r1 - r0) * Math.max(0, Math.min(1, ((i - a) * (c - a) + (j - b) * (d - b)) / long ** 2)) : r0);
    smooth(m, this, [Math.min(a, c) - r, Math.min(b, d) - r, Math.max(a, c) + r, Math.max(b, d) + r], (i, j) => distance(i, j, [a, b, c, d]) - thick(i, j), color, UNDER);
  }

  /** The colors of an area that lies in the picture. */
  grab(x: number, y: number, w: number, h: number): Uint16Array {
    return Uint16Array.from({ length: w * h }, (_, n) => this.look(x + (n % w), y + Math.trunc(n / w)));
  }

  /** Moves what is in the rolling part. What becomes free gets the color of the ground. */
  move(dx: number, dy: number): void {
    const [x, y, w, h] = this.roll ?? [0, 0, this.width, this.height];
    if (w <= 0 || h <= 0) return;
    const before = this.grab(x, y, w, h);
    const colors = new Uint16Array(w * h).fill(this.base);
    const [from, to] = [Math.max(0, dx), Math.min(w, w + dx)];
    if (to > from) for (let j = Math.max(0, dy); j < Math.min(h, h + dy); j++) colors.set(before.subarray((j - dy) * w + from - dx, (j - dy) * w + to - dx), j * w + from);
    this.colors(x, y, new Ref(colors as unknown as unknown[], 0), w, h);
  }
}

// What a program can call

type Draw = (s: Sheet, color: number, ...values: number[]) => void;
/** Everything that is drawn with one color. The library has each of them with the color at the end and without it. */
const SHAPES: readonly (readonly [name: string, takes: string, draw: Draw])[] = [
  ['drawPixel', 'int32_t x, int32_t y', (s, c, x, y) => s.pixel(x!, y!, c)],
  ['drawFastVLine', 'int32_t x, int32_t y, int32_t h', (s, c, x, y, h) => s.rect(x!, y!, 1, h!, c)],
  ['drawFastHLine', 'int32_t x, int32_t y, int32_t w', (s, c, x, y, w) => s.rect(x!, y!, w!, 1, c)],
  ['fillRect', 'int32_t x, int32_t y, int32_t w, int32_t h', (s, c, x, y, w, h) => s.rect(x!, y!, w!, h!, c)],
  ['drawRect', 'int32_t x, int32_t y, int32_t w, int32_t h', (s, c, x, y, w, h) => s.frame(x!, y!, w!, h!, c)],
  ['drawRoundRect', 'int32_t x, int32_t y, int32_t w, int32_t h, int32_t r', (s, c, x, y, w, h, r) => s.round(x!, y!, w!, h!, r!, c)],
  ['fillRoundRect', 'int32_t x, int32_t y, int32_t w, int32_t h, int32_t r', (s, c, x, y, w, h, r) => s.roundDisc(x!, y!, w!, h!, r!, c)],
  ['drawCircle', 'int32_t x, int32_t y, int32_t r', (s, c, x, y, r) => s.circle(x!, y!, r!, c)],
  ['fillCircle', 'int32_t x, int32_t y, int32_t r', (s, c, x, y, r) => s.disc(x!, y!, r!, c)],
  ['drawEllipse', 'int32_t x, int32_t y, int32_t rx, int32_t ry', (s, c, x, y, a, b) => s.ellipse(x!, y!, a!, b!, c, false)],
  ['fillEllipse', 'int32_t x, int32_t y, int32_t rx, int32_t ry', (s, c, x, y, a, b) => s.ellipse(x!, y!, a!, b!, c, true)],
  ['drawLine', 'int32_t x0, int32_t y0, int32_t x1, int32_t y1', (s, k, a, b, c, d) => s.line(a!, b!, c!, d!, k)],
  ['drawTriangle', 'int32_t x0, int32_t y0, int32_t x1, int32_t y1, int32_t x2, int32_t y2', (s, k, a, b, c, d, e, f) => s.triangle(a!, b!, c!, d!, e!, f!, k)],
  ['fillTriangle', 'int32_t x0, int32_t y0, int32_t x1, int32_t y1, int32_t x2, int32_t y2', (s, k, a, b, c, d, e, f) => s.fullTriangle(a!, b!, c!, d!, e!, f!, k)],
  ['drawBezier', 'int32_t x0, int32_t y0, int32_t x1, int32_t y1, int32_t x2, int32_t y2', (s, k, a, b, c, d, e, f) => s.curve([[a!, b!], [c!, d!], [e!, f!]], k)],
  ['drawBezier', 'int32_t x0, int32_t y0, int32_t x1, int32_t y1, int32_t x2, int32_t y2, int32_t x3, int32_t y3', (s, k, a, b, c, d, e, f, g, h) => s.curve([[a!, b!], [c!, d!], [e!, f!], [g!, h!]], k)],
  ['drawArc', 'int32_t x, int32_t y, int32_t r0, int32_t r1, float angle0, float angle1', (s, k, x, y, a, b, c, d) => s.ring(x!, y!, [a!, b!], [a!, b!], c!, d!, k, true)],
  ['fillArc', 'int32_t x, int32_t y, int32_t r0, int32_t r1, float angle0, float angle1', (s, k, x, y, a, b, c, d) => s.ring(x!, y!, [a!, b!], [a!, b!], c!, d!, k, false)],
  ['drawEllipseArc', 'int32_t x, int32_t y, int32_t r0x, int32_t r1x, int32_t r0y, int32_t r1y, float angle0, float angle1', (s, k, x, y, a, b, c, d, e, f) => s.ring(x!, y!, [a!, b!], [c!, d!], e!, f!, k, true)],
  ['fillEllipseArc', 'int32_t x, int32_t y, int32_t r0x, int32_t r1x, int32_t r0y, int32_t r1y, float angle0, float angle1', (s, k, x, y, a, b, c, d, e, f) => s.ring(x!, y!, [a!, b!], [c!, d!], e!, f!, k, false)],
  ['floodFill', 'int32_t x, int32_t y', (s, c, x, y) => s.flood(x!, y!, c)],
  ['paint', 'int32_t x, int32_t y', (s, c, x, y) => s.flood(x!, y!, c)],
  ['fillScreen', '', (s, c) => s.rect(0, 0, s.width, s.height, c)],
];
const shapes: Functions = Object.fromEntries(
  // The functions for pieces between startWrite and endWrite do the same here.
  [...SHAPES, ...SHAPES.filter(([name]) => /^(drawPixel|drawFast|fillRect)/.test(name)).map(([name, list, draw]) => [name.replace('draw', 'write').replace('fill', 'writeFill'), list, draw] as const)].flatMap(([name, list, draw]) => {
    const count = list ? list.split(',').length : 0;
    return [
      [`void ${name}(${list}${list && ', '}any color)`, (m: Machine, s: Sheet, ...v: unknown[]) => {
        s.pen = s.shade(v[count], v[count + 1] as Type);
        s.draw(m, () => draw(s, s.pen, ...(v.slice(0, count) as number[])));
      }],
      [`void ${name}(${list})`, (m: Machine, s: Sheet, ...v: number[]) => s.draw(m, () => draw(s, s.pen, ...v))],
    ];
  }),
);

/** Shapes with soft edges, which always take their color along. */
const soft = (s: Sheet, c: number, draw: () => void): void => {
  s.pen = c;
  draw();
};
const gradientLine = (m: Machine, s: Sheet, a: number, b: number, c: number, d: number, from: number, to: number): void =>
  s.draw(m, () => {
    const n = Math.max(Math.abs(c - a), Math.abs(d - b));
    for (let k = 0; k <= n; k++) s.pixel(Math.round(a + ((c - a) * k) / (n || 1)), Math.round(b + ((d - b) * k) / (n || 1)), blend(1 - k / (n || 1), from, to));
  });

/** Sets the font for one command: one by its name, or one by its number. */
const faceOf = (v: unknown): Face | undefined => (v instanceof Ref ? freeFace(v) : typeof v === 'number' ? (v ? numberedFace(v) : undefined) : (v as Face | undefined));
const say = (m: Machine, s: Sheet, text: string, x: number, y: number, datum: number, font?: unknown): number => {
  let wide = 0;
  const face = faceOf(font);
  if (face?.lacks) s.choose(m, face);
  s.draw(m, () => (wide = s.lettered(face, () => s.words(text, x, y, datum))));
  return wide;
};
/** `drawString(text, x, y)`, and the same with a font in the two ways to name one. */
const written = (how: string, act: (m: Machine, s: Sheet, values: unknown[], font: unknown) => unknown, count: number): Functions => ({
  [`${how})`]: (m: Machine, s: Sheet, ...v: unknown[]) => act(m, s, v, undefined),
  [`${how}, IFont font)`]: (m: Machine, s: Sheet, ...v: unknown[]) => act(m, s, v, v[count]),
  [`${how}, uint8_t font)`]: (m: Machine, s: Sheet, ...v: unknown[]) => act(m, s, v, v[count] === 0 ? CLASSIC : v[count]),
  [`${how}, const GFXfont* font)`]: (m: Machine, s: Sheet, ...v: unknown[]) => act(m, s, v, v[count]),
});
const size = (_m: Machine, s: Sheet, x: number, y = x): void => void ([s.across, s.down] = [x > 0 ? x : 1, y > 0 ? y : 1]);

const picture = (m: Machine, s: Sheet, x: number, y: number, w: number, h: number, data: unknown, t: Type, clear?: number): void => {
  const to = t.k === 'ptr' && isNum(t.to) ? t.to : undefined;
  if (!(data instanceof Ref) || !to || to.size > 2) return m.stop('pushImage burada uint16_t (16 bit renk) ya da uint8_t (8 bit renk) listesi ister.', 'pushImage needs a list of uint16_t (colors of 16 bits) or uint8_t (colors of 8 bits) here.');
  if (to.size === 1) {
    const colors = Uint16Array.from({ length: w * h }, (_, i) => (s.listed ? Number(data.at[data.i + i] ?? 0) : from332(Number(data.at[data.i + i] ?? 0) & 255)));
    return s.draw(m, () => s.colors(x, y, new Ref(colors as unknown as unknown[], 0), w, h, false, clear));
  }
  // A plain list goes out byte by byte as it lies in the memory, which turns the two bytes of each color round.
  const swap = to.own !== 'rgb565_t' && !s.swaps;
  if (swap) m.world.note('lgfx swap', 'Resmin renkleri yanlışsa pushImage komutundan önce setSwapBytes(true); yaz.', 'If the colors of the picture are wrong, write setSwapBytes(true); before pushImage.');
  s.draw(m, () => s.colors(x, y, data, w, h, swap, clear));
};

/** Pictures in a file format. To show them rightly the file would have to be unpacked, which is not here yet. */
const packed: Functions = Object.fromEntries(
  ['Bmp', 'Jpg', 'Png', 'Qoi'].flatMap((kind) =>
    [`bool draw${kind}(any data, ...)`, `bool draw${kind}File(any file, ...)`].map((how) => [how, (m: Machine, _s: Sheet) => m.stop(`draw${kind} burada henüz çalışmıyor. Resmi 16 bit renk listesine çevir ve pushImage ile göster.`, `draw${kind} does not work here yet. Turn the picture into a list of 16 bit colors and show it with pushImage.`)]),
  ),
);

/** Functions of everything that can be drawn on. */
export const sheetMethods: Functions = {
  ...printing<Sheet>((m, s, bytes) => {
    s.draw(m, () => s.text(bytes));
    return bytes.length;
  }),
  ...shapes,
  ...packed,
  'int32_t width()': (_m: Machine, s: Sheet) => s.width,
  'int32_t height()': (_m: Machine, s: Sheet) => s.height,
  'uint8_t getRotation()': (_m: Machine, s: Sheet) => s.rotation,
  'void setColor(any color)': (_m: Machine, s: Sheet, c: unknown, t: Type) => void (s.pen = s.shade(c, t)),
  'void setColor(uint8_t r, uint8_t g, uint8_t b)': (_m: Machine, s: Sheet, r: number, g: number, b: number) => void (s.pen = color565(r, g, b)),
  'void setBaseColor(any color)': (_m: Machine, s: Sheet, c: unknown, t: Type) => void (s.base = s.shade(c, t)),
  ...Object.fromEntries(
    ['clear', 'clearDisplay'].flatMap((name) => [
      [`void ${name}()`, (m: Machine, s: Sheet) => s.draw(m, () => s.rect(0, 0, s.width, s.height, (s.pen = s.base)))],
      [`void ${name}(any color)`, (m: Machine, s: Sheet, c: unknown, t: Type) => s.draw(m, () => s.rect(0, 0, s.width, s.height, (s.pen = s.base = s.shade(c, t))))],
    ]),
  ),
  'uint8_t color332(uint8_t r, uint8_t g, uint8_t b)': (_m: Machine, _s: Sheet, r: number, g: number, b: number) => (r & 0xe0) | ((g >> 3) & 0x1c) | (b >> 6),
  'uint16_t color565(uint8_t r, uint8_t g, uint8_t b)': (_m: Machine, _s: Sheet, r: number, g: number, b: number) => color565(r, g, b),
  'uint32_t color888(uint8_t r, uint8_t g, uint8_t b)': (_m: Machine, _s: Sheet, r: number, g: number, b: number) => r * 65536 + g * 256 + b,
  'uint32_t color16to24(uint16_t color)': (_m: Machine, _s: Sheet, c: number) => (Math.round(((c >> 11) * 255) / 31) << 16) | (Math.round((((c >> 5) & 63) * 255) / 63) << 8) | Math.round(((c & 31) * 255) / 31),
  'void startWrite(bool on = true)': (m: Machine) => takes(m, 1),
  'void endWrite()': (m: Machine) => takes(m, 1),
  'void beginTransaction()': (m: Machine) => takes(m, 1),
  'void endTransaction()': (m: Machine) => takes(m, 1),
  // Everything reaches the picture at once here, so there is never anything to wait for.
  'void display()': (m: Machine) => takes(m, 1),
  'void waitDisplay()': (m: Machine) => takes(m, 1),
  'bool displayBusy()': () => 0,
  'void initDMA()': (m: Machine) => takes(m, 1),
  'void waitDMA()': (m: Machine) => takes(m, 1),
  'bool dmaBusy()': () => 0,
  'void setSwapBytes(bool on)': (_m: Machine, s: Sheet, on: number) => void (s.swaps = !!on),
  'bool getSwapBytes()': (_m: Machine, s: Sheet) => Number(s.swaps),
  'uint16_t readPixel(int32_t x, int32_t y)': (m: Machine, s: Sheet, x: number, y: number) => {
    let c = 0;
    s.draw(m, () => (c = x < 0 || y < 0 || x >= s.width || y >= s.height ? 0 : s.look(x, y)));
    return c;
  },
  'void readRect(int32_t x, int32_t y, int32_t w, int32_t h, uint16_t* data)': (m: Machine, s: Sheet, x: number, y: number, w: number, h: number, r: Ref) => {
    if (x < 0 || y < 0 || w < 1 || h < 1 || x + w > s.width || y + h > s.height) return;
    // As in the memory of the display: the two bytes of each color the other way round.
    s.draw(m, () => s.grab(x, y, w, h).forEach((c, i) => (r.at[r.i + i] = s.swaps ? c : ((c & 255) << 8) | (c >> 8))));
  },
  'void copyRect(int32_t x, int32_t y, int32_t w, int32_t h, int32_t from_x, int32_t from_y)': (m: Machine, s: Sheet, x: number, y: number, w: number, h: number, a: number, b: number) => {
    if (a < 0 || b < 0 || w < 1 || h < 1 || a + w > s.width || b + h > s.height) return;
    s.draw(m, () => s.colors(x, y, new Ref(s.grab(a, b, w, h) as unknown as unknown[], 0), w, h));
  },
  'void setClipRect(int32_t x, int32_t y, int32_t w, int32_t h)': (_m: Machine, s: Sheet, x: number, y: number, w: number, h: number) => {
    const [left, top] = [Math.max(0, x), Math.max(0, y)];
    s.clip = [left, top, Math.max(0, Math.min(s.width, x + w) - left), Math.max(0, Math.min(s.height, y + h) - top)];
  },
  'void clearClipRect()': (_m: Machine, s: Sheet) => void (s.clip = undefined),
  'void setScrollRect(int32_t x, int32_t y, int32_t w, int32_t h)': (_m: Machine, s: Sheet, x: number, y: number, w: number, h: number) => void (s.roll = [x, y, Math.min(w, s.width - x), Math.min(h, s.height - y)]),
  'void setScrollRect(int32_t x, int32_t y, int32_t w, int32_t h, any color)': (_m: Machine, s: Sheet, x: number, y: number, w: number, h: number, c: unknown, t: Type) => {
    s.roll = [x, y, Math.min(w, s.width - x), Math.min(h, s.height - y)];
    s.base = s.shade(c, t);
  },
  'void clearScrollRect()': (_m: Machine, s: Sheet) => void (s.roll = undefined),
  'void scroll(int32_t dx, int32_t dy = 0)': (m: Machine, s: Sheet, dx: number, dy: number) => s.draw(m, () => s.move(dx, dy)),
  'void setPivot(float x, float y)': (_m: Machine, s: Sheet, x: number, y: number) => void (s.spot = [x, y]),
  'float getPivotX()': (_m: Machine, s: Sheet) => s.spot?.[0] ?? s.width >> 1,
  'float getPivotY()': (_m: Machine, s: Sheet) => s.spot?.[1] ?? s.height >> 1,

  // Soft edges
  'void drawSmoothLine(int32_t x0, int32_t y0, int32_t x1, int32_t y1, any color)': (m: Machine, s: Sheet, a: number, b: number, c: number, d: number, k: unknown, t: Type) => s.wedge(m, a, b, c, d, 0.5, 0.5, s.shade(k, t)),
  'void drawWideLine(int32_t x0, int32_t y0, int32_t x1, int32_t y1, float r, any color)': (m: Machine, s: Sheet, a: number, b: number, c: number, d: number, r: number, k: unknown, t: Type) => s.wedge(m, a, b, c, d, r, r, s.shade(k, t)),
  'void drawWedgeLine(int32_t x0, int32_t y0, int32_t x1, int32_t y1, float r0, float r1, any color)': (m: Machine, s: Sheet, a: number, b: number, c: number, d: number, r0: number, r1: number, k: unknown, t: Type) => s.wedge(m, a, b, c, d, r0, r1, s.shade(k, t)),
  'void drawSpot(int32_t x, int32_t y, float r, any color)': (m: Machine, s: Sheet, x: number, y: number, r: number, k: unknown, t: Type) => s.wedge(m, x, y, x, y, r, r, s.shade(k, t)),
  'void fillSmoothCircle(int32_t x, int32_t y, int32_t r, any color)': (m: Machine, s: Sheet, x: number, y: number, r: number, k: unknown, t: Type) => soft(s, s.shade(k, t), () => smooth(m, s, around(x, y, r), (i, j) => Math.hypot(i - x, j - y) - r - 0.25, s.pen, UNDER)),
  'void fillSmoothRoundRect(int32_t x, int32_t y, int32_t w, int32_t h, int32_t r, any color)': (m: Machine, s: Sheet, x: number, y: number, w: number, h: number, r: number, k: unknown, t: Type) =>
    soft(s, s.shade(k, t), () => {
      const [a, b] = [(w - 1) / 2, (h - 1) / 2];
      const out = Math.min(r, a, b);
      smooth(m, s, [x - 1, y - 1, x + w, y + h], (i, j) => Math.hypot(Math.max(0, Math.abs(i - x - a) - a + out), Math.max(0, Math.abs(j - y - b) - b + out)) - out - 0.5, s.pen, UNDER);
    }),
  'void fillRectAlpha(int32_t x, int32_t y, int32_t w, int32_t h, uint8_t alpha, any color)': (m: Machine, s: Sheet, x: number, y: number, w: number, h: number, alpha: number, k: unknown, t: Type) =>
    s.draw(m, () => {
      const c = s.shade(k, t);
      for (let j = Math.max(0, y); j < Math.min(s.height, y + h); j++) for (let i = Math.max(0, x); i < Math.min(s.width, x + w); i++) s.pixel(i, j, blend(alpha / 255, c, s.look(i, j)));
    }),
  'void drawGradientLine(int32_t x0, int32_t y0, int32_t x1, int32_t y1, any from, any to)': (m: Machine, s: Sheet, a: number, b: number, c: number, d: number, v: unknown, t: Type, w: unknown, u: Type) => gradientLine(m, s, a, b, c, d, s.shade(v, t), s.shade(w, u)),
  'void drawGradientHLine(int32_t x, int32_t y, int32_t w, any from, any to)': (m: Machine, s: Sheet, x: number, y: number, n: number, v: unknown, t: Type, w: unknown, u: Type) => gradientLine(m, s, x, y, x + n - 1, y, s.shade(v, t), s.shade(w, u)),
  'void drawGradientVLine(int32_t x, int32_t y, int32_t h, any from, any to)': (m: Machine, s: Sheet, x: number, y: number, n: number, v: unknown, t: Type, w: unknown, u: Type) => gradientLine(m, s, x, y, x, y + n - 1, s.shade(v, t), s.shade(w, u)),
  'void progressBar(int x, int y, int w, int h, uint8_t value)': (m: Machine, s: Sheet, x: number, y: number, w: number, h: number, value: number) =>
    s.draw(m, () => {
      s.frame(x, y, w, h, 0x09f1);
      s.rect(x + 1, y + 1, Math.trunc((w * Math.min(100, value)) / 100), h - 1, 0x09f1);
    }),

  // Pictures
  'void drawBitmap(int32_t x, int32_t y, const uint8_t* bitmap, int32_t w, int32_t h, any color)': (m: Machine, s: Sheet, x: number, y: number, r: Ref, w: number, h: number, c: unknown, t: Type) => s.draw(m, () => s.bitmap(x, y, r, w, h, s.shade(c, t))),
  'void drawBitmap(int32_t x, int32_t y, const uint8_t* bitmap, int32_t w, int32_t h, any color, any back)': (m: Machine, s: Sheet, x: number, y: number, r: Ref, w: number, h: number, c: unknown, t: Type, b: unknown, u: Type) => s.draw(m, () => s.bitmap(x, y, r, w, h, s.shade(c, t), s.shade(b, u))),
  'void drawXBitmap(int32_t x, int32_t y, const uint8_t* bitmap, int32_t w, int32_t h, any color)': (m: Machine, s: Sheet, x: number, y: number, r: Ref, w: number, h: number, c: unknown, t: Type) => s.draw(m, () => s.bitmap(x, y, r, w, h, s.shade(c, t), undefined, true)),
  'void pushImage(int32_t x, int32_t y, int32_t w, int32_t h, any data)': picture,
  'void pushImage(int32_t x, int32_t y, int32_t w, int32_t h, any data, any clear)': (m: Machine, s: Sheet, x: number, y: number, w: number, h: number, d: unknown, t: Type, c: unknown, u: Type) => picture(m, s, x, y, w, h, d, t, s.shade(c, u)),

  // Text
  'void setCursor(int32_t x, int32_t y)': (_m: Machine, s: Sheet, x: number, y: number) => void ([s.x, s.y] = [x, y]),
  'void setCursor(int32_t x, int32_t y, IFont font)': (m: Machine, s: Sheet, x: number, y: number, f: Face) => {
    [s.x, s.y] = [x, y];
    s.choose(m, f);
  },
  'int32_t getCursorX()': (_m: Machine, s: Sheet) => s.x,
  'int32_t getCursorY()': (_m: Machine, s: Sheet) => s.y,
  'void setTextColor(any color)': (_m: Machine, s: Sheet, c: unknown, t: Type) => void (s.color = s.ground = s.shade(c, t)),
  'void setTextColor(any color, any back)': (_m: Machine, s: Sheet, c: unknown, t: Type, b: unknown, u: Type) => void ([s.color, s.ground] = [s.shade(c, t), s.shade(b, u)]),
  'void setTextSize(float size)': (m: Machine, s: Sheet, x: number) => size(m, s, x),
  'void setTextSize(float x, float y)': size,
  'float getTextSizeX()': (_m: Machine, s: Sheet) => s.across,
  'float getTextSizeY()': (_m: Machine, s: Sheet) => s.down,
  'void setTextDatum(uint8_t datum)': (_m: Machine, s: Sheet, datum: number) => void (s.datum = datum),
  'uint8_t getTextDatum()': (_m: Machine, s: Sheet) => s.datum,
  'void setTextPadding(uint32_t width)': (_m: Machine, s: Sheet, w: number) => void (s.padding = w),
  'uint32_t getTextPadding()': (_m: Machine, s: Sheet) => s.padding,
  'void setTextWrap(bool across, bool down = false)': (_m: Machine, s: Sheet, x: number, y: number) => void ([s.wrap, s.wrapDown] = [!!x, !!y]),
  'void setTextScroll(bool on)': (_m: Machine, s: Sheet, on: number) => {
    s.rolls = !!on;
    // The text begins at the left edge of the part that rolls.
    if (on) s.x = Math.max(s.x, s.roll?.[0] ?? 0);
  },
  'void setFont(IFont font)': (m: Machine, s: Sheet, f: Face) => s.choose(m, f),
  'void setFont(const GFXfont* font)': (_m: Machine, s: Sheet, f: unknown) => void (s.letters = f instanceof Ref ? freeFace(f) : CLASSIC),
  'void setFreeFont(IFont font)': (m: Machine, s: Sheet, f: Face) => s.choose(m, f),
  'void setFreeFont(const GFXfont* font = 0)': (_m: Machine, s: Sheet, f: unknown) => void (s.letters = f instanceof Ref ? freeFace(f) : CLASSIC),
  'void setTextFont(int font)': (_m: Machine, s: Sheet, n: number) => void (s.letters = numberedFace(n)),
  'void setTextFont(IFont font)': (m: Machine, s: Sheet, f: Face) => s.choose(m, f),
  'void unloadFont()': (_m: Machine, s: Sheet) => void (s.letters = CLASSIC),
  'bool loadFont(any data, ...)': (m: Machine) => m.stop('Hazır yazı tipi dosyaları (loadFont) burada henüz açılmıyor. setFont(&fonts::FreeSans12pt7b); gibi bir yazı tipi seç.', 'Files with fonts (loadFont) cannot be opened here yet. Choose a font, such as setFont(&fonts::FreeSans12pt7b);'),
  'int32_t fontHeight()': (_m: Machine, s: Sheet) => s.tallness,
  'int32_t fontHeight(IFont font)': (_m: Machine, s: Sheet, f: Face) => s.lettered(f, () => s.tallness),
  'int32_t fontHeight(uint8_t font)': (_m: Machine, s: Sheet, n: number) => s.lettered(numberedFace(n), () => s.tallness),
  'int32_t fontWidth()': (_m: Machine, s: Sheet) => Math.trunc((s.letters.sign(48)?.step ?? 6) * s.across),
  ...written('int32_t textWidth(text words', (m, s, [words], font) => ((m.time += 2), s.measured(m, String(words), faceOf(font))), 1),
  ...written('size_t drawString(text words, int32_t x, int32_t y', (m, s, [w, x, y], font) => say(m, s, w as string, x as number, y as number, s.datum, font), 3),
  ...written('size_t drawCenterString(text words, int32_t x, int32_t y', (m, s, [w, x, y], font) => say(m, s, w as string, x as number, y as number, CENTER, font), 3),
  ...written('size_t drawCentreString(text words, int32_t x, int32_t y', (m, s, [w, x, y], font) => say(m, s, w as string, x as number, y as number, CENTER, font), 3),
  ...written('size_t drawRightString(text words, int32_t x, int32_t y', (m, s, [w, x, y], font) => say(m, s, w as string, x as number, y as number, RIGHT, font), 3),
  ...written('size_t drawNumber(long number, int32_t x, int32_t y', (m, s, [n, x, y], font) => say(m, s, String(n), x as number, y as number, s.datum, font), 3),
  ...written('size_t drawFloat(float number, uint8_t digits, int32_t x, int32_t y', (m, s, [n, d, x, y], font) => say(m, s, decimals(n as number, d as number), x as number, y as number, s.datum, font), 4),
  'size_t drawChar(uint16_t c, int32_t x, int32_t y)': (m: Machine, s: Sheet, c: number, x: number, y: number) => say(m, s, String.fromCharCode(c & 127), x, y, 0),
  'size_t drawChar(uint16_t c, int32_t x, int32_t y, uint8_t font)': (m: Machine, s: Sheet, c: number, x: number, y: number, n: number) => say(m, s, String.fromCharCode(c & 127), x, y, 0, n || CLASSIC),
};

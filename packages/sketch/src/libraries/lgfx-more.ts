import { takes } from '../core.ts';
import type { Functions, LibClass } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { isNum, type Type } from '../types.ts';
import { listedColors, Picture } from './lgfx-display.ts';
import { sheetMethods, type Sheet } from './lgfx-sheet.ts';
import { qrCode } from './qr-code.ts';
import { blend } from './tft-espi.ts';

// What M5GFX and LovyanGFX have besides the plain drawing: QR codes, areas that go from one color to another, pictures
// that are turned on their way to the display, buttons to draw, and the look of the text to keep and to put back.

/** A white square with the code in it. It starts with the size `version` and grows until the text fits (LGFXBase.cpp). */
function code(m: Machine, s: Sheet, words: string, x: number, y: number, w: number, version: number, margin: number): void {
  const side = w === -1 ? Math.trunc((Math.min(s.width, s.height) * 9) / 10) : w;
  const [left, top] = x === -1 || y === -1 ? [(s.width - side) >> 1, (s.height - side) >> 1] : [x, y];
  let found = undefined;
  for (let v = Math.max(1, version); v <= 40 && !found; v++) found = qrCode(words, v);
  if (!found) return m.world.note('lgfx qr', 'Bu metin bir QR koda sığmaz. En çok 2953 harf yazabilirsin.', 'This text does not fit into a QR code. It can have 2953 letters at most.');
  const { size, dark } = found;
  let dot = Math.trunc(side / size);
  // Four dots of white around it, as readers want it.
  if (margin && (side - size * dot) >> 1 < dot * 4) dot = Math.trunc((side - dot * 8) / size);
  if (!dot) m.world.note('lgfx qr small', `Bu QR kod ${size} x ${size} kare ister, ama ona verilen yer ${side} nokta. Daha büyük bir yer ver ya da metni kısalt.`, `This QR code needs ${size} x ${size} squares, but the place for it has ${side} dots. Give it more room, or make the text shorter.`);
  const edge = (side - size * dot) >> 1;
  // The library looks for the best of eight patterns, which takes its time.
  takes(m, size * size * 20);
  s.draw(m, () => {
    s.rect(left, top, side, side, 0xffff);
    for (let j = 0; dot && j < size; j++)
      for (let i = 0, from = 0; i <= size; i++) {
        if (i < size && dark[j * size + i]) continue;
        if (i > from) s.rect(left + edge + from * dot, top + edge + j * dot, (i - from) * dot, dot, 0);
        from = i + 1;
      }
  });
}

/** From one color to another: to the right (0), down (1), or from the middle to the corners (2). */
function area(m: Machine, s: Sheet, x: number, y: number, w: number, h: number, from: number, to: number, how: number): void {
  const mix = (part: number): number => blend(1 - Math.min(1, part), from, to);
  s.draw(m, () => {
    if (how === 1) for (let j = 0; j < h; j++) s.rect(x, y + j, w, 1, mix(j / h));
    else if (how === 0) for (let i = 0; i < w; i++) s.rect(x + i, y, 1, h, mix(i / w));
    else if (w > 1 && h > 1) {
      const most = Math.max(w, h);
      const [cx, cy, tall, wide] = [(w - 1) / 2, (h - 1) / 2, h / most, w / most];
      const colors = new Uint16Array(w * h);
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) colors[j * w + i] = mix(Math.hypot((cx - Math.min(i, w - 1 - i)) * tall, (cy - j) * wide) / Math.hypot(cx, cy));
      s.colors(x, y, new Ref(colors as unknown as unknown[], 0), w, h);
    }
  });
}

/** A picture from a list of colors, turned around its point (fx, fy), which goes to (x, y). */
function turned(m: Machine, s: Sheet, [x, y, fx, fy, angle, zx, zy, w, h]: number[], data: unknown, t: Type, clear?: number): void {
  const size = t.k === 'ptr' && isNum(t.to) ? t.to.size : 0;
  if (!(data instanceof Ref) || !size || size > 2) return m.stop('pushImageRotateZoom burada uint16_t (16 bit renk) ya da uint8_t (8 bit renk) listesi ister.', 'pushImageRotateZoom needs a list of uint16_t (colors of 16 bits) or uint8_t (colors of 8 bits) here.');
  const [cos, sin] = [Math.cos((angle! * Math.PI) / 180), Math.sin((angle! * Math.PI) / 180)];
  const list = listedColors(data, t, w! * h!);
  const plain = size === 1 || s.swaps || (t.k === 'ptr' && isNum(t.to) && t.to.own === 'rgb565_t');
  const picture = Picture.of(Uint16Array.from(plain ? list : list.map((c) => ((c & 255) << 8) | (c >> 8))), w!, h!);
  picture.mapped(m, s, [cos * zx!, -sin * zy!, x! - fx! * cos * zx! + fy! * sin * zy!, sin * zx!, cos * zy!, y! - fx! * sin * zx! - fy! * cos * zy!], clear);
}

/** How text looks, without its font: what the library calls TextStyle. */
type Look = Pick<Sheet, 'color' | 'ground' | 'across' | 'down' | 'datum' | 'padding'>;
const lookOf = ({ color, ground, across, down, datum, padding }: Look): Look => ({ color, ground, across, down, datum, padding });

const ROTATED = 'float x, float y, float from_x, float from_y, float angle, float zoom_x, float zoom_y, int32_t w, int32_t h, any data';
export const moreMethods: Functions = {
  'void qrcode(text words, int32_t x = -1, int32_t y = -1, int32_t width = -1, uint8_t version = 1, bool margin = false)': code,
  'void fillGradientRect(int32_t x, int32_t y, uint32_t w, uint32_t h, any from, any to, uint8_t style = 2)': (m: Machine, s: Sheet, x: number, y: number, w: number, h: number, a: unknown, t: Type, b: unknown, u: Type, how: number) => area(m, s, x, y, w, h, s.shade(a, t), s.shade(b, u), how),
  ...Object.fromEntries(
    ['', 'WithAA'].flatMap((more) => [
      [`void pushImageRotateZoom${more}(${ROTATED})`, (m: Machine, s: Sheet, ...v: unknown[]) => turned(m, s, v.slice(0, 9) as number[], v[9], v[10] as Type)],
      [`void pushImageRotateZoom${more}(${ROTATED}, any clear)`, (m: Machine, s: Sheet, ...v: unknown[]) => turned(m, s, v.slice(0, 9) as number[], v[9], v[10] as Type, s.shade(v[11], v[12] as Type))],
    ]),
  ),
  // With DMA the chip goes on while the colors are sent. Here the program waits for them, so `waitDMA` has nothing to do.
  ...Object.fromEntries(Object.entries(sheetMethods).flatMap(([how, act]) => (how.startsWith('void pushImage(') ? [[how.replace('pushImage(', 'pushImageDMA('), act]] : []))),
  'TextStyle getTextStyle()': (_m: Machine, s: Sheet) => lookOf(s),
  'void setTextStyle(TextStyle style)': (_m: Machine, s: Sheet, look: Look) => void Object.assign(s, lookOf(look)),
  'IFont* getFont()': (_m: Machine, s: Sheet) => new Ref([s.letters], 0),
  'uint16_t getBaseColor()': (_m: Machine, s: Sheet) => s.base,
};

/** A button that is drawn. It knows what it looks like and whether it was pressed, and the program says where the finger is. */
class Button {
  to: Sheet | undefined;
  place = [0, 0, 0, 0];
  aside = [0, 0];
  datum = 5;
  colors = [0xffff, 0, 0xffff];
  size = [1, 1];
  label = '';
  down = false;
  before = false;
}
const FIRST = 'LovyanGFX to, int16_t x, int16_t y, uint16_t w, uint16_t h, any edge, any fill, any color, text label, float size_x = 1, float size_y = 0';
const began = (middle: boolean) => (_m: Machine, b: Button, ...v: unknown[]): void => {
  const [to, x, y, w, h, edge, t, fill, u, color, c, label, sx, sy] = v as [Sheet, number, number, number, number, unknown, Type, unknown, Type, unknown, Type, string, number, number];
  b.to = to;
  b.place = [middle ? x - (w >> 1) : x, middle ? y - (h >> 1) : y, w, h];
  b.colors = [to.shade(edge, t), to.shade(fill, u), to.shade(color, c)];
  b.size = [sx, sy || sx];
  b.label = label.slice(0, 11);
};
const tinted = (i: number) => (_m: Machine, b: Button, c: unknown, t: Type): void => void (b.to && (b.colors[i] = b.to.shade(c, t)));
function shown(m: Machine, b: Button, turned: number, long?: string): void {
  const { to } = b;
  if (!to) return m.world.note('lgfx button', 'Bu düğmenin yeri ve renkleri yok: önce initButton(...) yaz.', 'This button has no place and no colors yet: write initButton(...) first.');
  const [x, y, w, h] = b.place as [number, number, number, number];
  const [edge, ...two] = b.colors as [number, number, number];
  const [fill, color] = turned ? two.reverse() : two;
  const look = lookOf(to);
  Object.assign(to, { color, ground: fill, across: b.size[0], down: b.size[1], padding: 0 });
  to.draw(m, () => {
    const r = Math.min(w, h) >> 2;
    to.roundDisc(x, y, w, h, r, fill!);
    to.round(x, y, w, h, r, edge);
    to.words(long ?? b.label, x + (w >> 1) + b.aside[0]!, y + (h >> 1) + b.aside[1]!, b.datum);
  });
  Object.assign(to, look);
}

export const moreClasses: Record<string, LibClass> = {
  TextStyle: { make: { '()': (): Look => ({ color: 0xffff, ground: 0, across: 1, down: 1, datum: 0, padding: 0 }) }, methods: {} },
  LGFX_Button: {
    make: { '()': () => new Button() },
    methods: {
      [`void initButton(${FIRST})`]: began(true),
      [`void initButtonUL(${FIRST})`]: began(false),
      'void setLabelText(text label)': (_m: Machine, b: Button, label: string) => void (b.label = label.slice(0, 11)),
      'void setLabelDatum(int16_t x, int16_t y, uint8_t datum = 5)': (_m: Machine, b: Button, x: number, y: number, datum: number) => void ([b.aside, b.datum] = [[x, y], datum]),
      'void setOutlineColor(any color)': tinted(0),
      'void setFillColor(any color)': tinted(1),
      'void setTextColor(any color)': tinted(2),
      'void drawButton(bool turned = false)': (m: Machine, b: Button, turned: number) => shown(m, b, turned),
      'void drawButton(bool turned, text label)': shown,
      'bool contains(int16_t x, int16_t y)': (_m: Machine, b: Button, x: number, y: number) => Number(x >= b.place[0]! && y >= b.place[1]! && x < b.place[0]! + b.place[2]! && y < b.place[1]! + b.place[3]!),
      'void press(bool on)': (_m: Machine, b: Button, on: number) => void ([b.before, b.down] = [b.down, !!on]),
      'bool isPressed()': (_m: Machine, b: Button) => Number(b.down),
      'bool justPressed()': (_m: Machine, b: Button) => Number(b.down && !b.before),
      'bool justReleased()': (_m: Machine, b: Button) => Number(!b.down && b.before),
    },
  },
};

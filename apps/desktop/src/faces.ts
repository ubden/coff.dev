import { propOf, type Item } from '@coff/catalog';
import { signalsOf, type Picture, type PinState, type Placed, type Setting, type Solved } from '@coff/project';
import { FONT } from '@coff/sketch';

/**
 * What the displays of bench instruments show. Nobody writes a program for them: they follow what was set and what the
 * circuit does.
 */

/** Bars of the digits 0 to 9, `a` first. */
const BARS = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg'];

/** Four digits with a point: 5.000, 12.00, 150.0. */
export function fourDigits(value: number, places: number): string {
  const n = Math.max(0, value);
  for (let left = places; left > 0; left--) if (Number(n.toFixed(left)) < 10 ** (4 - left)) return n.toFixed(left).padStart(5, '0');
  return Math.min(9999, Math.round(n)).toString().padStart(4, '0');
}

/** Whether a bar shines, by its name in the drawing: "2a" is the top bar of the third digit, "2dp" the point behind it. */
export function shines(text: string, bar: string): boolean {
  const digits = text.replace('.', '');
  const at = Number(bar[0]);
  if (bar.endsWith('dp')) return text.indexOf('.') === at + 1;
  return !!BARS[Number(digits[at])]?.includes(bar[1]!);
}

/** A light on a supply whose current has a limit: its digits "volts:0a", "amps:0a" and "watts:0a", and `cv`, `cc` and `on`. */
export function supplyLight(item: Item, placed: Placed, name: string, solved: Solved): PinState | undefined {
  const plus = item.pins.find((p) => p.adjustable && 'prop' in p.adjustable && p.adjustable.most);
  if (!plus?.adjustable || !('prop' in plus.adjustable)) return undefined;
  const minus = item.pins.find((p) => p.kind === 'ground');
  // Without a wire nothing pulls at it.
  const set = propOf(item, placed.props, plus.adjustable.prop) as number;
  const top = solved.volts(placed.uid, plus.id);
  const volts = top === undefined ? set : top - ((minus && solved.volts(placed.uid, minus.id)) ?? 0);
  const amps = Math.abs(solved.amps(placed.uid, plus.id));
  if (name === 'on') return { on: true };
  if (name === 'cc' || name === 'cv') return { on: solved.overloads.some((o) => o.kind === 'limited' && o.uid === placed.uid) === (name === 'cc') };
  const [what, bar] = name.split(':') as [string, string | undefined];
  if (!bar) return undefined;
  const text = what === 'volts' ? fourDigits(volts, 2) : what === 'amps' ? fourDigits(amps, 3) : fourDigits(volts * amps, 2);
  return { on: shines(text, bar) };
}

// The screen of a signal generator

const [WIDTH, HEIGHT] = [480, 272];
const [YELLOW, CYAN, WHITE, GREY, RED] = [0xffe45c, 0x54e0f0, 0xf2f6f8, 0x8d979e, 0x8c1f22];

class Paper implements Picture {
  readonly width = WIDTH;
  readonly height = HEIGHT;
  readonly version: number;
  readonly pixels = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  constructor(version: number) {
    this.version = version;
    this.box(0, 0, WIDTH, HEIGHT, 0x05070a);
  }
  box(x: number, y: number, w: number, h: number, color: number): void {
    for (let v = Math.max(0, y); v < Math.min(HEIGHT, y + h); v++)
      for (let u = Math.max(0, x); u < Math.min(WIDTH, x + w); u++) this.pixels.set([color >> 16, (color >> 8) & 255, color & 255, 255], (v * WIDTH + u) * 4);
  }
  frame(x: number, y: number, w: number, h: number, color: number): void {
    for (const [u, v, across, down] of [[x, y, w, 1], [x, y + h - 1, w, 1], [x, y, 1, h], [x + w - 1, y, 1, h]] as const) this.box(u, v, across, down, color);
  }
  /** Letters of five by seven dots, each dot `size` pixels wide. */
  text(x: number, y: number, words: string, color: number, size = 2): void {
    [...words].forEach((letter, i) => {
      const code = letter.charCodeAt(0);
      for (let c = 0; c < 5; c++) for (let r = 0; r < 8; r++) if ((FONT[(code < 256 ? code : 63) * 5 + c]! >> r) & 1) this.box(x + (i * 6 + c) * size, y + r * size, size, size, color);
    });
  }
  line(points: [number, number][], color: number): void {
    for (const [i, [x, y]] of points.entries()) {
      const [fromX, fromY] = points[i - 1] ?? [x, y];
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x - fromX), Math.abs(y - fromY))));
      for (let s = 0; s <= steps; s++) this.box(Math.round(fromX + ((x - fromX) * s) / steps), Math.round(fromY + ((y - fromY) * s) / steps), 2, 2, color);
    }
  }
}

const NAMES = { sine: 'Sine', square: 'Square', triangle: 'Triangle', saw: 'Ramp', flat: 'DC' } as const;
/** Corners of one and a half periods, from the left (0) to the right (1), 1 on top and -1 at the bottom. */
const CORNERS: Record<Exclude<Setting['shape'], 'sine'>, [number, number][]> = {
  square: [[0, -1], [0, 1], [1 / 3, 1], [1 / 3, -1], [2 / 3, -1], [2 / 3, 1], [1, 1], [1, -1]],
  triangle: [[0, -1], [1 / 3, 1], [2 / 3, -1], [1, 1]],
  saw: [[0, -1], [2 / 3, 1], [2 / 3, -1], [1, 0]],
  flat: [[0, 0], [1, 0]],
};

/** Three digits after the point at most, and a letter for thousands. */
function short(value: number, unit: string): string {
  const [step, letter] = value !== 0 && Math.abs(value) < 1 ? [1e-3, 'm'] : Math.abs(value) >= 1e6 ? [1e6, 'M'] : Math.abs(value) >= 1000 ? [1000, 'k'] : [1, ''];
  return `${Number((value / step).toFixed(3))} ${letter}${unit}`;
}

function paint(settings: readonly Setting[], version: number): Picture {
  const paper = new Paper(version);
  const each = WIDTH / settings.length;
  settings.forEach((s, i) => {
    const color = i ? CYAN : YELLOW;
    const x = i * each;
    paper.frame(x + 3, 3, each - 6, 34, color);
    paper.text(x + 12, 8, `CH${i + 1}`, color, 3);
    paper.text(x + 80, 13, NAMES[s.shape], WHITE);
    paper.text(x + each - 48, 13, 'ON', color);
    paper.frame(x + 3, 41, each - 6, HEIGHT - 45, RED);
    const lines = s.shape === 'flat' ? [['Offset', short(s.middle, 'V')]] : [['Freq', short(s.hertz, 'Hz')], ['Amp', short(s.reach * 2, 'Vpp')], ['Offset', short(s.middle, 'V')]];
    lines.forEach(([word, value], n) => {
      paper.text(x + 12, 52 + n * 24, word!, GREY);
      paper.text(x + 98, 52 + n * 24, value!, WHITE);
    });
    const [left, wide, middle, tall] = [x + 24, each - 48, 196, 52];
    for (let u = 0; u < wide; u += 8) paper.box(left + u, middle, 3, 1, GREY);
    const curve: [number, number][] = s.shape === 'sine' ? Array.from({ length: 61 }, (_, n) => [n / 60, Math.sin((n / 60) * 3 * Math.PI)]) : CORNERS[s.shape];
    paper.line(curve.map(([u, v]) => [left + u * wide, middle - v * tall]), color);
  });
  return paper;
}

const painted = new Map<string, Picture>();
let count = 0;

/** The picture on a signal generator. Undefined for every other item. */
export function signalFace(item: Item | undefined, placed: Placed | undefined): Picture | undefined {
  if (!item || !placed || item.works?.as !== 'signal') return undefined;
  const settings = signalsOf(item, placed);
  const key = JSON.stringify(settings);
  let picture = painted.get(key);
  if (!picture) {
    if (painted.size > 40) painted.clear();
    painted.set(key, (picture = paint(settings, ++count)));
  }
  return picture;
}

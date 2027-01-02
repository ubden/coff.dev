/** Parts with legs that go through a board or into a breadboard, and what is built from them. Millimetres, origin in the middle. */
import { darker, lighter, paint, type Pen, type Solid } from '../pen.ts';
import { define, type Light } from './define.ts';

const tin = (pen: Pen, x: number, y: number, w: number, h: number) =>
  pen.rect(x, y, w, h, { r: 0.08, fill: { linear: [x, y, x + w, y + h], stops: [[0, '#eef1f3'], [0.5, '#c3c8cd'], [1, '#858b92']] } });

const bare = (pen: Pen, points: [number, number][], width = 0.55) => {
  pen.line(points, '#7c8289', width);
  pen.line(points.map(([x, y]): [number, number] => [x - 0.06, y - 0.06]), '#d5d9dd', width * 0.5);
};

const rods = (points: [number, number, number][], r: number, material: Solid['material']): Solid[] =>
  points.slice(1).map((to, i): Solid => ({ body: 'rod', from: points[i]!, to, r, material }));

const lines = (pen: Pen, text: string[] | undefined, w: number, h: number, color: string, max: number, rot = 0, y = 0) => {
  const list = text ?? [];
  const size = Math.min((w * 1.5) / Math.max(1, ...list.map((s) => s.length)), (h * 0.7) / Math.max(1, list.length), max);
  list.forEach((s, i) => {
    const d = (i - (list.length - 1) / 2) * size * 1.25;
    pen.text(rot ? -d : 0, (rot ? 0 : d) + y, s, { size, rot, color, weight: 500 });
  });
};

/** Chip with two rows of legs, pin 1 top left. The leg tips are `rows` apart (7.62 or 15.24). */
export const dip = define<{ pins: number; rows?: number; text?: string[]; socket?: boolean }>({
  size: (p) => [(p.rows ?? 7.62) + 0.8, (p.pins / 2) * 2.54 + (p.socket ? 1 : 0)],
  draw: (pen, p) => {
    const rows = p.rows ?? 7.62;
    const n = p.pins / 2;
    const w = rows - 1.2;
    const h = n * 2.54 - 0.5;
    pen.shadow(-w / 2, -h / 2, w, h, 0.2, p.socket ? 7 : 4);
    if (p.socket) pen.block(-rows / 2 - 1.2, -h / 2 - 0.6, rows + 2.4, h + 1.2, '#17191c', { r: 0.3, depth: 0.1 });
    for (let i = 0; i < n; i++) {
      const y = (i - (n - 1) / 2) * 2.54;
      for (const s of [-1, 1]) {
        tin(pen, s < 0 ? -rows / 2 - 0.3 : w / 2 - 0.1, y - 0.7, (rows - w) / 2 + 0.4, 1.4);
        pen.rect(s < 0 ? -rows / 2 - 0.3 : rows / 2 - 0.3, y - 0.28, 0.6, 0.56, { fill: '#7c8289' });
      }
    }
    pen.block(-w / 2, -h / 2, w, h, '#24272b', { r: 0.25, depth: 0.12 });
    pen.path(`M-0.9 ${-h / 2}a0.9 0.9 0 0 0 1.8 0z`, { fill: '#0f1113' });
    pen.circle(-w / 2 + 0.9, -h / 2 + 1.1, 0.34, { fill: '#0f1113', stroke: '#4a4f55', width: 0.1 });
    lines(pen, p.text, h * 0.86, w, '#aeb4bb', 1.6, 90);
  },
  solids: (p) => {
    const rows = p.rows ?? 7.62;
    const n = p.pins / 2;
    const base = p.socket ? 4 : 0;
    const h = n * 2.54 - 0.5;
    const list: Solid[] = [{ body: 'box', at: [0, 0], size: [rows - 1.2, h], z: [base + 0.6, base + 3.9], material: 'chip', radius: 0.2 }];
    if (p.socket) list.push({ body: 'box', at: [0, 0], size: [rows + 2.4, h + 1.2], z: [0, base], material: 'plastic-black' });
    for (let i = 0; i < n; i++) for (const s of [-1, 1]) list.push({ body: 'box', at: [(s * rows) / 2, (i - (n - 1) / 2) * 2.54], size: [0.35, 1.3], z: [base, base + 2.3], material: 'metal' });
    return list;
  },
});

/** Small transistor case, flat side with the print towards you. Three leg tips 2.54 apart, `reach` below the body. */
export const to92 = define<{ text?: string[]; reach?: number }>({
  size: (p) => [5.7, 4.6 + 2 * (p.reach ?? 5)],
  draw: (pen, p) => {
    const reach = p.reach ?? 5;
    for (const s of [-1, 0, 1]) bare(pen, [[s * 1.27, 2.1], [s * 1.27, 2.9], [s * 2.54, 4.4], [s * 2.54, 2.3 + reach]]);
    pen.shadow(-2.35, -2.3, 4.7, 4.6, 0.7, 3.6);
    pen.block(-2.35, -2.3, 4.7, 4.6, '#24272b', { r: 0.45, depth: 0.16 });
    pen.rect(-1.95, -1.9, 3.9, 3.8, { r: 0.2, fill: '#2b2f33', stroke: '#3b4046', width: 0.08 });
    lines(pen, p.text, 3.6, 3.6, '#c3c8ce', 1.15);
  },
  solids: (p) => {
    const reach = p.reach ?? 5;
    return [
      { body: 'box', at: [0, 0], size: [4.7, 4.6], z: [1.2, 4.6], material: 'chip', radius: 0.45 },
      ...[-1, 0, 1].flatMap((s) => rods([[s * 1.27, 2.1, 1.4], [s * 1.27, 2.9, 1.4], [s * 2.54, 4.4, 1.4], [s * 2.54, 2.3 + reach, 1.4]], 0.25, 'metal')),
    ];
  },
});

/** Power case with a metal tab at the top. The leg tips are 2.54 apart, `reach` below the body. */
export const to220 = define<{ text?: string[]; legs?: number; reach?: number }>({
  size: (p) => [10.2, 15.6 + 2 * (p.reach ?? 7)],
  draw: (pen, p) => {
    const n = p.legs ?? 3;
    const reach = p.reach ?? 7;
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * 2.54;
      tin(pen, x - 0.65, 7.6, 1.3, 2.2);
      tin(pen, x - 0.4, 9.7, 0.8, reach - 1.9);
    }
    pen.shadow(-5.1, -7.8, 10.2, 15.6, 0.3, 4);
    pen.block(-5.1, -7.8, 10.2, 8, '#c3c8cd', { r: 0.25, depth: 0.2 });
    pen.circle(0, -4.8, 1.85, { fill: '#0c1114', stroke: '#7c8289', width: 0.16 });
    pen.block(-5.1, -1.4, 10.2, 9.2, '#24272b', { r: 0.3, depth: 0.14 });
    lines(pen, p.text, 8.8, 6, '#c3c8ce', 1.7, 0, 3.2);
  },
  solids: (p) => {
    const n = p.legs ?? 3;
    const reach = p.reach ?? 7;
    return [
      { body: 'box', at: [0, -1], size: [10.2, 13.6], z: [0, 1.3], material: 'metal' },
      { body: 'box', at: [0, 3.2], size: [10.2, 9.2], z: [0.6, 4.5], material: 'chip', radius: 0.3 },
      ...Array.from({ length: n }, (_, i): Solid => ({ body: 'box', at: [(i - (n - 1) / 2) * 2.54, 7.8 + reach / 2], size: [0.8, reach], z: [1.6, 2.1], material: 'metal' })),
    ];
  },
});

const DIODES = {
  glass: { w: 3.9, h: 1.9, tone: '#c8672f', band: '#17191c' },
  small: { w: 5.2, h: 2.7, tone: '#24272b', band: '#d7dade' },
  big: { w: 9, h: 5.2, tone: '#24272b', band: '#d7dade' },
} as const;

/** Diode with wires, lying left to right; the ring (cathode, minus) is at the right. */
export const diode = define<{ span: number; kind?: keyof typeof DIODES }>({
  size: (p) => [p.span, DIODES[p.kind ?? 'small'].h + 0.4],
  draw: (pen, p) => {
    const d = DIODES[p.kind ?? 'small'];
    bare(pen, [[-p.span / 2, 0], [p.span / 2, 0]], p.kind === 'big' ? 1.1 : 0.6);
    pen.shadow(-d.w / 2, -d.h / 2, d.w, d.h, 0.5, 2.4);
    const round = (c: string) => ({ linear: [0, -d.h / 2, 0, d.h / 2] as [number, number, number, number], stops: [[0, lighter(c, 0.3)], [0.4, c], [1, darker(c, 0.4)]] as [number, string][] });
    pen.rect(-d.w / 2, -d.h / 2, d.w, d.h, { r: d.h * 0.22, fill: round(d.tone), stroke: darker(d.tone, 0.5), width: 0.1 });
    pen.rect(d.w * 0.24, -d.h / 2, d.w * 0.13, d.h, { fill: round(d.band) });
  },
  solids: (p) => {
    const d = DIODES[p.kind ?? 'small'];
    const z = d.h / 2 + 0.2;
    return [
      { body: 'rod', from: [-p.span / 2, 0, z], to: [p.span / 2, 0, z], r: p.kind === 'big' ? 0.55 : 0.3, material: 'metal' },
      { body: 'rod', from: [-d.w / 2, 0, z], to: [d.w / 2, 0, z], r: d.h / 2, material: paint(d.tone) },
      { body: 'rod', from: [d.w * 0.24, 0, z], to: [d.w * 0.37, 0, z], r: d.h / 2 + 0.03, material: paint(d.band) },
    ];
  },
});

/** Flat diode on a board; the line (cathode, minus) is at the right. */
export const diodeSmd = define<{ w: number; h: number; text?: string }>({
  size: (p) => [p.w + 1.2, p.h],
  draw: (pen, p) => {
    pen.shadow(-p.w / 2, -p.h / 2, p.w, p.h, 0.1, 2);
    for (const s of [-1, 1]) tin(pen, s < 0 ? -p.w / 2 - 0.6 : p.w / 2 - 0.2, -p.h * 0.28, 0.8, p.h * 0.56);
    pen.block(-p.w / 2, -p.h / 2, p.w, p.h, '#24272b', { r: 0.12, depth: 0.12 });
    pen.rect(p.w * 0.27, -p.h / 2, p.w * 0.11, p.h, { fill: '#c3c8ce', opacity: 0.85 });
    if (p.text) pen.text(-p.w * 0.1, 0, p.text, { size: Math.min(p.h * 0.45, (p.w * 1.05) / p.text.length), color: '#c3c8ce', weight: 600 });
  },
  solids: (p) => [
    { body: 'box', at: [0, 0], size: [p.w, p.h], z: [0.1, 2.1], material: 'chip' },
    { body: 'box', at: [0, 0], size: [p.w + 1.2, p.h * 0.56], z: [0, 0.3], material: 'metal' },
  ],
});

/** Standing electrolytic capacitor from above; the light stripe marks the minus leg, at the right. */
export const capRadial = define<{ d: number; height?: number; tone?: string }>({
  size: (p) => [p.d, p.d],
  draw: (pen, p) => {
    const r = p.d / 2;
    const t = p.tone ?? '#1d2540';
    pen.shadow(-r, -r, p.d, p.d, r, Math.min(9, p.height ?? 11));
    pen.circle(0, 0, r, { fill: t, stroke: darker(t, 0.4), width: 0.12 });
    pen.path(`M${r * 0.8} ${-r * 0.6}A${r} ${r} 0 0 1 ${r * 0.8} ${r * 0.6}L0 0z`, { fill: '#c9d0da' });
    pen.circle(0, 0, r * 0.82, { fill: { linear: [-r, -r, r, r], stops: [[0, '#f0f2f4'], [0.55, '#bfc4c9'], [1, '#858b92']] }, stroke: '#6b7077', width: 0.1 });
    const k = r * 0.5;
    pen.line([[-k, 0], [k, 0]], '#8a9097', r * 0.06);
    pen.line([[0, -k], [0, k]], '#8a9097', r * 0.06);
    pen.text(r * 0.905, 0, '−', { size: r * 0.42, rot: 90, color: '#17191c', weight: 700 });
  },
  solids: (p) => [
    { body: 'cylinder', at: [0, 0], r: p.d / 2, z: [0.4, p.height ?? 11], material: paint(p.tone ?? '#1d2540') },
  ],
});

/** Small potentiometer that is set with a screwdriver. */
export const trimmer = define<{ w?: number; h?: number; tone?: string; turn?: number }>({
  size: (p) => [p.w ?? 6.6, p.h ?? p.w ?? 6.6],
  draw: (pen, p) => {
    const w = p.w ?? 6.6;
    const h = p.h ?? w;
    const r = Math.min(w, h) * 0.32;
    pen.shadow(-w / 2, -h / 2, w, h, 0.2, 4);
    pen.block(-w / 2, -h / 2, w, h, p.tone ?? '#2563b8', { r: 0.3, depth: 0.14 });
    pen.circle(0, 0, r, { fill: { linear: [-r, -r, r, r], stops: [[0, '#f7f8f8'], [1, '#c3c8ca']] }, stroke: '#8f959b', width: 0.12 });
    pen.group([0, 0], -135 + 270 * (p.turn ?? 0.5), (g) => {
      g.rect(-r * 0.12, -r * 0.8, r * 0.24, r * 1.6, { fill: '#5c6268' });
      g.rect(-r * 0.8, -r * 0.12, r * 1.6, r * 0.24, { fill: '#5c6268' });
    });
  },
  solids: (p) => {
    const w = p.w ?? 6.6;
    const h = p.h ?? w;
    return [
      { body: 'box', at: [0, 0], size: [w, h], z: [0, 4.4], material: paint(p.tone ?? '#2563b8'), radius: 0.3 },
      { body: 'cylinder', at: [0, 0], r: Math.min(w, h) * 0.32, z: [4.4, 4.9], material: 'plastic-white' },
    ];
  },
});

/**
 * Cap that joins neighbouring pins of a header, lying left to right. Where a setting moves it, `set` is that setting and
 * `places` says for each of its choices by how many pins it is pushed along the row. Pushed past the end it hangs on one pin.
 */
type Cap = { ways?: number; pitch?: number; tone?: string; set?: string; places?: Record<string, number> };
const pushed = (p: Cap): number => (p.places?.[p.set ?? ''] ?? 0) * (p.pitch ?? 2.54);
export const jumper = define<Cap>({
  size: (p) => [(p.ways ?? 2) * (p.pitch ?? 2.54), 2.5],
  draw: (pen, p) => {
    const w = (p.ways ?? 2) * (p.pitch ?? 2.54);
    const x = pushed(p) - w / 2;
    pen.shadow(x, -1.25, w, 2.5, 0.3, 6);
    pen.block(x, -1.25, w, 2.5, p.tone ?? '#22262a', { r: 0.35, depth: 0.2 });
    pen.rect(x + w * 0.2, -0.5, w * 0.6, 1, { r: 0.3, fill: '#0c0e10' });
  },
  solids: (p) => [{ body: 'box', at: [pushed(p), 0], size: [(p.ways ?? 2) * (p.pitch ?? 2.54), 2.5], z: [2.5, 8.5], material: paint(p.tone ?? '#22262a'), radius: 0.3 }],
});

/** Finned cooler from above, fins run from top to bottom. */
export const heatsink = define<{ w: number; h: number; fins?: number; height?: number; tone?: string }>({
  size: (p) => [p.w, p.h],
  draw: (pen, p) => {
    const n = p.fins ?? Math.max(4, Math.round(p.w / 2.6));
    const t = p.tone ?? '#2a2d31';
    pen.shadow(-p.w / 2, -p.h / 2, p.w, p.h, 0.2, Math.min(10, p.height ?? 20));
    pen.rect(-p.w / 2, -p.h / 2, p.w, p.h, { r: 0.2, fill: darker(t, 0.45) });
    const f = (p.w / n) * 0.42;
    for (let i = 0; i < n; i++) pen.block(-p.w / 2 + (i * (p.w - f)) / (n - 1), -p.h / 2, f, p.h, lighter(t, 0.12), { r: 0.1, depth: 0.25 });
  },
  solids: (p) => {
    const n = p.fins ?? Math.max(4, Math.round(p.w / 2.6));
    const tone = paint(p.tone ?? '#2a2d31');
    const f = (p.w / n) * 0.42;
    const top = p.height ?? 20;
    return [
      { body: 'box', at: [0, 0], size: [p.w, p.h * 0.3], z: [0, top - 1], material: tone },
      ...Array.from({ length: n }, (_, i): Solid => ({ body: 'box', at: [-p.w / 2 + f / 2 + (i * (p.w - f)) / (n - 1), 0], size: [f, p.h], z: [0, top], material: tone })),
    ];
  },
});

/** Several small resistors in one case. */
export const resistorArray = define<{ w?: number; h?: number; ways?: number }>({
  size: (p) => [p.w ?? 3.2, p.h ?? 1.6],
  draw: (pen, p) => {
    const [w, h, n] = [p.w ?? 3.2, p.h ?? 1.6, p.ways ?? 4];
    pen.shadow(-w / 2, -h / 2, w, h, 0.05, 0.6);
    for (let i = 0; i < n; i++) tin(pen, -w / 2 + ((i + 0.5) * w) / n - w / n / 4, -h / 2, w / n / 2, h);
    pen.block(-w / 2, -h * 0.32, w, h * 0.64, '#1c1e21', { r: 0.04 });
  },
  solids: (p) => [{ body: 'box', at: [0, 0], size: [p.w ?? 3.2, p.h ?? 1.6], z: [0, 0.6], material: 'chip' }],
});

/** Insulated wire through any number of points, relative to `at`. */
/** `from`: height of its first end, when that is another one than that of the rest. */
export const cable = define<{ points: [number, number][]; color: string; width?: number; z?: number; from?: number }>({
  size: (p) => [2 * Math.max(0.6, ...p.points.map(([x]) => Math.abs(x))), 2 * Math.max(0.6, ...p.points.map(([, y]) => Math.abs(y)))],
  draw: (pen, p) => {
    const w = p.width ?? 1.4;
    pen.line(p.points, darker(p.color, 0.45), w);
    pen.line(p.points, p.color, w * 0.76);
    pen.line(p.points.map(([x, y]): [number, number] => [x - w * 0.12, y - w * 0.12]), lighter(p.color, 0.4), w * 0.2, 0.7);
  },
  solids: (p) => {
    const z = p.z ?? 1.4;
    // It comes down over the first half, first slowly and then in a bow.
    const down = (i: number) => z + ((p.from ?? z) - z) * (0.5 + 0.5 * Math.cos(Math.PI * Math.min(1, (2 * i) / (p.points.length - 1))));
    return rods(p.points.map(([x, y], i): [number, number, number] => [x, y, down(i)]), (p.width ?? 1.4) / 2, paint(p.color));
  },
});

/**
 * Ends of the bars of a digit and the place of its dot, for a digit of this size. Slanted like the real ones.
 * With 14 bars it can show letters: `g1` and `g2` are the halves of the middle bar, `h j k` lie above it from left
 * to right, `l m n` below it.
 */
function bars([w, h]: [number, number], count: 7 | 14 = 7): { t: number; bars: Record<string, [[number, number], [number, number]]>; dot: [number, number] } {
  const t = w * (count === 14 ? 0.12 : 0.17);
  const [x, y, k] = [w / 2 - t / 2, h / 2 - t / 2, t * 0.62];
  const at = (px: number, py: number): [number, number] => [px - py * 0.12, py];
  const middle: Record<string, [[number, number], [number, number]]> =
    count === 14
      ? {
          g1: [at(-x + k, 0), at(-k, 0)],
          g2: [at(k, 0), at(x - k, 0)],
          h: [at(-x + 1.5 * t, -y + 1.7 * t), at(-0.9 * t, -1.5 * t)],
          j: [at(0, -y + 1.1 * t), at(0, -t)],
          k: [at(x - 1.5 * t, -y + 1.7 * t), at(0.9 * t, -1.5 * t)],
          l: [at(-0.9 * t, 1.5 * t), at(-x + 1.5 * t, y - 1.7 * t)],
          m: [at(0, t), at(0, y - 1.1 * t)],
          n: [at(0.9 * t, 1.5 * t), at(x - 1.5 * t, y - 1.7 * t)],
        }
      : { g: [at(-x + k, 0), at(x - k, 0)] };
  return {
    t,
    bars: {
      a: [at(-x + k, -y), at(x - k, -y)],
      b: [at(x, -y + k), at(x, -k)],
      c: [at(x, k), at(x, y - k)],
      d: [at(-x + k, y), at(x - k, y)],
      e: [at(-x, k), at(-x, y - k)],
      f: [at(-x, -y + k), at(-x, -k)],
      ...middle,
    },
    dot: [x + t * 1.1, y],
  };
}

const RED = '#ff3b2e';

/**
 * Digits made of seven bars, dark until something lights them. `points: false` leaves out the dot behind each digit.
 * `by`: what lights the bars. "pin": the legs a to g and DP of a single digit. "light": the chip on the part, which
 * calls them "0a" to "3g", "0dp" and "colon". With a `name`, for a part with several of them, they are "name:0a".
 * Lights that the circuit computes can have these names as well, see `leds` of an item. `colon`: two names when its
 * upper and its lower dot have legs of their own. `segments`: 14 for digits that also show letters.
 */
export const digits = define<{ count: number; w: number; h: number; digit: [w: number, h: number]; pitch: number; segments?: 14; colon?: boolean | [upper: string, lower: string]; points?: boolean; tone?: string; off?: string; height?: number; by?: 'pin' | 'light'; name?: string; color?: string }>({
  size: (p) => [p.w, p.h],
  draw: (pen, p) => {
    pen.shadow(-p.w / 2, -p.h / 2, p.w, p.h, 0.3, p.height ?? 7);
    pen.block(-p.w / 2, -p.h / 2, p.w, p.h, p.tone ?? '#15181a', { r: 0.4, depth: 0.08 });
    const { t, bars: all, dot } = bars(p.digit, p.segments);
    const off = p.off ?? '#4a3230';
    for (let i = 0; i < p.count; i++)
      pen.group([(i - (p.count - 1) / 2) * p.pitch, 0], 0, (g) => {
        for (const line of Object.values(all)) g.line(line, off, t);
        if (p.points !== false) g.circle(...dot, t * 0.5, { fill: off });
      });
    if (p.colon) for (const [x, y] of colon(p.digit[1])) pen.line([[x, y], [x, y + 0.01]], off, t);
  },
  solids: (p) => [{ body: 'box', at: [0, 0], size: [p.w, p.h], z: [0, p.height ?? 7], material: paint(p.tone ?? '#15181a') }],
  lights: (p) => {
    if (!p.by) return [];
    const { t, bars: all, dot } = bars(p.digit, p.segments);
    const color = p.color ?? RED;
    const own = p.name ? `${p.name}:` : '';
    const list: Light[] = [];
    for (let i = 0; i < p.count; i++) {
      const dx = (i - (p.count - 1) / 2) * p.pitch;
      for (const [name, [from, to]] of Object.entries(all)) list.push({ at: [from[0] + dx, from[1]], to: [to[0] + dx, to[1]], r: t / 2, color, signal: p.by === 'pin' ? `pin:${name}` : `light:${own}${i}${name}` });
      if (p.points !== false) list.push({ at: [dot[0] + dx, dot[1]], r: t * 0.5, color, signal: p.by === 'pin' ? 'pin:DP' : `light:${own}${i}dp` });
    }
    if (p.colon) colon(p.digit[1]).forEach((at, i) => list.push({ at, r: t / 2, color, signal: `light:${own}${Array.isArray(p.colon) ? p.colon[i] : 'colon'}` }));
    return list;
  },
});

const colon = (h: number): [number, number][] => [-1, 1].map((s) => [-s * h * 0.024, s * h * 0.2]);

/**
 * Field of lights, dark until the chip on the part lights them. It calls them "row,column", counted from the top left.
 * `both`: the two colors of each light, where the chip can light one, the other or both.
 */
export const dots = define<{ cols: number; rows: number; w: number; h: number; pitch: number; d?: number; square?: boolean; both?: [string, string]; tone?: string; off?: string; height?: number; color?: string }>({
  size: (p) => [p.w, p.h],
  draw: (pen, p) => {
    pen.shadow(-p.w / 2, -p.h / 2, p.w, p.h, 0.2, p.height ?? 6);
    pen.block(-p.w / 2, -p.h / 2, p.w, p.h, p.tone ?? '#15181a', { r: 0.2, depth: 0.08 });
    const r = (p.d ?? p.pitch * 0.74) / 2;
    const off = p.off ?? '#5b3f3c';
    for (let c = 0; c < p.cols; c++)
      for (let y = 0; y < p.rows; y++)
        if (p.square) pen.rect((c - (p.cols - 1) / 2) * p.pitch - r, (y - (p.rows - 1) / 2) * p.pitch - r, 2 * r, 2 * r, { r: r * 0.16, fill: off, stroke: darker(off, 0.35), width: 0.08 });
        else pen.circle((c - (p.cols - 1) / 2) * p.pitch, (y - (p.rows - 1) / 2) * p.pitch, r, { fill: off, stroke: darker(off, 0.35), width: 0.08 });
  },
  solids: (p) => [{ body: 'box', at: [0, 0], size: [p.w, p.h], z: [0, p.height ?? 6], material: paint(p.tone ?? '#15181a') }],
  lights: (p) => {
    const list: Light[] = [];
    for (let y = 0; y < p.rows; y++) for (let c = 0; c < p.cols; c++) list.push({ at: [(c - (p.cols - 1) / 2) * p.pitch, (y - (p.rows - 1) / 2) * p.pitch], r: (p.d ?? p.pitch * 0.74) / 2, ...(p.square && { square: true as const }), color: p.color ?? RED, signal: `light:${y},${c}` });
    return list;
  },
});

/** Thumb stick from above. */
export const stick = define<{ d?: number; tone?: string }>({
  size: (p) => [p.d ?? 18, p.d ?? 18],
  draw: (pen, p) => {
    // The ball around which it leans.
    const r = (p.d ?? 18) * 0.62;
    pen.shadow(-r, -r, 2 * r, 2 * r, r, 4);
    pen.circle(0, 0, r, { fill: { radial: [-r * 0.3, -r * 0.35, r * 1.4], stops: [[0, '#4a5056'], [0.6, '#24282c'], [1, '#131517']] }, stroke: '#0c0d0e', width: 0.16 });
  },
  solids: (p) => [{ body: 'dome', at: [0, 0], r: (p.d ?? 18) * 0.62, z: 4, material: 'plastic-black' }],
  turns: (p) => ({ at: [0, 0], start: 0, reach: (p.d ?? 18) * 0.7, leans: (p.d ?? 18) * 0.22, draw: (pen) => stickCap(pen, p), solids: [{ body: 'cylinder', at: [0, 0], r: (p.d ?? 18) / 2, z: [17, 21], material: paint(p.tone ?? '#26292d') }] }),
});

function stickCap(pen: Pen, p: { d?: number; tone?: string }): void {
  const r = (p.d ?? 18) / 2;
  const t = p.tone ?? '#26292d';
  pen.shadow(-r, -r, 2 * r, 2 * r, r, 10);
  pen.circle(0, 0, r, { fill: { linear: [-r, -r, r, r], stops: [[0, lighter(t, 0.28)], [0.6, t], [1, darker(t, 0.35)]] }, stroke: darker(t, 0.5), width: 0.2 });
  pen.circle(0, 0, r * 0.74, { fill: { linear: [-r, -r, r, r], stops: [[0, darker(t, 0.4)], [1, lighter(t, 0.16)]] }, stroke: darker(t, 0.35), width: 0.16 });
}

const keySize = (p: { w: number; h: number; cols: number; rows: number }): [cw: number, ch: number, key: number] => {
  const [cw, ch] = [(p.w * 0.92) / p.cols, (p.h * 0.92) / p.rows];
  return [cw, ch, Math.min(cw, ch) * 0.78];
};
const keyAt = (p: { cols: number; rows: number }, i: number, cw: number, ch: number): [number, number] => [((i % p.cols) - (p.cols - 1) / 2) * cw, (Math.floor(i / p.cols) - (p.rows - 1) / 2) * ch];

/** Flat keypad; `keys` lists the labels row by row. */
export const keypad = define<{ w: number; h: number; cols: number; rows: number; keys: string[]; tone?: string; keyTone?: string; height?: number }>({
  size: (p) => [p.w, p.h],
  draw: (pen, p) => {
    pen.shadow(-p.w / 2, -p.h / 2, p.w, p.h, 1.5, p.height ?? 1);
    pen.block(-p.w / 2, -p.h / 2, p.w, p.h, p.tone ?? '#2b2f34', { r: 1.5, depth: 0.05 });
    const [cw, ch, s] = keySize(p);
    p.keys.forEach((key, i) => {
      const [x, y] = keyAt(p, i, cw, ch);
      const t = /^[0-9]$/.test(key) ? (p.keyTone ?? '#2a62b5') : '#b8323a';
      pen.block(x - s / 2, y - s / 2, s, s, t, { r: s * 0.16, depth: 0.12 });
      pen.text(x, y, key, { size: s * 0.52, color: '#ffffff', weight: 700 });
    });
  },
  solids: (p) => [{ body: 'box', at: [0, 0], size: [p.w, p.h], z: [0, p.height ?? 1], material: paint(p.tone ?? '#2b2f34'), radius: 1.5 }],
  keys: (p) => {
    const [cw, ch, s] = keySize(p);
    return p.keys.map((label, i) => ({ at: keyAt(p, i, cw, ch), size: [s, s], label }));
  },
});

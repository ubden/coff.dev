/** Things soldered on a circuit board. All sizes in millimetres, the origin is the middle of the symbol. */
import { darker, lighter, paint, type Pen, type Solid } from '../pen.ts';
import { define } from './define.ts';

const TIN = '#c8ccd1';
const GOLD = '#d9ae49';
const CHIP = '#24272b';

export const LED_COLORS = {
  red: '#ff3b30',
  green: '#2fd86f',
  blue: '#3d8bff',
  yellow: '#ffc531',
  orange: '#ff8a2a',
  white: '#f3f7ff',
  violet: '#9a5bff',
} as const;
export type LedColor = keyof typeof LED_COLORS;

export const ledMaterial = (c: LedColor): `led-${'red' | 'green' | 'blue' | 'yellow' | 'white'}` =>
  c === 'orange' ? 'led-yellow' : c === 'violet' ? 'led-blue' : `led-${c}`;

/**
 * What switches a light on: "power" while the board is supplied, "pin:<id>" while that pin is high,
 * "pin-low:<id>" while it is low.
 */
/**
 * `power`: on with the supply; `lit`: a loose LED, on while current flows; `pin:X` and `pin-low:X`: follows a pin;
 * `light:X`: a light with this name that the chip on the part switches.
 */
export type LightSignal = 'power' | 'lit' | `pin:${string}` | `pin-low:${string}` | `light:${string}`;

const tin = (pen: Pen, x: number, y: number, w: number, h: number) =>
  pen.rect(x, y, w, h, {
    r: 0.06,
    fill: { linear: [x, y, x, y + h], stops: [[0, '#eceff2'], [0.5, TIN], [1, '#8d9299']] },
  });

const gold = (pen: Pen, x: number, y: number, w: number, h: number) =>
  pen.rect(x, y, w, h, {
    r: 0.08,
    fill: { linear: [x, y, x + w, y + h], stops: [[0, '#f0cf7a'], [0.5, GOLD], [1, '#a77c25']] },
  });

export const silkText = define<{
  text: string;
  size?: number;
  align?: 'left' | 'center' | 'right';
  weight?: number;
  color?: string;
}>({
  size: (p) => [p.text.length * (p.size ?? 1.6) * 0.6, p.size ?? 1.6],
  draw: (pen, p) =>
    pen.text(0, 0, p.text, { size: p.size ?? 1.6, align: p.align ?? 'center', weight: p.weight ?? 600, color: p.color ?? '#f2f4f5' }),
});

export const silkFrame = define<{ w: number; h: number; r?: number; width?: number; color?: string }>({
  size: (p) => [p.w, p.h],
  draw: (pen, p) =>
    pen.rect(-p.w / 2, -p.h / 2, p.w, p.h, { r: p.r ?? 0.2, stroke: p.color ?? '#e6e9eb', width: p.width ?? 0.15, opacity: 0.9 }),
});

/** Free line or area printed on the board, path relative to `at`. `light`: a light behind it shines through. */
export const silkPath = define<{ d: string; w: number; h: number; width?: number; fill?: boolean; color?: string; light?: LightSignal }>({
  size: (p) => [p.w, p.h],
  draw: (pen, p) =>
    p.fill
      ? pen.path(p.d, { fill: p.color ?? '#e6e9eb', opacity: 0.9 })
      : pen.path(p.d, { stroke: p.color ?? '#e6e9eb', width: p.width ?? 0.15, opacity: 0.9, round: true }),
  lights: (p) => (p.light ? [{ at: [0, 0], r: Math.min(p.w, p.h) * 0.5, color: p.color ?? '#e6e9eb', signal: p.light }] : []),
});

/** `ring`: gold around the hole; a number gives its width in millimetres. */
export const mountingHole = define<{ d: number; ring?: boolean | number }>({
  size: (p) => [p.d, p.d],
  draw: (pen, p) => {
    const ring = p.d / 2 + (p.ring === true ? 0.75 : p.ring || 0);
    if (p.ring) pen.circle(0, 0, ring, { fill: { radial: [0, 0, ring], stops: [[0, '#f0cf7a'], [1, '#b98d35']] } });
    pen.circle(0, 0, p.d / 2, { fill: '#0c1114', stroke: '#050708', width: 0.12 });
  },
});

export const chip = define<{
  w: number;
  h: number;
  /** Lines printed on the package. */
  text?: string[];
  /** Pins on the left and right side, and on the top and bottom side. */
  sides?: [vertical: number, horizontal: number];
  pitch?: number;
  lead?: 'gull' | 'flat' | 'none';
  height?: number;
  tone?: string;
  textSize?: number;
  /** Corner of the dot that marks pin 1. */
  mark?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'none';
  /** Diameter of the dot. */
  dot?: number;
}>({
  size: (p) => {
    const l = p.lead === 'gull' ? 0.9 : p.lead === 'none' ? 0 : 0.25;
    return [p.w + (p.sides?.[0] ? 2 * l : 0), p.h + (p.sides?.[1] ? 2 * l : 0)];
  },
  draw: (pen, p) => {
    const lead = p.lead ?? 'gull';
    const l = lead === 'gull' ? 0.9 : lead === 'flat' ? 0.25 : 0;
    const pitch = p.pitch ?? 1.27;
    const [v, h] = p.sides ?? [0, 0];
    const t = pitch * 0.45;
    pen.shadow(-p.w / 2, -p.h / 2, p.w, p.h, 0.1, p.height ?? 1.2);
    if (l > 0) {
      for (let i = 0; i < v; i++) {
        const y = (i - (v - 1) / 2) * pitch - t / 2;
        tin(pen, -p.w / 2 - l, y, l + 0.1, t);
        tin(pen, p.w / 2 - 0.1, y, l + 0.1, t);
      }
      for (let i = 0; i < h; i++) {
        const x = (i - (h - 1) / 2) * pitch - t / 2;
        tin(pen, x, -p.h / 2 - l, t, l + 0.1);
        tin(pen, x, p.h / 2 - 0.1, t, l + 0.1);
      }
    }
    pen.block(-p.w / 2, -p.h / 2, p.w, p.h, p.tone ?? CHIP, { r: 0.12 });
    const dot = p.dot ? p.dot / 2 : Math.min(p.w, p.h) * 0.07;
    const inset = Math.max(dot * 1.7, Math.min(p.w, p.h) * 0.07 * 2.6);
    if (p.mark !== 'none')
      pen.circle((p.w / 2 - inset) * (p.mark?.endsWith('right') ? 1 : -1), (p.h / 2 - inset) * (p.mark?.startsWith('bottom') ? 1 : -1), dot, { fill: '#0f1113', stroke: '#4a4f55', width: Math.min(dot * 0.3, 0.12) });
    const lines = p.text ?? [];
    const longest = Math.max(1, ...lines.map((s) => s.length));
    const size = p.textSize ?? Math.min((p.w * 1.45) / longest, (p.h * 0.62) / Math.max(1, lines.length), 1.7);
    lines.forEach((s, i) =>
      pen.text(0, (i - (lines.length - 1) / 2) * size * 1.2, s, { size, color: '#aeb4bb', weight: 500 }),
    );
  },
  solids: (p) => [{ body: 'box', at: [0, 0], size: [p.w, p.h], z: [0.1, p.height ?? 1.2], material: 'chip', radius: 0.1 }],
});

/** Voltage regulator with a wide tab. */
export const sot223 = define<{ text?: string }>({
  size: () => [7, 6.5],
  draw: (pen, p) => {
    pen.shadow(-1.75, -3.25, 3.5, 6.5, 0.1, 1.6);
    for (const y of [-2.3, 0, 2.3]) tin(pen, -3.5, y - 0.38, 1.9, 0.76);
    tin(pen, 1.6, -1.55, 1.9, 3.1);
    pen.block(-1.75, -3.25, 3.5, 6.5, CHIP, { r: 0.12 });
    if (p.text) pen.text(0, 0, p.text, { size: 1.5, rot: 90, color: '#c3c8ce', weight: 500 });
  },
  solids: () => [
    { body: 'box', at: [0, 0], size: [3.5, 6.5], z: [0.1, 1.7], material: 'chip' },
    { body: 'box', at: [2.5, 0], size: [2, 3.1], z: [0, 0.3], material: 'metal' },
    ...[-2.3, 0, 2.3].map((y): Solid => ({ body: 'box', at: [-2.6, y], size: [1.8, 0.76], z: [0, 0.3], material: 'metal' })),
  ],
});

export const sot23 = define<{ pins?: 3 | 5 | 6 }>({
  size: () => [2.6, 3],
  draw: (pen, p) => {
    const right = p.pins === 6 ? [-0.95, 0, 0.95] : p.pins === 5 ? [-0.95, 0.95] : [0];
    const left = p.pins === 5 || p.pins === 6 ? [-0.95, 0, 0.95] : [-0.95, 0.95];
    pen.shadow(-0.75, -1.45, 1.5, 2.9, 0.1, 1);
    for (const y of left) tin(pen, -1.3, y - 0.2, 0.7, 0.4);
    for (const y of right) tin(pen, 0.6, y - 0.2, 0.7, 0.4);
    pen.block(-0.75, -1.45, 1.5, 2.9, CHIP, { r: 0.1 });
  },
  solids: () => [{ body: 'box', at: [0, 0], size: [1.5, 2.9], z: [0.1, 1.1], material: 'chip' }],
});

const PASSIVE = { '0201': [0.6, 0.3], '0402': [1, 0.5], '0603': [1.6, 0.8], '0805': [2, 1.25], '1206': [3.2, 1.6], '1812': [4.5, 3.2], tantalum: [3.5, 2.8] } as const;

/** Small two-terminal part, lying left to right. */
export const passive = define<{
  kind: 'c' | 'r' | 'l' | 'd' | 'fuse';
  size?: keyof typeof PASSIVE;
  /** A capacitor of the size `tantalum` in a black body. Most are yellow. */
  black?: true;
}>({
  size: (p) => [...PASSIVE[p.size ?? '0603']],
  draw: (pen, p) => {
    const [w, h] = PASSIVE[p.size ?? '0603'];
    const tone = { c: '#b08a5c', r: '#1c1e21', l: '#4a4d52', d: '#1c1e21', fuse: '#2f6b46' }[p.kind];
    pen.shadow(-w / 2, -h / 2, w, h, 0.05, 0.6);
    tin(pen, -w / 2, -h / 2, w, h);
    pen.block(-w * 0.28, -h / 2, w * 0.56, h, p.size === 'tantalum' && !p.black ? '#c79a3a' : p.black ? '#1c1e21' : tone, { r: 0.04 });
    if (p.kind === 'd') pen.rect(-w * 0.24, -h / 2, w * 0.09, h, { fill: '#d7dade' });
  },
  solids: (p) => {
    const [w, h] = PASSIVE[p.size ?? '0603'];
    const z = p.size === 'tantalum' ? 1.9 : h * 0.6;
    return [
      { body: 'box', at: [0, 0], size: [w, h], z: [0, z * 0.96], material: 'metal' },
      { body: 'box', at: [0, 0], size: [w * 0.56, h * 1.02], z: [0, z], material: p.kind === 'c' && !p.black ? 'ceramic' : 'chip' },
    ];
  },
});

/** Round aluminium capacitor seen from above. */
export const capCan = define<{ d: number; height?: number; text?: string }>({
  size: (p) => [p.d, p.d],
  draw: (pen, p) => {
    const r = p.d / 2;
    pen.shadow(-r, -r, p.d, p.d, r, p.height ?? 5.4);
    pen.rect(-r * 1.04, -r * 1.04, p.d * 1.04, p.d * 1.04, { r: r * 0.24, fill: '#17191c' });
    pen.circle(0, 0, r * 0.95, { fill: { linear: [-r, -r, r, r], stops: [[0, '#f0f2f4'], [0.55, '#bfc4c9'], [1, '#858b92']] }, stroke: '#6b7077', width: 0.1 });
    pen.path(`M${-r * 0.95} 0A${r * 0.95} ${r * 0.95} 0 0 1 ${-r * 0.35} ${-r * 0.883}L${-r * 0.35} ${r * 0.883}A${r * 0.95} ${r * 0.95} 0 0 1 ${-r * 0.95} 0z`, { fill: '#22252a', opacity: 0.92 });
    if (p.text) pen.text(r * 0.28, 0, p.text, { size: r * 0.52, color: '#2b2f34', weight: 600 });
  },
  solids: (p) => [
    { body: 'box', at: [0, 0], size: [p.d * 1.04, p.d * 1.04], z: [0, 0.6], material: 'plastic-black' },
    { body: 'cylinder', at: [0, 0], r: p.d * 0.475, z: [0.6, p.height ?? 5.4], material: 'metal' },
  ],
});

export const crystal = define<{ w: number; h: number; text?: string }>({
  size: (p) => [p.w, p.h],
  draw: (pen, p) => {
    const r = Math.min(p.w, p.h) / 2.2;
    pen.shadow(-p.w / 2, -p.h / 2, p.w, p.h, r, 2);
    pen.block(-p.w / 2, -p.h / 2, p.w, p.h, '#b9bec4', { r, depth: 0.3 });
    pen.rect(-p.w / 2 + 0.35, -p.h / 2 + 0.35, p.w - 0.7, p.h - 0.7, { r: r - 0.35, stroke: '#8d939a', width: 0.12 });
    if (p.text) pen.text(0, 0, p.text, { size: Math.min(p.h * 0.36, (p.w * 1.4) / p.text.length), color: '#4a5057', weight: 500 });
  },
  solids: (p) => [{ body: 'box', at: [0, 0], size: [p.w, p.h], z: [0, 1.8], material: 'metal', radius: Math.min(p.w, p.h) / 2.4 }],
});

/** Small light on a board. */
export const ledChip = define<{ color: LedColor; size?: '0402' | '0603' | '0805' | '1206'; light?: LightSignal }>({
  size: (p) => [...PASSIVE[p.size ?? '0805']],
  draw: (pen, p) => {
    const [w, h] = PASSIVE[p.size ?? '0805'];
    const c = LED_COLORS[p.color];
    tin(pen, -w / 2, -h / 2, w, h);
    pen.rect(-w * 0.3, -h / 2, w * 0.6, h, { r: 0.08, fill: { linear: [0, -h / 2, 0, h / 2], stops: [[0, lighter(c, 0.35)], [1, darker(c, 0.35)]] }, opacity: 0.85 });
  },
  solids: (p) => {
    const [w, h] = PASSIVE[p.size ?? '0805'];
    return [
      { body: 'box', at: [0, 0], size: [w, h], z: [0, 0.35], material: 'metal' },
      { body: 'box', at: [0, 0], size: [w * 0.6, h], z: [0, 0.75], material: ledMaterial(p.color) },
    ];
  },
  lights: (p) => [{ at: [0, 0], r: 0.8, color: LED_COLORS[p.color], signal: p.light }],
});

/** Three small lights in one case, each on its own pin. */
export const rgbChip = define<{ w: number; h: number; tone?: string; red?: LightSignal; green?: LightSignal; blue?: LightSignal }>({
  size: (p) => [p.w, p.h],
  draw: (pen, p) => {
    const [x, y, t] = [-p.w / 2, -p.h / 2, Math.min(p.w, p.h) * 0.3];
    for (const [cx, cy] of [[x, y], [-x - t, y], [x, -y - t], [-x - t, -y - t]] as const) gold(pen, cx, cy, t, t);
    pen.rect(x + p.w * 0.07, y + p.h * 0.07, p.w * 0.86, p.h * 0.86, { r: Math.min(p.w, p.h) * 0.08, fill: { linear: [x, y, -x, -y], stops: [[0, lighter(p.tone ?? '#e9ecea', 0.3)], [1, darker(p.tone ?? '#e9ecea', 0.1)]] }, stroke: darker(p.tone ?? '#e9ecea', 0.3), width: 0.05 });
    const s = Math.min(p.w, p.h) * 0.17;
    (['red', 'green', 'blue'] as const).forEach((c, i) => pen.rect((i - 1) * p.w * 0.26 - s / 2, -s / 2, s, s, { r: s * 0.2, fill: darker(LED_COLORS[c], 0.25) }));
  },
  solids: (p) => [{ body: 'box', at: [0, 0], size: [p.w, p.h], z: [0, 0.6], material: p.tone ? paint(p.tone) : 'led-white' }],
  lights: (p) => (['red', 'green', 'blue'] as const).map((c, i) => ({ at: [(i - 1) * p.w * 0.12, 0], r: 0.8, color: LED_COLORS[c], signal: p[c] })),
});

/** Small ceramic antenna with a metal cap at both ends, lying left to right. */
export const chipAntenna = define<{ w: number; h: number; tone?: string; height?: number }>({
  size: (p) => [p.w, p.h],
  draw: (pen, p) => {
    const cap = Math.min(p.w * 0.16, 0.6);
    pen.shadow(-p.w / 2, -p.h / 2, p.w, p.h, 0.05, p.height ?? 0.8);
    tin(pen, -p.w / 2, -p.h / 2, p.w, p.h);
    pen.block(-p.w / 2 + cap, -p.h / 2, p.w - 2 * cap, p.h, p.tone ?? '#e9e3d4', { r: 0.05, depth: 0.08 });
    const t = (p.w - 2 * cap) / 5;
    for (let i = 1; i < 5; i++) pen.line([[-p.w / 2 + cap + i * t, -p.h * 0.36], [-p.w / 2 + cap + i * t - t * 0.4, p.h * 0.36]], darker(p.tone ?? '#e9e3d4', 0.35), 0.12, 0.5);
  },
  solids: (p) => {
    const cap = Math.min(p.w * 0.16, 0.6);
    const z = p.height ?? 0.8;
    return [
      { body: 'box', at: [0, 0], size: [p.w, p.h * 0.98], z: [0, z * 0.98], material: 'metal' },
      { body: 'box', at: [0, 0], size: [p.w - 2 * cap, p.h], z: [0, z], material: paint(p.tone ?? '#e9e3d4') },
    ];
  },
});

/**
 * Addressable colour light (WS2812 and similar). `data`: the pin of the board that sends the colour, and
 * `feeds`: the pin that has to be high first because it gives the light its power. `order`: RGB for a light that
 * wants red first; most want green first.
 */
/** `data`: the pin that its colour comes from. With `clock` it is one with two wires (APA102, DotStar), else a WS2812. */
export const rgbLed = define<{ size?: number; light?: LightSignal; data?: string; clock?: string; feeds?: string; order?: 'RGB' }>({
  size: (p) => [p.size ?? 5, p.size ?? 5],
  draw: (pen, p) => {
    const s = p.size ?? 5;
    pen.shadow(-s / 2, -s / 2, s, s, 0.2, 1.4);
    for (const y of [-s * 0.32, s * 0.32]) {
      tin(pen, -s / 2 - 0.35, y - s * 0.1, 0.6, s * 0.2);
      tin(pen, s / 2 - 0.25, y - s * 0.1, 0.6, s * 0.2);
    }
    pen.block(-s / 2, -s / 2, s, s, '#e9ebed', { r: s * 0.05, depth: 0.05 });
    pen.circle(0, 0, s * 0.37, { fill: { radial: [0, 0, s * 0.37], stops: [[0, '#8f9499'], [1, '#d2d6d9']] }, stroke: '#b4b9be', width: 0.08 });
    pen.rect(-s * 0.09, -s * 0.09, s * 0.18, s * 0.18, { fill: '#3a3f45' });
  },
  solids: (p) => [
    { body: 'box', at: [0, 0], size: [p.size ?? 5, p.size ?? 5], z: [0, 1.4], material: 'plastic-white' },
    { body: 'cylinder', at: [0, 0], r: (p.size ?? 5) * 0.36, z: [1.4, 1.45], material: 'led-white' },
  ],
  lights: (p) => [{ at: [0, 0], r: (p.size ?? 5) * 0.4, color: '#ffffff', signal: p.data === undefined ? p.light : 'light:0' }],
});

export const button = define<{ w: number; h: number; cap?: 'round' | 'square' | 'oval'; capSize?: number; capColor?: string; body?: 'metal' | 'black' }>({
  size: (p) => [p.w, p.h],
  draw: (pen, p) => {
    const c = p.capSize ?? Math.min(p.w, p.h) * 0.56;
    const cap = p.capColor ?? '#17191b';
    pen.shadow(-p.w / 2, -p.h / 2, p.w, p.h, 0.2, 2);
    pen.block(-p.w / 2, -p.h / 2, p.w, p.h, p.body === 'black' ? '#23262a' : '#c3c8cd', { r: 0.25, depth: 0.2 });
    if (p.cap === 'square') pen.block(-c / 2, -c / 2, c, c, cap, { r: 0.3, depth: 0.2 });
    else if (p.cap === 'oval') pen.block(-c / 2, -c / 4, c, c / 2, cap, { r: c / 4, depth: 0.2 });
    else {
      pen.circle(0, 0, c / 2 + 0.18, { fill: '#7f858c' });
      pen.circle(0, 0, c / 2, { fill: { linear: [-c / 2, -c / 2, c / 2, c / 2], stops: [[0, lighter(cap, 0.28)], [0.6, cap], [1, darker(cap, 0.3)]] } });
    }
  },
  solids: (p) => {
    const c = p.capSize ?? Math.min(p.w, p.h) * 0.56;
    const cap = p.capColor ?? '#17191b';
    return [
      { body: 'box', at: [0, 0], size: [p.w, p.h], z: [0, 1.6], material: p.body === 'black' ? 'plastic-black' : 'metal' },
      p.cap === 'square' || p.cap === 'oval'
        ? { body: 'box', at: [0, 0], size: [c, p.cap === 'oval' ? c / 2 : c], z: [1.6, 2.2], material: paint(cap), radius: p.cap === 'oval' ? c / 4 : 0.3 }
        : { body: 'cylinder', at: [0, 0], r: c / 2, z: [1.6, 2.2], material: paint(cap) },
    ];
  },
});

/** Width, depth and height of the sockets. */
export const USB = { micro: [7.5, 5.6, 2.7], c: [8.95, 7.3, 3.2], mini: [7.7, 9.2, 3.9], b: [12, 16.2, 10.8] } as const;

/** USB socket with its opening towards the bottom (+y). Turn it with "rot". */
export const usb = define<{ type: keyof typeof USB }>({
  size: (p) => [USB[p.type][0], USB[p.type][1]],
  draw: (pen, p) => {
    const [w, h, z] = USB[p.type];
    pen.shadow(-w / 2, -h / 2, w, h, 0.4, z);
    pen.block(-w / 2, -h / 2, w, h, '#c4c9ce', { r: p.type === 'b' ? 0.3 : 0.5, depth: 0.22 });
    if (p.type === 'b') {
      pen.rect(-w / 2 + 0.7, -h / 2 + 1, w - 1.4, h - 2.4, { r: 0.3, stroke: '#9aa0a6', width: 0.18 });
      for (const x of [-w * 0.24, w * 0.24]) pen.rect(x - 0.9, h * 0.08, 1.8, 3.4, { r: 0.2, stroke: '#7f858b', width: 0.2 });
    } else {
      for (const x of [-w * 0.3, w * 0.3]) pen.path(`M${x - 0.45} ${h * 0.12}v1.5h0.9v-1.5`, { stroke: '#5f656c', width: 0.24, round: true });
      pen.rect(-w / 2 - 0.1, h / 2 - 0.45, w + 0.2, 0.45, { r: 0.2, fill: '#dfe3e6', stroke: '#8a9097', width: 0.08 });
    }
  },
  solids: (p) => {
    const [w, h, z] = USB[p.type];
    return [
      { body: 'box', at: [0, 0], size: [w, h], z: [0, z], material: 'metal', radius: p.type === 'b' ? 0.2 : 1 },
      { body: 'box', at: [0, h / 2], size: [w * 0.82, 0.12], z: [z * 0.2, z * 0.8], material: 'plastic-black' },
    ];
  },
});

/** DC power socket, opening towards the bottom (+y). */
export const barrelJack = define<{ w?: number; h?: number }>({
  size: (p) => [p.w ?? 9, p.h ?? 13.8],
  draw: (pen, p) => {
    const w = p.w ?? 9;
    const h = p.h ?? 13.8;
    pen.shadow(-w / 2, -h / 2, w, h, 0.3, 11);
    pen.block(-w / 2, -h / 2, w, h, '#1f2225', { r: 0.4, depth: 0.16 });
    pen.rect(-w / 2, h / 2 - 3.4, w, 3.4, { r: 0.4, fill: '#2b2f33', stroke: '#101214', width: 0.12 });
    pen.rect(-w * 0.3, -h / 2 + 0.9, w * 0.6, h - 5.6, { r: 0.8, fill: '#292d31', stroke: '#3b4046', width: 0.12 });
  },
  solids: (p) => {
    const w = p.w ?? 9;
    const h = p.h ?? 13.8;
    return [
      { body: 'box', at: [0, h / 2 - 1.7], size: [w, 3.4], z: [0, 11], material: 'plastic-black' },
      { body: 'box', at: [0, -1.7], size: [w, h - 3.4], z: [0, 6], material: 'plastic-black' },
      { body: 'rod', from: [0, -h / 2 + 0.4, 6.3], to: [0, h / 2 - 3.4, 6.3], r: w * 0.4, material: 'plastic-black' },
    ];
  },
});

/** Plastic pin strip. The pins themselves come from the pin list. */
export const header = define<{ cols: number; rows: number; kind?: 'female' | 'male'; pitch?: number; height?: number }>({
  size: (p) => [p.cols * (p.pitch ?? 2.54), p.rows * (p.pitch ?? 2.54)],
  draw: (pen, p) => {
    const t = p.pitch ?? 2.54;
    const w = p.cols * t;
    const h = p.rows * t;
    const z = p.height ?? (p.kind === 'male' ? 2.5 : 8.5);
    pen.shadow(-w / 2, -h / 2, w, h, 0.2, Math.min(z, 6));
    pen.block(-w / 2, -h / 2, w, h, '#1d2023', { r: 0.25, depth: 0.1 });
    for (let c = 0; c < p.cols; c++)
      for (let r = 0; r < p.rows; r++) {
        const x = (c - (p.cols - 1) / 2) * t;
        const y = (r - (p.rows - 1) / 2) * t;
        if (p.kind === 'male') {
          pen.rect(x - t * 0.42, y - t * 0.42, t * 0.84, t * 0.84, { r: 0.35, fill: '#24282b' });
          gold(pen, x - 0.32, y - 0.32, 0.64, 0.64);
        } else {
          pen.rect(x - 0.62, y - 0.62, 1.24, 1.24, { r: 0.1, fill: '#07090a', stroke: '#33383c', width: 0.12 });
        }
      }
  },
  solids: (p) => {
    const t = p.pitch ?? 2.54;
    const z = p.height ?? (p.kind === 'male' ? 2.5 : 8.5);
    const list: Solid[] = [{ body: 'box', at: [0, 0], size: [p.cols * t, p.rows * t], z: [0, z], material: 'plastic-black' }];
    if (p.kind === 'male')
      for (let c = 0; c < p.cols; c++)
        for (let r = 0; r < p.rows; r++)
          list.push({ body: 'box', at: [(c - (p.cols - 1) / 2) * t, (r - (p.rows - 1) / 2) * t], size: [0.64, 0.64], z: [z, z + 6], material: 'gold' });
    return list;
  },
});

/** Plug-in cable connector, opening towards the bottom (+y). */
export const plug = define<{ w: number; h: number; ways: number; tone?: string; height?: number }>({
  size: (p) => [p.w, p.h],
  draw: (pen, p) => {
    pen.shadow(-p.w / 2, -p.h / 2, p.w, p.h, 0.2, p.height ?? 5);
    pen.block(-p.w / 2, -p.h / 2, p.w, p.h, p.tone ?? '#e6e3d8', { r: 0.25, depth: 0.12 });
    const t = p.w / (p.ways + 1);
    for (let i = 1; i <= p.ways; i++) tin(pen, -p.w / 2 + i * t - 0.22, p.h * 0.02, 0.44, p.h * 0.36);
  },
  solids: (p) => [{ body: 'box', at: [0, 0], size: [p.w, p.h], z: [0, p.height ?? 5], material: 'plastic-white' }],
});

/**
 * Radio module with a metal shield and an antenna drawn on its own small board.
 * The antenna is at the top. Gold contacts run along the left, right and bottom edge.
 */
export const radioModule = define<{
  w: number;
  h: number;
  /** Length of the antenna part at the top. */
  antenna: number;
  text: string[];
  /** Contacts on each long side and along the bottom. */
  pads?: [side: number, bottom: number];
  pitch?: number;
  /** Part of the shield that is left free at the sides. */
  margin?: number;
  /** Colour of the antenna track; dark when it lies below the black paint. */
  track?: string;
}>({
  size: (p) => [p.w, p.h],
  draw: (pen, p) => {
    const x = -p.w / 2;
    const y = -p.h / 2;
    const m = p.margin ?? 1.15;
    const pitch = p.pitch ?? 1.27;
    const [side, bottom] = p.pads ?? [0, 0];
    pen.shadow(x, y, p.w, p.h, 0.2, 3.1);
    pen.block(x, y, p.w, p.h, '#1b1e21', { r: 0.25, depth: 0.06 });

    // Meander antenna
    const a = p.antenna;
    const left = x + p.w * 0.07;
    const right = -x - p.w * 0.07;
    const top = y + a * 0.16;
    const low = y + a * 0.66;
    const turns = 3;
    const step = (right - left - p.w * 0.14) / (turns * 2);
    const line: [number, number][] = [[left, y + a * 0.9], [left, top]];
    let cx = left;
    for (let i = 0; i < turns; i++) {
      line.push([cx + step, top], [cx + step, low], [cx + 2 * step, low], [cx + 2 * step, top]);
      cx += 2 * step;
    }
    line.push([right, top], [right, y + a * 0.94]);
    const track = p.track ?? '#454b51';
    pen.line(line, track, a * 0.1);
    pen.line([[cx + p.w * 0.075, top], [cx + p.w * 0.075, y + a * 0.94]], track, a * 0.1);

    // Contacts
    const padTop = p.h / 2 - m * 0.9 - (side - 1) * pitch - (p.h - a - (side - 1) * pitch) * 0.12;
    for (let i = 0; i < side; i++) {
      const py = padTop + i * pitch - 0.45;
      gold(pen, x, py, m * 0.82, 0.9);
      gold(pen, -x - m * 0.82, py, m * 0.82, 0.9);
    }
    for (let i = 0; i < bottom; i++) gold(pen, (i - (bottom - 1) / 2) * pitch - 0.45, p.h / 2 - m * 0.82, 0.9, m * 0.82);

    // Shield
    const sx = x + m;
    const sw = p.w - 2 * m;
    const sy = y + a;
    const sh = p.h - a - (bottom ? m : m * 0.6);
    pen.rect(sx, sy, sw, sh, {
      r: 0.55,
      fill: { linear: [sx, sy, sx + sw * 0.6, sy + sh], stops: [[0, '#e3e6e9'], [0.4, '#c9cdd2'], [1, '#aab0b6']] },
      stroke: '#7d838a',
      width: 0.14,
    });
    pen.rect(sx + 0.3, sy + 0.3, sw - 0.6, sh - 0.6, { r: 0.4, stroke: '#f4f6f7', width: 0.1, opacity: 0.6 });
    const longest = Math.max(...p.text.map((s) => s.length), 1);
    const size = Math.min((sw * 1.5) / longest, 2);
    const mid = sy + sh * 0.42;
    p.text.forEach((s, i) => pen.text(0, mid + (i - (p.text.length - 1) / 2) * size * 1.35, s, { size: i ? size * 0.72 : size, color: '#3a4046', weight: 600 }));
    pen.line([[-sw * 0.34, mid + (p.text.length * size) / 1.5 + size * 0.5], [sw * 0.34, mid + (p.text.length * size) / 1.5 + size * 0.5]], '#7d838a', 0.12, 0.7);
  },
  solids: (p) => {
    const m = p.margin ?? 1.15;
    const sh = p.h - p.antenna - ((p.pads?.[1] ?? 0) ? m : m * 0.6);
    return [
      { body: 'box', at: [0, 0], size: [p.w, p.h], z: [0, 0.8], material: 'pcb-black' },
      { body: 'box', at: [0, -p.h / 2 + p.antenna + sh / 2], size: [p.w - 2 * m, sh], z: [0.8, 3.1], material: 'metal', radius: 0.4 },
    ];
  },
});

/** Metal can on a board, for example around a radio chip. */
export const shield = define<{ w: number; h: number; text?: string[]; height?: number }>({
  size: (p) => [p.w, p.h],
  draw: (pen, p) => {
    pen.shadow(-p.w / 2, -p.h / 2, p.w, p.h, 0.4, p.height ?? 1.8);
    pen.block(-p.w / 2, -p.h / 2, p.w, p.h, '#c6cbd0', { r: 0.4, depth: 0.2 });
    const lines = p.text ?? [];
    const size = Math.min((p.w * 1.45) / Math.max(1, ...lines.map((s) => s.length)), 1.8);
    lines.forEach((s, i) => pen.text(0, (i - (lines.length - 1) / 2) * size * 1.3, s, { size, color: '#4a5057', weight: 600 }));
  },
  solids: (p) => [{ body: 'box', at: [0, 0], size: [p.w, p.h], z: [0, p.height ?? 1.8], material: 'metal', radius: 0.4 }],
});

/** Bare contacts, for example for a part that is not fitted. */
export const pads = define<{ cols: number; rows: number; pitch: [number, number]; size: [number, number]; tone?: 'gold' | 'tin' }>({
  size: (p) => [(p.cols - 1) * p.pitch[0] + p.size[0], (p.rows - 1) * p.pitch[1] + p.size[1]],
  draw: (pen, p) => {
    for (let c = 0; c < p.cols; c++)
      for (let r = 0; r < p.rows; r++)
        (p.tone === 'tin' ? tin : gold)(pen, (c - (p.cols - 1) / 2) * p.pitch[0] - p.size[0] / 2, (r - (p.rows - 1) / 2) * p.pitch[1] - p.size[1] / 2, p.size[0], p.size[1]);
  },
});

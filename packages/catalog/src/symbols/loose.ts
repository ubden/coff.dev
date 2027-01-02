/** Loose parts and the bigger bodies found on modules. Millimetres, origin in the middle. */
import { darker, lighter, paint, type Pen, type Solid } from '../pen.ts';
import { LED_COLORS, ledMaterial, type LedColor, type LightSignal } from './board.ts';
import { define } from './define.ts';

const wire = (pen: Pen, points: [number, number][], width = 0.55) => {
  pen.line(points, '#7c8289', width);
  pen.line(points.map(([x, y]) => [x - 0.06, y - 0.06] as [number, number]), '#d5d9dd', width * 0.5);
};

/** What a body with a colour of its own is made of. Plastic and rubber have the colour that is drawn. */
type Stuff = Solid['material'] | 'plastic' | 'rubber';
const stuff = (p: { tone: string; material?: Stuff }): Solid['material'] => (!p.material || p.material === 'plastic' || p.material === 'rubber' ? paint(p.tone) : p.material);

/** Wire leg from the symbol position to a point. */
export const leg = define<{ to: [number, number]; width?: number }>({
  size: (p) => [Math.max(0.6, Math.abs(p.to[0]) * 2), Math.max(0.6, Math.abs(p.to[1]) * 2)],
  draw: (pen, p) => wire(pen, [[0, 0], p.to], p.width),
  solids: (p) => [{ body: 'rod', from: [0, 0, 1], to: [p.to[0], p.to[1], 1], r: (p.width ?? 0.55) / 2, material: 'metal' }],
});

/** Round LED seen from above, flat side (cathode) towards +x. */
export const led = define<{ color: LedColor; d?: number; light?: LightSignal }>({
  size: (p) => [(p.d ?? 5) + 0.8, (p.d ?? 5) + 0.8],
  draw: (pen, p) => {
    const r = (p.d ?? 5) / 2;
    const c = LED_COLORS[p.color];
    const o = r + 0.4;
    pen.shadow(-r, -r, 2 * r, 2 * r, r, 6);
    pen.path(`M${o * 0.88} ${-o * 0.475}A${o} ${o} 0 1 0 ${o * 0.88} ${o * 0.475}z`, { fill: darker(c, 0.42), stroke: darker(c, 0.62), width: 0.1 });
    pen.circle(0, 0, r * 0.96, { fill: { radial: [-r * 0.25, -r * 0.3, r * 1.5], stops: [[0, lighter(c, 0.4)], [0.45, c], [1, darker(c, 0.5)]] }, opacity: 0.94 });
    pen.rect(-r * 0.28, -r * 0.3, r * 0.34, r * 0.6, { r: 0.1, fill: darker(c, 0.35), opacity: 0.5 });
    pen.rect(r * 0.16, -r * 0.42, r * 0.26, r * 0.84, { r: 0.1, fill: darker(c, 0.35), opacity: 0.5 });
    pen.path(`M${-r * 0.6} ${-r * 0.35}A${r * 0.72} ${r * 0.72} 0 0 1 ${-r * 0.05} ${-r * 0.72}`, { stroke: '#ffffff', width: r * 0.16, opacity: 0.75, round: true });
  },
  solids: (p) => {
    const r = (p.d ?? 5) / 2;
    return [
      { body: 'cylinder', at: [0, 0], r: r + 0.4, z: [3, 4], material: ledMaterial(p.color) },
      { body: 'cylinder', at: [0, 0], r, z: [4, 8.6 - r], material: ledMaterial(p.color) },
      { body: 'dome', at: [0, 0], r, z: 8.6 - r, material: ledMaterial(p.color) },
    ];
  },
  lights: (p) => [{ at: [0, 0], r: (p.d ?? 5) / 2, color: LED_COLORS[p.color], signal: p.light ?? 'lit' }],
});

const BANDS = ['#1c1a19', '#6b3f1f', '#d03a2b', '#ef7f1a', '#f2cd2e', '#3a9b4c', '#2f63c9', '#7d4bb0', '#8a8d90', '#f4f4f2'];

/** Colour bands of a resistor: two digits, multiplier, 5 % tolerance. */
export function resistorBands(ohms: number): string[] {
  if (!(ohms > 0)) return [BANDS[0]!];
  let exp = Math.floor(Math.log10(ohms)) - 1;
  let digits = Math.round(ohms / 10 ** exp);
  if (digits === 100) {
    digits = 10;
    exp += 1;
  }
  const times = exp === -1 ? '#c9a24a' : exp === -2 ? '#c3c7cb' : BANDS[exp];
  return [BANDS[Math.floor(digits / 10)]!, BANDS[digits % 10]!, times ?? '#c3c7cb', '#c9a24a'];
}

/** Left edge and half height of each colour band. */
const BAND_AT: [number, number][] = [[-2.65, 1.16], [-1.3, 1], [-0.3, 1], [2.3, 1.13]];

/** Resistor with wires, lying left to right. `span` is the distance between the wire ends. */
export const resistor = define<{ ohms: number | string; span: number }>({
  size: (p) => [p.span, 2.6],
  draw: (pen, p) => {
    const s = p.span / 2;
    wire(pen, [[-s, 0], [s, 0]]);
    pen.shadow(-3.1, -1.1, 6.2, 2.2, 1, 2.2);
    const body = '#d9bf93';
    const d = 'M-3.1 -0.75Q-3.1 -1.2 -2.6 -1.2Q-2 -1.2 -1.7 -1H1.7Q2 -1.2 2.6 -1.2Q3.1 -1.2 3.1 -0.75V0.75Q3.1 1.2 2.6 1.2Q2 1.2 1.7 1H-1.7Q-2 1.2 -2.6 1.2Q-3.1 1.2 -3.1 0.75z';
    pen.path(d, { fill: { linear: [0, -1.2, 0, 1.2], stops: [[0, lighter(body, 0.45)], [0.45, body], [1, darker(body, 0.35)]] }, stroke: darker(body, 0.5), width: 0.1 });
    const bands = resistorBands(Number(p.ohms));
    bands.forEach((c, i) => {
      const [x, h] = BAND_AT[bands.length === 1 ? 2 : i]!;
      pen.rect(x, -h, 0.5, 2 * h, { fill: { linear: [0, -h, 0, h], stops: [[0, lighter(c, 0.35)], [0.45, c], [1, darker(c, 0.35)]] } });
    });
  },
  solids: (p) => [
    { body: 'rod', from: [-p.span / 2, 0, 1.3], to: [p.span / 2, 0, 1.3], r: 0.28, material: 'metal' },
    { body: 'rod', from: [-1.9, 0, 1.3], to: [1.9, 0, 1.3], r: 1, material: paint('#d9bf93') },
    { body: 'rod', from: [-3.1, 0, 1.3], to: [-1.8, 0, 1.3], r: 1.17, material: paint('#d9bf93') },
    { body: 'rod', from: [1.8, 0, 1.3], to: [3.1, 0, 1.3], r: 1.17, material: paint('#d9bf93') },
    ...resistorBands(Number(p.ohms)).map((c, i, all): Solid => {
      const [x, h] = BAND_AT[all.length === 1 ? 2 : i]!;
      return { body: 'rod', from: [x, 0, 1.3], to: [x + 0.5, 0, 1.3], r: h + 0.05, material: paint(c) };
    }),
  ],
});

/** Disc capacitor seen from above. */
export const capDisc = define<{ span: number; tone?: string }>({
  size: (p) => [p.span + 2, 2.8],
  draw: (pen, p) => {
    const w = p.span + 1.6;
    pen.shadow(-w / 2, -1.2, w, 2.4, 1.2, 5);
    pen.block(-w / 2, -1.2, w, 2.4, p.tone ?? '#d98a2f', { r: 1.2, depth: 0.25 });
  },
  solids: (p) => [{ body: 'box', at: [0, 0], size: [p.span + 1.6, 2.2], z: [1.5, 7], material: 'ceramic', radius: 1 }],
});

/** 6 mm push button, or bigger. */
export const pushButton = define<{ size?: number; capColor?: string }>({
  size: (p) => [p.size ?? 6, p.size ?? 6],
  draw: (pen, p) => {
    const s = p.size ?? 6;
    const cap = p.capColor ?? '#1b1d20';
    pen.shadow(-s / 2, -s / 2, s, s, 0.3, 4);
    pen.block(-s / 2, -s / 2, s, s, '#2a2d31', { r: 0.4, depth: 0.1 });
    pen.rect(-s / 2 + 0.35, -s / 2 + 0.35, s - 0.7, s - 0.7, { r: 0.3, fill: { linear: [-s / 2, -s / 2, s / 2, s / 2], stops: [[0, '#e2e5e8'], [0.5, '#c0c5ca'], [1, '#8f959b']] } });
    for (const x of [-1, 1]) for (const y of [-1, 1]) pen.circle(x * s * 0.35, y * s * 0.35, s * 0.055, { fill: '#5c6268' });
    const r = s * 0.29;
    pen.circle(0, 0, r + 0.15, { fill: '#70767c' });
    pen.circle(0, 0, r, { fill: { linear: [-r, -r, r, r], stops: [[0, lighter(cap, 0.32)], [0.6, cap], [1, darker(cap, 0.3)]] } });
  },
  solids: (p) => {
    const s = p.size ?? 6;
    return [
      { body: 'box', at: [0, 0], size: [s, s], z: [0, 3.5], material: 'plastic-black' },
      { body: 'box', at: [0, 0], size: [s - 0.7, s - 0.7], z: [3.5, 3.6], material: 'metal' },
      { body: 'cylinder', at: [0, 0], r: s * 0.29, z: [3.6, 5], material: 'plastic-black' },
    ];
  },
});

/** `bare`: without its lever, for a switch whose lever is a shape of its own that a hand moves. */
export const slideSwitch = define<{ w: number; h: number; bare?: boolean }>({
  size: (p) => [p.w, p.h],
  draw: (pen, p) => {
    pen.shadow(-p.w / 2, -p.h / 2, p.w, p.h, 0.2, 4);
    pen.block(-p.w / 2, -p.h / 2, p.w, p.h, '#c3c8cd', { r: 0.25, depth: 0.2 });
    pen.rect(-p.w * 0.3, -p.h * 0.28, p.w * 0.6, p.h * 0.56, { r: 0.2, fill: '#0e1012' });
    if (!p.bare) pen.block(-p.w * 0.28, -p.h * 0.24, p.w * 0.26, p.h * 0.48, '#2b2f33', { r: 0.15 });
  },
  solids: (p) => [
    { body: 'box', at: [0, 0], size: [p.w, p.h], z: [0, 3.5], material: 'metal' },
    ...(p.bare ? [] : [{ body: 'box' as const, at: [-p.w * 0.15, 0] as [number, number], size: [p.w * 0.24, p.h * 0.44] as [number, number], z: [3.5, 7] as [number, number], material: 'plastic-black' as const }]),
  ],
});

/** From one end of a potentiometer to the other. */
export const KNOB_DEGREES = 280;

/** Potentiometer with a turning knob. `turn` runs from 0 to 1. */
export const knob = define<{ d: number; tone?: string; turn?: number }>({
  size: (p) => [p.d, p.d],
  draw: (pen, p) => {
    const r = p.d / 2;
    const t = p.tone ?? '#2f7fd0';
    pen.shadow(-r, -r, p.d, p.d, r, 8);
    pen.circle(0, 0, r, { fill: { linear: [-r, -r, r, r], stops: [[0, lighter(t, 0.3)], [0.5, t], [1, darker(t, 0.35)]] }, stroke: darker(t, 0.55), width: 0.16 });
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * 2 * Math.PI;
      pen.line([[Math.cos(a) * r * 0.86, Math.sin(a) * r * 0.86], [Math.cos(a) * r * 0.97, Math.sin(a) * r * 0.97]], darker(t, 0.4), 0.18, 0.6);
    }
    pen.circle(0, 0, r * 0.7, { fill: { linear: [-r, -r, r, r], stops: [[0, lighter(t, 0.42)], [1, darker(t, 0.12)]] } });
  },
  solids: (p) => [{ body: 'cylinder', at: [0, 0], r: p.d / 2, z: [4, 14], material: paint(p.tone ?? '#2f7fd0') }],
  turns: (p) => ({
    at: [0, 0],
    start: -KNOB_DEGREES / 2 + KNOB_DEGREES * (p.turn ?? 0.5),
    reach: p.d / 2,
    draw: (pen) => pen.line([[0, -p.d * 0.1], [0, -p.d * 0.31]], '#ffffff', p.d * 0.055),
    solids: [{ body: 'box', at: [0, -p.d * 0.27], size: [p.d * 0.09, p.d * 0.4], z: [14, 14.06], material: 'plastic-white' }],
  }),
});

export const buzzer = define<{ d: number }>({
  size: (p) => [p.d, p.d],
  draw: (pen, p) => {
    const r = p.d / 2;
    pen.shadow(-r, -r, p.d, p.d, r, 8);
    pen.circle(0, 0, r, { fill: { linear: [-r, -r, r, r], stops: [[0, '#4a4f55'], [0.4, '#24272b'], [1, '#131517']] }, stroke: '#0b0c0d', width: 0.16 });
    pen.circle(0, 0, r * 0.82, { stroke: '#3b4045', width: 0.14 });
    pen.circle(0, 0, r * 0.16, { fill: '#050607', stroke: '#4a4f55', width: 0.14 });
    pen.text(-r * 0.5, -r * 0.48, '+', { size: r * 0.44, color: '#d8dcdf' });
  },
  solids: (p) => [
    { body: 'cylinder', at: [0, 0], r: p.d / 2, z: [0, 9.5], material: 'plastic-black' },
    { body: 'cylinder', at: [0, 0], r: p.d * 0.09, z: [9.5, 9.55], material: 'chip' },
  ],
});

/** Metal can with a mesh: ultrasonic transducer, gas sensor. */
export const can = define<{ d: number; height?: number; mesh?: boolean; text?: string }>({
  size: (p) => [p.d, p.d],
  draw: (pen, p) => {
    const r = p.d / 2;
    pen.shadow(-r, -r, p.d, p.d, r, p.height ?? 12);
    pen.circle(0, 0, r, { fill: { linear: [-r, -r, r, r], stops: [[0, '#f2f4f6'], [0.5, '#b7bcc2'], [1, '#747a81']] }, stroke: '#5e646b', width: 0.18 });
    pen.circle(0, 0, r * 0.84, { fill: p.mesh === false ? '#9ba1a7' : '#3a3f44', stroke: '#7c8289', width: 0.2 });
    if (p.mesh !== false) {
      const k = r * 0.8;
      for (let x = -k; x <= k; x += 1.05) {
        const y = Math.sqrt(Math.max(0, k * k - x * x));
        pen.line([[x, -y], [x, y]], '#878d94', 0.2, 0.75);
        pen.line([[-y, x], [y, x]], '#878d94', 0.2, 0.75);
      }
    }
    if (p.text) pen.text(0, 0, p.text, { size: r * 0.9, color: '#ffffff', weight: 700 });
  },
  solids: (p) => [
    { body: 'cylinder', at: [0, 0], r: p.d / 2, z: [0, p.height ?? 12], material: 'metal' },
    { body: 'cylinder', at: [0, 0], r: p.d * 0.41, z: [(p.height ?? 12) - 0.1, (p.height ?? 12) + 0.05], material: 'chip' },
  ],
});

/** White lens of a motion sensor. */
export const lens = define<{ d: number }>({
  size: (p) => [p.d, p.d],
  draw: (pen, p) => {
    const r = p.d / 2;
    pen.shadow(-r, -r, p.d, p.d, r, 14);
    pen.circle(0, 0, r, { fill: { radial: [-r * 0.3, -r * 0.35, r * 1.5], stops: [[0, '#ffffff'], [0.55, '#e4e7e8'], [1, '#a9afb2']] }, stroke: '#90969a', width: 0.16 });
    for (const [ring, count] of [[0.3, 6], [0.62, 12], [0.88, 18]] as const)
      for (let i = 0; i < count; i++) {
        const a = (i / count) * 2 * Math.PI;
        pen.circle(Math.cos(a) * r * ring, Math.sin(a) * r * ring, r * 0.12, { stroke: '#b9bfc2', width: 0.12, opacity: 0.8 });
      }
  },
  solids: (p) => [{ body: 'dome', at: [0, 0], r: p.d / 2, z: 2, material: 'plastic-white' }],
});

/** Box with ventilation slots: DHT11, DHT22. */
export const vented = define<{ w: number; h: number; tone: string; height?: number }>({
  size: (p) => [p.w, p.h],
  draw: (pen, p) => {
    pen.shadow(-p.w / 2, -p.h / 2, p.w, p.h, 0.6, p.height ?? 6);
    pen.block(-p.w / 2, -p.h / 2, p.w, p.h, p.tone, { r: 0.8, depth: 0.14 });
    const cols = 4;
    const rows = Math.max(3, Math.round(p.h / 3.4));
    const cw = (p.w * 0.8) / cols;
    const rh = (p.h * 0.8) / rows;
    for (let c = 0; c < cols; c++)
      for (let r = 0; r < rows; r++)
        pen.rect(-p.w * 0.4 + c * cw + cw * 0.14, -p.h * 0.4 + r * rh + rh * 0.2, cw * 0.72, rh * 0.6, { r: 0.25, fill: darker(p.tone, 0.72) });
  },
  solids: (p) => [{ body: 'box', at: [0, 0], size: [p.w, p.h], z: [0, p.height ?? 6], material: paint(p.tone), radius: 0.6 }],
});

/** Display glass. `w` and `h` are the lit area; the frame is added around it. */
export const screen = define<{
  w: number;
  h: number;
  frame?: [left: number, top: number, right: number, bottom: number];
  kind: 'oled' | 'lcd-green' | 'lcd-blue' | 'lcd-grey' | 'tft' | 'epaper';
  pixels: [number, number];
  /** The color of the light behind a glass that has one. */
  shines?: string;
  /** Colors of the dots of an OLED that is not white, from the top, each with its number of rows. */
  colors?: [color: string, rows: number][];
  /** Radius of the corners of the picture, in dots. */
  corner?: number;
  height?: number;
  /** A round glass with the width `w`, as on a watch. */
  round?: true;
}>({
  size: (p) => {
    const [l, t, r, b] = p.frame ?? [1.5, 1.5, 1.5, 1.5];
    return [p.w + 2 * Math.max(l, r), p.h + 2 * Math.max(t, b)];
  },
  draw: (pen, p) => {
    const [l, t, r, b] = p.frame ?? [1.5, 1.5, 1.5, 1.5];
    const x = -p.w / 2;
    const y = -p.h / 2;
    const metal = p.kind.startsWith('lcd');
    if (p.round) {
      const rim = p.w / 2 + l;
      pen.shadow(-rim, -rim, 2 * rim, 2 * rim, rim, p.height ?? 2);
      pen.circle(0, 0, rim, { fill: '#0f1214', stroke: '#05070a', width: 0.12 });
      pen.circle(0, 0, p.w / 2, { fill: { linear: [x, y, x + p.w, y + p.h], stops: [[0, '#1b2127'], [1, '#0a0f14']] }, stroke: '#050607', width: 0.12 });
      return;
    }
    pen.shadow(x - l, y - t, p.w + l + r, p.h + t + b, 0.4, p.height ?? 2);
    pen.block(x - l, y - t, p.w + l + r, p.h + t + b, metal ? '#1d2022' : p.kind === 'epaper' ? '#dfe1de' : '#0f1214', { r: 0.4, depth: metal ? 0.12 : 0.04 });
    const glass = { oled: '#04070a', 'lcd-green': '#9fbf2f', 'lcd-blue': '#1f46d8', 'lcd-grey': '#a9b5a0', tft: '#0a0f14', epaper: '#eceee9' }[p.kind];
    pen.rect(x, y, p.w, p.h, { r: 0.15, fill: { linear: [x, y, x + p.w, y + p.h], stops: [[0, lighter(glass, 0.08)], [1, glass]] }, stroke: '#050607', width: 0.12 });
    // Reflection in the upper left; on an upright glass it ends at the edge before it reaches the bottom.
    const shine = p.w * 0.34;
    const lean = p.h * 0.5;
    pen.path(shine > lean ? `M${x} ${y}h${shine}l${-lean} ${p.h}h${lean - shine}z` : `M${x} ${y}h${shine}L${x} ${y + 2 * shine}z`, { fill: '#ffffff', opacity: metal ? 0.07 : 0.035 });
  },
  solids: (p) => {
    const [l, t, r, b] = p.frame ?? [1.5, 1.5, 1.5, 1.5];
    const z = p.height ?? 2;
    if (p.round)
      return [
        { body: 'cylinder', at: [0, 0], r: p.w / 2 + l, z: [0, z], material: 'plastic-black' },
        { body: 'cylinder', at: [0, 0], r: p.w / 2, z: [z, z + 0.05], material: 'screen' },
      ];
    return [
      { body: 'box', at: [(r - l) / 2, (b - t) / 2], size: [p.w + l + r, p.h + t + b], z: [0, z], material: 'plastic-black' },
      { body: 'box', at: [0, 0], size: [p.w, p.h], z: [z, z + 0.05], material: 'screen' },
    ];
  },
  screen: (p) => ({ at: [0, 0], size: [p.w, p.h], pixels: p.pixels, ...(p.round && { round: true }), ...(p.colors && { colors: p.colors }) }),
});

/** The white arm on a servo, pointing up at 0 degrees. */
const arm = (pen: Pen, length: number): void => {
  pen.shadow(-1.6, -length, 3.2, length + 3, 1.6, 4);
  pen.path(`M-2.6 0L-1.5 ${0.6 - length}A1.5 1.5 0 0 1 1.5 ${0.6 - length}L2.6 0A2.6 2.6 0 0 1 -2.6 0z`, { fill: { linear: [-2.6, 0, 2.6, 0], stops: [[0, '#ffffff'], [1, '#c9cdd1']] }, stroke: '#8f959b', width: 0.14 });
  for (let i = 0; i < Math.floor((length - 4) / 2); i++) pen.circle(0, -5 - i * 2, 0.42, { fill: '#6d7379' });
  pen.circle(0, 0, 1.2, { fill: '#d5d9dd', stroke: '#70767c', width: 0.2 });
};

/** Small hobby servo from above, output shaft near the top. `angle` 0..180: 0 is to the right, as with the real ones. */
export const servo = define<{ w: number; h: number; tone?: string; angle?: number; label?: string }>({
  size: (p) => [p.w, p.h + 9.6],
  draw: (pen, p) => {
    const t = p.tone ?? '#2f6fd0';
    pen.shadow(-p.w / 2, -p.h / 2, p.w, p.h, 0.4, 14);
    for (const s of [-1, 1]) {
      const y = s > 0 ? p.h / 2 : -p.h / 2 - 4.8;
      pen.block(-p.w / 2, y, p.w, 4.8, t, { r: 0.5 });
      pen.circle(0, y + 2.6, 1, { fill: '#0b0e10' });
    }
    pen.block(-p.w / 2, -p.h / 2, p.w, p.h, t, { r: 0.5, depth: 0.16 });
    if (p.label) pen.text(0, p.h * 0.26, p.label, { size: 2.4, color: '#ffffff', weight: 700, opacity: 0.85 });
    const sy = -p.h / 2 + p.w / 2;
    pen.circle(0, sy, p.w * 0.46, { fill: lighter(t, 0.12), stroke: darker(t, 0.35), width: 0.16 });
  },
  solids: (p) => [
    { body: 'box', at: [0, 0], size: [p.w, p.h], z: [0, 22.5], material: paint(p.tone ?? '#2f6fd0') },
    { body: 'box', at: [0, 0], size: [p.w, p.h + 9.6], z: [15.5, 18], material: paint(p.tone ?? '#2f6fd0') },
    { body: 'cylinder', at: [0, -p.h / 2 + p.w / 2], r: p.w * 0.46, z: [22.5, 26.5], material: paint(p.tone ?? '#2f6fd0') },
  ],
  turns: (p) => ({
    at: [0, -p.h / 2 + p.w / 2],
    start: 90 - (p.angle ?? 90),
    reach: 15,
    draw: (pen) => arm(pen, 14),
    solids: [{ body: 'box', at: [0, -6.5], size: [4, 16], z: [27, 28.6], material: 'plastic-white', radius: 1.8 }],
  }),
});

/**
 * The shaft of a motor from above. `arm`: a white arm of this length sits on it, otherwise a small red mark
 * shows how it turns. `flat`: how wide the shaft is where it is filed off. `cut`: how much is filed off one side only.
 * `cross`: a small wheel with four spokes. It stands for the end of a shaft that lies on its side, as seen from
 * its front, because from above nobody could see such a shaft turn. `blades`: a propeller with two blades that
 * reach this far from the middle.
 */
export const shaft = define<{ d: number; from?: number; height: number; tone?: string; flat?: number; cut?: number; arm?: number; cross?: true; blades?: number }>({
  size: (p) => [p.d, p.d],
  draw: () => undefined,
  turns: (p) => {
    const [r, tone, f] = [p.d / 2, p.tone ?? '#c3c9cd', (p.flat ?? p.d) / 2];
    return {
      at: [0, 0],
      start: 0,
      reach: Math.max(r, p.arm ?? 0, p.blades ?? 0) + 1,
      draw: (pen) => {
        const x = Math.sqrt(Math.max(0, r * r - f * f));
        const fill = { linear: [-r, -r, r, r] as [number, number, number, number], stops: [[0, lighter(tone, 0.3)], [0.5, tone], [1, darker(tone, 0.3)]] as [number, string][] };
        pen.shadow(-r, -r, p.d, p.d, r, 2);
        if (x > 0.05) pen.path(`M${-x} ${-f}H${x}A${r} ${r} 0 0 1 ${x} ${f}H${-x}A${r} ${r} 0 0 1 ${-x} ${-f}z`, { fill, stroke: darker(tone, 0.5), width: 0.12 });
        else pen.circle(0, 0, r, { fill, stroke: darker(tone, 0.5), width: 0.12 });
        if (p.cut) {
          const [cx, cy] = [r - p.cut, Math.sqrt(r * r - (r - p.cut) ** 2)];
          pen.path(`M${cx} ${-cy}A${r} ${r} 0 0 1 ${cx} ${cy}z`, { fill: darker(tone, 0.45) });
        }
        if (p.cross) {
          pen.circle(0, 0, r * 0.8, { fill: darker(tone, 0.35) });
          for (const [x, y] of [[r * 0.8, 0], [0, r * 0.8]] as const) pen.line([[-x, -y], [x, y]], tone, r * 0.26);
        }
        if (p.blades) {
          const [far, wide] = [p.blades, p.blades * 0.14];
          for (const way of [1, -1]) {
            pen.path(`M${way * r * 0.5} 0C${way * far * 0.3} ${way * -wide * 1.3} ${way * far * 0.7} ${way * -wide * 1.1} ${way * far} ${way * -wide * 0.45}Q${way * far * 1.02} ${way * wide * 0.2} ${way * far * 0.94} ${way * wide * 0.35}C${way * far * 0.6} ${way * wide * 0.5} ${way * far * 0.3} ${way * wide * 0.45} ${way * r * 0.5} 0z`, { fill: { linear: [0, -wide, 0, wide], stops: [[0, lighter(tone, 0.25)], [1, darker(tone, 0.12)]] }, stroke: darker(tone, 0.4), width: 0.18 });
            // One tip has a color, so that the eye can see it turn.
            if (way > 0) pen.path(`M${far * 0.86} ${-wide * 0.78}Q${far * 0.95} ${-wide * 0.62} ${far} ${-wide * 0.45}Q${far * 1.02} ${wide * 0.2} ${far * 0.94} ${wide * 0.35}L${far * 0.86} ${wide * 0.4}z`, { fill: '#e0352b' });
          }
          pen.circle(0, 0, r, { fill, stroke: darker(tone, 0.5), width: 0.12 });
        }
        if (p.arm) arm(pen, p.arm);
        else if (!p.blades) pen.line([[0, -r * 0.86], [0, 0]], '#e0352b', Math.max(0.35, r * 0.26));
      },
      solids: [
        { body: 'cylinder', at: [0, 0], r, z: [p.from ?? 0, p.height], material: 'metal' },
        ...(p.blades ? [1, -1].map((way) => ({ body: 'box' as const, at: [(way * p.blades!) / 2, 0] as [number, number], size: [p.blades!, p.blades! * 0.18] as [number, number], z: [p.height - 1.6, p.height - 0.6] as [number, number], material: (way > 0 ? '#e0352b' : 'plastic-white') as '#e0352b', radius: p.blades! * 0.08 })) : p.arm ? [{ body: 'box' as const, at: [0, 1 - p.arm / 2] as [number, number], size: [4, p.arm + 2] as [number, number], z: [p.height, p.height + 1.6] as [number, number], material: 'plastic-white' as const, radius: 1.8 }] : [{ body: 'box' as const, at: [0, -r * 0.45] as [number, number], size: [Math.max(0.5, r * 0.3), r * 0.9] as [number, number], z: [p.height, p.height + 0.3] as [number, number], material: '#e0352b' as const }]),
      ],
    };
  },
});

/** Small DC motor lying on its side, shaft towards -y. */
export const motor = define<{ d: number; length: number; shaft?: number }>({
  size: (p) => [p.d, p.length + 2 * (p.shaft ?? 9)],
  draw: (pen, p) => {
    const w = p.d;
    const h = p.length;
    pen.shadow(-w / 2, -h / 2, w, h, 1, 12);
    pen.block(-1, -h / 2 - (p.shaft ?? 9), 2, p.shaft ?? 9, '#c8ccd1', { depth: 0.4 });
    pen.block(-3, -h / 2 - 1.6, 6, 1.8, '#a9afb5', { r: 0.4, depth: 0.3 });
    pen.rect(-w / 2, -h / 2, w, h, { r: 1.2, fill: { linear: [-w / 2, 0, w / 2, 0], stops: [[0, '#7d838a'], [0.22, '#e9ecee'], [0.5, '#b9bec4'], [1, '#696f76']] }, stroke: '#5a6067', width: 0.16 });
    pen.rect(-w / 2, h / 2 - 4.4, w, 4.4, { r: 1, fill: '#e8e6df', stroke: '#a7a59d', width: 0.14 });
  },
  solids: (p) => {
    const z = p.d / 2;
    return [
      { body: 'rod', from: [0, -p.length / 2, z], to: [0, p.length / 2 - 4.4, z], r: z, material: 'metal' },
      { body: 'rod', from: [0, p.length / 2 - 4.4, z], to: [0, p.length / 2, z], r: z * 0.98, material: 'plastic-white' },
      { body: 'rod', from: [0, -p.length / 2 - (p.shaft ?? 9), z], to: [0, -p.length / 2, z], r: 1, material: 'steel' },
    ];
  },
});

/** Screw terminal, wires enter from the bottom (+y). */
export const terminal = define<{ ways: number; pitch?: number; tone?: string }>({
  size: (p) => [p.ways * (p.pitch ?? 5.08), 7.8],
  draw: (pen, p) => {
    const t = p.pitch ?? 5.08;
    const w = p.ways * t;
    pen.shadow(-w / 2, -3.9, w, 7.8, 0.3, 9);
    pen.block(-w / 2, -3.9, w, 7.8, p.tone ?? '#2f62c4', { r: 0.3, depth: 0.16 });
    for (let i = 0; i < p.ways; i++) {
      const x = (i - (p.ways - 1) / 2) * t;
      pen.circle(x, -0.8, t * 0.34, { fill: { linear: [x - 1.6, -2.4, x + 1.6, 0.8], stops: [[0, '#e6e9ec'], [1, '#878d94']] }, stroke: '#555b61', width: 0.14 });
      pen.line([[x - t * 0.22, -1.5], [x + t * 0.22, -0.1]], '#4b5157', 0.5);
      pen.rect(x - t * 0.32, 2.2, t * 0.64, 1.3, { r: 0.15, fill: '#0a0c0e' });
    }
  },
  solids: (p) => [{ body: 'box', at: [0, 0], size: [p.ways * (p.pitch ?? 5.08), 7.8], z: [0, 9.5], material: paint(p.tone ?? '#2f62c4') }],
});

/** Plain body with rounded corners and printed lines: relay, module, holder. With `light` all of it shines, in the colour `shines`. */
export const block = define<{ w: number; h: number; tone: string; r?: number; text?: string[]; textColor?: string; textSize?: number; height?: number; material?: Stuff; light?: LightSignal; shines?: LedColor }>({
  size: (p) => [p.w, p.h],
  draw: (pen, p) => {
    pen.shadow(-p.w / 2, -p.h / 2, p.w, p.h, p.r ?? 0.3, p.height ?? 4);
    pen.block(-p.w / 2, -p.h / 2, p.w, p.h, p.tone, { r: p.r ?? 0.3, depth: 0.14 });
    const lines = p.text ?? [];
    const size = p.textSize ?? Math.min((p.w * 1.4) / Math.max(1, ...lines.map((s) => s.length)), (p.h * 0.6) / Math.max(1, lines.length), 3);
    lines.forEach((s, i) => pen.text(0, (i - (lines.length - 1) / 2) * size * 1.25, s, { size, color: p.textColor ?? '#ffffff', weight: 600, opacity: 0.9 }));
  },
  solids: (p) => [{ body: 'box', at: [0, 0], size: [p.w, p.h], z: [0, p.height ?? 4], material: stuff(p), radius: p.r ?? 0.3 }],
  lights: (p) => {
    if (!p.light) return [];
    // A line from end to end with round ends, as wide as the narrow side.
    const r = Math.min(p.w, p.h) / 2;
    const [x, y] = [p.w / 2 - r, p.h / 2 - r];
    return [{ at: [-x, -y], to: [x, y], r, color: LED_COLORS[p.shines ?? 'white'], signal: p.light }];
  },
});

/** Round body that lies up and down the drawing: the housing of a motor, a shaft, a spring ring. `z`: height of its axis above the ground, `d / 2` when it lies there. */
export const barrel = define<{ d: number; length: number; tone: string; z?: number; material?: Stuff }>({
  size: (p) => [p.d, p.length],
  draw: (pen, p) => {
    const [r, h] = [p.d / 2, p.length / 2];
    pen.shadow(-r, -h, p.d, p.length, 0.2, (p.z ?? r) + r);
    // The light falls from the left above, as on all other bodies.
    const stops: [number, string][] = [[0, darker(p.tone, 0.5)], [0.1, darker(p.tone, 0.24)], [0.3, lighter(p.tone, 0.08)], [0.42, lighter(p.tone, 0.3)], [0.56, lighter(p.tone, 0.04)], [0.84, darker(p.tone, 0.26)], [1, darker(p.tone, 0.54)]];
    pen.rect(-r, -h, p.d, p.length, { r: Math.min(0.2, h * 0.4), fill: { linear: [-r, 0, r, 0], stops }, stroke: darker(p.tone, 0.6), width: 0.08 });
  },
  solids: (p) => [{ body: 'rod', from: [0, -p.length / 2, p.z ?? p.d / 2], to: [0, p.length / 2, p.z ?? p.d / 2], r: p.d / 2, material: stuff(p) }],
});

export const disc = define<{ d: number; tone: string; height?: number; material?: Stuff }>({
  size: (p) => [p.d, p.d],
  draw: (pen, p) => {
    const r = p.d / 2;
    pen.shadow(-r, -r, p.d, p.d, r, p.height ?? 2);
    pen.circle(0, 0, r, { fill: { linear: [-r, -r, r, r], stops: [[0, lighter(p.tone, 0.3)], [0.5, p.tone], [1, darker(p.tone, 0.3)]] }, stroke: darker(p.tone, 0.5), width: 0.14 });
  },
  solids: (p) => [{ body: 'cylinder', at: [0, 0], r: p.d / 2, z: [0, p.height ?? 2], material: stuff(p) }],
});

/** Light sensitive resistor from above. */
export const ldr = define<{ d?: number }>({
  size: (p) => [p.d ?? 5, (p.d ?? 5) * 0.86],
  draw: (pen, p) => {
    const w = p.d ?? 5;
    const h = w * 0.86;
    pen.shadow(-w / 2, -h / 2, w, h, h / 2, 2);
    pen.block(-w / 2, -h / 2, w, h, '#e3c9a0', { r: h * 0.45, depth: 0.12 });
    const line: [number, number][] = [];
    for (let i = 0; i <= 6; i++) {
      const y = -h * 0.32 + (i * h * 0.64) / 6;
      line.push(...((i % 2 ? [[w * 0.3, y], [-w * 0.3, y]] : [[-w * 0.3, y], [w * 0.3, y]]) as [number, number][]));
    }
    pen.line(line, '#b2452f', w * 0.05);
  },
  solids: (p) => {
    const w = p.d ?? 5;
    const h = w * 0.86;
    return [{ body: 'box', at: [0, 0], size: [w, h], z: [1.5, 3.6], radius: h * 0.45, material: 'ceramic' }];
  },
});

/** Solderless breadboard body. The contacts come from the pin list. `trench`: how long the gutter is when it does not reach the ends. */
export const breadboard = define<{ w: number; h: number; gutter: number; trench?: number; tall?: number; rails: { y: number; plus: boolean }[]; from: number; to: number; /** Millimetres that the printed lines leave out in the middle, where the power lines are cut. */ cut?: number }>({
  size: (p) => [p.w, p.h],
  draw: (pen, p) => {
    pen.shadow(-p.w / 2, -p.h / 2, p.w, p.h, 1, 8);
    pen.block(-p.w / 2, -p.h / 2, p.w, p.h, '#eceae4', { r: 1, depth: 0.05 });
    const trench = p.trench ?? p.w - 1.2;
    pen.rect(-trench / 2, p.gutter - 1.5, trench, 3, { r: 0.3, fill: { linear: [0, p.gutter - 1.5, 0, p.gutter + 1.5], stops: [[0, '#bdbab2'], [0.3, '#d6d3cb'], [1, '#e8e6df']] } });
    for (const r of p.rails) {
      const middle = (p.from + p.to) / 2;
      for (const [from, to] of p.cut ? [[p.from, middle - p.cut / 2], [middle + p.cut / 2, p.to]] : [[p.from, p.to]]) pen.line([[from!, r.y], [to!, r.y]], r.plus ? '#d8402f' : '#2d63c8', 0.35, 0.85);
      pen.text(p.from - 2.2, r.y, r.plus ? '+' : '−', { size: 2.6, color: r.plus ? '#d8402f' : '#2d63c8', weight: 700 });
      pen.text(p.to + 2.2, r.y, r.plus ? '+' : '−', { size: 2.6, color: r.plus ? '#d8402f' : '#2d63c8', weight: 700 });
    }
  },
  solids: (p) => [{ body: 'box', at: [0, 0], size: [p.w, p.h], z: [0, p.tall ?? 8.5], material: 'plastic-white', radius: 0.8 }],
});

/** Cylindrical cell lying left to right, plus pole at the right. */
export const cell = define<{ length: number; d: number; tone?: string; text?: string }>({
  size: (p) => [p.length, p.d],
  draw: (pen, p) => {
    const t = p.tone ?? '#2f3338';
    const w = p.length;
    const h = p.d;
    pen.shadow(-w / 2, -h / 2, w, h, 1, 10);
    pen.block(w / 2 - 1.4, -h * 0.18, 1.4, h * 0.36, '#c8ccd1', { r: 0.2, depth: 0.3 });
    pen.rect(-w / 2, -h / 2, w - 1.4, h, { r: 0.8, fill: { linear: [0, -h / 2, 0, h / 2], stops: [[0, darker(t, 0.1)], [0.25, lighter(t, 0.35)], [0.55, t], [1, darker(t, 0.45)]] }, stroke: darker(t, 0.6), width: 0.14 });
    pen.rect(w / 2 - 12, -h / 2, 10.6, h, { r: 0.8, fill: { linear: [0, -h / 2, 0, h / 2], stops: [[0, '#8f5c20'], [0.25, '#f0c078'], [0.55, '#cf8f3c'], [1, '#6f4413']] } });
    if (p.text) pen.text(-w * 0.12, 0, p.text, { size: h * 0.3, color: '#ffffff', weight: 700, opacity: 0.9 });
  },
  solids: (p) => [
    { body: 'rod', from: [-p.length / 2, 0, p.d / 2], to: [p.length / 2 - 12, 0, p.d / 2], r: p.d / 2, material: paint(p.tone ?? '#2f3338') },
    { body: 'rod', from: [p.length / 2 - 12, 0, p.d / 2], to: [p.length / 2 - 1.4, 0, p.d / 2], r: p.d / 2, material: paint('#cf8f3c') },
    { body: 'rod', from: [p.length / 2 - 1.4, 0, p.d / 2], to: [p.length / 2, 0, p.d / 2], r: p.d * 0.18, material: 'metal' },
  ],
});

/** Wires that are soldered together, in a ring of heat shrink. */
export const solderJoint = define<Record<string, never>>({
  size: () => [5.4, 5.4],
  draw: (pen) => {
    pen.shadow(-2.5, -2.5, 5, 5, 2.5, 1.5);
    pen.circle(0, 0, 2.5, { fill: { radial: [-0.6, -0.8, 3.4], stops: [[0, '#4a5258'], [1, '#1d2226']] }, stroke: '#0d1113', width: 0.12 });
    pen.circle(0, 0, 1.55, { fill: { radial: [-0.5, -0.6, 2.3], stops: [[0, '#f3f5f6'], [0.55, '#b9bfc4'], [1, '#7a8187']] }, stroke: '#5d646a', width: 0.1 });
    pen.path('M-0.9 -0.35A0.95 0.95 0 0 1 -0.1 -0.95', { stroke: '#ffffff', width: 0.2, opacity: 0.8, round: true });
  },
  solids: () => [
    { body: 'cylinder', at: [0, 0], r: 2.5, z: [0, 1.6], material: paint('#2a3034') },
    { body: 'dome', at: [0, 0], r: 1.55, z: 1.6, material: 'metal' },
  ],
});

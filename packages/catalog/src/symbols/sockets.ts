/** Sockets and other bigger things on a board. The opening of a socket points towards the bottom (+y); turn it with "rot". */
import { darker, lighter, paint, type Pen, type Solid } from '../pen.ts';
import { define } from './define.ts';

const STEEL = '#c4c9ce';
const DARK = '#14171a';

/** Spring tongues cut into a metal shell, seen from above. */
const springs = (pen: Pen, xs: number[], y: number, w: number, h: number) => {
  for (const x of xs) pen.path(`M${x - w / 2} ${y}v${h}h${w}v${-h}`, { stroke: '#5f656c', width: 0.24, round: true });
};
/** Rolled front edge of a metal shell. */
const lip = (pen: Pen, w: number, h: number) => pen.rect(-w / 2 - 0.15, h / 2 - 0.6, w + 0.3, 0.6, { r: 0.2, fill: '#dfe3e6', stroke: '#8a9097', width: 0.08 });

const PORTS = {
  /** One USB-A socket. */
  'usb-a': { levels: 1, open: [0.86, 0.68] },
  /** Two USB-A sockets on top of each other. */
  'usb-a2': { levels: 2, open: [0.86, 0.68] },
  hdmi: { levels: 1, open: [0.86, 0.62] },
  ethernet: { levels: 1, open: [0.72, 0.62] },
  /** Round 3.5 mm socket; its nose sticks out at the front. */
  audio: { levels: 1, open: [0, 0] },
  /** Flat metal holder for a memory card. */
  card: { levels: 1, open: [0.82, 0.5] },
} as const;

/** Socket at the edge of a board. Take width, depth and height from the drawing of the board or the socket. */
export const port = define<{ type: keyof typeof PORTS; w: number; h: number; height: number; /** Colour of the plastic inside, for example blue for USB 3. */ inside?: string }>({
  size: (p) => [p.w, p.h],
  draw: (pen, p) => {
    const [x, y] = [-p.w / 2, -p.h / 2];
    pen.shadow(x, y, p.w, p.h, 0.4, p.height);
    if (p.type === 'audio') {
      const nose = Math.min(2.5, p.h * 0.2);
      pen.block(x, y, p.w, p.h - nose, '#1f2225', { r: 0.4, depth: 0.16 });
      pen.block(-p.w * 0.38, p.h / 2 - nose, p.w * 0.76, nose, '#2b2f33', { r: 0.2, depth: 0.2 });
      pen.rect(x + p.w * 0.16, y + p.h * 0.12, p.w * 0.68, p.h * 0.5, { r: 0.4, stroke: '#3b4046', width: 0.14 });
      return;
    }
    pen.block(x, y, p.w, p.h, STEEL, { r: 0.3, depth: 0.2 });
    if (p.type === 'ethernet') {
      for (const s of [-1, 1]) pen.rect(s * p.w * 0.36 - p.w * 0.07, y + p.h * 0.32, p.w * 0.14, p.h * 0.3, { r: 0.3, stroke: '#7f858b', width: 0.2 });
      pen.rect(-p.w * 0.2, y + p.h * 0.1, p.w * 0.4, p.h * 0.62, { r: 0.4, stroke: '#a4aab0', width: 0.16 });
    } else if (p.type === 'card') {
      pen.rect(x + p.w * 0.1, y + p.h * 0.2, p.w * 0.8, p.h * 0.12, { r: 0.2, fill: '#7b8187', opacity: 0.7 });
      springs(pen, [-p.w * 0.28, 0, p.w * 0.28], p.h * 0.05, p.w * 0.14, p.h * 0.2);
    } else springs(pen, [-p.w * 0.24, p.w * 0.24], p.h * 0.02, p.w * 0.16, p.h * 0.26);
    if (p.type !== 'card') lip(pen, p.w, p.h);
  },
  solids: (p) => {
    if (p.type === 'audio') {
      const nose = Math.min(2.5, p.h * 0.2);
      const mid = p.height / 2;
      return [
        { body: 'box', at: [0, -nose / 2], size: [p.w, p.h - nose], z: [0, p.height], material: 'plastic-black', radius: 0.3 },
        { body: 'rod', from: [0, p.h / 2 - nose, mid], to: [0, p.h / 2, mid], r: p.w * 0.38, material: 'plastic-black' },
        { body: 'rod', from: [0, p.h / 2 - 0.05, mid], to: [0, p.h / 2 + 0.05, mid], r: 1.75, material: 'metal' },
      ];
    }
    const { levels, open } = PORTS[p.type];
    const list: Solid[] = [{ body: 'box', at: [0, 0], size: [p.w, p.h], z: [0, p.height], material: 'metal', radius: 0.3 }];
    const step = p.height / levels;
    for (let i = 0; i < levels; i++) {
      const mid = step * (i + 0.5);
      const [ow, oh] = [p.w * open[0], step * open[1]];
      list.push({ body: 'box', at: [0, p.h / 2], size: [ow, 0.12], z: [mid - oh / 2, mid + oh / 2], material: 'plastic-black' });
      if (p.type !== 'card') list.push({ body: 'box', at: [0, p.h / 2], size: [ow * 0.84, 0.2], z: [mid - oh * (p.type === 'hdmi' ? 0.08 : -0.08), mid + oh * (p.type === 'hdmi' ? 0.12 : 0.3)], material: paint(p.inside ?? '#2a2e32') });
    }
    if (p.type === 'ethernet')
      for (const [s, c] of [[-1, 'led-green'], [1, 'led-yellow']] as const) list.push({ body: 'box', at: [s * p.w * 0.32, p.h / 2], size: [p.w * 0.16, 0.2], z: [p.height * 0.8, p.height * 0.92], material: c });
    return list;
  },
});

/** Connector for a flat cable: contacts at the back, the clamp at the front (+y). */
export const flatSocket = define<{ w: number; h: number; ways: number; height?: number; tone?: string; clamp?: string }>({
  size: (p) => [p.w, p.h],
  draw: (pen, p) => {
    const [x, y] = [-p.w / 2, -p.h / 2];
    pen.shadow(x, y, p.w, p.h, 0.2, p.height ?? 2);
    pen.block(x, y, p.w, p.h * 0.64, p.tone ?? '#e6e3d8', { r: 0.15, depth: 0.12 });
    pen.block(x - p.w * 0.015, y + p.h * 0.62, p.w * 1.03, p.h * 0.38, p.clamp ?? '#2b2f33', { r: 0.2, depth: 0.16 });
    const room = p.w * 0.84;
    const t = room / p.ways;
    for (let i = 0; i < p.ways; i++) pen.rect(-room / 2 + (i + 0.5) * t - t * 0.22, y + p.h * 0.06, t * 0.44, p.h * 0.34, { fill: '#c0923a' });
  },
  solids: (p) => {
    const z = p.height ?? 2;
    return [
      { body: 'box', at: [0, -p.h * 0.18], size: [p.w, p.h * 0.64], z: [0, z], material: paint(p.tone ?? '#e6e3d8') },
      { body: 'box', at: [0, p.h * 0.31], size: [p.w * 1.03, p.h * 0.38], z: [z * 0.2, z * 0.9], material: paint(p.clamp ?? '#2b2f33') },
    ];
  },
});

/** Tiny round antenna socket (U.FL, IPEX). */
export const antennaSocket = define<{ size?: number }>({
  size: (p) => [p.size ?? 2.6, p.size ?? 2.6],
  draw: (pen, p) => {
    const s = p.size ?? 2.6;
    pen.shadow(-s / 2, -s / 2, s, s, 0.2, 1.2);
    pen.block(-s / 2, -s / 2, s, s, '#e9e2cf', { r: 0.2, depth: 0.08 });
    pen.circle(0, 0, s * 0.4, { fill: { radial: [-s * 0.1, -s * 0.12, s * 0.5], stops: [[0, '#f0cf7a'], [1, '#a77c25']] }, stroke: '#6d5218', width: 0.08 });
    pen.circle(0, 0, s * 0.26, { fill: '#efe9da' });
    pen.circle(0, 0, s * 0.09, { fill: '#d9ae49' });
  },
  solids: (p) => {
    const s = p.size ?? 2.6;
    return [
      { body: 'box', at: [0, 0], size: [s, s], z: [0, 0.4], material: 'plastic-white' },
      { body: 'cylinder', at: [0, 0], r: s * 0.4, z: [0.4, 1.2], material: 'gold' },
    ];
  },
});

/** Camera: a square holder with a round lens. */
export const camera = define<{ w: number; h: number; lens: number; height: number }>({
  size: (p) => [p.w, p.h],
  draw: (pen, p) => {
    const r = p.lens / 2;
    pen.shadow(-p.w / 2, -p.h / 2, p.w, p.h, 0.3, p.height);
    pen.block(-p.w / 2, -p.h / 2, p.w, p.h, '#202327', { r: 0.4, depth: 0.12 });
    pen.circle(0, 0, r, { fill: { radial: [-r * 0.3, -r * 0.3, r * 1.4], stops: [[0, '#4a5057'], [1, '#101215']] }, stroke: '#050607', width: 0.12 });
    for (const [k, c] of [[0.74, '#15181b'], [0.5, '#0a0c10']] as const) pen.circle(0, 0, r * k, { fill: c, stroke: '#33393f', width: 0.08 });
    pen.circle(0, 0, r * 0.36, { fill: { radial: [-r * 0.12, -r * 0.14, r * 0.5], stops: [[0, '#5b7fb8'], [0.5, '#22305a'], [1, '#0a0d18']] } });
    pen.circle(-r * 0.13, -r * 0.15, r * 0.08, { fill: '#ffffff', opacity: 0.75 });
  },
  solids: (p) => [
    { body: 'box', at: [0, 0], size: [p.w, p.h], z: [0, p.height * 0.6], material: 'plastic-black', radius: 0.3 },
    { body: 'cylinder', at: [0, 0], r: p.lens / 2, z: [p.height * 0.6, p.height], material: 'plastic-black' },
    { body: 'cylinder', at: [0, 0], r: p.lens * 0.24, z: [p.height - 0.02, p.height + 0.03], material: 'glass' },
  ],
});

/** Push button that is pressed from the side of the board; the knob points towards the bottom (+y). */
export const sideButton = define<{ w: number; h: number; height?: number; capColor?: string }>({
  size: (p) => [p.w, p.h],
  draw: (pen, p) => {
    const body = p.h * 0.72;
    pen.shadow(-p.w / 2, -p.h / 2, p.w, body, 0.2, p.height ?? 1.8);
    pen.block(-p.w * 0.28, -p.h / 2 + body - 0.1, p.w * 0.56, p.h - body + 0.1, p.capColor ?? '#e9e6dc', { r: 0.12, depth: 0.12 });
    pen.block(-p.w / 2, -p.h / 2, p.w, body, STEEL, { r: 0.2, depth: 0.18 });
  },
  solids: (p) => {
    const z = p.height ?? 1.8;
    return [
      { body: 'box', at: [0, -p.h * 0.14], size: [p.w, p.h * 0.72], z: [0, z], material: 'metal' },
      { body: 'box', at: [0, p.h * 0.36], size: [p.w * 0.56, p.h * 0.28], z: [z * 0.25, z * 0.8], material: paint(p.capColor ?? '#e9e6dc') },
    ];
  },
});

/** Copper track of an antenna on the board itself, folded to and fro from left to right. */
export const antennaTrack = define<{ w: number; h: number; turns?: number; width?: number; color?: string }>({
  size: (p) => [p.w, p.h],
  draw: (pen, p) => {
    const turns = p.turns ?? 4;
    const step = p.w / (turns * 2);
    const points: [number, number][] = [[-p.w / 2, p.h / 2], [-p.w / 2, -p.h / 2]];
    for (let i = 1; i <= turns * 2; i++) {
      const [px, py] = points.at(-1)!;
      points.push([px + step, py], [px + step, -py]);
    }
    pen.line(points.slice(0, -1), p.color ?? '#c9a24a', p.width ?? 0.5);
  },
});

/** Metal lid over a chip, as on small computers. */
export const lidChip = define<{ w: number; h: number; lid: [w: number, h: number]; text?: string[]; height?: number }>({
  size: (p) => [p.w, p.h],
  draw: (pen, p) => {
    pen.shadow(-p.w / 2, -p.h / 2, p.w, p.h, 0.3, p.height ?? 2.4);
    pen.block(-p.w / 2, -p.h / 2, p.w, p.h, '#2f6b4a', { r: 0.2, depth: 0.08 });
    const [w, h] = p.lid;
    pen.block(-w / 2, -h / 2, w, h, '#b9bec3', { r: 1.2, depth: 0.16 });
    pen.rect(-w / 2 + 0.5, -h / 2 + 0.5, w - 1, h - 1, { r: 0.9, stroke: lighter('#b9bec3', 0.4), width: 0.12, opacity: 0.8 });
    const lines = p.text ?? [];
    const size = Math.min((w * 1.35) / Math.max(1, ...lines.map((s) => s.length)), 1.7);
    lines.forEach((s, i) => pen.text(0, (i - (lines.length - 1) / 2) * size * 1.35, s, { size, color: darker('#b9bec3', 0.6), weight: 600 }));
  },
  solids: (p) => {
    const z = p.height ?? 2.4;
    return [
      { body: 'box', at: [0, 0], size: [p.w, p.h], z: [0, z * 0.45], material: '#2f6b4a' },
      { body: 'box', at: [0, 0], size: p.lid, z: [z * 0.45, z], material: 'steel', radius: 0.8 },
    ];
  },
});

/**
 * Lights in rows and columns that stand directly on a board, all dark until a program lights them. `lit`: their colour
 * then, on boards where something in `aboard` lights them. It calls them "row,column", counted from the top left.
 */
export const lightField = define<{ cols: number; rows: number; pitch: [number, number]; led: [w: number, h: number]; turn?: number; off?: string; lit?: string }>({
  size: (p) => [(p.cols - 1) * p.pitch[0] + Math.max(...p.led), (p.rows - 1) * p.pitch[1] + Math.max(...p.led)],
  draw: (pen, p) => {
    const off = p.off ?? '#6b3430';
    for (let c = 0; c < p.cols; c++)
      for (let r = 0; r < p.rows; r++) {
        const [w, h] = p.led;
        const long = w >= h;
        pen.group([(c - (p.cols - 1) / 2) * p.pitch[0], (r - (p.rows - 1) / 2) * p.pitch[1]], p.turn ?? 0, (g) => {
          g.rect(-w / 2, -h / 2, w, h, { r: 0.08, fill: '#d8dadb', stroke: DARK, width: 0.06 });
          const [a, b] = long ? [w * 0.52, h - 0.1] : [w - 0.1, h * 0.52];
          g.rect(-a / 2, -b / 2, a, b, { r: 0.06, fill: off });
        });
      }
  },
  lights: (p) =>
    p.lit === undefined
      ? []
      : Array.from({ length: p.rows * p.cols }, (_, i) => {
          const [r, c] = [Math.floor(i / p.cols), i % p.cols];
          return { at: [(c - (p.cols - 1) / 2) * p.pitch[0], (r - (p.rows - 1) / 2) * p.pitch[1]] as [number, number], r: Math.max(...p.led) * 0.55, color: p.lit!, signal: `light:${r},${c}` as const };
        }),
});

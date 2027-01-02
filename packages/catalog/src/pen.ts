/**
 * A drawing is a list of simple operations in millimetres. The same list becomes SVG text
 * (thumbnails, tests) or canvas calls (textures on the desk), so there is one drawing code.
 */

export type Stop = [offset: number, color: string];

export type Paint =
  | string
  | { linear: [x0: number, y0: number, x1: number, y1: number]; stops: Stop[] }
  | { radial: [cx: number, cy: number, r: number]; stops: Stop[] };

export interface PathOp {
  op: 'path';
  d: string;
  fill?: Paint;
  stroke?: string;
  width?: number;
  opacity?: number;
  round?: boolean;
}

export interface TextOp {
  op: 'text';
  x: number;
  y: number;
  text: string;
  /** Cap height is about 0.7 of this. */
  size: number;
  color: string;
  align: 'left' | 'center' | 'right';
  weight: number;
  mono: boolean;
  rot: number;
  opacity: number;
}

export interface GroupOp {
  op: 'group';
  at: [number, number];
  rot: number;
  ops: Op[];
}

/** A picture of its own, as a data address. */
export interface PictureOp {
  op: 'picture';
  x: number;
  y: number;
  w: number;
  h: number;
  href: string;
}

export type Op = PathOp | TextOp | GroupOp | PictureOp;

/** Materials of the 3D body. */
export type Material =
  | 'pcb-black'
  | 'pcb-blue'
  | 'pcb-green'
  | 'pcb-red'
  | 'pcb-white'
  | 'pcb-purple'
  | 'pcb-teal'
  | 'pcb-tan'
  | 'plastic-black'
  | 'plastic-white'
  | 'plastic-blue'
  | 'plastic-green'
  | 'plastic-red'
  | 'plastic-yellow'
  | 'chip'
  | 'metal'
  | 'steel'
  | 'gold'
  | 'copper'
  | 'ceramic'
  | 'glass'
  | 'screen'
  | 'led-red'
  | 'led-green'
  | 'led-blue'
  | 'led-yellow'
  | 'led-white'
  /** Plastic or paint of this colour. */
  | `#${string}`;

export type Solid =
  | { body: 'box'; at: [number, number]; size: [number, number]; z: [from: number, to: number]; material: Material; radius?: number }
  | { body: 'cylinder'; at: [number, number]; r: number; z: [from: number, to: number]; material: Material }
  /** Lying cylinder. */
  | { body: 'rod'; from: [number, number, number]; to: [number, number, number]; r: number; material: Material }
  | { body: 'dome'; at: [number, number]; r: number; z: number; material: Material };

export const n = (v: number): string => String(Math.round(v * 1000) / 1000);

export function rectPath(x: number, y: number, w: number, h: number, r = 0): string {
  const q = Math.max(0, Math.min(r, w / 2, h / 2));
  if (q === 0) return `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}z`;
  const c = `a${n(q)} ${n(q)} 0 0 1`;
  return (
    `M${n(x + q)} ${n(y)}h${n(w - 2 * q)}${c} ${n(q)} ${n(q)}v${n(h - 2 * q)}${c} ${n(-q)} ${n(q)}` +
    `h${n(2 * q - w)}${c} ${n(-q)} ${n(-q)}v${n(2 * q - h)}${c} ${n(q)} ${n(-q)}z`
  );
}

export function circlePath(cx: number, cy: number, r: number): string {
  const c = `a${n(r)} ${n(r)} 0 1 0`;
  return `M${n(cx - r)} ${n(cy)}${c} ${n(2 * r)} 0${c} ${n(-2 * r)} 0z`;
}

/** Mixes two #rrggbb colours; t = 0 gives a, t = 1 gives b. */
export function mix(a: string, b: string, t: number): string {
  const part = (c: string, i: number) => parseInt(c.slice(1 + i * 2, 3 + i * 2), 16);
  return (
    '#' +
    [0, 1, 2]
      .map((i) =>
        Math.round(part(a, i) + (part(b, i) - part(a, i)) * t)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

/** A 3D body in the same colour as its drawing. */
export const paint = (color: string): Material => (color.startsWith('#') ? (color as `#${string}`) : 'plastic-black');

export const lighter = (c: string, t: number): string => mix(c, '#ffffff', t);
export const darker = (c: string, t: number): string => mix(c, '#000000', t);

interface PathStyle {
  fill?: Paint;
  stroke?: string;
  width?: number;
  opacity?: number;
  round?: boolean;
}

interface TextStyle {
  size: number;
  color?: string;
  align?: TextOp['align'];
  weight?: number;
  mono?: boolean;
  rot?: number;
  opacity?: number;
}

export class Pen {
  readonly ops: Op[] = [];

  path(d: string, style: PathStyle): this {
    this.ops.push({ op: 'path', d, ...style });
    return this;
  }

  rect(x: number, y: number, w: number, h: number, style: PathStyle & { r?: number }): this {
    const { r = 0, ...rest } = style;
    return this.path(rectPath(x, y, w, h, r), rest);
  }

  circle(cx: number, cy: number, r: number, style: PathStyle): this {
    return this.path(circlePath(cx, cy, r), style);
  }

  line(points: [number, number][], stroke: string, width: number, opacity = 1): this {
    const d = points.map(([x, y], i) => `${i ? 'L' : 'M'}${n(x)} ${n(y)}`).join('');
    return this.path(d, { stroke, width, opacity, round: true });
  }

  text(x: number, y: number, text: string, style: TextStyle): this {
    this.ops.push({
      op: 'text',
      x,
      y,
      text,
      size: style.size,
      color: style.color ?? '#ffffff',
      align: style.align ?? 'center',
      weight: style.weight ?? 600,
      mono: style.mono ?? false,
      rot: style.rot ?? 0,
      opacity: style.opacity ?? 1,
    });
    return this;
  }

  picture(x: number, y: number, w: number, h: number, href: string): this {
    this.ops.push({ op: 'picture', x, y, w, h, href });
    return this;
  }

  group(at: [number, number], rot: number, draw: (pen: Pen) => void): this {
    const inner = new Pen();
    draw(inner);
    this.ops.push({ op: 'group', at, rot, ops: inner.ops });
    return this;
  }

  /** Body with light from the top left: gradient, bright upper edge, dark outline. */
  block(x: number, y: number, w: number, h: number, color: string, style: { r?: number; depth?: number } = {}): this {
    const { r = 0, depth = 0.12 } = style;
    this.rect(x, y, w, h, {
      r,
      fill: {
        linear: [x, y, x + w * 0.25, y + h],
        stops: [
          [0, lighter(color, depth)],
          [0.5, color],
          [1, darker(color, depth)],
        ],
      },
      stroke: darker(color, 0.45),
      width: Math.min(0.14, Math.min(w, h) * 0.06),
    });
    const e = Math.min(0.12, Math.min(w, h) * 0.08);
    this.path(`M${n(x + Math.max(r, e))} ${n(y + e)}H${n(x + w - Math.max(r, e))}`, {
      stroke: lighter(color, 0.45),
      width: e,
      opacity: 0.55,
      round: true,
    });
    return this;
  }

  /** Soft contact shadow under a body, built from a few transparent layers. */
  shadow(x: number, y: number, w: number, h: number, r: number, height: number): this {
    const spread = Math.min(1.6, 0.25 + height * 0.16);
    for (const [t, a] of [
      [1, 0.1],
      [0.6, 0.13],
      [0.25, 0.18],
    ] as const) {
      const s = spread * t;
      this.rect(x - s * 0.5, y - s * 0.2, w + s * 1.2, h + s * 1.3, { r: r + s * 0.6, fill: '#000000', opacity: a });
    }
    return this;
  }
}

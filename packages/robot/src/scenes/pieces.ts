/** Millimetres: x to the right, y away from the viewer, z up. */
export type Vec = readonly [x: number, y: number, z: number];

/** Where the top of a part looks that is mounted somewhere. */
export type Facing = 'up' | 'down' | 'front' | 'back' | 'left' | 'right';

/** Where a part of the circuit sits in a place. `at` is its middle. */
export interface Mount {
  at: Vec;
  faces: Facing;
  /** The piece that carries it. */
  on?: string;
  /** Millimetres that a display may be wide. It is drawn that much smaller or larger. */
  wide?: number;
  /** Nothing of the part is seen here: it sits inside. */
  inside?: true;
}

/** A simple shape. Everything in a place is built from these. */
export interface Piece {
  /** Name by which it is moved, and by which others hang on it. */
  id?: string;
  on?: string;
  /** `none` only carries others. */
  shape: 'box' | 'tube' | 'ball' | 'cone' | 'ring' | 'none';
  /** Width, depth and height of the box around it. */
  size: Vec;
  /** The middle of its foot, or where it turns when it has an `off`. */
  at: Vec;
  /** From where it turns to the middle of its foot. */
  off?: Vec;
  /** Degrees to the left, seen from above. */
  turned?: number;
  /** Degrees that its top leans away from the viewer. */
  tilt?: number;
  /** Degrees that it leans to the right, seen from the viewer. */
  roll?: number;
  color: string;
  /** How much light goes through it, 0 to 1. */
  clear?: number;
  /** It lights up with the lamp that does this job. */
  lit?: string;
  /** Metal or glass: it shines. */
  smooth?: true;
  /** It takes the light of lamps and of the sky and has no shadow: ground, water, sky. */
  flat?: true;
}

/** What has changed about a piece. What is missing is as it was built. */
export interface Move {
  at?: Vec;
  turned?: number;
  tilt?: number;
  roll?: number;
  /** How many times its size it is, in each direction. */
  grow?: Vec;
  hidden?: boolean;
  color?: string;
  /** Light of its own, 0 to 1. */
  glow?: number;
}

type More = Partial<Omit<Piece, 'shape' | 'size' | 'at' | 'color'>>;

export const box = (at: Vec, size: Vec, color: string, more: More = {}): Piece => ({ shape: 'box', at, size, color, ...more });
export const tube = (at: Vec, across: number, tall: number, color: string, more: More = {}): Piece => ({ shape: 'tube', at, size: [across, across, tall], color, ...more });
export const ball = (at: Vec, across: number, color: string, more: More = {}): Piece => ({ shape: 'ball', at, size: [across, across, across], color, ...more });
export const cone = (at: Vec, across: number, tall: number, color: string, more: More = {}): Piece => ({ shape: 'cone', at, size: [across, across, tall], color, ...more });
export const group = (id: string, at: Vec, more: More = {}): Piece => ({ shape: 'none', id, at, size: [0, 0, 0], color: '', ...more });

/** The colors of the places. Few and calm, so that the parts of the circuit and their lights stand out. */
export const C = {
  grass: '#8fb573',
  earth: '#7a5a3f',
  road: '#5a6067',
  path: '#cfc8b8',
  paint: '#f2f0e8',
  wall: '#e9e3d6',
  cool: '#d5dfe4',
  brick: '#c07a5c',
  roof: '#a4523d',
  wood: '#c39a63',
  dark: '#3b4248',
  steel: '#aab4ba',
  white: '#f4f4f0',
  glass: '#bfe3ee',
  water: '#3f9fd0',
  leaf: '#4fa565',
  moss: '#3d7f4d',
  red: '#d9534a',
  blue: '#3f7fd0',
  yellow: '#e8b93f',
  orange: '#e58a3c',
  skin: '#e3b48f',
  cloth: '#5d7a99',
} as const;

export const tree = (x: number, y: number, size = 1): Piece[] => [tube([x, y, 0], 9 * size, 34 * size, C.earth), ball([x, y, 26 * size], 52 * size, C.leaf), ball([x + 12 * size, y - 8 * size, 46 * size], 36 * size, C.moss)];
/** A plate that everything stands on. */
export const ground = ([w, d]: Vec, color: string): Piece => box([w / 2, d / 2, -12], [w, d, 12], color, { flat: true });
/** A mark of white paint on a road. */
export const mark = (x: number, y: number, w: number, d: number, z = 1): Piece => box([x, y, z], [w, d, 0.6], C.paint, { flat: true });

/** What one sees through a window: the sky, from deep blue at night to bright. */
export function skyColor(lux: number, weather: string): string {
  const light = Math.max(0, Math.min(1, Math.log10(Math.max(1, lux)) / 5));
  const [dark, day] = [[22, 30, 58], weather === 'clear' ? [140, 200, 240] : [176, 188, 198]];
  return `#${dark.map((v, i) => Math.round(v + (day[i]! - v) * light ** 1.4).toString(16).padStart(2, '0')).join('')}`;
}

/** The pieces of somebody: everything hangs on one that carries the name. */
export function bodyOf(id: string, kind: FigureKind, color: string): Piece[] {
  const on = { on: id };
  const root = group(id, [0, 0, 0]);
  switch (kind) {
    case 'car':
      return [
        root,
        box([0, 0, 12], [150, 72, 26], color, on),
        box([-8, 0, 38], [84, 62, 22], C.glass, { ...on, smooth: true }),
        box([-8, 0, 59], [74, 58, 4], color, on),
        ...[-46, 46].flatMap((x) => [-34, 34].map((y) => tube([x, y, 13], 26, 10, C.dark, { ...on, tilt: 90, off: [0, 0, -5] }))),
        ...[-22, 22].map((y) => box([75, y, 24], [3, 12, 7], '#fff4cf', { ...on, smooth: true })),
        ...[-24, 24].map((y) => box([-75, y, 24], [3, 10, 6], C.red, { ...on, smooth: true })),
      ];
    case 'cat':
    case 'dog': {
      const big = kind === 'dog' ? 1.5 : 1;
      const at = (x: number, y: number, z: number): Vec => [x * big, y * big, z * big];
      return [
        root,
        box(at(0, 0, 14), at(44, 15, 16), color, on),
        ball(at(27, 0, 22), 19 * big, color, on),
        ...[-5, 5].map((y) => cone(at(26, y, 39), 7 * big, 8 * big, color, on)),
        ...[-16, 16].flatMap((x) => [-5, 5].map((y) => tube(at(x, y, 0), 5 * big, 15 * big, color, on))),
        tube(at(-22, 0, 26), 4 * big, 26 * big, color, { ...on, roll: -35 }),
      ];
    }
    case 'fish':
      return [root, { shape: 'ball', at: [0, 0, -7], size: [34, 9, 15], color, on: id }, cone([-16, 0, 0], 13, 16, color, { ...on, roll: -90 }), ball([12, -4, 0], 3, C.dark, on), ball([12, 4, 0], 3, C.dark, on)];
    default: {
      const tall = HIGH[kind];
      const at = (z: number) => z * tall;
      return [
        root,
        ...[-1, 1].map((s) => tube([0, s * 0.055 * tall, 0], 0.09 * tall, at(0.45), C.dark, on)),
        box([0, 0, at(0.42)], [0.13 * tall, 0.24 * tall, at(0.38)], color, on),
        ...[-1, 1].map((s) => tube([0, s * 0.155 * tall, at(0.4)], 0.06 * tall, at(0.38), color, on)),
        ball([0, 0, at(0.81)], 0.19 * tall, C.skin, on),
        ...(kind === 'thief' ? [box([0.03 * tall, 0, at(0.9)], [0.17 * tall, 0.2 * tall, 0.035 * tall], C.dark, on)] : []),
      ];
    }
  }
}

export type FigureKind = 'person' | 'child' | 'thief' | 'car' | 'cat' | 'dog' | 'fish';
/** How tall people are, in millimetres. */
const HIGH = { person: 130, child: 95, thief: 125 } as const;
/** Half of the length and of the width of each. */
export const HALF: Record<FigureKind, readonly [number, number]> = { person: [12, 24], child: [9, 18], thief: [12, 24], car: [76, 36], cat: [30, 9], dog: [45, 13], fish: [20, 5] };

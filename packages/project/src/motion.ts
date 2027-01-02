import type { Point } from '@coff/catalog';
import { WALL_LOOKS } from './drive.ts';

// What a robot can have on top of its floor: a load, batteries that get empty, sensors with noise, things that roll
// about, a body of its own and a world of its own. All of it may come from anywhere, so the readers here look at
// everything twice.

/** What makes a robot on the screen more like a real one. Without it everything is as good as it can be. */
export interface Motion {
  /** Something heavy on the robot. `high`: millimetres from its plate to the middle of the load. `ahead`: in front of its middle. */
  load?: { grams: number; high: number; ahead?: number };
  /** The batteries get empty: percent that is in them at the start, and how many times as fast as real ones. */
  cells?: { left: number; faster: number };
  /** 1: the sensors are as inexact as their data sheets say. 2: twice as much. */
  noise?: number;
  /** Percent of its strength that the gears of the first motor eat up, so that the robot pulls to one side. */
  unlike?: number;
}

export const FREE_KINDS = ['ball', 'box', 'can'] as const;
/** A thing that rolls or slides when something runs into it. */
export interface Free {
  kind: (typeof FREE_KINDS)[number];
  at: Point;
  /** Across, in millimetres. A box is as deep as it is wide. */
  size: number;
  /** Height of a box or a can. */
  tall: number;
  grams: number;
  look: (typeof WALL_LOOKS)[number];
  turned?: number;
}

/** So much is taken from a file that may come from anywhere. `spots`: letters of the corners of one mesh. */
export const OWN_ROOM = { links: 120, shapes: 400, meshes: 120, triangles: 40_000, spots: 1_200_000, all: 1_500_000, letters: 60, code: 200_000 } as const;

type Three = readonly [x: number, y: number, z: number];

/** One piece of a link: a box, a cylinder along its z, a ball or a mesh. Millimetres and radians. */
export interface OwnShape {
  at: Three;
  /** Around x, then y, then z, as in a URDF. */
  turned: Three;
  color?: string;
  box?: Three;
  cylinder?: readonly [radius: number, long: number];
  ball?: number;
  /** Number of a mesh, and how much of it along each axis. */
  mesh?: number;
  scale?: Three;
}

/** Corners of triangles, three after another, each as three numbers of 16 bits from `low` on in steps of `step`. */
export interface OwnMesh {
  low: Three;
  step: number;
  spots: string;
}

export interface OwnLink {
  name: string;
  shapes: OwnShape[];
  /** What it weighs, and where the middle of that is. */
  grams?: number;
  middle?: Three;
}

export const JOINT_KINDS = ['fixed', 'turns', 'spins', 'slides'] as const;
/** How one link hangs on another. `turns` has two ends, `spins` has none, `slides` goes along its axis. */
export interface OwnJoint {
  name: string;
  kind: (typeof JOINT_KINDS)[number];
  from: number;
  to: number;
  at: Three;
  turned: Three;
  axis: Three;
  /** Radians, or millimetres for one that slides. */
  low?: number;
  high?: number;
  /** The motor or servo of the circuit that moves it. */
  by?: string;
  flipped?: true;
  /** It does what another joint does: that one times `times` plus `plus`. */
  like?: { joint: number; times: number; plus: number };
}

/** A robot of one's own, taken from a URDF. The first link is the one that stands on the floor. */
export interface OwnRobot {
  name: string;
  links: OwnLink[];
  joints: OwnJoint[];
  meshes: OwnMesh[];
  /** Sensors that sit on a link, by the sensor. */
  eyes?: Record<string, number>;
}

/** A world of one's own: a program in JavaScript. It only ever runs in a closed frame, see docs/worlds.md. */
export interface OwnWorld {
  code: string;
}

const fail = (): never => {
  throw new Error('structure');
};
const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : fail());
const number = (v: unknown, low = -1e5, high = 1e5): number => (typeof v === 'number' && v >= low && v <= high ? v : fail());
const list = (v: unknown, most: number): unknown[] => (Array.isArray(v) ? (v.length <= most ? v : tooBig()) : fail());
const tooBig = (): never => {
  throw new Error('too big');
};
const words = (v: unknown): string => (typeof v === 'string' ? v.slice(0, OWN_ROOM.letters) : fail());
const three = (v: unknown, most = 1e5): Three => {
  const l = list(v, 3);
  return l.length === 3 ? [number(l[0], -most, most), number(l[1], -most, most), number(l[2], -most, most)] : fail();
};

export function readMotion(data: unknown): Motion {
  const { load, cells, noise, unlike } = record(data);
  const motion: Motion = {};
  if (load !== undefined) {
    const { grams, high, ahead } = record(load);
    motion.load = { grams: number(grams, 0, 20_000), high: number(high, 0, 1000), ...(ahead !== undefined && { ahead: number(ahead, -200, 200) }) };
  }
  if (cells !== undefined) motion.cells = { left: number(record(cells).left, 0, 100), faster: number(record(cells).faster, 1, 10_000) };
  if (noise !== undefined) motion.noise = number(noise, 0, 10);
  if (unlike !== undefined) motion.unlike = number(unlike, 0, 50);
  return motion;
}

export const readFree = (data: unknown): Free[] =>
  list(data, 60).map((f) => {
    const { kind, at, size, tall, grams, look, turned } = record(f);
    const [x, y] = list(at, 2);
    const wide = number(size, 5, 1000);
    return {
      kind: FREE_KINDS.find((k) => k === kind) ?? fail(),
      at: [number(x), number(y)],
      size: wide,
      tall: tall === undefined ? wide : number(tall, 1, 2000),
      grams: number(grams, 0.1, 100_000),
      look: WALL_LOOKS.find((l) => l === look) ?? 'red',
      ...(turned !== undefined && { turned: number(turned, -360, 360) }),
    };
  });

export const readWorld = (data: unknown): OwnWorld => {
  const { code } = record(data);
  return typeof code !== 'string' ? fail() : code.length > OWN_ROOM.code ? tooBig() : { code };
};

/** Reads a robot of one's own. Every link but the first hangs on exactly one that comes before it, so nothing can go round in a ring. */
export function readOwnRobot(data: unknown): OwnRobot {
  const { name, links, joints, meshes, eyes } = record(data);
  let letters = 0;
  const own: OwnRobot = {
    name: words(name),
    meshes: list(meshes, OWN_ROOM.meshes).map((m) => {
      const { low, step, spots } = record(m);
      if (typeof spots !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(spots) || spots.length % 4) return fail();
      if (spots.length > OWN_ROOM.spots || (letters += spots.length) > OWN_ROOM.all) return tooBig();
      return { low: three(low), step: number(step, 0, 1000), spots };
    }),
    links: [],
    joints: [],
  };
  let count = 0;
  own.links = list(links, OWN_ROOM.links).map((l) => {
    const { name, shapes, grams, middle } = record(l);
    return {
      name: words(name),
      shapes: list(shapes, OWN_ROOM.shapes - count).map((s): OwnShape => {
        count++;
        const { at, turned, color, box, cylinder, ball, mesh, scale } = record(s);
        const round = cylinder === undefined ? undefined : list(cylinder, 2);
        return {
          at: three(at),
          turned: three(turned),
          ...(typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) && { color }),
          ...(box !== undefined && { box: three(box) }),
          ...(round && { cylinder: [number(round[0], 0), number(round[1], 0)] as const }),
          ...(ball !== undefined && { ball: number(ball, 0) }),
          ...(mesh !== undefined && { mesh: Number.isInteger(mesh) ? number(mesh, 0, own.meshes.length - 1) : fail() }),
          ...(scale !== undefined && { scale: three(scale) }),
        };
      }),
      ...(grams !== undefined && { grams: number(grams, 0, 1e6) }),
      ...(middle !== undefined && { middle: three(middle) }),
    };
  });
  const last = own.links.length - 1;
  if (last < 0) fail();
  const hung = new Set([0]);
  own.joints = list(joints, last).map((j, i): OwnJoint => {
    const { name, kind, from, to, at, turned, axis, low, high, by, flipped, like } = record(j);
    const [a, b] = [number(from, 0, last), number(to, 1, last)];
    if (!hung.has(a) || hung.has(b) || !Number.isInteger(b)) fail();
    hung.add(b);
    const follows = like === undefined ? undefined : record(like);
    return {
      name: words(name),
      kind: JOINT_KINDS.find((k) => k === kind) ?? fail(),
      from: a,
      to: b,
      at: three(at),
      turned: three(turned),
      axis: three(axis, 1.001),
      ...(low !== undefined && { low: number(low) }),
      ...(high !== undefined && { high: number(high) }),
      ...(by !== undefined && { by: words(by) }),
      ...(flipped === true && { flipped }),
      // Only one that was worked out already can lead another.
      ...(follows && Number.isInteger(follows.joint) && { like: { joint: number(follows.joint, 0, Math.max(0, i - 1)), times: number(follows.times), plus: number(follows.plus) } }),
    };
  });
  if (hung.size !== own.links.length) fail();
  if (eyes !== undefined) own.eyes = Object.fromEntries(Object.entries(record(eyes)).slice(0, 100).map(([uid, link]) => [uid, Number.isInteger(link) ? number(link, 0, last) : fail()]));
  return own;
}

/** The corners of a mesh in millimetres, nine numbers for each triangle. */
export function spotsOf({ low, step, spots }: OwnMesh): Float32Array {
  const text = atob(spots);
  const count = Math.floor(text.length / 18) * 9;
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) out[i] = low[i % 3]! + step * (text.charCodeAt(2 * i) | (text.charCodeAt(2 * i + 1) << 8));
  return out;
}

/** Keeps the corners of triangles in few letters. */
export function meshOf(corners: ArrayLike<number>): OwnMesh {
  const [low, high] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (let i = 0; i < corners.length; i++) {
    low[i % 3] = Math.min(low[i % 3]!, corners[i]!);
    high[i % 3] = Math.max(high[i % 3]!, corners[i]!);
  }
  if (!corners.length) return { low: [0, 0, 0], step: 0, spots: '' };
  const step = Math.max(...high.map((h, i) => h - low[i]!)) / 65_535;
  let text = '';
  const some: string[] = [];
  for (let i = 0; i < corners.length; i++) {
    const v = step ? Math.round((corners[i]! - low[i % 3]!) / step) : 0;
    text += String.fromCharCode(v & 255, v >> 8);
    // A length that three divides, so that the pieces can be joined.
    if (text.length === 24_576) (some.push(btoa(text)), (text = ''));
  }
  return { low: [low[0]!, low[1]!, low[2]!], step, spots: some.join('') + btoa(text) };
}

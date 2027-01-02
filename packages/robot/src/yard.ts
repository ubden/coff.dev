import type { Point } from '@coff/catalog';
import type { Area, Box, Find, FindKind, Free, GroundKind, Ramp, Wall } from '@coff/project';
import { blockOf, inside, radians, within } from './shapes.ts';
import { GRAVITY } from './weight.ts';

/** What a ground does to what rolls or slides over it. */
export interface Ground {
  /** Share of its weight that holds a wheel of rubber on it, and that it takes to roll over it. */
  grip: number;
  rolls: number;
  /** The same for what lies loose: what it takes to push a box or a can, and to let a ball roll. */
  slides: number;
  ball: number;
  /** Percent of infrared light that comes back, and of red, green and blue. */
  white: number;
  colour: readonly [red: number, green: number, blue: number];
}

/** The usual smooth floor is not in this list: nothing about it changes when another ground lies beside it. */
export const SOILS: Record<GroundKind, Ground> = {
  carpet: { grip: 0.8, rolls: 0.1, slides: 0.5, ball: 0.06, white: 38, colour: [46, 20, 24] },
  grass: { grip: 0.5, rolls: 0.14, slides: 0.45, ball: 0.12, white: 48, colour: [22, 48, 14] },
  sand: { grip: 0.4, rolls: 0.25, slides: 0.5, ball: 0.3, white: 62, colour: [74, 62, 40] },
  ice: { grip: 0.1, rolls: 0.04, slides: 0.06, ball: 0.01, white: 78, colour: [72, 82, 88] },
  water: { grip: 0.4, rolls: 0.08, slides: 0.3, ball: 0.08, white: 8, colour: [10, 24, 36] },
};
/** Millimetres of water in a puddle. */
export const PUDDLE = 6;

/** Of its length a ramp goes up on this share, and down again on the same. Its rails are so thick and stand so far above it. */
export const RAMP = { slopes: 0.35, thick: 10, above: 18 } as const;

/** How much room the things to find take on the floor. A robot drives over the flat ones. */
export const FIND_SIZES: Record<FindKind, { size: readonly [number, number]; flat?: true }> = {
  gas: { size: [48, 48] },
  heater: { size: [170, 50] },
  speaker: { size: [90, 70] },
  card: { size: [86, 54], flat: true },
  magnet: { size: [22, 22], flat: true },
};
/** Those that stand in the way. */
export const standsOf = (finds: readonly Find[] = []): Box[] => finds.filter((f) => !FIND_SIZES[f.kind].flat).map(({ kind, at, turned = 0 }) => ({ at, size: FIND_SIZES[kind].size as Point, turned }));

/** Rails keep a robot on its ramp, and what comes from the side does not drive through it. */
export const railsOf = ({ at: [x, y], size: [w, d], turned = 0, tall }: Ramp): Wall[] => {
  const [cos, sin, off] = [Math.cos(radians(turned)), Math.sin(radians(turned)), (d - RAMP.thick) / 2];
  return [off, -off].map((v) => ({ at: [x - sin * v, y + cos * v] as Point, size: [w, RAMP.thick] as Point, turned, tall: tall + RAMP.above, look: 'wood' }));
};

/** How high a ramp is, this far from its middle along its own x, and how steep. */
export function rampAt(ramp: Ramp, x: number, y: number): { z: number; along: number } | undefined {
  const [u, v] = inside(blockOf(ramp), x, y);
  const [w, d] = ramp.size;
  const from = w / 2 - Math.abs(u);
  if (from < 0 || Math.abs(v) > d / 2) return undefined;
  const long = w * RAMP.slopes;
  return from < long ? { z: (ramp.tall * from) / long, along: (-Math.sign(u) * ramp.tall) / long } : { z: ramp.tall, along: 0 };
}

/** How steep the ramps are at a place, along x and y of the floor. */
export function steepOf(ramps: readonly Ramp[], x: number, y: number): Point {
  let [sx, sy] = [0, 0];
  for (const ramp of ramps) {
    const along = rampAt(ramp, x, y)?.along;
    if (!along) continue;
    sx += along * Math.cos(radians(ramp.turned ?? 0));
    sy += along * Math.sin(radians(ramp.turned ?? 0));
  }
  return [sx, sy];
}

/** The pieces of another ground on a floor. */
export class Grounds {
  private readonly parts: readonly (Area & { box: readonly [x1: number, y1: number, x2: number, y2: number] })[];
  /** Millimetres a second along x and y of the floor and radians a second: what slides goes on for a while. */
  private glides: [x: number, y: number, spin: number] = [0, 0, 0];

  constructor(areas: readonly Area[]) {
    this.parts = areas.map((a) => {
      const [xs, ys] = [a.points.map((p) => p[0]), a.points.map((p) => p[1])];
      return { ...a, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
    });
  }

  /** What lies here, or nothing when it is the floor. */
  kind(x: number, y: number): GroundKind | undefined {
    return this.parts.findLast(({ box, points }) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3] && within(points, x, y))?.kind;
  }

  at(x: number, y: number): Ground | undefined {
    const kind = this.kind(x, y);
    return kind && SOILS[kind];
  }

  /** What holds back something loose, as a multiple of what the floor does. */
  slows(kind: Free['kind'], usual: number, x: number, y: number): number {
    const here = this.at(x, y);
    return here ? (kind === 'ball' ? here.ball : here.slides) : usual;
  }

  /**
   * Wheels want to go so fast. What holds them is the grip times the weight, so on ice a robot gets going slowly,
   * slides out of a curve and stops late. All speeds are seen from the robot; `up` tells how it stands on a slope.
   */
  slide(a: number, want: { ahead: number; left: number; spin: number }, grip: number, up: readonly [number, number, number], reach: number, seconds: number): { ahead: number; left: number; spin: number; behind: number } {
    const [cos, sin] = [Math.cos(a), Math.sin(a)];
    const aim = [want.ahead * cos - want.left * sin, want.ahead * sin + want.left * cos, want.spin] as const;
    const now = this.glides;
    // A slope pulls it down while the wheels hold against that.
    now[0] -= (up[0] * cos - up[1] * sin) * GRAVITY * seconds;
    now[1] -= (up[0] * sin + up[1] * cos) * GRAVITY * seconds;
    const [dx, dy, dw] = [aim[0] - now[0], aim[1] - now[1], aim[2] - now[2]];
    const most = grip * up[2] * GRAVITY * seconds;
    // The same hold has to do for going straight and for turning.
    const needs = Math.hypot(dx, dy, dw * reach);
    const share = needs > most ? most / needs : 1;
    now[0] += dx * share;
    now[1] += dy * share;
    now[2] += dw * share;
    return { ahead: now[0] * cos + now[1] * sin, left: now[1] * cos - now[0] * sin, spin: now[2], behind: needs * (1 - share) };
  }

  /** How fast it really went, when something stood in its way. Without numbers it stands still, for example after a hand has put it somewhere else. */
  went(x = 0, y = 0, spin = 0): void {
    this.glides = [x, y, spin];
  }

  /** What another robot on the same floor has found out. */
  adopt(earlier: Grounds): void {
    this.glides = earlier.glides;
  }
}

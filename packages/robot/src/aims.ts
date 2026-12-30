import type { Target } from '@coff/project';
import type { Place } from './places.ts';
import type { Block } from './shapes.ts';

/** Depth of a target. */
const DEEP = 14;

/** A target as it stands now. */
export interface Aim {
  readonly target: Target;
  x: number;
  y: number;
  /** Where its face looks, in radians. */
  a: number;
  /** 0 stands, 1 lies. */
  down: number;
  hit: boolean;
  /** Somebody has put it where it is, so it stays there. */
  put: boolean;
}

export const aimsOf = (place: Place): Aim[] => (place.targets ?? []).map((target) => ({ target, x: target.at[0], y: target.at[1], a: 0, down: 0, hit: false, put: false }));

/** Moves the targets that move, and turns the face of all to who looks at them. */
export function walk(aims: readonly Aim[], time: number, to: { x: number; y: number }): void {
  for (const aim of aims) {
    const { at, to: end, seconds = 8 } = aim.target;
    if (end && !aim.put && !aim.hit) {
      // Slower at both ends, like a swing.
      const share = (1 - Math.cos((time / seconds) * 2 * Math.PI)) / 2;
      [aim.x, aim.y] = [at[0] + (end[0] - at[0]) * share, at[1] + (end[1] - at[1]) * share];
    }
    if (!aim.hit) aim.a = Math.atan2(to.y - aim.y, to.x - aim.x);
  }
}

export const faceOf = ({ x, y, a, target }: Aim): Block => ({ x, y, w: DEEP / 2, d: target.size / 2, cos: Math.cos(a), sin: Math.sin(a) });

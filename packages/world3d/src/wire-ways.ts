import type { Point } from '@coff/catalog';
import { rounded, wirePoints } from '@coff/canvas';
import * as THREE from 'three';

interface Plug {
  at: THREE.Vector3;
  out: number | undefined;
}

/** How far a wire in straight lines rises above its higher pin, and on which length from the pin it gets there. */
const [ABOVE, RISE] = [5, 5];

/** A wire that hangs from pin to pin, the longer the higher. */
export function hanging(a: Plug, b: Plug): THREE.Vector3[] {
  const flat = wirePoints([a.at.x, a.at.z], [b.at.x, b.at.z], a.out, b.out);
  const rise = Math.min(26, 7 + a.at.distanceTo(b.at) * 0.16);
  return flat
    .filter((_, i) => i % 3 === 0)
    .map(([x, y], i, all) => {
      const t = i / (all.length - 1);
      return new THREE.Vector3(x, a.at.y + (b.at.y - a.at.y) * t + Math.sin(Math.PI * t) ** 0.7 * rise, y);
    });
}

/** A wire in straight lines lies flat above the desk, and comes down only at its pins. */
export function lying(way: readonly Point[], a: number, b: number): THREE.Vector3[] {
  const flat = rounded(way);
  const far = [0];
  for (let i = 1; i < flat.length; i++) far.push(far[i - 1]! + Math.hypot(flat[i]![0] - flat[i - 1]![0], flat[i]![1] - flat[i - 1]![1]));
  const long = far.at(-1)!;
  const rise = Math.min(RISE, long / 2);
  const level = Math.max(a, b) + Math.min(ABOVE, 2 + long / 4);
  const up = (s: number): number => Math.sin((Math.PI / 2) * Math.min(1, s / (rise || 1)));
  const stops = [...new Set([...far, ...[0.25, 0.5, 0.75, 1].flatMap((t) => [t * rise, long - t * rise])].map((s) => Math.round(s * 100) / 100))].sort((p, q) => p - q);
  let i = 1;
  return stops.map((s) => {
    while (i < far.length - 1 && far[i]! < s) i++;
    const [p, q] = [flat[i - 1]!, flat[i]!];
    const t = Math.max(0, Math.min(1, (s - far[i - 1]!) / (far[i]! - far[i - 1]! || 1)));
    const y = s < long - s ? a + (level - a) * up(s) : b + (level - b) * up(long - s);
    return new THREE.Vector3(p[0] + (q[0] - p[0]) * t, y, p[1] + (q[1] - p[1]) * t);
  });
}

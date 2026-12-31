import { TRACK, WHEEL, type Balancer, type Fit, type Robot } from '@coff/robot';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { wheel } from './frame-wheels.ts';
import { drill, METAL, rounded, Workshop, type Frame, type ItemOf } from './workshop.ts';

const RADIUS = WHEEL.across / 2;
const YELLOW = '#f0b62c';
/** The panels in front of and behind the motors. */
const PANEL = { from: 16, to: 109, wide: 92, away: 15 } as const;

/** Two wheels below a tall body. Its motors stand upright between two panels, with everything heavy above them. */
export function balanceFrame(fit: Fit, itemOf: ItemOf): Frame {
  const shop = new Workshop();
  const wheels = fit.wheels.map(({ uid, side }) => {
    const out = side === 'left' ? -1 : 1;
    const node = shop.loose(shop.group([0, RADIUS, out * (TRACK / 2 - WHEEL.wide / 2)]), 0, 0, out * 34);
    node.userData.uid = uid;
    if (itemOf(uid)?.works?.as === 'stepper') {
      shop.put(new THREE.CylinderGeometry(14, 14, 24, 32).rotateX(Math.PI / 2), '#b9bfc4', [0, 0, out * -15], node, { metalness: 0.7, roughness: 0.4 });
      shop.lead(uid, node, [0, 13.5, out * -20], [0, 1, 0], [1, 0, 0]);
    } else {
      shop.put(new RoundedBoxGeometry(18, 50, 22, 3, 3), YELLOW, [0, 13, out * -13], node);
      shop.put(new THREE.CylinderGeometry(9.5, 9.5, 24, 24), '#c3c8cc', [0, 50, out * -13], node, METAL);
      shop.lead(uid, node, [0, 62, out * -13], [0, 1, 0], [1, 0, 0]);
    }
    return { uid, node: wheel(shop, uid, 0, out) };
  });
  const high = PANEL.to - PANEL.from;
  const panel = () => drill(rounded(PANEL.wide, high, 10), ...[-28, 28].map((x) => [x, 14, 13] as const), [0, -24, 15]);
  for (const s of [-1, 1]) {
    const geometry = new THREE.ExtrudeGeometry(panel(), { depth: 3, bevelEnabled: false, curveSegments: 24 }).translate(0, 0, -1.5).rotateY(Math.PI / 2);
    shop.loose(shop.put(geometry, '#2f8fa8', [s * PANEL.away, (PANEL.from + PANEL.to) / 2, 0], undefined, { roughness: 0.35 }), s * 60, 0, 0);
  }
  return {
    shop,
    show(robot: Robot) {
      // The motors sit in the body, so a wheel turns against it.
      for (const { uid, node } of wheels) node.rotation.z = -(((robot as Balancer).rolled.get(uid) ?? 0) % 1) * 2 * Math.PI;
      return false;
    },
  };
}

import { PLOTTER, type Fit, type Plotter, type Robot } from '@coff/robot';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { floorSheet, METAL, rounded, servo, Workshop, type Frame, type ItemOf } from './workshop.ts';

const [WIDE, DEEP] = PLOTTER.paper;
/** Beside the paper, and how high the two rails lie. */
const MARGIN = 26;
const LOW = 24;
const HIGH = 46;
const DARK = '#2a2f33';

/** Two motors with belts: one moves a bridge along the paper, the other one a carriage with the pen along the bridge. */
export function plotterFrame(fit: Fit, itemOf: ItemOf): Frame {
  const shop = new Workshop();
  const [long, across] = [WIDE + 2 * MARGIN + 30, DEEP + 2 * MARGIN + 34];
  shop.put(floorSheet(rounded(long, across, 10), 1.6), shop.wood(), [0, 0, 0]);
  shop.put(new THREE.BoxGeometry(WIDE, 0.6, DEEP), '#fdfcf7', [0, 1.9, 0], undefined, { roughness: 0.95 });
  const rail = (x: number, y: number, z: number, length: number, way: 'x' | 'z', to: THREE.Object3D = shop.node) => {
    const bar = new THREE.CylinderGeometry(3, 3, length, 20);
    shop.put(way === 'x' ? bar.rotateZ(Math.PI / 2) : bar.rotateX(Math.PI / 2), '#c5cbd0', [x, y, z], to, METAL);
  };
  const stepper = (uid: string, x: number, y: number, z: number, to: THREE.Object3D, small = false) => {
    const node = shop.loose(shop.group([x, y, z], to), 0, 46, 0);
    node.userData.uid = uid;
    const flat = (itemOf(uid)?.size[0] ?? 0) < 36 || (itemOf(uid)?.name ?? '').includes('28BYJ');
    if (flat) shop.put(new THREE.CylinderGeometry(14, 14, 19, 36), '#b9bfc4', [0, 0, 0], node, METAL);
    else shop.put(new RoundedBoxGeometry(small ? 30 : 36, 26, small ? 30 : 36, 3, 3), DARK, [0, 0, 0], node, { roughness: 0.4 });
    if (small) shop.lead(uid, node, [flat ? -14 : -15, -6, 0], [-1, 0, 0], [0, 0, 1]);
    else shop.lead(uid, node, [0, -6, flat ? -14 : -18], [0, 0, -1], [1, 0, 0]);
    const wheel = shop.group([0, 17, 0], node);
    shop.put(new THREE.CylinderGeometry(6.4, 6.4, 7, 28), '#aeb5ba', undefined, wheel, METAL);
    shop.put(new THREE.BoxGeometry(2, 7.4, 6), '#e0352b', [0, 0, 4.4], wheel);
    return wheel;
  };
  const [first, second] = fit.wheels;
  const sides = [-1, 1].map((s) => s * (DEEP / 2 + MARGIN));
  for (const z of sides) {
    rail(0, LOW, z, long - 12, 'x');
    for (const x of [-1, 1]) shop.put(new RoundedBoxGeometry(12, LOW + 6, 16, 2, 2), '#ea7b3c', [x * (long / 2 - 8), (LOW + 6) / 2, z], undefined, { roughness: 0.55 });
  }
  const left = stepper(first!.uid, -(long / 2 + 12), LOW + 2, sides[0]!, shop.node);
  shop.put(new THREE.BoxGeometry(long, 5, 1.2), '#16191b', [0, LOW + 19, sides[0]! - 6.5]);
  shop.put(new THREE.BoxGeometry(long, 5, 1.2), '#16191b', [0, LOW + 19, sides[0]! + 6.5]);
  shop.put(new THREE.CylinderGeometry(6.4, 6.4, 7, 28), '#aeb5ba', [long / 2, LOW + 19, sides[0]!], undefined, METAL);

  const bridge = shop.group();
  for (const z of sides) shop.put(new RoundedBoxGeometry(34, 26, 18, 2, 3), '#ea7b3c', [0, LOW + 10, z], bridge, { roughness: 0.55 });
  for (const x of [-11, 11]) rail(x, HIGH, 0, across - 34, 'z', bridge);
  const right = stepper(second!.uid, 0, HIGH - 2, sides[1]! + 26, bridge, true);
  for (const x of [-6.5, 6.5]) shop.put(new THREE.BoxGeometry(1.2, 5, across - 10), '#16191b', [x, HIGH + 15, 8], bridge);

  // Both cables that travel with the bridge leave it at its end, in a loop that is long enough for the whole paper.
  const leave = (uid: string, x: number) => {
    shop.tie(uid, bridge, [x, HIGH + 4, sides[0]!], { spare: 24, loop: [0, 1, -0.4] });
    shop.tie(uid, shop.node, [x - 16, 5, sides[0]! - 12]);
  };
  for (const z of sides) shop.tie(second!.uid, bridge, [-22, HIGH - 8, z * 0.85]);
  leave(second!.uid, -13);
  const carriage = shop.group([0, 0, 0], bridge);
  shop.put(new RoundedBoxGeometry(36, 20, 30, 2, 3), '#ea7b3c', [0, HIGH, 0], carriage, { roughness: 0.55 });
  if (fit.pen) servo(shop, fit.pen, itemOf(fit.pen), shop.loose(shop.group([8, HIGH + 40, 0], carriage), 0, 40, 0), 24);
  shop.tie(fit.pen, carriage, [-21, HIGH + 18, 0], { spare: 14, loop: [0, 1, 0] });
  if (fit.pen) leave(fit.pen, 4);
  const pen = shop.group([26, 0, 0], carriage);
  shop.put(new THREE.CylinderGeometry(4.4, 4.4, 84, 24), '#2f6fd0', [0, 56, 0], pen, { roughness: 0.35 });
  shop.put(new THREE.CylinderGeometry(4.4, 0.7, 12, 24), '#dfe3e6', [0, 8, 0], pen, METAL);
  shop.put(new RoundedBoxGeometry(16, 14, 16, 2, 3), DARK, [-4, HIGH, 0], pen);

  let was = '';
  return {
    shop,
    show(robot: Robot) {
      const { at, writes } = robot as Plotter;
      const now = `${at[0]} ${at[1]} ${writes}`;
      if (now === was) return false;
      was = now;
      // The pen is in front of the carriage.
      bridge.position.x = at[0] - WIDE / 2 - 26;
      carriage.position.z = DEEP / 2 - at[1];
      pen.position.y = writes ? 0 : 9;
      left.rotation.y = (at[0] / PLOTTER.turn) * 2 * Math.PI;
      right.rotation.y = (at[1] / PLOTTER.turn) * 2 * Math.PI;
      return true;
    },
  };
}

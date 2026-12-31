import type { Point } from '@coff/catalog';
import { ARM, anglesFor, type Arm, type Fit, type Robot, type Role } from '@coff/robot';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { BRASS, drill, floorSheet, METAL, outline, rod, rounded, servo, sheet, Workshop, type Frame, type ItemOf } from './workshop.ts';

/** Height of the turntable, and the shoulder seen from there. */
const TABLE = 33;
const SHOULDER: Point = [ARM.ahead, ARM.up - TABLE];
/** Length of the crank that moves the forearm through a rod. */
const CRANK = 35;
/** Where the rods that keep the hand level are fixed, seen from the joints below them. */
const BACK: Point = [-16, 20];
const FRONT: Point = [12, 22];
/** The two cog wheels of the claw, and the length of what carries a finger. */
const PIVOT = 32.7;
const COG = 14;
const CARRIER = 26;

/** A wheel with teeth. */
function cog(radius: number, teeth: number): THREE.Shape {
  const shape = new THREE.Shape();
  for (let i = 0; i < teeth * 4; i++) {
    const a = ((i - 0.5) * Math.PI) / (teeth * 2);
    const r = radius + (i % 4 < 2 ? 1.6 : -1.4);
    if (i) shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    else shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  shape.closePath();
  return drill(shape, [0, 0, 2.4]);
}

/** A table arm out of plywood. Rods keep its hand level and leave the heavy servos at the bottom. */
export function armFrame(fit: Fit, itemOf: ItemOf): Frame {
  const shop = new Workshop();
  const wood = shop.wood();
  const uidOf = (role: Role) => fit.joints.find((j) => j.role === role)!.uid;
  const motor = (role: Role, to: THREE.Object3D, most?: number) => servo(shop, uidOf(role), itemOf(uidOf(role)), to, most);
  const stick = (length: number, width: number, z: number, to: THREE.Object3D) => shop.put(sheet(rod(length, width)), wood, [0, 0, z], to);

  shop.put(floorSheet(rounded(116, 116, 14)), wood);
  const floor = shop.loose(shop.put(floorSheet(drill(rounded(100, 100, 12), [0, 0, 9])), wood, [0, 25, 0]), 0, 14, 0);
  for (const x of [-42, 42]) for (const z of [-42, 42]) shop.put(new THREE.CylinderGeometry(3, 3, 22, 6), BRASS, [x, 14, z], undefined, METAL);
  motor('base', shop.loose(shop.group([0, 30, 0]), 0, 7, 0), 24);
  shop.tie(uidOf('base'), shop.node, [-62, 5, 0]);

  const table = shop.loose(shop.group([0, TABLE, 0]), 0, 34, 0);
  shop.put(new THREE.CylinderGeometry(46, 46, 3, 64), wood[0]!, [0, 1.5, 0], table);
  const [sx, sy] = SHOULDER;
  /** From the back of the turntable over the edge of the sheet below it, long enough for a turn to both sides. */
  const leave = (role: Role, z: number) => {
    shop.tie(uidOf(role), table, [-44, 8, z * 18], { spare: 62, loop: 'round' });
    shop.tie(uidOf(role), floor, [-55, 8, z * 18]);
  };
  const cheek = () => drill(outline([[-30, 3], [40, 3], [32, 22], [24, 38], [sx + BACK[0] + 8, sy + BACK[1] + 6], [sx + BACK[0] - 8, sy + BACK[1] + 6], [-22, 34]], 5), [sx, sy, 5], [-14, 16, 5]);
  for (const side of [-1, 1]) shop.loose(shop.put(sheet(cheek()), wood, [0, 0, side * 29], table), 0, 0, side * 26);
  shop.put(new THREE.BoxGeometry(3, 22, 55), wood[0]!, [-22, 14, 0], table);
  const pull = motor('shoulder', shop.loose(shop.group([sx, sy, -26], table), 0, 0, -62));
  pull.rotation.x = Math.PI / 2;
  leave('shoulder', -1);
  const push = motor('elbow', shop.loose(shop.group([sx, sy, 26], table), 0, 0, 62));
  push.rotation.x = -Math.PI / 2;
  leave('elbow', 1);

  const upper = shop.group([sx, sy, 0], table);
  for (const z of [-15, 15]) stick(ARM.upper, 18, z, upper);
  shop.axle([ARM.upper / 2, 0, 0], 28, upper, 4);
  shop.axle([0, 0, 0], 52, upper);
  const crank = shop.group([sx, sy, 0], table);
  shop.put(sheet(rod(CRANK, 12)).rotateZ(Math.PI), wood, [0, 0, 19.5], crank);
  const lifter = shop.loose(shop.group([0, 0, 0], table), 0, 0, 34);
  stick(ARM.upper, 9, 23, lifter);
  const holder = shop.loose(shop.group([0, 0, 0], table), 0, 0, -34);
  stick(ARM.upper, 8, -19.5, holder);

  const elbow = shop.loose(shop.group([0, 0, 0], table), 0, 22, 0);
  shop.axle([0, 0, 0], 48, elbow);
  shop.put(sheet(drill(outline([[-4, -9], [6, -8], [FRONT[0] + 8, FRONT[1]], [FRONT[0], FRONT[1] + 7], [BACK[0], BACK[1] + 7], [BACK[0] - 7, BACK[1] - 1]], 6), [0, 0, 2.2], [...BACK, 2], [...FRONT, 2])), wood, [0, 0, -23], elbow);
  const fore = shop.loose(shop.group([0, 0, 0], table), 0, 22, 0);
  for (const z of [-9, 9]) stick(ARM.fore, 14, z, fore);
  shop.axle([ARM.fore / 2, 0, 0], 16, fore, 3.4);
  shop.put(sheet(rod(CRANK, 12)).rotateZ(Math.PI), wood, [0, 0, 19.5], fore);
  shop.axle([-CRANK, 0, 21], 10, fore);
  const leveller = shop.loose(shop.group([0, 0, 0], table), 0, 22, -34);
  stick(ARM.fore, 8, -19.5, leveller);

  const hand = shop.loose(shop.group([0, 0, 0], table), 34, 22, 0);
  shop.axle([0, 0, 0], 36, hand);
  for (const z of [-14, 14]) shop.put(sheet(drill(outline([[-7, -6], [PIVOT, -1], [PIVOT, 5], [FRONT[0] + 7, FRONT[1]], [FRONT[0], FRONT[1] + 6], [FRONT[0] - 7, FRONT[1]]], 4), [0, 0, 2.2], [...FRONT, 2])), wood, [0, 0, z], hand);
  shop.axle([...FRONT, -10], 26, hand, 1.8);
  shop.put(floorSheet(drill(rounded(40, 46, 6, PIVOT - 4, 0), [PIVOT, COG, 2.4], [PIVOT, -COG, 2.4])), wood, [0, -1.5, 0], hand);
  const squeeze = motor('claw', shop.loose(shop.group([PIVOT, -3, COG], hand), 0, 40, 0), 20);
  squeeze.rotation.set(Math.PI, 0, 0);
  // Its cable lies on both rods of the arm, with a small arch over each joint.
  const claw = uidOf('claw');
  const arch = { spare: 4, loop: [0, 1, 0] } as const;
  Object.assign(shop.leads.get(claw)!, arch);
  for (const x of [ARM.fore - 20, ARM.fore / 2]) shop.tie(claw, fore, [x, 9, 2]);
  shop.tie(claw, fore, [18, 9, 2], arch);
  for (const x of [ARM.upper - 18, ARM.upper / 2]) shop.tie(claw, upper, [x, 11, 2]);
  shop.tie(claw, upper, [18, 11, 2], { spare: 10, loop: [-1, 0.5, 0] });
  shop.tie(claw, table, [-29, 30, 0]);
  leave('claw', 0);
  const jaws = [-1, 1].map((side) => {
    const carrier = shop.group([PIVOT, -6, side * COG], hand);
    shop.put(floorSheet(cog(COG, 18)).rotateY(side > 0 ? Math.PI / 18 : 0), wood, [0, 0, 0], carrier);
    shop.put(floorSheet(rod(CARRIER, 8)), wood, [0, -3, 0], carrier);
    const second = shop.group([PIVOT + 9, -9, side * 5], hand);
    shop.put(floorSheet(rod(CARRIER, 6)), wood, undefined, second);
    const finger = shop.group([0, 0, 0], hand);
    shop.put(new RoundedBoxGeometry(ARM.finger, ARM.thick, 5, 2, 1.5), '#ea7b3c', [0, 0, side * 0.5], finger, { roughness: 0.6 });
    shop.put(new THREE.BoxGeometry(ARM.finger - 6, ARM.thick - 1, 2), '#2a2d30', [0, 0, side * -3], finger, { roughness: 1 });
    return { side, carrier, second, finger };
  });

  // How far it reaches with a cube on the table, and the place below its fingers.
  const far = Array.from({ length: 300 }, (_, i) => i).filter((d) => anglesFor(d, 0, 15));
  const mark = (inner: number, outer: number, from: number, span: number) => {
    const mesh = new THREE.Mesh(new THREE.RingGeometry(inner, outer, 96, 1, from, span).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#1878aa', transparent: true, opacity: 0.35, depthWrite: false }));
    mesh.position.y = 1;
    shop.node.add(mesh);
    return mesh;
  };
  mark(far.at(-1)!, far.at(-1)! + 2.5, -Math.PI / 2, Math.PI);
  mark(far[0]! - 2.5, far[0]!, -Math.PI / 2, Math.PI);
  const below = mark(5, 7.5, 0, Math.PI * 2);

  let was = '';
  return {
    shop,
    show(robot: Robot) {
      const { reach } = robot as Arm;
      const now = JSON.stringify(reach);
      if (now === was) return false;
      was = now;
      const [u, f] = [reach.upper, reach.fore];
      const ex = sx + Math.cos(u) * ARM.upper;
      const ey = sy + Math.sin(u) * ARM.upper;
      const wx = ex + Math.cos(f) * ARM.fore;
      const wy = ey + Math.sin(f) * ARM.fore;
      table.rotation.y = reach.yaw;
      upper.rotation.z = lifter.rotation.z = holder.rotation.z = u;
      crank.rotation.z = fore.rotation.z = leveller.rotation.z = f;
      shop.rest(lifter, sx - Math.cos(f) * CRANK, sy - Math.sin(f) * CRANK);
      shop.rest(holder, sx + BACK[0], sy + BACK[1]);
      shop.rest(elbow, ex, ey);
      shop.rest(fore, ex, ey);
      shop.rest(leveller, ex + FRONT[0], ey + FRONT[1]);
      shop.rest(hand, wx, wy);
      const open = Math.asin(Math.max(-1, Math.min(1, (reach.gap / 2 + 5 - COG) / CARRIER)));
      for (const { side, carrier, second, finger } of jaws) {
        carrier.rotation.y = second.rotation.y = -side * open;
        finger.position.set(PIVOT + CARRIER * Math.cos(open), -ARM.drop, side * (reach.gap / 2 + 4));
      }
      below.position.set(Math.cos(reach.yaw) * reach.ahead, 1, -Math.sin(reach.yaw) * reach.ahead);
      return true;
    },
  };
}

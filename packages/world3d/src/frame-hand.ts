import { FINGERS, type Fit, type Hand, type Robot } from '@coff/robot';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { floorSheet, METAL, rounded, servo, Workshop, type Frame, type ItemOf } from './workshop.ts';

const WHITE = '#eceef0';
const DARK = '#343a40';
const TIP = '#f2743a';
/** The lower arm with the servos, the wrist and the palm, from the table up. */
const ARM = { from: 6, to: 118, wide: 78, deep: 46 } as const;
const PALM = { from: 134, to: 214, wide: 82, deep: 20 } as const;
/** The bones of a finger, its place across the palm and how high it begins. */
const BONES: Record<(typeof FINGERS)[number], { bones: readonly number[]; at: number; up: number; thick: number }> = {
  thumb: { bones: [30, 26], at: -42, up: PALM.from + 26, thick: 17 },
  index: { bones: [34, 24, 19], at: -31, up: PALM.to + 3, thick: 15.5 },
  tall: { bones: [38, 27, 20], at: -10.5, up: PALM.to + 5, thick: 15.5 },
  ring: { bones: [35, 25, 19], at: 10, up: PALM.to + 3, thick: 15 },
  small: { bones: [27, 19, 16], at: 30, up: PALM.to - 3, thick: 13.5 },
};
/** Radians that each joint of a bent finger turns, from the palm on. */
const BENDS = [1.45, 1.55, 1.2] as const;
const THUMB = [0.9, 1.1] as const;

/** A right hand that stands on a table with its palm ahead. Strings run from the servos in its arm to the tips of the fingers. */
export function handFrame(fit: Fit, itemOf: ItemOf): Frame {
  const shop = new Workshop();
  const wood = shop.wood();
  shop.put(floorSheet(rounded(110, 110, 14), 6), wood);

  // The arm is open in front, so that the servos can be seen.
  const { from, to, wide, deep } = ARM;
  const middle = (from + to) / 2;
  shop.loose(shop.put(new RoundedBoxGeometry(3, to - from, wide, 2, 1.4), DARK, [-deep / 2, middle, 0], undefined, { roughness: 0.7 }), -46, 0, 0);
  for (const s of [-1, 1]) shop.loose(shop.put(new RoundedBoxGeometry(deep, to - from, 3, 2, 1.4), WHITE, [0, middle, (s * wide) / 2]), 0, 0, s * 40);
  for (const y of [from + 1, middle, to]) shop.put(new THREE.BoxGeometry(deep - 2, 2.4, wide - 2), WHITE, [0, y, 0]);
  fit.joints.forEach(({ uid }, i) => {
    // Two in the upper row and three in the lower one, their shafts to the front.
    const [y, z] = i < 2 ? [middle + 30, (i - 0.5) * 34] : [middle - 26, (i - 3) * 24];
    const node = shop.loose(shop.group([8, y, z]), 52, 0, 0);
    servo(shop, uid, itemOf(uid), node, 26).rotation.set(0, 0, -Math.PI / 2);
    // Through the back and down to the board beside the arm.
    shop.tie(uid, shop.node, [-26, y + 14, z * 0.8]);
    shop.tie(uid, shop.node, [-28 - i * 1.5, 24, z * 0.7]);
    shop.tie(uid, shop.node, [-28 - i * 6, 12, -50], { side: [1, 0, 0] });
    shop.put(new THREE.CylinderGeometry(8.5, 8.5, 3, 32).rotateZ(Math.PI / 2), '#f0efe9', [3, 0, 0], node, { roughness: 0.4 });
    shop.put(new THREE.CylinderGeometry(9, 9, 0.8, 32).rotateZ(Math.PI / 2), '#c9ced3', [1.2, 0, 0], node, METAL);
  });
  shop.put(new THREE.CylinderGeometry(17, 21, PALM.from - to + 4, 40), DARK, [0, (PALM.from + to) / 2, 0], undefined, { roughness: 0.6 });

  const palm = shop.group();
  shop.put(new RoundedBoxGeometry(PALM.deep, PALM.to - PALM.from, PALM.wide, 5, 8), WHITE, [0, (PALM.from + PALM.to) / 2, 0], palm);
  shop.put(new RoundedBoxGeometry(3, 46, 54, 4, 1.4), DARK, [PALM.deep / 2, (PALM.from + PALM.to) / 2 - 4, 4], palm, { roughness: 0.7 });

  const fingers = FINGERS.map((name, n) => {
    const { bones, at, up, thick } = BONES[name];
    const uid = fit.joints[n]!.uid;
    const joints: THREE.Object3D[] = [];
    let to: THREE.Object3D = shop.group([name === 'thumb' ? 4 : 0, up, at], palm);
    // The thumb stands off to its side.
    if (name === 'thumb') to.rotation.x = -0.75;
    else shop.loose(to, 0, 20, 0);
    to.userData.uid = uid;
    bones.forEach((long, i) => {
      const joint = shop.group([0, i ? bones[i - 1]! : 0, 0], to);
      const last = i === bones.length - 1;
      shop.put(new THREE.CylinderGeometry(thick * 0.42, thick * 0.42, thick * 0.96, 24).rotateX(Math.PI / 2), '#8f979d', undefined, joint, METAL);
      const bone = new RoundedBoxGeometry(thick - 1, long - (last ? 1 : 6), thick, 4, last ? thick * 0.45 : 3.5);
      shop.put(bone, last ? TIP : WHITE, [0, long / 2 + (last ? 1 : 0), 0], joint, { roughness: last ? 0.8 : 0.45 });
      joints.push(joint);
      to = joint;
    });
    return { joints, bends: name === 'thumb' ? THUMB : BENDS };
  });

  let was = '';
  return {
    shop,
    show(robot: Robot) {
      const { bent } = robot as Hand;
      const now = bent.join();
      if (now === was) return false;
      was = now;
      fingers.forEach(({ joints, bends }, n) => joints.forEach((joint, i) => (joint.rotation.z = -bends[i]! * bent[n]!)));
      return true;
    },
  };
}

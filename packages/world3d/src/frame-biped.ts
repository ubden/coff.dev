import { BIPED, type Biped, type Fit, type Robot, type Role } from '@coff/robot';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { floorSheet, outline, servo, Workshop, type Frame, type ItemOf } from './workshop.ts';

const WHITE = '#eceef0';
const DARK = '#343a40';
const ORANGE = '#f2743a';

/** A small robot out of a 3D printer with two short legs and large feet. Its origin is in the middle between the hips. */
export function bipedFrame(fit: Fit, itemOf: ItemOf): Frame {
  const shop = new Workshop();
  const uidOf = (role: Role, leg: number) => fit.joints.find((j) => j.role === role && j.leg === leg)!.uid;

  // The body is a box that is open below: the hips look out of it.
  // The feet stay on the floor and everything else goes up.
  const shell = shop.loose(shop.group(), 0, 96, 0);
  shop.put(new RoundedBoxGeometry(70, 58, 84, 5, 8), WHITE, [0, 37, 0], shell, { roughness: 0.45 });
  shop.put(new RoundedBoxGeometry(2, 34, 62, 3, 1), DARK, [34.6, 42, 0], shell, { roughness: 0.3 });
  if (!fit.eyes.some((e) => e.kind === 'sonar'))
    for (const s of [-1, 1]) {
      shop.put(new THREE.CylinderGeometry(9, 9, 1.4, 40).rotateZ(Math.PI / 2), '#dff3ff', [36, 44, s * 15], shell, { roughness: 0.3 });
      shop.put(new THREE.CylinderGeometry(4, 4, 1.4, 32).rotateZ(Math.PI / 2), '#16191b', [36.9, 44, s * 14], shell, { roughness: 0.3 });
    }
  shop.loose(shop.put(new RoundedBoxGeometry(70, 5, 84, 3, 2), ORANGE, [0, 6, 0], undefined, { roughness: 0.6 }), 0, 54, 0);

  // Cables from the inside come out of a hole at the back.
  const leave = (uid: string, y: number, z: number) => {
    shop.put(new RoundedBoxGeometry(1.6, 5, 9, 3, 0.8), DARK, [-35, y, z], shell);
    shop.tie(uid, shell, [-36, y, z]);
  };
  for (const [i, { uid }] of fit.eyes.entries()) leave(uid, 52, i * 14);

  const legs = ([1, -1] as const).map((side, n) => {
    const z = -side * BIPED.hip;
    const hipUid = uidOf('hip', n);
    // It hangs upside down in the body.
    const motor = servo(shop, hipUid, itemOf(hipUid), shop.loose(shop.group([0, 0, z]), 0, 66, -side * 26));
    motor.rotation.set(Math.PI, 0, 0);
    leave(hipUid, 34, z * 0.5);
    const hip = shop.loose(shop.group([0, 0, z]), 0, 26, 0);
    // A frame around the servo of the foot.
    shop.put(floorSheet(outline([[-17, -13], [13, -13], [13, 13], [-17, 13]], 5)), WHITE, [0, -5, 0], hip);
    for (const s of [-1, 1]) shop.put(new RoundedBoxGeometry(26, BIPED.leg + 2, 2.6, 2, 1), WHITE, [-4, -5 - (BIPED.leg + 2) / 2, s * 11.7], hip);
    const footUid = uidOf('foot', n);
    const turn = servo(shop, footUid, itemOf(footUid), shop.group([12, -BIPED.leg, 0], hip), 24);
    turn.rotation.set(0, 0, -Math.PI / 2);
    // It leaves the leg at the back and has some length to spare for the hip.
    shop.lead(footUid, hip, [-10.5, -20, 0], [-1, 0.2, 0], [0, 0, 1]);
    shop.tie(footUid, hip, [-23, -14, 0], { spare: 12, loop: [-1, -0.3, 0] });
    shop.tie(footUid, shell, [-38, 16, z * 1.1]);

    const foot = shop.loose(shop.group([0, -BIPED.leg, 0], hip), 0, -26, 0);
    const { long, wide, ahead, ankle } = BIPED;
    shop.put(floorSheet(outline([[ahead + long / 2, wide / 2 - 9], [ahead + long / 2 - 9, wide / 2], [ahead - long / 2, wide / 2], [ahead - long / 2, -wide / 2], [ahead + long / 2 - 9, -wide / 2], [ahead + long / 2, -wide / 2 + 9]], 8), 5), ORANGE, [0, -ankle, 0], foot, { roughness: 0.6 });
    // Two ears hold it, one at the shaft of the servo and one at the back.
    for (const x of [16, -22]) shop.put(ear(), ORANGE, [x, 0, 0], foot, { roughness: 0.6 });
    shop.put(new THREE.CylinderGeometry(2.2, 2.2, 8, 16).rotateZ(Math.PI / 2), '#aeb5ba', [-20, 0, 0], foot, { metalness: 0.8 });
    return { hip, foot };
  });

  let was = '';
  return {
    shop,
    show(robot: Robot) {
      const { steps } = robot as Biped;
      const now = steps.map((s) => `${s.yaw} ${s.roll}`).join();
      if (now === was) return false;
      was = now;
      steps.forEach(({ yaw, roll }, i) => {
        legs[i]!.hip.rotation.y = yaw;
        legs[i]!.foot.rotation.x = roll;
      });
      return true;
    },
  };
}

/** An upright sheet across the robot, round at the top around its axle and wide at the sole. */
function ear(): THREE.BufferGeometry {
  const shape = outline([[-15, 3 - BIPED.ankle], [15, 3 - BIPED.ankle], [8, 8], [-8, 8]], 7);
  return new THREE.ExtrudeGeometry(shape, { depth: 3, bevelEnabled: false, curveSegments: 20 }).translate(0, 0, -1.5).rotateY(Math.PI / 2);
}

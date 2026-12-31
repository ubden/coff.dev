import { BELLY, hipsOf, LEG, PLATES, type Fit, type Legs, type Robot, type Role } from '@coff/robot';
import * as THREE from 'three';
import { drill, floorSheet, outline, rod, servo, sheet, Workshop, type Frame, type ItemOf, type Spot } from './workshop.ts';

const WHITE = '#eceef0';
const DARK = '#343a40';
const ORANGE = '#f2743a';

/** A robot out of a 3D printer that walks. Its origin is in the middle between the hips. */
export function legFrame(fit: Fit, itemOf: ItemOf): Frame {
  const shop = new Workshop();
  const { front, back, wide } = PLATES.legs;
  const cut = 24;
  const deck = () => outline([[front, wide / 2 - cut], [front - cut, wide / 2], [back + cut, wide / 2], [back, wide / 2 - cut], [back, -wide / 2 + cut], [back + cut, -wide / 2], [front - cut, -wide / 2], [front, -wide / 2 + cut]], 8);
  shop.loose(shop.put(floorSheet(deck()), DARK, [0, -BELLY, 0], undefined, { roughness: 0.7 }), 0, -46, 0);

  const count = 1 + Math.max(...fit.joints.map((j) => j.leg ?? 0));
  const legs = hipsOf(count).map(({ at, side }, n) => {
    const uidOf = (role: Role) => fit.joints.find((j) => j.leg === n && j.role === role)?.uid;
    const z = -side;
    // The cable of each servo comes out where the leg leaves room for it.
    const motor = (role: Role, to: THREE.Object3D, at: Spot, out: Spot, along: Spot) => {
      const uid = uidOf(role);
      if (uid === undefined) return undefined;
      const node = servo(shop, uid, itemOf(uid), to);
      shop.lead(uid, to, at, out, along, { spare: role === 'hip' ? 0 : 10, loop: [0, 1, 0] });
      return node;
    };
    const inwards = at[0] < 0 ? 1 : -1;
    motor('hip', shop.loose(shop.group([at[0], 9, -at[1]]), 0, 0, z * 26), [inwards * 17, -20, z * 2], [inwards * 0.6, 0, z * 0.8], [0.8, 0, -inwards * z * 0.6])?.rotation.set(0, at[0] < 0 ? Math.PI : 0, 0);
    const hip = shop.loose(shop.group([at[0], 0, -at[1]]), Math.sign(at[0]) * 34, 0, z * 58);
    // It holds the servo of the hip from above and below.
    for (const y of [11, -BELLY + 3]) shop.put(floorSheet(rod(LEG.hip - 12, 14), 2.6), WHITE, [0, y, 0], hip);
    shop.put(new THREE.BoxGeometry(3, 11 + BELLY, 22), WHITE, [LEG.hip - 12, (14 - BELLY) / 2 - 1, 0], hip);
    const raise = motor('thigh', shop.group([LEG.hip, 0, 11 * z], hip), [-14, 6, -22 * z], [-0.3, 1, 0], [1, 0, 0]);
    raise?.rotation.set((z * Math.PI) / 2, 0, 0);

    const thigh = shop.loose(shop.group([LEG.hip, 0, 0], hip), 26, 0, 0);
    for (const s of [-14, 14]) shop.put(sheet(rod(LEG.thigh, 17)), WHITE, [0, 0, s], thigh);
    shop.axle([0, 0, 0], 31, thigh);
    shop.axle([LEG.thigh * 0.45, 0, 0], 28, thigh, 3);
    const bend = motor('knee', shop.group([LEG.thigh, 0, 11 * z], thigh), [-14, 6, -20 * z], [-0.6, 0.8, 0], [0, 0, 1]);
    // Along the thigh and over the joint of the hip.
    shop.tie(uidOf('knee'), thigh, [LEG.thigh * 0.45, 11, -6 * z]);
    shop.tie(uidOf('knee'), thigh, [8, 11, -4 * z], { spare: 14, loop: [0, 1, 0] });
    bend?.rotation.set((z * Math.PI) / 2, 0, 0);

    const shin = shop.loose(shop.group([LEG.thigh, 0, 0], thigh), 26, 0, 0);
    const ear = () => drill(outline([[-9, -8], [22, -7], [22, 7], [-9, 8]], 7), [0, 0, 2.2]);
    for (const s of [-18, 18]) shop.put(sheet(ear()), DARK, [0, 0, s], shin, { roughness: 0.7 });
    shop.put(new THREE.BoxGeometry(7, 13, 39), DARK, [21, 0, 0], shin, { roughness: 0.7 });
    shop.put(sheet(outline([[19, -8], [44, -7], [LEG.shin - 2, -3], [LEG.shin - 2, 3], [40, 9], [19, 8]], 3), 11), DARK, undefined, shin, { roughness: 0.7 });
    shop.axle([0, 0, 0], 40, shin);
    shop.put(new THREE.SphereGeometry(LEG.foot + 1.2, 24, 18).translate(-1.2, 0, 0), ORANGE, [LEG.shin, 0, 0], shin, { roughness: 0.9 });
    return { hip, thigh, shin };
  });

  let was = '';
  return {
    shop,
    show(robot: Robot) {
      const now = (robot as Legs).legs.map((l) => `${l.yaw} ${l.thigh} ${l.shin}`).join();
      if (now === was) return false;
      was = now;
      (robot as Legs).legs.forEach((leg, i) => {
        const { hip, thigh, shin } = legs[i]!;
        hip.rotation.y = leg.yaw;
        thigh.rotation.z = leg.thigh;
        shin.rotation.z = leg.shin;
      });
      return true;
    },
  };
}

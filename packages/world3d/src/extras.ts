import { PLATES, type Fit, type Robot, type Rover } from '@coff/robot';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { METAL, servo, type Frame, type ItemOf } from './workshop.ts';

const DARK = '#2a2f33';
/** Height of the middle of a fan above its plate. */
const FAN = 34;

/** Puts what a rolling robot carries besides its sensors onto its frame: fans that blow ahead, and a pen. */
export function withExtras(make: (fit: Fit, itemOf: ItemOf) => Frame): (fit: Fit, itemOf: ItemOf) => Frame {
  return (fit, itemOf) => {
    const frame = make(fit, itemOf);
    const { shop } = frame;
    const { front, up } = PLATES[fit.body];
    const fans = (fit.fans ?? []).map((uid, i, all) => {
      const node = shop.loose(shop.group([front - 14, up + FAN, (i - (all.length - 1) / 2) * 62]), 44, 0, 0);
      node.userData.uid = uid;
      shop.put(new THREE.BoxGeometry(6, FAN - 8, 12), DARK, [-6, (8 - FAN) / 2 - 8, 0], node);
      const wide = Math.max(...(itemOf(uid)?.size ?? [20]));
      // One with a frame of its own is a fan already, a bare motor gets a propeller.
      const framed = wide >= 38 && itemOf(uid)?.category !== 'motor';
      if (framed) shop.put(new RoundedBoxGeometry(10, 40, 40, 2, 2), DARK, [0, 0, 0], node, { roughness: 0.6 });
      else shop.put(new THREE.CylinderGeometry(10, 10, 27, 28).rotateZ(Math.PI / 2), '#c3c8cc', [-12, 0, 0], node, METAL);
      shop.lead(uid, node, framed ? [-5, -15, 12] : [-25.5, 2, 0], [-1, 0, 0], [0, 0, 1]);
      const blades = shop.group([8, 0, 0], node);
      shop.put(new THREE.CylinderGeometry(4, 5, 7, 20).rotateZ(-Math.PI / 2), '#ea7b3c', undefined, blades);
      for (let k = 0; k < 3; k++) {
        const blade = shop.group([0, 0, 0], blades);
        blade.rotation.x = (k * 2 * Math.PI) / 3;
        shop.put(new RoundedBoxGeometry(1.4, 22, 11, 2, 0.6).rotateY(0.5), '#ea7b3c', [0, 13, 0], blade, { roughness: 0.45 });
      }
      return blades;
    });
    let pen: THREE.Object3D | undefined;
    let was: boolean | undefined;
    if (fit.pen) {
      const holder = shop.group([0, 0, 0]);
      shop.put(new RoundedBoxGeometry(16, 14, 16, 2, 3), DARK, [0, up - 12, 0], holder);
      servo(shop, fit.pen, itemOf(fit.pen), shop.group([20, up - 6, 0], holder), 16);
      // Its cable goes around the pen and leaves behind the wheels.
      for (const at of [[-1, up - 22, -12], [-12, up - 18, -13], [-26, up - 9, -18]] as const) shop.tie(fit.pen, holder, at);
      pen = shop.group([0, 0, 0], holder);
      shop.put(new THREE.CylinderGeometry(4.6, 4.6, up - 16, 24), '#2f6fd0', [0, 10 + (up - 16) / 2, 0], pen, { roughness: 0.35 });
      shop.put(new THREE.CylinderGeometry(4.6, 0.8, 10, 24), '#dfe3e6', [0, 5.5, 0], pen, METAL);
    }
    if (!fans.length && !pen) return frame;
    return {
      shop,
      show(robot: Robot) {
        const moved = frame.show(robot);
        const { wind, time, writes } = robot as Rover;
        // Quicker than the eye, but always the same way round.
        for (const blades of fans) if (wind) blades.rotation.x = -time * Math.min(26, wind / 60);
        if (!pen || writes === was) return moved || (wind > 0 && fans.length > 0);
        was = writes;
        pen.position.y = writes ? 0 : 8;
        return true;
      },
    };
  };
}

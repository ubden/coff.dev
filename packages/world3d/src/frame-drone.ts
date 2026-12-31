import { DRONE, PLATES, type Drone, type Fit, type Robot } from '@coff/robot';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { METAL, Workshop, type Frame, type ItemOf } from './workshop.ts';

const DARK = '#23282c';
/** Height of the arms, and of the propellers. */
const ARMS = 42;
const TOP = 62;
/** Above this many turns a minute the eye only sees a disc. */
const BLUR = 900;

/** Four arms with a motor and a propeller each. */
export function droneFrame(fit: Fit, _: ItemOf): Frame {
  const shop = new Workshop();
  const { front, wide } = PLATES.drone;
  shop.put(new RoundedBoxGeometry(2 * front - 8, 6, wide - 20, 3, 2.5), DARK, [0, ARMS, 0], undefined, { roughness: 0.6 });
  const arms = fit.wheels.map(({ uid, side, x }, i) => {
    const [ax, az] = [x * DRONE.arm, (side === 'left' ? -1 : 1) * DRONE.arm];
    const arm = shop.loose(shop.group([0, 0, 0]), x * 40, 0, Math.sign(az) * 40);
    arm.userData.uid = uid;
    const long = Math.hypot(ax, az) - 24;
    const beam = shop.put(new RoundedBoxGeometry(long, 6, 11, 2, 2), DARK, [ax / 2 + x * 9, ARMS, az / 2 + Math.sign(az) * 9], arm, { roughness: 0.6 });
    beam.rotation.y = -Math.atan2(az, ax);
    shop.put(new THREE.CylinderGeometry(7, 7, 22, 28), DARK, [ax, ARMS + 3, az], arm);
    shop.put(new THREE.CylinderGeometry(4.3, 4.3, 24, 28), '#c6cbcf', [ax, ARMS + 5, az], arm, METAL);
    const [dx, dz] = [ax / DRONE.arm, az / DRONE.arm];
    shop.lead(uid, arm, [ax - dx * 5, ARMS + 5, az - dz * 5], [-dx, 0.3, -dz], [dx, 0, -dz]);
    shop.tie(uid, arm, [ax * 0.8, ARMS + 4.2, az * 0.8], { side: [dx, 0, -dz] });
    // Its foot.
    shop.put(new THREE.CylinderGeometry(2.6, 3.6, ARMS - 5, 16), '#ea7b3c', [ax, (ARMS - 5) / 2, az], arm, { roughness: 0.6 });
    // The front has other colors, or nobody would know where it looks.
    const color = x > 0 ? '#ea7b3c' : '#4a5258';
    const blades = shop.group([ax, TOP, az], arm);
    shop.put(new THREE.CylinderGeometry(3.4, 4, 5, 20), color, undefined, blades);
    for (const way of [0, Math.PI]) {
      const blade = shop.put(new RoundedBoxGeometry(DRONE.prop - 3, 1.2, 8, 2, 0.6).rotateX(i === 0 || i === 3 ? 0.28 : -0.28).translate(DRONE.prop / 2 + 1, 0, 0), color, [0, 1, 0], blades, { roughness: 0.45 });
      blade.rotation.y = way;
    }
    const disc = shop.put(new THREE.CylinderGeometry(DRONE.prop, DRONE.prop, 0.8, 48), shop.look(color, { transparent: true, opacity: 0.3, depthWrite: false }), [ax, TOP + 1, az], arm);
    disc.castShadow = false;
    return { blades, disc };
  });
  // The cables of what hangs below it go around its side.
  for (const { uid, down } of fit.eyes) if (down) shop.tie(uid, shop.node, [-10, ARMS - 8, -wide / 2 + 3]);
  return {
    shop,
    show(robot: Robot) {
      const { props, turned } = robot as Drone;
      let moved = false;
      arms.forEach(({ blades, disc }, i) => {
        const quick = Math.abs(props[i]!) > BLUR;
        const a = turned[i]! * 2 * Math.PI;
        if (blades.rotation.y !== a) moved = true;
        blades.rotation.y = a;
        disc.visible = quick;
      });
      return moved;
    },
  };
}

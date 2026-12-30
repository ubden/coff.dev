import { AXLES, PLATES, WHEEL, type Fit, type Robot, type Rover } from '@coff/robot';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { motor, wheel } from './frame-wheels.ts';
import { METAL, rod, servo, sheet, Workshop, type Frame, type ItemOf } from './workshop.ts';

const RADIUS = WHEEL.across / 2;
/** From the middle to a wheel, and to the bolt around which a front wheel turns. */
const OUT = 67;
const BOLT = 46;
const DARK = '#2a2f33';
/** The steering arms reach so far back. */
const LEVER = 16;

/** One motor turns both back wheels, a servo steers both front wheels. */
export function carFrame(fit: Fit, itemOf: ItemOf): Frame {
  const shop = new Workshop();
  const { front, back } = PLATES.car;
  const drive = fit.wheels[0]!.uid;
  const steer = fit.joints[0]!.uid;
  // A narrow tub below the plate.
  shop.put(new RoundedBoxGeometry(front - back - 30, 8, 58, 3, 3), DARK, [6, 24, 0], undefined, { roughness: 0.6 });
  for (const x of [front - 24, back + 24]) for (const z of [-22, 22]) shop.put(new THREE.CylinderGeometry(3, 3, 14, 6), '#dcb04a', [x, 35, z], undefined, METAL);
  motor(shop, drive, itemOf, -AXLES / 2, 1, 32);
  shop.axle([-AXLES / 2, RADIUS, 0], 2 * OUT, shop.node, 3);
  const rear = [-1, 1].map((out) => wheel(shop, drive, -AXLES / 2, out, OUT));

  shop.put(new THREE.BoxGeometry(14, 6, 2 * BOLT), DARK, [AXLES / 2, RADIUS, 0]);
  const turning = [-1, 1].map((out) => {
    const bolt = shop.group([AXLES / 2, RADIUS, out * BOLT]);
    shop.put(new THREE.CylinderGeometry(4, 4, 20, 20), '#aeb5ba', undefined, bolt, METAL);
    shop.put(new THREE.BoxGeometry(LEVER, 4, 6), DARK, [-LEVER / 2, 6, 0], bolt);
    shop.axle([0, 0, (out * (OUT - BOLT)) / 2], OUT - BOLT, bolt, 3);
    const hub = wheel(shop, steer, 0, out, OUT - BOLT, bolt);
    return { bolt, hub };
  });
  const link = shop.put(sheet(rod(2 * BOLT, 6), 3).rotateX(Math.PI / 2).rotateY(Math.PI / 2).translate(0, 0, BOLT), '#dfe3e6', [AXLES / 2 - LEVER, RADIUS + 9, 0]);
  const helm = shop.loose(shop.group([AXLES / 2 - LEVER, RADIUS + 26, 0]), 0, 50, 0);
  servo(shop, steer, itemOf(steer), helm, 24);
  const horn = shop.group([0, -28, 0], helm);
  shop.put(new RoundedBoxGeometry(24, 3, 6, 2, 1.4), '#f0efe9', [0, 0, 0], horn);

  let was = NaN;
  return {
    shop,
    show(robot: Robot) {
      const { steered, rolled } = robot as Rover;
      const spin = -((rolled.get(drive) ?? 0) % 1) * 2 * Math.PI;
      for (const node of rear) node.rotation.z = spin;
      for (const { hub } of turning) hub.rotation.z = spin;
      if (steered === was) return false;
      was = steered;
      const a = (steered * Math.PI) / 180;
      for (const { bolt } of turning) bolt.rotation.y = a;
      link.position.set(AXLES / 2 - LEVER * Math.cos(a), RADIUS + 9, LEVER * Math.sin(a));
      horn.rotation.y = a * 1.6;
      return true;
    },
  };
}

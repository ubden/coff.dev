import { PLATES, TRACK, WHEEL, type Fit, type Robot, type Rover } from '@coff/robot';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { METAL, rod, sheet, Workshop, type Frame, type ItemOf, type Spot } from './workshop.ts';

const RADIUS = WHEEL.across / 2;
const YELLOW = '#f0b62c';

/** A gear motor whose shaft comes out at the wheel, `out` is 1 on the right. */
export function motor(shop: Workshop, uid: string, itemOf: ItemOf, x: number, out: number, inner: number, up = RADIUS): THREE.Object3D {
  const node = shop.loose(shop.group([x, up, out * inner]), 0, 0, out * 28);
  node.userData.uid = uid;
  if (itemOf(uid)?.works?.as === 'stepper') {
    shop.put(new THREE.CylinderGeometry(14, 14, 24, 32).rotateX(Math.PI / 2), '#b9bfc4', [0, 0, out * -15], node, { metalness: 0.7, roughness: 0.4 });
    shop.lead(uid, node, [0, 13.5, out * -20], [0, 1, 0], [1, 0, 0]);
  } else {
    shop.put(new RoundedBoxGeometry(64, 18, 22, 3, 3), YELLOW, [-20, 0, out * -13], node);
    shop.put(new THREE.CylinderGeometry(9.5, 9.5, 22, 24).rotateZ(Math.PI / 2), '#c3c8cc', [-62, 0, out * -13], node, METAL);
    shop.lead(uid, node, [-73, 3, out * -13], [-1, 0, 0], [0, 0, 1]);
    shop.tie(uid, node, [-80, 7, out * -13]);
  }
  return node;
}

/** A wheel with its tyre, `out` is 1 on the right and `away` how far it is from the middle. */
export function wheel(shop: Workshop, uid: string, x: number, out: number, away = TRACK / 2, to: THREE.Object3D = shop.node): THREE.Object3D {
  const node = shop.group([x, to === shop.node ? RADIUS : 0, out * away], to);
  if (to === shop.node) shop.loose(node, 0, 0, out * 70);
  node.userData.uid = uid;
  shop.put(new THREE.CylinderGeometry(RADIUS, RADIUS, WHEEL.wide, 48).rotateX(Math.PI / 2), '#1b1d1f', undefined, node, { roughness: 0.9 });
  for (const face of [-1, 1]) {
    const z = face * (WHEEL.wide / 2 + 0.3);
    const disc = (radius: number, thick: number, at: Spot, color: string, more = {}) => shop.put(new THREE.CylinderGeometry(radius, radius, thick, 40).rotateX(Math.PI / 2), color, at, node, more);
    disc(RADIUS - 7, 0.8, [0, 0, z], YELLOW);
    for (let i = 0; i < 5; i++) {
      const a = (i * Math.PI * 2) / 5;
      disc(5.2, 1, [Math.cos(a) * 14.5, Math.sin(a) * 14.5, z + face * 0.3], '#2a2c2e');
    }
    disc(4, 2, [0, 0, z + face * 0.6], '#8f969b', { metalness: 0.8 });
  }
  return node;
}

/** Rollers around a wheel that can roll to its side. They stand at 45 degrees, on opposite corners the same way. */
const ROLLERS = 9;

function mecanumWheel(shop: Workshop, uid: string, x: number, out: number): THREE.Object3D {
  const node = shop.loose(shop.group([x, RADIUS, (out * TRACK) / 2]), 0, 0, out * 70);
  node.userData.uid = uid;
  const wide = WHEEL.wide + 4;
  shop.put(new THREE.CylinderGeometry(RADIUS - 11, RADIUS - 11, wide - 6, 40).rotateX(Math.PI / 2), YELLOW, undefined, node);
  for (const face of [-1, 1]) shop.put(new THREE.CylinderGeometry(RADIUS - 6, RADIUS - 6, 1.6, 40).rotateX(Math.PI / 2), '#59636a', [0, 0, (face * wide) / 2], node, METAL);
  const lean = out * Math.sign(x) * (Math.PI / 4);
  for (let i = 0; i < ROLLERS; i++) {
    const a = (i * 2 * Math.PI) / ROLLERS;
    const spoke = shop.group([0, 0, 0], node);
    spoke.rotation.z = a;
    const roller = shop.put(new THREE.CapsuleGeometry(6, wide - 2, 6, 16).rotateX(Math.PI / 2), '#1b1d1f', [0, RADIUS - 6.4, 0], spoke, { roughness: 0.9 });
    roller.rotation.y = lean;
  }
  shop.put(new THREE.CylinderGeometry(5, 5, wide + 3, 20).rotateX(Math.PI / 2), '#8f969b', undefined, node, { metalness: 0.8 });
  return node;
}

export function wheelFrame(fit: Fit, itemOf: ItemOf): Frame {
  const shop = new Workshop();
  const wheels = fit.wheels.map(({ uid, side, x }) => {
    const out = side === 'left' ? -1 : 1;
    motor(shop, uid, itemOf, x, out, TRACK / 2 - WHEEL.wide / 2);
    const node = fit.body === 'mecanum' ? mecanumWheel(shop, uid, x, out) : wheel(shop, uid, x, out);
    return { uid, node };
  });
  if (fit.wheels.length === 2) {
    // The third point it stands on rolls to all sides.
    const { back } = PLATES.wheels;
    shop.put(new THREE.SphereGeometry(11, 24, 16), '#c9ced3', [back + 26, 11, 0], undefined, { metalness: 0.9, roughness: 0.25 });
    shop.put(new THREE.CylinderGeometry(13, 13, 24, 24), '#26292c', [back + 26, 28, 0]);
  }
  return {
    shop,
    show(robot: Robot) {
      for (const { uid, node } of wheels) node.rotation.z = -(((robot as Rover).rolled.get(uid) ?? 0) % 1) * 2 * Math.PI;
      return false;
    },
  };
}

/** Middles of the first and last wheel of a track, and how many shoes it has. */
const AXLE = 62;
const SHOES = 38;
const BELT = 30;
const ROUND = 2 * Math.PI * RADIUS;
const LOOP = 4 * AXLE + ROUND;

/** A place on the track, so many millimetres along it from the front end of its lower side. */
function along(way: number): { x: number; y: number; a: number } {
  let s = ((way % LOOP) + LOOP) % LOOP;
  if (s < 2 * AXLE) return { x: AXLE - s, y: 0, a: 0 };
  s -= 2 * AXLE;
  if (s < ROUND / 2) return { x: -AXLE - Math.sin(s / RADIUS) * RADIUS, y: RADIUS - Math.cos(s / RADIUS) * RADIUS, a: -s / RADIUS };
  s -= ROUND / 2;
  if (s < 2 * AXLE) return { x: -AXLE + s, y: 2 * RADIUS, a: Math.PI };
  s -= 2 * AXLE;
  return { x: AXLE + Math.sin(s / RADIUS) * RADIUS, y: RADIUS + Math.cos(s / RADIUS) * RADIUS, a: Math.PI - s / RADIUS };
}

export function trackFrame(fit: Fit, itemOf: ItemOf): Frame {
  const shop = new Workshop();
  const { front, back, wide } = PLATES.tracks;
  // A tub between the tracks that carries the motors and the plate above.
  shop.put(new RoundedBoxGeometry(front - back - 24, 34, wide - 22, 3, 4), '#4b5a45', [0, 40, 0], undefined, { roughness: 0.7 });
  const tracks = (['left', 'right'] as const).map((side) => {
    const out = side === 'left' ? -1 : 1;
    const motors = fit.wheels.filter((w) => w.side === side);
    motors.forEach(({ uid }, i) => {
      motor(shop, uid, itemOf, i ? AXLE : -AXLE, out, TRACK / 2 - BELT / 2 - 2);
      // The cable of one in front leaves the tub at the back.
      if (i) shop.tie(uid, shop.node, [back + 11, 46, out * 12]);
    });
    const node = shop.loose(shop.group([0, 0, (out * TRACK) / 2]), 0, 0, out * 80);
    node.userData.uid = motors[0]?.uid;
    shop.put(sheet(rod(2 * AXLE, 2 * RADIUS - 9), BELT - 4).translate(-AXLE, 0, 0), '#24282b', [0, RADIUS, 0], node, { roughness: 0.9 });
    const turning: THREE.Object3D[] = [];
    const wheel = (x: number, y: number, r: number, color: string, holes: number) => {
      const hub = shop.group([x, y, (out * BELT) / 2], node);
      shop.put(new THREE.CylinderGeometry(r, r, 5, 40).rotateX(Math.PI / 2), color, undefined, hub, { roughness: 0.6 });
      for (let i = 0; i < holes; i++) {
        const a = (i * Math.PI * 2) / holes;
        shop.put(new THREE.CylinderGeometry(r * 0.17, r * 0.17, 5.6, 16).rotateX(Math.PI / 2), '#20252a', [Math.cos(a) * r * 0.6, Math.sin(a) * r * 0.6, 0], hub);
      }
      shop.put(new THREE.CylinderGeometry(r * 0.22, r * 0.22, 8, 20).rotateX(Math.PI / 2), '#aeb5ba', undefined, hub, METAL);
      hub.userData.radius = r;
      turning.push(hub);
    };
    for (const x of [-AXLE, AXLE]) wheel(x, RADIUS, RADIUS - 6, '#6b7f5f', 6);
    for (const x of [-26, 0, 26]) wheel(x, 15, 11, '#5b6d52', 4);
    const shoes = new THREE.InstancedMesh(new RoundedBoxGeometry(LOOP / SHOES - 1.6, 4, BELT, 2, 1), shop.look('#31363a', { roughness: 0.85 }), SHOES);
    shoes.castShadow = shoes.receiveShadow = true;
    shoes.frustumCulled = false;
    node.add(shoes);
    return { uid: motors[0]?.uid ?? '', shoes, turning, way: NaN };
  });
  const matrix = new THREE.Matrix4();
  return {
    shop,
    show(robot: Robot) {
      let moved = false;
      for (const track of tracks) {
        const way = ((robot as Rover).rolled.get(track.uid) ?? 0) * ROUND;
        if (way === track.way) continue;
        track.way = way;
        moved = true;
        // The lower side goes back while the robot goes ahead.
        for (let i = 0; i < SHOES; i++) {
          const { x, y, a } = along(way + (i * LOOP) / SHOES);
          track.shoes.setMatrixAt(i, matrix.makeRotationZ(a).setPosition(x + Math.sin(a) * -1.5, y + Math.cos(a) * 1.5, 0));
        }
        track.shoes.instanceMatrix.needsUpdate = true;
        for (const hub of track.turning) hub.rotation.z = -(way / (hub.userData.radius as number)) % (2 * Math.PI);
      }
      return moved;
    },
  };
}

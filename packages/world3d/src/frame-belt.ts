import { BELT, SLOPE, type Belt, type Fit, type Robot } from '@coff/robot';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { motor } from './frame-wheels.ts';
import { drill, floorSheet, METAL, outline, rod, servo, sheet, Workshop, type Frame, type ItemOf, type Spot } from './workshop.ts';

const HALF = BELT.long / 2;
const SIDE = BELT.wide / 2;
const RADIUS = BELT.roller / 2;
/** Height of the axles of both rollers. */
const AXLE = BELT.up - RADIUS;
/** The belt runs from one roller to the other; these are the middles of the rollers. */
const FAR = HALF - RADIUS;
const LOOP = 4 * FAR + 2 * Math.PI * RADIUS;
/** Light marks on the belt, so that one can see it move. */
const MARKS = 30;
const PROFILE = '#c4cacf';
const ACRYL = { transparent: true, opacity: 0.38, roughness: 0.15 } as const;

/** A place on the belt, so many millimetres along it from the start of its upper side, and how it is turned. */
function along(way: number): { x: number; y: number; a: number } {
  let s = ((way % LOOP) + LOOP) % LOOP;
  if (s < 2 * FAR) return { x: -FAR + s, y: BELT.up, a: 0 };
  s -= 2 * FAR;
  if (s < Math.PI * RADIUS) return { x: FAR + Math.sin(s / RADIUS) * RADIUS, y: AXLE + Math.cos(s / RADIUS) * RADIUS, a: -s / RADIUS };
  s -= Math.PI * RADIUS;
  if (s < 2 * FAR) return { x: FAR - s, y: AXLE - RADIUS, a: Math.PI };
  s -= 2 * FAR;
  return { x: -FAR - Math.sin(s / RADIUS) * RADIUS, y: AXLE - Math.cos(s / RADIUS) * RADIUS, a: Math.PI - s / RADIUS };
}

/** A conveyor: the row where cubes wait, the belt with its rails, an arm for each servo and a box at each way out. */
export function beltFrame(fit: Fit, itemOf: ItemOf): Frame {
  const shop = new Workshop();
  const wood = shop.wood();
  const box = (size: Spot, look: string | THREE.Material | THREE.Material[], at: Spot, to?: THREE.Object3D, more?: Parameters<Workshop['put']>[4]) => shop.put(new THREE.BoxGeometry(...size), look, at, to, more);

  // Two profiles with their feet carry both rollers.
  for (const side of [-1, 1]) {
    const z = side * (SIDE + 6);
    const beam = shop.loose(shop.group([0, 0, z]), 0, 0, side * 46);
    shop.put(new RoundedBoxGeometry(BELT.long - 6, 20, 7, 2, 2), PROFILE, [0, AXLE, 0], beam, METAL);
    box([BELT.long - 6, 3, 1], '#8d959b', [0, AXLE, side * 3.6], beam, METAL);
    for (const x of [-HALF + 55, 0, HALF - 55]) {
      box([14, AXLE - 8, 7], PROFILE, [x, (AXLE - 8) / 2, 0], beam, METAL);
      shop.put(new RoundedBoxGeometry(26, 3, 22, 2, 1.2), '#2a2d30', [x, 1.5, side * 4], beam);
    }
  }
  for (const x of [-FAR, FAR]) shop.axle([x, AXLE, 0], BELT.wide + 24, shop.node, 3);
  const rollers = [-FAR, FAR].map((x) => {
    const node = shop.group([x, AXLE, 0]);
    shop.put(new THREE.CylinderGeometry(RADIUS - 1.6, RADIUS - 1.6, BELT.wide + 3, 40).rotateX(Math.PI / 2), '#9aa2a8', undefined, node, METAL);
    for (const side of [-1, 1]) for (let i = 0; i < 3; i++) shop.put(new THREE.CylinderGeometry(2.4, 2.4, 1, 12).rotateX(Math.PI / 2), '#33383c', [Math.cos((i * 2 * Math.PI) / 3) * 8, Math.sin((i * 2 * Math.PI) / 3) * 8, side * (SIDE + 2)], node);
    return node;
  });
  shop.put(sheet(rod(2 * FAR, BELT.roller), BELT.wide).translate(-FAR, 0, 0), '#1d2022', [0, AXLE, 0], undefined, { roughness: 0.95 });
  const marks = new THREE.InstancedMesh(new THREE.BoxGeometry(2.2, 0.7, BELT.wide - 3), shop.look('#4a5157', { roughness: 0.9 }), MARKS);
  marks.receiveShadow = true;
  marks.frustumCulled = false;
  shop.node.add(marks);

  // The motor sits on the axle at the far end, behind the belt.
  const drive = fit.wheels[0]!.uid;
  const motored = motor(shop, drive, itemOf, FAR, -1, SIDE + 14, AXLE);
  if (itemOf(drive)?.works?.as !== 'stepper') shop.lead(drive, motored, [-50, -5, 2], [0, -0.3, -1], [1, 0, 0]);
  shop.ties.set(drive, [{ node: shop.node, at: [FAR - 58, 2, -SIDE - 30] }]);

  // The slope where cubes wait, a little higher at its beginning.
  const row = shop.loose(shop.group([-HALF - 4, BELT.up - 2, 0]), -60, 0, 0);
  row.rotation.z = -Math.atan(SLOPE);
  const long = 290;
  box([long, 3, 44], wood[0]!, [-long / 2, 0, 0], row);
  for (const side of [-1, 1]) box([long, 14, 3], wood[0]!, [-long / 2, 5, side * 20.5], row);
  for (const [x, tall] of [[-long + 30, BELT.up + long * SLOPE - 12], [-90, BELT.up + 7]] as const) shop.loose(box([5, tall, 40], wood[0]!, [-HALF + x, tall / 2, 0]), -60, 0, 0);

  // Rails keep everything on the belt until its way out.
  const gates = fit.joints.length;
  const edges = [-HALF + 4, ...BELT.gates.slice(0, gates).flatMap((x) => [x, x + BELT.opening]), HALF - 4];
  const rail = (from: number, to: number, side: number) => {
    const node = shop.loose(shop.group([(from + to) / 2, BELT.up + 9, side * (SIDE + 3)]), 0, 26, side * 24);
    shop.put(new RoundedBoxGeometry(to - from, 7, 2.4, 2, 1), PROFILE, undefined, node, METAL);
    for (const x of to - from > 80 ? [-1, 1] : [0]) box([4, 24, 2], PROFILE, [x * ((to - from) / 2 - 14), -11, side * 1.6], node, METAL);
  };
  rail(edges[0]!, edges.at(-1)!, -1);
  for (let i = 0; i < edges.length; i += 2) rail(edges[i]!, edges[i + 1]!, 1);

  // An arm for each servo, on a bridge behind the belt.
  const arms = fit.joints.map(({ uid }, i) => {
    const x = BELT.gates[i]!;
    const stand = shop.loose(shop.group([x, 0, -BELT.hinge]), 0, 40, -40);
    shop.put(floorSheet(outline([[-22, -8], [14, -8], [14, 14], [-22, 14]], 4)), wood, [0, BELT.up - 14, 0], stand);
    box([5, BELT.up - 14, 14], wood[0]!, [-19, (BELT.up - 14) / 2, -5], stand);
    servo(shop, uid, itemOf(uid), stand, 20).position.set(0, BELT.up + 3, 0);
    const side = [1, 0, 0] as const;
    shop.lead(uid, stand, [-9, BELT.up - 6, -6], [0, 0, -1], side);
    for (const [y, z] of [[BELT.up - 9, -17], [4, -20]] as const) shop.tie(uid, stand, [-9, y, z], { side });
    const arm = shop.group([0, BELT.up + 5, 0], stand);
    shop.put(sheet(drill(outline([[-8, 0], [BELT.arm, 0], [BELT.arm, 15], [-8, 20]], 4)), 5), '#ea7b3c', [0, 0, 0], arm, { roughness: 0.55 });
    shop.put(new THREE.CylinderGeometry(7, 7, 6, 28), '#f0efe9', [0, 0, 0], arm);
    return arm;
  });

  // Ramps and boxes.
  const outs = [...BELT.gates.slice(0, gates).map((x) => ({ x: x + 56, z: SIDE, end: false })), { x: HALF, z: 0, end: true }];
  for (const { x, z, end } of outs) {
    const out = shop.loose(shop.group([x, 0, z]), end ? 70 : 0, 0, end ? 0 : 70);
    if (!end) out.rotation.y = -Math.PI / 2;
    const [deep, wide] = [BELT.box[1], BELT.box[0]];
    const slope = Math.atan2(BELT.drop, BELT.ramp);
    const ramp = shop.group([8, BELT.up - 5, 0], out);
    ramp.rotation.z = -slope;
    const down = (BELT.ramp - 6) / Math.cos(slope);
    box([down, 2.4, wide - 16], '#dfe3e6', [down / 2, 0, 0], ramp, { metalness: 0.5, roughness: 0.4 });
    for (const side of [-1, 1]) box([down, 12, 2], '#dfe3e6', [down / 2, 5, side * (wide / 2 - 8)], ramp, { metalness: 0.5, roughness: 0.4 });
    const bin = shop.group([BELT.ramp + deep / 2, 0, 0], out);
    box([deep, 3, wide], wood[0]!, [0, 1.5, 0], bin);
    const tall = 34;
    for (const side of [-1, 1]) {
      box([deep, tall, 2.4], '#9fc6d8', [0, tall / 2 + 1, side * (wide / 2 - 1.2)], bin, ACRYL);
      box([2.4, tall, wide - 5], '#9fc6d8', [side * (deep / 2 - 1.2), tall / 2 + 1, 0], bin, ACRYL);
    }
  }

  // A bridge for each sensor that looks down; one that looks across stands behind the belt.
  for (const eye of fit.eyes) {
    const bridge = shop.loose(shop.group([eye.at[0], 0, 0]), 0, 46, 0);
    const high = BELT.up + (eye.kind === 'sonar' || eye.kind === 'beam' ? BELT.far : BELT.near) + 5;
    // The cable goes over the end of the bridge and down behind its leg.
    const ways = eye.down ? [[high + 6, -SIDE - 8], [high + 5, -SIDE - 18], [high - 8, -SIDE - 19], [14, -SIDE - 19], [4, -SIDE - 21]] : [[BELT.up - 20, -BELT.aside - 15], [4, -BELT.aside - 16]];
    for (const [y, z] of ways) shop.tie(eye.uid, bridge, [0, y!, z!], { side: [1, 0, 0] });
    if (!eye.down) box([22, BELT.up + 2, 4], wood[0]!, [0, (BELT.up + 2) / 2, -BELT.aside - 6], bridge);
    else {
      for (const side of [-1, 1]) box([12, high, 4], wood[0]!, [0, high / 2, side * (SIDE + 13)], bridge);
      box([12, 4, BELT.wide + 30], wood[0]!, [0, high + 2, 0], bridge);
    }
  }

  let was = NaN;
  let stood = '';
  const matrix = new THREE.Matrix4();
  return {
    shop,
    show(robot: Robot) {
      const belt = robot as Belt;
      let changed = false;
      if (belt.moved !== was) {
        was = belt.moved;
        for (let i = 0; i < MARKS; i++) {
          const { x, y, a } = along(was + (i * LOOP) / MARKS);
          marks.setMatrixAt(i, matrix.makeRotationZ(a).setPosition(x, y, 0));
        }
        marks.instanceMatrix.needsUpdate = true;
        for (const roller of rollers) roller.rotation.z = -(was / RADIUS) % (2 * Math.PI);
      }
      const now = belt.arms.join();
      if (now !== stood) {
        stood = now;
        changed = true;
        arms.forEach((arm, i) => (arm.rotation.y = ((belt.arms[i]! - 90) * Math.PI) / 180));
      }
      return changed;
    },
  };
}

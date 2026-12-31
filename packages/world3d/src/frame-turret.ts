import { TURRET, type Fit, type Robot, type Role, type Turret } from '@coff/robot';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { BRASS, drill, floorSheet, METAL, outline, rounded, servo, sheet, Workshop, type Frame, type ItemOf, type Spot } from './workshop.ts';

/** Height of the turntable. */
const TABLE = 33;
const AXLE = TURRET.up - TABLE;
/** Between the two sheets that carry the head. */
const APART = 27;
const TOY = '#ea7b3c';
const DARK = '#2a2f33';
const TUBE = { transparent: true, opacity: 0.32, roughness: 0.15 } as const;

/** A round table that a servo turns, with a head on it that another one lifts. What the head carries depends on the circuit. */
export function turretFrame(fit: Fit, itemOf: ItemOf): Frame {
  const shop = new Workshop();
  const wood = shop.wood();
  const uidOf = (role: Role) => fit.joints.find((j) => j.role === role)?.uid;
  const along = (radius: number, long: number, look: string | THREE.Material, at: Spot, to: THREE.Object3D, more = {}, inner = 0) =>
    shop.put(inner ? tube(radius, inner, long) : new THREE.CylinderGeometry(radius, radius, long, 40).rotateZ(Math.PI / 2), look, at, to, more);

  // Two plates with the first servo between them.
  shop.put(floorSheet(rounded(124, 124, 16)), wood);
  const floor = shop.loose(shop.put(floorSheet(drill(rounded(108, 108, 14), [0, 0, 9])), wood, [0, 25, 0]), 0, 14, 0);
  for (const x of [-45, 45]) for (const z of [-45, 45]) shop.put(new THREE.CylinderGeometry(3, 3, 22, 6), BRASS, [x, 14, z], undefined, METAL);
  const pan = uidOf('pan')!;
  servo(shop, pan, itemOf(pan), shop.loose(shop.group([0, 30, 0]), 0, 7, 0), 24);
  shop.tie(pan, shop.node, [-66, 5, 0]);

  const table = shop.loose(shop.group([0, TABLE, 0]), 0, 26, 0);
  shop.put(new THREE.CylinderGeometry(48, 48, 3, 64), wood[0]!, [0, 1.5, 0], table);
  const cheek = () => drill(outline([[-34, 3], [32, 3], [16, AXLE - 14], [11, AXLE + 10], [-11, AXLE + 10], [-17, AXLE - 14]], 7), [0, AXLE, 5], [0, 30, 11]);
  for (const side of [-1, 1]) shop.loose(shop.put(sheet(cheek()), wood, [0, 0, side * APART], table), 0, 0, side * 24);
  shop.put(new THREE.BoxGeometry(3, 26, 2 * APART - 3), wood[0]!, [-26, 16, 0], table);
  /** From the back of the turntable over the edge of the sheet below it, long enough for a turn to both sides. */
  const leave = (uid: string | undefined, z: number) => {
    shop.tie(uid, table, [-46, 8, z], { spare: 64, loop: 'round' });
    shop.tie(uid, floor, [-59, 8, z]);
  };
  const tilt = uidOf('tilt');
  if (tilt) {
    servo(shop, tilt, itemOf(tilt), shop.loose(shop.group([0, AXLE, APART + 1.5], table), 0, 0, 58)).rotation.x = -Math.PI / 2;
    leave(tilt, 24);
  }
  const looks = fit.eyes.some((e) => e.kind !== 'light');
  const lights = fit.eyes.some((e) => e.kind === 'light') || !!fit.cell;
  if (looks) {
    // The sensors stand on a shelf in front.
    const shelf = shop.group([0, 0, 0], table);
    shop.put(floorSheet(outline([[14, -54], [36, -54], [42, 0], [36, 54], [14, 54]], 5)), wood, [0, TURRET.eyes - TABLE - 16, 0], shelf);
    for (const side of [-1, 1]) shop.put(new THREE.BoxGeometry(4, TURRET.eyes - TABLE - 16, 10), wood[0]!, [24, (TURRET.eyes - TABLE - 16) / 2, side * 20], shelf);
  }

  // The head nods on its axle.
  const head = shop.loose(shop.group([0, AXLE, 0], table), 0, 46, 0);
  shop.axle([0, 0, 0], 2 * APART + 10, head, 3);
  // What sits on the head has some cable to spare for its nods. Everything goes over the brace of the table.
  const down = (uid: string, z: number, from?: Spot) => {
    if (from) shop.tie(uid, head, from, { spare: 26, loop: [-1, -0.3, 0] });
    shop.tie(uid, table, [-27, 33, z]);
    leave(uid, z);
  };
  const watch = [...fit.eyes.map((e) => e.uid), ...(fit.cell ? [fit.cell] : [])];
  const beside = (uid: string) => (watch.indexOf(uid) - (watch.length - 1) / 2) * 7;
  for (const { uid, kind, at, raised = 0 } of fit.eyes) {
    const z = beside(uid);
    if (kind === 'light') {
      // Around the side of its board and down behind it.
      const side = at[1] > 0 ? -33 : 33;
      const up = 58 + Math.sign(raised) * 13;
      for (const way of [[25, up, side], [12, up, side], [12, 36, side / 3], [-13, 10, z]] as const) shop.tie(uid, head, way);
      down(uid, z, [-13, -9, z]);
    } else {
      // From the shelf down behind it.
      shop.tie(uid, table, [9, TURRET.eyes - TABLE - 7, at[1] * -0.6]);
      shop.tie(uid, table, [1, 20, z]);
      down(uid, z);
    }
  }
  if (fit.cell) {
    const z = beside(fit.cell);
    shop.tie(fit.cell, head, [18, -43, z]);
    down(fit.cell, z, [-13, -9, z]);
  }
  const push = uidOf('push');
  let slide: THREE.Object3D | undefined;
  let horn: THREE.Object3D | undefined;
  const waiting: THREE.Object3D[] = [];
  if (push) {
    const [from, to] = [-34, TURRET.barrel];
    along(15, to - from, '#e8ecef', [(from + to) / 2, 0, 0], head, { roughness: 0.4 }, 11.5);
    // Toys that throw something have a bright end.
    along(17, 12, TOY, [to - 6, 0, 0], head, { roughness: 0.5 }, 11.5);
    // The balls wait in a tube above it.
    const store = shop.loose(shop.group([-8, 14, 0], head), 0, 44, 0);
    shop.put(new THREE.CylinderGeometry(12.5, 12.5, 66, 32, 1, true), shop.look('#9fc6d8', { ...TUBE, side: THREE.DoubleSide }), [0, 33, 0], store);
    for (let i = 0; i < 3; i++) waiting.push(shop.put(new THREE.SphereGeometry(TURRET.ball / 2, 24, 16), TOY, [0, 11 + i * 20.5, 0], store, { roughness: 0.95 }));
    slide = shop.group([from, 0, 0], head);
    along(9, 14, '#59636a', [0, 0, 0], slide);
    along(3, 26, '#aeb5ba', [-18, 0, 0], slide, METAL);
    along(8, 4, '#59636a', [-32, 0, 0], slide);
    // A servo at the back draws it with its horn.
    const back = shop.loose(shop.group([-44, -24, -8], head), -30, -10, 0);
    servo(shop, push, itemOf(push), back).rotation.x = -Math.PI / 2;
    Object.assign(shop.leads.get(push)!, { spare: 26, loop: [-1, -0.3, 0] });
    leave(push, 12);
    horn = shop.group([0, 0, 4], back);
    shop.put(new RoundedBoxGeometry(5, 24, 2.4, 2, 1.1), '#f0efe9', [0, 10, 0], horn);
    shop.put(new THREE.BoxGeometry(30, 4, 24), wood[0]!, [-32, -17, 0], head);
  } else if (lights) {
    // An upright board that carries a solar cell, and above it a cross between the light sensors: its shadow tells them where the light is.
    shop.put(new RoundedBoxGeometry(4, 78, 78, 3, 2), wood[0]!, [18, 0, 0], head);
    shop.put(new THREE.BoxGeometry(24, 12, 30), '#59636a', [4, 0, 0], head);
    shop.put(new RoundedBoxGeometry(4, 54, 58, 3, 2), wood[0]!, [18, 64, 0], head);
    shop.put(new THREE.BoxGeometry(30, 50, 2), DARK, [34, 64, 0], head);
    if (fit.eyes.filter((e) => e.kind === 'light').length > 2) shop.put(new THREE.BoxGeometry(30, 2, 54), DARK, [34, 64, 0], head);
  } else if (tilt || fit.laser) {
    shop.put(new RoundedBoxGeometry(58, 22, 30, 3, 4), '#e8ecef', [10, 0, 0], head, { roughness: 0.4 });
    along(10, 6, '#59636a', [40, 0, 0], head);
  }
  if (fit.laser) {
    // A brass tube in a clamp below the barrel.
    const clamp = shop.loose(shop.group([0, -TURRET.below, 0], head), 34, -8, 0);
    clamp.userData.uid = fit.laser.uid;
    along(3.2, 26, BRASS, [TURRET.laser - 13, 0, 0], clamp, METAL);
    along(1.4, 0.6, '#5a1410', [TURRET.laser + 0.2, 0, 0], clamp);
    shop.put(new THREE.BoxGeometry(12, 10, 10), '#23272a', [TURRET.laser - 20, 2, 0], clamp);
    shop.lead(fit.laser.uid, clamp, [TURRET.laser - 26, 2, 0], [-1, 0, 0], [0, 0, 1]);
    down(fit.laser.uid, -8, [-12, -16, -8]);
  }
  const wheels = (fit.throwers ?? []).slice(0, 2).map((uid, i) => {
    const side = i ? 1 : -1;
    const node = shop.loose(shop.group([TURRET.barrel - 26, 0, side * 27], head), 0, 0, side * 40);
    node.userData.uid = uid;
    shop.put(new THREE.CylinderGeometry(10, 10, 25, 32), '#c3c8cc', [0, -22, 0], node, METAL);
    shop.lead(uid, node, [0, -34, 0], [0, -1, 0], [1, 0, 0]);
    down(uid, side * 20, [-10, -30, side * 18]);
    const wheel = shop.group([0, 0, 0], node);
    shop.put(new THREE.CylinderGeometry(15, 15, 12, 40), '#2a2d30', undefined, wheel, { roughness: 0.9 });
    for (let k = 0; k < 3; k++) shop.put(new THREE.CylinderGeometry(3, 3, 0.8, 16), '#dfe3e6', [Math.cos(k * 2.094) * 8, 6.2, Math.sin(k * 2.094) * 8], wheel);
    return { wheel, side };
  });

  let was = '';
  return {
    shop,
    show(robot: Robot) {
      const turret = robot as Turret;
      if (turret.spinning) for (const { wheel, side } of wheels) wheel.rotation.y = side * turret.time * Math.min(40, turret.spinning / 9.55);
      const now = `${turret.yaw} ${turret.pitch} ${turret.drawn} ${Math.min(turret.left, waiting.length)}`;
      if (now === was) return false;
      was = now;
      table.rotation.y = turret.yaw;
      head.rotation.z = turret.pitch;
      slide?.position.setX(-34 - 16 * turret.drawn);
      if (horn) horn.rotation.z = 0.7 * (turret.drawn * 2 - 1);
      waiting.forEach((ball, i) => (ball.visible = i < turret.left));
      return true;
    },
  };
}

/** A pipe along the robot. */
function tube(outer: number, inner: number, long: number): THREE.BufferGeometry {
  const ring = new THREE.Shape().absarc(0, 0, outer, 0, Math.PI * 2, false);
  ring.holes.push(new THREE.Path().absarc(0, 0, inner, 0, Math.PI * 2, true));
  return new THREE.ExtrudeGeometry(ring, { depth: long, bevelEnabled: false, curveSegments: 40 }).translate(0, 0, -long / 2).rotateY(Math.PI / 2);
}

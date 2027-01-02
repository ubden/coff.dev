import { spotsOf, type OwnShape } from '@coff/project';
import { Built, frameOf, framesOf, restOf, type Fit, type Robot } from '@coff/robot';
import * as THREE from 'three';
import { Workshop, type Frame } from './workshop.ts';

const PLAIN = '#b9bfc4';

/** Twelve numbers in rows, as the robot works with them, for the drawing. */
const matrixOf = (f: readonly number[]): THREE.Matrix4 => new THREE.Matrix4().set(f[0]!, f[1]!, f[2]!, f[3]!, f[4]!, f[5]!, f[6]!, f[7]!, f[8]!, f[9]!, f[10]!, f[11]!, 0, 0, 0, 1);

/** Draws a robot that a person brought along: each link hangs where its joint has it. */
export function ownFrame(fit: Fit): Frame {
  const { robot, moves } = fit.own!;
  const shop = new Workshop();
  // Up is z in the description of a robot and y in the scene.
  const body = shop.group([0, restOf(robot).up, 0]);
  const turned = shop.group([0, 0, 0], body);
  turned.rotation.x = -Math.PI / 2;
  const geometries = robot.meshes.map((mesh) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(spotsOf(mesh), 3));
    geometry.computeVertexNormals();
    return geometry;
  });
  const shapeOf = ({ box, cylinder, ball, mesh, scale }: OwnShape): THREE.BufferGeometry | undefined => {
    if (box) return new THREE.BoxGeometry(...box);
    if (cylinder) return new THREE.CylinderGeometry(cylinder[0], cylinder[0], cylinder[1], 40).rotateX(Math.PI / 2);
    if (ball) return new THREE.SphereGeometry(ball, 28, 18);
    return mesh === undefined ? undefined : geometries[mesh]!.clone().scale(...(scale ?? [1, 1, 1]));
  };
  const links = robot.links.map((link, i) => {
    const node = shop.group([0, 0, 0], turned);
    node.matrixAutoUpdate = false;
    const joint = robot.joints.findIndex((j) => j.to === i);
    const uid = moves.find((m) => m.joint === joint)?.uid ?? fit.eyes.find((e) => e.link === i)?.uid;
    if (uid) node.userData.uid = uid;
    for (const shape of link.shapes) {
      const geometry = shapeOf(shape);
      if (!geometry) continue;
      // A mirror turns the surfaces inside out.
      const mirrored = (shape.scale ?? [1]).reduce((sign, v) => sign * v, 1) < 0;
      const part = shop.put(geometry, shape.color ?? PLAIN, undefined, node, { roughness: 0.55, ...((mirrored || shape.mesh !== undefined) && { side: THREE.DoubleSide }) });
      part.applyMatrix4(matrixOf(frameOf(shape.at, shape.turned)));
    }
    return node;
  });
  for (const geometry of geometries) geometry.dispose();
  const put = (frames: readonly (readonly number[])[]) => links.forEach((node, i) => frames[i] && (node.matrix.copy(matrixOf(frames[i])), (node.matrixWorldNeedsUpdate = true)));
  put(framesOf(robot, []));
  let last = '';
  return {
    shop,
    show(own: Robot) {
      if (!(own instanceof Built)) return false;
      const now = own.moved.join();
      if (now === last) return false;
      last = now;
      put(own.frames);
      return true;
    },
  };
}

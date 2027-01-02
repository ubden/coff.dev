import type { Motion } from '@coff/project';
import type { Heap, Thing } from '@coff/robot';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { LOOKS } from './ground.ts';

/** Millimetres a second squared. */
const FALLS = 9810;
/** Seconds after which a thing that fell off a table is not drawn any more. */
const GONE = 0.45;

/** The height of a thing. A ball is as high as it is wide. */
export const tallOf = ({ free }: Thing): number => (free.kind === 'ball' ? free.size : free.tall);

/** Balls, boxes and cans on the floor. */
export class Rolling {
  readonly node = new THREE.Group();
  private shown: readonly Thing[] = [];

  /** Puts each where it is now. `held`: the one in the hand of the person. True when one has moved. */
  show(heap: Heap | undefined, held?: number): boolean {
    const things = heap?.things ?? [];
    let moved = false;
    if (things !== this.shown) {
      this.clear();
      things.forEach((thing, index) => {
        const node = meshOf(thing);
        node.userData.taken = { what: 'free', index };
        this.node.add(node);
      });
      this.shown = things;
      moved = true;
    }
    things.forEach((thing, i) => {
      if (held === i) return;
      const node = this.node.children[i]!;
      const down = thing.fell === undefined ? 0 : 0.5 * FALLS * thing.fell ** 2;
      const at = new THREE.Vector3(thing.x, tallOf(thing) / 2 - down, -thing.y);
      const way = at.clone().sub(node.position).setY(0);
      if (at.equals(node.position) && node.rotation.y === thing.a) return;
      moved = true;
      node.visible = (thing.fell ?? 0) < GONE;
      // A ball turns as far as it has come. A hand carries it without rolling it.
      const far = way.length();
      if (thing.free.kind === 'ball' && far > 0 && far < thing.free.size) {
        const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(way.z, 0, -way.x).normalize(), (2 * far) / thing.free.size);
        node.quaternion.premultiply(turn);
      } else if (thing.free.kind !== 'ball') node.rotation.y = thing.a;
      node.position.copy(at);
    });
    return moved;
  }

  clear(): void {
    for (const child of [...this.node.children]) {
      child.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      });
      this.node.remove(child);
    }
    this.shown = [];
  }
}

function meshOf(thing: Thing): THREE.Object3D {
  const { kind, size, look } = thing.free;
  const tall = tallOf(thing);
  const node = new THREE.Group();
  const add = (geometry: THREE.BufferGeometry, color: string, roughness: number, more: THREE.MeshStandardMaterialParameters = {}) => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness, ...more }));
    mesh.castShadow = mesh.receiveShadow = true;
    node.add(mesh);
  };
  const r = size / 2;
  if (kind === 'ball') {
    add(new THREE.SphereGeometry(r, 40, 28), LOOKS[look], 0.45);
    // Two rings show that it rolls.
    for (const turn of [0, Math.PI / 2]) add(new THREE.TorusGeometry(r * 0.995, r * 0.035, 8, 60).rotateY(turn), '#f4f1e8', 0.5);
  } else if (kind === 'can') {
    add(new THREE.CylinderGeometry(r * 0.985, r * 0.985, tall * 0.84, 48), LOOKS[look], 0.4);
    for (const side of [-1, 1]) add(new THREE.CylinderGeometry(side < 0 ? r : r * 0.9, side < 0 ? r * 0.9 : r, tall * 0.08, 48).translate(0, -side * tall * 0.46, 0), '#c8ccd0', 0.3, { metalness: 0.8 });
  } else {
    add(new RoundedBoxGeometry(size, tall, size, 3, Math.min(3, size / 12, tall / 12)), LOOKS[look], 0.75);
    add(new THREE.BoxGeometry(size * 0.16, tall + 0.6, size + 0.6), '#d9c9a3', 0.6);
  }
  return node;
}

/** Grams in a cubic millimetre of steel. */
const STEEL = 7.85e-3;

/** The load on a robot: a block of steel as large as it weighs, on a post. `up`: the height of the plate. */
export function cargo({ grams, high, ahead = 0 }: NonNullable<Motion['load']>, up: number): THREE.Mesh[] {
  const side = Math.cbrt(grams / STEEL);
  const look = { color: '#8f979d', metalness: 0.75, roughness: 0.4 };
  const block = new THREE.Mesh(new RoundedBoxGeometry(side, side, side, 3, Math.min(2, side / 8)), new THREE.MeshStandardMaterial(look));
  block.position.set(ahead, up + high, 0);
  const long = high - side / 2;
  const all: THREE.Mesh[] = [block];
  if (long > 1) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(4, 4, long, 20), new THREE.MeshStandardMaterial({ ...look, color: '#b9bfc4' }));
    post.position.set(ahead, up + long / 2, 0);
    all.push(post);
  }
  for (const mesh of all) mesh.castShadow = mesh.receiveShadow = true;
  return all;
}

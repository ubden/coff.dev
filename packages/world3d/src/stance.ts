import type { Walker } from '@coff/robot';
import * as THREE from 'three';

/** With less than this many millimetres left it can tip over at any moment. */
const NARROW = 8;
const MOST = 10;

/** On the floor: the figure between the feet of a robot with legs, and its centre of gravity. It stands while the point is inside. */
export class Stance {
  readonly node = new THREE.Group();
  private readonly area: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly edge: THREE.LineLoop<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  private readonly dot: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;

  constructor() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MOST * 3), 3));
    geometry.setIndex(Array.from({ length: MOST - 2 }, (_, i) => [0, i + 1, i + 2]).flat());
    const flat = { transparent: true, depthWrite: false } as const;
    this.area = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ ...flat, opacity: 0.3, side: THREE.DoubleSide }));
    const line = new THREE.BufferGeometry();
    line.setAttribute('position', geometry.getAttribute('position'));
    this.edge = new THREE.LineLoop(line, new THREE.LineBasicMaterial());
    this.dot = new THREE.Mesh(new THREE.RingGeometry(3.5, 7, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ ...flat, opacity: 0.95 }));
    for (const o of [this.area, this.edge, this.dot]) {
      o.frustumCulled = false;
      // It lies on the floor, but nobody should have to look below the robot for it.
      o.raycast = () => undefined;
    }
    this.node.add(this.area, this.edge, this.dot);
  }

  show({ ring, middle: [x, y], balance }: Walker): void {
    const spots = this.area.geometry.getAttribute('position') as THREE.BufferAttribute;
    const count = Math.min(ring.length, MOST);
    ring.slice(0, count).forEach(([px, py], i) => spots.setXYZ(i, px, 1.2, -py));
    spots.needsUpdate = true;
    this.area.geometry.setDrawRange(0, Math.max(0, count - 2) * 3);
    this.edge.geometry.setDrawRange(0, count);
    this.dot.position.set(x, 1.6, -y);
    const color = balance < NARROW ? '#e0a21b' : '#2f9e58';
    for (const o of [this.area, this.edge, this.dot]) o.material.color.set(color);
  }

  dispose(): void {
    for (const o of [this.area, this.edge, this.dot]) {
      o.geometry.dispose();
      o.material.dispose();
    }
  }
}

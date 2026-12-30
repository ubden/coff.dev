import type { Target } from '@coff/project';
import { TURRET, type Turret } from '@coff/robot';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { LOOKS } from './ground.ts';

const LASER = '#ff2f25';

/** What a turret aims at, the light of its laser and the balls that fly. */
export class Range {
  readonly node = new THREE.Group();
  private readonly boards = new THREE.Group();
  private readonly balls: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private readonly beam: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly dot: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private shown: readonly Target[] = [];

  constructor() {
    this.balls = new THREE.InstancedMesh(new THREE.SphereGeometry(TURRET.ball / 2, 24, 16), new THREE.MeshStandardMaterial({ color: '#ea7b3c', roughness: 0.95 }), TURRET.balls);
    this.balls.castShadow = true;
    this.balls.count = 0;
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 1, 8).translate(0, 0.5, 0), new THREE.MeshBasicMaterial({ color: LASER, transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false }));
    this.dot = new THREE.Mesh(new THREE.SphereGeometry(4.5, 20, 14), new THREE.MeshBasicMaterial({ color: LASER, toneMapped: false }));
    for (const o of [this.balls, this.beam, this.dot]) {
      o.frustumCulled = false;
      o.raycast = () => undefined;
    }
    this.node.add(this.boards, this.balls, this.beam, this.dot);
  }

  /** The board with this number. */
  board(index: number): THREE.Object3D | undefined {
    return this.boards.children[index];
  }

  /** True when something that throws a shadow has moved. */
  show({ aims, balls, beam }: Turret, held?: number): boolean {
    let moved = false;
    if (aims.length !== this.shown.length || aims.some((a, i) => a.target !== this.shown[i])) {
      this.clear();
      aims.forEach(({ target }, index) => {
        const board = boardOf(target);
        board.userData.taken = { what: 'target', index };
        this.boards.add(board);
      });
      this.shown = aims.map((a) => a.target);
    }
    aims.forEach(({ x, y, a, down }, i) => {
      const board = this.boards.children[i]!;
      const lie = (down * Math.PI) / 2;
      moved ||= board.position.x !== x || board.position.z !== -y || board.children[0]!.rotation.z !== lie;
      if (held !== i) board.position.set(x, 0, -y);
      board.rotation.y = a;
      board.children[0]!.rotation.z = lie;
    });
    const at = new THREE.Matrix4();
    balls.forEach((b, i) => this.balls.setMatrixAt(i, at.makeTranslation(b.x, b.z, -b.y)));
    moved ||= balls.length > 0 || this.balls.count > 0;
    this.balls.count = balls.length;
    this.balls.instanceMatrix.needsUpdate = true;
    this.beam.visible = this.dot.visible = !!beam;
    if (beam) {
      const from = new THREE.Vector3(beam.from[0], beam.from[2], -beam.from[1]);
      const way = new THREE.Vector3(beam.to[0], beam.to[2], -beam.to[1]).sub(from);
      this.beam.position.copy(from);
      this.beam.scale.set(1, way.length(), 1);
      this.dot.position.copy(from).add(way);
      this.beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.normalize());
    }
    return moved;
  }

  /** There is no turret. */
  rest(): void {
    if (this.shown.length) this.clear();
    this.shown = [];
    this.balls.count = 0;
    this.beam.visible = this.dot.visible = false;
  }

  private clear(): void {
    for (const board of [...this.boards.children]) {
      board.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        o.geometry.dispose();
        (o.material as THREE.MeshStandardMaterial).map?.dispose();
        (o.material as THREE.Material).dispose();
      });
      this.boards.remove(board);
    }
  }

  dispose(): void {
    this.clear();
    for (const o of [this.balls, this.beam, this.dot]) {
      o.geometry.dispose();
      o.material.dispose();
    }
    this.balls.dispose();
  }
}

/** A cardboard with rings on a wooden foot. It looks along x and falls over to the back. */
function boardOf({ size, tall, look }: Target): THREE.Object3D {
  const node = new THREE.Group();
  const hinge = new THREE.Group();
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, 0);
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  };
  hinge.add(add(new RoundedBoxGeometry(6, tall - 8, size, 3, 2.5), new THREE.MeshStandardMaterial({ color: LOOKS[look], roughness: 0.75 }), 0, (tall - 8) / 2 + 8));
  const across = Math.min(size, tall) - 14;
  const face = add(new THREE.CircleGeometry(across / 2, 48).rotateY(Math.PI / 2), new THREE.MeshStandardMaterial({ map: rings(LOOKS[look]), roughness: 0.8 }), 3.4, tall / 2 + 4);
  face.castShadow = false;
  hinge.add(face);
  node.add(hinge, add(new RoundedBoxGeometry(44, 8, size * 0.7, 3, 2), new THREE.MeshStandardMaterial({ color: '#c39a63', roughness: 0.75 }), 0, 4));
  return node;
}

function rings(color: string): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  [1, 0.74, 0.48, 0.22].forEach((share, i) => {
    ctx.fillStyle = i % 2 ? color : '#f6f4ee';
    ctx.beginPath();
    ctx.arc(128, 128, 128 * share, 0, Math.PI * 2);
    ctx.fill();
  });
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

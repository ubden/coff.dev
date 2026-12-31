import type { Item, Point } from '@coff/catalog';
import type { Robot } from '@coff/robot';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/** A piece of a robot and where it goes when somebody takes the robot apart. */
interface Piece {
  node: THREE.Object3D;
  home: THREE.Vector3;
  out: THREE.Vector3;
}

/** The mechanics of a robot, which its circuit moves. x looks ahead, y up and z to the right. */
export interface Frame {
  readonly shop: Workshop;
  /** Puts every joint where the robot has it now. True when something has moved. */
  show(robot: Robot): boolean;
}

export type ItemOf = (uid: string) => Item | undefined;
export type Spot = readonly [x: number, y: number, z: number];

/** Loose cable between two places that move against each other. */
export interface Slack {
  /** Millimetres that the cable is longer than the way from here to the next place. */
  spare?: number;
  /** Where the loop goes, or away from the upright axis of a turntable. Without this it hangs down. */
  loop?: Spot | 'round';
}

/** A place that a cable passes, on something that may move. */
export interface Tie extends Slack {
  node: THREE.Object3D;
  at: Spot;
  /** The direction in which its wires lie next to each other, to the right without this. */
  side?: Spot;
}

/** Where the cable of a motor comes out of it, and its direction there. */
export interface Lead extends Tie {
  out: Spot;
  side: Spot;
}

type More = Omit<THREE.MeshStandardMaterialParameters, 'color'>;

export const METAL: More = { metalness: 0.8, roughness: 0.35 };
export const BRASS = '#dcb04a';

/** Cuts, prints and mounts the pieces of a frame. */
export class Workshop {
  readonly node = new THREE.Group();
  private readonly pieces: Piece[] = [];
  private readonly looks = new Map<string, THREE.MeshStandardMaterial>();
  /** The cables of the parts in this frame, and where they are tied on their way to the boards. */
  readonly leads = new Map<string, Lead>();
  readonly ties = new Map<string, Tie[]>();

  look(color: string, more: More = {}): THREE.MeshStandardMaterial {
    const key = color + JSON.stringify(more);
    let look = this.looks.get(key);
    if (!look) this.looks.set(key, (look = new THREE.MeshStandardMaterial({ color, roughness: 0.55, ...more })));
    return look;
  }

  /** Plywood out of a laser cutter: its edges are burnt. */
  wood(): THREE.Material[] {
    return [this.look('#d8b27d', { roughness: 0.75 }), this.look('#6b4a2b', { roughness: 0.9 })];
  }

  put(geometry: THREE.BufferGeometry, look: string | THREE.Material | THREE.Material[], [x, y, z]: Spot = [0, 0, 0], to: THREE.Object3D = this.node, more?: More): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, typeof look === 'string' ? this.look(look, more) : look);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    to.add(mesh);
    return mesh;
  }

  group([x, y, z]: Spot = [0, 0, 0], to: THREE.Object3D = this.node): THREE.Group {
    const node = new THREE.Group();
    node.position.set(x, y, z);
    to.add(node);
    return node;
  }

  /** An axle from one side to the other. */
  axle(at: Spot, long: number, to: THREE.Object3D, radius = 2.2): THREE.Mesh {
    return this.put(new THREE.CylinderGeometry(radius, radius, long, 16).rotateX(Math.PI / 2), '#aeb5ba', at, to, METAL);
  }

  /** This piece can be taken away in this direction. */
  loose<T extends THREE.Object3D>(node: T, ...[x, y, z]: Spot): T {
    this.pieces.push({ node, home: node.position.clone(), out: new THREE.Vector3(x, y, z) });
    return node;
  }

  /** A joint has moved a piece that can also be taken away. */
  rest(node: THREE.Object3D, x: number, y: number, z = 0): void {
    const piece = this.pieces.find((p) => p.node === node);
    if (piece) piece.home.set(x, y, z);
    else node.position.set(x, y, z);
  }

  /** Puts everything together (0) or takes it apart (1). */
  apart(share: number): void {
    for (const { node, home, out } of this.pieces) node.position.copy(home).addScaledVector(out, share);
  }

  lead(uid: string, node: THREE.Object3D, at: Spot, out: Spot, side: Spot, slack: Slack = {}): void {
    this.leads.set(uid, { node, at, out, side, ...slack });
  }

  /** The cable of this part passes here, after all places that were named before. */
  tie(uid: string | undefined, node: THREE.Object3D, at: Spot, slack: Slack & Pick<Tie, 'side'> = {}): void {
    if (uid !== undefined) this.ties.set(uid, [...(this.ties.get(uid) ?? []), { node, at, ...slack }]);
  }

  dispose(): void {
    this.node.traverse((o) => o instanceof THREE.Mesh && o.geometry.dispose());
    this.node.removeFromParent();
    for (const look of this.looks.values()) look.dispose();
  }
}

/** A sheet that stands upright along the robot, `thick` to both sides of its middle in all. */
export function sheet(shape: THREE.Shape, thick = 3): THREE.BufferGeometry {
  return new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false, curveSegments: 20 }).translate(0, 0, -thick / 2);
}

/** A sheet that lies, drawn as seen from above with left upwards. Its lower side is at 0. */
export function floorSheet(shape: THREE.Shape, thick = 3): THREE.BufferGeometry {
  return new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false, curveSegments: 20 }).rotateX(-Math.PI / 2);
}

export function drill(shape: THREE.Shape, ...holes: readonly (readonly [x: number, y: number, radius: number])[]): THREE.Shape {
  for (const [x, y, r] of holes) shape.holes.push(new THREE.Path().absarc(x, y, r, 0, Math.PI * 2, true));
  return shape;
}

export function rounded(width: number, depth: number, radius: number, x = 0, y = 0): THREE.Shape {
  const [w, d, r] = [width / 2, depth / 2, radius];
  const shape = new THREE.Shape();
  shape.moveTo(x - w + r, y - d);
  for (const [cx, cy, from] of [[x + w - r, y - d + r, -90], [x + w - r, y + d - r, 0], [x - w + r, y + d - r, 90], [x - w + r, y - d + r, 180]] as const)
    shape.absarc(cx, cy, r, (from * Math.PI) / 180, ((from + 90) * Math.PI) / 180, false);
  return shape;
}

/** Through these points, with round corners. */
export function outline(points: readonly Point[], radius = 4): THREE.Shape {
  const shape = new THREE.Shape();
  const n = points.length;
  points.forEach((p, i) => {
    const near = (q: Point): Point => {
      const far = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const share = Math.min(radius / far, 0.5);
      return [p[0] + (q[0] - p[0]) * share, p[1] + (q[1] - p[1]) * share];
    };
    const [a, b] = [near(points[(i + n - 1) % n]!), near(points[(i + 1) % n]!)];
    if (i) shape.lineTo(...a);
    else shape.moveTo(...a);
    shape.quadraticCurveTo(...p, ...b);
  });
  shape.closePath();
  return shape;
}

/** A rod with round ends and a hole in each, from the origin along x. */
export function rod(length: number, width: number): THREE.Shape {
  const r = width / 2;
  const shape = new THREE.Shape();
  shape.absarc(0, 0, r, Math.PI / 2, (Math.PI * 3) / 2, false);
  shape.absarc(length, 0, r, -Math.PI / 2, Math.PI / 2, false);
  return drill(shape, [0, 0, Math.min(2.2, r / 2)], [length, 0, Math.min(2.2, r / 2)]);
}

/** Length, width and height of the usual housings, and how far the shaft is from the end. */
const SMALL = { long: 22.8, wide: 12.2, tall: 22.5, ear: 32.2, shaft: 5.9, color: '#2f6fd0' };
const LARGE = { long: 40.7, wide: 19.7, tall: 37, ear: 54, shaft: 10, color: '#2b2f33' };

/** A servo whose shaft comes out at the origin and points up. */
export function servo(shop: Workshop, uid: string, item: Item | undefined, to: THREE.Object3D, most = Infinity): THREE.Group {
  const s = (item?.size[0] ?? 0) > 36 || (item?.size[1] ?? 0) > 75 ? LARGE : SMALL;
  const node = shop.group([0, 0, 0], to);
  node.userData.uid = uid;
  const tall = Math.min(s.tall, most);
  const x = -(s.long / 2 - s.shaft);
  shop.put(new RoundedBoxGeometry(s.long, tall, s.wide, 2, 1.2), s.color, [x, -4 - tall / 2, 0], node, { roughness: 0.4 });
  shop.put(new THREE.BoxGeometry(s.ear, 2.2, s.wide), s.color, [x, -4 - tall * 0.28, 0], node, { roughness: 0.4 });
  shop.put(new THREE.CylinderGeometry(s.wide / 2, s.wide / 2, 4, 24), s.color, [0, -2.5, 0], node, { roughness: 0.4 });
  shop.put(new THREE.CylinderGeometry(2.4, 2.4, 4, 16), '#f0efe9', [0, 0, 0], node);
  shop.lead(uid, node, [x - s.long / 2, -4 - tall + 4, 0], [-1, 0, 0], [0, 0, 1]);
  return node;
}

import * as THREE from 'three';
import { placeIn, type Strand } from './strands.ts';

/** Millimetres from the middle of a cable to its skin, and of one that is lit. */
const RADIUS = 0.8;
const THICK = 1.25;
const AROUND = 6;
/** One ring for so many millimetres of a cable, and at least so many between two knots, or in a loop. */
const STEP = 4;
const RINGS = { span: 4, loop: 12 } as const;
/** What other cables fade to while those of one item are lit. */
const GREY = new THREE.Color('#5b6266');
const DOWN = [0, -1, 0] as const;
/** No cable goes through the floor. A robot on legs has its origin above that. */
const FLOOR = 1;
const SIZES = { plug: [2.4, 2.4], sleeve: [2, 2], usb: [8, 8] } as const;

interface Node {
  object: THREE.Object3D;
  place: THREE.Matrix4;
  moved: boolean;
}

interface Tube {
  strand: Strand;
  nodes: readonly number[];
  /** The span and the share of it that each ring sits at. */
  rings: readonly (readonly [span: number, share: number])[];
  /** Length of each loose span, NaN for all others. */
  long: readonly number[];
  first: number;
  /** It belongs to the item or the pin that somebody has picked. */
  lit: boolean;
}

const SPOKES = Array.from({ length: AROUND }, (_, i) => (i * 2 * Math.PI) / AROUND);
const COS = SPOKES.map(Math.cos);
const SIN = SPOKES.map(Math.sin);

/** Works out the middle line of a cable, three numbers for each ring. `places` tells where each of its knots is. */
export function lineOf(strand: Strand, rings: Tube['rings'], long: readonly number[], places: readonly THREE.Matrix4[], to: Float32Array): void {
  const { knots, tips } = strand;
  const points = knots.map((k, i) => k.at.clone().applyMatrix4(places[i]!));
  const last = points.length - 1;
  const low = points.reduce((y, p) => Math.min(y, p.y), FLOOR);
  const far = points.slice(1).map((p, i) => Math.max(1e-3, p.distanceTo(points[i]!)));
  const ways = points.map((_, i) => {
    if (i === 0) return tips[0].out.clone().transformDirection(places[0]!);
    if (i === last) return tips[1].out.clone().transformDirection(places[last]!).negate();
    // The closer neighbour says more about the direction, so a cable swings wide around an edge.
    const [before, after] = [far[i - 1]!, far[i]!];
    const [f, g] = [after / before / (before + after), before / after / (before + after)];
    return points[i]!.clone().multiplyScalar(f - g).addScaledVector(points[i - 1]!, -f).addScaledVector(points[i + 1]!, g);
  });
  const loops = knots.map(({ loop }, i) => {
    if (!(long[i]! > far[i]!)) return undefined;
    const to = new THREE.Vector3(...(loop && loop !== 'round' ? loop : DOWN));
    if (loop === 'round') to.addVectors(points[i]!, points[i + 1]!).setY(0).normalize().setY(0.6);
    // Its rise and fall make it as long as it has to be.
    return to.normalize().multiplyScalar((2 / Math.PI) * Math.sqrt(far[i]! * (long[i]! - far[i]!)));
  });
  let n = 0;
  for (const [i, t] of rings) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const d = far[i]!;
    const p = ways[i]!;
    const q = ways[i + 1]!;
    const t2 = t * t;
    const t3 = t2 * t;
    // A cable that leaves its plug straight does not have to go on like that for long.
    const hu = (t3 - 2 * t2 + t) * (i === 0 ? Math.min(d, 12 + d * 0.3) : d);
    const hv = (t3 - t2) * (i + 1 === last ? Math.min(d, 12 + d * 0.3) : d);
    const hb = 3 * t2 - 2 * t3;
    const ha = 1 - hb;
    const loop = loops[i];
    // One that hangs over the edge of the table still lies on it before that.
    const least = strand.radius ? Math.min(strand.radius, a.y, b.y) : low;
    const sag = loop ? (1 - Math.cos(2 * Math.PI * t)) / 2 : 0;
    to[n++] = ha * a.x + hu * p.x + hb * b.x + hv * q.x + (loop ? sag * loop.x : 0);
    to[n++] = Math.max(least, ha * a.y + hu * p.y + hb * b.y + hv * q.y + (loop ? sag * loop.y : 0));
    to[n++] = ha * a.z + hu * p.z + hb * b.z + hv * q.z + (loop ? sag * loop.z : 0);
  }
}

/** Shares the rings of a cable out over its spans, and tells how long the loose ones are. */
export function ringsOf(strand: Strand, places: readonly THREE.Matrix4[]): Pick<Tube, 'rings' | 'long'> {
  const points = strand.knots.map((k, i) => k.at.clone().applyMatrix4(places[i]!));
  const far = points.slice(1).map((p, i) => p.distanceTo(points[i]!));
  const long = far.map((d, i) => (strand.knots[i]!.spare === undefined ? NaN : d + strand.knots[i]!.spare!));
  const lengths = far.map((d, i) => Math.max(d, long[i] || 0));
  const rings: [number, number][] = [[0, 0]];
  lengths.forEach((d, i) => {
    const own = Math.max(d < 4 ? 1 : long[i] ? RINGS.loop : RINGS.span, Math.min(24, Math.round(d / STEP)));
    for (let k = 1; k <= own; k++) rings.push([i, k / own]);
  });
  return { rings, long };
}

/** All cables of a robot, drawn in one go. Only those that hang on something that has moved are worked out again. */
export class Cables {
  readonly node = new THREE.Group();
  private readonly root: THREE.Object3D;
  private readonly skin = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 });
  private readonly black = new THREE.MeshStandardMaterial({ color: '#1b1f22', roughness: 0.6 });
  private nodes: Node[] = [];
  private tubes: Tube[] = [];
  private tips: { tip: Strand['tips'][number]; node: number }[] = [];
  private mesh: THREE.Mesh | undefined;
  private plugs: THREE.InstancedMesh | undefined;
  private lit: readonly [uid?: string | undefined, pin?: string | undefined] = [];
  private line = new Float32Array(0);

  /** Everything the cables are tied to is inside `root`, and so are they. */
  constructor(root: THREE.Object3D) {
    this.root = root;
    root.add(this.node);
  }

  get count(): number {
    return this.tubes.length;
  }

  show(strands: readonly Strand[]): void {
    this.clear();
    const index = new Map<THREE.Object3D, number>();
    const add = (object: THREE.Object3D): number => {
      let i = index.get(object);
      if (i === undefined) {
        index.set(object, (i = this.nodes.length));
        this.nodes.push({ object, place: placeIn(this.root, object), moved: true });
      }
      return i;
    };
    let first = 0;
    this.tubes = strands.map((strand) => {
      const nodes = strand.knots.map((k) => add(k.node));
      const tube: Tube = { strand, nodes, first, lit: false, ...ringsOf(strand, nodes.map((i) => this.nodes[i]!.place)) };
      first += tube.rings.length;
      return tube;
    });
    if (!strands.length) return;

    this.line = new Float32Array(Math.max(...this.tubes.map((t) => t.rings.length)) * 3);
    const faces: number[] = [];
    for (const tube of this.tubes)
      for (let n = 0; n < tube.rings.length - 1; n++)
        for (let k = 0; k < AROUND; k++) {
          const a = (tube.first + n) * AROUND;
          const next = (k + 1) % AROUND;
          faces.push(a + k, a + next, a + AROUND + k, a + next, a + AROUND + next, a + AROUND + k);
        }
    const geometry = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'color']) geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(first * AROUND * 3), 3).setUsage(name === 'color' ? THREE.StaticDrawUsage : THREE.DynamicDrawUsage));
    geometry.setIndex(faces);
    this.mesh = new THREE.Mesh(geometry, this.skin);
    this.tips = strands.flatMap((s) => s.tips.filter((t) => t.look !== 'none').map((tip) => ({ tip, node: add(tip.node) })));
    this.plugs = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), this.black, this.tips.length);
    for (const mesh of [this.mesh, this.plugs]) {
      mesh.castShadow = mesh.receiveShadow = true;
      // A hand takes hold of the robot and its items, never of a cable. And what bends has no fixed size.
      mesh.raycast = () => undefined;
      mesh.frustumCulled = false;
      this.node.add(mesh);
    }
    this.paint();
    this.draw();
  }

  /** The cables of this item, or only those of one pin, stand out from all others. When there are none, all look as they are. */
  light(uid?: string, pin?: string): void {
    if (uid === this.lit[0] && pin === this.lit[1]) return;
    this.lit = [uid, pin];
    if (!this.mesh) return;
    this.paint();
    for (const node of this.nodes) node.moved = true;
    this.draw();
  }

  /** Follows everything that has moved. True when a cable did. */
  follow(): boolean {
    if (!this.mesh || !this.node.visible) return false;
    let moved = false;
    for (const node of this.nodes) {
      placeIn(this.root, node.object, scratch);
      node.moved = !scratch.equals(node.place);
      if (!node.moved) continue;
      node.place.copy(scratch);
      moved = true;
    }
    if (moved) this.draw();
    return moved;
  }

  private paint(): void {
    const colors = this.mesh?.geometry.getAttribute('color') as THREE.BufferAttribute | undefined;
    if (!colors) return;
    const [uid, pin] = this.lit;
    for (const tube of this.tubes) tube.lit = tube.strand.ends.some((e) => e[0] === uid && (pin === undefined || e[1] === pin));
    const some = this.tubes.some((t) => t.lit);
    const color = new THREE.Color();
    for (const { strand, first, rings, lit } of this.tubes) {
      color.set(strand.color);
      if (lit) color.multiplyScalar(1.5);
      else if (some) color.lerp(GREY, 0.82);
      for (let i = first * AROUND; i < (first + rings.length) * AROUND; i++) colors.setXYZ(i, color.r, color.g, color.b);
    }
    colors.needsUpdate = true;
  }

  /** Works out every cable and plug that hangs on something that has moved. */
  private draw(): void {
    const { nodes, line } = this;
    const [spots, normals] = ['position', 'normal'].map((name) => this.mesh!.geometry.getAttribute(name) as THREE.BufferAttribute) as [THREE.BufferAttribute, THREE.BufferAttribute];
    const [p, n] = [spots.array as Float32Array, normals.array as Float32Array];
    let [from, to] = [Infinity, 0];
    for (const tube of this.tubes) {
      if (!tube.nodes.some((i) => nodes[i]!.moved)) continue;
      lineOf(tube.strand, tube.rings, tube.long, tube.nodes.map((i) => nodes[i]!.place), line);
      const radius = (tube.strand.radius ?? RADIUS) * (tube.lit ? THICK / RADIUS : 1);
      const count = tube.rings.length;
      // A direction across the cable is carried along from ring to ring, or the tube would twist.
      let ax = 0;
      let ay = 0;
      let az = 0;
      let out = tube.first * AROUND * 3;
      from = Math.min(from, out);
      to = Math.max(to, out + count * AROUND * 3);
      // This runs for every ring in every picture, so there are no arrays and no vectors in here.
      for (let i = 0; i < count; i++) {
        const b = Math.max(0, i - 1) * 3;
        const f = Math.min(count - 1, i + 1) * 3;
        let tx = line[f]! - line[b]!;
        let ty = line[f + 1]! - line[b + 1]!;
        let tz = line[f + 2]! - line[b + 2]!;
        const size = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
        tx /= size;
        ty /= size;
        tz /= size;
        if (!i) {
          ax = Math.abs(ty) < 0.9 ? 0 : 1;
          ay = 1 - ax;
        }
        const along = ax * tx + ay * ty + az * tz;
        ax -= along * tx;
        ay -= along * ty;
        az -= along * tz;
        const wide = Math.sqrt(ax * ax + ay * ay + az * az) || 1;
        ax /= wide;
        ay /= wide;
        az /= wide;
        const bx = ty * az - tz * ay;
        const by = tz * ax - tx * az;
        const bz = tx * ay - ty * ax;
        for (let k = 0; k < AROUND; k++) {
          const c = COS[k]!;
          const s = SIN[k]!;
          const nx = ax * c + bx * s;
          const ny = ay * c + by * s;
          const nz = az * c + bz * s;
          n[out] = nx;
          n[out + 1] = ny;
          n[out + 2] = nz;
          p[out] = line[i * 3]! + nx * radius;
          p[out + 1] = line[i * 3 + 1]! + ny * radius;
          p[out + 2] = line[i * 3 + 2]! + nz * radius;
          out += 3;
        }
      }
    }
    if (to) {
      for (const a of [spots, normals]) {
        a.clearUpdateRanges();
        a.addUpdateRange(from, to - from);
        a.needsUpdate = true;
      }
    }
    let shifted = false;
    this.tips.forEach(({ tip, node }, i) => {
      if (!nodes[node]!.moved) return;
      shifted = true;
      const [w, d] = SIZES[tip.look as keyof typeof SIZES];
      turn.setFromUnitVectors(UP, tip.out);
      scratch.compose(middle.copy(tip.from).addScaledVector(tip.out, tip.long / 2), turn, size.set(w, tip.long, d)).premultiply(nodes[node]!.place);
      this.plugs!.setMatrixAt(i, scratch);
    });
    if (shifted) this.plugs!.instanceMatrix.needsUpdate = true;
  }

  private clear(): void {
    this.mesh?.geometry.dispose();
    this.plugs?.geometry.dispose();
    this.plugs?.dispose();
    this.node.clear();
    this.mesh = this.plugs = undefined;
    this.nodes = [];
    this.tubes = [];
    this.tips = [];
  }

  dispose(): void {
    this.clear();
    this.skin.dispose();
    this.black.dispose();
    this.node.removeFromParent();
  }
}

const UP = new THREE.Vector3(0, 1, 0);
const scratch = new THREE.Matrix4();
const middle = new THREE.Vector3();
const size = new THREE.Vector3();
const turn = new THREE.Quaternion();

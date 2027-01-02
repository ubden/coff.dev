import { BLEED, itemSolids, paintItem, paintTurning, PCB_THICKNESS, pcbMaterial, rectPath, type Item, type Material, type PlacedSolid, type Point, type PropValues, type Solid, type Turning } from '@coff/catalog';
import * as THREE from 'three';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/*
 * Millimetres everywhere. x goes right, z towards the viewer (the y of the drawing), y upwards.
 * The flat drawing is projected from above on every upper face, so prints on chips, holes in headers
 * and contacts of a board appear in 3D without extra work.
 */

interface Look { color: string; metal?: number; rough?: number; glass?: boolean }
const LOOK: Record<Exclude<Material, `#${string}`>, Look> = {
  'pcb-black': { color: '#17191b' },
  'pcb-blue': { color: '#14549c' },
  'pcb-green': { color: '#1c6b45' },
  'pcb-red': { color: '#a32531' },
  'pcb-white': { color: '#dfe2e4' },
  'pcb-purple': { color: '#4b2a73' },
  'pcb-teal': { color: '#00808a' },
  'pcb-tan': { color: '#bda86c' },
  'plastic-black': { color: '#1c1f22', rough: 0.55 },
  'plastic-white': { color: '#e6e4dc', rough: 0.5 },
  'plastic-blue': { color: '#2b6fc4', rough: 0.45 },
  'plastic-green': { color: '#3a9b5a', rough: 0.45 },
  'plastic-red': { color: '#c5353a', rough: 0.45 },
  'plastic-yellow': { color: '#e3b52c', rough: 0.45 },
  chip: { color: '#212428', rough: 0.6 },
  metal: { color: '#c9ced3', metal: 0.9, rough: 0.34 },
  steel: { color: '#9ea5ab', metal: 0.95, rough: 0.28 },
  gold: { color: '#dcb04a', metal: 0.95, rough: 0.3 },
  copper: { color: '#c7764a', metal: 0.95, rough: 0.35 },
  ceramic: { color: '#b98f5e', rough: 0.7 },
  glass: { color: '#cfe3ea', glass: true, rough: 0.1 },
  screen: { color: '#0a0f14', rough: 0.18 },
  'led-red': { color: '#ff4a3f', glass: true, rough: 0.2 },
  'led-green': { color: '#3fe07c', glass: true, rough: 0.2 },
  'led-blue': { color: '#4b95ff', glass: true, rough: 0.2 },
  'led-yellow': { color: '#ffcb45', glass: true, rough: 0.2 },
  'led-white': { color: '#f4f8ff', glass: true, rough: 0.2 },
};

const isNamed = (m: string): m is keyof typeof LOOK => Object.hasOwn(LOOK, m);
export const hasLook = (m: string): boolean => m.startsWith('#') || isNamed(m);
// A part of somebody else may name anything. Plain grey is better than a screen that does not open.
const look = (m: Material): Look => (String(m).startsWith('#') ? { color: m, rough: 0.5 } : isNamed(m) ? LOOK[m] : { color: '#8b9298' });

/** Materials of one view. A renderer stays in memory for as long as a material it has drawn is not disposed. */
export class Materials {
  private readonly made = new Map<Material, THREE.Material>();

  get(m: Material): THREE.Material {
    let material = this.made.get(m);
    if (!material) {
      const l = look(m);
      material = new THREE.MeshStandardMaterial({ color: l.color, metalness: l.metal ?? 0, roughness: l.rough ?? 0.62, ...(l.glass ? { transparent: true, opacity: 0.86 } : {}) });
      this.made.set(m, material);
    }
    return material;
  }

  dispose(): void {
    for (const m of this.made.values()) m.dispose();
    this.made.clear();
  }
}

/** How far the board stands above the surface it is placed on. */
export function standing(item: Item): number {
  if (!item.pcb) return 0;
  const style = (s: string) => item.pins.some((p) => (p.style ?? 'header') === s);
  // Header pins point down and carry the board on their plastic strip.
  return style('header') ? 2.5 : style('socket') ? 2 : 0;
}

const PIN_BELOW = 6;

/** Height of the point where a wire is plugged in, above the surface the item stands on. */
export function pinTop(item: Item, style: string | undefined): number {
  const board = standing(item) + PCB_THICKNESS;
  if (style === 'contact') return itemHeight(item);
  if (style === 'lead') return 1.4;
  if (!item.pcb) return itemHeight(item);
  return style === 'socket' ? board + 8.5 : board + 0.9;
}

const topOf = (s: Solid): number => (s.body === 'dome' ? s.z + s.r : s.body === 'rod' ? Math.max(s.from[2], s.to[2]) + s.r : s.z[1]);

/** Height of the whole item, or of one symbol on it, above the surface the item stands on. */
export function itemHeight(item: Item, props?: PropValues, owner?: string): number {
  const base = item.pcb ? standing(item) + PCB_THICKNESS : 0;
  const solids = itemSolids(item, props).filter((s) => owner === undefined || s.owner === owner);
  return Math.max(base, ...solids.map((s) => base + topOf(s.solid)));
}

/** Tells the height of the surface that is seen from above at each point of an item. */
export function surfaceOf(item: Item, props?: PropValues): (at: Point) => number {
  const base = item.pcb ? standing(item) + PCB_THICKNESS : 0;
  const tops = itemSolids(item, props).flatMap(({ solid, at, rot }) => {
    const a = (-rot * Math.PI) / 180;
    return solid.body === 'rod' ? [] : [{ solid, at, cos: Math.cos(a), sin: Math.sin(a), top: base + topOf(solid) }];
  });
  return ([x, y]) => {
    let high = base;
    for (const { solid: o, at, cos, sin, top } of tops) {
      if (top <= high) continue;
      const [dx, dy] = [x - at[0], y - at[1]];
      const [u, v] = [dx * cos - dy * sin - o.at[0], dx * sin + dy * cos - o.at[1]];
      if (o.body === 'box' ? Math.abs(u) <= o.size[0] / 2 && Math.abs(v) <= o.size[1] / 2 : Math.hypot(u, v) <= o.r) high = top;
    }
    return high;
  };
}

/** Height of the surface that is seen from above at a point of the item. */
export const heightAt = (item: Item, props: PropValues | undefined, at: Point): number => surfaceOf(item, props)(at);

function shapesOf(d: string): THREE.Shape[] {
  const { paths } = new SVGLoader().parse(`<svg xmlns="http://www.w3.org/2000/svg"><path d="${d}"/></svg>`);
  return paths.flatMap((p) => p.toShapes());
}

/** Lays a shape made of drawing coordinates down: (x, y) becomes (x, height, y), depth goes downwards. */
const lay = (g: THREE.BufferGeometry, height: number): THREE.BufferGeometry => {
  g.rotateX(Math.PI / 2);
  g.translate(0, height, 0);
  return g;
};

const turned = (s: PlacedSolid, x: number, y: number): [number, number] => {
  const a = (s.rot * Math.PI) / 180;
  return [s.at[0] + x * Math.cos(a) - y * Math.sin(a), s.at[1] + x * Math.sin(a) + y * Math.cos(a)];
};

/** Sides and lid of a body, both in item coordinates. */
function build(s: PlacedSolid, base: number): { side: THREE.BufferGeometry; top?: THREE.BufferGeometry } {
  const o = s.solid;
  const yaw = (-s.rot * Math.PI) / 180;
  if (o.body === 'rod') {
    const [ax, ay] = turned(s, o.from[0], o.from[1]);
    const [bx, by] = turned(s, o.to[0], o.to[1]);
    const a = new THREE.Vector3(ax, base + o.from[2], ay);
    const b = new THREE.Vector3(bx, base + o.to[2], by);
    const g = new THREE.CylinderGeometry(o.r, o.r, a.distanceTo(b), 18);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
    g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    return { side: g };
  }
  const [x, y] = turned(s, o.at[0], o.at[1]);
  if (o.body === 'dome') {
    const g = new THREE.SphereGeometry(o.r, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2);
    g.translate(x, base + o.z, y);
    return { side: g };
  }
  const [z0, z1] = [base + o.z[0], base + o.z[1]];
  if (o.body === 'cylinder') {
    const side = new THREE.CylinderGeometry(o.r, o.r, z1 - z0, 40);
    side.translate(x, (z0 + z1) / 2, y);
    const top = new THREE.CircleGeometry(o.r, 40);
    top.rotateX(-Math.PI / 2);
    top.translate(x, z1 + 0.004, y);
    return { side, top };
  }
  const [w, h] = o.size;
  const r = Math.min(o.radius ?? 0, w / 2, h / 2);
  if (r < 0.25) {
    const side = new THREE.BoxGeometry(w, z1 - z0, h);
    side.rotateY(yaw);
    side.translate(x, (z0 + z1) / 2, y);
    const top = new THREE.PlaneGeometry(w, h);
    top.rotateX(-Math.PI / 2);
    top.rotateY(yaw);
    top.translate(x, z1 + 0.004, y);
    return { side, top };
  }
  const shape = shapesOf(rectPath(-w / 2, -h / 2, w, h, r));
  const side = lay(new THREE.ExtrudeGeometry(shape, { depth: z1 - z0, bevelEnabled: false, curveSegments: 8 }), 0);
  side.rotateY(yaw);
  side.translate(x, z1, y);
  const top = new THREE.ShapeGeometry(shape, 8);
  flip(top);
  lay(top, 0);
  top.rotateY(yaw);
  top.translate(x, z1 + 0.004, y);
  return { side, top };
}

/** Turns the faces of a flat shape round, so that they are seen from above after laying it down. */
function flip(g: THREE.BufferGeometry): void {
  const index = g.getIndex();
  if (!index) return;
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i);
    index.setX(i, index.getX(i + 2));
    index.setX(i + 2, a);
  }
  const normal = g.getAttribute('normal');
  for (let i = 0; i < normal.count; i++) normal.setZ(i, -normal.getZ(i));
}

/** Drawing seen from above as texture coordinates. The picture begins at -x and -y. */
function project(g: THREE.BufferGeometry, [w, h]: readonly [number, number], x: number, y = x): void {
  const p = g.getAttribute('position');
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    uv[i * 2] = (p.getX(i) + x) / w;
    uv[i * 2 + 1] = 1 - (p.getZ(i) + y) / h;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

const bare = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
  const made = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(made.attributes)) if (!['position', 'normal', 'uv'].includes(name)) made.deleteAttribute(name);
  return made;
};

export interface Body {
  parts: { geometry: THREE.BufferGeometry; material: THREE.Material }[];
  dispose(): void;
}

/** Builds the body of an item once. Everything of one material becomes one mesh. */
export function makeBody(item: Item, props: PropValues | undefined, materials: Materials): Body {
  const groups = new Map<Material, THREE.BufferGeometry[]>();
  const lids: THREE.BufferGeometry[] = [];
  const put = (m: Material, g: THREE.BufferGeometry) => {
    const list = groups.get(m);
    if (list) list.push(bare(g));
    else groups.set(m, [bare(g)]);
  };
  const lid = (g: THREE.BufferGeometry) => {
    const made = bare(g);
    project(made, [item.size[0] + 2 * BLEED, item.size[1] + 2 * BLEED], BLEED);
    lids.push(made);
  };

  let base = 0;
  if (item.pcb) {
    base = standing(item) + PCB_THICKNESS;
    const o = item.pcb.outline;
    const shape = shapesOf(o.shape === 'rect' ? rectPath(0, 0, item.size[0], item.size[1], o.radius) : o.d);
    put(pcbMaterial(item.pcb.color), lay(new THREE.ExtrudeGeometry(shape, { depth: PCB_THICKNESS, bevelEnabled: false, curveSegments: 10 }), base));
    const face = new THREE.ShapeGeometry(shape, 10);
    flip(face);
    lid(lay(face, base + 0.01));
    for (const pin of item.pins) {
      if ((pin.style ?? 'header') !== 'header') continue;
      const post = new THREE.BoxGeometry(0.64, 0.9 + PCB_THICKNESS + 2.5 + PIN_BELOW, 0.64);
      post.translate(pin.at[0], base + 0.9 - (0.9 + PCB_THICKNESS + 2.5 + PIN_BELOW) / 2, pin.at[1]);
      put('gold', post);
      const strip = new THREE.BoxGeometry(2.5, 2.5, 2.5);
      strip.translate(pin.at[0], base - PCB_THICKNESS - 1.25, pin.at[1]);
      put('plastic-black', strip);
    }
  }
  for (const s of itemSolids(item, props)) {
    const { side, top } = build(s, base);
    put(s.solid.material, side);
    if (top && !look(s.solid.material).glass) lid(top);
  }

  const step = Math.min(14, 2048 / Math.max(item.size[0] + 2 * BLEED, item.size[1] + 2 * BLEED));
  return finish(groups, lids, paintItem(item, props, step, true), materials);
}

/** A piece that turns around the upright axis through the origin. `base`: height of the surface it belongs to. */
export function makePiece(turning: Turning, base: number, materials: Materials): Body {
  const groups = new Map<Material, THREE.BufferGeometry[]>();
  const lids: THREE.BufferGeometry[] = [];
  const side = 2 * (turning.reach + 1);
  for (const solid of turning.solids) {
    const made = build({ solid, at: [0, 0], rot: 0 }, base);
    groups.set(solid.material, [...(groups.get(solid.material) ?? []), bare(made.side)]);
    if (!made.top) continue;
    const top = bare(made.top);
    project(top, [side, side], side / 2);
    lids.push(top);
  }
  return finish(groups, lids, paintTurning(turning, 14), materials);
}

/** One mesh for each material, and one for all faces that show the drawing. */
function finish(groups: Map<Material, THREE.BufferGeometry[]>, lids: THREE.BufferGeometry[], picture: HTMLCanvasElement, materials: Materials): Body {
  const parts: Body['parts'] = [];
  for (const [m, list] of groups) parts.push({ geometry: mergeGeometries(list), material: materials.get(m) });
  const texture = new THREE.CanvasTexture(picture);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  // The picture lies on faces of the same height; the offset keeps the two from flickering when seen from far away.
  const face = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.5, metalness: 0.08, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -8 });
  if (lids.length) parts.push({ geometry: mergeGeometries(lids), material: face });
  return {
    parts,
    dispose() {
      for (const p of parts) p.geometry.dispose();
      texture.dispose();
      face.dispose();
    },
  };
}

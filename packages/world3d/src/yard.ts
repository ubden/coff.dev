import type { Point } from '@coff/catalog';
import type { Area, Find, GroundKind, Ramp } from '@coff/project';
import { FIND_SIZES, radians, RAMP, type Place } from '@coff/robot';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// Other grounds, ramps and the things that only some sensors notice.

/** What lies there, and the marks on it. */
export const SOIL_COLOURS: Record<GroundKind, readonly [ground: string, marks: string]> = {
  carpet: ['#a5616a', '#8d4d57'],
  grass: ['#93bd6d', '#6f9c4c'],
  sand: ['#e2cf9f', '#c4ab74'],
  ice: ['#dbeff7', '#ffffff'],
  water: ['#7cb9d8', '#b9deef'],
};
const PLANK = ['#cda673', 'rgba(96,64,28,.45)'] as const;
/** So many marks at most, or a large lawn would take a long time. */
const MARKS = 3000;

/** The same numbers on every start, from 0 to 1. */
function scatter(seed: number): () => number {
  let now = seed;
  return () => (now = (now * 1103515245 + 12345) % 2147483648) / 2147483648;
}

function trace(ctx: CanvasRenderingContext2D, points: readonly Point[]): void {
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}

function paintArea(ctx: CanvasRenderingContext2D, { kind, points }: Area): void {
  const [ground, marks] = SOIL_COLOURS[kind];
  const [xs, ys] = [points.map((p) => p[0]), points.map((p) => p[1])];
  const [x1, y1, x2, y2] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const [w, h] = [x2 - x1, y2 - y1];
  ctx.save();
  trace(ctx, points);
  ctx.fillStyle = ground;
  ctx.fill();
  ctx.clip();
  ctx.strokeStyle = ctx.fillStyle = marks;
  ctx.lineCap = 'round';
  ctx.beginPath();
  const next = scatter(7 + Math.round(w + 3 * h));
  const many = (each: number) => Math.min(MARKS, Math.round((w * h) / each));
  if (kind === 'carpet') {
    ctx.lineWidth = 2;
    const step = Math.max(12, Math.max(w, h) / 200);
    for (let x = x1; x < x2; x += step) (ctx.moveTo(x, y1), ctx.lineTo(x, y2));
    for (let y = y1; y < y2; y += step) (ctx.moveTo(x1, y), ctx.lineTo(x2, y));
    ctx.stroke();
  } else if (kind === 'grass') {
    ctx.lineWidth = 2.5;
    for (let i = many(260); i > 0; i--) {
      const [x, y] = [x1 + next() * w, y1 + next() * h];
      ctx.moveTo(x, y);
      ctx.lineTo(x + 8 * next() - 4, y + 9);
    }
    ctx.stroke();
  } else if (kind === 'sand') {
    for (let i = many(160); i > 0; i--) {
      const [x, y] = [x1 + next() * w, y1 + next() * h];
      ctx.moveTo(x, y);
      ctx.arc(x, y, 1.6, 0, Math.PI * 2);
    }
    ctx.fill();
  } else {
    ctx.lineWidth = kind === 'ice' ? 3 : 4;
    for (let i = many(kind === 'ice' ? 9000 : 5000); i > 0; i--) {
      const [x, y, long] = [x1 + next() * w, y1 + next() * h, 30 + 60 * next()];
      ctx.moveTo(x, y);
      if (kind === 'ice') ctx.lineTo(x + long, y + long * 0.5);
      else ctx.quadraticCurveTo(x + long / 2, y + 9, x + long, y);
    }
    ctx.stroke();
  }
  ctx.restore();
  trace(ctx, points);
  ctx.strokeStyle = 'rgba(40,46,50,.28)';
  ctx.lineWidth = 2.5;
  ctx.stroke();
}

function paintRamp(ctx: CanvasRenderingContext2D, { at, size: [w, d], turned = 0 }: Ramp): void {
  ctx.save();
  ctx.translate(at[0], at[1]);
  ctx.rotate(radians(turned));
  ctx.fillStyle = PLANK[0];
  ctx.fillRect(-w / 2, -d / 2, w, d);
  ctx.strokeStyle = PLANK[1];
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let x = -w / 2 + 40; x < w / 2; x += 40) (ctx.moveTo(x, -d / 2), ctx.lineTo(x, d / 2));
  ctx.stroke();
  // Where it stops to go up and where it begins to go down.
  ctx.lineWidth = 6;
  ctx.beginPath();
  for (const x of [-1, 1].map((side) => side * (w / 2 - w * RAMP.slopes))) (ctx.moveTo(x, -d / 2), ctx.lineTo(x, d / 2));
  ctx.stroke();
  ctx.restore();
}

/** Paints what lies flat on the floor. Lines come later and lie on top of it. */
export function paintYard(ctx: CanvasRenderingContext2D, { areas = [], ramps = [] }: Pick<Place, 'areas' | 'ramps'>): void {
  for (const area of areas) paintArea(ctx, area);
  for (const ramp of ramps) paintRamp(ctx, ramp);
}

const stuff = (color: string, more: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, ...more });
const glowing = (color: string): THREE.MeshBasicMaterial => new THREE.MeshBasicMaterial({ color, toneMapped: false });
const solid = (geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh => {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  return mesh;
};

/** The two rails of a ramp go up and down with it. */
function railsAt({ at, size: [w, d], turned = 0, tall }: Ramp): THREE.Object3D {
  const [half, long, above] = [w / 2, w * RAMP.slopes, RAMP.above];
  const side = new THREE.Shape([[-half, 0], [-half, above], [-half + long, tall + above], [half - long, tall + above], [half, above], [half, 0]].map(([x, y]) => new THREE.Vector2(x, y)));
  const geometry = new THREE.ExtrudeGeometry(side, { depth: RAMP.thick, bevelEnabled: false });
  const node = new THREE.Group();
  for (const z of [-d / 2, d / 2 - RAMP.thick]) node.add(solid(geometry, stuff('#9a7443', { roughness: 0.75 }), 0, 0, z));
  node.position.set(at[0], 0, -at[1]);
  node.rotation.y = radians(turned);
  return node;
}

const BUILD: Record<Find['kind'], (node: THREE.Group) => void> = {
  // A bottle with a valve, and what comes out of it.
  gas: (node) => {
    node.add(solid(new THREE.CapsuleGeometry(24, 56, 6, 24), stuff('#e0a92e', { roughness: 0.4 }), 0, 50), solid(new THREE.CylinderGeometry(6, 6, 20, 16), stuff('#b9a06a', { metalness: 0.6 }), 0, 110), solid(new THREE.BoxGeometry(26, 6, 6), stuff('#3b4248'), 0, 118));
    for (const [x, y, r] of [[14, 128, 9], [26, 142, 13], [20, 162, 17]] as const) {
      const puff = solid(new THREE.SphereGeometry(r, 16, 12), new THREE.MeshBasicMaterial({ color: '#c9c7a2', transparent: true, opacity: 0.3, depthWrite: false }), x, y);
      puff.userData.shines = true;
      node.add(puff);
    }
  },
  heater: (node) => {
    const { size: [w, d] } = FIND_SIZES.heater!;
    node.add(solid(new RoundedBoxGeometry(w, 110, d, 3, 8), stuff('#d9dcdd', { roughness: 0.45 }), 0, 63), solid(new THREE.BoxGeometry(w - 20, 8, d + 14), stuff('#3b4248'), 0, 4));
    for (const y of [36, 54, 72, 90]) for (const z of [-1, 1]) {
      const bar = solid(new THREE.CapsuleGeometry(3.4, w - 44, 4, 10).rotateZ(Math.PI / 2), glowing('#ff8a3c'), 0, y, z * (d / 2 + 0.5));
      bar.userData.shines = true;
      node.add(bar);
    }
  },
  speaker: (node) => {
    const { size: [w, d] } = FIND_SIZES.speaker!;
    const cone = (r: number, y: number) => solid(new THREE.CylinderGeometry(r, r * 0.55, 8, 32).rotateX(Math.PI / 2), stuff('#23272b', { roughness: 0.9 }), 0, y, d / 2 - 1);
    node.add(solid(new RoundedBoxGeometry(w, 130, d, 3, 6), stuff('#5d4632', { roughness: 0.7 }), 0, 65), cone(31, 45), cone(16, 100));
  },
  card: (node) => {
    node.add(solid(new RoundedBoxGeometry(85.6, 1.6, 54, 2, 0.7), stuff('#f7f8f9', { roughness: 0.35 }), 0, 1), solid(new THREE.BoxGeometry(85.6, 0.5, 12), stuff('#3f7fd0'), 0, 1.7, -14));
  },
  magnet: (node) => {
    node.add(solid(new THREE.CylinderGeometry(11, 11, 5, 32), stuff('#c4c8cb', { metalness: 0.85, roughness: 0.25 }), 0, 2.5), solid(new THREE.CylinderGeometry(11, 11, 0.6, 32), stuff('#d9534a'), 0, 5.2));
  },
};

export function findOf({ kind, at, turned = 0 }: Find): THREE.Object3D {
  const node = new THREE.Group();
  BUILD[kind](node);
  node.position.set(at[0], 0, -at[1]);
  node.rotation.y = radians(turned);
  return node;
}

/** All of a place that stands up and is no wall, lamp or toy. */
export const yardOf = ({ ramps = [], finds = [] }: Pick<Place, 'ramps' | 'finds'>): THREE.Object3D[] => [...ramps.map(railsAt), ...finds.map(findOf)];

/** The same seen from above, for a flat drawing. */
export const FIND_COLOURS: Record<Find['kind'], string> = { gas: '#e0a92e', heater: '#e98a4b', speaker: '#5d4632', card: '#f7f8f9', magnet: '#d9534a' };

export function drawYard({ ramps = [], finds = [] }: Pick<Place, 'ramps' | 'finds'>, fill: (at: Point, size: Point, angle: number, color: string) => void): void {
  for (const { at: [x, y], size: [w, d], turned = 0 } of ramps) {
    const [a, off] = [radians(turned), (d - RAMP.thick) / 2];
    for (const v of [off, -off]) fill([x - Math.sin(a) * v, y + Math.cos(a) * v], [w, RAMP.thick], a, '#9a7443');
  }
  for (const { kind, at, turned = 0 } of finds) fill(at, FIND_SIZES[kind].size as Point, radians(turned), FIND_COLOURS[kind]);
}

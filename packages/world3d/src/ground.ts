import type { Point } from '@coff/catalog';
import type { Cube } from '@coff/project';
import { PLATES, radians, STAYS, type Body, type Place } from '@coff/robot';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { paintYard } from './yard.ts';

export const LOOKS = { wall: '#e4e2da', wood: '#c39a63', red: '#d9534a', blue: '#3f7fd0', green: '#4fa565' } as const;
const FLOOR = '#d6d3c9';
const TABLE = '#e6dcc8';
const MOWN = '#a9cc86';
export const INK = '#17181a';
/** Millimetres between two corners of a floor with hills. */
const MESH = 20;

export type Plane = { canvas: HTMLCanvasElement; mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> };

export function canvasPlane(): Plane {
  const mesh = new THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ roughness: 0.85 }));
  mesh.receiveShadow = true;
  return { canvas: document.createElement('canvas'), mesh };
}

/** Lays a picture on the floor. It goes up and down as the floor does. */
export function lay({ canvas, mesh }: Plane, place: Place, ground: (x: number, y: number) => number, scale: number, above: number): void {
  const [w, h] = place.size;
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const bumpy = !!place.hills?.length || !!place.ramps?.length;
  const geometry = new THREE.PlaneGeometry(w, h, bumpy ? Math.ceil(w / MESH) : 1, bumpy ? Math.ceil(h / MESH) : 1).rotateX(-Math.PI / 2).translate(w / 2, 0, -h / 2);
  const spots = geometry.getAttribute('position');
  for (let i = 0; i < spots.count; i++) spots.setY(i, above + (bumpy ? ground(spots.getX(i), -spots.getZ(i)) : 0));
  geometry.computeVertexNormals();
  mesh.geometry.dispose();
  mesh.geometry = geometry;
  mesh.material.map?.dispose();
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  mesh.material.map = map;
  mesh.material.needsUpdate = true;
}

/** Pixels of the picture for a millimetre: small places are looked at from nearer. */
export const finenessOf = ({ size }: Place): number => Math.min(3, Math.max(1, 2000 / Math.max(...size)));

export function paintFloor({ canvas, mesh }: Plane, place: Place, body: Body, fine: number): void {
  const { size: [w, h], stripes, start, open, hills = [], goals = [], targets = [] } = place;
  const ctx = canvas.getContext('2d')!;
  // Millimetres, with y away from the viewer as on the floor.
  ctx.setTransform(fine, 0, 0, -fine, 0, h * fine);
  ctx.fillStyle = open ? TABLE : place.cover === 'grass' ? MOWN : FLOOR;
  ctx.fillRect(0, 0, w, h);
  for (const { at: [x, y], radius, tall } of hills) {
    const shade = ctx.createRadialGradient(x, y, 0, x, y, radius);
    const [r, g, b] = tall > 0 ? [176, 128, 70] : [70, 96, 120];
    for (let i = 0; i <= 8; i++) shade.addColorStop(i / 8, `rgba(${r},${g},${b},${0.42 * Math.cos((i / 8) * (Math.PI / 2)) ** 2})`);
    ctx.fillStyle = shade;
    ctx.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
    // A ring for every centimetre of height, as on a map.
    ctx.strokeStyle = `rgba(${r - 50},${g - 50},${b - 40},.35)`;
    ctx.lineWidth = 1.5;
    for (let high = 10; high < Math.abs(tall); high += 10) {
      ctx.beginPath();
      ctx.arc(x, y, (radius * Math.acos(Math.sqrt(high / Math.abs(tall)))) / (Math.PI / 2), 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  paintYard(ctx, place);
  // A line every ten centimetres, so that a distance can be read.
  ctx.strokeStyle = 'rgba(40,46,50,.07)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let x = 100; x < w; x += 100) (ctx.moveTo(x, 0), ctx.lineTo(x, h));
  for (let y = 100; y < h; y += 100) (ctx.moveTo(0, y), ctx.lineTo(w, y));
  ctx.stroke();
  for (const { at: [x, y], size, look = 'green', out } of goals) {
    ctx.fillStyle = ctx.strokeStyle = LOOKS[look];
    ctx.lineWidth = 2.5;
    if (out) {
      // Nothing may stay inside of this ring.
      ctx.globalAlpha = 0.09;
      ctx.beginPath();
      ctx.arc(x, y, size / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      continue;
    }
    ctx.globalAlpha = 0.28;
    ctx.fillRect(x - size / 2, y - size / 2, size, size);
    ctx.globalAlpha = 1;
    ctx.strokeRect(x - size / 2, y - size / 2, size, size);
  }
  ctx.lineCap = ctx.lineJoin = 'round';
  // The way of a target that goes to and fro.
  ctx.strokeStyle = 'rgba(40,46,50,.28)';
  ctx.lineWidth = 10;
  ctx.beginPath();
  for (const { at, to } of targets) if (to) (ctx.moveTo(...at), ctx.lineTo(...to));
  ctx.stroke();
  for (const { points, closed, width, look } of stripes) {
    ctx.strokeStyle = look ? LOOKS[look] : INK;
    // A short piece of color is a field with straight ends, and the line goes on over it.
    ctx.lineCap = look ? 'butt' : 'round';
    ctx.lineWidth = width;
    ctx.beginPath();
    points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    if (closed) ctx.closePath();
    ctx.stroke();
  }
  if (!STAYS.has(body)) {
    // Where it starts and where it looks.
    const { front, back, wide } = PLATES[body];
    const side = body === 'legs' ? 70 : body === 'tracks' ? 40 : 16;
    // The arms of a drone reach further than its plate, and its place has a mark of its own.
    const tip = body === 'drone' ? 128 : front + 52;
    ctx.translate(start[0], start[1]);
    ctx.rotate(radians(start[2]));
    ctx.strokeStyle = ctx.fillStyle = 'rgba(24,120,170,.45)';
    ctx.lineWidth = 3;
    ctx.setLineDash([14, 10]);
    if (body !== 'drone') ctx.strokeRect(back - 12, -wide / 2 - side, front - back + 30, wide + 2 * side);
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(tip, 0);
    ctx.lineTo(tip - 24, -14);
    ctx.lineTo(tip - 24, 14);
    ctx.fill();
  }
  mesh.material.map!.needsUpdate = true;
}

/** The board of a table that has no fence. */
export function tableTop([w, h]: Point): THREE.Object3D {
  const mesh = new THREE.Mesh(new RoundedBoxGeometry(w + 8, 18, h + 8, 3, 4), new THREE.MeshStandardMaterial({ color: '#b08a58', roughness: 0.7 }));
  mesh.position.set(w / 2, -9.4, -h / 2);
  return mesh;
}

export function block([x, y]: Point, [w, h, d]: [number, number, number], turned: number, color: string, round: number): THREE.Object3D {
  const mesh = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(round, h / 2)), new THREE.MeshStandardMaterial({ color, roughness: 0.7 }));
  mesh.position.set(x, h / 2, -y);
  mesh.rotation.y = radians(turned);
  return mesh;
}

/** A cube with its middle in the origin. */
export function cubeOf({ size, look }: Cube): THREE.Mesh {
  const mesh = new THREE.Mesh(new RoundedBoxGeometry(size, size, size, 3, 2), new THREE.MeshStandardMaterial({ color: LOOKS[look], roughness: 0.5 }));
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

export function bulb(): THREE.Object3D {
  const node = new THREE.Group();
  const foot = new THREE.Mesh(new THREE.CylinderGeometry(24, 30, 12, 32), new THREE.MeshStandardMaterial({ color: '#3b4248', roughness: 0.4 }));
  foot.position.y = 6;
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(5, 5, 50, 16), foot.material.clone());
  neck.position.y = 36;
  const glass = new THREE.Mesh(new THREE.SphereGeometry(30, 32, 24), new THREE.MeshBasicMaterial({ color: '#fff1cf', toneMapped: false }));
  glass.position.y = 84;
  glass.userData.shines = true;
  node.add(foot, neck, glass);
  return node;
}

export function candle(): THREE.Object3D {
  const node = new THREE.Group();
  const wax = new THREE.Mesh(new THREE.CylinderGeometry(18, 18, 60, 32), new THREE.MeshStandardMaterial({ color: '#f3ead6', roughness: 0.6 }));
  wax.position.y = 30;
  const flame = new THREE.Mesh(new THREE.SphereGeometry(8, 20, 16).scale(1, 2.1, 1), new THREE.MeshBasicMaterial({ color: '#ffb640', toneMapped: false }));
  flame.position.y = 80;
  flame.userData.shines = true;
  node.add(wax, flame);
  return node;
}

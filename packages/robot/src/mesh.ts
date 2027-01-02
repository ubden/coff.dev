import { textOf } from '@coff/project';

// Reads the meshes that people draw for their robots: STL, OBJ and GLB. Written from the published descriptions of the
// formats: the two kinds of STL, the OBJ of Wavefront and glTF 2.0 of Khronos. Only triangles and their colours are
// taken; pictures, bones and movements stay in the file.

/** Nine numbers for each triangle, and a colour when the file has one. */
export interface Mesh {
  corners: Float32Array;
  color?: string;
}

/** So many triangles are read from one file. */
export const MOST = 500_000;

export type MeshProblem = 'kind' | 'broken' | 'big' | 'extra' | 'empty';
/** Says why a mesh could not be read. */
export class MeshError extends Error {
  readonly problem: MeshProblem;
  constructor(problem: MeshProblem) {
    super(problem);
    this.problem = problem;
  }
}
const fail = (problem: MeshProblem = 'broken'): never => {
  throw new MeshError(problem);
};

/** Reads one file. The end of its name tells what it is. */
export function readMesh(name: string, data: Uint8Array): Mesh[] {
  const end = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  const meshes = end === 'stl' ? [{ corners: stl(data) }] : end === 'obj' ? [{ corners: obj(textOf(data, true) ?? fail()) }] : end === 'glb' ? glb(data) : fail('kind');
  const kept = meshes.filter((m) => m.corners.length);
  if (!kept.length) fail('empty');
  for (const { corners } of kept) for (let i = 0; i < corners.length; i++) if (!(Math.abs(corners[i]!) < 1e7)) fail();
  return kept;
}

/** 80 bytes of anything, the number of triangles, then 50 bytes for each: its normal, three corners and two bytes more. The other kind is text. */
function stl(data: Uint8Array): Float32Array {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const count = data.length >= 84 ? view.getUint32(80, true) : -1;
  // Some programs put words of their own behind the last triangle.
  if (count >= 0 && (data.length === 84 + 50 * count || (count && data.length > 84 + 50 * count && data.subarray(84).includes(0)))) {
    if (count > MOST) fail('big');
    const corners = new Float32Array(count * 9);
    for (let i = 0; i < count; i++) for (let k = 0; k < 9; k++) corners[i * 9 + k] = view.getFloat32(84 + i * 50 + 12 + k * 4, true);
    return corners;
  }
  const text = textOf(data, true) ?? fail();
  if (!/^\s*solid/i.test(text)) fail();
  const all: number[] = [];
  for (const m of text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/gi)) {
    if (all.length >= MOST * 9) fail('big');
    all.push(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  if (all.length % 9) fail();
  return Float32Array.from(all);
}

/** `v` is a corner, `f` a face with as many of them as it likes, counted from 1 or from the end. */
function obj(text: string): Float32Array {
  const spots: number[] = [];
  const all: number[] = [];
  for (const line of text.split(/\r?\n/)) {
    const [what, ...rest] = line.trim().split(/\s+/);
    if (what === 'v') {
      if (spots.length >= MOST * 9) fail('big');
      spots.push(Number(rest[0]), Number(rest[1]), Number(rest[2]));
    } else if (what === 'f') {
      const corners = rest.map((r) => {
        const n = parseInt(r, 10);
        const at = n < 0 ? spots.length / 3 + n : n - 1;
        return at >= 0 && at < spots.length / 3 ? at : fail();
      });
      if (all.length + corners.length * 9 > MOST * 9) fail('big');
      // A fan around its first corner, as every viewer does it.
      for (let i = 2; i < corners.length; i++) for (const at of [corners[0]!, corners[i - 1]!, corners[i]!]) all.push(spots[at * 3]!, spots[at * 3 + 1]!, spots[at * 3 + 2]!);
    }
  }
  return Float32Array.from(all);
}

const WIDTH: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

interface Accessor { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean; sparse?: unknown }
interface Node { mesh?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }
interface Gltf {
  extensionsRequired?: string[];
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: Node[];
  meshes?: { primitives: { attributes: Record<string, number>; indices?: number; mode?: number; material?: number }[] }[];
  materials?: { pbrMetallicRoughness?: { baseColorFactor?: number[] } }[];
  accessors?: Accessor[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[];
}

/** Columns of a matrix, as glTF keeps them. */
type Matrix = readonly number[];
const ONE: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const times = (a: Matrix, b: Matrix): Matrix => Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((sum, k) => sum + a[k * 4 + (i % 4)]! * b[Math.floor(i / 4) * 4 + k]!, 0));

function matrixOf({ matrix, translation: t = [0, 0, 0], rotation: q = [0, 0, 0, 1], scale: s = [1, 1, 1] }: Node): Matrix {
  if (matrix) return matrix.length === 16 ? matrix : fail();
  const [x, y, z, w] = [q[0] ?? 0, q[1] ?? 0, q[2] ?? 0, q[3] ?? 1];
  return [
    (1 - 2 * (y * y + z * z)) * s[0]!, 2 * (x * y + z * w) * s[0]!, 2 * (x * z - y * w) * s[0]!, 0,
    2 * (x * y - z * w) * s[1]!, (1 - 2 * (x * x + z * z)) * s[1]!, 2 * (y * z + x * w) * s[1]!, 0,
    2 * (x * z + y * w) * s[2]!, 2 * (y * z - x * w) * s[2]!, (1 - 2 * (x * x + y * y)) * s[2]!, 0,
    t[0]!, t[1]!, t[2]!, 1,
  ];
}

/** A header of 12 bytes, then a piece of JSON that describes the scene and a piece with the numbers. */
function glb(data: Uint8Array): Mesh[] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.length < 20 || view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2) fail();
  let [at, json, bin] = [12, undefined as Gltf | undefined, undefined as Uint8Array | undefined];
  while (at + 8 <= data.length) {
    const [long, kind] = [view.getUint32(at, true), view.getUint32(at + 4, true)];
    if (at + 8 + long > data.length) fail();
    const piece = data.subarray(at + 8, at + 8 + long);
    if (kind === 0x4e4f534a && !json) {
      try {
        json = JSON.parse(textOf(piece) ?? '') as Gltf;
      } catch {
        fail();
      }
    } else if (kind === 0x004e4942) bin ??= piece;
    at += 8 + long;
  }
  const gltf = json ?? fail();
  // A small file can name the same numbers again and again.
  let read = 0;
  // Meshes that are packed in a way of their own, such as Draco.
  if (gltf.extensionsRequired?.length) fail('extra');
  const numbers = (index: number, parts: number): Float64Array => {
    const a = gltf.accessors?.[index] ?? fail();
    const v = gltf.bufferViews?.[a.bufferView ?? -1];
    const wide = WIDTH[a.componentType];
    if (a.sparse || !v || v.buffer !== 0 || !bin || !wide || !(a.count >= 0 && a.count <= MOST * 3)) return fail(a.sparse ? 'extra' : 'broken');
    if ((read += a.count) > MOST * 6) return fail('big');
    const [from, step] = [(v.byteOffset ?? 0) + (a.byteOffset ?? 0), v.byteStride ?? wide * parts];
    if (!Number.isInteger(from) || from < 0 || from + step * (a.count - 1) + wide * parts > bin.length) return fail();
    const look = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
    const out = new Float64Array(a.count * parts);
    for (let i = 0; i < a.count; i++)
      for (let k = 0; k < parts; k++) {
        const p = from + i * step + k * wide;
        out[i * parts + k] = a.componentType === 5126 ? look.getFloat32(p, true) : a.componentType === 5125 ? look.getUint32(p, true) : a.componentType === 5123 ? look.getUint16(p, true) : a.componentType === 5122 ? look.getInt16(p, true) : a.componentType === 5121 ? look.getUint8(p) : look.getInt8(p);
      }
    return out;
  };
  // Pieces of one colour become one mesh. The last one holds those without a colour.
  const found = new Map<string | undefined, Float32Array[]>();
  let [count, triangles] = [0, 0];
  const walk = (index: number, above: Matrix, depth: number): void => {
    const node = gltf.nodes?.[index] ?? fail();
    if (depth > 40 || ++count > 20_000) return fail('big');
    const here = times(above, matrixOf(node));
    for (const { attributes, indices, mode = 4, material } of gltf.meshes?.[node.mesh ?? -1]?.primitives ?? []) {
      // Points and lines have no surface.
      if (++count > 20_000) return fail('big');
      if (mode < 4 || attributes.POSITION === undefined) continue;
      const spots = numbers(attributes.POSITION, 3);
      const order = indices === undefined ? Float64Array.from({ length: spots.length / 3 }, (_, i) => i) : numbers(indices, 1);
      const here3 = mode === 4 ? Math.floor(order.length / 3) : Math.max(0, order.length - 2);
      if ((triangles += here3) > MOST) fail('big');
      const corners = new Float32Array(here3 * 9);
      for (let i = 0; i < here3; i++) {
        // In a strip every second triangle goes round the other way. A fan has one corner in all of them.
        const three = mode === 4 ? [3 * i, 3 * i + 1, 3 * i + 2] : mode === 5 ? (i % 2 ? [i + 1, i, i + 2] : [i, i + 1, i + 2]) : [0, i + 1, i + 2];
        three.forEach((o, k) => {
          const s = order[o]! * 3;
          if (!(s >= 0 && s + 2 < spots.length)) fail();
          const [x, y, z] = [spots[s]!, spots[s + 1]!, spots[s + 2]!];
          const out = [0, 1, 2].map((r) => here[r]! * x + here[4 + r]! * y + here[8 + r]! * z + here[12 + r]!);
          // Up is y in a glTF and z in a robot.
          corners.set([out[0]!, -out[2]!, out[1]!], i * 9 + k * 3);
        });
      }
      const paint = gltf.materials?.[material ?? -1]?.pbrMetallicRoughness?.baseColorFactor;
      const color = paint && hex(paint.map((c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)));
      found.set(color, [...(found.get(color) ?? []), corners]);
    }
    for (const child of node.children ?? []) walk(child, here, depth + 1);
  };
  const tops = gltf.scenes?.[gltf.scene ?? 0]?.nodes ?? gltf.nodes?.map((_, i) => i) ?? [];
  for (const top of tops) walk(top, ONE, 0);
  return [...found].map(([color, pieces]) => {
    const corners = new Float32Array(pieces.reduce((sum, p) => sum + p.length, 0));
    let at = 0;
    for (const p of pieces) (corners.set(p, at), (at += p.length));
    return { corners, ...(color !== undefined && { color }) };
  });
}

/** Red, green and blue from 0 to 1. */
export const hex = (color: readonly number[]): string => `#${[0, 1, 2].map((i) => Math.round(Math.max(0, Math.min(1, color[i] || 0)) * 255).toString(16).padStart(2, '0')).join('')}`;

/** Makes a mesh coarser until it has no more than so many triangles: corners that lie close together become one. */
export function fewer(corners: Float32Array, most: number): Float32Array {
  if (corners.length / 9 <= most) return corners;
  const [low, high] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (let i = 0; i < corners.length; i++) {
    low[i % 3] = Math.min(low[i % 3]!, corners[i]!);
    high[i % 3] = Math.max(high[i % 3]!, corners[i]!);
  }
  const long = Math.max(...high.map((h, i) => h - low[i]!), 1e-9);
  let out = corners;
  // A surface has about as many triangles as the square of the boxes along it, so a second try mostly fits.
  for (let cells = Math.ceil(Math.sqrt(most) * 1.5), round = 0; round < 12 && out.length / 9 > most; round++) {
    out = joined(corners, low, long, cells);
    cells = Math.max(4, Math.floor(cells * Math.min(0.95, 0.97 * Math.sqrt((most * 9) / out.length))));
  }
  return out.length / 9 > most ? out.slice(0, most * 9) : out;
}

/** Makes one corner, their middle, of all that lie in the same box of a grid. */
function joined(corners: Float32Array, low: readonly number[], long: number, cells: number): Float32Array {
  const boxes = new Map<number, number>();
  const sums: number[] = [];
  const at = new Int32Array(corners.length / 3);
  for (let i = 0; i < at.length; i++) {
    let key = 0;
    for (let k = 0; k < 3; k++) key = key * (cells + 1) + Math.floor(((corners[i * 3 + k]! - low[k]!) / long) * cells);
    let box = boxes.get(key);
    if (box === undefined) (boxes.set(key, (box = boxes.size)), sums.push(0, 0, 0, 0));
    for (let k = 0; k < 3; k++) sums[box * 4 + k]! += corners[i * 3 + k]!;
    sums[box * 4 + 3]!++;
    at[i] = box;
  }
  const kept: number[] = [];
  const seen = new Set<number>();
  for (let i = 0; i < at.length; i += 3) {
    const [a, b, c] = [at[i]!, at[i + 1]!, at[i + 2]!];
    if (a === b || b === c || a === c) continue;
    // The same three corners in any order are the same triangle.
    const [first, last] = [Math.min(a, b, c), Math.max(a, b, c)];
    const name = (first * boxes.size + (a + b + c - first - last)) * boxes.size + last;
    if (seen.has(name)) continue;
    seen.add(name);
    for (const box of [a, b, c]) for (let k = 0; k < 3; k++) kept.push(sums[box * 4 + k]! / sums[box * 4 + 3]!);
  }
  return Float32Array.from(kept);
}

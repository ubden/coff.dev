import * as THREE from 'three';
import { Cloths } from './cloths.ts';
import { byteOf, Lights, skinOf } from './lights.ts';
import { Smoother } from './smooth.ts';
import { Corners, over, Paper, Pen, type Level } from './paper.ts';

/** Points from side to side of the picture that the sun sees. */
const SHADOW = 1024;
/** What lies on something else is this much closer to the eye. */
const ABOVE = 0.0005;

type Look = THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;

/** A body and where it is. Things that are drawn in many places at once become one for each. */
interface Thing {
  geometry: THREE.BufferGeometry;
  look: THREE.Material;
  at: THREE.Matrix4;
  /** The part of its corners that has this look. */
  from: number;
  count: number;
  order: number;
  far: number;
}

const numbers = (geometry: THREE.BufferGeometry, name: string): ArrayLike<number> | undefined => geometry.getAttribute(name)?.array;
const three = (v: THREE.Vector3): [number, number, number] => [v.x, v.y, v.z];
const bright = (c: THREE.Color, much: number): [number, number, number] => [c.r * much, c.g * much, c.b * much];

/** A scene as the library knows it, drawn by the processor: for computers without 3D graphics. It knows what the scenes of Coff.dev use and nothing else. */
export class SoftPicture {
  /** Four bytes for each point, not multiplied with how much they cover. */
  out = new Uint8ClampedArray(0);
  /** Something is somewhere else, so that the sun has to look again. */
  moved = true;
  /** What the sun saw belongs to this picture already. */
  private fresh = true;
  shadows = true;
  exposure = 1;
  private paper = new Paper(0, 0);
  private words = new Uint32Array(0);
  private readonly lights = new Lights();
  private readonly cloths = new Cloths();
  private readonly smoother = new Smoother();
  private readonly corners = new Corners();
  private readonly pen = new Pen(this.corners, this.paper);
  private readonly sunny = new Paper(SHADOW, SHADOW, true);
  private readonly number = new Float32Array(1);
  private readonly bits = new Uint32Array(this.number.buffer);
  /** What the last picture showed: everything solid, and everything but the soft lights. */
  private seen = 0;
  private known = 0;
  /** The last picture without the soft lights. */
  private base = new Uint8ClampedArray(0);

  get w(): number {
    return this.paper.w;
  }

  get h(): number {
    return this.paper.h;
  }

  resize(w: number, h: number): void {
    if (w === this.w && h === this.h) return;
    this.paper = new Paper(w, h);
    this.out = new Uint8ClampedArray(4 * w * h);
    this.words = new Uint32Array(this.out.buffer);
    this.base = new Uint8ClampedArray(this.out.length);
    this.seen = this.known = 0;
  }

  /** True when more than the soft lights had to be drawn. */
  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera): boolean {
    if (!this.w || !this.h) return false;
    scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    const all = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const { things, points, lines } = this.collect(scene, all, camera);
    const solid = things.filter((t) => !t.look.transparent);
    const clear = things.filter((t) => t.look.transparent).sort((a, b) => a.order - b.order || b.far - a.far);
    const glows = new Map<THREE.Material, number>();
    const { own } = this.lights;
    for (const { look } of solid) {
      const { emissive, emissiveIntensity } = look as THREE.MeshStandardMaterial;
      if (!emissive || !emissiveIntensity || glows.has(look) || glows.size > 253) continue;
      glows.set(look, glows.size + 1);
      own.set(bright(emissive, emissiveIntensity), 3 * glows.size);
    }
    // Where only lights go on and off, everything is still where it was.
    const now = this.sum(2166136261, solid, glows, all);
    const whole = this.sum(this.lit(now), clear, glows, all);
    if (this.fresh && !lines.length && whole === this.known) {
      this.out.set(this.base);
      for (const glow of points) this.glow(glow, all, camera);
      return false;
    }
    [this.known, this.fresh] = [whole, true];
    if (now !== this.seen) {
      this.seen = now;
      this.paper.near.fill(0);
      this.pen.paper = this.paper;
      for (const thing of solid) this.body(thing, all, camera.near, glows.get(thing.look) ?? 0);
    }
    this.lights.light(this.paper, this.words);
    this.smoother.smooth(this.paper, this.out);
    this.pen.paper = this.paper;
    for (const thing of clear) this.glass(thing, all, camera.near);
    for (const line of lines) this.line(line, all, camera.near);
    this.base.set(this.out);
    for (const glow of points) this.glow(glow, all, camera);
    return true;
  }

  /** Everything that is there, and the light that falls on it. */
  private collect(scene: THREE.Scene, all: THREE.Matrix4, camera: THREE.PerspectiveCamera): { things: Thing[]; points: THREE.Points[]; lines: THREE.Line[] } {
    const things: Thing[] = [];
    const casting: Thing[] = [];
    const points: THREE.Points[] = [];
    const lines: THREE.Line[] = [];
    const { lights } = this;
    lights.exposure = this.exposure;
    lights.room = scene.environmentIntensity;
    lights.lamps = [];
    const view = new THREE.Frustum().setFromProjectionMatrix(all);
    const [ball, eye] = [new THREE.Sphere(), new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld)];
    let sun: THREE.DirectionalLight | undefined;
    const walk = (o: THREE.Object3D): void => {
      if (!o.visible) return;
      if (o instanceof THREE.Mesh) {
        const geometry = o.geometry as THREE.BufferGeometry;
        const count = geometry.index?.count ?? geometry.getAttribute('position')?.count ?? 0;
        if (!geometry.boundingSphere) geometry.computeBoundingSphere();
        const looks = o.material as THREE.Material | THREE.Material[];
        const parts = Array.isArray(looks) ? geometry.groups.map((g) => ({ look: looks[g.materialIndex ?? 0]!, from: g.start, count: g.count })) : [{ look: looks, from: 0, count }];
        const places = o instanceof THREE.InstancedMesh ? Array.from({ length: o.count }, (_, i) => new THREE.Matrix4().multiplyMatrices(o.matrixWorld, new THREE.Matrix4().fromArray(o.instanceMatrix.array, 16 * i))) : [o.matrixWorld];
        for (const at of places) {
          ball.copy(geometry.boundingSphere!).applyMatrix4(at);
          const inside = !o.frustumCulled || view.intersectsSphere(ball);
          const far = ball.center.distanceTo(eye);
          for (const part of parts) {
            if (!part.look.visible || !part.count) continue;
            const thing: Thing = { ...part, geometry, at, order: o.renderOrder, far };
            if (inside) things.push(thing);
            if (o.castShadow) casting.push(thing);
          }
        }
      } else if (o instanceof THREE.Points) points.push(o);
      else if (o instanceof THREE.Line) lines.push(o);
      else if (o instanceof THREE.DirectionalLight) sun ??= o;
      else if (o instanceof THREE.HemisphereLight) {
        lights.sky = bright(o.color, o.intensity / Math.PI);
        lights.ground = bright(o.groundColor, o.intensity / Math.PI);
      } else if (o instanceof THREE.PointLight && o.intensity > 0) lights.lamps.push({ at: three(new THREE.Vector3().setFromMatrixPosition(o.matrixWorld)), color: bright(o.color, o.intensity / Math.PI) });
      for (const child of o.children) walk(child);
    };
    walk(scene);

    const e = camera.projectionMatrix.elements;
    const [x, y, z] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    camera.matrixWorld.extractBasis(x, y, z);
    lights.eye = { at: three(eye), right: three(x.divideScalar(e[0]!)), up: three(y.divideScalar(e[5]!)), ahead: three(z.negate()) };
    lights.sun = [0, 0, 0];
    lights.shadow = undefined;
    if (sun && sun.intensity > 0) {
      const way = new THREE.Vector3().setFromMatrixPosition(sun.matrixWorld).sub(new THREE.Vector3().setFromMatrixPosition(sun.target.matrixWorld)).normalize();
      lights.sunWay = three(way);
      lights.sun = bright(sun.color, sun.intensity / Math.PI);
      if (this.shadows && sun.castShadow) this.castAll(sun, casting);
    }
    return { things, points, lines };
  }

  /** What the sun sees. Only the far sides of the bodies count, so that none of them shades itself. */
  private castAll(sun: THREE.DirectionalLight, things: readonly Thing[]): void {
    const { shadow } = sun;
    const { sunny, corners, pen } = this;
    if (this.moved) {
      this.moved = this.fresh = false;
      shadow.updateMatrices(sun);
      sunny.near.fill(0);
      pen.paper = sunny;
      const m = new THREE.Matrix4();
      for (const { geometry, look, at, from, count } of things) {
        const spots = numbers(geometry, 'position');
        if (!spots) continue;
        corners.cast(spots, m.multiplyMatrices(shadow.matrix, at).elements, SHADOW);
        const index = geometry.index?.array;
        const side = look.side === THREE.DoubleSide ? 0 : at.determinant() < 0 ? 1 : -1;
        for (let i = from; i < from + count; i += 3) {
          const [a, b, c] = index ? [index[i]!, index[i + 1]!, index[i + 2]!] : [i, i + 1, i + 2];
          if (pen.take(a, b, c, side)) pen.shade();
        }
      }
    }
    const { left, right, near, far } = shadow.camera;
    this.lights.shadow = { paper: sunny, m: shadow.matrix.elements, point: (right - left) / SHADOW, deep: far - near };
  }

  /** The same number together with the light. */
  private lit(from: number): number {
    const { sun, sunWay, sky, ground, lamps, own, room, exposure, shadow } = this.lights;
    return this.reals(from, [...sun, ...sunWay, ...sky, ...ground, room, exposure, shadow ? 1 : 0, ...lamps.flatMap(({ at, color }) => [...at, ...color]), ...own]);
  }

  private reals(h: number, list: Iterable<number>): number {
    for (const v of list) {
      this.number[0] = v;
      h = Math.imul(h ^ this.bits[0]!, 16777619);
    }
    return h;
  }

  /** One number for everything that a picture without its light depends on. */
  private sum(h: number, things: readonly Thing[], glows: ReadonlyMap<THREE.Material, number>, all: THREE.Matrix4): number {
    const add = (v: number) => (h = Math.imul(h ^ v, 16777619));
    h = this.reals(h, all.elements);
    for (const { geometry, look, at, from } of things) {
      h = this.reals(h, at.elements);
      const { color, map, metalness, opacity, emissive, emissiveIntensity } = look as THREE.MeshStandardMaterial;
      for (const v of [geometry.id, (geometry.getAttribute('position') as THREE.BufferAttribute | undefined)?.version ?? 0, look.id, from, color?.getHex() ?? 0, emissive?.getHex() ?? 0, map?.version ?? -1, glows.get(look) ?? 0]) add(v);
      h = this.reals(h, [metalness ?? 0, opacity, emissiveIntensity ?? 0]);
    }
    return h;
  }

  /** Puts the corners of a body onto the picture. */
  private lay({ geometry, at }: Thing, all: THREE.Matrix4, nearest: number, levels: readonly Level[] | undefined): boolean {
    const { corners } = this;
    const spots = numbers(geometry, 'position');
    if (!spots) return false;
    corners.see(spots, new THREE.Matrix4().multiplyMatrices(all, at).elements, this.w, this.h, nearest);
    const ways = numbers(geometry, 'normal');
    if (ways) corners.turn(ways, new THREE.Matrix3().getNormalMatrix(at).elements);
    const uv = levels && numbers(geometry, 'uv');
    if (uv) corners.uv.set(uv as Float32Array);
    return true;
  }

  /** Calls `draw` for each triangle that can be seen, with its first corner. */
  private each({ geometry, look, at, from, count }: Thing, nearest: number, draw: (a: number, b: number, c: number) => void): void {
    const { pen, corners } = this;
    const index = geometry.index?.array;
    // The picture counts downwards, so the front of something turns the other way round.
    const side = look.side === THREE.DoubleSide ? 0 : (at.determinant() < 0 ? 1 : -1) * (look.side === THREE.BackSide ? -1 : 1);
    for (let i = from; i < from + count; i += 3) {
      const [a, b, c] = index ? [index[i]!, index[i + 1]!, index[i + 2]!] : [i, i + 1, i + 2];
      if (pen.take(a, b, c, side)) draw(a, b, c);
      else if (!corners.near[a] !== !corners.near[b] || !corners.near[a] !== !corners.near[c]) {
        const { from, count } = corners.cut([a, b, c], nearest);
        for (let k = 2; k < count; k++) if (pen.take(from, from + k - 1, from + k, side)) draw(from, from + k - 1, from + k);
      }
    }
  }

  private clothOf(look: THREE.Material): readonly Level[] | undefined {
    const { map } = look as Look;
    return map ? this.cloths.of(map) : undefined;
  }

  private readonly closer = (look: THREE.Material): number => (look.polygonOffset ? 1 - ABOVE * look.polygonOffsetFactor : 1);

  private body(thing: Thing, all: THREE.Matrix4, nearest: number, light: number): void {
    const { look, geometry } = thing;
    const levels = this.clothOf(look);
    if (!this.lay(thing, all, nearest, levels)) return;
    const { pen } = this;
    const plain = look instanceof THREE.MeshBasicMaterial;
    const metal = (look as THREE.MeshStandardMaterial).metalness ?? 0;
    const skin = skinOf((look as Look).color.getHex(), metal, plain);
    const closer = this.closer(look);
    const tones = look.vertexColors ? numbers(geometry, 'color') : undefined;
    const tone = new THREE.Color();
    const toneAt = (i: number) => (i * 3 < tones!.length ? skinOf(tone.setRGB(tones![3 * i]!, tones![3 * i + 1]!, tones![3 * i + 2]!).getHex(), metal, plain) : skin);
    this.each(thing, nearest, (a) => pen.solid(tones ? toneAt(a) : skin, light, closer, levels));
  }

  private glass(thing: Thing, all: THREE.Matrix4, nearest: number): void {
    const { look, at } = thing;
    const levels = this.clothOf(look);
    // A texture that is still empty shows nothing.
    if ((look as Look).map && !levels) return;
    if (!this.lay(thing, all, nearest, levels)) return;
    const { pen, out, lights, corners } = this;
    if (look instanceof THREE.ShadowMaterial) {
      const { eye } = lights;
      return this.each(thing, nearest, () =>
        pen.veil(out, (x, y, near) => {
          const [tx, ty, far] = [(2 * x + 1) / this.w - 1, 1 - (2 * y + 1) / this.h, 1 / near];
          const on = (i: 0 | 1 | 2) => eye.at[i] + far * (eye.ahead[i] + tx * eye.right[i] + ty * eye.up[i]);
          return look.opacity * (1 - lights.sunAt(on(0), on(1), on(2), 0, 1, 0));
        }),
      );
    }
    const { color, opacity, depthTest } = look as Look;
    const hex = color.getHex();
    // What is not hidden by anything lies in front of everything.
    const closer = depthTest ? this.closer(look) : 1e9;
    const { emissive, emissiveIntensity, metalness } = look as THREE.MeshStandardMaterial;
    if (look instanceof THREE.MeshBasicMaterial) return this.each(thing, nearest, () => pen.glass(out, hex >> 16, (hex >> 8) & 255, hex & 255, opacity, closer, levels));
    lights.own.set(bright(emissive, emissiveIntensity), 3 * 255);
    const middle = new THREE.Vector3().setFromMatrixPosition(at);
    const from = middle.clone().sub(new THREE.Vector3(...lights.eye.at));
    const skin = skinOf(hex, 0, false);
    this.each(thing, nearest, (a, b, c) => {
      const { way } = corners;
      const on = (i: number) => (way[3 * a + i]! + way[3 * b + i]! + way[3 * c + i]!) / 3;
      const got = lights.shine(skin, metalness, 255, on(0), on(1), on(2), middle.x, middle.y, middle.z, from.x, from.y, from.z, false);
      pen.glass(out, got & 255, (got >> 8) & 255, (got >> 16) & 255, opacity, closer, levels);
    });
  }

  /** Thin lines, such as rain. */
  private line(o: THREE.Line, all: THREE.Matrix4, nearest: number): void {
    const look = o.material as THREE.LineBasicMaterial;
    const spots = numbers(o.geometry as THREE.BufferGeometry, 'position');
    if (!spots || spots.length < 6) return;
    const { corners, out, paper } = this;
    corners.see(spots, new THREE.Matrix4().multiplyMatrices(all, o.matrixWorld).elements, this.w, this.h, nearest);
    const count = Math.min(spots.length / 3, o.geometry.drawRange.count);
    const hex = look.color.getHex();
    const step = o instanceof THREE.LineSegments ? 2 : 1;
    for (let i = 0; i + 1 < count + (o instanceof THREE.LineLoop ? 1 : 0); i += step) {
      const b = (i + 1) % count;
      const [p, q] = [corners.near[i]!, corners.near[b]!];
      if (!p || !q) continue;
      const [x, y, dx, dy] = [corners.x[i]!, corners.y[i]!, corners.x[b]! - corners.x[i]!, corners.y[b]! - corners.y[i]!];
      const long = Math.min(4000, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy), 1)));
      for (let k = 0; k < long; k++) {
        const [u, v] = [Math.floor(x + (dx * k) / long), Math.floor(y + (dy * k) / long)];
        if (u < 0 || v < 0 || u >= this.w || v >= this.h) continue;
        const at = v * this.w + u;
        if (p + ((q - p) * k) / long > paper.near[at]!) over(out, 4 * at, hex >> 16, (hex >> 8) & 255, hex & 255, look.transparent ? look.opacity : 1);
      }
    }
  }

  /** Soft lights, as `Glow` gives them to the graphics card. */
  private glow(o: THREE.Points, all: THREE.Matrix4, camera: THREE.PerspectiveCamera): void {
    const geometry = o.geometry as THREE.BufferGeometry;
    const [spots, tint, size] = [numbers(geometry, 'position'), numbers(geometry, 'tint'), numbers(geometry, 'size')];
    if (!spots || !tint || !size) return;
    const paint = Number((o.material as THREE.ShaderMaterial).uniforms.paint?.value ?? 0);
    const { corners, paper, out, w, h } = this;
    corners.see(spots, new THREE.Matrix4().multiplyMatrices(all, o.matrixWorld).elements, w, h, camera.near);
    const scale = (h / 2) * camera.projectionMatrix.elements[5]!;
    for (let i = 0; i < size.length; i++) {
      const near = corners.near[i]!;
      if (!near) continue;
      const [x, y, r] = [corners.x[i]!, corners.y[i]!, (size[i]! * scale * near) / 2];
      // A little closer to the viewer, so that the surface it shines on does not cut it in half.
      const front = near / (1 - 1.5 * near);
      const [red, green, blue, alpha] = [tint[4 * i]!, tint[4 * i + 1]!, tint[4 * i + 2]!, tint[4 * i + 3]!];
      for (let py = Math.max(0, Math.floor(y - r)); py < Math.min(h, y + r); py++)
        for (let px = Math.max(0, Math.floor(x - r)); px < Math.min(w, x + r); px++) {
          const at = py * w + px;
          const d = Math.hypot(px + 0.5 - x, py + 0.5 - y) / r;
          if (d > 1 || front < paper.near[at]!) continue;
          const strength = alpha * Math.min(1, (1 - d) ** 2.2 + 0.8 * smooth(0.32, 0, d));
          const white = 0.45 * smooth(0.2, 0, d);
          const hides = 0.85 * alpha * smooth(0.34, 0.2, d) * (1 - paint) + strength * paint;
          light(out, 4 * at, strength * byteOf(red + (1 - red) * white), strength * byteOf(green + (1 - green) * white), strength * byteOf(blue + (1 - blue) * white), hides);
        }
    }
  }
}

const smooth = (from: number, to: number, v: number): number => {
  const t = Math.max(0, Math.min(1, (v - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** Adds light to a point and hides a share of what was there. Where nothing was, the light itself covers the page. */
function light(out: Uint8ClampedArray, at: number, r: number, g: number, b: number, hides: number): void {
  const under = (out[at + 3]! / 255) * (1 - hides);
  const [red, green, blue] = [r + out[at]! * under, g + out[at + 1]! * under, b + out[at + 2]! * under];
  const all = Math.min(1, Math.max(hides + under, red / 255, green / 255, blue / 255));
  if (all <= 0) return;
  out[at] = red / all;
  out[at + 1] = green / all;
  out[at + 2] = blue / all;
  out[at + 3] = 255 * all;
}

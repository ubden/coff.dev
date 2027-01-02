import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { smaller } from '../src/soft/cloths.ts';
import { SoftPicture } from '../src/soft/picture.ts';

/** What one point of a picture shows: red, green, blue and how much it covers. */
type Dot = [r: number, g: number, b: number, a: number];

/** A scene, the eye and its picture. */
class Trial {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly picture = new SoftPicture();

  constructor(w = 120, h = 90) {
    // The room is as dark as it is at the scenes.
    this.scene.environmentIntensity = 0.25;
    this.camera = new THREE.PerspectiveCamera(40, w / h, 1, 5000);
    this.camera.position.set(0, 0, 100);
    this.camera.updateProjectionMatrix();
    this.picture.resize(w, h);
  }

  look(x: number, y: number, z: number, at: [number, number, number] = [0, 0, 0]): this {
    this.camera.position.set(x, y, z);
    this.camera.lookAt(...at);
    return this;
  }

  add(geometry: THREE.BufferGeometry, look: THREE.Material, [x, y, z]: [number, number, number] = [0, 0, 0]): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, look);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    this.scene.add(mesh);
    return mesh;
  }

  draw(): boolean {
    return this.picture.render(this.scene, this.camera);
  }

  at(x: number, y: number): Dot {
    const { out, w } = this.picture;
    return [...out.slice(4 * (y * w + x), 4 * (y * w + x) + 4)] as Dot;
  }

  /** The point on which a place of the scene is seen. */
  of(x: number, y: number, z: number): Dot {
    const { w, h } = this.picture;
    this.camera.updateMatrixWorld();
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    return this.at(Math.floor(((v.x + 1) * w) / 2), Math.floor(((1 - v.y) * h) / 2));
  }
}

const plain = (color: string, more: THREE.MeshBasicMaterialParameters = {}) => new THREE.MeshBasicMaterial({ color, toneMapped: false, ...more });
const lit = (color: string) => new THREE.MeshStandardMaterial({ color, roughness: 0.9 });
const bright = ([r, g, b]: Dot) => r + g + b;
/** A sun with a shadow, as the scenes have one. */
function sun(scene: THREE.Scene, from: [number, number, number]): THREE.DirectionalLight {
  const light = new THREE.DirectionalLight('#ffffff', 2);
  light.position.set(...from);
  light.castShadow = true;
  Object.assign(light.shadow.camera, { left: -100, right: 100, top: 100, bottom: -100, near: 1, far: 500 });
  light.shadow.camera.updateProjectionMatrix();
  scene.add(light, light.target);
  return light;
}

describe('a picture that the processor draws', () => {
  it('leaves nothing out between the triangles of a surface', () => {
    const t = new Trial();
    t.add(new THREE.PlaneGeometry(300, 300, 7, 9).rotateZ(0.3), plain('#3366cc'));
    t.draw();
    for (let i = 0; i < t.picture.out.length; i += 4) expect([...t.picture.out.slice(i, i + 4)]).toEqual([0x33, 0x66, 0xcc, 255]);
  });

  it('shows the page where nothing is', () => {
    const t = new Trial();
    t.add(new THREE.PlaneGeometry(10, 10), plain('#ffffff'));
    t.draw();
    expect(t.at(60, 45)).toEqual([255, 255, 255, 255]);
    expect(t.at(3, 3)[3]).toBe(0);
  });

  it('hides what lies behind something else, in whatever order they come', () => {
    for (const first of [true, false]) {
      const t = new Trial();
      const both = [() => t.add(new THREE.PlaneGeometry(40, 40), plain('#ff0000'), [0, 0, 10]), () => t.add(new THREE.PlaneGeometry(80, 80), plain('#00ff00'), [0, 0, -10])];
      (first ? both : both.reverse()).forEach((add) => add());
      t.draw();
      expect(t.at(60, 45)).toEqual([255, 0, 0, 255]);
      expect(t.of(30, 0, -10)).toEqual([0, 255, 0, 255]);
    }
  });

  it('shows a surface from its front only, unless it has two', () => {
    const t = new Trial();
    const mesh = t.add(new THREE.PlaneGeometry(40, 40).rotateY(Math.PI), plain('#ff0000'));
    t.draw();
    expect(t.at(60, 45)[3]).toBe(0);
    mesh.material = plain('#ff0000', { side: THREE.DoubleSide });
    t.draw();
    expect(t.at(60, 45)[3]).toBe(255);
    // Mirrored, the other side is the front.
    mesh.material = plain('#0000ff');
    mesh.scale.x = -1;
    mesh.rotation.y = Math.PI;
    t.draw();
    expect(t.at(60, 45)[3]).toBe(255);
  });

  it('cuts a floor that goes on behind the eye', () => {
    const t = new Trial().look(0, 20, 0, [0, 0, -100]);
    t.add(new THREE.PlaneGeometry(4000, 4000).rotateX(-Math.PI / 2), plain('#806040'));
    t.draw();
    const { w, h } = t.picture;
    for (let x = 0; x < w; x++) expect(t.at(x, h - 1)).toEqual([0x80, 0x60, 0x40, 255]);
    expect(t.at(w / 2, 1)[3]).toBe(0);
  });

  it('puts a drawing onto a surface the right way up', () => {
    // Red is on the left and green on the right below, blue on the left and white on the right above.
    const map = new THREE.DataTexture(new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]), 2, 2);
    map.needsUpdate = true;
    const t = new Trial();
    t.add(new THREE.PlaneGeometry(40, 40), plain('#ffffff', { map }));
    t.draw();
    expect([t.of(-15, 15, 0), t.of(15, 15, 0), t.of(-15, -15, 0), t.of(15, -15, 0)].map((d) => d.slice(0, 3))).toEqual([[0, 0, 255], [255, 255, 255], [255, 0, 0], [0, 255, 0]]);
  });

  it('draws a texture again when it is another one', () => {
    const data = new Uint8Array(64).fill(255);
    const map = new THREE.DataTexture(data, 4, 4);
    map.needsUpdate = true;
    const t = new Trial();
    t.add(new THREE.PlaneGeometry(40, 40), plain('#ffffff', { map }));
    t.draw();
    expect(t.at(60, 45)).toEqual([255, 255, 255, 255]);
    data.fill(0).forEach((_, i) => (data[i] = i % 4 === 3 ? 255 : 0));
    expect(t.draw(), 'nobody said that it changed').toBe(false);
    map.needsUpdate = true;
    expect(t.draw()).toBe(true);
    expect(t.at(60, 45)).toEqual([0, 0, 0, 255]);
  });

  it('makes small textures without the colour of what cannot be seen', () => {
    const [, half] = smaller({ w: 4, h: 4, data: new Uint32Array(16).map((_, i) => (i % 2 ? 0xff0000ff : 0x0000ff00)) });
    expect(half).toMatchObject({ w: 2, h: 2 });
    for (const c of half!.data) expect([c & 255, (c >> 8) & 255, c >>> 24]).toEqual([255, 0, 128]);
  });

  it('mixes glass with what is behind it, the furthest first', () => {
    const t = new Trial();
    t.add(new THREE.PlaneGeometry(80, 80), plain('#000000'), [0, 0, -10]);
    t.add(new THREE.PlaneGeometry(40, 40), plain('#ffffff', { transparent: true, opacity: 0.5 }), [0, 0, 20]);
    t.add(new THREE.PlaneGeometry(60, 60), plain('#ff0000', { transparent: true, opacity: 0.5 }));
    t.draw();
    const [r, g, b, a] = t.at(60, 45);
    expect(a).toBe(255);
    expect(r).toBeGreaterThan(185);
    expect(Math.abs(g - 128)).toBeLessThan(3);
    expect(b).toBe(g);
  });
});

describe('the light in a picture that the processor draws', () => {
  /** A box on a white floor, with the sun on the left. */
  function box(): { t: Trial; light: THREE.DirectionalLight; cube: THREE.Mesh } {
    const t = new Trial(240, 180).look(0, 120, 120);
    t.scene.add(new THREE.HemisphereLight('#ffffff', '#808080', 0.5));
    const light = sun(t.scene, [-100, 100, 0]);
    t.add(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), lit('#cccccc'));
    const cube = t.add(new THREE.BoxGeometry(20, 20, 20), lit('#cccccc'), [0, 10, 0]);
    return { t, light, cube };
  }

  it('throws the shadow of a thing away from the sun', () => {
    const { t, light } = box();
    t.draw();
    const [dark, clear] = [t.of(20, 0, 0), t.of(-20, 0, 0)];
    expect(bright(dark)).toBeLessThan(0.8 * bright(clear));
    // Nothing shades itself: the top of the box is as bright as the floor.
    expect(Math.abs(bright(t.of(0, 20, 0)) - bright(clear))).toBeLessThan(0.05 * bright(clear));
    light.castShadow = false;
    t.draw();
    expect(Math.abs(bright(t.of(20, 0, 0)) - bright(clear))).toBeLessThan(0.05 * bright(clear));
  });

  it('moves the shadow when it is told that something moved', () => {
    const { t, cube } = box();
    t.draw();
    const before = bright(t.of(20, 0, 0));
    cube.position.z = -40;
    t.picture.moved = true;
    expect(t.draw()).toBe(true);
    expect(bright(t.of(20, 0, 0))).toBeGreaterThan(1.2 * before);
  });

  it('shows a shadow on a floor that is not drawn', () => {
    const t = new Trial(240, 180).look(0, 120, 120);
    sun(t.scene, [-100, 100, 0]);
    const look = new THREE.ShadowMaterial({ opacity: 0.4 });
    look.transparent = true;
    t.add(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), look).castShadow = false;
    t.add(new THREE.BoxGeometry(20, 20, 20), lit('#cccccc'), [0, 10, 0]);
    t.draw();
    expect(t.of(-30, 0, 0)[3]).toBe(0);
    expect(Math.abs(t.of(20, 0, 0)[3] - 0.4 * 255)).toBeLessThan(6);
  });

  it('shines a lamp on what is near it, in its colour', () => {
    const t = new Trial(240, 180).look(0, 120, 120);
    t.add(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), lit('#cccccc'));
    const lamp = new THREE.PointLight('#ff2000', 900);
    lamp.position.set(0, 20, 0);
    t.scene.add(lamp);
    t.draw();
    const [r, g] = t.of(0, 0, 0);
    expect(r).toBeGreaterThan(g + 60);
    const [far, other] = t.of(-60, 0, 0);
    expect(far - other).toBeLessThan((r - g) / 3);
  });

  it('lights a thing that shines by itself in the dark', () => {
    const t = new Trial();
    const look = lit('#000000');
    look.emissive.set('#00ff00');
    t.add(new THREE.PlaneGeometry(40, 40), look);
    t.draw();
    const on = t.at(60, 45);
    expect(on[1]).toBeGreaterThan(200);
    look.emissiveIntensity = 0;
    expect(t.draw()).toBe(true);
    expect(t.at(60, 45)[1]).toBeLessThan(40);
  });
});

describe('a picture that is drawn again', () => {
  it('only does what has changed', () => {
    const t = new Trial();
    const mesh = t.add(new THREE.PlaneGeometry(40, 40), plain('#ff0000'));
    expect(t.draw()).toBe(true);
    expect(t.draw()).toBe(false);
    expect(t.at(60, 45)).toEqual([255, 0, 0, 255]);
    mesh.position.x = 60;
    t.picture.moved = true;
    expect(t.draw()).toBe(true);
    expect(t.at(40, 45)[3]).toBe(0);
    t.camera.position.x = 60;
    expect(t.draw()).toBe(true);
    expect(t.at(60, 45)).toEqual([255, 0, 0, 255]);
    mesh.visible = false;
    expect(t.draw()).toBe(true);
    expect(t.at(60, 45)[3]).toBe(0);
  });

  it('has other points when it has another size', () => {
    const t = new Trial();
    t.add(new THREE.PlaneGeometry(40, 40), plain('#ff0000'));
    t.draw();
    t.picture.resize(60, 45);
    expect(t.draw()).toBe(true);
    expect(t.picture.out.length).toBe(4 * 60 * 45);
    expect(t.at(30, 22)).toEqual([255, 0, 0, 255]);
  });
});

describe('edges', () => {
  it('have no steps between two things, and letters stay as sharp as they are', () => {
    const t = new Trial();
    t.add(new THREE.PlaneGeometry(200, 200), plain('#000000'), [0, 0, -40]);
    t.add(new THREE.PlaneGeometry(40, 40).rotateZ(0.2), plain('#ffffff'));
    t.draw();
    const { out, w, h } = t.picture;
    const greys = () => Array.from({ length: w * h }, (_, i) => out[4 * i]!).filter((v) => v > 20 && v < 235).length;
    expect(greys()).toBeGreaterThan(40);

    // The same in a drawing on one surface.
    const size = 64;
    const data = new Uint8Array(4 * size * size).map((_, i) => (i % 4 === 3 ? 255 : (i >> 2) % size > (i >> 2) / size ? 255 : 0));
    const map = new THREE.DataTexture(data, size, size);
    map.magFilter = THREE.NearestFilter;
    map.needsUpdate = true;
    const flat = new Trial();
    flat.add(new THREE.PlaneGeometry(200, 200), plain('#ffffff', { map }));
    flat.draw();
    const values = new Set(Array.from({ length: w * h }, (_, i) => flat.picture.out[4 * i]!));
    expect(values.has(0) && values.has(255)).toBe(true);
  });
});

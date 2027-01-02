import * as THREE from 'three';
import { Stage } from './stage.ts';
import type { Toy, ToyEvents, ToyFloor, Toys } from './toys.ts';

/** Shapes that shine and really light up what is near. More of them would cost too much on small computers. */
const LAMPS = 4;
/** Pixels that a pointer may move during a click. */
const STILL = 5;
const RAD = Math.PI / 180;

/** What a shape looks like now, and what it was made for. */
interface Body {
  mesh: THREE.Mesh | THREE.Sprite;
  toy: Toy;
}

/** A world that a person has written, drawn in 3D. */
export class Toybox extends Stage implements Toys {
  private readonly events: ToyEvents;
  private readonly forms = {
    box: new THREE.BoxGeometry(1, 1, 1),
    ball: new THREE.SphereGeometry(0.5, 32, 20),
    can: new THREE.CylinderGeometry(0.5, 0.5, 1, 40),
  };
  private readonly ground = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.9 }));
  private readonly bodies = new Map<number, Body>();
  private readonly group = new THREE.Group();
  private readonly lamps = Array.from({ length: LAMPS }, () => new THREE.PointLight('#ffffff', 0, 0, 2));
  private floor: ToyFloor = { width: 1000, depth: 700, color: '#ffffff' };
  /** The size of the floor that the camera was placed for. */
  private framed = '';

  constructor(host: HTMLElement, events: ToyEvents) {
    super(host);
    this.events = events;
    this.camera.near = 10;
    this.camera.far = 60_000;
    this.controls.minDistance = 100;
    this.controls.maxDistance = 30_000;
    this.ground.receiveShadow = true;
    this.scene.add(this.ground, this.group, ...this.lamps);
    this.listen();
    this.open();
    this.lay();
  }

  override destroy(): void {
    for (const id of [...this.bodies.keys()]) this.drop(id);
    for (const form of Object.values(this.forms)) form.dispose();
    this.ground.geometry.dispose();
    this.ground.material.dispose();
    super.destroy();
  }

  show(floor: ToyFloor, toys: ReadonlyMap<number, Toy>): void {
    if (floor !== this.floor) {
      this.floor = floor;
      this.lay();
    }
    for (const id of [...this.bodies.keys()]) if (!toys.has(id)) this.drop(id);
    let moved = false;
    for (const [id, toy] of toys) {
      const before = this.bodies.get(id);
      if (before?.toy === toy) continue;
      moved = true;
      const fits = before && before.toy.kind === toy.kind && (toy.kind !== 'label' || (before.toy.text === toy.text && before.toy.color === toy.color));
      if (!fits) this.drop(id);
      const mesh = fits ? before.mesh : this.make(toy);
      this.bodies.set(id, { mesh, toy });
      this.place(mesh, toy);
    }
    const size = `${floor.width} ${floor.depth}`;
    if (size !== this.framed && toys.size) {
      this.framed = size;
      this.fit();
    }
    if (!moved) return this.invalidate();
    const shining = [...toys.values()].filter((t) => t.glow > 0 && t.seen && t.kind !== 'label').sort((a, b) => b.glow - a.glow);
    this.lamps.forEach((lamp, i) => {
      const toy = shining[i];
      lamp.intensity = toy ? toy.glow * 60_000 : 0;
      if (toy) (lamp.color.set(toy.color), lamp.position.set(toy.x, toy.z + toy.size[2] / 2, -toy.y));
    });
    this.renderer.shadowMap.needsUpdate = true;
    this.invalidate();
  }

  fit(): void {
    const { width, depth } = this.floor;
    // Something tall belongs in the picture too, but not a moon far above.
    const tops = [...this.bodies.values()].flatMap(({ toy: { seen, z, size } }) => (seen && z + size[2] < 2 * Math.max(width, depth) ? [z + size[2]] : []));
    const middle = Math.max(0.1 * depth, Math.max(0, ...tops) / 2);
    this.frameBall(new THREE.Vector3(width / 2, middle, -depth / 2), Math.hypot(width / 2, depth / 2, middle - 0.1 * depth), new THREE.Vector3(0, 0.75, 1));
  }

  private lay(): void {
    const { width, depth, color } = this.floor;
    const thick = Math.max(4, Math.min(width, depth) * 0.02);
    this.ground.scale.set(width, thick, depth);
    this.ground.position.set(width / 2, -thick / 2, -depth / 2);
    this.ground.material.color.set(color);
    this.shine(new THREE.Vector3(width / 2, 0, -depth / 2), Math.hypot(width, depth) * 0.55);
    this.invalidate();
  }

  private make(toy: Toy): Body['mesh'] {
    let mesh: Body['mesh'];
    if (toy.kind === 'label') mesh = new THREE.Sprite(new THREE.SpriteMaterial({ map: wordsOn(toy), transparent: true }));
    else {
      mesh = new THREE.Mesh(this.forms[toy.kind], new THREE.MeshStandardMaterial({ roughness: 0.55 }));
      mesh.castShadow = mesh.receiveShadow = true;
    }
    mesh.userData.id = toy.id;
    this.group.add(mesh);
    return mesh;
  }

  private place(mesh: Body['mesh'], toy: Toy): void {
    const [w, d, h] = toy.size;
    mesh.visible = toy.seen;
    mesh.position.set(toy.x, toy.z + h / 2, -toy.y);
    if (mesh instanceof THREE.Sprite) {
      const { width, height } = mesh.material.map!.image as HTMLCanvasElement;
      mesh.scale.set((h * width) / height, h, 1);
      return;
    }
    mesh.scale.set(w, h, d);
    mesh.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), toy.turned * RAD).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), toy.tilted * RAD));
    const look = mesh.material as THREE.MeshStandardMaterial;
    look.color.set(toy.color);
    look.emissive.set(toy.color);
    look.emissiveIntensity = toy.glow;
    // What shines would be dark in its own shadow.
    mesh.castShadow = toy.glow < 0.05;
  }

  private drop(id: number): void {
    const body = this.bodies.get(id);
    if (!body) return;
    this.bodies.delete(id);
    this.group.remove(body.mesh);
    const look = body.mesh.material as THREE.SpriteMaterial | THREE.MeshStandardMaterial;
    look.map?.dispose();
    look.dispose();
    this.renderer.shadowMap.needsUpdate = true;
  }

  private listen(): void {
    const { signal } = this.end;
    let from: [number, number] | undefined;
    this.canvas.addEventListener('pointerdown', (e) => void (from = e.button ? undefined : [e.clientX, e.clientY]), { signal });
    this.canvas.addEventListener('pointerup', (e) => {
      if (!from || Math.hypot(e.clientX - from[0], e.clientY - from[1]) > STILL) return;
      const ray = this.rayAt(e.clientX, e.clientY);
      ray.camera = this.camera;
      const hit = ray.intersectObjects(this.group.children.filter((c) => c.visible), false)[0];
      this.events.pick(hit ? (hit.object.userData.id as number) : null);
    }, { signal });
  }
}

/** Words on a picture that is as wide as they are. */
function wordsOn({ text, color }: Toy): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const font = '600 56px system-ui, sans-serif';
  ctx.font = font;
  [canvas.width, canvas.height] = [Math.min(2048, Math.max(8, Math.ceil(ctx.measureText(text).width) + 24)), 72];
  ctx.font = font;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  // A thin edge, so that light words can be read on a light floor.
  ctx.strokeStyle = 'rgba(12,18,22,.75)';
  ctx.lineWidth = 8;
  ctx.strokeText(text, 12, 38);
  ctx.fillStyle = color;
  ctx.fillText(text, 12, 38);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

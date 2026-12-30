import { itemTurning, type Item, type Point } from '@coff/catalog';
import type { Look } from '@coff/canvas';
import type { Items, PinSource, Project } from '@coff/project';
import { CONE, fenceOf, loadRobot, PLATE, radians, TRACK, WHEEL, type Eye, type Fit, type Life, type Place } from '@coff/robot';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { itemHeight } from './body.ts';
import { Cast, type Role } from './cast.ts';
import { Stage } from './stage.ts';

/** Something on the floor that a hand can take. */
export type Taken = { what: 'robot' } | { what: 'wall' | 'lamp'; index: number };

export interface FloorEvents {
  /** An item of the circuit, something on the floor, or nothing. */
  pick(what: Taken | { what: 'item'; uid: string } | null): void;
  /** A hand has moved something, `done` when it let go. */
  move(what: Taken, at: Point, done: boolean): void;
  /** A line drawn on the floor. */
  draw(points: Point[]): void;
}

export type Eyesight = 'free' | 'follow' | 'top';

const WALLS = { wall: '#e4e2da', wood: '#c39a63', red: '#d9534a', blue: '#3f7fd0', green: '#4fa565' } as const;
const FLOOR = '#d6d3c9';
const INK = '#17181a';
const ACCENT = '#35b8ee';
/** Millimetres of the trail that one dot shows. */
const DOT = 2;
/** The fence is lower than it feels, or nobody could look over it. */
const FENCE = 55;
const SENSOR = 9;
/** A room this bright, in lux, is lit as the desk is. */
const BRIGHT = 300;
const RAYS = 15;

const up = new THREE.Vector3(0, 1, 0);

/** A robot and the floor it drives on. y of the floor goes away from the viewer. */
export class Floor extends Stage {
  private readonly events: FloorEvents;
  private readonly things = new THREE.Group();
  private readonly robot = new THREE.Group();
  private readonly chassis = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly deck = new Cast(this.materials);
  private readonly eyes = new Cast(this.materials);
  private readonly fans = new THREE.Group();
  private readonly marks = new THREE.Group();
  private readonly paint = canvasPlane();
  private readonly path = canvasPlane();
  private wheels: { uid: string; node: THREE.Group }[] = [];
  private built?: Fit;
  private place?: Place;
  private life: Life | null = null;
  private source: PinSource | null = null;
  private stop: (() => void) | null = null;
  private seen = { marks: -1, count: 0 };
  private sight: Eyesight = 'free';
  private last = new THREE.Vector3();
  private hold: { pointer: number; taken: Taken; off: Point; moved: boolean } | undefined;
  private stroke: Point[] | undefined;
  /** The next stroke of the pointer draws a line. */
  private inking = false;

  constructor(host: HTMLElement, events: FloorEvents) {
    super(host);
    this.events = events;
    this.camera.near = 20;
    this.camera.far = 14_000;
    this.controls.minDistance = 250;
    this.controls.maxDistance = 8000;
    this.path.mesh.position.y = 0.6;
    this.path.mesh.material.transparent = true;
    this.path.mesh.receiveShadow = false;
    this.robot.add(this.chassis, this.deck.group, this.eyes.group, this.head);
    this.scene.add(this.paint.mesh, this.path.mesh, this.things, this.robot, this.fans, this.marks);
    this.listen();
    this.open();
  }

  override setLook(look: Look): void {
    for (const cast of [this.deck, this.eyes]) cast.glow.setBright(look !== 'dark');
    super.setLook(look);
  }

  override destroy(): void {
    this.stop?.();
    this.deck.dispose();
    this.eyes.dispose();
    for (const group of [this.things, this.fans, this.marks, this.chassis]) this.empty(group);
    for (const p of [this.paint, this.path]) {
      p.mesh.geometry.dispose();
      p.mesh.material.map!.dispose();
      p.mesh.material.dispose();
    }
    super.destroy();
  }

  /** Builds the robot of this circuit and its floor. */
  show(project: Project, items: Items, fit: Fit, place: Place, picked: Taken | null): void {
    const other = this.place?.id !== place.id;
    if (place !== this.place) this.layFloor(place);
    if (fit !== this.built) this.assemble(project, items, fit);
    [this.built, this.place] = [fit, place];
    this.mark(picked);
    if (other) this.fit();
    this.update();
  }

  /** What drives the robot. */
  setLife(life: Life, source: PinSource | null): void {
    this.life = life;
    if (source !== this.source) {
      this.stop?.();
      this.source = source;
      this.stop = source?.subscribe(() => this.update()) ?? null;
    }
    this.update();
  }

  setInking(on: boolean): void {
    this.inking = on;
    this.renderer.domElement.style.cursor = on ? 'crosshair' : '';
  }

  // The camera

  setSight(sight: Eyesight): void {
    this.sight = sight;
    this.controls.enableRotate = sight !== 'top';
    this.fit();
  }

  /** Brings the floor, or the robot, into view. */
  fit(): void {
    if (!this.place) return;
    const [w, h] = this.place.size;
    const middle = new THREE.Vector3(w / 2, 0, -h / 2);
    const radius = Math.hypot(w, h) / 2;
    if (this.sight === 'follow') {
      const { a } = this.life?.rover.pose ?? { a: 0 };
      // From behind and above, as somebody who walks after it.
      this.frameBall(this.robot.position.clone().setY(40), 260, new THREE.Vector3(-Math.cos(a) * 0.9, 0.75, Math.sin(a) * 0.9));
    } else if (this.sight === 'top') this.frameBall(middle, Math.max(w / Math.max(1, this.camera.aspect), h) / 2, new THREE.Vector3(0, 1, 0.0001));
    else this.frameBall(middle, radius * 0.98, new THREE.Vector3(0, 0.95, 0.75));
  }

  // The floor

  private layFloor(place: Place): void {
    const [w, h] = place.size;
    for (const [p, scale] of [[this.paint, 1], [this.path, 1 / DOT]] as const) {
      p.canvas.width = w * scale;
      p.canvas.height = h * scale;
      p.mesh.geometry.dispose();
      p.mesh.geometry = new THREE.PlaneGeometry(w, h);
      p.mesh.position.set(w / 2, p.mesh.position.y, -h / 2);
      p.mesh.material.map?.dispose();
      const map = new THREE.CanvasTexture(p.canvas);
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 8;
      p.mesh.material.map = map;
      p.mesh.material.needsUpdate = true;
    }
    this.seen = { marks: -1, count: 0 };
    this.paintFloor(place);

    this.empty(this.things);
    const bright = Math.min(1, Math.log10(place.lux + 1) / Math.log10(BRIGHT + 1)) ** 1.5;
    this.sun.intensity = 2.1 * bright;
    this.sky.intensity = 0.5 * bright;
    this.scene.environmentIntensity = 0.55 * Math.max(0.12, bright);
    const add = (mesh: THREE.Object3D, data?: Taken) => {
      mesh.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        o.castShadow ||= !o.userData.shines;
        o.receiveShadow = true;
      });
      if (data) mesh.userData.taken = data;
      this.things.add(mesh);
    };
    for (const wall of fenceOf(place)) add(block(wall.at, [wall.size[0], FENCE, wall.size[1]], 0, WALLS.wall, 3));
    place.walls.forEach((wall, index) => add(block(wall.at, [wall.size[0], wall.tall, wall.size[1]], wall.turned ?? 0, WALLS[wall.look], wall.look === 'wall' ? 2 : 6), { what: 'wall', index }));
    place.lamps.forEach((lamp, index) => {
      const node = lamp.flame ? candle() : bulb();
      node.position.set(lamp.at[0], 0, -lamp.at[1]);
      // As bright against the sun over the desk as its lux are against those of the room.
      const light = new THREE.PointLight(lamp.flame ? '#ffb45e' : '#ffe2b0', (lamp.candela * 2.1e6) / BRIGHT * (lamp.flame ? 12 : 1), 0, 2);
      light.position.y = lamp.flame ? 95 : 100;
      node.add(light);
      add(node, { what: 'lamp', index });
    });
    this.shine(new THREE.Vector3(w / 2, 0, -h / 2), Math.hypot(w, h) / 2 + 40);
  }

  private paintFloor({ size: [w, h], stripes, start }: Place): void {
    const ctx = this.paint.canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = FLOOR;
    ctx.fillRect(0, 0, w, h);
    // A line every ten centimetres, so that a distance can be read.
    ctx.strokeStyle = 'rgba(40,46,50,.07)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let x = 100; x < w; x += 100) (ctx.moveTo(x, 0), ctx.lineTo(x, h));
    for (let y = 100; y < h; y += 100) (ctx.moveTo(0, h - y), ctx.lineTo(w, h - y));
    ctx.stroke();
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.strokeStyle = INK;
    for (const { points, closed, width } of stripes) {
      ctx.lineWidth = width;
      ctx.beginPath();
      points.forEach(([x, y], i) => (i ? ctx.lineTo(x, h - y) : ctx.moveTo(x, h - y)));
      if (closed) ctx.closePath();
      ctx.stroke();
    }
    // Where it starts and where it looks.
    ctx.setTransform(1, 0, 0, 1, start[0], h - start[1]);
    ctx.rotate(-radians(start[2]));
    ctx.strokeStyle = ctx.fillStyle = 'rgba(24,120,170,.45)';
    ctx.lineWidth = 3;
    ctx.setLineDash([14, 10]);
    ctx.strokeRect(PLATE.back - 12, -PLATE.wide / 2 - 16, PLATE.front - PLATE.back + 30, PLATE.wide + 32);
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(PLATE.front + 52, 0);
    ctx.lineTo(PLATE.front + 28, -14);
    ctx.lineTo(PLATE.front + 28, 14);
    ctx.fill();
    this.paint.mesh.material.map!.needsUpdate = true;
  }

  /** The way the robot has taken. */
  private drawPath(): void {
    const { rover } = this.life!;
    if (rover.marks === this.seen.marks) return;
    const ctx = this.path.canvas.getContext('2d')!;
    const { trail } = rover;
    const more = trail.length > this.seen.count && rover.marks - this.seen.marks === trail.length - this.seen.count;
    if (!more) ctx.clearRect(0, 0, this.path.canvas.width, this.path.canvas.height);
    const first = more ? Math.max(0, this.seen.count - 1) : 0;
    ctx.strokeStyle = ACCENT;
    ctx.globalAlpha = 0.85;
    ctx.lineWidth = 3;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    for (let i = first; i < trail.length; i++) {
      const [x, y] = [trail[i]![0] / DOT, this.path.canvas.height - trail[i]![1] / DOT];
      if (i === first) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    this.path.mesh.material.map!.needsUpdate = true;
    this.seen = { marks: rover.marks, count: trail.length };
  }

  // The robot

  private assemble(project: Project, items: Items, fit: Fit): void {
    this.empty(this.chassis);
    const part = (geometry: THREE.BufferGeometry, color: string, x: number, y: number, z: number, to: THREE.Object3D = this.chassis, more: THREE.MeshStandardMaterialParameters = {}) => {
      const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.55, ...more }));
      mesh.position.set(x, y, z);
      mesh.castShadow = mesh.receiveShadow = true;
      to.add(mesh);
      return mesh;
    };
    const item = (uid: string): Item | undefined => items.get(project.items.find((p) => p.uid === uid)?.item ?? '');
    const seats: Role[] = [];
    const length = PLATE.front - PLATE.back;
    const plate = (y: number) => part(plateShape(length, PLATE.wide), '#2f8fa8', (PLATE.front + PLATE.back) / 2, y - 3, 0, this.chassis, { transparent: true, opacity: 0.82, roughness: 0.25 });

    let height: number = PLATE.up;
    plate(height);
    const loads = loadRobot(project, items, fit);
    loads.forEach((row, i) => {
      if (i) plate(height);
      const beds = new Map(row.map((l) => [l.placed.uid, itemHeight(l.item, l.placed.props)]));
      let tallest = 0;
      for (const { placed, item, at, turned, on } of row) {
        const base = height + (on ? (beds.get(on) ?? 0) : 0);
        // The drawing lies with its top to the front.
        seats.push({ placed, item, matrix: standOn(item, at, base, radians(turned) - Math.PI / 2) });
        tallest = Math.max(tallest, base - height + itemHeight(item, placed.props));
      }
      if (i === loads.length - 1) return;
      const next = height + tallest + 12;
      for (const x of [PLATE.front - 8, PLATE.back + 8]) for (const z of [-1, 1]) part(new THREE.CylinderGeometry(2.5, 2.5, next - height, 6), '#dcb04a', x, (height + next) / 2 - 1, z * (PLATE.wide / 2 - 6), this.chassis, { metalness: 0.8, roughness: 0.35 });
      height = next;
    });

    // Motors below the plate, each with its wheel.
    this.wheels = fit.wheels.map(({ uid, side, x }) => {
      const out = side === 'left' ? -1 : 1;
      const inner = TRACK / 2 - WHEEL.wide / 2;
      const r = WHEEL.across / 2;
      if (item(uid)?.works?.as === 'stepper') part(new THREE.CylinderGeometry(14, 14, 24, 32).rotateX(Math.PI / 2), '#b9bfc4', x, r, out * (inner - 15), this.chassis, { metalness: 0.7, roughness: 0.4 });
      else {
        part(new RoundedBoxGeometry(64, 18, 22, 3, 3), '#f0b62c', x - 20, r, out * (inner - 13));
        part(new THREE.CylinderGeometry(9.5, 9.5, 22, 24).rotateZ(Math.PI / 2), '#c3c8cc', x - 62, r, out * (inner - 13), this.chassis, { metalness: 0.8, roughness: 0.35 });
      }
      const node = new THREE.Group();
      node.position.set(x, r, (out * TRACK) / 2);
      part(new THREE.CylinderGeometry(r, r, WHEEL.wide, 48).rotateX(Math.PI / 2), '#1b1d1f', 0, 0, 0, node, { roughness: 0.9 });
      for (const face of [-1, 1]) {
        const z = face * (WHEEL.wide / 2 + 0.3);
        part(new THREE.CylinderGeometry(r - 7, r - 7, 0.8, 40).rotateX(Math.PI / 2), '#f0b62c', 0, 0, z, node);
        for (let i = 0; i < 5; i++) {
          const a = (i * Math.PI * 2) / 5;
          part(new THREE.CylinderGeometry(5.2, 5.2, 1, 20).rotateX(Math.PI / 2), '#2a2c2e', Math.cos(a) * 14.5, Math.sin(a) * 14.5, z + face * 0.3, node);
        }
        part(new THREE.CylinderGeometry(4, 4, 2, 20).rotateX(Math.PI / 2), '#8f969b', 0, 0, z + face * 0.6, node, { metalness: 0.8 });
      }
      this.chassis.add(node);
      return { uid, node };
    });
    if (fit.wheels.length === 2) {
      // The third point it stands on rolls to all sides.
      part(new THREE.SphereGeometry(11, 24, 16), '#c9ced3', PLATE.back + 26, 11, 0, this.chassis, { metalness: 0.9, roughness: 0.25 });
      part(new THREE.CylinderGeometry(13, 13, 24, 24), '#26292c', PLATE.back + 26, 28, 0);
    }

    const heads: Role[] = [];
    const servo = fit.neck ? { placed: project.items.find((p) => p.uid === fit.neck)!, item: item(fit.neck)! } : undefined;
    for (const eye of fit.eyes) {
      const placed = project.items.find((p) => p.uid === eye.uid)!;
      if (eye.kind === 'gyro') continue;
      if (eye.neck && servo) {
        const [turning] = itemTurning(servo.item);
        const [hx, hy] = turning?.at ?? [servo.item.size[0] / 2, servo.item.size[1] / 2];
        const base = PLATE.up - 12;
        // Its axis stands where the eye is.
        const matrix = new THREE.Matrix4().makeTranslation(eye.at[0], base, -eye.at[1]).multiply(new THREE.Matrix4().makeRotationY(-Math.PI / 2)).multiply(new THREE.Matrix4().makeTranslation(-hx, 0, -hy));
        seats.push({ ...servo, matrix });
        this.head.position.set(eye.at[0], base + itemHeight(servo.item) + 2, -eye.at[1]);
        heads.push({ placed, item: eye.item, matrix: lookAhead(eye.item, [0, 0], eye.item.size[1] / 2, 0) });
      } else if (eye.kind === 'floor') seats.push({ placed, item: eye.item, matrix: lookDown(eye.item, eye.at, eye.turned) });
      else if (eye.kind === 'flame') seats.push({ placed, item: eye.item, matrix: standOn(eye.item, [eye.at[0] - eye.item.size[0] / 2 + 8, eye.at[1]], height, radians(eye.turned)) });
      else seats.push({ placed, item: eye.item, matrix: lookAhead(eye.item, [eye.at[0] + 2, eye.at[1]], PLATE.up + eye.item.size[1] / 2 + 1, eye.turned) });
    }
    this.deck.show(seats);
    this.eyes.show(heads);
    this.head.add(this.eyes.group);

    this.empty(this.fans);
    for (const eye of fit.eyes) {
      if (eye.kind !== 'sonar' && eye.kind !== 'beam') continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array((RAYS + 1) * 3), 3));
      geometry.setIndex(Array.from({ length: RAYS - 1 }, (_, i) => [0, i + 1, i + 2]).flat());
      const fan = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: eye.kind === 'sonar' ? ACCENT : '#e5533d', transparent: true, opacity: 0.26, side: THREE.DoubleSide, depthWrite: false }));
      fan.frustumCulled = false;
      fan.userData.eye = eye;
      this.fans.add(fan);
    }
  }

  /** Everything that changes while the robot drives. */
  private update(): void {
    const { life, robot } = this;
    if (!life || !this.built) return;
    const { rover } = life;
    const { x, y, a } = rover.pose;
    const at = new THREE.Vector3(x, 0, -y);
    let moved = !at.equals(robot.position) || robot.rotation.y !== a;
    robot.position.copy(at);
    robot.rotation.y = a;
    for (const { uid, node } of this.wheels) node.rotation.z = -((rover.rolled.get(uid) ?? 0) % 1) * 2 * Math.PI;
    if (this.built.neck) {
      const turn = radians(life.bearing(this.built.neck) - 90);
      moved ||= turn !== this.head.rotation.y;
      this.head.rotation.y = turn;
    }
    if (this.deck.live(this.source)) moved = true;
    if (this.eyes.live(this.source)) moved = true;
    for (const fan of this.fans.children as THREE.Mesh[]) this.spread(fan, fan.userData.eye as Eye);
    this.drawPath();
    if (moved) this.renderer.shadowMap.needsUpdate = true;
    if (this.sight === 'follow') {
      const step = at.clone().sub(this.last);
      this.camera.position.add(step);
      this.controls.target.add(step);
    }
    this.last.copy(at);
    this.invalidate();
  }

  /** What a distance sensor sees, up to the first thing in its way. */
  private spread(fan: THREE.Mesh, eye: Eye): void {
    const { rover, bearing } = this.life!;
    const kind = eye.kind as 'sonar' | 'beam';
    const from = rover.eye(eye, bearing);
    const spots = fan.geometry.getAttribute('position') as THREE.BufferAttribute;
    const height = PLATE.up + (eye.neck ? 32 : 10);
    spots.setXYZ(0, from.x, height, -from.y);
    rover.fan(from, kind, RAYS).forEach((hit, i) => {
      const at = from.a + radians(CONE[kind]) * ((2 * i) / (RAYS - 1) - 1);
      const far = Math.min(hit?.distance ?? Infinity, 4000);
      spots.setXYZ(i + 1, from.x + Math.cos(at) * far, height, -(from.y + Math.sin(at) * far));
    });
    spots.needsUpdate = true;
  }

  /** A frame around what is picked on the floor. */
  private mark(picked: Taken | null): void {
    this.empty(this.marks);
    if (!picked || picked.what === 'robot' || !this.place) return;
    const color = new THREE.MeshBasicMaterial({ color: ACCENT });
    const wall = picked.what === 'wall' ? this.place.walls[picked.index] : undefined;
    const lamp = picked.what === 'lamp' ? this.place.lamps[picked.index] : undefined;
    const [at, size, turned] = wall ? [wall.at, wall.size, wall.turned ?? 0] : lamp ? [lamp.at, [70, 70] as Point, 0] : [undefined];
    if (!at || !size) return;
    const node = new THREE.Group();
    node.position.set(at[0], 2, -at[1]);
    node.rotation.y = radians(turned ?? 0);
    const [w, d] = [size[0] + 24, size[1] + 24];
    for (const s of [-1, 1]) {
      node.add(new THREE.Mesh(new THREE.BoxGeometry(w, 3, 5), color).translateZ((s * d) / 2));
      node.add(new THREE.Mesh(new THREE.BoxGeometry(5, 3, d), color).translateX((s * w) / 2));
    }
    this.marks.add(node);
  }

  // The hand

  private listen(): void {
    const { signal } = this.end;
    const canvas = this.renderer.domElement;
    let press: Point | null = null;
    // Before the camera hears of it: what a hand moves does not turn the scene.
    this.host.addEventListener(
      'pointerdown',
      (e) => {
        press = [e.clientX, e.clientY];
        if (e.button || this.hold || this.stroke) return;
        const at = this.floorAt(e);
        if (this.inking && at) this.stroke = [at];
        else {
          const taken = this.takenAt(e);
          if (!taken || !at) return;
          const from = this.placeOf(taken);
          this.hold = { pointer: e.pointerId, taken, off: [from[0] - at[0], from[1] - at[1]], moved: false };
        }
        e.stopPropagation();
        canvas.setPointerCapture(e.pointerId);
      },
      { signal, capture: true },
    );
    this.host.addEventListener(
      'pointermove',
      (e) => {
        if (!this.hold && !this.stroke) return;
        e.stopPropagation();
        const at = this.floorAt(e);
        if (!at) return;
        if (this.stroke) {
          const [x, y] = this.stroke.at(-1)!;
          if (Math.hypot(at[0] - x, at[1] - y) > 25) (this.stroke.push(at), this.showStroke());
          return;
        }
        const hold = this.hold!;
        if (!hold.moved && press && Math.hypot(e.clientX - press[0], e.clientY - press[1]) < 5) return;
        hold.moved = true;
        const to: Point = [at[0] + hold.off[0], at[1] + hold.off[1]];
        if (hold.taken.what !== 'robot') {
          const { what, index } = hold.taken;
          const node = this.things.children.find((c) => c.userData.taken?.what === what && c.userData.taken?.index === index);
          node?.position.set(to[0], node.position.y, -to[1]);
          this.empty(this.marks);
          this.renderer.shadowMap.needsUpdate = true;
          this.invalidate();
        }
        this.events.move(hold.taken, to, false);
      },
      { signal, capture: true },
    );
    for (const type of ['pointerup', 'pointercancel'] as const)
      this.host.addEventListener(
        type,
        (e) => {
          const { hold, stroke } = this;
          this.hold = this.stroke = undefined;
          if (stroke) {
            e.stopPropagation();
            this.empty(this.marks);
            if (stroke.length > 2) this.events.draw(stroke);
            return;
          }
          if (hold?.moved) {
            const at = this.floorAt(e);
            if (at) this.events.move(hold.taken, [at[0] + hold.off[0], at[1] + hold.off[1]], true);
            return;
          }
          if (press && Math.hypot(e.clientX - press[0], e.clientY - press[1]) < 5) {
            const role = this.roleAt(e);
            this.events.pick(role ? { what: 'item', uid: role.placed.uid } : (this.takenAt(e) ?? null));
          }
          press = null;
        },
        { signal, capture: true },
      );
  }

  private placeOf(taken: Taken): Point {
    if (taken.what === 'robot') return [this.robot.position.x, -this.robot.position.z];
    return (taken.what === 'wall' ? this.place!.walls : this.place!.lamps)[taken.index]!.at as Point;
  }

  private floorAt(e: PointerEvent): Point | undefined {
    const at = this.rayAt(e.clientX, e.clientY).ray.intersectPlane(new THREE.Plane(up, 0), new THREE.Vector3());
    return at ? [at.x, -at.z] : undefined;
  }

  private takenAt(e: PointerEvent): Taken | undefined {
    const [hit] = this.rayAt(e.clientX, e.clientY).intersectObjects([this.things, this.robot], true);
    for (let o: THREE.Object3D | null = hit?.object ?? null; o; o = o.parent) {
      if (o === this.robot) return { what: 'robot' };
      if (o.userData.taken) return o.userData.taken as Taken;
    }
    return undefined;
  }

  private roleAt(e: PointerEvent): Role | undefined {
    const [hit] = this.rayAt(e.clientX, e.clientY).intersectObjects([this.things, this.robot], true);
    return hit && (this.deck.roleAt(hit) ?? this.eyes.roleAt(hit));
  }

  private showStroke(): void {
    this.empty(this.marks);
    const points = this.stroke!.map(([x, y]) => new THREE.Vector3(x, 2, -y));
    this.marks.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), points.length * 3, 8, 6), new THREE.MeshBasicMaterial({ color: INK })));
    this.invalidate();
  }

  protected override resize(): void {
    super.resize();
    const scale = (this.renderer.domElement.height / 2) * this.camera.projectionMatrix.elements[5]!;
    for (const cast of [this.deck, this.eyes]) cast.glow.setScale(scale);
  }

  private empty(group: THREE.Group): void {
    for (const child of [...group.children]) {
      child.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      });
      group.remove(child);
    }
  }
}

function canvasPlane(): { canvas: HTMLCanvasElement; mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial> } {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ roughness: 0.85 }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.receiveShadow = true;
  return { canvas: document.createElement('canvas'), mesh };
}

/** A plate with round corners, its middle in the origin and 3 mm thick. */
function plateShape(length: number, width: number): THREE.BufferGeometry {
  return new RoundedBoxGeometry(length, 3, width, 3, 1.4).translate(0, 1.5, 0);
}

function block([x, y]: Point, [w, h, d]: [number, number, number], turned: number, color: string, round: number): THREE.Object3D {
  const mesh = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(round, h / 2)), new THREE.MeshStandardMaterial({ color, roughness: 0.7 }));
  mesh.position.set(x, h / 2, -y);
  mesh.rotation.y = radians(turned);
  return mesh;
}

function bulb(): THREE.Object3D {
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

function candle(): THREE.Object3D {
  const node = new THREE.Group();
  const wax = new THREE.Mesh(new THREE.CylinderGeometry(18, 18, 60, 32), new THREE.MeshStandardMaterial({ color: '#f3ead6', roughness: 0.6 }));
  wax.position.y = 30;
  const flame = new THREE.Mesh(new THREE.SphereGeometry(8, 20, 16).scale(1, 2.1, 1), new THREE.MeshBasicMaterial({ color: '#ffb640', toneMapped: false }));
  flame.position.y = 80;
  flame.userData.shines = true;
  node.add(wax, flame);
  return node;
}

/** Lies on a plate. `angle` turns it to the left; at 0 the right side of its drawing is in front. */
function standOn(item: Item, at: Point, height: number, angle: number): THREE.Matrix4 {
  return new THREE.Matrix4()
    .makeTranslation(at[0], height, -at[1])
    .multiply(new THREE.Matrix4().makeRotationY(angle))
    .multiply(new THREE.Matrix4().makeTranslation(-item.size[0] / 2, 0, -item.size[1] / 2));
}

/** Stands upright with its face to the front and the top of its drawing up. */
function lookAhead(item: Item, at: Point, height: number, turned: number): THREE.Matrix4 {
  const face = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, -1, 0));
  return new THREE.Matrix4()
    .makeTranslation(at[0], height, -at[1])
    .multiply(new THREE.Matrix4().makeRotationY(radians(turned)))
    .multiply(face)
    .multiply(new THREE.Matrix4().makeTranslation(-item.size[0] / 2, 0, -item.size[1] / 2));
}

/** Hangs below the plate with its face to the floor. The sensor sits at the right end of such modules. */
function lookDown(item: Item, at: Point, turned: number): THREE.Matrix4 {
  return new THREE.Matrix4()
    .makeTranslation(at[0], SENSOR + itemHeight(item), -at[1])
    .multiply(new THREE.Matrix4().makeRotationY(radians(turned)))
    .multiply(new THREE.Matrix4().makeRotationX(Math.PI))
    .multiply(new THREE.Matrix4().makeTranslation(-item.size[0] + 4, 0, -item.size[1] / 2));
}

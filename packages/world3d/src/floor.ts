import type { Item, Point } from '@coff/catalog';
import type { Look } from '@coff/canvas';
import type { Items, PinSource, Project } from '@coff/project';
import { fenceOf, PLATES, degrees, radians, restOf, STAYS, Turret, TURRET, Walker, Life, type Body, type Eye, type Fit, type Loose, type Place, type Plate, type Pose } from '@coff/robot';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Cables } from './cables.ts';
import { Cast } from './cast.ts';
import { FRAMES } from './frames.ts';
import { block, bulb, candle, canvasPlane, cubeOf, finenessOf, INK, lay, LOOKS, paintFloor, tableTop } from './ground.ts';
import { Lawn } from './lawn.ts';
import { Range } from './range.ts';
import { cargo, Rolling } from './rolling.ts';
import { planOf, seatAll } from './seats.ts';
import { Stage } from './stage.ts';
import { Stance } from './stance.ts';
import { strandsOf } from './strands.ts';
import { BRASS, METAL, type Frame } from './workshop.ts';
import { yardOf } from './yard.ts';

/** Something on the floor that a hand can take. */
export type Taken = { what: 'robot' } | { what: 'wall' | 'lamp' | 'cube' | 'target' | 'free'; index: number };

export interface FloorEvents {
  /** An item of the circuit, something on the floor, or nothing. */
  pick(what: Taken | { what: 'item'; uid: string } | null): void;
  /** A hand has moved something, `done` when it let go. */
  move(what: Taken, at: Point, done: boolean): void;
  /** A line drawn on the floor. */
  draw(points: Point[]): void;
}

export type Eyesight = 'free' | 'follow' | 'top' | 'eyes';

const ACCENT = '#35b8ee';
const INKS = { pen: '#d9382c', plotter: '#1c3f94' } as const;
/** Dots of the small picture with which something new gets into a large one. Handing over all of it in every moment is slow. */
const PATCH = 128;
/** The fence is lower than it feels, or nobody could look over it. */
const FENCE = 55;
/** A room this bright, in lux, is lit as the desk is. */
const BRIGHT = 300;
const RAYS = 15;
/** Millimetres that the upper plates go up when a robot is taken apart. */
const APART = 70;

/** What the plates are made of. */
const PLATES_OF: Record<Body, THREE.MeshStandardMaterialParameters> = {
  wheels: { color: '#2f8fa8', transparent: true, opacity: 0.82, roughness: 0.25 },
  tracks: { color: '#5d6d55', roughness: 0.6 },
  mecanum: { color: '#2f8fa8', transparent: true, opacity: 0.82, roughness: 0.25 },
  car: { color: '#343a40', roughness: 0.6 },
  plotter: { color: '#d8b27d', roughness: 0.75 },
  drone: { color: '#343a40', roughness: 0.6 },
  balance: { color: '#2f8fa8', transparent: true, opacity: 0.82, roughness: 0.25 },
  arm: { color: '#d8b27d', roughness: 0.75 },
  hand: { color: '#d8b27d', roughness: 0.75 },
  biped: { color: '#343a40', roughness: 0.6 },
  legs: { color: '#eceef0', roughness: 0.5 },
  belt: { color: '#d8b27d', roughness: 0.75 },
  turret: { color: '#d8b27d', roughness: 0.75 },
  own: {},
};
/** How high above the floor a camera that follows looks, and how much it takes in. */
const GAZE: Partial<Record<Body, readonly [up: number, radius: number]>> = { arm: [90, 260], turret: [90, 260], belt: [40, 380], balance: [90, 260], hand: [140, 260], plotter: [20, 200] };

const up = new THREE.Vector3(0, 1, 0);

/** Leads from a robot that stands on a table to the edge of it, seen from the robot. */
const edgeOf = ({ size }: Place, { x, y, a }: Pose) => (from: THREE.Vector3, way: THREE.Vector3): THREE.Vector3 => {
  // z of the robot goes to its right, y of the table away from the viewer.
  const on = (p: THREE.Vector3): Point => [p.x * Math.cos(a) + p.z * Math.sin(a), p.x * Math.sin(a) - p.z * Math.cos(a)];
  const [at, to] = [on(from), on(way)];
  const far = [0, 1].map((i) => (Math.abs(to[i]!) < 1e-6 ? Infinity : ((to[i]! > 0 ? size[i as 0 | 1] : 0) - at[i]! - [x, y][i]!) / to[i]!));
  return from.clone().addScaledVector(way, Math.max(0, Math.min(...far)));
};

/** A robot and the floor it drives on. y of the floor goes away from the viewer. */
export class Floor extends Stage {
  private readonly events: FloorEvents;
  private readonly things = new THREE.Group();
  private readonly robot = new THREE.Group();
  /** Leans as the robot does; everything of it is inside. */
  private readonly lean = new THREE.Group();
  private readonly chassis = new THREE.Group();
  private readonly head = new THREE.Group();
  /** What nods with the head of a turret. */
  private readonly crown = new THREE.Group();
  private readonly loose = new THREE.Group();
  /** A load on the robot. */
  private readonly freight = new THREE.Group();
  private readonly deck = new Cast(this.materials);
  private readonly eyes = new Cast(this.materials);
  private readonly tips = new Cast(this.materials);
  private readonly cables = new Cables(this.lean);
  private readonly fans = new THREE.Group();
  private readonly marks = new THREE.Group();
  private readonly paint = canvasPlane();
  private readonly path = canvasPlane();
  private readonly stance = new Stance();
  private readonly range = new Range();
  private readonly rolling = new Rolling();
  private readonly lawn = new Lawn();
  private readonly ball = new THREE.Mesh(new THREE.SphereGeometry(30, 32, 20), new THREE.MeshBasicMaterial({ color: '#ffe08a', toneMapped: false }));
  /** How many millimetres of the trail one dot shows. */
  private dot = 2;
  private put = -1;
  private mechanics: Frame | undefined;
  /** How far the robot is taken apart, 0 to 1. */
  private apart = 0;
  private cubes: readonly Loose[] = [];
  private built?: Fit;
  private wires?: Project['wires'];
  private plan = '';
  private place?: Place;
  private life: Life | null = null;
  private source: PinSource | null = null;
  private stop: (() => void) | null = null;
  private seen = { marks: -1, count: 0 };
  private readonly patch = Object.assign(document.createElement('canvas'), { width: PATCH, height: PATCH });
  private readonly news = new THREE.CanvasTexture(this.patch);
  private sight: Eyesight = 'free';
  private last = new THREE.Vector3();
  /** What has the frame around it. */
  private picked: Taken | null = null;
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
    this.path.mesh.material.transparent = true;
    this.path.mesh.receiveShadow = false;
    this.crown.add(this.tips.group);
    this.crown.position.y = TURRET.up - TURRET.eyes;
    this.head.add(this.eyes.group, this.crown);
    this.lean.add(this.chassis, this.deck.group, this.head, this.freight);
    this.robot.add(this.lean);
    this.ball.visible = false;
    this.scene.add(this.ball, this.lawn.plane.mesh, this.paint.mesh, this.path.mesh, this.things, this.loose, this.rolling.node, this.robot, this.stance.node, this.range.node, this.fans, this.marks);
    this.listen();
    this.open();
  }

  override setLook(look: Look): void {
    for (const cast of [this.deck, this.eyes, this.tips]) cast.glow.setBright(look !== 'dark');
    super.setLook(look);
  }

  override destroy(): void {
    this.stop?.();
    this.deck.dispose();
    this.eyes.dispose();
    this.tips.dispose();
    this.cables.dispose();
    this.lawn.dispose();
    this.news.dispose();
    this.ball.geometry.dispose();
    this.ball.material.dispose();
    this.mechanics?.shop.dispose();
    this.stance.dispose();
    this.range.dispose();
    this.rolling.clear();
    for (const group of [this.things, this.loose, this.fans, this.marks, this.chassis, this.freight]) this.empty(group);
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
    if (place !== this.place || fit.body !== this.built?.body) this.layFloor(place, fit.body);
    if (fit !== this.built || project.wires !== this.wires) {
      const plan = planOf(project, items, fit);
      if (plan !== this.plan) this.assemble(project, items, fit, place);
      [this.plan, this.wires] = [plan, project.wires];
    }
    if (place.motion?.load !== this.place?.motion?.load || fit !== this.built) this.pack(fit, place);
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

  /** Takes the robot apart, 0 to 1. */
  setApart(share: number): void {
    this.apart = share;
    this.spreadOut();
    this.renderer.shadowMap.needsUpdate = true;
    this.invalidate();
  }

  setCables(on: boolean): void {
    this.cables.node.visible = on;
    this.cables.follow();
    this.renderer.shadowMap.needsUpdate = true;
    this.invalidate();
  }

  /** The cables of this item, or of one of its pins, stand out from all others. */
  light(uid?: string, pin?: string): void {
    this.cables.light(uid, pin);
    this.invalidate();
  }

  // The camera

  setSight(sight: Eyesight): void {
    this.sight = sight;
    // Who looks with the eyes of the robot looks where it looks.
    this.controls.enabled = sight !== 'eyes';
    this.controls.enableRotate = sight !== 'top';
    this.camera.fov = sight === 'eyes' ? 68 : 32;
    this.camera.near = sight === 'eyes' ? 4 : 20;
    this.fans.visible = sight !== 'eyes';
    this.camera.updateProjectionMatrix();
    this.fit();
  }

  /** Brings the floor, or the robot, into view. */
  fit(): void {
    if (!this.place) return;
    const [w, h] = this.place.size;
    const middle = new THREE.Vector3(w / 2, 0, -h / 2);
    const radius = Math.hypot(w, h) / 2;
    if (this.sight === 'eyes') return this.lookAhead();
    if (this.sight === 'follow') {
      const { a } = this.life?.robot.pose ?? { a: 0 };
      // From behind and above, as somebody who walks after it. A hand shows its palm.
      const way = this.built?.body === 'hand' ? -0.9 : 0.9;
      const [high, wide] = (this.built && GAZE[this.built.body]) ?? [40, 260];
      this.frameBall(this.robot.position.clone().setY(high), wide, new THREE.Vector3(-Math.cos(a) * way, way < 0 ? 0.3 : 0.75, Math.sin(a) * way));
    } else if (this.sight === 'top') this.frameBall(middle, Math.max(w / Math.max(1, this.camera.aspect), h) / 2, new THREE.Vector3(0, 1, 0.0001));
    else if (this.built?.body === 'belt') this.frameBall(middle, radius * 0.9, new THREE.Vector3(0, 0.62, 0.75));
    else if (this.built?.body === 'hand') this.frameBall(middle.setY(110), radius * 0.72, new THREE.Vector3(0.12, 0.35, 0.9));
    // Over the shoulder of a turret, or nobody would see the faces of its targets.
    else if (this.built?.body === 'turret') this.frameBall(middle, radius * 0.86, new THREE.Vector3(-0.62, 0.7, 0.62));
    else this.frameBall(middle, radius * 0.98, new THREE.Vector3(0, 0.95, 0.75));
  }

  /** The camera sits over the front of the robot, or on its head when that turns. */
  private lookAhead(): void {
    const { built } = this;
    if (!built) return;
    this.robot.updateWorldMatrix(true, true);
    const { front, up: high } = PLATES[built.body];
    const turns = built.neck !== undefined || built.body === 'turret';
    const own = built.own && restOf(built.own.robot);
    const seat = turns ? this.head : this.lean;
    const eye = turns ? new THREE.Vector3(18, 34, 0) : new THREE.Vector3((own?.front ?? front) + 4, own ? own.top * 0.8 : built.body === 'drone' ? -10 : Math.max(50, high + 24), 0);
    const ahead = eye.clone().add(new THREE.Vector3(200, built.body === 'drone' ? -170 : -34, 0));
    this.camera.position.copy(seat.localToWorld(eye));
    this.controls.target.copy(seat.localToWorld(ahead));
    this.camera.up.copy(up.clone().applyQuaternion(this.lean.quaternion).applyQuaternion(this.robot.quaternion));
    this.camera.lookAt(this.controls.target);
    this.camera.up.copy(up);
    this.invalidate();
  }

  // The floor

  private layFloor(place: Place, body: Body): void {
    const [w, h] = place.size;
    const ground = (x: number, y: number) => this.life?.robot.ground(x, y) ?? 0;
    const fine = finenessOf(place);
    lay(this.paint, place, ground, fine, 0);
    this.dot = body === 'plotter' ? 0.25 : 2;
    lay(this.path, place, ground, 1 / this.dot, body === 'plotter' ? 2.4 : 0.7);
    this.put = -1;
    this.seen = { marks: -1, count: 0 };
    paintFloor(this.paint, place, body, fine);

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
    if (place.open) add(tableTop(place.size));
    else for (const wall of fenceOf(place)) add(block(wall.at, [wall.size[0], FENCE, wall.size[1]], 0, LOOKS.wall, 3));
    place.walls.forEach((wall, index) => add(block(wall.at, [wall.size[0], wall.tall, wall.size[1]], wall.turned ?? 0, LOOKS[wall.look], wall.look === 'wall' ? 2 : 6), { what: 'wall', index }));
    for (const thing of yardOf(place)) add(thing);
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

  /** The way the robot has taken. */
  private drawPath(): void {
    const { robot } = this.life!;
    if (robot.marks === this.seen.marks) return;
    const ctx = this.path.canvas.getContext('2d')!;
    const { trail } = robot;
    const more = trail.length > this.seen.count && robot.marks - this.seen.marks === trail.length - this.seen.count;
    if (!more) ctx.clearRect(0, 0, this.path.canvas.width, this.path.canvas.height);
    const first = more ? Math.max(0, this.seen.count - 1) : 0;
    const draws = robot.fit.pen || robot.fit.body === 'plotter';
    ctx.strokeStyle = robot.fit.body === 'plotter' ? INKS.plotter : draws ? INKS.pen : ACCENT;
    ctx.globalAlpha = draws ? 1 : 0.85;
    ctx.lineWidth = robot.fit.body === 'plotter' ? 0.7 / this.dot : 6 / this.dot;
    ctx.lineJoin = 'round';
    ctx.lineCap = draws ? 'round' : 'butt';
    ctx.beginPath();
    const [xs, ys]: [number[], number[]] = [[], []];
    for (let i = first; i < trail.length; i++) {
      const [x, y] = [trail[i]![0] / this.dot, this.path.canvas.height - trail[i]![1] / this.dot];
      if (more) (xs.push(x), ys.push(y));
      if (i === first || trail[i]![2]) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    if (!more || !this.mend(Math.min(...xs) - ctx.lineWidth, Math.min(...ys) - ctx.lineWidth, Math.max(...xs) + ctx.lineWidth, Math.max(...ys) + ctx.lineWidth)) this.path.mesh.material.map!.needsUpdate = true;
    this.seen = { marks: robot.marks, count: trail.length };
  }

  /** Hands only this piece of the way to the graphics card. False when it is too large for that. */
  private mend(left: number, top: number, right: number, bottom: number): boolean {
    const { canvas, mesh } = this.path;
    if (right - left > PATCH - 2 || bottom - top > PATCH - 2 || canvas.width < PATCH || canvas.height < PATCH) return false;
    const x = Math.max(0, Math.min(canvas.width - PATCH, Math.floor(left)));
    const y = Math.max(0, Math.min(canvas.height - PATCH, Math.floor(top)));
    const ctx = this.patch.getContext('2d')!;
    ctx.clearRect(0, 0, PATCH, PATCH);
    ctx.drawImage(canvas, x, y, PATCH, PATCH, 0, 0, PATCH, PATCH);
    this.renderer.copyTextureToTexture(this.news, mesh.material.map!, null, new THREE.Vector2(x, canvas.height - y - PATCH));
    return true;
  }

  // The robot

  private assemble(project: Project, items: Items, fit: Fit, place: Place): void {
    this.empty(this.chassis);
    this.mechanics?.shop.dispose();
    const item = (uid: string): Item | undefined => items.get(project.items.find((p) => p.uid === uid)?.item ?? '');
    this.mechanics = FRAMES[fit.body](fit, item);
    this.lean.add(this.mechanics.shop.node);
    const whole: Plate = PLATES[fit.body];
    const { aside = 0 } = whole;
    const part = (geometry: THREE.BufferGeometry, look: THREE.MeshStandardMaterialParameters, x: number, y: number, z: number) => {
      const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial(look));
      mesh.position.set(x, y, z);
      mesh.castShadow = mesh.receiveShadow = true;
      this.chassis.add(mesh);
    };
    const [length, middle] = [whole.front - whole.back, (whole.front + whole.back) / 2];
    const posts = (from: number, to: number) => {
      for (const x of [whole.front - 8, whole.back + 8]) for (const z of [-1, 1]) part(new THREE.CylinderGeometry(2.5, 2.5, to - from, 6), { color: BRASS, ...METAL }, x, (from + to) / 2, z * (whole.wide / 2 - 6) - aside);
    };
    const seating = seatAll(project, items, fit);
    const { plates, rows, body, heads, tips, head } = seating;
    // Beside something that stays where it is the plate stands on feet, all others are carried by the frame.
    if (STAYS.has(fit.body)) posts(0, whole.up - 3);
    plates.forEach((y, i) => {
      part(plateShape(length, whole.wide), PLATES_OF[fit.body], middle, y - 3, -aside);
      if (i) posts(plates[i - 1]!, y - 3);
    });
    this.deck.show([...rows.flat(), ...body]);
    this.eyes.show(heads);
    this.tips.show(tips);
    if (head) this.head.position.set(...head);
    // The cables are laid while everything stands as it does without power, and follow from then on.
    this.head.rotation.y = this.crown.rotation.z = this.chassis.position.y = this.deck.group.position.y = 0;
    const { shop } = this.mechanics;
    this.mechanics.show(new Life(fit, place).robot);
    shop.apart(0);
    this.cables.show(fit.own ? [] : strandsOf(project, items, { root: this.lean, deck: this.deck.group, head: this.head, crown: this.crown, shop, seating, fit, ...(place.open && { leave: edgeOf(place, new Life(fit, place).robot.pose) }) }));
    this.spreadOut();
    this.renderer.shadowMap.needsUpdate = true;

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

  /** Puts the load of the person onto the robot. */
  private pack(fit: Fit, place: Place): void {
    this.empty(this.freight);
    const { load } = place.motion ?? {};
    if (load && fit.weight) this.freight.add(...cargo(load, fit.own ? restOf(fit.own.robot).top : PLATES[fit.body].up));
    this.renderer.shadowMap.needsUpdate = true;
  }

  private spreadOut(): void {
    this.mechanics?.shop.apart(this.apart);
    this.chassis.position.y = this.deck.group.position.y = this.apart * (STAYS.has(this.built?.body) ? 0 : this.built?.body === 'biped' ? 2 * APART : APART);
    this.cables.follow();
  }

  /** Everything that changes while the robot moves. */
  private update(): void {
    const { life } = this;
    // A new circuit has a new life before it has a new body.
    if (!life || life.robot.fit.body !== this.built?.body || life.robot.fit.build !== this.built.build || life.robot.fit.joints.length !== this.built.joints.length) return;
    const { x, y, a } = life.robot.pose;
    const { up: sky, z, high, off } = life.robot;
    const legs = life.robot instanceof Walker ? life.robot : undefined;
    const at = new THREE.Vector3(x + off * Math.cos(a), z + high, -y - off * Math.sin(a));
    const stands = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(sky[0], sky[2], -sky[1]), up);
    let moved = !at.equals(this.robot.position) || this.robot.rotation.y !== a || !stands.equals(this.lean.quaternion);
    this.robot.position.copy(at);
    this.robot.rotation.y = a;
    this.lean.quaternion.copy(stands);
    if (this.mechanics?.show(life.robot)) {
      moved = true;
      if (this.apart || STAYS.has(this.built.body)) this.mechanics.shop.apart(this.apart);
    }
    if (this.moveCubes(life.robot.cubes)) moved = true;
    if (this.rolling.show(life.robot.heap, this.hold?.moved && this.hold.taken.what === 'free' ? this.hold.taken.index : undefined)) moved = true;
    this.frameIt();
    this.stance.node.visible = !!legs;
    if (legs) this.stance.show(legs);
    const turret = life.robot instanceof Turret ? life.robot : undefined;
    if (this.range.show(life.robot, this.hold?.moved && this.hold.taken.what === 'target' ? this.hold.taken.index : undefined)) moved = true;
    if (turret || this.built.neck) {
      const turn = turret ? turret.yaw : radians(life.bearing(this.built.neck!) - 90);
      moved ||= turn !== this.head.rotation.y;
      this.head.rotation.y = turn;
    }
    const nod = turret?.pitch ?? 0;
    moved ||= nod !== this.crown.rotation.z;
    this.crown.rotation.z = nod;
    this.cables.follow();
    if (this.shineOn(turret)) moved = true;
    if (this.place) this.lawn.show(life.robot.cover, this.place);
    if (life.robot.dark.size !== this.put) this.douse(life.robot.dark);
    if (this.deck.live(this.source)) moved = true;
    if (this.eyes.live(this.source)) moved = true;
    if (this.tips.live(this.source)) moved = true;
    for (const fan of this.fans.children as THREE.Mesh[]) this.spread(fan, fan.userData.eye as Eye);
    this.drawPath();
    if (moved) this.renderer.shadowMap.needsUpdate = true;
    if (this.sight === 'follow') {
      const step = at.clone().sub(this.last);
      this.camera.position.add(step);
      this.controls.target.add(step);
    }
    this.last.copy(at);
    if (this.sight === 'eyes') this.lookAhead();
    this.invalidate();
  }

  /** The sun goes over the table. True when the shadows have moved. */
  private shineOn(turret: Turret | undefined): boolean {
    const sun = turret?.sun;
    this.ball.visible = !!sun;
    if (!turret || !sun) return false;
    const { x, y } = turret.pose;
    const way = new THREE.Vector3(Math.cos(sun.high) * Math.cos(sun.yaw), Math.sin(sun.high), -Math.cos(sun.high) * Math.sin(sun.yaw));
    const middle = new THREE.Vector3(x, TURRET.up, -y);
    const at = middle.clone().addScaledVector(way, 470);
    if (at.distanceTo(this.ball.position) < 4) return false;
    this.ball.position.copy(at);
    this.sun.position.copy(middle).addScaledVector(way, 1400);
    this.sun.target.position.copy(middle);
    this.sun.intensity = 3.4;
    return true;
  }

  /** Candles that were blown out. */
  private douse(dark: ReadonlySet<number>): void {
    this.put = dark.size;
    for (const node of this.things.children) {
      const taken = node.userData.taken as Taken | undefined;
      if (taken?.what !== 'lamp') continue;
      node.traverse((o) => {
        if (o.userData.shines || o instanceof THREE.PointLight) o.visible = !dark.has(taken.index);
      });
    }
  }

  /** Cubes lie where the robot has left them. True when one has moved. */
  private moveCubes(cubes: readonly Loose[]): boolean {
    if (cubes.length !== this.cubes.length || cubes.some((c, i) => c.cube !== this.cubes[i]!.cube)) {
      this.empty(this.loose);
      cubes.forEach(({ cube }, index) => {
        const mesh = cubeOf(cube);
        mesh.userData.taken = { what: 'cube', index } satisfies Taken;
        this.loose.add(mesh);
      });
    }
    this.cubes = cubes;
    let moved = false;
    cubes.forEach(({ cube, x, y, z, a }, i) => {
      const mesh = this.loose.children[i]!;
      if (this.hold?.moved && this.hold.taken.what === 'cube' && this.hold.taken.index === i) return;
      const at = new THREE.Vector3(x, z + cube.size / 2, -y);
      moved ||= !at.equals(mesh.position) || mesh.rotation.y !== a;
      mesh.position.copy(at);
      mesh.rotation.y = a;
    });
    return moved;
  }

  /** What a distance sensor sees, up to the first thing in its way. */
  private spread(fan: THREE.Mesh, eye: Eye): void {
    const { robot, bearing } = this.life!;
    const spots = fan.geometry.getAttribute('position') as THREE.BufferAttribute;
    robot.sees(eye, bearing, RAYS).forEach(([x, y, z], i) => spots.setXYZ(i, x, z, -y));
    spots.needsUpdate = true;
  }

  /** A frame around what is picked on the floor. */
  private mark(picked: Taken | null): void {
    this.empty(this.marks);
    this.picked = picked;
    if (!picked || picked.what === 'robot' || !this.place) return;
    const color = new THREE.MeshBasicMaterial({ color: ACCENT });
    const wall = picked.what === 'wall' ? this.place.walls[picked.index] : undefined;
    const lamp = picked.what === 'lamp' ? this.place.lamps[picked.index] : undefined;
    const cube = picked.what === 'cube' ? this.life?.robot.cubes[picked.index] : undefined;
    const free = picked.what === 'free' ? this.life?.robot.heap?.things[picked.index] : undefined;
    const [at, size, turned] = free ? [[free.x, free.y] as Point, [free.free.size, free.free.size] as Point, degrees(free.a)] : wall ? [wall.at, wall.size, wall.turned ?? 0] : lamp ? [lamp.at, [70, 70] as Point, 0] : cube ? [[cube.x, cube.y] as Point, [cube.cube.size, cube.cube.size] as Point, degrees(cube.a)] : [undefined];
    if (!at || !size) return;
    const node = new THREE.Group();
    node.position.set(at[0], 2, -at[1]);
    node.rotation.y = radians(turned ?? 0);
    const [w, d] = cube || free ? [size[0] + 12, size[1] + 12] : [size[0] + 24, size[1] + 24];
    for (const s of [-1, 1]) {
      node.add(new THREE.Mesh(new THREE.BoxGeometry(w, 3, 5), color).translateZ((s * d) / 2));
      node.add(new THREE.Mesh(new THREE.BoxGeometry(5, 3, d), color).translateX((s * w) / 2));
    }
    this.marks.add(node);
  }

  /** The frame goes along with a thing that rolls away or is pushed. */
  private frameIt(): void {
    const [node] = this.marks.children;
    const { picked } = this;
    if (!node || !picked || picked.what === 'robot') return;
    const { heap, cubes } = this.life!.robot;
    const thing = picked.what === 'free' ? heap?.things[picked.index] : undefined;
    const at = thing ?? (picked.what === 'cube' ? cubes[picked.index] : undefined);
    if (!at) return;
    node.visible = thing?.fell === undefined;
    [node.position.x, node.position.z, node.rotation.y] = [at.x, -at.y, at.a];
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
          const node = what === 'target' ? this.range.board(index) : (what === 'cube' ? this.loose : what === 'free' ? this.rolling.node : this.things).children.find((c) => c.userData.taken?.what === what && c.userData.taken?.index === index);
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
            const uid = this.itemAt(e);
            this.events.pick(uid ? { what: 'item', uid } : (this.takenAt(e) ?? null));
          }
          press = null;
        },
        { signal, capture: true },
      );
  }

  private placeOf(taken: Taken): Point {
    if (taken.what === 'robot') return [this.robot.position.x, -this.robot.position.z];
    if (taken.what === 'cube') {
      const { x, y } = this.life!.robot.cubes[taken.index]!;
      return [x, y];
    }
    if (taken.what === 'free') {
      const { x, y } = this.life!.robot.heap!.things[taken.index]!;
      return [x, y];
    }
    if (taken.what === 'target') {
      const { x, y } = this.life!.robot.aims[taken.index]!;
      return [x, y];
    }
    return (taken.what === 'wall' ? this.place!.walls : this.place!.lamps)[taken.index]!.at as Point;
  }

  private floorAt(e: PointerEvent): Point | undefined {
    const at = this.rayAt(e.clientX, e.clientY).ray.intersectPlane(new THREE.Plane(up, 0), new THREE.Vector3());
    return at ? [at.x, -at.z] : undefined;
  }

  private takenAt(e: PointerEvent): Taken | undefined {
    const [hit] = this.rayAt(e.clientX, e.clientY).intersectObjects([this.things, this.loose, this.rolling.node, this.range.node, this.robot], true);
    for (let o: THREE.Object3D | null = hit?.object ?? null; o; o = o.parent) {
      if (o === this.robot) return { what: 'robot' };
      if (o.userData.taken) return o.userData.taken as Taken;
    }
    return undefined;
  }

  /** The item of the circuit that a hand points at. Motors belong to the frame. */
  private itemAt(e: PointerEvent): string | undefined {
    const [hit] = this.rayAt(e.clientX, e.clientY).intersectObjects([this.things, this.loose, this.rolling.node, this.range.node, this.robot], true);
    for (let o: THREE.Object3D | null = hit?.object ?? null; o; o = o.parent) if (typeof o.userData.uid === 'string') return o.userData.uid;
    return hit && (this.deck.roleAt(hit) ?? this.eyes.roleAt(hit) ?? this.tips.roleAt(hit))?.placed.uid;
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
    for (const cast of [this.deck, this.eyes, this.tips]) cast.glow.setScale(scale);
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

/** A plate with round corners, its middle in the origin and 3 mm thick. */
function plateShape(length: number, width: number): THREE.BufferGeometry {
  return new RoundedBoxGeometry(length, 3, width, 3, 1.4).translate(0, 1.5, 0);
}

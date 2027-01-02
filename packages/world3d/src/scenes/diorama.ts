import type { Held, Look } from '@coff/canvas';
import type { Item, Point } from '@coff/catalog';
import { gripAt, itemGrips, type Grip, type Items, type PinSource, type Placed, type Project } from '@coff/project';
import { crewOf, SceneLife, siteOf, workersOf, type Crew, type Facing, type Job, type Mount, type Site, type Worker } from '@coff/robot';
import * as THREE from 'three';
import { Cast, type Role } from '../cast.ts';
import { Stage } from '../stage.ts';
import { Scenery, spot } from './scenery.ts';

export interface DioramaEvents {
  /** An item of the circuit, or nothing. */
  pick(uid: string | null): void;
  /** A hand moves somebody, `done` when it let go. */
  move(figure: string, at: Point, done: boolean): void;
  /** A hand took hold of a button or a knob. */
  hold(uid: string, grip: Grip, at: Point, keep: boolean): Held;
  /** A part was pulled onto a thing, or away from all of them. */
  give(job: string | null, worker: Worker): void;
  /** While a part is pulled: the thing that would get it. */
  over(job: string | null): void;
}

const ACCENT = '#35b8ee';
const FREE = '#f2a63b';
/** Lamps that really light up what is near. More of them would cost too much on small computers. */
const MOST = 8;
/** What one lamp at its brightest gives, seen against the sun over the scene. */
const SHINE = { light: 9000, relay: 52_000 } as const;
/** Pixels at which a part that is pulled jumps onto a thing. */
const NEAR = 46;
const TABLE = '#a9835a';

const QUARTER = Math.PI / 2;
/** How a part is turned whose top looks there. Its drawing then stands upright. */
const TURNS: Record<Facing, THREE.Quaternion> = (() => {
  const of = (x: number, y: number) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), y).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), x));
  return { up: of(0, 0), down: of(2 * QUARTER, 0), front: of(QUARTER, 0), back: of(QUARTER, 2 * QUARTER), left: of(QUARTER, -QUARTER), right: of(QUARTER, QUARTER) };
})();

/** Where an item stands that is mounted like this. */
function seat({ at, faces, wide }: Mount, item: Item): THREE.Matrix4 {
  const [w, h] = item.size;
  const scale = wide ? Math.min(1, wide / w) : 1;
  return new THREE.Matrix4().compose(spot(at), TURNS[faces], new THREE.Vector3(scale, scale, scale)).multiply(new THREE.Matrix4().makeTranslation(-w / 2, 0, -h / 2));
}

/** An everyday place with the parts of a circuit in it. */
export class Diorama extends Stage {
  private readonly events: DioramaEvents;
  private readonly cast = new Cast(this.materials);
  private readonly marks = new THREE.Group();
  private readonly lamps: { light: THREE.PointLight; job: string }[] = [];
  private readonly table = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: TABLE, roughness: 0.75 }));
  private readonly rain = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#a9c8d8', transparent: true, opacity: 0.55 }));
  private scenery: Scenery | undefined;
  private site: Site | undefined;
  private crew: Crew = new Map();
  /** Parts that no thing needs, on the table in front. */
  private spare: Worker[] = [];
  /** Parts that hang on something that moves, and where they sit on it. */
  private riding: { role: Role; on: THREE.Object3D; seat: THREE.Matrix4 }[] = [];
  private life: SceneLife | null = null;
  private source: PinSource | null = null;
  private stop: (() => void) | null = null;
  private plan = '';
  private sunAt = NaN;
  private showing = false;
  private pointed: string | null = null;
  private hand: { pointer: number; move(e: PointerEvent): void; up(e: PointerEvent): void } | undefined;

  constructor(host: HTMLElement, events: DioramaEvents) {
    super(host, true);
    this.events = events;
    this.camera.near = 10;
    this.camera.far = 9000;
    this.controls.minDistance = 120;
    this.controls.maxDistance = 4000;
    this.controls.maxPolarAngle = Math.PI * 0.52;
    this.table.receiveShadow = true;
    this.rain.visible = false;
    this.rain.frustumCulled = false;
    this.scene.add(this.table, this.cast.group, this.marks, this.rain);
    for (let i = 0; i < MOST; i++) {
      const light = new THREE.PointLight('#ffe2b0', 0, 0, 2);
      this.scene.add(light);
      this.lamps.push({ light, job: '' });
    }
    this.listen();
    this.open();
  }

  override setLook(look: Look): void {
    this.cast.glow.setBright(look !== 'dark');
    super.setLook(look);
  }

  override destroy(): void {
    this.stop?.();
    this.cast.dispose();
    this.scenery?.dispose();
    this.sweep();
    for (const mesh of [this.table, this.rain]) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    super.destroy();
  }

  /** Builds the place of this project, with its parts where they work. */
  show(project: Project, items: Items): void {
    const site = siteOf(project.scene!.place);
    const crew = crewOf(project, items, site);
    const other = site !== this.site;
    if (other) {
      this.scenery?.dispose();
      if (this.scenery) this.scene.remove(this.scenery.group);
      this.scenery = new Scenery(site);
      this.scene.add(this.scenery.group);
    }
    [this.site, this.crew] = [site, crew];
    const hired = new Set([...crew.values()].map((w) => w.uid));
    const loose = workersOf(project, items).filter((w) => !hired.has(w.uid));
    this.spare = loose.filter((w, i) => loose.findIndex((o) => o.uid === w.uid) === i);
    const plan = JSON.stringify([site.id, [...crew].map(([job, w]) => [job, w.uid, w.no]), project.items.map((p) => [p.uid, p.item, p.props]), this.spare.map((w) => w.uid)]);
    if (plan !== this.plan) this.cast.show(this.seatAll(project, items, site));
    this.plan = plan;
    if (other) this.fit();
    this.markJobs();
    this.update();
  }

  /** What goes on in the place. */
  setLife(life: SceneLife, source: PinSource | null): void {
    this.life = life;
    if (source !== this.source) {
      this.stop?.();
      this.source = source;
      this.stop = source?.subscribe(() => this.update()) ?? null;
    }
    this.update();
  }

  /** Shows all places at which a part can work. */
  setJobs(on: boolean): void {
    this.showing = on;
    this.markJobs();
  }

  /** One of them stands out. */
  point(job: string | null): void {
    this.pointed = job;
    this.markJobs();
  }

  /** Brings the whole place into view. */
  fit(): void {
    if (!this.site) return;
    const [w, d] = this.site.size;
    const a = ((this.site.from ?? 0) * Math.PI) / 180;
    const h = new THREE.Box3().setFromObject(this.scenery!.group).max.y;
    this.frameBall(new THREE.Vector3(w / 2, h * 0.42, -d / 2 + 20), Math.hypot(w, d * 0.9, h) * 0.52, new THREE.Vector3(Math.sin(a), 0.62, Math.cos(a)));
  }

  private seatAll(project: Project, items: Items, site: Site): Role[] {
    const roles: Role[] = [];
    this.riding = [];
    const placed = new Map(project.items.map((p) => [p.uid, p]));
    const done = new Set<string>();
    for (const { id, at } of site.jobs) {
      const w = this.crew.get(id);
      // A module with several relays does several jobs and sits at the first of them.
      if (!w || done.has(w.uid) || at.inside) continue;
      done.add(w.uid);
      const on = at.on ? this.scenery!.nodeOf(at.on) : undefined;
      const role: Role = { placed: placed.get(w.uid)!, item: w.item, matrix: seat(at, w.item) };
      if (on) this.riding.push({ role, on, seat: role.matrix.clone() });
      roles.push(role);
    }
    // The boards lie on the table in front, and with them what has nothing to do.
    const [w, d] = site.size;
    const low = Math.min(...site.pieces.filter((p) => !p.on).map((p) => p.at[2])) - 2;
    const rest: [Placed, Item][] = [...project.items.flatMap((p): [Placed, Item][] => (items.get(p.item)?.kind === 'board' ? [[p, items.get(p.item)!]] : [])), ...this.spare.map((s): [Placed, Item] => [placed.get(s.uid)!, s.item])];
    let [x, y, deep] = [w * 0.08, -34, 0];
    for (const [p, item] of rest) {
      const [iw, ih] = item.size;
      if (x + iw > w && deep) [x, y, deep] = [w * 0.08, y - deep - 14, 0];
      roles.push({ placed: p, item, matrix: new THREE.Matrix4().makeTranslation(x, low + 0.4, -y) });
      x += iw + 14;
      deep = Math.max(deep, ih);
    }
    const front = -y + deep + 30;
    this.table.scale.set(w + 150, 16, d + 60 + front);
    this.table.position.set(w / 2, low - 8, (front - d - 60) / 2);
    this.ride();
    return roles;
  }

  /** Parts on something that moves go along with it. */
  private ride(): boolean {
    if (!this.riding.length) return false;
    this.scenery!.group.updateMatrixWorld(true);
    let moved = false;
    for (const { role, on, seat } of this.riding) {
      const next = on.matrixWorld.clone().multiply(seat);
      moved ||= !next.equals(role.matrix);
      role.matrix = next;
    }
    return moved;
  }

  // What goes on

  private update(): void {
    const { life, scenery } = this;
    if (!life || !scenery || life.model.site !== this.site) return;
    const { model } = life;
    let moved = scenery.follow(model.moves());
    for (const f of model.figures) {
      const node = scenery.nodeOf(`figure ${f.id}`)!;
      node.visible = !f.away;
      // Whoever walks sways a little.
      const step = f.kind === 'car' || f.kind === 'fish' || model.time - f.moved > 0.1 ? 0 : Math.sin((f.x + f.y) / 7);
      const at = spot([f.x, f.y, f.z + 1.5 * Math.abs(step)]);
      if (at.equals(node.position) && node.rotation.y === (f.turned * Math.PI) / 180) continue;
      node.position.copy(at);
      node.rotation.set(0.05 * step, (f.turned * Math.PI) / 180, 0);
      moved = true;
    }
    if (this.ride()) {
      this.cast.show([...this.cast.roles.values()]);
      moved = true;
    }
    if (this.cast.live(this.source)) moved = true;
    this.shineAll(life);
    this.pour(life);
    if (moved) this.renderer.shadowMap.needsUpdate = true;
    this.invalidate();
  }

  /** The light of the sky and of the lamps. */
  private shineAll({ model, powers }: SceneLife): void {
    const { sky } = model;
    const bright = Math.max(0, Math.min(1, Math.log10(sky.lux + 1) / 5));
    const direct = sky.high > 0 ? { clear: 1, cloudy: 0.35, rain: 0.2 }[sky.weather] : 0;
    this.sun.intensity = 2.3 * direct * bright;
    // At night there is still so much light that everything in the place can be told apart.
    this.sky.intensity = 0.5 + 0.26 * bright ** 2;
    this.scene.environmentIntensity = 0.17 + 0.4 * bright ** 1.6;
    if (Math.abs(sky.hour - this.sunAt) > 0.04 || Number.isNaN(this.sunAt)) {
      this.sunAt = sky.hour;
      const [w, d, h] = this.site!.size;
      const middle = new THREE.Vector3(w / 2, h / 4, -d / 2);
      this.shine(middle, Math.hypot(w, d, h) / 2 + 60);
      // From the left in the morning to the right in the evening, a little in front of the place.
      const a = (Math.max(7, Math.min(17, sky.hour)) - 6) * (Math.PI / 12);
      this.sun.position.copy(middle).add(new THREE.Vector3(-Math.cos(a), 0.5 + 0.8 * Math.sin(a), 0.75).multiplyScalar(Math.hypot(w, d, h) * 1.1));
    }
    const level = (job: string) => powers.get(job)?.share ?? 0;
    const tint = (job: string): string | undefined => {
      const { color } = powers.get(job) ?? {};
      return color === undefined ? undefined : `#${color.toString(16).padStart(6, '0')}`;
    };
    this.scenery!.light(level, tint);
    const shining = this.site!.jobs.filter((j) => j.takes.includes('light') && level(j.id) > 0.02 && this.crew.has(j.id)).sort((a, b) => Number(!!a.tone) - Number(!!b.tone));
    this.lamps.forEach((lamp, i) => {
      const job = shining[i];
      if (!job) return void (lamp.light.intensity = 0);
      const w = this.crew.get(job.id)!;
      lamp.light.intensity = level(job.id) * (w.skill === 'relay' || !job.tone ? SHINE.relay : SHINE.light) * (1.15 - bright);
      lamp.light.color.set(tint(job.id) ?? { red: '#ff5a48', yellow: '#ffc84a', green: '#54e07a', blue: '#5a90ff', white: '#ffe2b0' }[job.tone ?? w.tone ?? 'white']);
      if (lamp.job === job.id) return;
      lamp.job = job.id;
      const { at, faces } = job.at;
      lamp.light.position.copy(spot(at)).add(new THREE.Vector3(0, 1, 0).applyQuaternion(TURNS[faces]).multiplyScalar(16));
    });
  }

  private pour({ model }: SceneLife): void {
    const falls = model.sky.weather === 'rain' && !this.site!.roofed;
    this.rain.visible = falls;
    if (!falls) return;
    const [w, d, h] = this.site!.size;
    const spots = new Float32Array(150 * 6);
    for (let i = 0; i < 150; i++) {
      // Spread without chance, so that the picture is always the same.
      const [x, y] = [((i * 0.618) % 1) * w, ((i * 0.7548) % 1) * d];
      const z = (1 - ((model.time * 1.7 + i * 0.5698) % 1)) * (h + 60);
      spots.set([x, z, -y, x + 2, z + 16, -y], i * 6);
    }
    this.rain.geometry.setAttribute('position', new THREE.BufferAttribute(spots, 3));
  }

  // Which part does what

  private spotOf({ at }: Job): THREE.Vector3 {
    const to = spot(at.at);
    const on = at.on && this.scenery?.nodeOf(at.on);
    return on ? to.applyMatrix4(on.matrixWorld) : to;
  }

  private sweep(): void {
    for (const child of [...this.marks.children]) {
      this.marks.remove(child);
      (child as THREE.Mesh).geometry.dispose();
      ((child as THREE.Mesh).material as THREE.Material).dispose();
    }
  }

  private markJobs(worker?: Worker, near?: string | null): void {
    this.sweep();
    if (!this.site || (!this.showing && !worker && !this.pointed)) return this.invalidate();
    for (const job of this.site.jobs) {
      const out = job.id === (near ?? this.pointed);
      if (worker ? !job.takes.includes(worker.skill) && !this.fits(job, worker) : !this.showing && !out) continue;
      const mark = new THREE.Mesh(new THREE.SphereGeometry(out ? 9 : 5.5, 20, 14), new THREE.MeshBasicMaterial({ color: this.crew.has(job.id) ? ACCENT : FREE, transparent: true, opacity: out ? 0.95 : 0.75, depthTest: false }));
      mark.position.copy(this.spotOf(job));
      mark.renderOrder = 3;
      this.marks.add(mark);
    }
    this.invalidate();
  }

  /** Whether one of the things that the part can do is wanted there. */
  private fits(job: Job, worker: Worker): boolean {
    return this.skills.some((w) => w.uid === worker.uid && job.takes.includes(w.skill));
  }
  private skills: readonly Worker[] = [];

  /** All parts and what they can do, for pulling them around. */
  setSkills(all: readonly Worker[]): void {
    this.skills = all;
  }

  private nearest(e: PointerEvent, worker: Worker): string | null {
    const box = this.renderer.domElement.getBoundingClientRect();
    let [best, far]: [string | null, number] = [null, NEAR];
    for (const job of this.site!.jobs) {
      if (!this.fits(job, worker)) continue;
      const p = this.spotOf(job).project(this.camera);
      const away = Math.hypot(box.left + ((p.x + 1) / 2) * box.width - e.clientX, box.top + ((1 - p.y) / 2) * box.height - e.clientY);
      if (away < far) [best, far] = [job.id, away];
    }
    return best;
  }

  // The hand

  private listen(): void {
    const { signal } = this.end;
    const canvas = this.renderer.domElement;
    let press: Point | null = null;
    this.host.addEventListener(
      'pointerdown',
      (e) => {
        press = [e.clientX, e.clientY];
        if (e.button || this.hand) return;
        const hit = this.rayAt(e.clientX, e.clientY).intersectObjects([this.scenery?.group, this.cast.group].filter((g) => !!g), true).find((h) => seen(h.object));
        if (!hit) return;
        this.hand = this.figureHand(e, hit) ?? this.itemHand(e, hit);
        if (!this.hand) return;
        // Before the camera hears of it: what a hand moves does not turn the scene.
        e.stopPropagation();
        canvas.setPointerCapture(e.pointerId);
      },
      { signal, capture: true },
    );
    this.host.addEventListener(
      'pointermove',
      (e) => {
        if (this.hand?.pointer !== e.pointerId) return;
        e.stopPropagation();
        if (press && Math.hypot(e.clientX - press[0], e.clientY - press[1]) < 5) return;
        press = null;
        this.hand.move(e);
      },
      { signal, capture: true },
    );
    for (const type of ['pointerup', 'pointercancel'] as const)
      this.host.addEventListener(
        type,
        (e) => {
          const { hand } = this;
          this.hand = undefined;
          if (hand) hand.up(e);
          else if (press && Math.hypot(e.clientX - press[0], e.clientY - press[1]) < 5) this.events.pick(null);
          press = null;
        },
        { signal, capture: true },
      );
  }

  private figureHand(e: PointerEvent, hit: THREE.Intersection): typeof this.hand {
    let id: string | undefined;
    for (let o: THREE.Object3D | null = hit.object; o && !id; o = o.parent) id = o.userData.figure as string | undefined;
    const f = id && this.life?.model.figures.find((o) => o.id === id);
    if (!f || !id || f.kind === 'fish') return undefined;
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -f.z);
    const on = (e: PointerEvent): Point | undefined => {
      const at = this.rayAt(e.clientX, e.clientY).ray.intersectPlane(plane, new THREE.Vector3());
      return at ? [at.x, -at.z] : undefined;
    };
    const from = on(e);
    const off: Point = from ? [f.x - from[0], f.y - from[1]] : [0, 0];
    let last: Point | undefined;
    const put = (e: PointerEvent, done: boolean) => {
      const at = on(e);
      if (at) last = [at[0] + off[0], at[1] + off[1]];
      if (last) this.events.move(id, last, done);
    };
    return { pointer: e.pointerId, move: (e) => put(e, false), up: (e) => last && put(e, true) };
  }

  private itemHand(e: PointerEvent, hit: THREE.Intersection): typeof this.hand {
    const role = this.cast.roleAt(hit);
    if (!role) return undefined;
    const { placed, item, matrix } = role;
    const back = matrix.clone().invert();
    const on = (p: THREE.Vector3): Point => {
      const at = p.clone().applyMatrix4(back);
      return [at.x, at.z];
    };
    const grip = this.source && gripAt(itemGrips(item, placed.props), on(hit.point), 1);
    if (grip) {
      const held = this.events.hold(placed.uid, grip, on(hit.point), e.shiftKey);
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0).transformDirection(matrix), hit.point);
      return {
        pointer: e.pointerId,
        move: (e) => {
          const at = this.rayAt(e.clientX, e.clientY).ray.intersectPlane(plane, new THREE.Vector3());
          if (at) held.move(on(at));
        },
        up: () => held.up(),
      };
    }
    const worker = [...this.crew.values(), ...this.spare].find((w) => w.uid === placed.uid);
    let near: string | null = null;
    let pulled = false;
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(this.camera.getWorldDirection(new THREE.Vector3()), hit.point);
    const start = matrix.clone();
    return {
      pointer: e.pointerId,
      move: (e) => {
        if (!worker) return;
        pulled = true;
        near = this.nearest(e, worker);
        const at = this.rayAt(e.clientX, e.clientY).ray.intersectPlane(plane, new THREE.Vector3());
        if (at) role.matrix = new THREE.Matrix4().makeTranslation(at.sub(hit.point)).multiply(start);
        this.cast.show([...this.cast.roles.values()]);
        this.cast.live(this.source);
        this.events.over(near);
        this.markJobs(worker, near);
      },
      up: () => {
        if (!pulled || !worker) return void this.events.pick(placed.uid);
        role.matrix = start;
        this.plan = '';
        this.cast.show([...this.cast.roles.values()]);
        this.markJobs();
        this.events.over(null);
        this.events.give(near, worker);
        this.update();
      },
    };
  }

  protected override resize(): void {
    super.resize();
    this.cast.glow.setScale((this.renderer.domElement.height / 2) * this.camera.projectionMatrix.elements[5]!);
  }
}

/** Neither hidden itself nor inside of something that is. */
function seen(o: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}

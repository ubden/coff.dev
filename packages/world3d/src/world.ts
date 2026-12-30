import { hitBoxes, itemLights, PCB_THICKNESS, type Item, type Light, type Point } from '@coff/catalog';
import { sameTarget, uidsOf, WIRE_TONES, wirePoints, type DeskEvents, type Look, type Target } from '@coff/canvas';
import { deskBox, gripAt, itemGrips, pinDirection, pluggedHoles, toDesk, toItem, type End, type Items, type PinSource, type Placed, type Project } from '@coff/project';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { heightAt, itemHeight, makeBody, Materials, pinTop, standing, type Body } from './body.ts';
import { Extra } from './extra.ts';
import { Glow } from './glow.ts';

interface View {
  placed: Placed;
  item: Item;
  key: string;
  /** Height of the surface the item stands on. */
  base: number;
  matrix: THREE.Matrix4;
}

/** All items that look the same. They are drawn in one go, however many there are. */
interface Kind {
  body: Body;
  meshes: THREE.InstancedMesh[];
  uids: string[];
  /** Its lights, each with the height of the surface it sits in. */
  lights: { light: Light; height: number }[];
}

const lightsOf = ({ item, placed: { props } }: View): Kind['lights'] => itemLights(item, props).map((light) => ({ light, height: heightAt(item, props, light.at) + 0.5 }));

/** Parts of the tube of a wire: along it and around it. */
const TUBE = [40, 8] as const;
const FREE_PIN_HEIGHT = 6;

/** The same project as on the desk, as bodies in space. */
export class World {
  private readonly renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(32, 1, 1, 4000);
  private readonly controls: OrbitControls;
  private readonly sun = new THREE.DirectionalLight('#fff4e4', 2.1);
  private readonly kinds = new Map<string, Kind>();
  private readonly extras = new Map<string, Extra>();
  private readonly bodies = new THREE.Group();
  private readonly glow = new Glow();
  private readonly sky = new THREE.HemisphereLight('#cfe6ef', '#0c1216', 0.5);
  private readonly materials = new Materials();
  private readonly views = new Map<string, View>();
  private readonly wires = new THREE.Group();
  private readonly marks = new THREE.Group();
  private readonly table = new THREE.Group();
  private readonly pool = new THREE.Mesh(new THREE.CircleGeometry(900, 64), new THREE.MeshBasicMaterial({ map: tableTexture('dark'), transparent: true, depthWrite: false, toneMapped: false }));
  private readonly shade = new THREE.Mesh(new THREE.PlaneGeometry(1800, 1800), new THREE.ShadowMaterial({ opacity: 0.5 }));
  private readonly end = new AbortController();
  private readonly host: HTMLElement;
  private readonly onPick: (target: Target | null) => void;
  private readonly onHold: DeskEvents['hold'];
  private project: Project = { format: 1, name: '', items: [], wires: [] };
  private items: Items = new Map();
  private live: PinSource | null = null;
  private hand: { pointer: number; move: (e: PointerEvent) => void; up: () => void } | undefined;
  private stopLive: (() => void) | null = null;
  private picked: Target | null = null;
  private frame = 0;

  constructor(host: HTMLElement, onPick: (target: Target | null) => void, onHold?: DeskEvents['hold']) {
    this.host = host;
    this.onPick = onPick;
    this.onHold = onHold;
    const { renderer, scene, camera, sun } = this;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 0.9;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    // The light stands still, so shadows only change together with the project.
    renderer.shadowMap.autoUpdate = false;
    renderer.domElement.style.cssText = 'display:block;touch-action:none;outline:none';
    host.append(renderer.domElement);

    this.lightRoom();
    scene.environmentIntensity = 0.55;
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.radius = 5;
    sun.shadow.bias = -0.0006;
    scene.add(sun, sun.target, this.sky, this.bodies, this.wires, this.marks, this.glow.points);

    // The table is a pool of light on the background of the page and catches the shadows.
    const { pool, shade } = this;
    shade.receiveShadow = true;
    shade.position.y = 0.02;
    for (const m of [pool, shade]) m.rotation.x = -Math.PI / 2;
    this.table.add(pool, shade);
    scene.add(this.table);

    camera.position.set(0, 220, 220);
    this.controls = new OrbitControls(camera, renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.minDistance = 25;
    this.controls.maxDistance = 1500;
    this.controls.addEventListener('change', () => this.invalidate());

    const { signal } = this.end;
    let press: Point | null = null;
    // Before the camera hears of it: a hand on a button does not turn the scene.
    host.addEventListener(
      'pointerdown',
      (e) => {
        if (e.button || this.hand || !this.takeHold(e)) return;
        e.stopPropagation();
        renderer.domElement.setPointerCapture(e.pointerId);
      },
      { signal, capture: true },
    );
    const goes = (e: PointerEvent) => {
      if (e.pointerId !== this.hand?.pointer) return;
      e.stopPropagation();
      if (e.type === 'pointermove') this.hand.move(e);
      else this.letGo();
    };
    for (const type of ['pointermove', 'pointerup', 'pointercancel'] as const) host.addEventListener(type, goes, { signal, capture: true });
    renderer.domElement.addEventListener('pointerdown', (e) => (press = [e.clientX, e.clientY]), { signal });
    renderer.domElement.addEventListener(
      'pointerup',
      (e) => {
        if (press && Math.hypot(e.clientX - press[0], e.clientY - press[1]) < 5) this.onPick(this.targetAt(e.clientX, e.clientY));
        press = null;
      },
      { signal },
    );
    const size = new ResizeObserver(() => this.resize());
    size.observe(host);
    signal.addEventListener('abort', () => size.disconnect());
    // After the graphics driver was reset everything that was only drawn once is gone.
    renderer.domElement.addEventListener(
      'webglcontextrestored',
      () => {
        this.lightRoom();
        renderer.shadowMap.needsUpdate = true;
        this.invalidate();
      },
      { signal },
    );
    this.watchDensity();
    this.resize();
  }

  /** The page behind the scene is dark or light. */
  setLook(look: Look): void {
    this.pool.material.map?.dispose();
    this.pool.material.map = tableTexture(look);
    this.shade.material.opacity = look === 'dark' ? 0.5 : 0.26;
    this.sky.groundColor.set(look === 'dark' ? '#0c1216' : '#8b9da5');
    // Added light cannot be seen on white.
    this.glow.setBright(look !== 'dark');
    this.invalidate();
  }

  /** Reflections of a bright room, painted once by the graphics card. */
  private lightRoom(): void {
    this.scene.environment?.dispose();
    const room = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = room.fromScene(new RoomEnvironment(), 0.04).texture;
    room.dispose();
  }

  destroy(): void {
    this.letGo();
    this.end.abort();
    this.stopLive?.();
    cancelAnimationFrame(this.frame);
    this.controls.dispose();
    for (const kind of this.kinds.values()) this.drop(kind);
    for (const extra of this.extras.values()) extra.dispose();
    this.clear(this.wires);
    this.clear(this.marks);
    this.glow.dispose();
    this.materials.dispose();
    this.scene.environment?.dispose();
    this.renderer.dispose();
    // Frees the memory of the graphics card now and not when the browser gets round to it.
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  show(project: Project, items: Items): void {
    if (project === this.project && items === this.items) return;
    const first = !this.views.size;
    this.project = project;
    this.items = items;
    this.views.clear();
    const groups = new Map<string, View[]>();
    for (const placed of project.items) {
      const item = items.get(placed.item);
      if (!item) continue;
      const view: View = { placed, item, key: `${item.id} ${JSON.stringify(placed.props ?? {})}`, base: 0, matrix: new THREE.Matrix4() };
      this.views.set(placed.uid, view);
      const group = groups.get(view.key);
      if (group) group.push(view);
      else groups.set(view.key, [view]);
    }
    for (const [key, kind] of this.kinds) {
      if (groups.has(key)) continue;
      this.drop(kind);
      this.kinds.delete(key);
    }
    for (const [key, group] of groups) {
      let kind = this.kinds.get(key);
      if (!kind) this.kinds.set(key, (kind = { body: makeBody(group[0]!.item, group[0]!.placed.props, this.materials), meshes: [], uids: [], lights: lightsOf(group[0]!) }));
      if (kind.uids.length !== group.length) this.populate(kind, group.length);
      kind.uids = group.map((v) => v.placed.uid);
      group.forEach((view, i) => {
        this.seat(view);
        for (const mesh of kind.meshes) mesh.setMatrixAt(i, view.matrix);
      });
      for (const mesh of kind.meshes) {
        mesh.instanceMatrix.needsUpdate = true;
        mesh.boundingSphere = null;
        mesh.boundingBox = null;
      }
    }
    this.furnish();
    this.drawWires();
    this.drawLive();
    this.drawMarks();
    this.light();
    if (first) this.fit();
    this.invalidate();
  }

  /** Pieces that turn, displays and digits belong to one item each. */
  private furnish(): void {
    for (const [uid, extra] of this.extras) {
      if (this.views.get(uid)?.key === extra.key) continue;
      extra.dispose();
      this.extras.delete(uid);
    }
    for (const { placed, item, key, matrix } of this.views.values()) {
      let extra = this.extras.get(placed.uid);
      if (!extra) {
        if (!Extra.needed(item, placed.props)) continue;
        this.extras.set(placed.uid, (extra = new Extra(key, placed, item, this.materials)));
        this.scene.add(extra.group);
      }
      extra.group.matrix.copy(matrix);
      extra.group.matrixWorldNeedsUpdate = true;
    }
  }

  private populate(kind: Kind, count: number): void {
    for (const mesh of kind.meshes) {
      this.bodies.remove(mesh);
      mesh.dispose();
    }
    kind.meshes = kind.body.parts.map(({ geometry, material }) => {
      const mesh = new THREE.InstancedMesh(geometry, material, count);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.bodies.add(mesh);
      return mesh;
    });
  }

  private drop(kind: Kind): void {
    for (const mesh of kind.meshes) {
      this.bodies.remove(mesh);
      mesh.dispose();
    }
    kind.body.dispose();
  }

  setLive(source: PinSource | null): void {
    this.stopLive?.();
    this.live = source;
    this.stopLive = source?.subscribe(() => this.drawLive()) ?? null;
    this.drawLive();
  }

  pick(target: Target | null): void {
    if (sameTarget(target, this.picked)) return;
    this.picked = target;
    this.drawMarks();
  }

  /** Middle and size of everything on the table. */
  private extent(): { middle: THREE.Vector3; radius: number } | undefined {
    const boxes = [...this.views.values()].map((v) => deskBox(v.placed, v.item));
    if (!boxes.length) return undefined;
    const x0 = Math.min(...boxes.map((b) => b[0]));
    const y0 = Math.min(...boxes.map((b) => b[1]));
    const x1 = Math.max(...boxes.map((b) => b[0] + b[2]));
    const y1 = Math.max(...boxes.map((b) => b[1] + b[3]));
    return { middle: new THREE.Vector3((x0 + x1) / 2, 4, (y0 + y1) / 2), radius: Math.max(24, Math.hypot(x1 - x0, y1 - y0) / 2) };
  }

  /** Brings everything into view. */
  fit(): void {
    const extent = this.extent();
    if (!extent) return;
    const { middle, radius } = extent;
    const half = Math.atan(Math.tan((this.camera.fov * Math.PI) / 360) * Math.min(1, this.camera.aspect));
    const far = (radius / Math.sin(half)) * 0.92;
    this.controls.target.copy(middle);
    this.camera.position.copy(middle).add(new THREE.Vector3(0.18, 0.82, 0.72).normalize().multiplyScalar(far));
    this.controls.update();
    this.invalidate();
  }

  /** Puts the table under everything and lets the shadows cover all of it. */
  private light(): void {
    this.renderer.shadowMap.needsUpdate = true;
    const extent = this.extent();
    if (!extent) return;
    const { middle, radius } = extent;
    this.table.position.set(middle.x, 0, middle.z);
    this.table.scale.set(radius / 160, 1, radius / 160);
    this.sun.target.position.copy(middle);
    this.sun.position.copy(middle).add(new THREE.Vector3(-0.55, 1.2, -0.35).multiplyScalar(radius * 2.2));
    const c = this.sun.shadow.camera;
    c.left = c.bottom = -radius * 1.25;
    c.right = c.top = radius * 1.25;
    c.near = 1;
    c.far = radius * 6;
    c.updateProjectionMatrix();
  }

  zoomBy(factor: number): void {
    const { target } = this.controls;
    this.camera.position.sub(target).divideScalar(factor).add(target);
    this.controls.update();
    this.invalidate();
  }

  renderNow(): void {
    this.renderer.render(this.scene, this.camera);
  }

  /** Puts an item on the table, on its own pins, or into a breadboard. */
  private seat(view: View): void {
    const { placed, item } = view;
    let base = 0;
    const onPins = item.pcb && standing(item) === 2.5;
    if (item.category !== 'breadboard') {
      const board = this.breadboards().find((o) => pluggedHoles(placed, item, o.placed, o.item).length);
      if (board) base = itemHeight(board.item);
      else if (onPins) base = FREE_PIN_HEIGHT;
    }
    view.base = base;
    // Items turn around their middle.
    const [w, h] = item.size;
    view.matrix
      .makeTranslation(placed.at[0] + w / 2, base, placed.at[1] + h / 2)
      .multiply(new THREE.Matrix4().makeRotationY((-placed.rot * Math.PI) / 180))
      .multiply(new THREE.Matrix4().makeTranslation(-w / 2, 0, -h / 2));
  }

  private breadboards(): View[] {
    return [...this.views.values()].filter((v) => v.item.category === 'breadboard');
  }

  private spot([uid, pin]: End): { at: THREE.Vector3; out: number | undefined } | undefined {
    const view = this.views.get(uid);
    const p = view?.item.pins.find((x) => x.id === pin);
    if (!view || !p) return undefined;
    const [x, y] = toDesk(view.placed, view.item, p.at);
    return { at: new THREE.Vector3(x, view.base + pinTop(view.item, p.style), y), out: pinDirection(view.placed, p) };
  }

  /** Wires of one colour are one body, plugs are another. */
  private drawWires(): void {
    this.clear(this.wires);
    const tubes = new Map<string, { geometry: THREE.BufferGeometry[]; ids: string[] }>();
    const plugs: { id: string; at: THREE.Vector3 }[] = [];
    for (const wire of this.project.wires) {
      const [a, b] = [this.spot(wire.from), this.spot(wire.to)];
      if (!a || !b) continue;
      const flat = wirePoints([a.at.x, a.at.z], [b.at.x, b.at.z], a.out, b.out);
      const rise = Math.min(26, 7 + a.at.distanceTo(b.at) * 0.16);
      const points = flat.filter((_, i) => i % 3 === 0).map(([x, y], i, all) => {
        const t = i / (all.length - 1);
        return new THREE.Vector3(x, a.at.y + (b.at.y - a.at.y) * t + Math.sin(Math.PI * t) ** 0.7 * rise, y);
      });
      let group = tubes.get(wire.color);
      if (!group) tubes.set(wire.color, (group = { geometry: [], ids: [] }));
      group.geometry.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), TUBE[0], 0.62, TUBE[1]));
      group.ids.push(wire.id);
      plugs.push({ id: wire.id, at: a.at }, { id: wire.id, at: b.at });
    }
    for (const [color, { geometry, ids }] of tubes) {
      const mesh = new THREE.Mesh(mergeGeometries(geometry), new THREE.MeshStandardMaterial({ color: WIRE_TONES[color as keyof typeof WIRE_TONES] ?? WIRE_TONES.green!, roughness: 0.5 }));
      for (const g of geometry) g.dispose();
      mesh.userData.ids = ids;
      this.wires.add(mesh);
    }
    if (plugs.length) {
      const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(2.2, 6, 2.2), new THREE.MeshStandardMaterial({ color: '#181c1f', roughness: 0.6 }), plugs.length);
      plugs.forEach(({ at }, i) => mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(at.x, at.y + 2.6, at.z)));
      mesh.userData.ids = plugs.map((p) => p.id);
      this.wires.add(mesh);
    }
    for (const child of this.wires.children) child.castShadow = true;
    this.invalidate();
  }

  private drawLive(): void {
    const { live, glow } = this;
    // An arm that moves takes its shadow along.
    for (const extra of this.extras.values()) if (extra.show(live)) this.renderer.shadowMap.needsUpdate = true;
    glow.begin();
    for (const { placed, item, key, base } of live ? this.views.values() : []) {
      const shine = (at: Point, height: number, size: number, color: string, alpha: number) => {
        const [x, y] = toDesk(placed, item, at);
        glow.add(x, base + height, y, size, color, alpha);
      };
      // Lit holes would only wash out the white board; the parts in them show the same.
      if (item.category === 'breadboard') continue;
      for (const pin of item.pins) if (live!.read(placed.uid, pin.id)?.on && pin.kind !== 'rail' && pin.kind !== 'supply') shine(pin.at, pinTop(item, pin.style) + 0.6, 6, '#2fd86f', 0.9);
      const top = itemHeight(item, placed.props);
      for (const grip of itemGrips(item, placed.props)) if (grip.does === 'press' && live!.read(placed.uid, `closed:${grip.pin ?? grip.contact}`)?.on) shine(grip.at, top + 0.8, Math.max(6, Math.min(...grip.size) * 1.6), '#ffb23e', 0.8);
      const sound = item.category === 'sound' ? live!.read(placed.uid, 'sound') : undefined;
      if (sound?.on) shine([item.size[0] / 2, item.size[1] / 2], top + 1.5, Math.min(...item.size) * (1.6 + 0.8 * ((performance.now() / 600) % 1)), '#5cc8ff', 0.25 + 0.45 * (sound.level ?? 1));
      for (const { light, height } of this.kinds.get(key)?.lights ?? []) {
        const pin = light.signal?.slice(light.signal.indexOf(':') + 1);
        const { on, level = 1, color } = live!.read(placed.uid, pin ?? '') ?? {};
        if (light.signal?.startsWith('pin-low:') ? on !== false : !on) continue;
        const tone = color === undefined ? light.color : `#${color.toString(16).padStart(6, '0')}`;
        // The bar of a digit lights up as a body of its own and only glimmers around it.
        if (light.to) shine([(light.at[0] + light.to[0]) / 2, (light.at[1] + light.to[1]) / 2], height, light.r * 9, tone, 0.3 * level);
        else shine(light.at, height, light.r * 7 * (0.7 + 0.3 * level), tone, 0.25 + 0.75 * level);
      }
    }
    glow.end();
    this.invalidate();
  }

  private drawMarks(): void {
    this.clear(this.marks);
    const t = this.picked;
    const color = new THREE.MeshBasicMaterial({ color: '#35b8ee' });
    if (t?.type === 'pin') {
      const spot = this.spot([t.uid, t.pin]);
      if (spot) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(1.7, 0.18, 10, 40), color);
        ring.rotation.x = Math.PI / 2;
        ring.position.copy(spot.at).y += 0.3;
        this.marks.add(ring);
      }
      return this.invalidate();
    }
    for (const uid of uidsOf(t)) {
      const view = this.views.get(uid);
      if (!view) continue;
      const hit = t?.type === 'symbol' ? hitBoxes(view.item, view.placed.props).find((b) => b.id === t.id)?.box : undefined;
      const [x, y, w, h] = hit ?? [0, 0, ...view.item.size];
      const top = view.base + (hit && t?.type === 'symbol' ? itemHeight(view.item, view.placed.props, t.id) + 0.4 : 0.3);
      const foot = view.base + (view.item.pcb ? standing(view.item) + PCB_THICKNESS : 0) + 0.2;
      // Something tall gets a cage around it, everything else a flat frame.
      const heights = hit && top - foot > 3 ? [foot, top] : [top];
      const grow = hit ? 0.5 : 1.6;
      const corners = ([[x - grow, y - grow], [x + w + grow, y - grow], [x + w + grow, y + h + grow], [x - grow, y + h + grow]] as Point[]).map((c) => toDesk(view.placed, view.item, c));
      const thick = hit ? 0.22 : 0.3;
      corners.forEach(([ax, ay], i) => {
        const [bx, by] = corners[(i + 1) % 4]!;
        const length = Math.hypot(bx - ax, by - ay);
        for (const height of heights) {
          const bar = new THREE.Mesh(new THREE.BoxGeometry(length + thick, thick, thick), color);
          bar.position.set((ax + bx) / 2, height, (ay + by) / 2);
          bar.rotation.y = -Math.atan2(by - ay, bx - ax);
          this.marks.add(bar);
        }
        if (heights.length < 2) return;
        const post = new THREE.Mesh(new THREE.BoxGeometry(thick, top - foot, thick), color);
        post.position.set(ax, (top + foot) / 2, ay);
        this.marks.add(post);
      });
    }
    this.invalidate();
  }

  private rayAt(clientX: number, clientY: number): THREE.Raycaster {
    const box = this.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((clientX - box.left) / box.width) * 2 - 1, 1 - ((clientY - box.top) / box.height) * 2), this.camera);
    return ray;
  }

  /** The first thing on the way from the eye. */
  private hitAt(ray: THREE.Raycaster): { hit: THREE.Intersection; view: View | undefined } | undefined {
    const [hit] = ray.intersectObjects([this.bodies, this.wires, ...[...this.extras.values()].map((e) => e.group)], true);
    if (!hit) return undefined;
    const extra = [...this.extras].find(([, e]) => e.group === hit.object.parent || e.group === hit.object.parent?.parent);
    const kind = [...this.kinds.values()].find((k) => k.meshes.includes(hit.object as THREE.InstancedMesh));
    return { hit, view: this.views.get(extra?.[0] ?? kind?.uids[hit.instanceId ?? -1] ?? '') };
  }

  /** Starts to hold what a hand can hold at this place. */
  private takeHold(e: PointerEvent): boolean {
    if (!this.live || !this.onHold) return false;
    const found = this.hitAt(this.rayAt(e.clientX, e.clientY));
    if (!found?.view) return false;
    const { placed, item } = found.view;
    const { x, y, z } = found.hit.point;
    const grip = gripAt(itemGrips(item, placed.props), toItem(placed, item, [x, z]), 1);
    if (!grip) return false;
    // The hand moves on the height at which it took hold.
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -y);
    const held = this.onHold(placed.uid, grip, toItem(placed, item, [x, z]), e.shiftKey);
    this.hand = {
      pointer: e.pointerId,
      up: () => held.up(),
      move: (to) => {
        const at = this.rayAt(to.clientX, to.clientY).ray.intersectPlane(plane, new THREE.Vector3());
        if (at) held.move(toItem(placed, item, [at.x, at.z]));
      },
    };
    return true;
  }

  private letGo(): void {
    const { hand } = this;
    this.hand = undefined;
    hand?.up();
  }

  private targetAt(clientX: number, clientY: number): Target | null {
    const found = this.hitAt(this.rayAt(clientX, clientY));
    if (!found) return null;
    const { hit, view } = found;
    const ids = hit.object.userData.ids as string[] | undefined;
    if (ids) return { type: 'wire', id: ids[hit.instanceId ?? Math.floor(hit.faceIndex! / (TUBE[0] * TUBE[1] * 2))]! };
    if (!view) return null;
    const [u, v] = toItem(view.placed, view.item, [hit.point.x, hit.point.z]);
    const pin = view.item.pins.map((p) => ({ p, d: Math.hypot(p.at[0] - u, p.at[1] - v) })).sort((a, b) => a.d - b.d)[0];
    if (pin && pin.d < 1.25) return { type: 'pin', uid: view.placed.uid, pin: pin.p.id };
    const symbol = hitBoxes(view.item, view.placed.props).find(({ box: [x, y, w, h] }) => u >= x && v >= y && u <= x + w && v <= y + h);
    return symbol ? { type: 'symbol', uid: view.placed.uid, id: symbol.id } : { type: 'item', uid: view.placed.uid };
  }

  private clear(group: THREE.Group): void {
    for (const child of [...group.children]) {
      group.remove(child);
      const mesh = child as THREE.Mesh;
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      if (mesh instanceof THREE.InstancedMesh) mesh.dispose();
    }
  }

  /** The window can move to a screen with other pixels while its size stays the same. */
  private watchDensity(): void {
    const { signal } = this.end;
    const changed = () => {
      this.resize();
      this.watchDensity();
    };
    matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener('change', changed, { signal, once: true });
  }

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.glow.setScale((this.renderer.domElement.height / 2) * this.camera.projectionMatrix.elements[5]!);
    this.invalidate();
  }

  private invalidate(): void {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      // With damping the camera keeps moving a little; "change" asks for the next picture.
      this.controls.update();
      this.renderNow();
    });
  }
}

/** Soft light in the middle that fades into the page. */
const TABLE = {
  dark: ['rgba(62,92,104,.55)', 'rgba(44,68,78,.38)', 'rgba(28,44,51,.14)', 'rgba(20,34,41,0)'],
  light: ['rgba(255,255,255,.95)', 'rgba(255,255,255,.7)', 'rgba(255,255,255,.25)', 'rgba(255,255,255,0)'],
} as const;

function tableTexture(look: Look): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(256, 256, 0, 256, 256, 256);
  TABLE[look].forEach((c, i) => g.addColorStop([0, 0.3, 0.65, 1][i]!, c));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 512);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

import { hitBoxes, PCB_THICKNESS, type Point } from '@coff/catalog';
import { cableAt, sameTarget, uidsOf, WIRE_TONES, type DeskEvents, type Look, type Target } from '@coff/canvas';
import { cableId, cablesOf, deskBox, gripAt, itemGrips, pinDirection, pluggedHoles, toDesk, toItem, waysOf, type Cable, type End, type Items, type PinSource, type Project } from '@coff/project';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { itemHeight, pinTop, standing } from './body.ts';
import { Cast, type Role } from './cast.ts';
import { Stage } from './stage.ts';
import { hanging, lying } from './wire-ways.ts';

interface View extends Role {
  /** Height of the surface the item stands on. */
  base: number;
}

/** Parts of the tube of a wire: along it and around it. */
const TUBE = [40, 8] as const;
const FREE_PIN_HEIGHT = 6;

/** The same project as on the desk, as bodies in space. */
export class World extends Stage {
  private readonly cast = new Cast(this.materials);
  private readonly views = new Map<string, View>();
  /** The cables of the boards, each with the computer or the charger at its other end. */
  private cables: Cable[] = [];
  private pulled = '';
  private readonly wires = new THREE.Group();
  private readonly marks = new THREE.Group();
  private readonly table = new THREE.Group();
  private readonly pool = new THREE.Mesh(new THREE.CircleGeometry(900, 64), new THREE.MeshBasicMaterial({ map: tableTexture('dark'), transparent: true, depthWrite: false, toneMapped: false }));
  private readonly shade = new THREE.Mesh(new THREE.PlaneGeometry(1800, 1800), new THREE.ShadowMaterial({ opacity: 0.5 }));
  private readonly onPick: (target: Target | null) => void;
  private readonly onHold: DeskEvents['hold'];
  private project: Project = { format: 1, name: '', items: [], wires: [] };
  private items: Items = new Map();
  private live: PinSource | null = null;
  private hand: { pointer: number; move: (e: PointerEvent) => void; up: () => void } | undefined;
  private stopLive: (() => void) | null = null;
  private picked: Target | null = null;

  constructor(host: HTMLElement, onPick: (target: Target | null) => void, onHold?: DeskEvents['hold']) {
    super(host, true);
    this.onPick = onPick;
    this.onHold = onHold;
    const { renderer, scene } = this;
    scene.add(this.cast.group, this.wires, this.marks);

    // The table is a pool of light on the background of the page and catches the shadows.
    const { pool, shade } = this;
    shade.receiveShadow = true;
    shade.position.y = 0.02;
    for (const m of [pool, shade]) m.rotation.x = -Math.PI / 2;
    this.table.add(pool, shade);
    scene.add(this.table);

    this.controls.minDistance = 25;
    this.controls.maxDistance = 1500;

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
    this.open();
  }

  /** The page behind the scene is dark or light. */
  override setLook(look: Look): void {
    this.pool.material.map?.dispose();
    this.pool.material.map = tableTexture(look);
    this.shade.material.opacity = look === 'dark' ? 0.5 : 0.26;
    // Added light cannot be seen on white.
    this.cast.glow.setBright(look !== 'dark');
    super.setLook(look);
  }

  override destroy(): void {
    this.letGo();
    this.stopLive?.();
    this.cast.dispose();
    this.clear(this.wires);
    this.clear(this.marks);
    super.destroy();
  }

  /** `cables`: also what the boards have their power from. `pulled`: boards whose plug is out, with commas between them. */
  show(project: Project, items: Items, cables = false, pulled = ''): void {
    if (project === this.project && items === this.items && pulled === this.pulled) return;
    this.pulled = pulled;
    const first = !this.views.size;
    this.project = project;
    this.items = items;
    this.views.clear();
    for (const placed of project.items) {
      const item = items.get(placed.item);
      if (item) this.views.set(placed.uid, { placed, item, base: 0, matrix: new THREE.Matrix4() });
    }
    for (const view of this.views.values()) this.seat(view);
    this.cables = cables ? cablesOf(project, items, (placed, item) => this.views.get(placed.uid)!.base + (item.pcb ? standing(item) + PCB_THICKNESS : 0), pulled) : [];
    const cords = this.cables.map(({ placed, item }): Role => ({ placed, item, matrix: new THREE.Matrix4().makeTranslation(placed.at[0], 0, placed.at[1]) }));
    this.cast.show([...this.views.values(), ...cords]);
    this.drawWires();
    this.drawLive();
    this.drawMarks();
    this.light();
    if (first) this.fit();
    this.invalidate();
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

  /** A mark in another colour on what a sentence speaks about. */
  flash(targets: readonly Target[]): void {
    if (targets === this.flashed) return;
    this.flashed = targets;
    this.drawMarks();
  }
  private flashed: readonly Target[] = [];

  /** Middle and size of everything on the table. */
  private extent(): { middle: THREE.Vector3; radius: number } | undefined {
    const boxes = [...[...this.views.values()].map((v) => deskBox(v.placed, v.item)), ...this.cables.map((c) => c.source)];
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
    this.frameBall(extent.middle, extent.radius * 0.92, new THREE.Vector3(0.18, 0.82, 0.72));
  }

  /** Puts the table under everything and lets the shadows cover all of it. */
  private light(): void {
    const extent = this.extent();
    if (!extent) return void (this.renderer.shadowMap.needsUpdate = true);
    const { middle, radius } = extent;
    this.table.position.set(middle.x, 0, middle.z);
    this.table.scale.set(radius / 160, 1, radius / 160);
    this.shine(middle, radius);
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
    const ways = waysOf(this.project, this.items);
    for (const wire of this.project.wires) {
      const [a, b] = [this.spot(wire.from), this.spot(wire.to)];
      if (!a || !b) continue;
      const way = ways.get(wire.id);
      const points = way ? lying(way, a.at.y, b.at.y) : hanging(a, b);
      let group = tubes.get(wire.color);
      if (!group) tubes.set(wire.color, (group = { geometry: [], ids: [] }));
      group.geometry.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), way ? points.length * 3 : TUBE[0], 0.62, TUBE[1]));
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
    // An arm that moves takes its shadow along.
    if (this.cast.live(this.live)) this.renderer.shadowMap.needsUpdate = true;
    this.invalidate();
  }

  private drawMarks(): void {
    this.clear(this.marks);
    if (this.picked) this.mark(this.picked, '#35b8ee');
    for (const t of this.flashed) this.mark(t, '#ffc531');
    this.invalidate();
  }

  private mark(t: Target, paint: string): void {
    const color = new THREE.MeshBasicMaterial({ color: paint });
    if (t.type === 'pin') {
      const spot = this.spot([t.uid, t.pin]);
      if (spot) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(1.7, 0.18, 10, 40), color);
        ring.rotation.x = Math.PI / 2;
        ring.position.copy(spot.at).y += 0.3;
        this.marks.add(ring);
      }
      return;
    }
    const cable = t.type === 'feed' && this.cables.find((c) => c.board === t.uid);
    if (cable) {
      const [x, y, w, h] = cable.source;
      const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 3.4, 0.5, h + 3.4), color);
      frame.position.set(x + w / 2, 0.3, y + h / 2);
      this.marks.add(frame);
    }
    for (const uid of uidsOf(t)) {
      const view = this.views.get(uid);
      if (!view) continue;
      const hit = t.type === 'symbol' ? hitBoxes(view.item, view.placed.props).find((b) => b.id === t.id)?.box : undefined;
      const [x, y, w, h] = hit ?? [0, 0, ...view.item.size];
      const top = view.base + (hit && t.type === 'symbol' ? itemHeight(view.item, view.placed.props, t.id) + 0.4 : 0.3);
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
  }

  /** The first thing on the way from the eye. */
  private hitAt(ray: THREE.Raycaster): { hit: THREE.Intersection; view: View | undefined; cable?: Cable | undefined } | undefined {
    const [hit] = ray.intersectObjects([this.cast.group, this.wires], true);
    if (!hit) return undefined;
    const uid = this.cast.roleAt(hit)?.placed.uid ?? '';
    return { hit, view: this.views.get(uid), cable: this.cables.find((c) => cableId(c.board) === uid) };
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
    const held = this.onHold(placed.uid, grip, toItem(placed, item, [x, z]), e.shiftKey, e.pointerType === 'touch');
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
    if (found.cable && cableAt(found.cable, [hit.point.x, hit.point.z], 3)) return { type: 'feed', uid: found.cable.board };
    if (!view) return null;
    const [u, v] = toItem(view.placed, view.item, [hit.point.x, hit.point.z]);
    const pin = view.item.pins.map((p) => ({ p, d: Math.hypot(p.at[0] - u, p.at[1] - v) })).sort((a, b) => a.d - b.d)[0];
    if (pin && pin.d < 1.25) return { type: 'pin', uid: view.placed.uid, pin: pin.p.id };
    const symbol = hitBoxes(view.item, view.placed.props).find(({ box: [x, y, w, h] }) => u >= x && v >= y && u <= x + w && v <= y + h);
    return symbol ? { type: 'symbol', uid: view.placed.uid, id: symbol.id } : { type: 'item', uid: view.placed.uid };
  }

  protected override resize(): void {
    super.resize();
    this.cast.glow.setScale((this.renderer.domElement.height / 2) * this.camera.projectionMatrix.elements[5]!);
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

import type { Look } from '@coff/canvas';
import type { Item, Point } from '@coff/catalog';
import type { Items, PinSource, Project } from '@coff/project';
import { fenceOf, PLATES, radians, Turret, type Eye, type Fit, type Life, type Place, type Robot } from '@coff/robot';
import * as THREE from 'three';
import type { Eyesight, Floor, FloorEvents, Taken } from './floor.ts';
import { FRAMES } from './frames.ts';
import { canvasPlane, finenessOf, lay, LOOKS, paintFloor } from './ground.ts';
import { Lawn } from './lawn.ts';
import { seatAll } from './seats.ts';
import type { Frame } from './workshop.ts';
import { drawYard } from './yard.ts';

/** What the page needs of a floor, whether a graphics card draws it or not. */
export type Ground = Pick<Floor, 'show' | 'setLife' | 'setLook' | 'setSight' | 'setInking' | 'setApart' | 'setCables' | 'setSaving' | 'light' | 'zoomBy' | 'fit' | 'renderNow' | 'canvas' | 'destroy'>;

const ACCENT = '#35b8ee';
const INKS = { pen: '#d9382c', plotter: '#1c3f94' } as const;
const RAYS = 15;
/** Pixels that a pointer may tremble during a click. */
const STILL = 5;
/** Seconds after which a thing that fell off a table is gone. */
const GONE = 0.45;
/** Directions in which the outermost corners of a piece are looked for. */
const WAYS = [-1, 0, 1].flatMap((x) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].filter((z) => x || y || z).map((z) => new THREE.Vector3(x, y, z).normalize())));
/** What a part looks like from above, by its kind. */
const PARTS: Partial<Record<Item['kind'] | Item['category'], string>> = { board: '#1f6f8b', breadboard: '#efece2', motor: '#c9a23a' };

/** A piece of a robot: its outermost corners and its colour. */
interface Piece {
  node: THREE.Object3D;
  corners: readonly THREE.Vector3[];
  color: string;
  uid?: string;
}

/** The same floor and the same run for a computer without 3D graphics: seen from above, on a flat canvas. */
export class FlatFloor implements Ground {
  readonly canvas = document.createElement('canvas');
  private readonly host: HTMLElement;
  private readonly events: FloorEvents;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly end = new AbortController();
  private readonly paint = canvasPlane();
  private readonly lawn = new Lawn();
  private readonly path = document.createElement('canvas');
  /** Millimetres of the trail for a dot of its picture. */
  private dot = 2;
  private seen = { marks: -1, count: 0 };
  private readonly robot = new THREE.Group();
  private readonly lean = new THREE.Group();
  private readonly head = new THREE.Group();
  private frame: Frame | undefined;
  private pieces: Piece[] = [];
  private project: Project | undefined;
  private fit_: Fit | undefined;
  private place: Place | undefined;
  private life: Life | null = null;
  private source: PinSource | null = null;
  private stop: (() => void) | undefined;
  private picked: Taken | null = null;
  private sight: Eyesight = 'top';
  private inking = false;
  /** The place on the floor in the middle of the canvas, and pixels for a millimetre. */
  private middle: [number, number] = [0, 0];
  private scale = 0.3;
  private waiting = 0;
  private hold: { taken?: Taken; off: Point; from: Point; moved: boolean } | undefined;
  private stroke: Point[] | undefined;

  constructor(host: HTMLElement, events: FloorEvents) {
    [this.host, this.events] = [host, events];
    this.ctx = this.canvas.getContext('2d')!;
    this.canvas.style.cssText = 'display:block;touch-action:none;outline:none';
    host.append(this.canvas);
    this.robot.add(this.lean);
    this.lean.add(this.head);
    const size = new ResizeObserver(() => this.resize());
    size.observe(host);
    this.end.signal.addEventListener('abort', () => size.disconnect());
    this.listen();
    this.resize();
  }

  destroy(): void {
    this.end.abort();
    this.stop?.();
    cancelAnimationFrame(this.waiting);
    this.frame?.shop.dispose();
    this.lawn.dispose();
    this.canvas.remove();
  }

  setInking(on: boolean): void {
    this.inking = on;
    this.canvas.style.cursor = on ? 'crosshair' : '';
  }
  // From above there is nothing to take apart or to light, there are no cables, and nothing to save.
  setLook(_look: Look): void {}
  setApart(): void {}
  setCables(): void {}
  light(): void {}
  setSaving(): void {}

  setSight(sight: Eyesight): void {
    this.sight = sight;
    this.fit();
  }

  setLife(life: Life, source: PinSource | null): void {
    this.life = life;
    if (source !== this.source) {
      this.stop?.();
      this.source = source;
      this.stop = source?.subscribe(() => this.invalidate());
    }
    this.invalidate();
  }

  show(project: Project, items: Items, fit: Fit, place: Place, picked: Taken | null): void {
    const other = place.id !== this.place?.id;
    if (place !== this.place || fit.body !== this.fit_?.body) {
      const fine = finenessOf(place);
      lay(this.paint, place, () => 0, fine, 0);
      paintFloor(this.paint, place, fit.body, fine);
      this.dot = fit.body === 'plotter' ? 0.25 : 2;
      [this.path.width, this.path.height] = [Math.round(place.size[0] / this.dot), Math.round(place.size[1] / this.dot)];
      this.seen = { marks: -1, count: 0 };
    }
    if (fit !== this.fit_ || project.items !== this.project?.items) this.assemble(project, items, fit);
    [this.project, this.fit_, this.place, this.picked] = [project, fit, place, picked];
    if (other) this.fit();
    this.invalidate();
  }

  /** Brings the floor, or the robot, into view. */
  fit(): void {
    if (!this.place) return;
    const [w, h] = this.place.size;
    const { clientWidth: across, clientHeight: down } = this.host;
    if (this.sight === 'follow' && this.life) {
      this.scale = Math.min(across, down) / 620;
      this.middle = [this.life.robot.pose.x, this.life.robot.pose.y];
    } else {
      this.scale = Math.min(across / (w + 90), down / (h + 90));
      this.middle = [w / 2, h / 2];
    }
    this.invalidate();
  }

  zoomBy(factor: number): void {
    this.scale = Math.max(0.02, Math.min(8, this.scale * factor));
    this.invalidate();
  }

  // The robot

  private assemble(project: Project, items: Items, fit: Fit): void {
    this.frame?.shop.dispose();
    const item = (uid: string): Item | undefined => items.get(project.items.find((p) => p.uid === uid)?.item ?? '');
    this.frame = FRAMES[fit.body](fit, item);
    this.lean.add(this.frame.shop.node);
    this.head.clear();
    this.pieces = [];
    const box = (node: THREE.Object3D, [w, h, d]: readonly [number, number, number], at: THREE.Vector3, color: string, uid?: string) =>
      this.pieces.push({ node, corners: [0, 1].flatMap((x) => [0, 1].flatMap((y) => [0, 1].map((z) => new THREE.Vector3((x - 0.5) * w, (y - 0.5) * h, (z - 0.5) * d).add(at)))), color, ...(uid !== undefined && { uid }) });
    const { front, back, wide, aside = 0 } = PLATES[fit.body];
    const seating = seatAll(project, items, fit);
    for (const y of seating.plates) box(this.lean, [front - back, 3, wide], new THREE.Vector3((front + back) / 2, y, -aside), '#2f86a6');
    if (seating.head) this.head.position.set(...seating.head);
    for (const [roles, seat] of [[[...seating.rows.flat(), ...seating.body], this.lean], [[...seating.heads, ...seating.tips], this.head]] as const)
      for (const { placed, item, matrix } of roles) {
        const node = new THREE.Group();
        node.applyMatrix4(matrix);
        seat.add(node);
        box(node, [item.size[0], 2, item.size[1]], new THREE.Vector3(item.size[0] / 2, 4, item.size[1] / 2), PARTS[item.category] ?? PARTS[item.kind] ?? '#3a4248', placed.uid);
      }
    this.frame.shop.node.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const spots = (o.geometry as THREE.BufferGeometry).getAttribute('position');
      if (!spots?.count) return;
      const look = (Array.isArray(o.material) ? o.material[0] : o.material) as THREE.MeshStandardMaterial;
      let uid: string | undefined;
      for (let up: THREE.Object3D | null = o; up && uid === undefined; up = up.parent) if (typeof up.userData.uid === 'string') uid = up.userData.uid;
      this.pieces.push({ node: o, corners: outermost(spots), color: `#${look.color.getHexString()}`, ...(uid !== undefined && { uid }) });
    });
  }

  /** Every piece of the robot as seen from above, the lowest first. */
  private shapes(robot: Robot): { ring: Point[]; high: number; color: string; uid?: string }[] {
    const { x, y, a } = robot.pose;
    const { up: sky, z, high, off } = robot;
    this.robot.position.set(x + off * Math.cos(a), z + high, -y - off * Math.sin(a));
    this.robot.rotation.y = a;
    this.lean.quaternion.setFromUnitVectors(new THREE.Vector3(sky[0], sky[2], -sky[1]), new THREE.Vector3(0, 1, 0));
    this.frame?.show(robot);
    if (robot instanceof Turret) this.head.rotation.y = robot.yaw;
    else if (this.fit_?.neck) this.head.rotation.y = radians(this.life!.bearing(this.fit_.neck) - 90);
    this.robot.updateMatrixWorld(true);
    const at = new THREE.Vector3();
    return this.pieces
      .filter(({ node }) => node.visible)
      .map(({ node, corners, color, uid }) => {
        let most = -Infinity;
        const spots = corners.map((c): Point => {
          at.copy(c).applyMatrix4(node.matrixWorld);
          most = Math.max(most, at.y);
          return [at.x, -at.z];
        });
        return { ring: ringOf(spots), high: most, color, ...(uid !== undefined && { uid }) };
      })
      .sort((p, q) => p.high - q.high);
  }

  // The drawing

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    const sharp = Math.min(2, window.devicePixelRatio || 1);
    [this.canvas.width, this.canvas.height] = [Math.round(w * sharp), Math.round(h * sharp)];
    [this.canvas.style.width, this.canvas.style.height] = [`${w}px`, `${h}px`];
    this.fit();
    this.invalidate();
  }

  private invalidate(): void {
    this.waiting ||= requestAnimationFrame(() => {
      this.waiting = 0;
      this.renderNow();
    });
  }

  renderNow(): void {
    const { ctx, canvas, place, life } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!place || !life || life.robot.fit.body !== this.fit_?.body) return;
    const { robot } = life;
    if (this.sight === 'follow') this.middle = [robot.pose.x, robot.pose.y];
    const s = (this.scale * canvas.width) / Math.max(1, this.host.clientWidth);
    // Millimetres, with y away from the viewer.
    ctx.setTransform(s, 0, 0, -s, canvas.width / 2 - this.middle[0] * s, canvas.height / 2 + this.middle[1] * s);
    const [w, h] = place.size;
    const picture = (what: HTMLCanvasElement) => {
      ctx.save();
      ctx.scale(1, -1);
      ctx.drawImage(what, 0, -h, w, h);
      ctx.restore();
    };
    picture(this.paint.canvas);
    if (robot.cover) {
      this.lawn.show(robot.cover, place);
      picture(this.lawn.plane.canvas);
    }
    this.drawPath(robot);
    picture(this.path);
    ctx.lineJoin = 'round';
    const thin = 1.5 / s;
    const fill = (ring: readonly Point[], color: string, edge = 'rgba(0,0,0,.35)') => {
      ctx.beginPath();
      ring.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = edge;
      ctx.lineWidth = thin;
      ctx.stroke();
    };
    const disc = (x: number, y: number, r: number, color: string) => {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,.35)';
      ctx.lineWidth = thin;
      ctx.stroke();
    };
    if (!place.open) for (const { at, size } of fenceOf(place)) fill(square(at, size, 0), LOOKS.wall);
    for (const { at, size, turned, look } of place.walls) fill(square(at, size, radians(turned ?? 0)), LOOKS[look]);
    drawYard(place, (at, size, angle, color) => fill(square(at, size, angle), color));
    place.lamps.forEach(({ at: [x, y], flame }, i) => {
      const on = !robot.dark.has(i);
      if (on) {
        const shine = ctx.createRadialGradient(x, y, 0, x, y, flame ? 130 : 260);
        shine.addColorStop(0, 'rgba(255,214,120,.55)');
        shine.addColorStop(1, 'rgba(255,214,120,0)');
        ctx.fillStyle = shine;
        ctx.fillRect(x - 260, y - 260, 520, 520);
      }
      disc(x, y, flame ? 18 : 30, on ? '#ffe2a0' : '#8d8f90');
    });
    for (const { cube, x, y, a } of robot.cubes) fill(square([x, y], [cube.size, cube.size], a), LOOKS[cube.look]);
    for (const { free, x, y, a, fell = 0 } of robot.heap?.things ?? []) {
      if (fell > GONE) continue;
      if (free.kind === 'box') fill(square([x, y], [free.size, free.size], a), LOOKS[free.look]);
      else disc(x, y, free.size / 2, LOOKS[free.look]);
    }
    for (const { target, x, y, a, down } of robot.aims) fill(square([x, y], [12 + down * 120, 110], a), 'look' in target && target.look ? LOOKS[target.look as keyof typeof LOOKS] : '#f4f1e8');
    for (const eye of robot.fit.eyes) if (eye.kind === 'sonar' || eye.kind === 'beam') this.fan(robot, eye);
    for (const { ring, color } of this.shapes(robot)) fill(ring, color);
    if (robot instanceof Turret) {
      for (const ball of robot.balls) disc(ball.x, ball.y, 10, '#ea7b3c');
      if (robot.beam) this.line([robot.beam.from, robot.beam.to], '#ff2f25', 2 * thin);
    }
    this.mark(robot, thin);
    if (this.stroke) this.line(this.stroke, '#17181a', 16);
  }

  private line(points: readonly (readonly [number, number, ...number[]])[], color: string, width: number): void {
    const { ctx } = this;
    ctx.beginPath();
    points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  private fan(robot: Robot, eye: Eye): void {
    const { ctx } = this;
    ctx.beginPath();
    robot.sees(eye, this.life!.bearing, RAYS).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.fillStyle = eye.kind === 'sonar' ? 'rgba(53,184,238,.28)' : 'rgba(229,83,61,.28)';
    ctx.fill();
  }

  /** The way the robot has taken. */
  private drawPath(robot: Robot): void {
    if (robot.marks === this.seen.marks) return;
    const ctx = this.path.getContext('2d')!;
    const { trail, fit } = robot;
    const more = trail.length > this.seen.count && robot.marks - this.seen.marks === trail.length - this.seen.count;
    if (!more) ctx.clearRect(0, 0, this.path.width, this.path.height);
    ctx.strokeStyle = fit.body === 'plotter' ? INKS.plotter : fit.pen ? INKS.pen : ACCENT;
    ctx.lineWidth = fit.body === 'plotter' ? 0.7 / this.dot : 6 / this.dot;
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = more ? Math.max(0, this.seen.count - 1) : 0, first = i; i < trail.length; i++) {
      const [x, y] = [trail[i]![0] / this.dot, this.path.height - trail[i]![1] / this.dot];
      if (i === first || trail[i]![2]) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    this.seen = { marks: robot.marks, count: trail.length };
  }

  /** A frame around what is picked. */
  private mark(robot: Robot, thin: number): void {
    const { picked, ctx } = this;
    if (!picked || picked.what === 'robot') return;
    const [at, size, a] = this.extent(picked, robot) ?? [];
    if (!at || !size) return;
    ctx.beginPath();
    square(at, [size[0] + 20, size[1] + 20], a ?? 0).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 2.5 * thin;
    ctx.stroke();
  }

  private extent(taken: Exclude<Taken, { what: 'robot' }>, robot: Robot): [at: Point, size: Point, a: number] | undefined {
    const { what, index } = taken;
    const wall = what === 'wall' ? this.place!.walls[index] : undefined;
    if (wall) return [wall.at as Point, wall.size as Point, radians(wall.turned ?? 0)];
    const lamp = what === 'lamp' ? this.place!.lamps[index] : undefined;
    if (lamp) return [lamp.at as Point, [60, 60], 0];
    const cube = what === 'cube' ? robot.cubes[index] : undefined;
    if (cube) return [[cube.x, cube.y], [cube.cube.size, cube.cube.size], cube.a];
    const free = what === 'free' ? robot.heap?.things[index] : undefined;
    if (free) return [[free.x, free.y], [free.free.size, free.free.size], free.a];
    const aim = what === 'target' ? robot.aims[index] : undefined;
    return aim && [[aim.x, aim.y], [30, 120], aim.a];
  }

  // The hand

  private floorAt(e: PointerEvent | WheelEvent): Point {
    const box = this.canvas.getBoundingClientRect();
    return [this.middle[0] + (e.clientX - box.left - box.width / 2) / this.scale, this.middle[1] - (e.clientY - box.top - box.height / 2) / this.scale];
  }

  private takenAt(at: Point): Taken | undefined {
    const { life, place } = this;
    if (!life || !place) return undefined;
    const { robot } = life;
    if (this.shapes(robot).some(({ ring }) => holds(ring, at))) return { what: 'robot' };
    const lists = [['free', robot.heap?.things.length ?? 0], ['cube', robot.cubes.length], ['target', robot.aims.length], ['lamp', place.lamps.length], ['wall', place.walls.length]] as const;
    for (const [what, count] of lists)
      for (let index = 0; index < count; index++) {
        const [middle, [w, h], a] = this.extent({ what, index }, robot)!;
        if (holds(square(middle, [Math.max(w, 20), Math.max(h, 20)], a), at)) return { what, index };
      }
    return undefined;
  }

  private placeOf(taken: Taken): Point {
    const { robot } = this.life!;
    return taken.what === 'robot' ? [robot.pose.x, robot.pose.y] : this.extent(taken, robot)![0];
  }

  private listen(): void {
    const { signal } = this.end;
    const { canvas } = this;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button || this.hold || this.stroke || !this.life) return;
      const at = this.floorAt(e);
      canvas.setPointerCapture(e.pointerId);
      const taken = this.inking ? undefined : this.takenAt(at);
      const from = taken ? this.placeOf(taken) : at;
      if (this.inking) this.stroke = [at];
      else this.hold = { ...(taken && { taken }), off: [from[0] - at[0], from[1] - at[1]], from: [e.clientX, e.clientY], moved: false };
    }, { signal });
    canvas.addEventListener('pointermove', (e) => {
      const { hold, stroke } = this;
      const at = this.floorAt(e);
      if (stroke) {
        const [x, y] = stroke.at(-1)!;
        if (Math.hypot(at[0] - x, at[1] - y) > 25) stroke.push(at);
        return this.invalidate();
      }
      if (!hold || (!hold.moved && Math.hypot(e.clientX - hold.from[0], e.clientY - hold.from[1]) < STILL)) return;
      hold.moved = true;
      if (hold.taken) this.events.move(hold.taken, [at[0] + hold.off[0], at[1] + hold.off[1]], false);
      else if (this.sight !== 'follow') {
        this.middle = [this.middle[0] - e.movementX / this.scale, this.middle[1] + e.movementY / this.scale];
      }
      this.invalidate();
    }, { signal });
    for (const type of ['pointerup', 'pointercancel'] as const)
      canvas.addEventListener(type, (e) => {
        const { hold, stroke } = this;
        this.hold = this.stroke = undefined;
        if (stroke) {
          if (stroke.length > 2) this.events.draw(stroke);
          return this.invalidate();
        }
        if (!hold) return;
        const at = this.floorAt(e);
        if (hold.moved) return hold.taken && this.events.move(hold.taken, [at[0] + hold.off[0], at[1] + hold.off[1]], true);
        const piece = this.life && this.shapes(this.life.robot).findLast(({ ring, uid }) => uid !== undefined && holds(ring, at));
        this.events.pick(piece ? { what: 'item', uid: piece.uid! } : (hold.taken ?? null));
      }, { signal });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const before = this.floorAt(e);
      this.zoomBy(Math.exp(-e.deltaY / 600));
      const after = this.floorAt(e);
      if (this.sight !== 'follow') this.middle = [this.middle[0] + before[0] - after[0], this.middle[1] + before[1] - after[1]];
    }, { signal, passive: false });
  }
}

/** The corners of a shape that lie furthest out. */
function outermost(spots: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.Vector3[] {
  const found = new Set<number>();
  for (const way of WAYS) {
    let [best, most] = [0, -Infinity];
    for (let i = 0; i < spots.count; i++) {
      const far = spots.getX(i) * way.x + spots.getY(i) * way.y + spots.getZ(i) * way.z;
      if (far > most) [best, most] = [i, far];
    }
    found.add(best);
  }
  return [...found].map((i) => new THREE.Vector3().fromBufferAttribute(spots, i));
}

function square([x, y]: readonly [number, number], [w, h]: readonly [number, number], a: number): Point[] {
  const [cos, sin] = [Math.cos(a), Math.sin(a)];
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, k]): Point => [x + (cos * i! * w - sin * k! * h) / 2, y + (sin * i! * w + cos * k! * h) / 2]);
}

/** The outer ones of some points, one after the other. */
function ringOf(points: readonly Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: readonly Point[]): Point[] => {
    const out: Point[] = [];
    for (const p of list) {
      while (out.length > 1) {
        const [a, b] = [out.at(-2)!, out.at(-1)!];
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 1e-9) break;
        out.pop();
      }
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return sorted.length < 3 ? sorted : [...half(sorted), ...half(sorted.reverse())];
}

/** A ring without dents goes around this point. */
const holds = (ring: readonly Point[], [x, y]: Point): boolean =>
  ring.length > 2 && ring.every((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    return (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) >= 0;
  });

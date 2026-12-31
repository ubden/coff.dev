import { WIRE_TONES } from '@coff/canvas';
import { BANK_SIZE, PCB_THICKNESS, USB, type Item, type Pin } from '@coff/catalog';
import { boardOfCable, cableId, feedOf, mouthOf, type End, type Items, type Project } from '@coff/project';
import { BANK, cablesOf, PLATES, STAYS, type Fit } from '@coff/robot';
import * as THREE from 'three';
import { itemHeight, pinTop, standing, surfaceOf } from './body.ts';
import type { Role } from './cast.ts';
import type { Seating } from './seats.ts';
import type { Slack, Spot, Workshop } from './workshop.ts';

type Vec = THREE.Vector3;

/** A point that a cable passes, on a piece of the robot that may move, and how loose the cable is from here on. */
export interface Knot extends Slack {
  node: THREE.Object3D;
  at: Vec;
}

/** What sits at the end of a cable: a plug for pins, a thin sleeve where a wire is soldered on. */
export interface Tip {
  node: THREE.Object3D;
  /** Where it begins, its direction from there and its length. */
  from: Vec;
  out: Vec;
  long: number;
  look: 'plug' | 'sleeve' | 'usb' | 'none';
}

export interface Strand {
  id: string;
  /** The pins it joins. */
  ends: readonly [End, End];
  color: string;
  /** From its middle to its skin, when it is no thin wire. */
  radius?: number;
  tips: readonly [Tip, Tip];
  /** From the end of one plug to the end of the other. */
  knots: Knot[];
}

/** The pieces of a robot that cables run between. Everything is inside `root`. */
export interface Rig {
  root: THREE.Object3D;
  deck: THREE.Object3D;
  head: THREE.Object3D;
  crown: THREE.Object3D;
  shop: Workshop;
  seating: Seating;
  fit: Fit;
  /** The way from here to the edge of the table, for the cable of a robot that stays where it is. */
  leave?: (from: Vec, way: Vec) => Vec;
}

/** An end of a cable before its way is known. `at` and `out` are seen from the root. */
interface Stub {
  uid: string;
  tip: Tip;
  at: Vec;
  /** The plate it can be reached from directly. */
  level: number | undefined;
  /** Its place among the wires of the same motor, in millimetres from the middle. */
  shift: number;
  slack: Slack;
  /** What it passes before it comes to the plates. */
  over?: Knot[];
}

/** A cable of the circuit, or one that brings the power. */
interface Cord extends Pick<Strand, 'id' | 'color' | 'radius'> {
  from: End;
  to: End;
}

/** Between the middles of cables that lie side by side. */
const PITCH = 1.8;
/** How far the cables stay away from the edge of a plate, and from what lies on it. */
const EDGE = 4;
const CLEAR = 1.7;
const CELL = 3;
const PLUG = 6.5;

const vec = ([x, y, z]: Spot): Vec => new THREE.Vector3(x, y, z);
const flatWay = (a: Vec, b: Vec): number => Math.hypot(a.x - b.x, a.z - b.z);

/** Where a node is, seen from the root of the robot. */
export function placeIn(root: THREE.Object3D, node: THREE.Object3D, to = new THREE.Matrix4()): THREE.Matrix4 {
  to.identity();
  for (let o: THREE.Object3D | null = node; o && o !== root; o = o.parent) {
    o.updateMatrix();
    to.premultiply(o.matrix);
  }
  return to;
}

const SIDES: Record<string, Spot> = { top: [0, 0, -1], bottom: [0, 0, 1], left: [-1, 0, 0], right: [1, 0, 0] };

/** The end of a cable at a pin, seen from the group in which the item stands. */
function tipAt({ item, matrix }: Role, pin: Pin, node: THREE.Object3D): Tip {
  const [x, y] = pin.at;
  const up = new THREE.Vector3().setFromMatrixColumn(matrix, 1);
  const style = pin.style ?? 'header';
  const lies = up.y > 0.9;
  const make = (from: Spot, out: Spot, long: number, look: Tip['look']): Tip => ({ node, from: vec(from).applyMatrix4(matrix), out: vec(out).transformDirection(matrix), long, look });
  // Legs and loose ends lie flat, a wire is soldered to them.
  if (style === 'lead' && lies) {
    const [sx, , sz] = SIDES[pin.side ?? 'bottom']!;
    return make([x, pinTop(item, style), y], [sx, 0.25, sz], 4, 'sleeve');
  }
  if (style === 'lead') return make([x, pinTop(item, style), y], [0, -1, 0], 4, 'sleeve');
  if (style === 'contact') return make([x, lies ? pinTop(item, style) : 0, y], [0, lies ? 1 : -1, 0], 1.6, 'sleeve');
  // The pins of a module that stands upright are at its back.
  return lies ? make([x, pinTop(item, style), y], [0, 1, 0], PLUG, 'plug') : make([x, 0, y], [0, -1, 0], PLUG + 2, 'plug');
}

/** What the end of a USB cable is called. No pin has this name. */
const SOCKET = 'usb';
const CORD = { color: '#30383d', radius: 1.5 } as const;

/** The plug of a USB cable in the socket of a board, or of the power bank. */
function plugAt({ item, matrix }: Role, node: THREE.Object3D): Tip {
  const { at, rot, type } = item === BANK ? { at: [BANK_SIZE[0] / 2, 0] as const, rot: 180, type: 'c' as const } : mouthOf(item);
  const high = item === BANK ? itemHeight(item) / 2 : (item.pcb ? standing(item) + PCB_THICKNESS : 0) + USB[type][2] / 2;
  const a = (rot * Math.PI) / 180;
  return { node, from: vec([at[0], high, at[1]]).applyMatrix4(matrix), out: vec([-Math.sin(a), 0, Math.cos(a)]).transformDirection(matrix), long: 13, look: 'usb' };
}

/** The height of everything on a plate, in small squares. */
class Terrain {
  readonly base: number;
  readonly ceiling: number;
  private readonly x0: number;
  private readonly z0: number;
  private readonly nx: number;
  private readonly nz: number;
  private readonly high: Float32Array;
  /** The same with the cables that already lie there. */
  private readonly full: Float32Array;

  constructor(base: number, ceiling: number, { min, max }: THREE.Box3) {
    [this.base, this.ceiling, this.x0, this.z0] = [base, ceiling, min.x, min.z];
    [this.nx, this.nz] = [Math.ceil((max.x - min.x) / CELL), Math.ceil((max.z - min.z) / CELL)];
    this.high = new Float32Array(this.nx * this.nz).fill(base);
    this.full = this.high.slice();
  }

  private cell(x: number, z: number): number {
    const [i, k] = [Math.floor((x - this.x0) / CELL), Math.floor((z - this.z0) / CELL)];
    return i < 0 || k < 0 || i >= this.nx || k >= this.nz ? -1 : k * this.nx + i;
  }

  /** Everything inside of `box` is at least as high as `top` says. */
  fill(box: THREE.Box3, top: (x: number, z: number) => number): void {
    for (let x = Math.max(this.x0, box.min.x) + CELL / 2; x < box.max.x + CELL / 2; x += CELL)
      for (let z = Math.max(this.z0, box.min.z) + CELL / 2; z < box.max.z + CELL / 2; z += CELL) {
        const c = this.cell(x, z);
        if (c >= 0) this.high[c] = this.full[c] = Math.max(this.high[c]!, top(x, z));
      }
  }

  at(x: number, z: number): number {
    const c = this.cell(x, z);
    return c < 0 ? this.base : this.full[c]!;
  }

  /** A cable lies here; the next one goes over it, but nobody piles them up. */
  cover(x: number, y: number, z: number): void {
    const c = this.cell(x, z);
    if (c >= 0) this.full[c] = Math.max(this.full[c]!, Math.min(y + PITCH / 2, this.high[c]! + 7));
  }
}

/** Finds the way of every cable on a robot, short, over its boards and around the edges of its plates. */
export function strandsOf(project: Project, items: Items, rig: Rig): Strand[] {
  const { root, shop, seating, fit } = rig;
  const { plates, rows, on } = seating;
  const { front, back, wide, aside = 0 } = PLATES[fit.body];
  const stays = STAYS.has(fit.body);
  const frames = new Map<THREE.Object3D, THREE.Matrix4>();
  const frameOf = (node: THREE.Object3D): THREE.Matrix4 => {
    let m = frames.get(node);
    if (!m) frames.set(node, (m = placeIn(root, node)));
    return m;
  };
  const knot = (node: THREE.Object3D, at: Vec, slack: Slack = {}): Knot => ({ node, at: at.clone().applyMatrix4(frameOf(node).clone().invert()), ...slack });

  // Every item that can be seen, and the group it stands in.
  const roles = new Map<string, { role: Role; node: THREE.Object3D }>();
  for (const role of [...rows.flat(), ...seating.body]) roles.set(role.placed.uid, { role, node: rig.deck });
  for (const role of seating.heads) roles.set(role.placed.uid, { role, node: rig.head });
  for (const role of seating.tips) roles.set(role.placed.uid, { role, node: rig.crown });
  const stands = new Map<string, string | undefined>([...shop.leads.keys()].map((uid) => [uid, undefined]));
  for (const uid of roles.keys()) stands.set(uid, on.get(uid));
  const itemOf = (uid: string): Item => items.get(project.items.find((p) => p.uid === uid)!.item)!;
  const middle = ([uid, id]: End): Vec => {
    const seat = roles.get(uid);
    if (seat) return tipAt(seat.role, seat.role.item.pins.find((p) => p.id === id)!, seat.node).from.applyMatrix4(frameOf(seat.node));
    const lead = shop.leads.get(uid)!;
    return vec(lead.at).applyMatrix4(frameOf(lead.node));
  };
  const cables: Cord[] = cablesOf(project, items, stands, (a, b) => middle(a).distanceTo(middle(b)));
  for (const [uid, { role }] of roles) if (role.item === BANK) cables.push({ id: uid, from: [uid, SOCKET], to: [boardOfCable(uid), SOCKET], ...CORD });
    // The computer does not fit on the table. Its cable comes over the edge.
    else if (stays && rig.leave && role.item.kind === 'board' && ['computer', 'charger'].includes(feedOf(project, items, role.placed))) cables.push({ id: cableId(uid), from: [cableId(uid), SOCKET], to: [uid, SOCKET], ...CORD });

  // The wires of a motor leave it side by side, in the order of its pins.
  const wired = new Map<string, string[]>();
  for (const uid of shop.leads.keys()) {
    const order = itemOf(uid).pins.map((p) => p.id);
    const ends = cables.flatMap((c) => [c.from, c.to].flatMap((e, i) => (e[0] === uid ? [{ key: `${c.id} ${i}`, rank: order.indexOf(e[1]) }] : [])));
    wired.set(uid, ends.sort((a, b) => a.rank - b.rank).map((e) => e.key));
  }

  const levelOf = ({ x, y, z }: Vec): number | undefined => {
    if (x < back - 20 || x > front + 24 || Math.abs(z + aside) > wide / 2 + 20) return undefined;
    const level = plates.findLastIndex((p) => y > p - 1);
    return level < 0 ? undefined : level;
  };
  const away = (uid: string): Stub => {
    const plate = new THREE.Vector3((front + back) / 2, 0, -aside);
    const edge = rig.leave!(plate, plate.clone().normalize()).setY(2);
    const out = plate.clone().normalize();
    const at = edge.clone().addScaledVector(out, 7).setY(-60);
    return { uid, tip: { node: root, from: at, out: new THREE.Vector3(0, 1, 0), long: 0, look: 'none' }, at, level: undefined, shift: 0, slack: {}, over: [knot(root, edge.clone().addScaledVector(out, 5).setY(-4)), knot(root, edge.clone().addScaledVector(out, -8))] };
  };
  const stubOf = ([uid, id]: End, key: string): Stub => {
    const seat = roles.get(uid);
    if (id === SOCKET && !seat) return away(uid);
    const lead = shop.leads.get(uid);
    if (!seat && lead) {
      const keys = wired.get(uid)!;
      const shift = (keys.indexOf(key) - (keys.length - 1) / 2) * PITCH;
      const from = vec(lead.at).addScaledVector(vec(lead.side).normalize(), shift);
      const tip: Tip = { node: lead.node, from, out: vec(lead.out).normalize(), long: 0, look: 'none' };
      const at = from.clone().applyMatrix4(frameOf(lead.node));
      return { uid, tip, at, shift, slack: lead, level: shop.ties.has(uid) || fit.body === 'legs' ? undefined : levelOf(at) };
    }
    const tip = id === SOCKET ? plugAt(seat!.role, seat!.node) : tipAt(seat!.role, seat!.role.item.pins.find((p) => p.id === id)!, seat!.node);
    const at = tip.from.clone().addScaledVector(tip.out, tip.long).applyMatrix4(frameOf(seat!.node));
    const { pins } = seat!.role.item;
    const shift = (pins.findIndex((p) => p.id === id) - (pins.length - 1) / 2) * PITCH;
    // A sensor on a servo takes some loose cable along.
    const slack: Slack = seat!.node === rig.head && fit.body !== 'turret' ? { spare: 22, loop: [0, 1, 0] } : {};
    return { uid, tip, at, shift, slack, level: shop.ties.has(uid) ? undefined : levelOf(at) };
  };
  const routes = cables.map((cable) => ({ cable, a: stubOf(cable.from, `${cable.id} 0`), b: stubOf(cable.to, `${cable.id} 1`) }));

  // What is in the way: the pieces of the frame, and sensors that hang on it.
  const boxes: THREE.Box3[] = [];
  shop.node.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o instanceof THREE.InstancedMesh || o.material instanceof THREE.MeshBasicMaterial) return;
    o.geometry.computeBoundingBox();
    boxes.push(o.geometry.boundingBox!.clone().applyMatrix4(frameOf(o)));
  });
  for (const { item, placed, matrix } of seating.body) boxes.push(new THREE.Box3(new THREE.Vector3(), new THREE.Vector3(item.size[0], itemHeight(item, placed.props), item.size[1])).applyMatrix4(matrix));

  const outline = new THREE.Box3(new THREE.Vector3(back - 30, 0, -aside - wide / 2 - 30), new THREE.Vector3(front + 30, 0, -aside + wide / 2 + 30));
  const center = new THREE.Vector3();
  const terrains = plates.map((base, level) => {
    const land = new Terrain(base, (plates[level + 1] ?? Infinity) - 3, outline);
    for (const box of boxes) {
      box.getCenter(center);
      const inside = center.x > back && center.x < front && Math.abs(center.z + aside) < wide / 2;
      if (inside && box.max.y > base + 1 && box.min.y < Math.min(land.ceiling, base + 30) && box.max.y < base + 40) land.fill(box, () => box.max.y);
    }
    for (const { item, placed, matrix } of rows[level] ?? []) {
      const surface = surfaceOf(item, placed.props);
      const back = matrix.clone().invert();
      const [w, d] = item.size;
      const p = new THREE.Vector3();
      const low = p.setFromMatrixPosition(matrix).y;
      land.fill(new THREE.Box3(new THREE.Vector3(), new THREE.Vector3(w, 1, d)).applyMatrix4(matrix), (x, z) => {
        p.set(x, 0, z).applyMatrix4(back);
        return p.x < 0 || p.z < 0 || p.x > w || p.z > d ? base : low + surface([p.x, p.z]);
      });
    }
    return land;
  });
  for (const { a, b } of routes)
    for (const s of [a, b]) if (s.level !== undefined && s.tip.out.y > 0.9) terrains[s.level]!.fill(new THREE.Box3(s.at, s.at), () => s.at.y + 0.5);

  /** Over everything between two points above the same plate, like a string that is pulled over it and then let go a little. */
  const over = (from: Vec, to: Vec, level: number, bow: number): Vec[] => {
    const land = terrains[level]!;
    const far = flatWay(from, to);
    const count = Math.max(2, Math.min(14, Math.ceil(far / 8)));
    const [dx, dz] = far > 1 ? [(to.x - from.x) / far, (to.z - from.z) / far] : [0, 0];
    const points = Array.from({ length: count + 1 }, (_, i) => {
      const t = i / count;
      const p = from.clone().lerp(to, t);
      const off = bow * far * Math.sin(Math.PI * t);
      p.x -= dz * off;
      p.z += dx * off;
      if (i && i < count) p.y = Math.max(land.at(p.x, p.z), land.at(p.x + dx * 4, p.z + dz * 4), land.at(p.x - dx * 4, p.z - dz * 4)) + CLEAR;
      return p;
    });
    // Only the points that a tight string would touch.
    const hull: number[] = [];
    points.forEach((p, i) => {
      while (hull.length > 1) {
        const [o, m] = [hull.at(-2)!, hull.at(-1)!];
        if ((points[m]!.y - points[o]!.y) * (i - o) > (p.y - points[o]!.y) * (m - o)) break;
        hull.pop();
      }
      hull.push(i);
    });
    let tight = points.map((_, i) => {
      if (!i || i === count) return points[i]!.y;
      const h = hull.findIndex((n) => n >= i);
      const [l, r] = [hull[h - 1]!, hull[h]!];
      return points[l]!.y + ((points[r]!.y - points[l]!.y) * (i - l)) / (r - l);
    });
    // A cable has no sharp bends.
    for (let round = 0; round < 2; round++) tight = tight.map((y, i) => (!i || i === count ? y : (tight[i - 1]! + 2 * y + tight[i + 1]!) / 4 + 0.4));
    const rise = Math.min(12, 2 + far * 0.09);
    const way = points.slice(1, -1).map((p, k) => {
      const t = (k + 1) / count;
      p.y = Math.min(tight[k + 1]! + rise * 4 * t * (1 - t), Math.max(land.base + CLEAR, land.ceiling - 1.6));
      return p;
    });
    for (const [i, p] of way.entries()) {
      const next = way[i + 1] ?? to;
      for (const t of [0, 0.5]) land.cover(p.x + (next.x - p.x) * t, p.y + (next.y - p.y) * t, p.z + (next.z - p.z) * t);
    }
    return way;
  };

  /** The ties of a part, each wire a little beside the next one. */
  const tiesOf = (s: Stub): Knot[] => s.over ?? (shop.ties.get(s.uid) ?? []).map(({ node, at, side = [0, 0, 1], spare, loop }) => ({ node, at: vec(at).addScaledVector(vec(side).normalize(), s.shift), ...(spare !== undefined && { spare }), ...(loop && { loop }) }));
  const first = (s: Stub): Knot => {
    const { spare, loop } = s.slack;
    return { node: s.tip.node, at: s.tip.from.clone().addScaledVector(s.tip.out, s.tip.long), ...(spare !== undefined && { spare }), ...(loop && { loop }) };
  };
  /** Up to the other end, which may have some loose cable of its own. */
  const close = (knots: Knot[], end: Stub): Knot[] => {
    const { spare, ...last } = first(end);
    if (spare !== undefined) Object.assign(knots.at(-1)!, { spare, ...(last.loop && { loop: last.loop }) });
    return [...knots, { node: last.node, at: last.at }];
  };
  const whereIs = (k: Knot): Vec => k.at.clone().applyMatrix4(frameOf(k.node));
  /** Loose cable belongs to the span after a knot; read from the other end it is the one before. */
  const turned = (knots: Knot[]): Knot[] =>
    knots.map(({ node, at }, i) => {
      const { spare, loop } = knots[i - 1] ?? {};
      return { node, at, ...(spare !== undefined && { spare }), ...(loop && { loop }) };
    }).reverse();

  // Cables between the same two items keep to each other.
  const pairs = new Map<string, number>();
  const bowOf = (a: Stub, b: Stub): number => {
    const key = [a.uid, b.uid].sort().join(' ');
    if (!pairs.has(key)) pairs.set(key, pairs.size);
    return (((pairs.get(key)! * 2) % 5) - 2) * 0.045;
  };
  const strands: Strand[] = [];
  const add = ({ cable: { id, from, to, color, radius }, a, b }: (typeof routes)[number], knots: Knot[]) => strands.push({ id, ends: [from, to], color: WIRE_TONES[color] ?? color, ...(radius && { radius }), tips: [a.tip, b.tip], knots });

  // The short ones lie below the long ones.
  const near = routes.filter(({ a, b }) => a.level !== undefined && a.level === b.level).sort((p, q) => flatWay(p.a.at, p.b.at) - flatWay(q.a.at, q.b.at));
  for (const r of near) add(r, close([first(r.a), ...over(r.a.at, r.b.at, r.a.level!, bowOf(r.a, r.b)).map((p) => knot(rig.deck, p))], r.b));

  // All others go around the edge of a plate. What comes from the same item does so side by side.
  const groups = new Map<string, { route: (typeof routes)[number]; low: Stub; high: Stub }[]>();
  for (const route of routes) {
    const { a, b } = route;
    if (a.level !== undefined && a.level === b.level) continue;
    if (a.level === undefined && b.level === undefined) {
      const ways = [first(a), ...tiesOf(a)];
      const last = ways.at(-1)!;
      if (last.spare === undefined) Object.assign(last, { spare: 6 });
      add(route, [...ways, ...turned([first(b), ...tiesOf(b)])]);
      continue;
    }
    const [low, high] = b.level === undefined || (a.level !== undefined && a.level > b.level) ? [b, a] : [a, b];
    const key = low.level === undefined ? `${low.uid} ${high.level}` : `${low.uid} ${high.uid} ${high.level}`;
    const group = groups.get(key);
    if (group) group.push({ route, low, high });
    else groups.set(key, [{ route, low, high }]);
  }

  const edges = [
    { x: front + EDGE, z: undefined, from: -aside - wide / 2 + 12, to: -aside + wide / 2 - 12 },
    { x: back - EDGE, z: undefined, from: -aside - wide / 2 + 12, to: -aside + wide / 2 - 12 },
    { x: undefined, z: -aside - wide / 2 - EDGE, from: back + 14, to: front - 14 },
    { x: undefined, z: -aside + wide / 2 + EDGE, from: back + 14, to: front - 14 },
  ];
  const taken: { edge: number; at: number; half: number }[] = [];
  for (const group of groups.values()) {
    const level = group[0]!.high.level!;
    const ways = group.map(({ low }) => [first(low), ...(low.level === undefined ? tiesOf(low) : [])]);
    const leave = ways.map((w) => whereIs(w.at(-1)!));
    const mean = (all: Vec[]) => all.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(all.length);
    const [from, to] = [mean(leave), mean(group.map((g) => g.high.at))];
    // The first bit of the way follows the direction in which the cable comes out.
    if (ways[0]!.length === 1) from.add(group[0]!.low.tip.out.clone().transformDirection(frameOf(group[0]!.low.tip.node)).multiplyScalar(6));
    const half = (group.length * PITCH) / 2 + 1;
    const top = plates[level]!;
    const land = terrains[level]!;
    const start = group[0]!.low.level;
    const bottom = start === undefined ? Math.min(plates[0]!, from.y) : plates[start]!;
    const inWay = boxes.filter((b) => !b.containsPoint(from) && b.max.y > Math.min(bottom, from.y) - 2);
    let best = { cost: Infinity, edge: 0, at: 0 };
    edges.forEach((e, edge) => {
      for (let at = e.from + half; at <= e.to - half; at += 4) {
        const p = new THREE.Vector3(e.x ?? at, top, e.z ?? at);
        let cost = flatWay(from, p) + flatWay(p, to);
        // Not over a tall part when there is a way beside it.
        let tall = 0;
        for (let i = 0; i < 6; i++) tall = Math.max(tall, land.at(p.x + ((to.x - p.x) * i) / 6 - (e.x === undefined ? 0 : Math.sign(p.x - to.x) * 9), p.z + ((to.z - p.z) * i) / 6 - (e.z === undefined ? 0 : Math.sign(p.z - to.z) * 9)) - top);
        cost += tall * 2.5;
        for (const t of taken) if (t.edge === edge && Math.abs(t.at - at) < t.half + half) cost += 60;
        if (cost >= best.cost) continue;
        const probe = new THREE.Vector3();
        for (let i = 1; i <= 6 && cost < best.cost; i++) {
          // Up along the edge, and from the part to the edge.
          for (const q of [probe.clone().copy(p).setY(bottom + ((top + 5 - bottom) * i) / 6), probe.clone().lerpVectors(from, p, i / 7)]) if (inWay.some((b) => b.distanceToPoint(q) < 1.5)) cost += 25;
        }
        if (cost < best.cost) best = { cost, edge, at };
      }
    });
    taken.push({ edge: best.edge, at: best.at, half });
    const e = edges[best.edge]!;
    const along = new THREE.Vector3(e.x === undefined ? 1 : 0, 0, e.z === undefined ? 1 : 0);
    const inwards = new THREE.Vector3(e.x === undefined ? 0 : -Math.sign(e.x - (front + back) / 2), 0, e.z === undefined ? 0 : -Math.sign(e.z + aside));
    const spot = new THREE.Vector3(e.x ?? best.at, top, e.z ?? best.at);
    // They keep the order in which they arrive, so that they do not cross.
    const order = group.map((_, i) => i).sort((i, k) => leave[i]!.dot(along) - leave[k]!.dot(along) || group[i]!.low.shift - group[k]!.low.shift);
    order.forEach((i, rank) => {
      const { route, low, high } = group[i]!;
      const at = spot.clone().addScaledVector(along, (rank - (group.length - 1) / 2) * PITCH);
      const knots = ways[i]!;
      const last = leave[i]!;
      const way: Vec[] = [];
      // Beside something that stays where it is, a long way leads over the table.
      if (stays && start === undefined && flatWay(last, at) > 45) {
        const go = at.clone().sub(last).setY(0).normalize();
        const lies = route.cable.radius ?? 1;
        way.push(last.clone().addScaledVector(go, Math.min(24, 6 + last.y)).setY(lies), at.clone().addScaledVector(inwards, -12).setY(lies));
      }
      if (start !== undefined) way.push(...over(low.at, at.clone().addScaledVector(inwards, 9).setY(bottom + 4), start, 0), at.clone().setY(bottom + 5));
      // Outside of all plates between both ends, from below or from above.
      if (start !== undefined || last.y < top + 12) for (let l = start === undefined ? plates.findIndex((y) => y > last.y) : start + 1; l >= 0 && l <= level; l++) way.push(at.clone().setY(plates[l]! - 1.5));
      else for (let l = plates.length - 1; l > level; l--) if (last.y > plates[l]!) way.push(at.clone().setY(plates[l]! - 1.5));
      const inside = at.clone().addScaledVector(inwards, EDGE + 5).setY(Math.max(top + CLEAR + 1, land.at(at.x + inwards.x * 9, at.z + inwards.z * 9) + CLEAR));
      way.push(inside, ...over(inside, high.at, level, 0));
      const all = close([...knots, ...way.map((p) => knot(rig.deck, p))], high);
      add(route, low === route.a ? all : turned(all));
    });
  }
  return strands;
}

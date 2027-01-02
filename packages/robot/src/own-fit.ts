import type { Item, Point } from '@coff/catalog';
import { spotsOf, type Items, type OwnRobot, type OwnShape, type Placed, type Project } from '@coff/project';
import { eyeOf, isWheelMotor, type Eye, type Fit, type Wheel } from './fit.ts';
import type { Weight } from './weight.ts';

// A robot of one's own: where its links are, which motor turns which joint, and what of it stands on the floor.

/** Three rows of a turn and a way, one after the other. */
export type Frame = readonly number[];
type Three = readonly [x: number, y: number, z: number];

const HERE: Frame = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

/** First the second one, then the first. */
function join(a: Frame, b: Frame): Frame {
  const out: number[] = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) out.push(a[r * 4]! * b[c]! + a[r * 4 + 1]! * b[4 + c]! + a[r * 4 + 2]! * b[8 + c]! + (c === 3 ? a[r * 4 + 3]! : 0));
  return out;
}

/** Around x, then y, then z, all of them fixed, as a URDF says it. */
export function frameOf([x, y, z]: Three, [roll, pitch, yaw]: Three): Frame {
  const [cr, sr, cp, sp, cy, sy] = [Math.cos(roll), Math.sin(roll), Math.cos(pitch), Math.sin(pitch), Math.cos(yaw), Math.sin(yaw)];
  return [cy * cp, cy * sp * sr - sy * cr, cy * sp * cr + sy * sr, x, sy * cp, sy * sp * sr + cy * cr, sy * sp * cr - cy * sr, y, -sp, cp * sr, cp * cr, z];
}

/** A turn around an axis. */
function around([x, y, z]: Three, a: number): Frame {
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const t = 1 - c;
  return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, 0, t * x * y + s * z, t * y * y + c, t * y * z - s * x, 0, t * x * z - s * y, t * y * z + s * x, t * z * z + c, 0];
}

export const on = (f: Frame, [x, y, z]: Three): Three => [f[0]! * x + f[1]! * y + f[2]! * z + f[3]!, f[4]! * x + f[5]! * y + f[6]! * z + f[7]!, f[8]! * x + f[9]! * y + f[10]! * z + f[11]!];
/** The same without the way: for directions. */
export const along = (f: Frame, [x, y, z]: Three): Three => [f[0]! * x + f[1]! * y + f[2]! * z, f[4]! * x + f[5]! * y + f[6]! * z, f[8]! * x + f[9]! * y + f[10]! * z];

/** How far a joint has moved when another one leads it. */
export function movedOf(own: OwnRobot, moved: readonly number[]): number[] {
  const all: number[] = [];
  own.joints.forEach(({ like, kind, low, high }, i) => {
    let at = like ? all[like.joint]! * like.times + like.plus : (moved[i] ?? 0);
    if (kind === 'fixed') at = 0;
    if ((kind === 'turns' || kind === 'slides') && high! > low!) at = Math.max(low!, Math.min(high!, at));
    all.push(at);
  });
  return all;
}

/** Where each link is, seen from the first one. */
export function framesOf(own: OwnRobot, moved: readonly number[]): Frame[] {
  const at = movedOf(own, moved);
  const frames: Frame[] = [HERE];
  own.joints.forEach((j, i) => {
    const hinge = join(frames[j.from]!, frameOf(j.at, j.turned));
    const way = at[i]!;
    frames[j.to] = !way || j.kind === 'fixed' ? hinge : join(hinge, j.kind === 'slides' ? [1, 0, 0, j.axis[0] * way, 0, 1, 0, j.axis[1] * way, 0, 0, 1, j.axis[2] * way] : around(j.axis, way));
  });
  return frames;
}

/** Points on the outside of a shape, seen from its link. */
function spotsOn(own: OwnRobot, shape: OwnShape): Three[] {
  const frame = frameOf(shape.at, shape.turned);
  const found: Three[] = [];
  if (shape.box) for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) found.push([(x * shape.box[0]) / 2, (y * shape.box[1]) / 2, (z * shape.box[2]) / 2]);
  const ring = (radius: number, z: number) => Array.from({ length: 24 }, (_, i): Three => [radius * Math.cos((i * Math.PI) / 12), radius * Math.sin((i * Math.PI) / 12), z]);
  if (shape.cylinder) found.push(...ring(shape.cylinder[0], shape.cylinder[1] / 2), ...ring(shape.cylinder[0], -shape.cylinder[1] / 2));
  if (shape.ball) for (const [x, y, z] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const) found.push([x * shape.ball, y * shape.ball, z * shape.ball]);
  const mesh = shape.mesh === undefined ? undefined : own.meshes[shape.mesh];
  if (mesh) {
    const spots = spotsOf(mesh);
    const [a, b, c] = shape.scale ?? [1, 1, 1];
    for (let i = 0; i < spots.length; i += 3) found.push([spots[i]! * a, spots[i + 1]! * b, spots[i + 2]! * c]);
  }
  return found.map((p) => on(frame, p));
}

/** What is known about a robot while it stands as its description says. */
export interface Rest {
  /** Lifts its first link so far that its lowest point is on the floor. */
  up: number;
  front: number;
  back: number;
  left: number;
  right: number;
  top: number;
  /** The corners of what touches the floor. */
  feet: { front: number; back: number; left: number; right: number };
  /** Joints that roll on the floor, with the radius of their wheels. */
  rolls: { joint: number; radius: number }[];
  weight: Weight | undefined;
}

const known = new WeakMap<OwnRobot, Rest>();

/** Measures a robot. */
export function restOf(own: OwnRobot): Rest {
  const before = known.get(own);
  if (before) return before;
  const frames = framesOf(own, []);
  const own3 = own.links.map((l) => l.shapes.flatMap((s) => spotsOn(own, s)));
  const all = own3.flatMap((spots, i) => spots.map((p) => on(frames[i]!, p)));
  const edge = (list: readonly Three[], axis: 0 | 1 | 2, sign: 1 | -1) => sign * list.reduce((most, p) => Math.max(most, sign * p[axis]), -Infinity);
  const box = all.length ? { front: edge(all, 0, 1), back: edge(all, 0, -1), left: edge(all, 1, 1), right: edge(all, 1, -1), top: edge(all, 2, 1) } : { front: 40, back: -40, left: 40, right: -40, top: 40 };
  const low = all.length ? edge(all, 2, -1) : 0;
  const down = all.filter((p) => p[2] < low + 4);
  const rolls = own.joints.flatMap((j, joint) => {
    if (j.kind !== 'spins') return [];
    const frame = frames[j.to]!;
    const axis = along(frame, j.axis);
    // It stands up like a wheel, and it reaches the floor.
    const spots = own3[j.to]!;
    const radius = spots.reduce((most, [x, y, z]) => {
      const a = x * j.axis[0] + y * j.axis[1] + z * j.axis[2];
      return Math.max(most, Math.sqrt(Math.max(0, x * x + y * y + z * z - a * a)));
    }, 0);
    return Math.abs(axis[2]) < 0.3 && radius > 2 && frame[11]! - radius < low + 6 ? [{ joint, radius }] : [];
  });
  const grams = own.links.reduce((sum, l) => sum + (l.grams ?? 0), 0);
  const mean = (axis: 0 | 1 | 2) => own.links.reduce((sum, l, i) => sum + (l.grams ?? 0) * on(frames[i]!, l.middle ?? [0, 0, 0])[axis], 0) / grams;
  const rest: Rest = {
    up: -low,
    ...box,
    top: box.top - low,
    feet: { front: edge(down, 0, 1), back: edge(down, 0, -1), left: edge(down, 1, 1), right: edge(down, 1, -1) },
    rolls,
    // One that weighs next to nothing was not weighed by the person who drew it.
    weight: grams > 50 ? { grams, ahead: mean(0), left: mean(1), high: Math.max(5, mean(2) - low) } : undefined,
  };
  known.set(own, rest);
  return rest;
}

/** Which motor or servo moves a joint. */
export interface OwnMove {
  uid: string;
  joint: number;
  flipped: boolean;
  /** It goes to an angle. Anything else keeps turning. */
  servo: boolean;
}
export interface OwnFit {
  robot: OwnRobot;
  moves: OwnMove[];
}

const LOOKS = /lidar|laser|sonar|ultra|sens|camera|scan|range|tof|eye/i;

/** Gives the motors and sensors of a circuit to the joints and links of a robot. What the person chose comes first, then it goes by sides and by the order on the desk. */
export function fitOwn(project: Project, items: Items, own: OwnRobot): Fit {
  const parts = project.items
    .map((placed) => ({ placed, item: items.get(placed.item) }))
    .filter((p): p is { placed: Placed; item: Item } => !!p.item)
    .sort((a, b) => a.placed.at[0] - b.placed.at[0] || a.placed.at[1] - b.placed.at[1]);
  const seats = project.drive?.seats ?? {};
  const rest = restOf(own);
  const frames = framesOf(own, []);
  const taken = new Set(own.joints.map((j) => j.by));
  const motors = parts.filter((p) => isWheelMotor(p.item) && !taken.has(p.placed.uid));
  const servos = parts.filter((p) => p.item.works?.as === 'servo' && !taken.has(p.placed.uid));
  const free = own.joints.map((j, i) => ({ ...j, i })).filter((j) => j.kind !== 'fixed' && !j.like && !j.by);
  const where = (i: number) => frames[own.joints[i]!.to]!;
  const wheels = free.filter((j) => rest.rolls.some((r) => r.joint === j.i)).sort((a, b) => where(b.i)[7]! - where(a.i)[7]! || where(b.i)[3]! - where(a.i)[3]!);
  const given = new Map<number, string>(own.joints.flatMap((j, i) => (j.by && parts.some((p) => p.placed.uid === j.by) ? [[i, j.by] as const] : [])));
  // The left wheels get the motors on the left of the desk.
  const half = Math.ceil(motors.length / 2);
  const order = wheels.length === motors.length || motors.length < 2 ? wheels : [...wheels.filter((j) => where(j.i)[7]! > 0).slice(0, half), ...wheels.filter((j) => where(j.i)[7]! <= 0)];
  order.forEach((j, k) => motors[k] && given.set(j.i, motors[k]!.placed.uid));
  const left = [...motors.slice(order.length), ...servos];
  for (const j of free) {
    if (given.has(j.i) || wheels.includes(j)) continue;
    const next = left.findIndex((p) => (p.item.works?.as === 'servo') === (j.kind !== 'spins'));
    if (next >= 0) given.set(j.i, left.splice(next, 1)[0]!.placed.uid);
  }
  const moves = [...given].sort((a, b) => a[0] - b[0]).map(([joint, uid]): OwnMove => {
    const item = parts.find((p) => p.placed.uid === uid)!.item;
    const against = item.works?.as === 'servo-endless' && where(joint)[7]! < 0;
    return { uid, joint, flipped: !!seats[uid]?.flipped !== (own.joints[joint]!.flipped === true) !== against, servo: item.works?.as === 'servo' };
  });
  const eyes = parts.flatMap(({ placed: { uid }, item }): Eye[] => {
    const kind = eyeOf(item);
    return kind ? [{ uid, item, kind, at: [0, 0], turned: 0 }] : [];
  });
  const places = own.links.map((_, i) => i).filter((i) => i && LOOKS.test(own.links[i]!.name));
  for (const eye of eyes) {
    const link = own.eyes?.[eye.uid] ?? (eye.kind === 'gyro' ? undefined : places.shift());
    if (link === undefined) {
      const same = eyes.filter((e) => e.kind === eye.kind);
      eye.at = eye.kind === 'gyro' ? [0, 0] : [rest.front, ((same.length - 1) / 2 - same.indexOf(eye)) * 26];
      continue;
    }
    eye.link = link;
    const f = frames[link] ?? HERE;
    [eye.at, eye.turned] = [[f[3]!, f[7]!], (Math.atan2(f[4]!, f[0]!) * 180) / Math.PI];
  }
  return {
    body: 'own',
    own: { robot: own, moves },
    wheels: moves.filter((m) => !m.servo && rest.rolls.some((r) => r.joint === m.joint)).map(({ uid, joint, flipped }): Wheel => {
      const works = parts.find((p) => p.placed.uid === uid)!.item.works!;
      const at: Point = [where(joint)[3]!, where(joint)[7]!];
      return { uid, side: at[1] >= 0 ? 'left' : 'right', x: at[0], flipped, across: 2 * rest.rolls.find((r) => r.joint === joint)!.radius, ...(works.draws?.torque && { torque: works.draws.torque }), ...(works.as === 'stepper' && { exact: true as const }) };
    }),
    joints: moves.filter((m) => m.servo).map(({ uid, joint, flipped }) => ({ uid, role: 'own', leg: joint, flipped })),
    eyes,
    weight: rest.weight ?? { grams: 600, ahead: (rest.feet.front + rest.feet.back) / 2, left: (rest.feet.left + rest.feet.right) / 2, high: rest.top * 0.4 },
  };
}

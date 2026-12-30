import type { Item, Point } from '@coff/catalog';
import type { Items, Placed, Project, Seat } from '@coff/project';

/** The wheels of the usual kits, in millimetres. */
export const WHEEL = { across: 65, wide: 26 } as const;
/** From the middle of a left wheel to the middle of a right one. */
export const TRACK = 135;

/** Rolls, reaches out from where it stands, or walks. */
export type Body = 'wheels' | 'tracks' | 'arm' | 'legs';

/** The plate that carries everything, seen from the middle of the robot. That of an arm lies behind it. */
export interface Plate {
  front: number;
  back: number;
  wide: number;
  /** Height above the floor, or above the hips of one with legs. */
  up: number;
}

export const PLATES: Record<Body, Plate> = {
  wheels: { front: 115, back: -95, wide: 140, up: 45 },
  tracks: { front: 95, back: -95, wide: 104, up: 62 },
  arm: { front: -75, back: -235, wide: 150, up: 9 },
  legs: { front: 78, back: -78, wide: 104, up: 14 },
};
/** A motor that is quicker than this has no gears and could not move a robot. */
const QUICKEST = 1000;

export interface Wheel {
  uid: string;
  side: 'left' | 'right';
  /** Millimetres in front of the middle. */
  x: number;
  flipped: boolean;
}

export type EyeKind =
  /** Hears the echo of a sound. */
  | 'sonar'
  /** Measures how long light is under way. */
  | 'beam'
  /** Looks at the floor. */
  | 'floor'
  | 'light'
  | 'flame'
  /** Feels how it is turned. */
  | 'gyro';

export interface Eye {
  uid: string;
  item: Item;
  kind: EyeKind;
  at: Point;
  /** Degrees to the left. */
  turned: number;
  /** The servo it is mounted on. */
  neck?: string;
}

/** What a servo moves: the four joints of an arm, or one of the joints of a leg. */
export type Role = 'base' | 'shoulder' | 'elbow' | 'claw' | 'hip' | 'thigh' | 'knee';

export interface Joint {
  uid: string;
  role: Role;
  /** Legs are counted in pairs from the front, the left one of each pair first. */
  leg?: number;
  /** Mounted the other way round. */
  flipped: boolean;
}

/** How a circuit is put together as a robot. */
export interface Fit {
  body: Body;
  wheels: Wheel[];
  joints: Joint[];
  eyes: Eye[];
  /** The servo that turns the first distance sensor. */
  neck?: string;
}

export const isWheelMotor = (item: Item): boolean => item.works?.as === 'stepper' || (item.works?.as === 'motor' && (item.works.spins?.at(-1)?.[1] ?? Infinity) <= QUICKEST);

function eyeOf(item: Item): EyeKind | undefined {
  const has = (id: string) => item.senses?.some((s) => s.id === id);
  if (item.works?.as === 'ranger') return 'sonar';
  if (has('centimetres')) return 'beam';
  if (has('white')) return 'floor';
  if (has('flame')) return 'flame';
  if (has('spin')) return 'gyro';
  if ((has('lux') && !has('red')) || item.varies?.steps.some((s) => s.lux)) return 'light';
  return undefined;
}

/** Where sensors of one kind sit when nobody said it, from left to right. */
const SPREAD: Record<EyeKind, (i: number, count: number, plate: Plate) => { at: Point; turned: number }> = {
  sonar: around,
  beam: around,
  // Two look past both sides of a line of 20 mm, more of them stand closer together.
  floor: (i, count, plate) => ({ at: [plate.front - 10, ((count - 1) / 2 - i) * (count === 2 ? 34 : count === 3 ? 20 : 14)], turned: 0 }),
  light: (i, count, plate) => (count === 1 ? { at: [plate.front - 5, 0], turned: 0 } : ahead(i, count, 40, plate)),
  flame: (i, count, plate) => (count === 1 ? { at: [plate.front, 0], turned: 0 } : ahead(i, count, 40, plate)),
  gyro: () => ({ at: [0, 0], turned: 0 }),
};

/** Two distance sensors stand side by side and look a little outwards, so that they see everything in front of the wheels. More of them look around. */
function around(i: number, count: number, plate: Plate): { at: Point; turned: number } {
  if (count === 1) return { at: [plate.front, 0], turned: 0 };
  if (count === 2) return { at: [plate.front, i ? -26 : 26], turned: i ? -20 : 20 };
  return ahead(i, count, 90, plate);
}

/** In a fan along the front, the first one as far to the left as the last one to the right. */
function ahead(i: number, count: number, widest: number, plate: Plate): { at: Point; turned: number } {
  const share = 1 - (2 * i) / (count - 1);
  return { at: [plate.front - 45 * Math.abs(share) * (widest > 60 ? 1 : 0.2), (plate.wide / 2 - 12) * share], turned: widest * share };
}

/** Rows closer together than this on the desk count as one. */
const ROW = 30;
const ARM: readonly Role[] = ['base', 'shoulder', 'elbow', 'claw'];
const LEG: readonly Role[] = ['hip', 'thigh', 'knee'];

/** Four servos and more move an arm, eight, twelve or eighteen of them legs. They are read like words on a page: row by row, from left to right. */
function jointsOf(servos: Placed[], seats: Record<string, Seat>): Joint[] {
  const flipped = (uid: string) => !!seats[uid]?.flipped;
  const down = [...servos].sort((a, b) => a.at[1] - b.at[1]);
  const rows: Placed[][] = [];
  for (const placed of down) {
    const row = rows.at(-1);
    if (row && placed.at[1] - row[0]!.at[1] < ROW) row.push(placed);
    else rows.push([placed]);
  }
  const read = rows.flatMap((row) => row.sort((a, b) => a.at[0] - b.at[0]));
  if (read.length < 4) return [];
  if (read.length < 8) return ARM.map((role, i) => ({ uid: read[i]!.uid, role, flipped: flipped(read[i]!.uid) }));
  const [legs, each] = read.length < 12 ? [4, 2] : read.length < 18 ? [4, 3] : [6, 3];
  return read.slice(0, legs * each).map(({ uid }, i) => ({ uid, role: LEG[i % each]!, leg: Math.floor(i / each), flipped: flipped(uid) }));
}

/** Puts a circuit together as a robot. Undefined when it has no two motors that could turn wheels and not enough servos for an arm. */
export function fitRobot(project: Project, items: Items): Fit | undefined {
  // What lies further to the left on the desk also comes to the left on the robot.
  const parts = project.items
    .map((placed) => ({ placed, item: items.get(placed.item) }))
    .filter((p): p is { placed: Placed; item: Item } => !!p.item)
    .sort((a, b) => a.placed.at[0] - b.placed.at[0] || a.placed.at[1] - b.placed.at[1]);
  const seats = project.drive?.seats ?? {};
  const motors = parts.filter((p) => isWheelMotor(p.item)).slice(0, 4);
  const servos = parts.filter((p) => p.item.works?.as === 'servo').map((p) => p.placed);
  const joints = motors.length < 2 ? jointsOf(servos, seats) : [];
  if (motors.length < 2 && !joints.length) return undefined;
  const body: Body = !joints.length ? (project.drive?.tracks ? 'tracks' : 'wheels') : joints.some((j) => j.role === 'hip') ? 'legs' : 'arm';
  // Nothing but its joints moves with an arm; its sensors stay in the hands of the person.
  if (body === 'arm') return { body, joints, wheels: [], eyes: [] };
  const plate = PLATES[body];
  const pairs = joints.length ? 0 : Math.floor(motors.length / 2);
  const wheels = motors.slice(0, pairs * 2).map(({ placed: { uid } }, i): Wheel => ({ uid, side: i < pairs ? 'left' : 'right', x: pairs === 1 ? 0 : i % 2 ? -58 : 58, flipped: !!seats[uid]?.flipped }));
  const found = parts.flatMap(({ placed, item }) => {
    const kind = eyeOf(item);
    return kind ? [{ uid: placed.uid, item, kind }] : [];
  });
  const servo = servos.find((p) => !joints.some((j) => j.uid === p.uid))?.uid;
  const counts = new Map<EyeKind, number>();
  const eyes = found.map(({ uid, item, kind }): Eye => {
    const i = counts.get(kind) ?? 0;
    counts.set(kind, i + 1);
    const usual = SPREAD[kind](i, found.filter((f) => f.kind === kind).length, plate);
    const seat = seats[uid];
    return { uid, item, kind, at: seat?.at ?? usual.at, turned: seat?.turned ?? usual.turned };
  });
  const first = servo && eyes.find((e) => e.kind === 'sonar' || e.kind === 'beam');
  if (first) {
    first.neck = servo;
    // The servo hangs in front of the plate.
    if (!seats[first.uid]?.at) first.at = [plate.front + 16, 0];
  }
  return { body, joints, wheels, eyes, ...(first && { neck: servo }) };
}

/** The ready place that suits the sensors of a robot. */
export function placeSuiting({ body, eyes }: Fit): string {
  if (body === 'arm') return 'table';
  if (body === 'legs') return 'walk';
  if (body === 'tracks') return 'corridor';
  const has = (...kinds: EyeKind[]) => eyes.some((e) => kinds.includes(e.kind));
  return has('floor') ? 'line' : has('flame') ? 'fire' : has('light') ? 'lamp' : has('sonar', 'beam') ? 'boxes' : 'room';
}

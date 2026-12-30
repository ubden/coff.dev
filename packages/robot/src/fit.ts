import { jobOf, type Item, type Point } from '@coff/catalog';
import type { Items, Placed, Project, Seat } from '@coff/project';

/** The wheels of the usual kits, in millimetres. */
export const WHEEL = { across: 65, wide: 26 } as const;
/** From the middle of a left wheel to the middle of a right one. */
export const TRACK = 135;

/** Rolls, balances on two wheels, reaches out from where it stands, walks, moves its fingers, carries things past itself on a belt, or turns a head that aims. */
export type Body = 'wheels' | 'tracks' | 'balance' | 'arm' | 'legs' | 'biped' | 'hand' | 'belt' | 'turret';

/** What can be put together from the same motors. */
const BUILDS = { wheels: 'wheels', tracks: 'tracks', balance: 'balance', arm: 'arm', biped: 'biped', hand: 'hand', four: 'legs', six: 'legs', eight: 'legs' } as const satisfies Record<string, Body>;
export type Build = keyof typeof BUILDS;

/** The plate that carries everything, seen from the middle of the robot. Those that stay where they are have it beside them. */
export interface Plate {
  front: number;
  back: number;
  wide: number;
  /** Height above the floor, or above the hips of one with legs. */
  up: number;
  /** How far its middle lies to the left. */
  aside?: number;
}

export const PLATES: Record<Body, Plate> = {
  wheels: { front: 115, back: -95, wide: 140, up: 45 },
  tracks: { front: 95, back: -95, wide: 104, up: 62 },
  balance: { front: 38, back: -38, wide: 104, up: 112 },
  arm: { front: -75, back: -235, wide: 150, up: 9 },
  hand: { front: 75, back: -85, wide: 150, up: 9, aside: 150 },
  biped: { front: 38, back: -38, wide: 98, up: 70 },
  legs: { front: 78, back: -78, wide: 104, up: 14 },
  belt: { front: 150, back: -150, wide: 130, up: 9, aside: 150 },
  turret: { front: -75, back: -235, wide: 150, up: 9 },
};
/** These stand where they are, with their plate on the table beside them. */
export const STAYS: ReadonlySet<Body | undefined> = new Set<Body>(['arm', 'hand', 'belt', 'turret']);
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
  /** Tells the colour of what is close to it. */
  | 'colour'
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
  /** Hangs over a belt and looks down. */
  down?: true;
}

/** What a servo moves: the four joints of an arm, one of the joints of a leg, a finger, an arm across a belt, or the head of a turret. */
export type Role = 'base' | 'shoulder' | 'elbow' | 'claw' | 'hip' | 'thigh' | 'knee' | 'foot' | 'thumb' | 'index' | 'tall' | 'ring' | 'small' | 'gate' | 'pan' | 'tilt' | 'push';

export interface Joint {
  uid: string;
  role: Role;
  /** Legs are counted in pairs from the front, the left one of each pair first. */
  leg?: number;
  /** Mounted the other way round. */
  flipped: boolean;
}

/** Something that shines, and the two pins that feed it. */
export interface Lamp {
  uid: string;
  plus: string;
  minus: string;
}

/** How a circuit is put together as a robot. */
export interface Fit {
  body: Body;
  /** Which of the possible robots it is, and all that these motors could be. */
  build?: Build;
  builds?: readonly Build[];
  wheels: Wheel[];
  joints: Joint[];
  eyes: Eye[];
  /** The servo that turns the first distance sensor. */
  neck?: string;
  /** What a turret carries: its laser, and the quick motors whose wheels throw a ball. */
  laser?: Lamp;
  throwers?: string[];
}

export const isWheelMotor = (item: Item): boolean => item.works?.as === 'stepper' || (item.works?.as === 'motor' && (item.works.spins?.at(-1)?.[1] ?? Infinity) <= QUICKEST);

function eyeOf(item: Item): EyeKind | undefined {
  const has = (id: string) => item.senses?.some((s) => s.id === id);
  if (item.works?.as === 'ranger') return 'sonar';
  if (has('red')) return 'colour';
  if (has('centimetres')) return 'beam';
  if (has('white')) return 'floor';
  if (has('flame')) return 'flame';
  if (has('spin')) return 'gyro';
  if (has('lux') || item.varies?.steps.some((s) => s.lux)) return 'light';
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
  colour: (i, count, plate) => ({ at: [plate.front - 10, ((count - 1) / 2 - i) * 30], turned: 0 }),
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
export const FINGERS = ['thumb', 'index', 'tall', 'ring', 'small'] as const satisfies readonly Role[];

/** What these motors can be, the usual one first. */
function buildsOf(motors: number, servos: number): readonly Build[] {
  if (motors > 1) return motors === 2 ? ['wheels', 'tracks', 'balance'] : ['wheels', 'tracks'];
  if (servos > 17) return ['six', 'four', 'eight'];
  if (servos > 15) return ['four', 'six', 'eight'];
  if (servos > 11) return ['four', 'six'];
  if (servos > 7) return ['four'];
  return servos < 4 ? [] : servos === 4 ? ['arm', 'biped'] : servos === 5 ? ['arm', 'hand'] : ['arm'];
}

/** The servos are read like words on a page: row by row, from left to right. */
function jointsOf(servos: Placed[], seats: Record<string, Seat>, build: Build): Joint[] {
  const flipped = (uid: string) => !!seats[uid]?.flipped;
  const down = [...servos].sort((a, b) => a.at[1] - b.at[1]);
  const rows: Placed[][] = [];
  for (const placed of down) {
    const row = rows.at(-1);
    if (row && placed.at[1] - row[0]!.at[1] < ROW) row.push(placed);
    else rows.push([placed]);
  }
  const read = rows.flatMap((row) => row.sort((a, b) => a.at[0] - b.at[0]));
  if (build === 'arm' || build === 'hand') return (build === 'arm' ? ARM : FINGERS).map((role, i) => ({ uid: read[i]!.uid, role, flipped: flipped(read[i]!.uid) }));
  // Both hips first, then both feet.
  if (build === 'biped') return read.map(({ uid }, i) => ({ uid, role: i < 2 ? 'hip' : 'foot', leg: i % 2, flipped: flipped(uid) }));
  const legs = build === 'eight' ? 8 : build === 'six' ? 6 : 4;
  const each = read.length < 3 * legs ? 2 : 3;
  return read.slice(0, legs * each).map(({ uid }, i) => ({ uid, role: LEG[i % each]!, leg: Math.floor(i / each), flipped: flipped(uid) }));
}

/** Along a belt sensors sit this far apart, the last one here. */
const SENSOR = { first: -90, apart: 55 } as const;

/** One motor that turns slowly moves a belt when there is something to do beside it: sensors that look at it, or servos that sort. */
function beltOf(motor: Placed, servos: Placed[], found: { uid: string; item: Item; kind: EyeKind }[], seats: Record<string, Seat>): Fit | undefined {
  const looking = found.filter(({ kind }) => kind === 'colour' || kind === 'sonar' || kind === 'beam' || kind === 'floor');
  if (!looking.length && !servos.length) return undefined;
  return {
    body: 'belt',
    wheels: [{ uid: motor.uid, side: 'left', x: 0, flipped: !!seats[motor.uid]?.flipped }],
    joints: servos.slice(0, 2).map(({ uid }) => ({ uid, role: 'gate', flipped: !!seats[uid]?.flipped })),
    // A switch that light trips looks across the belt, everything else looks down at it.
    eyes: looking.map((eye, i) => ({ ...eye, at: seats[eye.uid]?.at ?? [SENSOR.first - (looking.length - 1 - i) * SENSOR.apart, 0], turned: 0, ...(!(eye.kind === 'beam' && eye.item.works?.as === 'sensor') && { down: true as const }) })),
  };
}

const HEAD: readonly Role[] = ['pan', 'tilt', 'push'];

/** Two or three servos turn and lift a head when it has something to look or to aim with. */
function turretOf(parts: { placed: Placed; item: Item }[], servos: Placed[], found: { uid: string; item: Item; kind: EyeKind }[], seats: Record<string, Seat>): Fit | undefined {
  if (servos.length < 2) return undefined;
  const looking = found.filter(({ kind }) => kind === 'sonar' || kind === 'beam');
  const light = parts.find((p) => p.item.works?.as === 'laser');
  const laser: Lamp | undefined = light && { uid: light.placed.uid, plus: jobOf(light.item.works!, 'plus')[0]!, minus: jobOf(light.item.works!, 'minus')[0]! };
  if (!looking.length && !laser) return undefined;
  const throwers = parts.filter((p) => p.item.works?.as === 'motor' && !isWheelMotor(p.item)).map((p) => p.placed.uid);
  return {
    body: 'turret',
    wheels: [],
    joints: servos.slice(0, 3).map(({ uid }, i) => ({ uid, role: HEAD[i]!, flipped: !!seats[uid]?.flipped })),
    // Two of them look outwards just so far that both can see what is straight ahead, and nothing else.
    eyes: looking.map((eye, i) => {
      const share = looking.length === 1 ? 0 : 1 - (2 * i) / (looking.length - 1);
      return { ...eye, at: seats[eye.uid]?.at ?? [34, 27 * share], turned: seats[eye.uid]?.turned ?? 12 * share };
    }),
    ...(laser && { laser }),
    ...(throwers.length && { throwers }),
  };
}

/** Puts a circuit together as a robot. Undefined when it has no motors that could move something and not enough servos for an arm. */
export function fitRobot(project: Project, items: Items): Fit | undefined {
  // What lies further to the left on the desk also comes to the left on the robot.
  const parts = project.items
    .map((placed) => ({ placed, item: items.get(placed.item) }))
    .filter((p): p is { placed: Placed; item: Item } => !!p.item)
    .sort((a, b) => a.placed.at[0] - b.placed.at[0] || a.placed.at[1] - b.placed.at[1]);
  const seats = project.drive?.seats ?? {};
  const motors = parts.filter((p) => isWheelMotor(p.item)).slice(0, 4);
  const servos = parts.filter((p) => p.item.works?.as === 'servo').map((p) => p.placed);
  const builds = buildsOf(motors.length, servos.length);
  const build = builds.find((b) => b === project.drive?.build) ?? builds[0];
  const joints = build && motors.length < 2 ? jointsOf(servos, seats, build) : [];
  const found = parts.flatMap(({ placed, item }) => {
    const kind = eyeOf(item);
    return kind ? [{ uid: placed.uid, item, kind }] : [];
  });
  if (motors.length === 1 && !joints.length) return beltOf(motors[0]!.placed, servos, found, seats);
  if (!motors.length && !joints.length) return turretOf(parts, servos, found, seats);
  if (!build) return undefined;
  const body = BUILDS[build];
  // Nothing but its joints moves with an arm or a hand; its sensors stay in the hands of the person.
  if (body === 'arm' || body === 'hand') return { body, build, builds, joints, wheels: [], eyes: [] };
  const plate = PLATES[body];
  const pairs = joints.length ? 0 : Math.floor(motors.length / 2);
  const wheels = motors.slice(0, pairs * 2).map(({ placed: { uid } }, i): Wheel => ({ uid, side: i < pairs ? 'left' : 'right', x: pairs === 1 ? 0 : i % 2 ? -58 : 58, flipped: !!seats[uid]?.flipped }));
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
  return { body, build, builds, joints, wheels, eyes, ...(first && { neck: servo }) };
}

/** The ready place that suits the sensors of a robot. */
export function placeSuiting({ body, eyes, joints }: Fit): string {
  if (body === 'arm') return 'table';
  if (body === 'belt') return 'belt';
  if (body === 'turret') return joints.length > 2 ? 'range' : 'aim';
  if (body === 'legs' || body === 'biped') return 'walk';
  if (body === 'balance' || body === 'hand') return body;
  if (body === 'tracks') return 'corridor';
  const has = (...kinds: EyeKind[]) => eyes.some((e) => kinds.includes(e.kind));
  return has('floor') ? 'line' : has('flame') ? 'fire' : has('light') ? 'lamp' : has('sonar', 'beam') ? 'boxes' : 'room';
}

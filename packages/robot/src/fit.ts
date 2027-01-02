import { jobOf, type Item, type Point } from '@coff/catalog';
import { batteriesIn, type Battery, type Items, type Placed, type Project, type Seat } from '@coff/project';
import { feelersOf, type Feeler } from './feelers.ts';
import { fitOwn, type OwnFit } from './own-fit.ts';
import { weigh, type Weight } from './weight.ts';

/** The wheels of the usual kits, in millimetres. */
export const WHEEL = { across: 65, wide: 26 } as const;
/** From the middle of a left wheel to the middle of a right one. */
export const TRACK = 135;

/** Rolls in several ways, balances on two wheels, reaches out from where it stands, walks, moves its fingers, carries things past itself on a belt, turns a head that aims, draws on paper or flies, or is one that a person brought along. */
export type Body = 'wheels' | 'tracks' | 'mecanum' | 'car' | 'balance' | 'arm' | 'legs' | 'biped' | 'hand' | 'belt' | 'turret' | 'plotter' | 'drone' | 'own';
/** All that roll on a floor and do not have to balance. */
export const ROLLS: ReadonlySet<Body | undefined> = new Set<Body>(['wheels', 'tracks', 'mecanum', 'car', 'own']);

/** What can be put together from the same motors. */
const BUILDS = { wheels: 'wheels', tracks: 'tracks', mecanum: 'mecanum', balance: 'balance', plotter: 'plotter', belt: 'belt', car: 'car', arm: 'arm', biped: 'biped', hand: 'hand', four: 'legs', six: 'legs', eight: 'legs' } as const satisfies Record<string, Body>;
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
  mecanum: { front: 115, back: -95, wide: 140, up: 45 },
  car: { front: 115, back: -95, wide: 98, up: 45 },
  tracks: { front: 95, back: -95, wide: 104, up: 62 },
  balance: { front: 38, back: -38, wide: 104, up: 112 },
  arm: { front: -75, back: -235, wide: 150, up: 9 },
  hand: { front: 75, back: -85, wide: 150, up: 9, aside: 150 },
  biped: { front: 38, back: -38, wide: 98, up: 70 },
  legs: { front: 78, back: -78, wide: 104, up: 14 },
  belt: { front: 150, back: -150, wide: 130, up: 9, aside: 150 },
  turret: { front: -75, back: -235, wide: 150, up: 9 },
  plotter: { front: 110, back: -110, wide: 150, up: 9, aside: 215 },
  drone: { front: 46, back: -46, wide: 92, up: 48 },
  // Nothing lies on it that could be seen.
  own: { front: 60, back: -60, wide: 120, up: 40 },
};
/** These stand where they are, with their plate on the table beside them. */
export const STAYS: ReadonlySet<Body | undefined> = new Set<Body>(['arm', 'hand', 'belt', 'turret', 'plotter']);
/** From the back to the front axle. */
export const AXLES = 116;
/** A motor that is quicker than this has no gears and could not move a robot. */
const QUICKEST = 1000;

export interface Wheel {
  uid: string;
  side: 'left' | 'right';
  /** Millimetres in front of the middle. */
  x: number;
  flipped: boolean;
  /** Turns a minute that the motor of a propeller reaches without a load. */
  fastest?: number;
  /** Newton-millimetres that stop its motor at the voltage of its maker. */
  torque?: number;
  /** A step motor, which turns just as far as it is told. */
  exact?: true;
  /** How large the wheel is, when it is not one of the usual kits. */
  across?: number;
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
  /** Feels how it is turned or where north is. */
  | 'gyro';

export interface Eye {
  uid: string;
  item: Item;
  kind: EyeKind;
  at: Point;
  /** Degrees to the left. */
  turned: number;
  /** Degrees upwards, on a head that looks for the light. */
  raised?: number;
  /** The servo it is mounted on. */
  neck?: string;
  /** Hangs over a belt or below a drone and looks down. */
  down?: true;
  /** The link of a robot of one's own that it is mounted on. */
  link?: number;
}

/** What a servo moves: the four joints of an arm, one of the joints of a leg, a finger, an arm across a belt, the head of a turret, the front wheels of a car, or a pen. */
export type Role = 'base' | 'shoulder' | 'elbow' | 'claw' | 'hip' | 'thigh' | 'knee' | 'foot' | 'thumb' | 'index' | 'tall' | 'ring' | 'small' | 'gate' | 'pan' | 'tilt' | 'push' | 'steer' | 'pen' | 'own';

export interface Joint {
  uid: string;
  role: Role;
  /** Legs are counted in pairs from the front, the left one of each pair first. In a robot of one's own: the number of the joint. */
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
  /** What feels warmth, gas, sound, a card, a wall and the like. */
  feelers?: readonly Feeler[];
  /** The servo that turns the first distance sensor. */
  neck?: string;
  /** The servo that puts a pen on the floor. */
  pen?: string;
  /** What a turret carries: its laser, a solar cell, and the quick motors whose wheels throw a ball. */
  laser?: Lamp;
  cell?: string;
  throwers?: string[];
  /** Quick motors with something that moves the air: fans that blow ahead, or the four of a drone. */
  fans?: string[];
  /** A robot that a person brought along, and which motor turns which of its joints. */
  own?: OwnFit;
  /** What one on wheels weighs with everything on it. */
  weight?: Weight;
  batteries?: Battery[];
}

export const isWheelMotor = (item: Item): boolean => item.works?.as === 'stepper' || item.works?.as === 'servo-endless' || (item.works?.as === 'motor' && (item.works.spins?.at(-1)?.[1] ?? Infinity) <= QUICKEST);

export function eyeOf(item: Item): EyeKind | undefined {
  const has = (id: string) => item.senses?.some((s) => s.id === id);
  if (item.works?.as === 'ranger') return 'sonar';
  if (has('red')) return 'colour';
  if (has('centimetres')) return 'beam';
  if (has('white')) return 'floor';
  if (has('flame')) return 'flame';
  if (has('spin') || has('heading')) return 'gyro';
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

/** What these motors can be, the usual one first. Step motors know where they are, so two of them can also draw. */
function buildsOf(motors: number, servos: number, steppers: number): readonly Build[] {
  if (motors > 1) return motors === 2 ? ['wheels', 'tracks', 'balance', ...(steppers === 2 ? ['plotter' as const] : [])] : motors === 4 ? ['wheels', 'tracks', 'mecanum'] : ['wheels', 'tracks'];
  if (motors && servos && servos < 4) return ['belt', 'car'];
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
/** Light sensors on a head look past each other by this much, or no shadow would tell them where the light is. */
const PAST = 30;

/** Up to three servos turn and lift a head when it has something to look or to aim with. */
function turretOf(parts: { placed: Placed; item: Item }[], servos: Placed[], found: { uid: string; item: Item; kind: EyeKind }[], seats: Record<string, Seat>): Fit | undefined {
  if (!servos.length) return undefined;
  const looking = found.filter(({ kind }) => kind === 'sonar' || kind === 'beam');
  const lights = found.filter(({ kind }) => kind === 'light');
  const cell = parts.find((p) => p.item.works?.as === 'solar')?.placed.uid;
  const light = parts.find((p) => p.item.works?.as === 'laser');
  const laser: Lamp | undefined = light && { uid: light.placed.uid, plus: jobOf(light.item.works!, 'plus')[0]!, minus: jobOf(light.item.works!, 'minus')[0]! };
  if (!looking.length && !laser && lights.length < 2) return undefined;
  const throwers = parts.filter((p) => p.item.works?.as === 'motor' && !isWheelMotor(p.item)).map((p) => p.placed.uid);
  return {
    body: 'turret',
    wheels: [],
    joints: servos.slice(0, 3).map(({ uid }, i) => ({ uid, role: HEAD[i]!, flipped: !!seats[uid]?.flipped })),
    // Two of them look outwards just so far that both can see what is straight ahead, and nothing else.
    eyes: [
      ...looking.map((eye, i): Eye => {
        const share = looking.length === 1 ? 0 : 1 - (2 * i) / (looking.length - 1);
        return { ...eye, at: seats[eye.uid]?.at ?? [34, 27 * share], turned: seats[eye.uid]?.turned ?? 12 * share };
      }),
      ...lightsOf(lights, parts),
    ],
    ...(laser && { laser }),
    ...(cell && { cell }),
    ...(throwers.length && { throwers }),
  };
}

/** Two light sensors look past each other to the sides, four of them also up and down: those that lie further up on the desk look up. */
function lightsOf(found: { uid: string; item: Item; kind: EyeKind }[], parts: { placed: Placed }[]): Eye[] {
  const four = found.slice(0, 4);
  if (four.length < 4) return four.slice(0, 2).map((eye, i) => ({ ...eye, at: [0, i ? -14 : 14], turned: i ? -PAST : PAST }));
  const high = (uid: string) => parts.find((p) => p.placed.uid === uid)!.placed.at[1];
  const upper = [...four].sort((a, b) => high(a.uid) - high(b.uid)).slice(0, 2);
  return [upper, four.filter((e) => !upper.includes(e))].flatMap((row, r) => row.map((eye, i): Eye => ({ ...eye, at: [0, i ? -14 : 14], turned: i ? -PAST : PAST, raised: r ? -PAST : PAST })));
}

/** Four quick motors and something that feels how they turn everything: front left, front right, back left, back right. */
function droneOf(parts: { placed: Placed; item: Item }[], found: { uid: string; item: Item; kind: EyeKind }[], seats: Record<string, Seat>): Fit | undefined {
  const quick = parts.map((p) => p.placed);
  if (quick.length !== 4 || !found.some((f) => f.kind === 'gyro')) return undefined;
  const fastest = (uid: string) => parts.find((p) => p.placed.uid === uid)!.item.works!.spins?.at(-1)?.[1] ?? 1;
  const front = [...quick].sort((a, b) => a.at[1] - b.at[1]).slice(0, 2);
  const row = (placed: Placed[], x: number) => placed.map(({ uid }, i): Wheel => ({ uid, side: i ? 'right' : 'left', x, flipped: !!seats[uid]?.flipped, fastest: fastest(uid) }));
  let first = true;
  const eyes = found.map((eye): Eye => {
    const measures = eye.kind === 'sonar' || eye.kind === 'beam';
    const down = measures && first;
    if (measures) first = false;
    return { ...eye, at: seats[eye.uid]?.at ?? (measures && !down ? [PLATES.drone.front, 0] : [0, 0]), turned: seats[eye.uid]?.turned ?? 0, ...(down && { down: true as const }) };
  });
  return { body: 'drone', wheels: [...row(front, 1), ...row(quick.filter((p) => !front.includes(p)), -1)], joints: [], eyes };
}

/** The color sensors of an arm lie on the table beside it and look up. */
const PAD = { ahead: 118, aside: -118 } as const;

/** Puts a circuit together as a robot. Undefined when it has no motors that could move something and not enough servos for an arm. */
export function fitRobot(project: Project, items: Items): Fit | undefined {
  const fit = project.drive?.own ? fitOwn(project, items, project.drive.own) : put(project, items);
  if (!fit) return undefined;
  const batteries = batteriesIn(project, items);
  const feelers = feelersOf(project, items, fit.eyes, PLATES[fit.body]);
  return { ...fit, ...(feelers.length && { feelers }), ...(ROLLS.has(fit.body) && { weight: fit.weight ?? weigh(project, items, fit) }), ...(batteries.length && { batteries }) };
}

function put(project: Project, items: Items): Fit | undefined {
  // What lies further to the left on the desk also comes to the left on the robot.
  const parts = project.items
    .map((placed) => ({ placed, item: items.get(placed.item) }))
    .filter((p): p is { placed: Placed; item: Item } => !!p.item)
    .sort((a, b) => a.placed.at[0] - b.placed.at[0] || a.placed.at[1] - b.placed.at[1]);
  const seats = project.drive?.seats ?? {};
  const motors = parts.filter((p) => isWheelMotor(p.item)).slice(0, 4);
  // Both servos of a pair look outwards, so the same pulse turns their wheels against each other.
  const against = (side: Wheel['side'], item: Item): boolean => side === 'right' && item.works?.as === 'servo-endless';
  const servos = parts.filter((p) => p.item.works?.as === 'servo').map((p) => p.placed);
  const quick = parts.filter((p) => p.item.works?.as === 'motor' && !isWheelMotor(p.item));
  const builds = buildsOf(motors.length, servos.length, motors.filter((p) => p.item.works?.as === 'stepper').length);
  const build = builds.find((b) => b === project.drive?.build) ?? builds[0];
  const joints = build && !['belt', 'car'].includes(build) && motors.length < 2 ? jointsOf(servos, seats, build) : [];
  const found = parts.flatMap(({ placed, item }) => {
    const kind = eyeOf(item);
    return kind ? [{ uid: placed.uid, item, kind }] : [];
  });
  if (motors.length === 1 && !joints.length && build !== 'car') {
    const belt = beltOf(motors[0]!.placed, servos, found, seats);
    return belt && { ...belt, ...(build && { build, builds }) };
  }
  if (!motors.length && !joints.length) return droneOf(quick, found, seats) ?? turretOf(parts, servos, found, seats);
  if (!build) return undefined;
  const body = BUILDS[build];
  // Nothing but its joints moves with an arm or a hand; most sensors stay in the hands of the person.
  if (body === 'arm' || body === 'hand') {
    const pads = body === 'arm' ? found.filter((f) => f.kind === 'colour') : [];
    return { body, build, builds, joints, wheels: [], eyes: pads.map((eye, i) => ({ ...eye, at: seats[eye.uid]?.at ?? [PAD.ahead, PAD.aside + i * 40], turned: 0 })) };
  }
  if (body === 'plotter') return { body, build, builds, joints: [], wheels: motors.map(({ placed: { uid } }): Wheel => ({ uid, side: 'left', x: 0, flipped: !!seats[uid]?.flipped })), eyes: [], ...(servos[0] && { pen: servos[0].uid }) };
  const plate = PLATES[body];
  const pairs = joints.length ? 0 : Math.floor(motors.length / 2);
  // The motor of a car turns its back wheels, and the first servo its front wheels.
  const wheels = body === 'car' ? [{ uid: motors[0]!.placed.uid, side: 'left' as const, x: -AXLES / 2, flipped: !!seats[motors[0]!.placed.uid]?.flipped }] : motors.slice(0, pairs * 2).map(({ placed: { uid }, item }, i): Wheel => {
    const side = i < pairs ? 'left' : 'right';
    return { uid, side, x: pairs === 1 ? 0 : i % 2 ? -58 : 58, flipped: !!seats[uid]?.flipped !== against(side, item) };
  });
  if (body === 'car') joints.push({ uid: servos[0]!.uid, role: 'steer', flipped: !!seats[servos[0]!.uid]?.flipped });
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
  const rolls = ROLLS.has(body);
  for (const wheel of wheels) {
    const works = motors.find((p) => p.placed.uid === wheel.uid)?.item.works;
    if (works?.draws?.torque) wheel.torque = works.draws.torque;
    if (works?.as === 'stepper') wheel.exact = true;
  }
  return { body, build, builds, joints, wheels, eyes, ...(first ? { neck: servo } : rolls && servo && { pen: servo }), ...(rolls && quick.length > 0 && { fans: quick.map((p) => p.placed.uid) }) };
}

/** The ready place that suits the sensors of a robot. */
export function placeSuiting({ body, eyes, joints, pen, fans }: Fit): string {
  if (body === 'arm') return eyes.length ? 'sort' : 'table';
  if (body === 'belt') return 'belt';
  if (body === 'turret') return eyes.some((e) => e.kind === 'light') ? 'sun' : joints.length > 2 ? 'range' : joints.length > 1 ? 'aim' : 'around';
  if (body === 'plotter') return 'paper';
  if (body === 'drone') return 'sky';
  if (body === 'legs' || body === 'biped') return 'walk';
  if (body === 'balance' || body === 'hand') return body;
  if (body === 'tracks') return 'corridor';
  const has = (...kinds: EyeKind[]) => eyes.some((e) => kinds.includes(e.kind));
  return has('floor', 'colour') ? (has('colour') ? 'stops' : 'line') : pen ? 'room' : fans && has('flame') ? 'fire' : has('flame') ? 'fire' : has('light') ? 'lamp' : has('sonar', 'beam') ? 'boxes' : 'room';
}

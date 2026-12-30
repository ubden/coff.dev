import type { Item, Point } from '@coff/catalog';
import type { Items, Placed, Project } from '@coff/project';

/** The wheels of the usual kits, in millimetres. */
export const WHEEL = { across: 65, wide: 26 } as const;
/** From the middle of a left wheel to the middle of a right one. */
export const TRACK = 135;
/** The plate that carries everything, seen from the middle between the wheels. */
export const PLATE = { front: 115, back: -95, wide: 140, up: 45 } as const;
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

/** How a circuit is put together as a robot. */
export interface Fit {
  wheels: Wheel[];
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
const SPREAD: Record<EyeKind, (i: number, count: number) => { at: Point; turned: number }> = {
  sonar: around,
  beam: around,
  // Two look past both sides of a line of 20 mm, more of them stand closer together.
  floor: (i, count) => ({ at: [PLATE.front - 10, ((count - 1) / 2 - i) * (count === 2 ? 34 : count === 3 ? 20 : 14)], turned: 0 }),
  light: (i, count) => (count === 1 ? { at: [PLATE.front - 5, 0], turned: 0 } : ahead(i, count, 40)),
  flame: (i, count) => (count === 1 ? { at: [PLATE.front, 0], turned: 0 } : ahead(i, count, 40)),
  gyro: () => ({ at: [0, 0], turned: 0 }),
};

/** Two distance sensors stand side by side and look a little outwards, so that they see everything in front of the wheels. More of them look around. */
function around(i: number, count: number): { at: Point; turned: number } {
  if (count === 1) return { at: [PLATE.front, 0], turned: 0 };
  if (count === 2) return { at: [PLATE.front, i ? -26 : 26], turned: i ? -20 : 20 };
  return ahead(i, count, 90);
}

/** In a fan along the front, the first one as far to the left as the last one to the right. */
function ahead(i: number, count: number, widest: number): { at: Point; turned: number } {
  const share = 1 - (2 * i) / (count - 1);
  return { at: [PLATE.front - 45 * Math.abs(share) * (widest > 60 ? 1 : 0.2), (PLATE.wide / 2 - 12) * share], turned: widest * share };
}

/** Puts a circuit together as a robot. Undefined when it has no two motors that could turn wheels. */
export function fitRobot(project: Project, items: Items): Fit | undefined {
  // What lies further to the left on the desk also comes to the left on the robot.
  const parts = project.items
    .map((placed) => ({ placed, item: items.get(placed.item) }))
    .filter((p): p is { placed: Placed; item: Item } => !!p.item)
    .sort((a, b) => a.placed.at[0] - b.placed.at[0] || a.placed.at[1] - b.placed.at[1]);
  const seats = project.drive?.seats ?? {};
  const motors = parts.filter((p) => isWheelMotor(p.item)).slice(0, 4);
  if (motors.length < 2) return undefined;
  const pairs = Math.floor(motors.length / 2);
  const wheels = motors.slice(0, pairs * 2).map(({ placed: { uid } }, i): Wheel => ({ uid, side: i < pairs ? 'left' : 'right', x: pairs === 1 ? 0 : i % 2 ? -58 : 58, flipped: !!seats[uid]?.flipped }));
  const found = parts.flatMap(({ placed, item }) => {
    const kind = eyeOf(item);
    return kind ? [{ uid: placed.uid, item, kind }] : [];
  });
  const servo = parts.find((p) => p.item.works?.as === 'servo')?.placed.uid;
  const counts = new Map<EyeKind, number>();
  const eyes = found.map(({ uid, item, kind }): Eye => {
    const i = counts.get(kind) ?? 0;
    counts.set(kind, i + 1);
    const usual = SPREAD[kind](i, found.filter((f) => f.kind === kind).length);
    const seat = seats[uid];
    return { uid, item, kind, at: seat?.at ?? usual.at, turned: seat?.turned ?? usual.turned };
  });
  const first = servo && eyes.find((e) => e.kind === 'sonar' || e.kind === 'beam');
  if (first) {
    first.neck = servo;
    // The servo hangs in front of the plate.
    if (!seats[first.uid]?.at) first.at = [PLATE.front + 16, 0];
  }
  return { wheels, eyes, ...(first && { neck: servo }) };
}

/** The ready place that suits the sensors of a robot. */
export function placeSuiting({ eyes }: Fit): string {
  const has = (...kinds: EyeKind[]) => eyes.some((e) => kinds.includes(e.kind));
  return has('floor') ? 'line' : has('flame') ? 'fire' : has('light') ? 'lamp' : has('sonar', 'beam') ? 'boxes' : 'room';
}

import type { Point } from '@coff/catalog';
import { YARD_ROOM, type Area, type Free, type GroundKind, type Hill, type Things } from '@coff/project';
import { awayFrom, FIND_SIZES, smooth, within } from '@coff/robot';

// What the editor of a floor does with the things on it. Everything here gives new lists and leaves the old ones alone.

export type Kind = keyof Things;
/** One thing on the floor. */
export interface Picked {
  kind: Kind;
  index: number;
}
/** Every thing that can lie there, as one type. */
type One = NonNullable<Things[Kind]>[number] & { at?: Point; points?: readonly Point[]; turned?: number };

/** From what lies at the bottom to what stands on top. A click takes the topmost. */
export const KINDS = ['areas', 'hills', 'ramps', 'goals', 'stripes', 'finds', 'cubes', 'free', 'walls', 'targets', 'lamps'] as const satisfies readonly Kind[];

/** So many of each are enough for every floor, and the program stays quick with them. */
export const ROOM: Record<Kind, number> = { areas: YARD_ROOM.areas, ramps: YARD_ROOM.ramps, finds: YARD_ROOM.finds, hills: 200, walls: 300, stripes: 100, lamps: 30, cubes: 60, goals: 60, targets: 20, free: 60 };

export const same = (a: Picked, b: Picked): boolean => a.kind === b.kind && a.index === b.index;
export const thingAt = (things: Things, { kind, index }: Picked): One | undefined => things[kind]?.[index] as One | undefined;
const round = (v: number): number => Math.round(v * 10) / 10;
const spot = ([x, y]: Point): Point => [round(x), round(y)];
const radians = (degrees: number): number => (degrees * Math.PI) / 180;
const around = (points: readonly Point[]): { x1: number; y1: number; x2: number; y2: number } => {
  const [xs, ys] = [points.map((p) => p[0]), points.map((p) => p[1])];
  return { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) };
};

/** What a bulb, a candle and the like take on the floor. */
const LAMP = 30;
const FLAT: ReadonlySet<Kind> = new Set<Kind>(['areas', 'goals', 'stripes', 'hills']);

/** The frame of a thing: its middle, half of its sides and how it is turned. */
export interface Frame {
  at: Point;
  half: Point;
  turned: number;
}

export function frameOf(things: Things, pick: Picked): Frame | undefined {
  const one = thingAt(things, pick);
  if (!one) return undefined;
  if (one.points) {
    const { x1, y1, x2, y2 } = around(one.points);
    const edge = 'width' in one ? (one.width as number) / 2 : 0;
    return { at: [(x1 + x2) / 2, (y1 + y2) / 2], half: [(x2 - x1) / 2 + edge, (y2 - y1) / 2 + edge], turned: 0 };
  }
  const at = one.at!;
  const turned = one.turned ?? 0;
  if ('radius' in one) return { at, half: [one.radius, one.radius], turned: 0 };
  if (pick.kind === 'finds') {
    const [w, d] = FIND_SIZES[things.finds![pick.index]!.kind].size;
    return { at, half: [w / 2, d / 2], turned };
  }
  if (!('size' in one)) return { at, half: [LAMP, LAMP], turned: 0 };
  const size = one.size as Point | number;
  if (pick.kind === 'targets') return { at, half: [8, (size as number) / 2], turned: 0 };
  return { at, half: typeof size === 'number' ? [size / 2, size / 2] : [size[0] / 2, size[1] / 2], turned };
}

/** The straight box that holds these things. */
export function boundsOf(things: Things, picks: readonly Picked[]): { x1: number; y1: number; x2: number; y2: number } | undefined {
  const corners = picks.flatMap((p): Point[] => {
    const f = frameOf(things, p);
    if (!f) return [];
    const [cos, sin] = [Math.abs(Math.cos(radians(f.turned))), Math.abs(Math.sin(radians(f.turned)))];
    const [w, h] = [f.half[0] * cos + f.half[1] * sin, f.half[0] * sin + f.half[1] * cos];
    return [[f.at[0] - w, f.at[1] - h], [f.at[0] + w, f.at[1] + h]];
  });
  return corners.length ? around(corners) : undefined;
}

/** Changes some of the things. What `to` gives back takes the place of the old one. */
function each(things: Things, picks: readonly Picked[], to: (one: One, pick: Picked) => One): Things {
  const next = { ...things } as Record<Kind, readonly One[] | undefined>;
  for (const kind of new Set(picks.map((p) => p.kind))) {
    const wanted = new Set(picks.filter((p) => p.kind === kind).map((p) => p.index));
    next[kind] = (things[kind] as readonly One[] | undefined)?.map((one, index) => (wanted.has(index) ? to(one, { kind, index }) : one));
  }
  return next as unknown as Things;
}

const shifted = (one: One, dx: number, dy: number): One => {
  const by = ([x, y]: Point): Point => spot([x + dx, y + dy]);
  const to = (one as { to?: Point }).to;
  return { ...one, ...(one.at && { at: by(one.at) }), ...(one.points && { points: one.points.map(by) }), ...(to && { to: by(to) }) } as One;
};

/** Moves things, but never so far that their middle leaves the floor. */
export function move(things: Things, picks: readonly Picked[], dx: number, dy: number, [w, h]: Point): Things {
  const middles = picks.flatMap((p): Point[] => {
    const at = frameOf(things, p)?.at;
    return at ? [at] : [];
  });
  if (!middles.length) return things;
  const { x1, y1, x2, y2 } = around(middles);
  // What is outside already may come back in.
  const keep = (by: number, low: number, high: number, most: number): number => Math.max(Math.min(-low, 0), Math.min(Math.max(most - high, 0), by));
  return each(things, picks, (one) => shifted(one, keep(dx, x1, x2, w), keep(dy, y1, y2, h)));
}

/** Kinds that look the same from every side stay as they are, only their place changes. */
const ROUND: ReadonlySet<Kind> = new Set<Kind>(['hills', 'lamps', 'goals', 'targets']);

/** Turns things around their common middle, to the left. */
export function turn(things: Things, picks: readonly Picked[], degrees: number): Things {
  const box = boundsOf(things, picks);
  if (!box) return things;
  const only = picks.length === 1 ? frameOf(things, picks[0]!)!.at : undefined;
  const [mx, my] = only ?? [(box.x1 + box.x2) / 2, (box.y1 + box.y2) / 2];
  const [cos, sin] = [Math.cos(radians(degrees)), Math.sin(radians(degrees))];
  const by = ([x, y]: Point): Point => spot([mx + (x - mx) * cos - (y - my) * sin, my + (x - mx) * sin + (y - my) * cos]);
  return each(things, picks, (one, { kind }) => {
    const to = (one as { to?: Point }).to;
    const turned = (((one.turned ?? 0) + degrees) % 360 + 360) % 360;
    return { ...one, ...(one.at && { at: by(one.at) }), ...(one.points && { points: one.points.map(by) }), ...(to && { to: by(to) }), ...(!one.points && !ROUND.has(kind) && { turned: round(turned) }) } as One;
  });
}

/** Without these things. */
export function drop(things: Things, picks: readonly Picked[]): Things {
  const next = { ...things } as Record<Kind, readonly One[] | undefined>;
  for (const kind of new Set(picks.map((p) => p.kind))) {
    const gone = new Set(picks.filter((p) => p.kind === kind).map((p) => p.index));
    next[kind] = (things[kind] as readonly One[] | undefined)?.filter((_, i) => !gone.has(i));
  }
  return next as unknown as Things;
}

export interface Done {
  things: Things;
  picks: Picked[];
  /** Some were left out because there is no room for more of their kind. */
  full?: true;
}

/** Puts new things on the floor and picks them. */
export function add(things: Things, news: readonly { kind: Kind; one: object }[]): Done {
  const next = { ...things } as Record<Kind, readonly object[] | undefined>;
  const picks: Picked[] = [];
  for (const { kind, one } of news) {
    const list = next[kind] ?? [];
    if (list.length >= ROOM[kind]) continue;
    picks.push({ kind, index: list.length });
    next[kind] = [...list, one];
  }
  return { things: picks.length ? (next as unknown as Things) : things, picks, ...(picks.length < news.length && { full: true }) };
}

/** The same once more beside them. */
export function copy(things: Things, picks: readonly Picked[], [dx, dy]: Point): Done {
  return add(things, picks.flatMap((p) => {
    const one = thingAt(things, p);
    return one ? [{ kind: p.kind, one: shifted(one, dx, dy) }] : [];
  }));
}

export type Side = 'left' | 'middle' | 'right' | 'top' | 'centre' | 'bottom';
/** Brings several things into one line. */
export function align(things: Things, picks: readonly Picked[], side: Side): Things {
  const all = boundsOf(things, picks);
  if (!all) return things;
  const across = side === 'left' || side === 'middle' || side === 'right';
  return each(things, picks, (one, pick) => {
    const own = boundsOf(things, [pick])!;
    const [low, high] = across ? [own.x1, own.x2] : [own.y1, own.y2];
    const [from, to] = across ? [all.x1, all.x2] : [all.y1, all.y2];
    const by = side === 'left' || side === 'bottom' ? from - low : side === 'right' || side === 'top' ? to - high : (from + to - low - high) / 2;
    return shifted(one, across ? by : 0, across ? 0 : by);
  });
}

/** Changes numbers or looks of the picked things. What becomes undefined is as it was at first. */
export const change = (things: Things, picks: readonly Picked[], what: object): Things => each(things, picks, (one) => Object.fromEntries(Object.entries({ ...one, ...what }).filter(([, v]) => v !== undefined)) as unknown as One);

/** Makes a thing as wide and as long as this, seen along its own sides. */
export function resize(things: Things, pick: Picked, [w, d]: Point): Things {
  const frame = frameOf(things, pick);
  if (!frame) return things;
  const [wide, deep] = [Math.max(10, round(w)), Math.max(10, round(d))];
  return each(things, [pick], (one) => {
    if (one.points) {
      const { x1, y1, x2, y2 } = around(one.points);
      const [fx, fy] = [x2 - x1 ? wide / (x2 - x1) : 1, y2 - y1 ? deep / (y2 - y1) : 1];
      const [mx, my] = frame.at;
      return { ...one, points: one.points.map(([x, y]) => spot([mx + (x - mx) * fx, my + (y - my) * fy])) } as One;
    }
    if ('radius' in one) return { ...one, radius: Math.max(30, round(Math.max(wide, deep) / 2)) } as One;
    if (!('size' in one)) return one;
    return { ...one, size: typeof one.size === 'number' ? (pick.kind === 'targets' ? deep : Math.max(wide, deep)) : [wide, deep] } as One;
  });
}

/** Kinds with one measure grow around their middle. */
const EVEN: ReadonlySet<Kind> = new Set<Kind>(['hills', 'goals', 'cubes', 'free', 'targets']);

/** Pulls a corner or a side of a thing to a place; the other side stays where it is. `corner`: 1, 0 or -1 along both of its sides. */
export function pull(things: Things, pick: Picked, [cx, cy]: Point, to: Point, step = 1): Things {
  const frame = frameOf(things, pick);
  if (!frame) return things;
  const { at, half, turned } = frame;
  const [cos, sin] = [Math.cos(radians(turned)), Math.sin(radians(turned))];
  const [dx, dy] = [to[0] - at[0], to[1] - at[1]];
  const [u, v] = [dx * cos + dy * sin, dy * cos - dx * sin];
  const even = (size: number): number => Math.max(step, 10, Math.round(size / step) * step);
  if (EVEN.has(pick.kind)) {
    const size = even(2 * Math.max(cx ? Math.abs(u) : 0, cy ? Math.abs(v) : 0));
    return resize(things, pick, [size, size]);
  }
  const [w, d] = [cx ? even(half[0] + cx * u) : 2 * half[0], cy ? even(half[1] + cy * v) : 2 * half[1]];
  // So far its middle goes along with the side that is pulled.
  const [mu, mv] = [cx * (w / 2 - half[0]), cy * (d / 2 - half[1])];
  return each(resize(things, pick, [w, d]), [pick], (one) => shifted(one, mu * cos - mv * sin, mu * sin + mv * cos));
}

/** Lays grounds over the others. */
export function raise(things: Things, picks: readonly Picked[]): Done {
  const chosen = new Set(picks.filter((p) => p.kind === 'areas').map((p) => p.index));
  const all = things.areas ?? [];
  const [under, over] = [all.filter((_, i) => !chosen.has(i)), all.filter((_, i) => chosen.has(i))];
  return over.length ? { things: { ...things, areas: [...under, ...over] }, picks: [...picks.filter((p) => p.kind !== 'areas'), ...over.map((_, i): Picked => ({ kind: 'areas', index: under.length + i }))] } : { things, picks: [...picks] };
}

/** The topmost thing at a place. `near`: millimetres beside it that still count. */
export function hit(things: Things, x: number, y: number, near: number): Picked | undefined {
  for (const kind of [...KINDS].reverse())
    for (let index = (things[kind]?.length ?? 0) - 1; index >= 0; index--) if (touches(things, { kind, index }, x, y, near)) return { kind, index };
  return undefined;
}

function touches(things: Things, pick: Picked, x: number, y: number, near: number): boolean {
  const one = thingAt(things, pick)!;
  if (pick.kind === 'stripes') {
    const { points, closed, width } = things.stripes[pick.index]!;
    return awayFrom(points, !!closed, x, y) <= width / 2 + near;
  }
  if (one.points) return within(one.points, x, y) || awayFrom(one.points, true, x, y) <= near;
  const { at, half, turned } = frameOf(things, pick)!;
  // A hill is taken near its top, or nothing beside it could be picked.
  if (pick.kind === 'hills') return Math.hypot(x - at[0], y - at[1]) <= half[0] * 0.6;
  const [cos, sin] = [Math.cos(radians(turned)), Math.sin(radians(turned))];
  const [u, v] = [(x - at[0]) * cos + (y - at[1]) * sin, (y - at[1]) * cos - (x - at[0]) * sin];
  return Math.abs(u) <= half[0] + near && Math.abs(v) <= half[1] + near;
}

/** Everything whose middle is in this box. */
export const inBox = (things: Things, a: Point, b: Point): Picked[] => {
  const { x1, y1, x2, y2 } = around([a, b]);
  return all(things).filter((p) => {
    const { at: [x, y] } = frameOf(things, p)!;
    return x >= x1 && x <= x2 && y >= y1 && y <= y2;
  });
};

/** Everything, in the order of the list beside the plan. */
export const all = (things: Things): Picked[] => KINDS.flatMap((kind) => (things[kind] ?? []).map((_, index) => ({ kind, index })));
export const isFlat = (kind: Kind): boolean => FLAT.has(kind);

// ─── The round tool for hills and hollows ────────────────────────────────────

export interface Brush {
  radius: number;
  /** Height of what it leaves, below zero for hollows. */
  tall: number;
}

/**
 * Where the tool leaves something on its way. Each dab is a hill of its own. They lie one radius apart: there what one
 * loses in height the next has gained, so that a stroke becomes a ridge that is as high everywhere.
 */
export function dabs(way: readonly Point[], radius: number): Point[] {
  const first = way[0];
  if (!first) return [];
  const spots: Point[] = [first];
  let rest = radius;
  for (let i = 1; i < way.length; i++) {
    let [[x, y], to] = [way[i - 1]!, way[i]!];
    let far = Math.hypot(to[0] - x, to[1] - y);
    while (far >= rest) {
      [x, y] = [x + ((to[0] - x) * rest) / far, y + ((to[1] - y) * rest) / far];
      spots.push([x, y]);
      far -= rest;
      rest = radius;
    }
    rest -= far;
  }
  return spots.map(spot);
}

/** Lays hills along a stroke. */
export const paint = (things: Things, way: readonly Point[], { radius, tall }: Brush): Done => add(things, dabs(way, radius).map((at): { kind: Kind; one: Hill } => ({ kind: 'hills', one: { at, radius, tall } })));

/** Takes away every hill and hollow whose middle the tool has passed. */
export function flatten(things: Things, way: readonly Point[], radius: number): Things {
  const hills = (things.hills ?? []).filter(({ at: [x, y] }) => (way.length === 1 ? Math.hypot(x - way[0]![0], y - way[0]![1]) : awayFrom(way, false, x, y)) > radius);
  return hills.length === (things.hills?.length ?? 0) ? things : { ...things, hills };
}

// ─── Lines that a hand has drawn ─────────────────────────────────────────────

/** Fewer points for the same line: none of those that are left out lies further from it than `far`. */
export function simpler(points: readonly Point[], far: number): Point[] {
  if (points.length < 3) return [...points];
  const keep = new Set([0, points.length - 1]);
  const open: [number, number][] = [[0, points.length - 1]];
  while (open.length) {
    const [from, to] = open.pop()!;
    let [worst, at] = [far, -1];
    for (let i = from + 1; i < to; i++) {
      const away = awayFrom([points[from]!, points[to]!], false, ...points[i]!);
      if (away > worst) [worst, at] = [away, i];
    }
    if (at < 0) continue;
    keep.add(at);
    open.push([from, at], [at, to]);
  }
  return points.filter((_, i) => keep.has(i));
}

/** A line that ends this near to where it began is closed, in millimetres. */
const CLOSES = 90;
/** What a hand has drawn as a smooth track. Undefined when it was only a dot. */
export function trackOf(points: readonly Point[], width: number): Things['stripes'][number] | undefined {
  const few = simpler(points, 6);
  const [first, last] = [few[0], few.at(-1)];
  if (!first || !last || few.length < 2) return undefined;
  const long = few.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - few[i]![0], y - few[i]![1]), 0);
  if (long < 2 * width) return undefined;
  const closed = few.length > 3 && long > 4 * CLOSES && Math.hypot(first[0] - last[0], first[1] - last[1]) < CLOSES;
  const corners = closed ? few.slice(0, -1) : few;
  return { points: smooth(corners, closed, corners.length > 60 ? 4 : 8).map(spot), width, ...(closed && { closed: true as const }) };
}

/** A ready track for who does not draw: round, or a straight line. */
export const loop = ([x, y]: Point, w: number, d: number, width = 20): Things['stripes'][number] => ({ width, closed: true, points: Array.from({ length: 32 }, (_, i) => spot([x + (w / 2) * Math.cos((i * Math.PI) / 16), y + (d / 2) * Math.sin((i * Math.PI) / 16)])) });

/** A piece of another ground. The outline of a hand gets as few corners as it needs. */
export function areaOf(kind: GroundKind, points: readonly Point[]): Area | undefined {
  const few = simpler([...points, points[0]!], 8).slice(0, -1).map(spot);
  if (few.length < 3) return undefined;
  const { x1, y1, x2, y2 } = around(few);
  return x2 - x1 < 15 || y2 - y1 < 15 ? undefined : { kind, points: few.slice(0, YARD_ROOM.corners) };
}
export const boxOf = (a: Point, b: Point): Point[] => {
  const { x1, y1, x2, y2 } = around([a, b]);
  return [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
};

/** What loose things weigh and how high they are, when nobody has said it. */
export const FREE: Record<Free['kind'], { size: number; tall: number; grams: number }> = { ball: { size: 60, tall: 60, grams: 30 }, box: { size: 90, tall: 80, grams: 250 }, can: { size: 66, tall: 115, grams: 350 } };

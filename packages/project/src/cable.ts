import { BANK_SIZE, CHARGER_SIZE, LAPTOP_PORT, LAPTOP_SIZE, PLUG_LENGTH, USB, type Item, type Point, type Shape } from '@coff/catalog';
import { feedOf, type Feed } from './feed.ts';
import { deskBox, toDesk, type Items, type Placed, type Project } from './project.ts';

export type Rect = readonly [x: number, y: number, w: number, h: number];

/** The cable of a board as it lies on the desk, with the computer or the charger at its other end. */
export interface Cable {
  /** Board whose socket it is in. */
  board: string;
  feed: Exclude<Feed, 'none'>;
  /** Plug, cable and source as one thing that can be drawn like every item. */
  placed: Placed;
  item: Item;
  /** Middle of the cable from the source to the plug, on the desk. */
  points: Point[];
  /** Where the computer or the charger lies: left, top, width, height. */
  source: Rect;
  /** The plug, from the socket to the cable. */
  plug: [Point, Point];
}

type Plug = keyof typeof USB;
type Box = Rect;

/** Name under which a cable is drawn and read. */
export const cableId = (board: string): string => `feed:${board}`;
/** Board of a cable, or what was asked for when it is no cable. */
export const boardOfCable = (uid: string): string => (uid.startsWith('feed:') ? uid.slice(5) : uid);

const turn = ([x, y]: Point, degrees: number): Point => {
  const [s, c] = [Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)];
  return [x * c - y * s, x * s + y * c];
};
const go = ([x, y]: Point, [dx, dy]: Point, far: number): Point => [x + dx * far, y + dy * far];

/** Opening of the socket on the board and the way out of it, in degrees clockwise from the bottom. */
export function mouthOf(item: Item): { at: Point; rot: number; type: Plug } {
  const [w, h] = item.size;
  const sockets = item.drawing.filter((s) => s.use === 'usb');
  // Boards with two of them: the one for the power, or the one behind which the serial line of the program is.
  const socket = sockets.find((s) => s.id === 'power') ?? sockets.find((s) => /uart|st-?link|\bcom\b/i.test(s.title?.en ?? '')) ?? sockets[0];
  if (socket) {
    const type = socket.type as Plug;
    const rot = socket.rot ?? 0;
    return { at: go(socket.at, turn([0, 1], rot), USB[type][1] / 2), rot, type };
  }
  // A socket on the back or in a wall. The cable comes out at the edge next to it.
  const near = item.drawing.find((s) => s.id === 'usb')?.at ?? [w / 2, h];
  const [rot] = ([[0, h - near[1]], [90, near[0]], [180, near[1]], [270, w - near[0]]] as const).reduce((a, b) => (b[1] < a[1] - 0.01 ? b : a));
  const at: Point = rot === 0 ? [near[0], h] : rot === 180 ? [near[0], 0] : rot === 90 ? [0, near[1]] : [w, near[1]];
  const type = (['micro', 'mini', 'b'] as const).find((t) => item.features?.some((f) => f.what === `usb-${t}`)) ?? 'c';
  return { at, rot, type };
}

/** A bow from one end to the other that leaves both of them straight. */
function bow(from: Point, out: Point, to: Point, into: Point): Point[] {
  const k = Math.max(9, Math.hypot(to[0] - from[0], to[1] - from[1]) * 0.45);
  const [b, c] = [go(from, out, k), go(to, into, k)];
  return Array.from({ length: 29 }, (_, i): Point => {
    const t = i / 28;
    const [p, q, r, s] = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3];
    return [p * from[0] + q * b[0] + r * c[0] + s * to[0], p * from[1] + q * b[1] + r * c[1] + s * to[1]];
  });
}

const overlap = (a: Box, b: Box): number => Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
const inside = ([x, y]: Point, b: Box): boolean => x > b[0] && y > b[1] && x < b[0] + b[2] && y < b[1] + b[3];
const around = (points: readonly Point[], more: number): Box => {
  const [xs, ys] = [points.map((p) => p[0]), points.map((p) => p[1])];
  const [x, y] = [Math.min(...xs) - more, Math.min(...ys) - more];
  return [x, y, Math.max(...xs) + more - x, Math.max(...ys) + more - y];
};
const both = (a: Box, b: Box): Box => around([[a[0], a[1]], [a[0] + a[2], a[1] + a[3]], [b[0], b[1]], [b[0] + b[2], b[1] + b[3]]], 0);

const LOOKS = { computer: 'laptop', charger: 'wall-charger', bank: 'power-bank' } as const;

/** One way to put the cable into the thing at its other end: the place of the socket seen from the middle, and the way out there. */
interface End {
  port: Point;
  into: Point;
  size: readonly [number, number];
  rot: number;
}

/** Ways that the other end lies from the plug: straight on, and to the side. */
const AHEAD = [16, 26, 40, 60, 90, 130];
const ASIDE = [0, 14, -14, 30, -30, 50, -50, 75, -75, 110, -110];

/** Millimetres that a plug lies before its socket after somebody pulled it out. */
const PULLED = 11;

let last: { items: Items; list: readonly Placed[]; wires: Project['wires']; pulled: string; cables: Cable[] } | undefined;

/** `lift`: millimetres from the table to the upper side of a board, for the drawing in space. `pulled`: boards whose plug is out, with commas between them. */
export function cablesOf(project: Project, items: Items, lift?: (placed: Placed, item: Item) => number, pulled = ''): Cable[] {
  // The flat desk asks again with every change of the project, also while somebody only types a program.
  if (!lift && last?.items === items && last.wires === project.wires && last.pulled === pulled && sameplaces(last.list, project.items)) return last.cables;
  const taken: Box[] = project.items.flatMap((p) => {
    const item = items.get(p.item);
    return item ? [deskBox(p, item)] : [];
  });
  const places = new Map(project.items.map((p) => [p.uid, p]));
  // A wire counts as a straight line; the bow it is drawn in lies near that.
  const strung = project.wires.flatMap(({ from, to }): Point[] => {
    const [a, b] = [from, to].map(([uid, id]) => {
      const placed = places.get(uid);
      const item = placed && items.get(placed.item);
      const pin = item?.pins.find((p) => p.id === id);
      return pin && toDesk(placed!, item!, pin.at);
    });
    return a && b ? Array.from({ length: 9 }, (_, i) => go(a, [b[0] - a[0], b[1] - a[1]], (i + 0.5) / 9)) : [];
  });
  const cables: Cable[] = [];
  const loose = new Set(pulled.split(','));
  for (const placed of project.items) {
    const item = items.get(placed.item);
    if (item?.kind !== 'board') continue;
    const feed = feedOf(project, items, placed);
    if (feed === 'none') continue;
    const mouth = mouthOf(item);
    const rot = (mouth.rot + placed.rot) % 360;
    const out = turn([0, 1], rot);
    const side: Point = [-out[1], out[0]];
    const start = go(toDesk(placed, item, mouth.at), out, PLUG_LENGTH - 1.8);
    // Where the cable goes into the source, seen from its middle, and the way out there.
    const ends: End[] =
      feed === 'charger'
        ? [{ port: [0, CHARGER_SIZE[1] / 2], into: [0, 1], size: CHARGER_SIZE, rot: 0 }]
        : feed === 'computer'
          ? ([-1, 1] as const).map((s) => ({ port: [(s * LAPTOP_SIZE[0]) / 2, LAPTOP_PORT], into: [s, 0], size: LAPTOP_SIZE, rot: 0 }))
          : [0, 90, 180, 270].map((rot) => ({ port: turn([0, -BANK_SIZE[1] / 2], rot), into: turn([0, -1], rot), size: rot % 180 ? [BANK_SIZE[1], BANK_SIZE[0]] : BANK_SIZE, rot }));
    const all = taken.reduce(both);
    let best: { cost: number; box: Box; points: Point[]; rot: number; end: Point; into: Point } | undefined;
    for (const { port, into, size: [w, h], rot } of ends)
      for (const ahead of AHEAD)
        for (const aside of ASIDE) {
          const end = go(go(start, out, ahead), side, aside);
          const box: Box = [end[0] - port[0] - w / 2, end[1] - port[1] - h / 2, w, h];
          const grown: Box = [box[0] - 4, box[1] - 4, w + 8, h + 8];
          const points = bow(start, out, end, into);
          const room = both(all, box);
          let cost = ahead + Math.abs(aside) * 0.8 + (room[2] - all[2] + room[3] - all[3]) * 0.6;
          for (const t of taken) cost += overlap(grown, t) * 2;
          cost += strung.filter((p) => inside(p, grown)).length * 25;
          // It goes in from the front and does not run under its own computer or under other parts.
          cost += points.slice(2, -2).filter((p) => inside(p, box)).length * 40;
          cost += points.filter((p) => taken.some((t) => inside(p, t))).length * 12;
          if (!best || cost < best.cost) best = { cost, box, points, rot, end, into };
        }
    const { box, end, into } = best!;
    // The computer stays where it is when the plug comes out.
    const slack = loose.has(placed.uid) ? PULLED : 0;
    const from = go(start, out, slack);
    const plug = go(from, out, -PLUG_LENGTH / 2);
    const points = slack ? bow(from, out, end, into) : best!.points;
    const middleOf: Point = [box[0] + box[2] / 2, box[1] + box[3] / 2];
    taken.push(box, around(points, 1));
    const frame = both(both(box, around(points, 2.4)), around([plug, from, toDesk(placed, item, mouth.at)], 8));
    const here = ([x, y]: Point): [number, number] => [round(x - frame[0]), round(y - frame[1])];
    const middle: [number, number] = [round(frame[2] / 2), round(frame[3] / 2)];
    const height = lift && lift(placed, item) + USB[mouth.type][2] / 2;
    const drawing: Shape[] = [
      { use: 'cable', at: middle, points: points.map((p) => here(p)).map(([x, y]) => [round(x - middle[0]), round(y - middle[1])]), color: '#2a3136', width: 3.4, z: 2, ...(height !== undefined && { from: height }) },
      { use: LOOKS[feed], at: here(middleOf), rot: best!.rot },
      { use: 'usb-plug', at: here(plug), rot, type: mouth.type, ...(height !== undefined && { z: height }) },
    ];
    const drawn: Item = {
      format: 1,
      id: `feed/${JSON.stringify(drawing)}`,
      kind: 'part',
      brand: '',
      name: '',
      title: { tr: '', en: '' },
      category: 'tool',
      summary: { tr: '', en: '' },
      size: [round(frame[2]), round(frame[3])],
      pins: [],
      drawing,
      limits: {},
      sources: [],
    } as unknown as Item;
    cables.push({ board: placed.uid, feed, item: drawn, placed: { uid: cableId(placed.uid), item: drawn.id, at: [frame[0], frame[1]], rot: 0 }, points: [...points].reverse(), source: box, plug: [go(from, out, 1.8 - PLUG_LENGTH), from] });
  }
  if (!lift) last = { items, list: project.items, wires: project.wires, pulled, cables };
  return cables;
}

const round = (v: number): number => Math.round(v * 100) / 100;

const sameplaces = (a: readonly Placed[], b: readonly Placed[]): boolean =>
  a === b || (a.length === b.length && a.every((p, i) => p === b[i] || (p.uid === b[i]!.uid && p.item === b[i]!.item && p.at === b[i]!.at && p.rot === b[i]!.rot && p.feed === b[i]!.feed && p.props === b[i]!.props)));

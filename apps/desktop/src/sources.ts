import type { Target } from '@coff/canvas';
import { limitOf, type Item, type Point } from '@coff/catalog';
import { batteriesFor, deskBox, feedersOf, feedOf, freshId, givesPower, hasSocket, type Feed, toDesk, type Items, type Placed, type Project } from '@coff/project';

/** Sources of the catalogue that a person can put on the desk, the usual ones first. */
export const BATTERIES = [
  { id: 'generic/battery-9v', volts: 9 },
  { id: 'generic/battery-aa-4', volts: 6 },
  { id: 'generic/battery-holder-18650-2s', volts: 7.4 },
  { id: 'generic/battery-holder-18650', volts: 3.7 },
] as const;
export const SOURCES = [...BATTERIES.map((b) => b.id), 'korad/ka3005d', 'mean-well/gst25a12-p1j'];

/** One thing on the desk that gives power, and how it is called in a word. */
export interface Source {
  what: Exclude<Feed, 'none'> | 'battery' | 'supply';
  target: Target;
}

/** Everything on the desk that power comes from. */
export function sourcesOn(project: Project, items: Items): Source[] {
  return project.items.flatMap((placed): Source[] => {
    const item = items.get(placed.item);
    if (!item) return [];
    if (item.kind === 'board') {
      const feed = feedOf(project, items, placed);
      return feed === 'none' ? [] : [{ what: feed, target: { type: 'feed', uid: placed.uid } }];
    }
    if (item.category !== 'power' || !givesPower(item)) return [];
    return [{ what: /batter|18650/.test(item.id) ? 'battery' : 'supply', target: { type: 'item', uid: placed.uid } }];
  });
}

/** The project with another cable in the socket of this board. */
export function withFeed(project: Project, uid: string, feed: Feed): Project {
  return { ...project, items: project.items.map((i) => (i.uid === uid ? { ...i, feed } : i)) };
}

/** The battery of the catalogue that suits this board, and the pin it goes to. */
export const batteryFor = (item: Item): { id: string; pin: string } | undefined => batteriesFor(item, BATTERIES)[0];

/** Millimetres between the battery and what lies next to it. */
const GAP = 14;

/** A free place for a battery: next to the board, with its plus as near to the input as it gets. */
function placeFor(uid: string, battery: Item, plus: Point, goal: Point, board: Placed, project: Project, items: Items): Placed {
  const [w, h] = battery.size;
  const [x, y, bw, bh] = deskBox(board, items.get(board.item)!);
  const taken = project.items.flatMap((p) => (items.has(p.item) ? [deskBox(p, items.get(p.item)!)] : []));
  const free = (at: Point) => taken.every(([tx, ty, tw, th]) => at[0] + w + GAP / 2 <= tx || at[1] + h + GAP / 2 <= ty || at[0] - GAP / 2 >= tx + tw || at[1] - GAP / 2 >= ty + th);
  const along = Array.from({ length: 13 }, (_, i) => i / 12);
  const spots = [0, 1, 2, 3].flatMap((far) => {
    const out = GAP + far * 30;
    return along.flatMap((t): Point[] => [
      [x + t * (bw - w), y + bh + out],
      [x + t * (bw - w), y - out - h],
      [x - out - w, y + t * (bh - h)],
      [x + bw + out, y + t * (bh - h)],
    ]);
  });
  // A wire that runs over the board or a part costs as much as a detour around it.
  const away = (at: Point) => {
    const from: Point = [at[0] + plus[0], at[1] + plus[1]];
    const over = Array.from({ length: 11 }, (_, i) => (i + 0.5) / 12).filter((t) => {
      const [px, py] = [from[0] + (goal[0] - from[0]) * t, from[1] + (goal[1] - from[1]) * t];
      return taken.some(([tx, ty, tw, th]) => px > tx + 3 && py > ty + 3 && px < tx + tw - 3 && py < ty + th - 3);
    });
    return Math.hypot(from[0] - goal[0], from[1] - goal[1]) + over.length * 15;
  };
  const best = spots.filter(free).sort((a, b) => away(a) - away(b))[0];
  const all = taken.map(([tx, , tw]) => tx + tw);
  return { uid, item: battery.id, at: best ?? [Math.max(...all) + GAP, y], rot: 0 };
}

/** Puts a battery on the desk and wires it to the board, whose cable is taken out. */
export function withBattery(project: Project, items: Items, board: Placed, pin: string, battery: Item): Project {
  const uid = freshId(project, 'i');
  const [plus, minus] = [battery.pins.find((p) => p.kind === 'rail')!, battery.pins.find((p) => p.kind === 'ground')!];
  const item = items.get(board.item)!;
  const goal = item.pins.find((p) => p.id === pin)!.at;
  const [ground] = item.pins.filter((p) => p.kind === 'ground').sort((a, b) => Math.hypot(a.at[0] - goal[0], a.at[1] - goal[1]) - Math.hypot(b.at[0] - goal[0], b.at[1] - goal[1]));
  const placed = placeFor(uid, battery, plus.at, toDesk(board, item, goal), board, project, items);
  // Without a word about its cable the battery decides from now on.
  const plain = project.items.map((i) => {
    if (i.uid !== board.uid) return i;
    const { feed: _, ...rest } = i;
    return rest;
  });
  let next: Project = { ...project, items: [...plain, placed] };
  for (const [from, to, color] of [[plus.id, pin, 'red'], [minus.id, ground!.id, 'black']] as const) next = { ...next, wires: [...next.wires, { id: freshId(next, 'w'), from: [uid, from], to: [board.uid, to], color }] };
  return next;
}

/** Why a board without a cable is off. */
export type Off = { why: 'no-cable' | 'nothing' } | { why: 'weak'; pin: string; volts: number; least: number };

export function whyOff(project: Project, items: Items, placed: Placed, volts: (pin: string) => number | undefined): Off {
  const item = items.get(placed.item)!;
  const ways = feedersOf(project, items, placed.uid);
  if (!ways.length) return { why: 'no-cable' };
  for (const { pin } of ways) {
    const now = volts(pin);
    if (now === undefined || now < 0.4) continue;
    const p = item.pins.find((x) => x.id === pin)!;
    return { why: 'weak', pin, volts: now, least: (p.kind === 'supply' ? limitOf(item, 'supplyVoltsMin', { pin: p })?.value : undefined) ?? p.volts ?? 5 };
  }
  return { why: 'nothing' };
}

export { hasSocket };

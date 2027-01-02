import { place, type Item, type Pin, type Point, type PropValues, type Text } from '@coff/catalog';
import { readBends, WAYS, type Bends, type Way } from './bends.ts';
import { readDrive, type Drive } from './drive.ts';
import { FEEDS, type Feed } from './feed.ts';
import { readChips, type ChipFiles } from './own-form.ts';
import { readCard, type CardFile } from './card.ts';
import { OTHER_LANGUAGES, readFiles, readLibraries, type OtherLanguage, type OwnLibrary, type ProgramFile } from './files.ts';
import { readOptions, type Options } from './options.ts';
import { readScene, type Scene } from './scene.ts';
import { readScope, type Scope } from './scope.ts';

export type Turn = 0 | 90 | 180 | 270;

/** An item standing on the desk. */
export interface Placed {
  uid: string;
  /** Id in the catalogue. */
  item: string;
  /** Top left corner of the unturned item, in millimetres on the desk. The item turns around its middle. */
  at: Point;
  rot: Turn;
  /** Name given by the user. */
  name?: string;
  props?: PropValues;
  /** Program of a board. */
  code?: string;
  /** Further files of the program, in the order of their names. */
  files?: ProgramFile[];
  /** Files that lie on this memory card when the power comes on. */
  stored?: CardFile[];
  /** What its program saves is still there after the power was off and the project was closed. On a card, `stored` holds it. */
  keeps?: true;
  /** What the program of this board saved, or the time of this clock. Only together with `keeps`. */
  kept?: CardFile[];
  /** How the board is set before a program goes onto it: clock, memory, how the flash is shared. Only what differs from the usual. */
  options?: Options;
  /** Language of the program. Without it, it is an Arduino sketch. */
  language?: OtherLanguage;
  /** What the USB socket of a board is plugged into. Without it the circuit decides: a board with a battery on its input has no cable. */
  feed?: Feed;
  /** Keys of the keyboard that press its buttons while the power is on, by the place a hand holds: { 'press:0': 'a' }. */
  keys?: Record<string, string>;
}

export type End = [uid: string, pin: string];

export interface Wire {
  id: string;
  from: End;
  to: End;
  color: WireColor;
  /** How it lies. Without it, like the other wires of the desk. */
  way?: Way;
  /** Corners that somebody set by hand. Without them a wire in straight lines finds its way by itself. */
  bends?: Bends;
}

export const WIRE_COLORS = ['red', 'black', 'yellow', 'green', 'blue', 'orange', 'purple', 'white'] as const;
export type WireColor = (typeof WIRE_COLORS)[number];

/** Contents of a .coff file. */
export interface Project {
  format: 1;
  name: string;
  items: Placed[];
  wires: Wire[];
  /** How wires lie that say nothing themselves. Without it they hang in a curve. */
  way?: Way;
  /** The circuit is a robot, and this is where it drives. */
  drive?: Drive;
  /** The circuit works in an everyday place, and this is which one. */
  scene?: Scene;
  /** Chips of one's own, by the name that stands behind `own/` in the items. */
  chips?: Record<string, ChipFiles>;
  /** Libraries that are not built in. The programs of all boards can use them. */
  libraries?: OwnLibrary[];
  /** How the oscilloscope is set. */
  scope?: Scope;
}

/** Items by catalogue id. */
export type Items = ReadonlyMap<string, Item>;

export const emptyProject = (name: string): Project => ({ format: 1, name, items: [], wires: [] });

/** Grid of breadboards and pin headers. */
export const GRID = 2.54;

/** Turns a point of the item into desk coordinates. */
export function toDesk(p: Placed, item: Item, [x, y]: Point): Point {
  const [w, h] = item.size;
  return place([x - w / 2, y - h / 2], [p.at[0] + w / 2, p.at[1] + h / 2], p.rot);
}

/** Turns a desk point into coordinates of the item. */
export function toItem(p: Placed, item: Item, [x, y]: Point): Point {
  const [w, h] = item.size;
  const [u, v] = place([x - p.at[0] - w / 2, y - p.at[1] - h / 2], [0, 0], -p.rot);
  return [u + w / 2, v + h / 2];
}

/** Area on the desk: x, y, width, height. */
export function deskBox(p: Placed, item: Item): [number, number, number, number] {
  const [w, h] = item.size;
  const [cx, cy] = [p.at[0] + w / 2, p.at[1] + h / 2];
  const [bw, bh] = p.rot % 180 ? [h, w] : [w, h];
  return [cx - bw / 2, cy - bh / 2, bw, bh];
}

const SIDE = { right: 0, bottom: 90, left: 180, top: 270 } as const;

/** Direction in which a wire leaves a pin, in degrees on the desk; undefined when the pin has no side. */
export const pinDirection = (p: Placed, pin: Pin): number | undefined => (pin.side ? (SIDE[pin.side] + p.rot) % 360 : undefined);

/** Half holes count too: such boards are used with pins soldered on. */
const plugs = (pin: Pin): boolean => pin.style === undefined || pin.style === 'header' || pin.style === 'lead' || pin.style === 'castellated';

const legs = new WeakMap<Item, readonly Pin[]>();

/** Pins that go into a breadboard. A board stands on its two long rows: nobody solders legs to the pins along its short side, because they would be joined with others. */
function legsInto(item: Item): readonly Pin[] {
  const known = legs.get(item);
  if (known) return known;
  let all: readonly Pin[] = item.pins.filter(plugs);
  if (item.kind === 'board') {
    // Boards with bare holes come with two strips of legs to solder in.
    const could = item.pins.filter((pin) => plugs(pin) || pin.style === 'hole');
    for (const way of [0, 1] as const) {
      const rows = new Map<number, Pin[]>();
      for (const pin of could) rows.set(Math.round(pin.at[way] * 10), [...(rows.get(Math.round(pin.at[way] * 10)) ?? []), pin]);
      // Of two rows side by side on each edge the outer ones get the legs.
      const long = [...rows].filter(([, pins]) => pins.length >= 6);
      const pair = long.flatMap((one, i) => long.slice(i + 1).map((two) => ({ pins: [...one[1], ...two[1]], gap: Math.abs(one[0] - two[0]) / 10 }))).filter(({ gap }) => gap > 7 && gap < 28).sort((a, b) => b.pins.length - a.pins.length || b.gap - a.gap)[0];
      if (pair) {
        const both = new Set(pair.pins);
        all = could.filter((pin) => both.has(pin));
        break;
      }
    }
  }
  legs.set(item, all);
  return all;
}

/** Breadboard holes under the pins of an item: [pin of the item, hole]. */
export function pluggedHoles(p: Placed, item: Item, board: Placed, boardItem: Item): [string, string][] {
  const holes = holeIndex(boardItem);
  if (!holes || p.uid === board.uid) return [];
  const out: [string, string][] = [];
  for (const pin of legsInto(item)) {
    const hole = holes.near(toItem(board, boardItem, toDesk(p, item, pin.at)));
    if (hole) out.push([pin.id, hole]);
  }
  return out;
}

/** The holes of this breadboard that something is in, each with who came first and how many more came. */
export function usedHoles(project: Project, items: Items, board: Placed, boardItem: Item): Map<string, End[]> {
  const used = new Map<string, End[]>();
  const put = (hole: string, who: End) => used.set(hole, [...(used.get(hole) ?? []), who]);
  for (const p of project.items) {
    const item = items.get(p.item);
    if (item && item.category !== 'breadboard') for (const [pin, hole] of pluggedHoles(p, item, board, boardItem)) put(hole, [p.uid, pin]);
  }
  for (const { from, to } of project.wires)
    for (const [one, other] of [[from, to], [to, from]] as const) if (one[0] === board.uid) put(one[1], other);
  return used;
}

/** A hole takes one wire or one leg. This is the end itself, or the closest free hole that is joined with it when something is in there already. */
export function freeHole(project: Project, items: Items, end: End): End {
  const board = project.items.find((p) => p.uid === end[0]);
  const item = board && items.get(board.item);
  if (!board || item?.category !== 'breadboard') return end;
  const used = usedHoles(project, items, board, item);
  const at = new Map(item.pins.map((p) => [p.id, p.at]));
  const here = at.get(end[1]);
  if (!here || !used.has(end[1])) return end;
  const far = (id: string) => Math.hypot(at.get(id)![0] - here[0], at.get(id)![1] - here[1]);
  const free = (item.joined?.find((g) => g.includes(end[1])) ?? []).filter((id) => !used.has(id) && at.has(id)).sort((a, b) => far(a) - far(b))[0];
  return free === undefined ? end : [end[0], free];
}

interface HoleIndex {
  near(at: Point): string | undefined;
  /** Middle of the closest hole within a reach. */
  closest(at: Point, reach: number): Point | undefined;
}

const indexes = new WeakMap<Item, HoleIndex | null>();

function holeIndex(item: Item): HoleIndex | null {
  const known = indexes.get(item);
  if (known !== undefined) return known;
  // A breadboard for soldering has holes instead of contacts.
  const holes = item.pins.filter((p) => p.style === 'contact' || (p.style === 'hole' && item.category === 'breadboard'));
  if (!holes.length) {
    indexes.set(item, null);
    return null;
  }
  const cells = new Map<string, Pin[]>();
  const cell = (v: number) => Math.floor(v / GRID);
  for (const p of holes) {
    const k = `${cell(p.at[0])},${cell(p.at[1])}`;
    const list = cells.get(k);
    if (list) list.push(p);
    else cells.set(k, [p]);
  }
  const find = ([x, y]: Point, reach: number): Pin | undefined => {
    let best: Pin | undefined;
    let bestD = reach;
    // Neighbours are counted in whole cells: adding millimetres could step over one by a rounding error.
    for (const dx of [-1, 0, 1])
      for (const dy of [-1, 0, 1])
        for (const p of cells.get(`${cell(x) + dx},${cell(y) + dy}`) ?? []) {
          const d = Math.hypot(p.at[0] - x, p.at[1] - y);
          if (d <= bestD) {
            bestD = d;
            best = p;
          }
        }
    return best;
  };
  const index: HoleIndex = { near: (at) => find(at, 0.7)?.id, closest: (at, reach) => find(at, reach)?.at };
  indexes.set(item, index);
  return index;
}

/**
 * Where an item comes to rest when it is dropped: in the holes of a breadboard when its pins are close
 * to some, otherwise on the half grid.
 */
export function snap(p: Placed, item: Item, project: Project, items: Items): Point {
  const lead = legsInto(item);
  for (const other of project.items) {
    const board = items.get(other.item);
    const holes = board && holeIndex(board);
    if (!board || !holes || other.uid === p.uid || !lead.length) continue;
    for (const pin of lead) {
      const here = toDesk(p, item, pin.at);
      const hole = holes.closest(toItem(other, board, here), GRID * 0.75);
      if (!hole) continue;
      const there = toDesk(other, board, hole);
      return [round(p.at[0] + there[0] - here[0]), round(p.at[1] + there[1] - here[1])];
    }
  }
  const step = GRID / 2;
  return [round(Math.round(p.at[0] / step) * step), round(Math.round(p.at[1] / step) * step)];
}

export const round = (v: number): number => Math.round(v * 1000) / 1000 + 0;

/** Ends a new wire on another one: a joint cuts that one in two at this place, and all three meet there. */
export function joinWires(project: Project, joint: Item, from: End, onto: string, at: Point): Project {
  const wire = project.wires.find((w) => w.id === onto);
  const pin = joint.pins[0];
  if (!wire || !pin) return project;
  const uid = freshId(project, 'i');
  const placed: Placed = { uid, item: joint.id, at: [round(at[0] - pin.at[0]), round(at[1] - pin.at[1])], rot: 0 };
  let next: Project = { ...project, items: [...project.items, placed], wires: project.wires.map((w) => (w === wire ? { ...withoutBends(w), to: [uid, pin.id] } : w)) };
  for (const end of [wire.to, from]) next = { ...next, wires: [...next.wires, { id: freshId(next, 'w'), from: [uid, pin.id], to: end, color: wire.color, ...(wire.way && { way: wire.way }) }] };
  return next;
}

/** The same wire looking for its own way again. */
export function withoutBends(wire: Wire): Wire {
  const { bends: _, ...rest } = wire;
  return rest;
}

/** The same circuit with these wires, or all of them, in this way. What was pulled by hand is kept as long as the lines are straight. */
export function laid(project: Project, way: Way, ids?: ReadonlySet<string>): Project {
  const { way: _, ...rest } = project;
  const common = ids ? (project.way ?? 'curve') : way;
  const wires = project.wires.map((w) => {
    if (ids && !ids.has(w.id)) return w;
    const { way: _own, bends, ...bare } = w;
    return { ...bare, ...(way !== common && { way }), ...(bends && way === 'square' && { bends }) };
  });
  return { ...rest, wires, ...(common !== 'curve' && { way: common }) };
}

/** All wires in straight lines, each one finding its way anew around what lies there now. */
export const tidied = (project: Project): Project => laid({ ...project, wires: project.wires.map(withoutBends) }, 'square');

/** Short id that is not used in the project yet. */
export function freshId(project: Project, prefix: string): string {
  const used = new Set([...project.items.map((i) => i.uid), ...project.wires.map((w) => w.id)]);
  for (let i = 1; ; i++) if (!used.has(`${prefix}${i}`)) return `${prefix}${i}`;
}

/** The same circuit with this wire in another colour. */
export const painted = (project: Project, id: string, color: WireColor): Project => ({ ...project, wires: project.wires.map((w) => (w.id === id ? { ...w, color } : w)) });

/** The same board with a program in this language. */
export function withLanguage(placed: Placed, language: 'arduino' | OtherLanguage): Placed {
  const { language: _, ...rest } = placed;
  return language === 'arduino' ? rest : { ...rest, language };
}

/** More than anybody puts on a desk. A hostile file with more would hold the page for minutes, and a part further away, in millimetres, would never be found. */
const ROOM = { items: 10_000, wires: 50_000, away: 1e6 } as const;

/** What lies around the circuit and can be left out when it is broken, with its names for a person. */
const AROUND: Record<'drive' | 'scene' | 'scope', Text> = {
  drive: { tr: 'robotun yeri ve zemini (drive)', en: 'the floor of the robot (drive)' },
  scene: { tr: 'gündelik yer (scene)', en: 'the everyday place (scene)' },
  scope: { tr: 'osiloskobun ayarları (scope)', en: 'the settings of the oscilloscope (scope)' },
};
/** What a person hears when parts of a file were left out. */
export const leftOut = (broken: readonly Text[]): Text => ({
  tr: `Devre açıldı, ama dosyanın şu bölümü okunamadı ve alınmadı: ${broken.map((b) => b.tr).join(', ')}.`,
  en: `The circuit is open, but this part of the file could not be read and was left out: ${broken.map((b) => b.en).join(', ')}.`,
});

/** Reads a .coff file. Throws an Error whose message names the problem. What is broken around the circuit is left out and named in `broken`; without that list it is an error as well. */
export function readProject(text: string, broken?: Text[]): Project {
  const around = <K extends keyof typeof AROUND>(key: K, value: unknown, read: (v: unknown) => NonNullable<Project[K]>): Pick<Project, K> | undefined => {
    if (value === undefined) return undefined;
    try {
      return { [key]: read(value) } as Pick<Project, K>;
    } catch (e) {
      if (!broken) throw e;
      broken.push(AROUND[key]);
      return undefined;
    }
  };
  const data = JSON.parse(text) as Project;
  if (typeof data !== 'object' || data === null || data.format !== 1) throw new Error('format');
  if (typeof data.name !== 'string' || !Array.isArray(data.items) || !Array.isArray(data.wires)) throw new Error('structure');
  if (data.items.length > ROOM.items || data.wires.length > ROOM.wires) throw new Error('too big');
  const number = (v: unknown) => typeof v === 'number' && Math.abs(v) <= ROOM.away;
  const uids = new Set<string>();
  for (const i of data.items) {
    if (typeof i.uid !== 'string' || typeof i.item !== 'string' || !Array.isArray(i.at) || !number(i.at[0]) || !number(i.at[1])) throw new Error('structure');
    if (![0, 90, 180, 270].includes(i.rot) || uids.has(i.uid)) throw new Error('structure');
    for (const words of [i.name, i.code]) if (words !== undefined && typeof words !== 'string') throw new Error('structure');
    if (i.language !== undefined && !OTHER_LANGUAGES.includes(i.language)) throw new Error('structure');
    if (i.files !== undefined) i.files = readFiles(i.files);
    if (i.stored !== undefined) i.stored = readCard(i.stored);
    if (i.keeps !== true) delete i.keeps;
    if (i.kept !== undefined) i.kept = readCard(i.kept);
    if (i.options !== undefined) i.options = readOptions(i.options);
    if (i.feed !== undefined && !FEEDS.includes(i.feed)) throw new Error('structure');
    if (i.props !== undefined && (typeof i.props !== 'object' || i.props === null || Array.isArray(i.props))) throw new Error('structure');
    if (i.keys !== undefined && (typeof i.keys !== 'object' || i.keys === null || Object.values(i.keys).some((k) => typeof k !== 'string'))) throw new Error('structure');
    uids.add(i.uid);
  }
  const wires = data.wires.filter((w) => {
    if (![w?.from, w?.to].every((end) => Array.isArray(end) && typeof end[1] === 'string')) throw new Error('structure');
    return uids.has(w.from[0]) && uids.has(w.to[0]);
  });
  const project: Project = { format: 1, name: data.name, items: data.items, wires: [], ...(data.way !== undefined && WAYS.includes(data.way) && { way: data.way }), ...around('drive', data.drive, readDrive), ...around('scene', data.scene, readScene), ...(data.chips !== undefined && { chips: readChips(data.chips) }), ...(data.libraries !== undefined && { libraries: readLibraries(data.libraries) }), ...around('scope', data.scope, readScope) };
  const ids = new Set(uids);
  const given = new Set<unknown>(wires.map((w) => w.id));
  let n = 0;
  const fresh = (): string => {
    while (ids.has(`w${++n}`) || given.has(`w${n}`));
    return `w${n}`;
  };
  for (const w of wires) {
    // Every wire needs an id of its own, or the desk would draw only one of them.
    const own = typeof w.id === 'string' && !ids.has(w.id);
    const id = own ? w.id : fresh();
    ids.add(id);
    project.wires.push({ id, from: w.from, to: w.to, color: WIRE_COLORS.includes(w.color) ? w.color : 'green', ...(WAYS.includes(w.way!) && { way: w.way! }), ...(w.bends !== undefined && { bends: readBends(w.bends, ROOM.away) }) });
  }
  return project;
}

export const writeProject = (p: Project): string => `${JSON.stringify(p, null, 1)}\n`;

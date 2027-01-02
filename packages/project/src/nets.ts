import { propOf, type Item, type Pin } from '@coff/catalog';
import { deskBox, pluggedHoles, type Items, type Placed, type Project } from './project.ts';

/** A pin of an item on the desk. */
export interface Contact {
  placed: Placed;
  item: Item;
  pin: Pin;
}

export interface Net {
  id: number;
  contacts: Contact[];
}

export interface Nets {
  /** Only nets that reach two items or more, or hold a wire. */
  list: Net[];
  of(uid: string, pin: string): Net | undefined;
}

export const pinKey = (uid: string, pin: string): string => `${uid} ${pin}`;

interface Layout {
  /** Position of each pin in the list of the item. */
  index: Map<string, number>;
  /** Positions of pins that are connected inside the item. */
  joined: number[][];
  /** The same for jumpers and solder bridges, each with the setting that closes it. */
  bridges: { prop: string; at: string; group: number[] }[];
}

const layouts = new WeakMap<Item, Layout>();

function layoutOf(item: Item): Layout {
  let made = layouts.get(item);
  if (!made) {
    const index = new Map(item.pins.map((p, i) => [p.id, i]));
    const places = (ids: readonly string[]) => ids.flatMap((id) => index.get(id) ?? []);
    made = { index, joined: (item.joined ?? []).map(places), bridges: (item.bridges ?? []).map(({ prop, at, pins }) => ({ prop, at, group: places(pins) })) };
    layouts.set(item, made);
  }
  return made;
}

const apart = (a: readonly number[], b: readonly number[]): boolean => a[0]! > b[0]! + b[2]! + 1 || b[0]! > a[0]! + a[2]! + 1 || a[1]! > b[1]! + b[3]! + 1 || b[1]! > a[1]! + a[3]! + 1;

let last: { project: Project; items: Items; nets: Nets } | undefined;

/** Follows wires, breadboard rows and wires inside the items, and groups everything that touches. */
export function buildNets(project: Project, items: Items): Nets {
  // The desk, the side panel and the rules all ask about the same project.
  if (last?.project !== project || last.items !== items) last = { project, items, nets: follow(project, items) };
  return last.nets;
}

/** What is one piece of metal without any wire: rows of a breadboard with the legs in them, joined pins. */
export const buildPieces = (project: Project, items: Items): Nets => follow({ ...project, wires: [] }, items, true);

/** Runs on every change, so pins are plain numbers here: first pin of the item plus its position in it. */
function follow(project: Project, items: Items, all = false): Nets {
  const present: { placed: Placed; item: Item; first: number; layout: Layout; box: readonly number[] }[] = [];
  const byUid = new Map<string, (typeof present)[number]>();
  let count = 0;
  for (const placed of project.items) {
    const item = items.get(placed.item);
    if (!item) continue;
    const entry = { placed, item, first: count, layout: layoutOf(item), box: deskBox(placed, item) };
    present.push(entry);
    byUid.set(placed.uid, entry);
    count += item.pins.length;
  }
  const numberOf = (uid: string, pin: string): number => {
    const entry = byUid.get(uid);
    const i = entry?.layout.index.get(pin);
    return entry && i !== undefined ? entry.first + i : -1;
  };

  // 0 means untouched, otherwise the number of the parent plus one.
  const parent = new Int32Array(count);
  const find = (k: number): number => {
    let root = k;
    while (parent[root]! - 1 !== root) root = parent[root]! - 1;
    while (k !== root) {
      const next = parent[k]! - 1;
      parent[k] = root + 1;
      k = next;
    }
    return root;
  };
  const join = (a: number, b: number) => {
    if (a < 0 || b < 0) return;
    if (!parent[a]) parent[a] = a + 1;
    if (!parent[b]) parent[b] = b + 1;
    parent[find(a)] = find(b) + 1;
  };

  for (const w of project.wires) join(numberOf(...w.from), numberOf(...w.to));
  const boards = present.filter((e) => e.item.category === 'breadboard');
  for (const e of present) {
    if (e.item.category === 'breadboard') continue;
    for (const board of boards) {
      if (apart(e.box, board.box)) continue;
      for (const [pin, hole] of pluggedHoles(e.placed, e.item, board.placed, board.item)) join(numberOf(e.placed.uid, pin), numberOf(board.placed.uid, hole));
    }
  }
  // Wires inside an item only matter where something is connected to it.
  for (const { placed, item, first, layout } of present) {
    const closed = layout.bridges.filter(({ prop, at }) => propOf(item, placed.props, prop) === at).map((b) => b.group);
    // What a bridge reaches may be joined with something else again.
    for (const group of closed.length ? [...layout.joined, ...closed, ...layout.joined] : layout.joined) {
      const used = all ? group[0] : group.find((i) => parent[first + i]);
      if (used !== undefined) for (const i of group) join(first + used, first + i);
    }
  }

  const list: Net[] = [];
  const byRoot = new Map<number, Net>();
  const byPin = new Map<number, Net>();
  for (const { placed, item, first } of present) {
    for (let i = 0; i < item.pins.length; i++) {
      if (!parent[first + i]) continue;
      const { cut } = item.pins[i]!;
      if (cut && propOf(item, placed.props, cut.prop) === cut.at) continue;
      const root = find(first + i);
      let net = byRoot.get(root);
      if (!net) {
        net = { id: list.length, contacts: [] };
        list.push(net);
        byRoot.set(root, net);
      }
      net.contacts.push({ placed, item, pin: item.pins[i]! });
      byPin.set(first + i, net);
    }
  }
  return { list, of: (uid, pin) => byPin.get(numberOf(uid, pin)) };
}

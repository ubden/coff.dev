import type { Item, Pin } from '@coff/catalog';
import { pluggedHoles, type Items, type Placed, type Project } from './project.ts';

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

/** Follows wires, breadboard rows and wires inside the items, and groups everything that touches. */
export function buildNets(project: Project, items: Items): Nets {
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let root = k;
    for (let up = parent.get(root); up !== undefined && up !== root; up = parent.get(root)) root = up;
    for (let at = k; at !== root; ) {
      const next = parent.get(at)!;
      parent.set(at, root);
      at = next;
    }
    return root;
  };
  const join = (a: string, b: string) => {
    for (const k of [a, b]) if (!parent.has(k)) parent.set(k, k);
    parent.set(find(a), find(b));
  };

  const present = project.items.flatMap((placed) => {
    const item = items.get(placed.item);
    return item ? [{ placed, item }] : [];
  });
  const pins = new Map(present.map(({ placed, item }) => [placed.uid, new Map(item.pins.map((p) => [p.id, p]))]));

  for (const w of project.wires) {
    if (pins.get(w.from[0])?.has(w.from[1]) && pins.get(w.to[0])?.has(w.to[1])) join(pinKey(...w.from), pinKey(...w.to));
  }
  for (const board of present) {
    if (board.item.category !== 'breadboard') continue;
    for (const { placed, item } of present) {
      if (item.category === 'breadboard') continue;
      for (const [pin, hole] of pluggedHoles(placed, item, board.placed, board.item)) join(pinKey(placed.uid, pin), pinKey(board.placed.uid, hole));
    }
  }
  // Wires inside an item only matter where something is connected to it.
  for (const { placed, item } of present) {
    for (const group of item.joined ?? []) {
      const used = group.filter((id) => parent.has(pinKey(placed.uid, id)));
      const [first] = used.length ? used : group;
      if (used.length) for (const id of group) join(pinKey(placed.uid, first!), pinKey(placed.uid, id));
    }
  }

  const nets = new Map<string, Net>();
  const byPin = new Map<string, Net>();
  for (const { placed, item } of present) {
    for (const pin of item.pins) {
      const k = pinKey(placed.uid, pin.id);
      if (!parent.has(k)) continue;
      const root = find(k);
      let net = nets.get(root);
      if (!net) nets.set(root, (net = { id: nets.size, contacts: [] }));
      net.contacts.push({ placed, item, pin });
      byPin.set(k, net);
    }
  }
  return { list: [...nets.values()], of: (uid, pin) => byPin.get(pinKey(uid, pin)) };
}

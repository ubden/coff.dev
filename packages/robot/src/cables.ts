import type { Item, Pin } from '@coff/catalog';
import { buildNets, buildPieces, pinKey, pluggedHoles, type End, type Items, type Placed, type Project, type WireColor } from '@coff/project';

/** A cable between two pins that are both somewhere on the robot. */
export interface Cable {
  /** The wire of the circuit it stands for, or a name of its own when it replaces several. */
  id: string;
  from: End;
  to: End;
  color: WireColor;
}

/** Groups of pins that touch each other in some way. */
class Groups {
  private readonly parent = new Map<string, string>();

  of(key: string): string {
    let root = key;
    for (let up = this.parent.get(root); up !== undefined; up = this.parent.get(root)) root = up;
    return root;
  }

  join(a: string, b: string): void {
    const [one, two] = [this.of(a), this.of(b)];
    if (one !== two) this.parent.set(one, two);
  }
}

const key = ([uid, pin]: End): string => pinKey(uid, pin);

/**
 * The cables that a robot needs. `stands` holds everything that can be seen on it, each with the breadboard it is still
 * plugged into. A wire between two of these items is a cable. A sensor that has left its breadboard gets a cable to
 * each of its holes. What was connected through something that has no place on the robot, such as a large breadboard,
 * is joined directly, over the shortest way that `far` can find.
 */
export function cablesOf(project: Project, items: Items, stands: ReadonlyMap<string, string | undefined>, far: (a: End, b: End) => number = () => 0): Cable[] {
  const parts = new Map<string, { placed: Placed; item: Item; pins: Map<string, Pin> }>();
  for (const placed of project.items) {
    const item = items.get(placed.item);
    if (item) parts.set(placed.uid, { placed, item, pins: new Map(item.pins.map((p) => [p.id, p])) });
  }
  const real = ([uid, pin]: End) => !!parts.get(uid)?.pins.has(pin);
  const wires = project.wires.filter((w) => real(w.from) && real(w.to));
  const cables: Cable[] = wires.filter((w) => stands.has(w.from[0]) && stands.has(w.to[0])).map(({ id, from, to, color }) => ({ id, from, to, color }));

  // Pins whose connection leads to something that is not on the robot.
  const open: { end: End; color: WireColor }[] = wires.flatMap(({ from, to, color }) => (stands.has(from[0]) === stands.has(to[0]) ? [] : [{ end: stands.has(from[0]) ? from : to, color }]));
  const groups = new Groups();
  for (const { from, to } of cables) groups.join(key(from), key(to));
  for (const uid of stands.keys()) for (const [first, ...rest] of parts.get(uid)?.item.joined ?? []) for (const pin of rest) groups.join(pinKey(uid, first!), pinKey(uid, pin));

  const pieces = buildPieces(project, items);
  for (const [uid, on] of stands) {
    const part = parts.get(uid);
    if (!part || part.item.category === 'breadboard') continue;
    for (const { placed: board, item: boardItem } of parts.values()) {
      if (boardItem.category !== 'breadboard') continue;
      for (const [pin, hole] of pluggedHoles(part.placed, part.item, board, boardItem)) {
        const [end, to]: [End, End] = [[uid, pin], [board.uid, hole]];
        if (on === board.uid) {
          groups.join(key(end), key(to));
          continue;
        }
        const row = pieces.of(...to);
        const wire = wires.find((w) => row && (pieces.of(...w.from) === row || pieces.of(...w.to) === row));
        const { kind } = part.pins.get(pin)!;
        const color = kind === 'ground' ? 'black' : kind === 'supply' || kind === 'rail' ? 'red' : (wire?.color ?? 'yellow');
        if (stands.has(board.uid)) {
          cables.push({ id: key(end), from: end, to, color });
          groups.join(key(end), key(to));
        } else open.push({ end, color });
      }
    }
  }

  const nets = buildNets(project, items);
  const pairs = open.flatMap((a, i) => {
    const net = nets.of(...a.end);
    return open.slice(i + 1).flatMap((b) => (net && nets.of(...b.end) === net ? [{ a, b, way: far(a.end, b.end) }] : []));
  });
  // The shortest ones first, and none that would only close a ring.
  for (const { a, b } of pairs.sort((p, q) => p.way - q.way)) {
    if (groups.of(key(a.end)) === groups.of(key(b.end))) continue;
    groups.join(key(a.end), key(b.end));
    cables.push({ id: `${key(a.end)} ${key(b.end)}`, from: a.end, to: b.end, color: a.color });
  }
  return cables;
}

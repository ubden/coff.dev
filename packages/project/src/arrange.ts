import { place, type Point } from '@coff/catalog';
import { quartered, shifted, wayOf } from './bends.ts';
import { librariesFor } from './files.ts';
import { deskBox, freshId, GRID, pluggedHoles, round, snap, toDesk, type Items, type Placed, type Project, type Turn, type Wire } from './project.ts';

/** Items and everything that stands in the holes of a breadboard among them: they move and turn as one. */
export function together(project: Project, items: Items, uids: readonly string[]): Set<string> {
  const all = new Set(uids);
  for (const board of project.items.filter((i) => uids.includes(i.uid))) {
    const boardItem = items.get(board.item);
    if (boardItem?.category !== 'breadboard') continue;
    for (const other of project.items) {
      const item = items.get(other.item);
      if (item && item.category !== 'breadboard' && pluggedHoles(other, item, board, boardItem).length) all.add(other.uid);
    }
  }
  return all;
}

/** Wires with both ends at things that move together take their corners along. */
export const wiresAlong = (wires: readonly Wire[], uids: { has(uid: string): boolean }, by: Point): Wire[] => wires.map((w) => (w.bends && uids.has(w.from[0]) && uids.has(w.to[0]) ? { ...w, bends: shifted(w.bends, by) } : w));

export function moveItems(project: Project, items: Items, uids: readonly string[], [dx, dy]: Point): Project {
  const along = together(project, items, uids);
  return { ...project, items: project.items.map((i) => (along.has(i.uid) ? { ...i, at: [round(i.at[0] + dx), round(i.at[1] + dy)] } : i)), wires: wiresAlong(project.wires, along, [dx, dy]) };
}

/**
 * Turns items by a quarter. A part in a breadboard turns around its first leg, so that the leg stays in
 * its hole. A breadboard takes its parts along, and several items turn around their common middle.
 */
export function turnItems(project: Project, items: Items, uids: readonly string[]): Project {
  const all = project.items.filter((i) => items.has(i.item) && uids.includes(i.uid));
  const [placed] = all;
  if (!placed) return project;
  const item = items.get(placed.item)!;
  const quarter = (p: Placed): Turn => ((p.rot + 90) % 360) as Turn;
  const replace = (made: ReadonlyMap<string, Placed>): Project => ({ ...project, items: project.items.map((i) => made.get(i.uid) ?? i) });

  if (all.length > 1 || item.category === 'breadboard') {
    const [x0, y0, w0, h0] = all.length > 1 ? around(all, items)! : [...placed.at, ...item.size];
    const middle: Point = [x0 + w0 / 2, y0 + h0 / 2];
    const made = new Map<string, Placed>();
    for (const uid of together(project, items, uids)) {
      const part = project.items.find((i) => i.uid === uid)!;
      const size = items.get(part.item)?.size;
      if (!size) continue;
      const [w, h] = size;
      const [x, y] = place([part.at[0] + w / 2 - middle[0], part.at[1] + h / 2 - middle[1]], middle, 90);
      made.set(uid, { ...part, rot: quarter(part), at: [round(x - w / 2), round(y - h / 2)] });
    }
    const turnedWires = project.wires.map((w) => (w.bends && made.has(w.from[0]) && made.has(w.to[0]) ? { ...w, bends: quartered(w.bends, middle) } : w));
    if (all.length === 1) return { ...replace(made), wires: turnedWires };
    const lead = made.get((all.find((i) => items.get(i.item)!.category === 'breadboard') ?? placed).uid)!;
    const spot = snap(lead, items.get(lead.item)!, { ...project, items: project.items.filter((i) => !made.has(i.uid)) }, items);
    const [dx, dy] = [spot[0] - lead.at[0], spot[1] - lead.at[1]];
    return { ...replace(new Map([...made].map(([uid, p]) => [uid, { ...p, at: [round(p.at[0] + dx), round(p.at[1] + dy)] }]))), wires: wiresAlong(turnedWires, made, [dx, dy]) };
  }

  const turned: Placed = { ...placed, rot: quarter(placed) };
  for (const board of project.items) {
    const boardItem = items.get(board.item);
    if (boardItem?.category !== 'breadboard') continue;
    const [first] = pluggedHoles(placed, item, board, boardItem);
    if (!first) continue;
    const leg = item.pins.find((p) => p.id === first[0])!.at;
    const [before, after] = [toDesk(placed, item, leg), toDesk(turned, item, leg)];
    return replace(new Map([[placed.uid, { ...turned, at: [round(placed.at[0] + before[0] - after[0]), round(placed.at[1] + before[1] - after[1])] }]]));
  }
  return replace(new Map([[placed.uid, { ...turned, at: snap(turned, item, project, items) }]]));
}

/** Takes items away together with their wires. */
export const withoutItems = (project: Project, uids: readonly string[]): Project => ({
  ...project,
  items: project.items.filter((i) => !uids.includes(i.uid)),
  wires: project.wires.filter((w) => !uids.includes(w.from[0]) && !uids.includes(w.to[0])),
});

/** Only these items and the wires between them, with the libraries that their programs use. */
export function onlyItems(project: Project, uids: readonly string[]): Project {
  const { libraries, ...rest } = project;
  const items = project.items.filter((i) => uids.includes(i.uid));
  const used = librariesFor(items, libraries);
  return { ...rest, items, wires: project.wires.filter((w) => uids.includes(w.from[0]) && uids.includes(w.to[0])), ...(used.length && { libraries: used }) };
}

type Box = readonly [x: number, y: number, w: number, h: number];

function around(placed: readonly Placed[], items: Items): Box | undefined {
  const boxes = placed.flatMap((i) => {
    const item = items.get(i.item);
    return item ? [deskBox(i, item)] : [];
  });
  if (!boxes.length) return undefined;
  const x = Math.min(...boxes.map((b) => b[0]));
  const y = Math.min(...boxes.map((b) => b[1]));
  return [x, y, Math.max(...boxes.map((b) => b[0] + b[2])) - x, Math.max(...boxes.map((b) => b[1] + b[3])) - y];
}

/** Adds a copy of a circuit: where it was if nothing is there, otherwise next to that place, otherwise beside everything. */
export function withCopy(project: Project, copy: Project, items: Items): { project: Project; uids: string[] } {
  const box = around(copy.items, items);
  if (!box) return { project, uids: [] };
  const [x, y, w, h] = box;
  const step = (v: number) => Math.ceil((v + 5) / GRID) * GRID;
  // A copied part may land in the breadboard its original stands in.
  const board = (i: Placed) => items.get(i.item)?.category === 'breadboard';
  const others = project.items.flatMap((i) => (items.has(i.item) && (!board(i) || copy.items.some(board)) ? [deskBox(i, items.get(i.item)!)] : []));
  const free = ([dx, dy]: Point) => others.every((b) => x + dx >= b[0] + b[2] || x + dx + w <= b[0] || y + dy >= b[1] + b[3] || y + dy + h <= b[1]);
  const all = around(project.items, items);
  const [dx, dy] = ([[0, 0], [step(w), 0], [0, step(h)], [-step(w), 0], [0, -step(h)]] as Point[]).find(free) ?? [step(all![0] + all![2] - x), 0];
  const names = new Set(project.items.map((i) => i.name));
  const uids = new Map<string, string>();
  // Its programs may need libraries that are not here yet.
  const fresh = (copy.libraries ?? []).filter((l) => !project.libraries?.some((o) => o.name.toLowerCase() === l.name.toLowerCase()));
  let made: Project = fresh.length ? { ...project, libraries: [...(project.libraries ?? []), ...fresh] } : project;
  for (const i of copy.items) {
    if (!items.has(i.item)) continue;
    const uid = freshId(made, 'i');
    uids.set(i.uid, uid);
    const { name, ...rest } = i;
    made = { ...made, items: [...made.items, { ...rest, uid, at: [round(i.at[0] + dx), round(i.at[1] + dy)], ...(name !== undefined && !names.has(name) && { name }) }] };
  }
  for (const wire of copy.wires) {
    const [a, b] = [uids.get(wire.from[0]), uids.get(wire.to[0])];
    if (!a || !b) continue;
    // It looks the same here, whatever the wires of this desk do.
    const { way: _, bends, ...rest } = wire;
    const way = wayOf(copy, wire);
    made = { ...made, wires: [...made.wires, { ...rest, id: freshId(made, 'w'), from: [a, wire.from[1]], to: [b, wire.to[1]], ...(way !== (project.way ?? 'curve') && { way }), ...(bends && { bends: shifted(bends, [dx, dy]) }) }] };
  }
  return { project: made, uids: [...uids.values()] };
}

/** Next to what is on the desk already, so that nothing covers something else. */
export function beside(placed: Placed, project: Project, items: Items): Placed {
  const box = around(project.items, items);
  return box ? { ...placed, at: [box[0] + box[2] + 20, box[1]] } : placed;
}

import { place, type Point } from '@coff/catalog';
import { deskBox, pluggedHoles, round, snap, toDesk, type Items, type Placed, type Project, type Turn } from './project.ts';

/** An item and, when it is a breadboard, everything that stands in its holes: they move and turn as one. */
export function together(project: Project, items: Items, uid: string): Set<string> {
  const all = new Set([uid]);
  const board = project.items.find((i) => i.uid === uid);
  const boardItem = board && items.get(board.item);
  if (boardItem?.category !== 'breadboard') return all;
  for (const other of project.items) {
    const item = items.get(other.item);
    if (item && item.category !== 'breadboard' && pluggedHoles(other, item, board!, boardItem).length) all.add(other.uid);
  }
  return all;
}

export function moveItem(project: Project, items: Items, uid: string, [dx, dy]: Point): Project {
  const along = together(project, items, uid);
  return { ...project, items: project.items.map((i) => (along.has(i.uid) ? { ...i, at: [round(i.at[0] + dx), round(i.at[1] + dy)] } : i)) };
}

/**
 * Turns an item by a quarter. A part in a breadboard turns around its first leg, so that the leg stays in
 * its hole. A breadboard takes its parts along.
 */
export function turnItem(project: Project, items: Items, uid: string): Project {
  const placed = project.items.find((i) => i.uid === uid);
  const item = placed && items.get(placed.item);
  if (!placed || !item) return project;
  const quarter = (p: Placed): Turn => ((p.rot + 90) % 360) as Turn;
  const replace = (made: ReadonlyMap<string, Placed>): Project => ({ ...project, items: project.items.map((i) => made.get(i.uid) ?? i) });

  if (item.category === 'breadboard') {
    const middle: Point = [placed.at[0] + item.size[0] / 2, placed.at[1] + item.size[1] / 2];
    const made = new Map<string, Placed>([[uid, { ...placed, rot: quarter(placed) }]]);
    for (const other of together(project, items, uid)) {
      if (other === uid) continue;
      const part = project.items.find((i) => i.uid === other)!;
      const [w, h] = items.get(part.item)!.size;
      const [x, y] = place([part.at[0] + w / 2 - middle[0], part.at[1] + h / 2 - middle[1]], middle, 90);
      made.set(other, { ...part, rot: quarter(part), at: [round(x - w / 2), round(y - h / 2)] });
    }
    return replace(made);
  }

  const turned: Placed = { ...placed, rot: quarter(placed) };
  for (const board of project.items) {
    const boardItem = items.get(board.item);
    if (boardItem?.category !== 'breadboard') continue;
    const [first] = pluggedHoles(placed, item, board, boardItem);
    if (!first) continue;
    const leg = item.pins.find((p) => p.id === first[0])!.at;
    const [before, after] = [toDesk(placed, item, leg), toDesk(turned, item, leg)];
    return replace(new Map([[uid, { ...turned, at: [round(placed.at[0] + before[0] - after[0]), round(placed.at[1] + before[1] - after[1])] }]]));
  }
  return replace(new Map([[uid, { ...turned, at: snap(turned, item, project, items) }]]));
}

/** Takes an item away together with its wires. */
export const withoutItem = (project: Project, uid: string): Project => ({
  ...project,
  items: project.items.filter((i) => i.uid !== uid),
  wires: project.wires.filter((w) => w.from[0] !== uid && w.to[0] !== uid),
});

/** Next to what is on the desk already, so that nothing covers something else. */
export function beside(placed: Placed, project: Project, items: Items): Placed {
  const boxes = project.items.flatMap((i) => {
    const item = items.get(i.item);
    return item ? [deskBox(i, item)] : [];
  });
  if (!boxes.length) return placed;
  return { ...placed, at: [Math.max(...boxes.map((b) => b[0] + b[2])) + 20, Math.min(...boxes.map((b) => b[1]))] };
}

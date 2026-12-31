import type { Category } from '@coff/catalog';
import { deskBox, type Items, type Project } from '@coff/project';

type Box = [x: number, y: number, w: number, h: number];

/** What shows something comes before what is touched, and both before what only does its work. */
const RANK: Partial<Record<Category, number>> = { display: 1, led: 1, motor: 1, sound: 1, sensor: 1, switch: 2, module: 2, driver: 3, chip: 3, board: 4 };
/** Room around the parts, and the narrowest picture, in millimetres. */
const ROOM = 11;
const NARROWEST = 92;

/**
 * The part of a desk that says most about a circuit, for a small picture: its lights, displays, motors and sensors with
 * the wires around them. Batteries and empty rows of a breadboard are left out. Undefined where the whole desk is hardly larger.
 */
export function closeUp(project: Project, items: Items, whole: Box, shape: number): Box | undefined {
  const all = project.items.flatMap((p) => {
    const item = items.get(p.item);
    return item ? [{ category: item.category, box: deskBox(p, item) }] : [];
  });
  const seen = all.flatMap((p) => {
    const rank = RANK[p.category];
    return rank ? [{ rank, box: p.box }] : [];
  });
  if (!seen.length) return undefined;
  const best = Math.min(...seen.map((s) => s.rank));
  const boxes = seen.filter((s) => s.rank === best).map((s) => s.box);
  const [x1, y1] = [Math.min(...boxes.map((b) => b[0])) - ROOM, Math.min(...boxes.map((b) => b[1])) - ROOM];
  const [x2, y2] = [Math.max(...boxes.map((b) => b[0] + b[2])) + ROOM, Math.max(...boxes.map((b) => b[1] + b[3])) + ROOM];
  const w = Math.max(x2 - x1, (y2 - y1) * shape, NARROWEST);
  const h = w / shape;
  // How wide the whole desk would be in a picture of this shape.
  if (w > Math.max(whole[2], whole[3] * shape) * 0.85) return undefined;
  // Rather more of the desk than nothing beside it.
  const slide = (middle: number, size: number, from: number, length: number) => (size >= length ? from + (length - size) / 2 : Math.min(Math.max(middle - size / 2, from), from + length - size));
  const [x, y] = [slide((x1 + x2) / 2, w, whole[0], whole[2]), slide((y1 + y2) / 2, h, whole[1], whole[3])];
  // Beside a small motor a battery would be all that is seen.
  const power = all.filter((p) => p.category === 'power').reduce((sum, { box: [a, b, c, d] }) => sum + Math.max(0, Math.min(a + c, x + w) - Math.max(a, x)) * Math.max(0, Math.min(b + d, y + h) - Math.max(b, y)), 0);
  return power > w * h * 0.2 ? undefined : [x, y, w, h];
}

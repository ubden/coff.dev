import { allProps, BLEED, drawItem, toCanvas, toSvg, type Op, type Point } from '@coff/catalog';
import { deskBox, namesOf, pinDirection, standsIn, toDesk, type End, type Items, type Project } from '@coff/project';
import { WIRE_TONES, wirePoints } from './wire.ts';

export type Ground = 'dark' | 'white' | 'none';

export interface SheetOptions {
  lang: 'tr' | 'en';
  ground?: Ground;
  /** Whether the names are for a dark page. Follows the ground unless the drawing has none of its own. */
  dark?: boolean;
  /** Names below the items; a small picture does without. */
  named?: boolean;
}

export interface Sheet {
  ops: Op[];
  /** Visible area in millimetres. */
  box: [x: number, y: number, w: number, h: number];
  /** The way of every wire. */
  wires: Map<string, Point[]>;
}

const MARGIN = 9;
/** Colour of the names. The print style of a saved page swaps the light one for the dark one. */
export const INK = { dark: '#e8eef0', light: '#1c2a30' };

/** The whole desk as a still picture: items, wires and the names of what stands alone. */
export function drawSheet(project: Project, items: Items, { lang, ground = 'dark', dark = ground === 'dark', named = true }: SheetOptions): Sheet {
  const boxes = project.items.flatMap((p) => {
    const item = items.get(p.item);
    return item ? [deskBox(p, item)] : [];
  });
  const wires = new Map<string, Point[]>();
  if (!boxes.length) return { ops: [], box: [0, 0, 100, 60], wires };

  const ops: Op[] = [];
  const ink = dark ? INK.dark : INK.light;
  // Breadboards lie below everything that stands in them.
  const order = [...project.items].sort((a, b) => Number(items.get(b.item)?.category === 'breadboard') - Number(items.get(a.item)?.category === 'breadboard'));
  for (const p of order) {
    const item = items.get(p.item);
    if (!item) continue;
    const [w, h] = item.size;
    ops.push({ op: 'group', at: [p.at[0] + w / 2, p.at[1] + h / 2], rot: p.rot, ops: [{ op: 'group', at: [-w / 2, -h / 2], rot: 0, ops: drawItem(item, allProps(item, p.props)) }] });
  }

  const spot = ([uid, pinId]: End): { at: Point; out: number | undefined } | undefined => {
    const p = project.items.find((i) => i.uid === uid);
    const item = p && items.get(p.item);
    const pin = item?.pins.find((x) => x.id === pinId);
    return p && item && pin ? { at: toDesk(p, item, pin.at), out: pinDirection(p, pin) } : undefined;
  };
  const reach: Point[] = [];
  for (const wire of project.wires) {
    const [a, b] = [spot(wire.from), spot(wire.to)];
    if (!a || !b) continue;
    const points = wirePoints(a.at, b.at, a.out, b.out);
    reach.push(...points);
    wires.set(wire.id, points);
    ops.push(...wireOps(points, WIRE_TONES[wire.color] ?? WIRE_TONES.green!));
  }

  // Names stay readable when a wide desk is shown small.
  const size = Math.max(3.4, Math.max(...boxes.map((b) => b[0] + b[2])) / 60 - Math.min(...boxes.map((b) => b[0])) / 60, Math.max(...boxes.map((b) => b[1] + b[3])) / 45 - Math.min(...boxes.map((b) => b[1])) / 45);
  const names = namesOf(project, items, lang);
  const [low, high, told]: [number[], number[], Point[]] = [[], [], []];
  for (const p of named ? project.items : []) {
    const item = items.get(p.item);
    if (!item || item.category === 'breadboard' || standsIn(p, project, items)) continue;
    const box = deskBox(p, item);
    const text = names.get(p.uid) ?? p.item;
    const at = freeSpot(box, size, text.length * size * 0.56, [...reach, ...told], boxes.filter((b) => b.join() !== box.join()));
    told.push(...at.points);
    low.push(at.y + size);
    high.push(at.y - size);
    ops.push({ op: 'text', x: at.x, y: at.y, text, size, color: ink, align: 'center', weight: 600, mono: false, rot: 0, opacity: 1 });
  }

  const left = Math.min(...boxes.map((b) => b[0]), ...reach.map((p) => p[0]), ...told.map((p) => p[0])) - MARGIN;
  const top = Math.min(...boxes.map((b) => b[1]), ...reach.map((p) => p[1]), ...high) - MARGIN;
  const right = Math.max(...boxes.map((b) => b[0] + b[2]), ...reach.map((p) => p[0]), ...told.map((p) => p[0])) + MARGIN;
  const bottom = Math.max(...boxes.map((b) => b[1] + b[3]), ...reach.map((p) => p[1]), ...low) + MARGIN;
  const box: Sheet['box'] = [left, top, right - left, bottom - top];
  const area = `M${left} ${top}H${right}V${bottom}H${left}z`;
  if (ground === 'white') ops.unshift({ op: 'path', d: area, fill: '#ffffff' });
  if (ground === 'dark') ops.unshift({ op: 'path', d: area, fill: { linear: [left, top, left + (right - left) * 0.35, bottom], stops: [[0, '#1b2c33'], [1, '#0f191e']] } });
  return { ops, box, wires };
}

type Box = readonly [x: number, y: number, w: number, h: number];

/** Below or above an item, wherever the fewest wires and neighbours are in the way of a name. */
function freeSpot([x, y, w, h]: Box, size: number, width: number, busy: readonly Point[], others: readonly Box[]): { x: number; y: number; points: Point[] } {
  const slack = Math.max(0, (w - width) / 2);
  let best = { x: x + w / 2, y: y + h + BLEED + size * 0.4, points: [] as Point[] };
  let least = Infinity;
  for (const cy of [y + h + BLEED + size * 0.4, y - BLEED - size * 0.4])
    for (const cx of [0, -1, 1].map((side) => x + w / 2 + side * slack)) {
      const [left, right, top, bottom] = [cx - width / 2 - 1, cx + width / 2 + 1, cy - size * 0.8, cy + size * 0.8];
      const hits =
        busy.filter(([px, py]) => px > left && px < right && py > top && py < bottom).length +
        8 * others.filter(([bx, by, bw, bh]) => bx < right && bx + bw > left && by < bottom && by + bh > top).length;
      if (hits >= least) continue;
      least = hits;
      best = { x: cx, y: cy, points: Array.from({ length: 9 }, (_, i): Point => [cx + (i / 8 - 0.5) * width, cy]) };
    }
  return best;
}

/** The same look as on the desk. */
function wireOps(points: readonly Point[], tone: string): Op[] {
  const r = (v: number) => Math.round(v * 100) / 100;
  const line = (shift = 0) => points.map(([x, y], i) => `${i ? 'L' : 'M'}${r(x + shift)} ${r(y + shift)}`).join('');
  const dot = ([x, y]: Point, d: number) => `M${r(x - d)} ${r(y)}a${d} ${d} 0 1 0 ${2 * d} 0a${d} ${d} 0 1 0 ${-2 * d} 0z`;
  const ends = [points[0]!, points.at(-1)!];
  return [
    { op: 'path', d: line(0.5), stroke: '#000000', width: 1.25, opacity: 0.22, round: true },
    { op: 'path', d: line(), stroke: '#0a0f12', width: 1.16, opacity: 0.85, round: true },
    { op: 'path', d: line(), stroke: tone, width: 0.86, round: true },
    { op: 'path', d: line(-0.16), stroke: '#ffffff', width: 0.24, opacity: 0.3, round: true },
    ...ends.flatMap((p): Op[] => [
      { op: 'path', d: dot(p, 0.92), fill: '#12181b' },
      { op: 'path', d: dot(p, 0.52), fill: tone },
    ]),
  ];
}

export const sheetSvg = (sheet: Sheet): string => toSvg(sheet.ops, sheet.box);

/** Sharp enough for a slide or a poster, small enough for every graphics card. */
export function sheetCanvas({ ops, box: [x, y, w, h] }: Sheet, longest = 6000): HTMLCanvasElement {
  const scale = Math.min(16, longest / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);
  ctx.translate(-x, -y);
  toCanvas(ops, ctx);
  return canvas;
}

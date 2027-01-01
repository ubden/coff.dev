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
  /** Items whose moving pieces something else draws. */
  still?: ReadonlySet<string>;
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
export function drawSheet(project: Project, items: Items, { lang, ground = 'dark', dark = ground === 'dark', named = true, still }: SheetOptions): Sheet {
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
    ops.push({ op: 'group', at: [p.at[0] + w / 2, p.at[1] + h / 2], rot: p.rot, ops: [{ op: 'group', at: [-w / 2, -h / 2], rot: 0, ops: drawItem(item, allProps(item, p.props), still?.has(p.uid)) }] });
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
  const told: Box[] = [];
  const wide = (text: string) => text.length * size * 0.56;
  const write = (text: string, x: number, y: number) => {
    told.push([x - wide(text) / 2, y - size, wide(text), 2 * size]);
    ops.push({ op: 'text', x, y, text, size, color: ink, align: 'center', weight: 600, mono: false, rot: 0, opacity: 1 });
  };
  const alone = (named ? project.items : []).flatMap((p): Named[] => {
    const item = items.get(p.item);
    return !item || item.category === 'breadboard' || standsIn(p, project, items) ? [] : [{ box: deskBox(p, item), text: names.get(p.uid) ?? p.item }];
  });
  const sides = new Map<string, number>();
  for (const row of rowsOf(alone, wide)) for (const { text, x, y } of freeSpot(row, size, wide, reach, told, boxes, sides)) write(text, x, y);

  const [x, y, w, h] = around([...boxes, ...told, ...reach.map(([px, py]): Box => [px, py, 0, 0])]);
  const [left, top, right, bottom] = [x - MARGIN, y - MARGIN, x + w + MARGIN, y + h + MARGIN];
  const box: Sheet['box'] = [left, top, right - left, bottom - top];
  const area = `M${left} ${top}H${right}V${bottom}H${left}z`;
  if (ground === 'white') ops.unshift({ op: 'path', d: area, fill: '#ffffff' });
  if (ground === 'dark') ops.unshift({ op: 'path', d: area, fill: { linear: [left, top, left + (right - left) * 0.35, bottom], stops: [[0, '#1b2c33'], [1, '#0f191e']] } });
  return { ops, box, wires };
}

type Box = readonly [x: number, y: number, w: number, h: number];

interface Named {
  box: Box;
  text: string;
}

/** The number that equal parts get behind their name. */
const NUMBER = / \(\d+\)$/;

function around(boxes: readonly Box[]): Box {
  const [x, y] = [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1]))];
  return [x, y, Math.max(...boxes.map((b) => b[0] + b[2])) - x, Math.max(...boxes.map((b) => b[1] + b[3])) - y];
}

/** Equal parts side by side whose names would run into each other. They share one name, and each has only its number. */
function rowsOf(all: readonly Named[], wide: (text: string) => number): Named[][] {
  const rows: Named[][] = [];
  const middle = ({ box: [x, , w] }: Named) => x + w / 2;
  for (const n of [...all].sort((a, b) => middle(a) - middle(b))) {
    const row = rows.find((r) => {
      const last = r.at(-1)!;
      const [, y, , h] = last.box;
      const level = Math.min(y + h, n.box[1] + n.box[3]) - Math.max(y, n.box[1]) > Math.min(h, n.box[3]) / 2;
      return level && NUMBER.test(n.text) && last.text.replace(NUMBER, '') === n.text.replace(NUMBER, '') && middle(n) - middle(last) < wide(n.text) + 2;
    });
    if (row) row.push(n);
    else rows.push([n]);
  }
  return rows;
}

interface Word {
  text: string;
  x: number;
  y: number;
}

/** Below, above or beside a part or a row of them, wherever the fewest wires, parts and other names are in the way. */
function freeSpot(row: readonly Named[], size: number, wide: (text: string) => number, busy: readonly Point[], told: readonly Box[], others: readonly Box[], sides: Map<string, number>): Word[] {
  const [x, y, w, h] = around(row.map((n) => n.box));
  const text = row.length > 1 ? row[0]!.text.replace(NUMBER, '') : row[0]!.text;
  const numbers = row.length > 1 ? row.map(({ box, text: own }) => ({ box, text: NUMBER.exec(own)![0].trim() })) : [];
  const [near, step, gap, width] = [BLEED + size * 0.4, size * 1.5, size * 0.5, wide(text)];
  let best: Word[] = [];
  let least = Infinity;
  let taken = 0;
  const look = (words: Word[], cost: number, side = 0) => {
    // Several rows below each other: numbers now above and now below would be read as those of the next row.
    if (side && sides.get(text) === -side) cost += 60;
    for (const word of words) {
      const [left, right, top, bottom] = [word.x - wide(word.text) / 2 - 1, word.x + wide(word.text) / 2 + 1, word.y - size * 0.8, word.y + size * 0.8];
      const meets = ([bx, by, bw, bh]: Box) => bx < right && bx + bw > left && by < bottom && by + bh > top;
      // A name on another one cannot be read at all, one on a wire still can.
      cost += busy.filter(([px, py]) => meets([px, py, 0, 0])).length + 8 * others.filter(meets).length + 40 * told.filter(([bx, by, bw, bh]) => meets([bx, by + bh * 0.3, bw, bh * 0.4])).length;
    }
    if (cost < least) [least, best, taken] = [cost, words, side];
  };
  const level = y + h / 2;
  const left = x - gap - width / 2;
  // Further away, and beside the middle, it is less clear whose name it is. A number alone says nothing there.
  for (const away of numbers.length ? [0] : [0, 1, 2])
    for (const side of [1, -1]) {
      const line = (i: number) => (side > 0 ? y + h + near : y - near) + side * step * (away + i);
      const own = numbers.map((n): Word => ({ text: n.text, x: n.box[0] + n.box[2] / 2, y: line(0) }));
      for (const shift of [0, -1, 1]) look([...own, { text, x: x + w / 2 + (shift * Math.abs(w - width)) / 2, y: line(own.length ? 1 : 0) }], 4 * away + 3 * Math.abs(shift), side);
      // Between two rows there is room for the numbers only; the name stands at the end of the row.
      if (own.length) for (const at of [x + w + gap + width / 2, left]) look([...own, { text, x: at, y: level }], 4 * away + 5, side);
    }
  const beside = numbers.map((n): Word => ({ text: n.text, x: n.box[0] + n.box[2] + gap + wide(n.text) / 2, y: level }));
  const end = Math.max(x + w, ...beside.map((n) => n.x + wide(n.text) / 2));
  // A number that comes closer to the next part than to its own one says something wrong.
  const middles = row.map(({ box }) => box[0] + box[2] / 2);
  const wrong = beside.filter((n, i) => middles[i + 1]! - n.x < n.x - middles[i]!).length;
  for (const at of [end + gap + width / 2, left]) look([...beside, { text, x: at, y: level }], 6 + 40 * wrong);
  if (taken && numbers.length) sides.set(text, taken);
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

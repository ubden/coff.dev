import { darker, lighter, n, Pen, rectPath, type Material, type Op, type Solid } from './pen.ts';
import { allProps, type PropValues } from './props.ts';
import { SYMBOLS, type HandSpot, type Light, type Screen, type Shape, type SymbolDef, type SymbolName, type Turning } from './symbols/index.ts';
import type { Item, PcbColor, Pin, Point, Text } from './types.ts';

const PCB: Record<PcbColor, string> = {
  black: '#17191b',
  blue: '#14549c',
  green: '#1c6b45',
  red: '#a32531',
  white: '#e9ebec',
  purple: '#4b2a73',
  teal: '#00808a',
  // Bare board without lacquer.
  tan: '#bda86c',
};

/** The everyday name when there is one, else the model name. */
export const titleOf = (item: Pick<Item, 'name' | 'title'>): Text => item.title ?? { tr: item.name, en: item.name };

/** The maker. Things without a maker, such as a resistor, have none to show. */
export const brandOf = (item: Pick<Item, 'brand'>): string | undefined => (item.brand === 'Generic' ? undefined : item.brand);

interface Resolved {
  use: SymbolName;
  at: Point;
  rot: number;
  shape: Shape;
  def: SymbolDef<unknown>;
  params: unknown;
}

/** Fills in "$name" parameters from the item's props. */
function resolve(item: Item, values: PropValues): Resolved[] {
  const props = allProps(item, values);
  return item.drawing.map((shape) => {
    const params = Object.fromEntries(
      Object.entries(shape).map(([k, v]) => [k, typeof v === 'string' && v.startsWith('$') ? props[v.slice(1)] : v]),
    );
    return { use: shape.use, at: shape.at, rot: shape.rot ?? 0, shape, def: SYMBOLS[shape.use] as SymbolDef<unknown>, params };
  });
}

/** Turns a point of a placed symbol into item coordinates. */
export function place([x, y]: Point, at: Point, rot: number): Point {
  const a = (rot * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  return [at[0] + x * c - y * s, at[1] + x * s + y * c];
}

const outlinePath = (item: Item): string => {
  const o = item.pcb!.outline;
  return o.shape === 'rect' ? rectPath(0, 0, item.size[0], item.size[1], o.radius) : o.d;
};

function drawPad(pen: Pen, pin: Pin, [w, h]: Point): void {
  const [x, y] = pin.at;
  switch (pin.style ?? 'header') {
    case 'header':
      pen.circle(x, y, 0.92, { fill: { linear: [x - 0.9, y - 0.9, x + 0.9, y + 0.9], stops: [[0, '#eef0f2'], [0.5, '#c3c8cd'], [1, '#878d94']] }, stroke: '#4c5258', width: 0.1 });
      pen.rect(x - 0.42, y - 0.42, 0.84, 0.84, { r: 0.08, fill: '#f6f7f8', stroke: '#6a7077', width: 0.14 });
      break;
    case 'hole':
      pen.circle(x, y, 0.86, { fill: { radial: [x, y, 0.86], stops: [[0, '#f0cf7a'], [1, '#c0923a']] } });
      pen.circle(x, y, 0.48, { fill: '#0a0d0f' });
      break;
    case 'castellated': {
      const side = pin.side === 'right' ? 180 : pin.side === 'top' ? 90 : pin.side === 'bottom' ? 270 : 0;
      pen.group([x, y], side, (g) => {
        g.rect(-1.27, -0.8, 2.4, 1.6, { r: 0.5, fill: { linear: [-1.2, -0.8, 1.2, 0.8], stops: [[0, '#f0cf7a'], [1, '#b98d35']] } });
        g.circle(0, 0, 0.5, { fill: '#0a0d0f' });
        // The half hole in the board edge, unless the outline of the board already shows it.
        const edge = pin.side === 'right' ? w - x : pin.side === 'top' ? y : pin.side === 'bottom' ? h - y : x;
        if (edge < 1.3) g.path(`M${-edge} -0.32A0.32 0.32 0 0 1 ${-edge} 0.32Z`, { fill: '#0a0d0f' });
      });
      break;
    }
    case 'contact':
      pen.rect(x - 0.55, y - 0.55, 1.1, 1.1, { r: 0.18, fill: '#2a2c2e', stroke: '#b5b2a9', width: 0.16 });
      break;
    case 'socket':
    case 'lead':
    case 'flat':
      break;
  }
}

function pinText(pen: Pen, item: Item): void {
  const setting = item.pcb?.pinText;
  if (!item.pcb || setting === null) return;
  const size = setting?.size ?? 2;
  const gap = setting?.gap ?? 1.5;
  const color = item.pcb.color === 'white' ? '#22262a' : '#f4f6f7';
  for (const pin of item.pins) {
    const text = pin.label ?? pin.id;
    const [x, y] = pin.at;
    const long = setting?.max ? Math.min(size, setting.max / (text.length * 0.68)) : text.length > 3 ? size * 0.8 : size;
    if (pin.side === 'left') pen.text(x + gap, y, text, { size: long, align: 'left', color, weight: 700 });
    else if (pin.side === 'right') pen.text(x - gap, y, text, { size: long, align: 'right', color, weight: 700 });
    else if (pin.side === 'top') pen.text(x, y + gap, text, { size: long, align: 'left', color, weight: 700, rot: 90 });
    else if (pin.side === 'bottom') pen.text(x, y - gap, text, { size: long, align: 'left', color, weight: 700, rot: -90 });
  }
}

/**
 * The whole item as drawing operations, in millimetres from its top left corner. `still`: without the pieces
 * that turn, for views that draw those on their own, see `itemTurning`.
 */
export function drawItem(item: Item, values: PropValues = {}, still = false): Op[] {
  const pen = new Pen();
  const [w, h] = item.size;
  if (item.pcb) {
    const color = PCB[item.pcb.color];
    const d = outlinePath(item);
    for (const [s, a] of [[1.5, 0.1], [0.9, 0.14], [0.4, 0.2]] as const) pen.group([s * 0.5, s], 0, (g) => g.path(d, { fill: '#000000', stroke: '#000000', width: s, opacity: a, round: true }));
    pen.path(d, {
      fill: { linear: [0, 0, w * 0.4, h], stops: [[0, lighter(color, 0.09)], [0.4, color], [1, darker(color, 0.18)]] },
      stroke: darker(color, 0.62),
      width: 0.3,
    });
    pen.path(d, { stroke: lighter(color, 0.3), width: 0.1, opacity: 0.5 });
  }
  const shapes = resolve(item, values);
  for (const s of shapes)
    if (!still || !goes(s.shape.moves)) pen.group(s.at, s.rot, (g) => {
      s.def.draw(g, s.params);
      const t = still ? undefined : s.def.turns?.(s.params);
      if (t) g.group(t.at, t.start, (inner) => t.draw(inner));
    });
  for (const pin of item.pins) drawPad(pen, pin, item.size);
  pinText(pen, item);
  return pen.ops;
}

/** Room around the item that shadows and overhanging parts may use. */
export const BLEED = 4;

export interface PlacedSolid {
  solid: Solid;
  at: Point;
  rot: number;
  /** Id of the clickable symbol this body belongs to. */
  owner?: string;
}

export const PCB_THICKNESS = 1.6;

export const pcbMaterial = (c: PcbColor): Material => `pcb-${c}`;

/** Bodies for the 3D scene. Board surfaces are at z = 0, the board itself lies below. */
export function itemSolids(item: Item, values: PropValues = {}): PlacedSolid[] {
  return resolve(item, values).flatMap((s) =>
    (goes(s.shape.moves) ? [] : (s.def.solids?.(s.params) ?? [])).map((solid) => ({ solid, at: s.at, rot: s.rot, ...(s.shape.id ? { owner: s.shape.id } : {}) })),
  );
}

/** `[0, 0]` is for what stays where it is and only hides the pieces that move below it. */
const goes = (moves: Point | undefined): boolean => !!moves && (moves[0] !== 0 || moves[1] !== 0);

/** The pieces that turn or move. `at` is the axis on the item, `start` counts from the item. */
export function itemTurning(item: Item, values: PropValues = {}): Turning[] {
  const shapes = resolve(item, values);
  return shapes.flatMap((s, i) => {
    const { moves, hand } = s.shape;
    if (moves && !goes(moves)) {
      // Those that follow each other are one picture. Their bodies stand with the others that do not move.
      const covers = (x: (typeof shapes)[number] | undefined) => !!x?.shape.moves && !goes(x.shape.moves);
      if (covers(shapes[i - 1])) return [];
      const end = shapes.findIndex((x, n) => n > i && !covers(x));
      const all = shapes.slice(i, end < 0 ? undefined : end);
      const reach = Math.max(...all.map((x) => Math.hypot(x.at[0] - s.at[0], x.at[1] - s.at[1]) + Math.max(...x.def.size(x.params)) * 0.75));
      const draw = (pen: Pen) => all.forEach((x) => pen.group([x.at[0] - s.at[0], x.at[1] - s.at[1]], x.rot, (g) => void x.def.draw(g, x.params)));
      return [{ at: s.at, start: 0, reach, draw, solids: [], slides: { by: [0, 0], contact: 0 } } satisfies Turning];
    }
    if (moves) return [{ at: s.at, start: s.rot, reach: Math.max(...s.def.size(s.params)) * 0.75, draw: (pen) => void s.def.draw(pen, s.params), solids: s.def.solids?.(s.params) ?? [], slides: { by: moves, contact: contactOf(hand) ?? (item.works?.as === 'solenoid' ? 0 : 1) } } satisfies Turning];
    const t = s.def.turns?.(s.params);
    return t ? [{ ...t, at: place(t.at, s.at, s.rot), start: t.start + s.rot }] : [];
  });
}

/** One of these pieces as drawing operations around its axis. */
export function drawTurning(turning: Turning): Op[] {
  const pen = new Pen();
  turning.draw(pen);
  return pen.ops;
}

export function itemLights(item: Item, values: PropValues = {}): Light[] {
  return resolve(item, values).flatMap((s) => (s.def.lights?.(s.params) ?? []).map((l) => ({ ...l, at: place(l.at, s.at, s.rot), ...(l.to ? { to: place(l.to, s.at, s.rot) } : {}) })));
}

/** The light on a board that takes its colour from a pin: the pin, its clock when it has one (APA102), the pin that switches its power, and whether red comes first. */
export function colorLight(item: Item): { data: string; clock?: string | undefined; feeds?: string | undefined; order?: 'RGB' | undefined; shape: Item['drawing'][number] } | undefined {
  type Lamp = Item['drawing'][number] & { data?: string; clock?: string; feeds?: string; order?: 'RGB' };
  const shape = item.kind === 'board' ? item.drawing.find((s): s is Lamp & { data: string } => s.use === 'rgb-led' && (s as Lamp).data !== undefined) : undefined;
  return shape && { data: shape.data, clock: shape.clock, feeds: shape.feeds, order: shape.order, shape };
}

export function itemScreens(item: Item, values: PropValues = {}): (Screen & { rot: number })[] {
  return resolve(item, values).flatMap((s) => {
    const screen = s.def.screen?.(s.params);
    return screen ? [{ ...screen, at: place(screen.at, s.at, s.rot), rot: s.rot }] : [];
  });
}

/** The contact in "press:2" and "flip:2", or the pin of a board in "flip:D7". */
const contactOf = (hand: HandSpot | undefined): number | string | undefined => {
  const what = /^(?:press|flip):(.+)$/.exec(hand ?? '')?.[1];
  return what !== undefined && /^\d+$/.test(what) ? Number(what) : what;
};

/** A place on an item where a hand can do something. */
export interface HandPlace {
  hand: HandSpot;
  at: Point;
  size: Point;
  rot: number;
  /** The clickable symbol it belongs to. */
  id?: string;
  /** What is printed on the key. */
  label?: string;
  /** The pin of the button has a resistor to plus on the board. */
  pulled?: boolean;
  /** The button joins the pin with the supply, and the resistor goes to ground. */
  high?: boolean;
}

/** Topmost first. Every key of a keypad is a place of its own. */
export function itemHands(item: Item, values: PropValues = {}): HandPlace[] {
  return resolve(item, values)
    .flatMap((s): HandPlace[] => {
      const { hand, id } = s.shape;
      if (!hand) return [];
      const own = { rot: s.rot, ...(id !== undefined && { id }) };
      if (hand === 'keys') return (s.def.keys?.(s.params) ?? []).map((k, i) => ({ ...own, hand: `press:${i}`, at: place(k.at, s.at, s.rot), size: k.size, label: k.label }));
      return [{ ...own, ...(s.shape.pulled && { pulled: true }), ...(s.shape.high && { high: true }), hand, at: s.at, size: s.def.size(s.params) }];
    })
    .reverse();
}

export interface HitBox {
  id: string;
  /** x, y, width, height in item coordinates. */
  box: [number, number, number, number];
  shape: Shape;
}

function boxOf(s: Resolved): HitBox['box'] {
  const [w, h] = s.def.size(s.params);
  const corners = ([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]] as Point[]).map((c) => place(c, s.at, s.rot));
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return [x, y, Math.max(...xs) - x, Math.max(...ys) - y];
}

/** Clickable symbols, topmost first. */
export function hitBoxes(item: Item, values: PropValues = {}): HitBox[] {
  return resolve(item, values)
    .filter((s) => s.shape.id)
    .map((s) => ({ id: s.shape.id!, box: boxOf(s), shape: s.shape }))
    .reverse();
}

/** Area of every symbol, for the checks. */
export function symbolBoxes(item: Item): { name: string; box: HitBox['box'] }[] {
  return resolve(item, {}).map((s, i) => ({ name: `${i} (${s.shape.id ?? s.use})`, box: boxOf(s) }));
}

export const boxPath = ([x, y, w, h]: HitBox['box'], grow = 0.3): string => rectPath(x - grow, y - grow, w + 2 * grow, h + 2 * grow, 0.5);
export const millimetres = n;

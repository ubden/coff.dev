import { spotOf } from './route.ts';
import { bendsFromSteps } from './wokwi-ways.ts';
import { place, type Item, type Point, type Text } from '@coff/catalog';
import type { Hands } from './bench.ts';
import { keyName, keysOf } from './grips.ts';
import { deskBox, freshId, round, snap, toDesk, WIRE_COLORS, type End, type Items, type Placed, type Project, type Turn, type WireColor } from './project.ts';
import { HELPERS, MM, namesOfPins, nearest, oursFor, startOf, wokwiInstead, type Ours } from './wokwi-parts.ts';

/** Opens circuits drawn with Wokwi. The format is documented at https://docs.wokwi.com/diagram-format. */

export interface WokwiPart {
  id: string;
  type: string;
  left?: number;
  top?: number;
  rotate?: number;
  attrs?: Record<string, unknown>;
}

export interface WokwiDiagram {
  parts: WokwiPart[];
  connections: [from: string, to: string, color?: string, path?: unknown][];
}

/** More than anybody draws; stops a damaged or hostile file from filling the memory. */
const MOST = { parts: 500, connections: 10_000 };

/** Reads a diagram.json. Anything else gives undefined. */
export function readWokwi(text: string): WokwiDiagram | undefined {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  const d = data as Partial<WokwiDiagram> | null;
  if (typeof d !== 'object' || d === null || !Array.isArray(d.parts) || !Array.isArray(d.connections)) return undefined;
  if (d.parts.length > MOST.parts || d.connections.length > MOST.connections) return undefined;
  const number = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(-1e5, Math.min(1e5, v)) : 0);
  const parts = d.parts.flatMap((p) => (p && typeof p.id === 'string' && typeof p.type === 'string' ? [{ id: p.id, type: p.type, left: number(p.left), top: number(p.top), rotate: number(p.rotate), attrs: typeof p.attrs === 'object' && p.attrs ? p.attrs : {} }] : []));
  const connections = d.connections.filter((c) => Array.isArray(c) && typeof c[0] === 'string' && typeof c[1] === 'string');
  return { parts, connections };
}

const isFlag = (type: string): boolean => type === 'wokwi-vcc' || type === 'wokwi-gnd';
/** Flags for the supply get it from the board. A circuit without one has a supply unit. */
const BENCH = 'korad/ka3005d';

/** Catalogue items a diagram may need. */
export const wokwiItems = (d: WokwiDiagram): string[] => {
  const found = d.parts.flatMap((p) => {
    const ours = oursFor(p.type, p.attrs);
    return ours ? [ours.item, ...(ours.with ?? []).map((w) => w.item)] : [];
  });
  return [...new Set([...found, ...(d.parts.some((p) => isFlag(p.type) || oursFor(p.type, p.attrs)?.power) ? [BENCH] : [])])];
};

/** Finds the pin that Wokwi calls `name`. */
export function wokwiPin(item: Item, name: string): string | undefined {
  if (item.category === 'breadboard') return hole(item, name);
  const names = namesOfPins(item.id);
  const wanted = names[name] ?? name;
  const plain = (s: string) => s.toLowerCase().replace(/^3\.3v?/, '3v3').replace(/[^a-z0-9+']/g, '');
  const exact = item.pins.find((p) => p.id === wanted) ?? item.pins.find((p) => plain(p.id) === plain(wanted));
  if (exact) return exact.id;
  const numbered = /^(.+)\.(\d+)$/.exec(wanted);
  const base = numbered?.[1] ?? wanted;
  const same = item.pins.filter((p) => p.label !== undefined && plain(p.label) === plain(base));
  if (same.length) return (same[Number(numbered?.[2] ?? 1) - 1] ?? same[0]!).id;
  const own = item.pins.find((p) => plain(p.id) === plain(names[base] ?? base));
  if (own) return own.id;
  // "13", "D13", "IO13" and "GP13" are all ways to write the same number.
  const digit = /^(?:d|io|g|gp|gpio)?(\d+)$/i.exec(base)?.[1];
  const written = digit === undefined ? undefined : ['D', 'GPIO', 'GP', 'IO'].map((s) => s + digit).find((id) => item.pins.some((p) => p.id === id));
  return written ?? item.pins.find((p) => p.functions?.some((f) => plain(f) === plain(base)))?.id;
}

/** "10t.a" is column 10 in the upper half, "bn.4" the fourth hole of the lower minus rail. Ours has row j on top. */
function hole(item: Item, name: string): string | undefined {
  const field = /^(\d+)[tb]\.([a-j])$/.exec(name);
  const rail = /^([tb])([pn])\.(\d+)$/.exec(name);
  const id = field ? `${'jihgfedcba'['abcdefghij'.indexOf(field[2]!)]}${field[1]}` : rail ? `${rail[1] === 't' ? 'R' : 'L'}${rail[2] === 'p' ? '+' : '-'}${rail[3]}` : undefined;
  return id !== undefined && item.pins.some((p) => p.id === id) ? id : undefined;
}

export interface Brought {
  project: Project;
  /** Types that have no counterpart in the catalogue, each named once. */
  unknown: string[];
  /** Wires that led to such a part or to a pin ours does not have. */
  lost: number;
  /** What is a little different here, and what to do about parts that did not come along. */
  notes: Text[];
  /** What the attributes say about the world around the parts when the power comes on. */
  hands: Record<string, Hands>;
  /** Their name of a part and ours. */
  names: ReadonlyMap<string, string>;
  /** All things that stand for a part of theirs, the first one is the one in `names`. */
  things: ReadonlyMap<string, readonly string[]>;
  /** Our pin for one of theirs, `uno:13`. */
  end: (text: string) => End | undefined;
}

/** One of their parts on our desk: the things that stand for it, and which part of a shared chip it is. */
interface There {
  things: { placed: Placed; item: Item }[];
  ours: Ours;
  unit?: Record<string, string>;
}

/** Turns a diagram into a project. `known` holds the items of `wokwiItems` that exist, `chips` those that the project itself describes, by their type, and `broken` why others of them cannot be used. */
export function fromWokwi(d: WokwiDiagram, known: Items, name = '', chips: ReadonlyMap<string, Item> = new Map(), broken: ReadonlyMap<string, Text> = new Map()): Brought {
  const items: Items = chips.size ? new Map([...known, ...[...chips.values()].map((i) => [i.id, i] as const)]) : known;
  const unknown = new Set<string>();
  const notes = new Map<string, Text>();
  const tell = (text: Text | undefined): void => void (text && notes.set(text.en, text));
  const hands: Record<string, Hands> = {};
  const project: Project = { format: 1, name, items: [], wires: [] };
  const uids = new Map<string, There>();
  /** Chips with several gates, and which of them are free. */
  const packed: { there: There; left: Record<string, string>[] }[] = [];
  /** Wires that theirs does without: among the things of one part, and to the supply. */
  const inside: [End, End][] = [];
  const fed: { end: End; kind: 'rail' | 'ground' }[] = [];
  const put = (placed: Omit<Placed, 'uid'>): Placed => {
    const full: Placed = { uid: freshId(project, 'i'), ...placed };
    project.items.push(full);
    return full;
  };

  for (const p of d.parts) {
    const attrs = p.attrs ?? {};
    const own = chips.get(p.type);
    const ours = own ? ownOf(own, attrs) : oursFor(p.type, attrs);
    const item = ours && items.get(ours.item);
    if (!ours || !item || ours.with?.some((w) => !items.has(w.item))) {
      if (Object.hasOwn(HELPERS, p.type)) tell(HELPERS[p.type]);
      else {
        unknown.add(p.type);
        const instead = broken.get(p.type) ?? wokwiInstead(p.type);
        if (instead) tell({ tr: `${plainName(p.type)}: ${instead.tr}`, en: `${plainName(p.type)}: ${instead.en}` });
      }
      continue;
    }
    if (uids.has(p.id)) continue;
    tell(ours.note);
    // The next free gate of a chip that is there already.
    const chip = ours.units && packed.find((c) => c.there.ours.item === ours.item && c.left.length);
    if (chip) {
      uids.set(p.id, { ...chip.there, unit: chip.left.shift()! });
      continue;
    }
    const label = typeof attrs.label === 'string' ? attrs.label.trim() : '';
    // `"key": "a"` on a push button
    const key = typeof attrs.key === 'string' && attrs.key ? keyName(attrs.key) : undefined;
    const spot = where(p, ours, item);
    const first = put({ item: ours.item, ...spot, ...(ours.props && { props: ours.props }), ...(label && { name: label }), ...(key && keysOf(item, ours.props).length === 1 && { keys: { [keysOf(item, ours.props)[0]!.hand]: key } }) });
    const things = [{ placed: first, item }];
    for (const more of ours.with ?? []) {
      const other = items.get(more.item)!;
      // Beside the first one, on the same side of it however it is turned.
      const middle = toDesk(first, item, [more.at[0] + other.size[0] / 2, more.at[1] + other.size[1] / 2]);
      things.push({ placed: put({ item: more.item, at: [round(middle[0] - other.size[0] / 2), round(middle[1] - other.size[1] / 2)], rot: spot.rot, ...(more.props && { props: more.props }) }), item: other });
    }
    const there: There = { things, ours };
    for (const [a, b] of ours.joined ?? []) inside.push([[things[a[0]]!.placed.uid, a[1]], [things[b[0]]!.placed.uid, b[1]]]);
    for (const [pin, kind] of Object.entries(ours.power ?? {})) fed.push({ end: [first.uid, pin], kind });
    const start = startOf(p.type, attrs);
    if (start) hands[first.uid] = start;
    if (ours.units) {
      const [unit, ...left] = ours.units;
      there.unit = unit!;
      packed.push({ there, left });
    }
    uids.set(p.id, there);
  }
  // Their flags work without a board too, ours need something that gives power.
  const flags = d.parts.some((p) => isFlag(p.type)) || fed.length > 0;
  if (flags && !project.items.some((i) => items.get(i.item)!.kind === 'board') && items.has(BENCH) && project.items.length) {
    const low = Math.max(...project.items.map((i) => deskBox(i, items.get(i.item)!)).map(([, y, , h]) => y + h));
    put({ item: BENCH, at: [0, round(low + 12)], rot: 0, props: { volts: 5 } });
    tell({ tr: 'Devrede kart olmadığı için bir güç kaynağı eklendi, 5 V verir.', en: 'The circuit has no board, so a supply unit was added. It gives 5 V.' });
  }

  const end = (text: string): { end: End } | { knot: string } | { gone: true } => {
    const cut = text.indexOf(':');
    const [id, pinName] = [text.slice(0, cut), text.slice(cut + 1)];
    const there = uids.get(id);
    if (there) {
      const { things, ours, unit } = there;
      const base = pinName.replace(/\.\d+$/, '');
      if (unit) return unit[pinName] === undefined ? { gone: true } : { end: [things[0]!.placed.uid, unit[pinName]!] };
      const leg = ours.legs?.[pinName] ?? ours.legs?.[base];
      const pin = leg ? leg[1] : wokwiPin(things[0]!.item, pinName);
      if (pin === undefined) return (tell(ours.without?.[pinName] ?? ours.without?.[base]), { gone: true });
      return { end: [things[leg?.[0] ?? 0]!.placed.uid, pin] };
    }
    const helper = d.parts.find((p) => p.id === id);
    if (helper?.type === 'wokwi-junction') return { knot: id };
    if (helper?.type === 'wokwi-gnd') return supply('ground') ?? { gone: true };
    if (helper?.type === 'wokwi-vcc') return supply('rail') ?? { gone: true };
    return { gone: true };
  };
  /** Flags mean 5 V. Chips get what the board itself works with, or they would not understand each other. */
  const supply = (kind: 'ground' | 'rail', chip = false): { end: End } | undefined => {
    for (const placed of project.items) {
      const item = items.get(placed.item)!;
      if (placed.item === BENCH) return { end: [placed.uid, kind === 'rail' ? '+' : '-'] };
      const volts = chip ? (item.limits.logicVolts?.value ?? 5) : 5;
      const pin = item.kind === 'board' ? (item.pins.find((p) => p.kind === kind && p.volts === volts) ?? item.pins.find((p) => p.kind === kind)) : undefined;
      if (pin) return { end: [placed.uid, pin.id] };
    }
    return undefined;
  };

  // Legs in a breadboard are written as connections without a colour that name the board: ["$bb"].
  const seats = new Map<string, [pin: string, board: string, hole: string][]>();
  const wires: { a: ReturnType<typeof end>; b: ReturnType<typeof end>; color: string; seat?: string; steps?: unknown }[] = [];
  let lost = 0;
  // Pins of helpers that the simulator itself is here lead nowhere, and nothing is missing.
  const silent = new Set(d.parts.flatMap((p) => (HELPERS[p.type] && Object.hasOwn(HELPERS, p.type) ? [p.id] : [])));
  for (const [from, to, color, path] of d.connections) {
    // The serial monitor of theirs is no part.
    if ([from, to].some((e) => e.startsWith('$') || silent.has(e.slice(0, e.indexOf(':'))))) continue;
    const [a, b] = [end(from), end(to)];
    const wire: (typeof wires)[number] = { a, b, color: String(color ?? ''), steps: path };
    if (Array.isArray(path) && path[0] === '$bb' && 'end' in a && 'end' in b) {
      const isBoard = (e: End) => items.get(project.items.find((i) => i.uid === e[0])!.item)!.category === 'breadboard';
      const [leg, into] = isBoard(b.end) ? [a.end, b.end] : [b.end, a.end];
      if (isBoard(into) && !isBoard(leg)) {
        wire.seat = leg[0];
        seats.set(leg[0], [...(seats.get(leg[0]) ?? []), [leg[1], ...into]]);
      }
    }
    wires.push(wire);
  }

  const byUid = new Map(project.items.map((i) => [i.uid, i]));
  const seated = new Set<string>();
  for (const [uid, legs] of seats) if (sit(byUid.get(uid)!, legs, byUid, items)) seated.add(uid);
  spread(project, items, seated);

  // Knots join everything that leads to them; one wire less than ends does the same.
  const knots = new Map<string, End>();
  for (let more = true; more; ) {
    more = false;
    for (const { a, b } of wires)
      for (const [x, y] of [[a, b], [b, a]] as const) {
        const there = 'end' in y ? y.end : 'knot' in y ? knots.get(y.knot) : undefined;
        if ('knot' in x && there && !knots.has(x.knot)) (knots.set(x.knot, there), (more = true));
      }
  }
  const drawn = new Set<string>();
  const spots = new Map(project.items.map((i) => [i.uid, i]));
  const wire = (from: End, to: End, color = '', steps?: unknown): void => {
    const both = [from.join(), to.join()].sort().join('|');
    if (from.join() === to.join() || drawn.has(both)) return;
    drawn.add(both);
    const [a, b] = [spotOf(spots, items, from), spotOf(spots, items, to)];
    const bends = a && b && bendsFromSteps(steps, a.at, b.at);
    // There all wires have right angles. They get them here too as soon as somebody gave one of them corners.
    if (bends) project.way = 'square';
    project.wires.push({ id: `w${project.wires.length + 1}`, from, to, color: (color ? (nearest(color, WIRE_COLORS) as WireColor | undefined) : undefined) ?? usual([from, to], byUid, items), ...(bends && { bends }) });
  };
  for (const w of wires) {
    if (w.seat !== undefined && seated.has(w.seat)) continue;
    const [from, to] = [w.a, w.b].map((e) => ('end' in e ? e.end : 'knot' in e ? knots.get(e.knot) : undefined));
    // Where a knot was, the wire now goes somewhere else.
    if (from && to) wire(from, to, w.color, 'end' in w.a && 'end' in w.b ? w.steps : undefined);
    else lost++;
  }
  for (const [from, to] of inside) wire(from, to);
  for (const { end: from, kind } of fed) {
    const to = supply(kind, true);
    if (to) wire(from, to.end);
  }
  // An open input of such a chip picks up anything, so those that nobody uses rest on ground.
  for (const { there } of packed) {
    const { placed } = there.things[0]!;
    const ground = Object.entries(there.ours.power ?? {}).find(([pin, kind]) => kind === 'ground' && /^(GND|VSS)$/.test(pin))?.[0];
    const used = new Set(project.wires.flatMap((w) => [w.from, w.to]).flatMap(([uid, pin]) => (uid === placed.uid ? [pin] : [])));
    if (ground) for (const pin of new Set(there.ours.units!.flatMap((u) => Object.entries(u).flatMap(([n, p]) => (/^(OUT|Q|NOTQ|QN)$/.test(n) || used.has(p) ? [] : [p]))))) wire([placed.uid, ground], [placed.uid, pin]);
  }
  return { project, unknown: [...unknown], lost, notes: [...notes.values()], hands, names: new Map([...uids].map(([id, t]) => [id, t.things[0]!.placed.uid])), things: new Map([...uids].map(([id, t]) => [id, t.things.map((x) => x.placed.uid)])), end: (text) => { const e = end(text); return 'end' in e ? e.end : undefined; } };
}

function usual(ends: End[], byUid: ReadonlyMap<string, Placed>, items: Items): WireColor {
  const kinds = ends.map(([uid, pin]) => items.get(byUid.get(uid)!.item)!.pins.find((p) => p.id === pin)?.kind);
  return kinds.includes('ground') ? 'black' : kinds.includes('rail') || kinds.includes('supply') ? 'red' : 'green';
}

/** A chip of the project itself. Its attributes have the names of the controls. */
function ownOf(item: Item, attrs: Record<string, unknown>): Ours {
  const controls = Object.keys(item.props ?? {});
  const props = Object.fromEntries(
    Object.entries(attrs).flatMap(([k, v]): [string, number | string][] => {
      if (controls.includes(k)) return v !== '' && Number.isFinite(Number(v)) ? [[k, Number(v)]] : [];
      // A program may also ask for settings that have no slider.
      return ['string', 'number', 'boolean'].includes(typeof v) && String(v).length <= 1000 && item.own!.code.includes(`"${k}"`) ? [[k, typeof v === 'boolean' ? Number(v) : (v as string | number)]] : [];
    }),
  );
  return { item: item.id, ...(Object.keys(props).length && { props }) };
}

/** Their name of a type without the word in front that says nothing. */
const plainName = (type: string): string => type.replace(/^(wokwi|board|chip)-/, '');

/** Lays our item over theirs: the first mark on the same spot, turned so that the second one lies in the same direction. */
export function where(p: Pick<WokwiPart, 'left' | 'top' | 'rotate'>, known: Ours, item: Item): Pick<Placed, 'at' | 'rot'> {
  const turn = ((Math.round((p.rotate ?? 0) / 90) * 90) % 360 + 360) % 360;
  const corner: Point = [(p.left ?? 0) * MM, (p.top ?? 0) * MM];
  const [first, second] = known.marks ?? [];
  const [one, two] = [first, second].map((m) => m && item.pins.find((x) => x.id === (known.legs?.[m[0]]?.[1] ?? wokwiPin(item, m[0]))));
  // Without places of pins the middle of theirs is all there is.
  if (known.size && (!first || !second || !one || !two)) return { at: [round(corner[0] + (known.size[0] * MM - item.size[0]) / 2), round(corner[1] + (known.size[1] * MM - item.size[1]) / 2)], rot: turn as Turn };
  if (!known.size || !first || !second || !one || !two) return { at: [round(corner[0]), round(corner[1])], rot: turn as Turn };
  const [w, h] = known.size;
  // On their screen, after turning around the middle of the part.
  const theirs = ([, x, y]: readonly [string, number, number]): Point => place([(x - w / 2) * MM, (y - h / 2) * MM], [corner[0] + (w / 2) * MM, corner[1] + (h / 2) * MM], turn);
  const [a, b] = [theirs(first), theirs(second)];
  const aim = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const own = Math.atan2(two.at[1] - one.at[1], two.at[0] - one.at[0]);
  const rot = ((((Math.round(((aim - own) * 2) / Math.PI) * 90) % 360) + 360) % 360) as Turn;
  const here = toDesk({ uid: '', item: item.id, at: [0, 0], rot }, item, one.at);
  return { at: [round(a[0] - here[0]), round(a[1] - here[1])], rot };
}

/** Puts an item into the holes its legs belong in. Says no when our item has another shape. */
function sit(placed: Placed, legs: [pin: string, board: string, hole: string][], byUid: ReadonlyMap<string, Placed>, items: Items): boolean {
  const item = items.get(placed.item)!;
  const goals = legs.map(([pin, uid, into]) => {
    const board = byUid.get(uid)!;
    const boardItem = items.get(board.item)!;
    return { leg: item.pins.find((p) => p.id === pin)!.at, at: toDesk(board, boardItem, boardItem.pins.find((p) => p.id === into)!.at) };
  });
  for (const more of [0, 90, 180, 270]) {
    const rot = ((placed.rot + more) % 360) as Turn;
    const zero: Placed = { ...placed, at: [0, 0], rot };
    const here = toDesk(zero, item, goals[0]!.leg);
    const at: Point = [round(goals[0]!.at[0] - here[0]), round(goals[0]!.at[1] - here[1])];
    const fits = goals.every((g) => {
      const [x, y] = toDesk({ ...zero, at }, item, g.leg);
      return Math.hypot(x - g.at[0], y - g.at[1]) < 0.7;
    });
    if (fits) return (Object.assign(placed, { at, rot }), true);
  }
  return false;
}

/** Items of another size than theirs could cover each other: moves the later one to the closest free place. */
function spread(project: Project, items: Items, seated: ReadonlySet<string>): void {
  type Box = ReturnType<typeof deskBox>;
  const box = (p: Placed): Box => deskBox(p, items.get(p.item)!);
  const free = ([x, y, w, h]: Box): boolean => taken.every(([a, b, c, d]) => x >= a + c + 2 || x + w + 2 <= a || y >= b + d + 2 || y + h + 2 <= b);
  const fixed = new Set(project.items.filter((p) => seated.has(p.uid) || items.get(p.item)!.category === 'breadboard'));
  const taken = [...fixed].map(box);
  // Boards keep their place, small things make room.
  const rest = project.items.filter((p) => !fixed.has(p)).sort((a, b) => Number(items.get(b.item)!.kind === 'board') - Number(items.get(a.item)!.kind === 'board'));
  // So many things lie on each other only in a file that nobody drew.
  if (rest.length > MOST.parts) return;
  for (const p of rest) {
    const start = snap(p, items.get(p.item)!, { ...project, items: [] }, items);
    p.at = start;
    search: for (let ring = 0; ring < 80 && !free(box(p)); ring++)
      for (let step = 0; step < 16; step++) {
        const angle = (step * Math.PI) / 8;
        p.at = [round(start[0] + Math.round(Math.cos(angle) * ring * 2) * 2.54), round(start[1] + Math.round(Math.sin(angle) * ring * 2) * 2.54)];
        if (free(box(p))) break search;
      }
    taken.push(box(p));
  }
}

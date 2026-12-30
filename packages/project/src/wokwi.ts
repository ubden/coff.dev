import { place, type Item, type Point, type PropValues } from '@coff/catalog';
import { keyName, keysOf } from './grips.ts';
import { deskBox, freshId, round, snap, toDesk, WIRE_COLORS, type End, type Items, type Placed, type Project, type Turn, type Wire, type WireColor } from './project.ts';

/**
 * Opens circuits drawn with Wokwi. The format is documented at https://docs.wokwi.com/diagram-format,
 * sizes and pin positions are those of the MIT licensed https://github.com/wokwi/wokwi-elements.
 */

interface WokwiPart {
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

interface Known {
  item: string;
  /** Their pin name to ours, where a look at names does not find it. */
  pins?: Record<string, string>;
  /** Their size and the place of two of their pins, in their pixels; with it the item lands where theirs was. */
  size?: Point;
  marks?: [pin: string, x: number, y: number][];
  props?: (attrs: Record<string, unknown>) => PropValues;
  /** Only this kind of the part is the same thing as ours. */
  only?: (attrs: Record<string, unknown>) => boolean;
}

const MM = 25.4 / 96;

const KNOWN: Record<string, Known> = {
  'wokwi-arduino-uno': { item: 'arduino/uno-r3', size: [274, 202], marks: [['13', 125, 9], ['0', 255.5, 9]] },
  'wokwi-arduino-mega': { item: 'arduino/mega-2560-rev3', pins: { '5V.1': '5V2', '5V.2': '5V3' }, size: [388, 192], marks: [['13', 129, 9], ['0', 257.5, 9]] },
  'wokwi-arduino-nano': { item: 'arduino/nano', pins: { RESET: 'RESET1' }, size: [170, 67], marks: [['12', 19.7, 4.8], ['1', 154.1, 4.8]] },
  'wokwi-esp32-devkit-v1': { item: 'doit/esp32-devkit-v1', size: [107, 204], marks: [['EN', 5, 24], ['VIN', 5, 158.5]] },
  'board-esp32-devkit-c-v4': { item: 'espressif/esp32-devkitc-v4' },
  'board-esp32-s3-devkitc-1': { item: 'espressif/esp32-s3-devkitc-1' },
  'board-esp32-c3-devkitm-1': { item: 'espressif/esp32-c3-devkitm-1' },
  'board-esp32-c6-devkitc-1': { item: 'espressif/esp32-c6-devkitc-1' },
  'board-xiao-esp32-s3': { item: 'seeed/xiao-esp32s3' },
  'board-xiao-esp32-c3': { item: 'seeed/xiao-esp32c3' },
  'board-xiao-esp32-c6': { item: 'seeed/xiao-esp32c6' },
  'wokwi-pi-pico': { item: 'raspberry-pi/pico' },
  'board-pi-pico-w': { item: 'raspberry-pi/pico-w' },
  'board-pi-pico-2': { item: 'raspberry-pi/pico-2' },
  'board-stm32-bluepill': { item: 'generic/blue-pill-f103c8' },
  'wokwi-breadboard': { item: 'generic/breadboard-830' },
  'wokwi-breadboard-half': { item: 'generic/breadboard-400' },
  'wokwi-breadboard-mini': { item: 'generic/breadboard-400' },
  'wokwi-led': { item: 'generic/led-5mm', pins: { C: 'K' }, size: [40, 50], marks: [['A', 25, 42], ['C', 15, 42]], props: (a) => ({ color: nearest(String(a.color ?? 'red'), ['red', 'orange', 'yellow', 'green', 'blue', 'white']) ?? 'red' }) },
  'wokwi-resistor': { item: 'generic/resistor', size: [59, 11.3], marks: [['1', 0, 5.65], ['2', 58.8, 5.65]], props: (a) => ({ ohms: amount(a.value) ?? 1000 }) },
  'wokwi-pushbutton': { item: 'generic/push-button-6mm', pins: { '1.l': '1', '1.r': '2', '2.l': '3', '2.r': '4' }, size: [67, 45], marks: [['1.l', 0, 13], ['1.r', 67, 13]] },
  'wokwi-pushbutton-6mm': { item: 'generic/push-button-6mm', pins: { '1.l': '1', '1.r': '2', '2.l': '3', '2.r': '4' }, size: [28, 22.7], marks: [['1.l', 0, 2.2], ['1.r', 28, 2.2]] },
  'wokwi-potentiometer': { item: 'generic/potentiometer', pins: { GND: '1', SIG: '2', VCC: '3' }, size: [75.6, 75.6], marks: [['GND', 29, 68.5], ['VCC', 49, 68.5]] },
  'wokwi-slide-switch': { item: 'generic/slide-switch', size: [32, 35], marks: [['1', 6.5, 34], ['3', 25.5, 34]] },
  'wokwi-buzzer': { item: 'generic/buzzer-active', pins: { '1': '-', '2': '+' }, size: [64, 75.6], marks: [['1', 27, 84], ['2', 37, 84]] },
  'wokwi-servo': { item: 'towerpro/sg90', pins: { PWM: 'Signal', 'V+': 'VCC' }, size: [170, 120], marks: [['GND', 0, 50], ['PWM', 0, 69]] },
  'wokwi-hc-sr04': { item: 'generic/hc-sr04', size: [170, 94.5], marks: [['VCC', 71.3, 94.5], ['GND', 101.3, 94.5]] },
  'wokwi-dht22': { item: 'aosong/dht22', pins: { VCC: 'VDD', SDA: 'DATA' }, size: [57, 117], marks: [['VCC', 15, 114.9], ['GND', 43.8, 114.9]] },
  'wokwi-ds18b20': { item: 'analog-devices/ds18b20', pins: { VCC: 'VDD' } },
  'board-ds18b20': { item: 'analog-devices/ds18b20', pins: { VCC: 'VDD' } },
  'wokwi-pir-motion-sensor': { item: 'generic/hc-sr501', size: [91, 92.4], marks: [['VCC', 36.2, 92], ['GND', 55.6, 92]] },
  'wokwi-lcd1602': { item: 'generic/lcd1602-i2c', only: (a) => a.pins === 'i2c', marks: [['GND', 4, 32], ['SCL', 4, 60.5]], size: [303, 137] },
  'wokwi-membrane-keypad': { item: 'generic/keypad-4x4', only: (a) => String(a.columns ?? 4) === '4', size: [265, 338], marks: [['R1', 100, 338], ['C4', 167.5, 338]] },
  'wokwi-ky-040': { item: 'generic/rotary-encoder-ky-040', size: [116.5, 70.4], marks: [['CLK', 116, 7.9], ['GND', 116, 45.5]] },
  'wokwi-analog-joystick': { item: 'generic/joystick-ky-023', pins: { VCC: '5V', VERT: 'VRy', HORZ: 'VRx', SEL: 'SW' }, size: [102.8, 120], marks: [['VCC', 33, 115.8], ['GND', 71.4, 115.8]] },
  'wokwi-tm1637-7segment': { item: 'generic/tm1637-4-digit', only: (a) => a.type !== 'dp' },
  'wokwi-max7219-matrix': { item: 'generic/max7219-8x8', pins: { 'V+': 'VCC', 'V+.2': 'VCC2' }, only: (a) => String(a.chain ?? 1) === '1' },
  'wokwi-ssd1306': { item: 'generic/ssd1306-128x64-i2c', pins: { DATA: 'SDA', CLK: 'SCL', VIN: 'VCC' } },
  'board-ssd1306': { item: 'generic/ssd1306-128x64-i2c' },
  'wokwi-ili9341': { item: 'generic/ili9341-touch-28', pins: { RST: 'RESET', 'D/C': 'DC' } },
  'wokwi-mpu6050': { item: 'generic/gy-521', size: [81.6, 61.2], marks: [['INT', 7.3, 5.8], ['VCC', 74.4, 5.8]] },
  'wokwi-microsd-card': { item: 'generic/microsd-module', pins: { DI: 'MOSI', DO: 'MISO' } },
  'board-mfrc522': { item: 'generic/rfid-rc522' },
  'wokwi-relay-module': { item: 'generic/relay-module-5v-1', pins: { VCC: 'DC+', GND: 'DC-' } },
  'wokwi-74hc595': { item: 'texas-instruments/sn74hc595n', pins: { Q0: 'QA', Q1: 'QB', Q2: 'QC', Q3: 'QD', Q4: 'QE', Q5: 'QF', Q6: 'QG', Q7: 'QH', Q7S: "QH'", MR: 'SRCLR', SHCP: 'SRCLK', STCP: 'RCLK', DS: 'SER' } },
};

/** Drawing helpers of theirs that are no parts: a knot in a wire, a caption, and flags for the supply. */
const HELPERS = new Set(['wokwi-junction', 'wokwi-text', 'wokwi-gnd', 'wokwi-vcc']);

const RGB: Record<string, [number, number, number]> = {
  red: [229, 40, 40], black: [20, 20, 20], yellow: [242, 210, 40], green: [40, 170, 70], blue: [50, 110, 240], orange: [245, 140, 30], purple: [145, 70, 220], white: [245, 245, 245],
  gold: [255, 215, 0], limegreen: [50, 205, 50], lime: [0, 255, 0], cyan: [0, 200, 255], violet: [200, 90, 230], magenta: [220, 40, 220], gray: [150, 150, 150], grey: [150, 150, 150], brown: [143, 72, 20], pink: [255, 150, 190],
};

/** What we use for a colour we do not have. Brown is not red, because red is for the supply. */
const LIKE: Record<string, string> = { gold: 'yellow', limegreen: 'green', lime: 'green', cyan: 'blue', violet: 'purple', magenta: 'purple', pink: 'purple', brown: 'orange', gray: 'white', grey: 'white' };

function nearest(color: string, choices: readonly string[]): string | undefined {
  const name = color.trim().toLowerCase();
  if (choices.includes(name)) return name;
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(name)?.[1];
  const full = hex?.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
  const rgb = full ? [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) : RGB[name];
  if (!rgb) return undefined;
  const closest = (names: readonly string[]) => {
    const far = (c: string) => RGB[c]!.reduce((sum, v, i) => sum + (v - rgb[i]!) ** 2, 0);
    return [...names].sort((a, b) => far(a) - far(b))[0]!;
  };
  const known = closest(Object.keys(RGB));
  const ours = LIKE[known] ?? known;
  return choices.includes(ours) ? ours : closest(choices);
}

/** "4.7k", "10k" and "220" in ohms. */
function amount(v: unknown): number | undefined {
  const m = /^\s*([\d.]+)\s*([kKmM]?)/.exec(String(v ?? ''));
  const n = m ? Number(m[1]) * { '': 1, k: 1e3, m: 1e6 }[m[2]!.toLowerCase() as '' | 'k' | 'm'] : NaN;
  return n > 0 && Number.isFinite(n) ? n : undefined;
}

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
  const number = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(-1e5, Math.min(1e5, v)) : 0);
  const parts = d.parts.flatMap((p) => (p && typeof p.id === 'string' && typeof p.type === 'string' ? [{ id: p.id, type: p.type, left: number(p.left), top: number(p.top), rotate: number(p.rotate), attrs: typeof p.attrs === 'object' && p.attrs ? p.attrs : {} }] : []));
  const connections = d.connections.filter((c) => Array.isArray(c) && typeof c[0] === 'string' && typeof c[1] === 'string');
  return { parts, connections };
}

const knownOf = (p: WokwiPart): Known | undefined => {
  const known = Object.hasOwn(KNOWN, p.type) ? KNOWN[p.type] : undefined;
  return known && (known.only?.(p.attrs ?? {}) ?? true) ? known : undefined;
};

/** Catalogue items a diagram may need. */
export const wokwiItems = (d: WokwiDiagram): string[] => [...new Set(d.parts.flatMap((p) => knownOf(p)?.item ?? []))];

/** Finds the pin that Wokwi calls `name`. */
export function wokwiPin(item: Item, name: string): string | undefined {
  if (item.category === 'breadboard') return hole(item, name);
  const names = Object.values(KNOWN).find((k) => k.item === item.id)?.pins ?? {};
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
  const written = digit === undefined ? undefined : ['D', 'GPIO', 'GP'].map((s) => s + digit).find((id) => item.pins.some((p) => p.id === id));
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
}

/** Turns a diagram into a project. `items` holds the items of `wokwiItems` that exist. */
export function fromWokwi(d: WokwiDiagram, items: Items, name = ''): Brought {
  const unknown = new Set<string>();
  const project: Project = { format: 1, name, items: [], wires: [] };
  const uids = new Map<string, { placed: Placed; item: Item }>();

  for (const p of d.parts) {
    const known = knownOf(p);
    const item = known && items.get(known.item);
    if (!known || !item) {
      if (!HELPERS.has(p.type)) unknown.add(p.type);
      continue;
    }
    if (uids.has(p.id)) continue;
    const props = known.props?.(p.attrs ?? {});
    const label = typeof p.attrs?.label === 'string' ? p.attrs.label.trim() : '';
    // `"key": "a"` on a push button
    const key = typeof p.attrs?.key === 'string' && p.attrs.key ? keyName(p.attrs.key) : undefined;
    const placed: Placed = { uid: freshId(project, 'i'), item: known.item, ...where(p, known, item), ...(props && { props }), ...(label && { name: label }), ...(key && keysOf(item, props).length === 1 && { keys: { [keysOf(item, props)[0]!.hand]: key } }) };
    project.items.push(placed);
    uids.set(p.id, { placed, item });
  }

  const end = (text: string): { end: End } | { knot: string } | { gone: true } => {
    const cut = text.indexOf(':');
    const id = text.slice(0, cut);
    const part = uids.get(id);
    if (part) {
      const pin = wokwiPin(part.item, text.slice(cut + 1));
      return pin === undefined ? { gone: true } : { end: [part.placed.uid, pin] };
    }
    const helper = d.parts.find((p) => p.id === id);
    if (helper?.type === 'wokwi-junction') return { knot: id };
    if (helper?.type === 'wokwi-gnd') return supply('ground') ?? { gone: true };
    if (helper?.type === 'wokwi-vcc') return supply('rail') ?? { gone: true };
    return { gone: true };
  };
  const supply = (kind: 'ground' | 'rail'): { end: End } | undefined => {
    for (const { placed, item } of uids.values()) {
      const pin = item.kind === 'board' ? (item.pins.find((p) => p.kind === kind && p.volts === 5) ?? item.pins.find((p) => p.kind === kind)) : undefined;
      if (pin) return { end: [placed.uid, pin.id] };
    }
    return undefined;
  };

  // Legs in a breadboard are written as connections without a colour that name the board: ["$bb"].
  const seats = new Map<string, [pin: string, board: string, hole: string][]>();
  const wires: { a: ReturnType<typeof end>; b: ReturnType<typeof end>; color: string; seat?: string }[] = [];
  let lost = 0;
  for (const [from, to, color, path] of d.connections) {
    // The serial monitor of theirs is no part.
    if (from.startsWith('$') || to.startsWith('$')) continue;
    const [a, b] = [end(from), end(to)];
    const wire: (typeof wires)[number] = { a, b, color: String(color ?? '') };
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
  for (const w of wires) {
    if (w.seat !== undefined && seated.has(w.seat)) continue;
    const [from, to] = [w.a, w.b].map((e) => ('end' in e ? e.end : 'knot' in e ? knots.get(e.knot) : undefined));
    if (!from || !to) {
      lost++;
      continue;
    }
    if (from.join() === to.join() || project.wires.some((o) => [o.from.join(), o.to.join()].sort().join('|') === [from.join(), to.join()].sort().join('|'))) continue;
    const wire: Wire = { id: `w${project.wires.length + 1}`, from, to, color: (w.color ? (nearest(w.color, WIRE_COLORS) as WireColor | undefined) : undefined) ?? usual([from, to], byUid, items) };
    project.wires.push(wire);
  }
  return { project, unknown: [...unknown], lost };
}

function usual(ends: End[], byUid: ReadonlyMap<string, Placed>, items: Items): WireColor {
  const kinds = ends.map(([uid, pin]) => items.get(byUid.get(uid)!.item)!.pins.find((p) => p.id === pin)?.kind);
  return kinds.includes('ground') ? 'black' : kinds.includes('rail') || kinds.includes('supply') ? 'red' : 'green';
}

/** Lays our item over theirs: the first mark on the same spot, turned so that the second one lies in the same direction. */
function where(p: WokwiPart, known: Known, item: Item): Pick<Placed, 'at' | 'rot'> {
  const turn = ((Math.round((p.rotate ?? 0) / 90) * 90) % 360 + 360) % 360;
  const corner: Point = [(p.left ?? 0) * MM, (p.top ?? 0) * MM];
  const [first, second] = known.marks ?? [];
  const [one, two] = [first, second].map((m) => m && item.pins.find((x) => x.id === wokwiPin(item, m[0])));
  if (!known.size || !first || !second || !one || !two) return { at: [round(corner[0]), round(corner[1])], rot: turn as Turn };
  const [w, h] = known.size;
  // On their screen, after turning around the middle of the part.
  const theirs = ([, x, y]: [string, number, number]): Point => place([(x - w / 2) * MM, (y - h / 2) * MM], [corner[0] + (w / 2) * MM, corner[1] + (h / 2) * MM], turn);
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
  const box = (p: Placed) => deskBox(p, items.get(p.item)!);
  const free = (p: Placed, others: Placed[]): boolean => {
    const [x, y, w, h] = box(p);
    return others.every((o) => {
      const [a, b, c, d] = box(o);
      return x >= a + c + 2 || x + w + 2 <= a || y >= b + d + 2 || y + h + 2 <= b;
    });
  };
  const fixed = project.items.filter((p) => seated.has(p.uid) || items.get(p.item)!.category === 'breadboard');
  // Boards keep their place, small things make room.
  const rest = project.items.filter((p) => !fixed.includes(p)).sort((a, b) => Number(items.get(b.item)!.kind === 'board') - Number(items.get(a.item)!.kind === 'board'));
  for (const p of rest) {
    const start = snap(p, items.get(p.item)!, { ...project, items: [] }, items);
    p.at = start;
    search: for (let ring = 0; ring < 80 && !free(p, fixed); ring++)
      for (let step = 0; step < 16; step++) {
        const angle = (step * Math.PI) / 8;
        p.at = [round(start[0] + Math.round(Math.cos(angle) * ring * 2) * 2.54), round(start[1] + Math.round(Math.sin(angle) * ring * 2) * 2.54)];
        if (free(p, fixed)) break search;
      }
    fixed.push(p);
  }
}

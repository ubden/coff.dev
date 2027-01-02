import { limitOf, propOf, type Item, type Pin, type Point } from '@coff/catalog';
import { buttonsOf } from './grips.ts';
import { buildNets, type Contact } from './nets.ts';
import { deskBox, freshId, GRID, pluggedHoles, round, toDesk, type End, type Items, type Placed, type Project, type Turn, type Wire, type WireColor } from './project.ts';

/** What a program does with a pin. */
export interface PinUse {
  /** It measures a voltage. */
  reads?: boolean;
  /** It sends PWM. */
  pulses?: boolean;
  /** An interrupt wakes the program. */
  wakes?: boolean;
  /** It puts a voltage on the wire, or switches the resistor to plus on. */
  drives?: boolean;
  /** A library uses it for this line of a bus without naming the pin. */
  bus?: string;
}

/** A pin of the old board that has no place on the new one. Its wires are taken off. */
export interface LostPin {
  pin: string;
  /** supply: the new board does not take this voltage; pins: nothing suitable is free. */
  why: 'supply' | 'pins';
  volts?: number;
}

export interface Swap {
  project: Project;
  /** Pin of the old board, pin of the new one: those with a wire and those the program names, also inside at a button. */
  pins: [from: string, to: string][];
  lost: LostPin[];
  /** Wires that now start at the weaker supply, because their parts send their voltage back to the board. */
  calmed: string[];
  /** Pairs of resistors that make a signal small enough: the pin of the part, and what they do to it. */
  divided: { part: End; pin: string; volts: number; to: number; ohms: [number, number] }[];
}

const BUSES = ['I2C SDA', 'I2C SCL', 'SPI MOSI', 'SPI MISO', 'SPI SCK', 'SPI CS'];
const does = (p: Pin, word: string): boolean => p.functions?.includes(word) ?? false;
const measures = (p: Pin): boolean => p.functions?.some((f) => f.startsWith('ADC')) ?? false;
const wakes = (p: Pin): boolean => p.functions?.some((f) => /^INT\d/.test(f)) ?? false;
const signals = (p: Pin): boolean => p.kind === 'io' || p.kind === 'input' || p.kind === 'output';

/** What the wire on a pin asks of the board. */
interface Want {
  pin: Pin;
  bus?: string;
  adc: boolean;
  pwm: boolean;
  wake: boolean;
  /** A pin that can only read is enough. */
  hears: boolean;
  /** Volts that a part puts on the wire. */
  volts: number;
  /** The pin that sends them, when it is alone on the wire. */
  sender?: End;
  /** The other ends of its wires, on the desk. */
  ends: Point[];
}

/**
 * Puts another board in the place of this one. Every wire moves to a pin that does the same job, near the
 * part it comes from. `uses`: what the program does with the pins of the old board, also with those that
 * have no wire. With a `resistor` from the catalogue it also makes signals smaller that the new board cannot bear.
 */
export function swapBoard(project: Project, items: Items, uid: string, to: Item, uses: ReadonlyMap<string, PinUse> = new Map(), resistor?: Item): Swap {
  const old = project.items.find((i) => i.uid === uid)!;
  const from = items.get(old.item)!;
  const nets = buildNets(project, items);
  const others = project.items.flatMap((placed) => (placed.uid === uid || !items.has(placed.item) ? [] : [{ placed, item: items.get(placed.item)! }]));
  const spot = (end: readonly [string, string]): Point | undefined => {
    const o = others.find((x) => x.placed.uid === end[0]);
    const pin = o?.item.pins.find((p) => p.id === end[1]);
    return o && pin && toDesk(o.placed, o.item, pin.at);
  };

  // A board in a breadboard is connected by its legs. The new one stands next to it and gets wires.
  const legs = others.flatMap(({ placed, item }) =>
    pluggedHoles(old, from, placed, item)
      .filter(([pin]) => (nets.of(uid, pin)?.contacts ?? []).some((c) => c.placed.uid !== uid && c.item.category !== 'breadboard'))
      .map(([pin, hole]) => ({ pin, end: [placed.uid, hole] as [string, string] })),
  );
  const wires = project.wires.flatMap((w) => {
    if (w.from[0] === uid && w.to[0] === uid) return [];
    return w.from[0] === uid ? [{ pin: w.from[1], end: w.to }] : w.to[0] === uid ? [{ pin: w.to[1], end: w.from }] : [];
  });
  const inner = project.wires.flatMap((w) => (w.from[0] === uid && w.to[0] === uid ? [w.from[1], w.to[1]] : []));
  const ends = new Map<string, Point[]>();
  for (const { pin, end } of [...wires, ...legs]) ends.set(pin, [...(ends.get(pin) ?? []), ...(spot(end) ?? []).length ? [spot(end)!] : []]);
  for (const pin of inner) if (!ends.has(pin)) ends.set(pin, []);

  const around = (id: string): Contact[] => (nets.of(uid, id)?.contacts ?? []).filter((c) => c.placed.uid !== uid);
  // A button on the board itself that the program reads: the new board may have one as well, on a pin of its own.
  const [mine, theirs] = [from, to].map((i) => buttonsOf(i).map((b) => b.pin)) as [string[], string[]];
  const presses = new Map(mine.filter((id) => uses.has(id) && !ends.has(id)).flatMap((id, i) => (theirs[i] ? [[id, theirs[i]] as const] : [])));
  const inUse = from.pins.filter((p) => ends.has(p.id) || (uses.has(p.id) && !presses.has(p.id)));
  const sockets = inUse.filter((p) => signals(p));

  /** Two pins of the old board that are one inside stay one. */
  const twin = new Map<string, string>();
  for (const group of from.joined ?? []) {
    const [first, ...rest] = sockets.filter((p) => group.includes(p.id));
    for (const p of rest) twin.set(p.id, first!.id);
  }

  const wants: Want[] = sockets.flatMap((pin) => {
    if (twin.has(pin.id)) return [];
    const all = [pin.id, ...sockets.filter((p) => twin.get(p.id) === pin.id).map((p) => p.id)];
    const use: PinUse = Object.assign({}, ...all.map((id) => uses.get(id) ?? {}));
    const parts = around(pin.id).filter((c) => signals(c.pin));
    const said = all.some((id) => uses.has(id));
    const has = (word: string) => parts.some((c) => does(c.pin, word));
    // The pin talks on a bus when the part does and the old pin can. Other pins of a bus are plain ones here.
    const bus =
      use.bus ?? BUSES.find((b) => has(b) && all.some((id) => does(from.pins.find((p) => p.id === id)!, b))) ?? (has('UART TX') && does(pin, 'UART RX') ? 'UART RX' : has('UART RX') && does(pin, 'UART TX') ? 'UART TX' : undefined);
    const sends = parts.filter((c) => c.pin.kind !== 'input' && !does(c.pin, 'SINK')).map((c) => ({ c, volts: (limitOf(c.item, 'outputVoltsMax', c) ?? limitOf(c.item, 'logicVolts', c))?.value ?? 0 }));
    const loudest = sends.sort((a, b) => b.volts - a.volts)[0];
    return [
      {
        pin,
        ...(bus && { bus }),
        adc: use.reads ?? (!said && (has('ANALOG OUT') || (/^A\d+$/.test(pin.id) && !bus && parts.every((c) => c.pin.kind !== 'input')))),
        pwm: use.pulses ?? (!said && has('PWM') && does(pin, 'PWM')),
        wake: use.wakes ?? false,
        hears: said ? !use.drives && !use.pulses : parts.length > 0 && parts.every((c) => c.pin.kind === 'output'),
        volts: loudest?.volts ?? 0,
        ...(loudest?.c.pin.kind === 'output' && parts.length === 1 && { sender: [loudest.c.placed.uid, loudest.c.pin.id] as End }),
        ends: all.flatMap((id) => ends.get(id) ?? []),
      },
    ];
  });

  // A program that names its two I2C pins may sit on any pair of them. On the new board they go to the pair made for it.
  const pair = (['I2C SDA', 'I2C SCL'] as const).map((b) => [b, wants.filter((w) => !w.bus && around(w.pin.id).some((c) => c.item.i2c && does(c.pin, b)))] as const);
  if (!wants.some((w) => w.bus?.startsWith('I2C')) && pair.every(([b, found]) => found.length === 1 && to.pins.some((p) => does(p, b)))) for (const [b, [want]] of pair) want!.bus = b;

  // A chip select alone makes no bus: then the program sends every bit itself, on any pin.
  if (!wants.some((w) => w.bus === 'SPI SCK')) for (const w of wants) if (w.bus === 'SPI CS') delete w.bus;

  // Power
  const feeds = inUse.filter((p) => p.kind === 'rail' || p.kind === 'supply');
  const own = limitOf(to, 'logicVolts')?.value;
  const rails = to.pins.filter((r) => r.kind === 'rail' && r.volts !== undefined);
  const odd = (r: Pin) => Number(r.optional ?? false) + (/^(IOREF|VBAT|AVDD|VDD|BAT|ICSP|QWIIC|VRTC|E5V|U5V)/.test(r.id) ? 5 : 0);
  /** Runs on the voltage of the new board as well: sensors, buttons, dimmers. Then its signals suit the board too. */
  const calm = (c: Contact): boolean => {
    if (own === undefined || c.item.category === 'motor') return false;
    if (!c.item.pins.some((p) => p.kind === 'supply')) return !c.item.pins.some((p) => p.kind === 'rail') && c.item.pins.length <= 4;
    if (c.pin.kind !== 'supply') return true;
    const [least, most] = [limitOf(c.item, 'supplyVoltsMin', c)?.value, limitOf(c.item, 'supplyVoltsMax', c)?.value];
    return least !== undefined && least <= own + 0.05 && (most ?? own) >= own - 0.05;
  };
  const parts = (list: readonly Contact[]) => list.filter((c) => c.item.category !== 'breadboard');
  const drawn = (list: readonly Contact[]) => list.reduce((s, c) => s + (c.pin.kind === 'supply' ? (limitOf(c.item, 'supplyMilliamps', c)?.value ?? 0) : 0), 0);
  const rail = (p: Pin): Pin | undefined => {
    const users = around(p.id).filter((c) => c.pin.kind === 'supply');
    const suits = (r: Pin) => users.every((c) => (limitOf(c.item, 'supplyVoltsMin', c)?.value ?? r.volts!) <= r.volts! + 0.05 && (limitOf(c.item, 'supplyVoltsMax', c)?.value ?? r.volts!) >= r.volts! - 0.05);
    const strong = (r: Pin) => drawn(users) <= (limitOf(to, 'railMilliampsMax', { pin: r })?.value ?? 300);
    const best = rails.filter(suits).sort((a, b) => odd(a) - odd(b));
    const all = parts(around(p.id));
    return (all.length && all.every(calm) ? best.find((r) => r.volts === own && strong(r)) : undefined) ?? best.find((r) => r.volts === p.volts) ?? (users.length ? best[0] : undefined);
  };
  /** Volts that a battery or an adapter puts on this pin of the board. */
  const fed = (p: Pin): number | undefined => around(p.id).find((c) => c.pin.kind === 'rail')?.pin.volts;
  const input = (p: Pin): Pin | undefined => {
    const volts = fed(p);
    if (volts === undefined) return to.pins.find((r) => r.kind === 'supply');
    if (p.kind === 'rail') return to.pins.find((r) => r.kind === 'rail' && r.volts === volts);
    const [least, most] = [to.limits.supplyVoltsMin?.value, to.limits.supplyVoltsMax?.value];
    const pin = to.pins.find((r) => r.kind === 'supply' && !/^(VBAT|VRTC)/.test(r.id));
    if (pin && least !== undefined && most !== undefined && volts >= least - 0.05 && volts <= most + 0.05) return pin;
    // Many boards take 5 V from outside at the pin that gives them away, and have no other way in.
    return to.pins.find((r) => r.kind === 'rail' && r.volts === volts && volts > (own ?? volts));
  };
  const fixed = new Map<string, string>(presses);
  const lost: LostPin[] = [];
  for (const p of feeds) {
    const pin = p.kind === 'rail' && fed(p) === undefined ? rail(p) : input(p);
    const volts = fed(p) ?? p.volts;
    if (pin) fixed.set(p.id, pin.id);
    else if (ends.has(p.id)) lost.push({ pin: p.id, why: 'supply', ...(volts !== undefined && { volts }) });
  }
  // Motors and sensors on one line: the wires of those that also run on less voltage move to the weaker supply.
  const calmed = new Map<string, 'from' | 'to'>();
  /** This pin and those that it is one with inside of its part, also through a jumper that is on. */
  const oneInside = (item: Item, placed: Placed, pin: Pin): Pin[] => {
    const groups = [...(item.joined ?? []), ...(item.bridges ?? []).filter((b) => propOf(item, placed.props, b.prop) === b.at).map((b) => b.pins)];
    const ids = new Set([pin.id]);
    for (let old = 0; old !== ids.size; ) {
      old = ids.size;
      for (const g of groups) if (g.some((id) => ids.has(id))) for (const id of g) ids.add(id);
    }
    return item.pins.filter((p) => ids.has(p.id));
  };
  const weak = rails.filter((r) => r.volts === own).sort((a, b) => odd(a) - odd(b))[0];
  for (const p of feeds) {
    const now = to.pins.find((r) => r.id === fixed.get(p.id));
    const net = nets.of(uid, p.id);
    if (!weak || !net || now?.kind !== 'rail' || now.volts! <= own! || fed(p) !== undefined) continue;
    for (const w of project.wires) {
      if (w.from[0] === uid || w.to[0] === uid || nets.of(...w.from) !== net || calmed.has(w.id)) continue;
      const cut = buildNets({ ...project, wires: project.wires.filter((o) => o.id !== w.id) }, items);
      for (const [side, back] of [['from', 'to'], ['to', 'from']] as const) {
        const away = cut.of(...w[back]);
        if (cut.of(...w[side]) === away || cut.of(...w[side]) !== cut.of(uid, p.id)) continue;
        // A pin without another wire is in no net any more.
        const lone = others.find((o) => o.placed.uid === w[back][0]);
        const pin = lone?.item.pins.find((x) => x.id === w[back][1]);
        const behind = parts(away?.contacts ?? (lone && pin ? oneInside(lone.item, lone.placed, pin).map((p) => ({ ...lone, pin: p })) : []));
        if (behind.length && behind.every(calm)) calmed.set(w.id, side);
      }
    }
  }
  const resets = (i: Item) => i.pins.filter((p) => p.kind === 'control' && /^(RESET|RST|EN|RUN|NRST|CHIP_PU)/i.test(p.id));
  for (const p of inUse.filter((x) => x.kind === 'control')) {
    const pin = resets(from).includes(p) ? resets(to)[0] : undefined;
    if (pin) fixed.set(p.id, pin.id);
    else lost.push({ pin: p.id, why: 'pins' });
  }

  const taken = others.filter(({ placed, item }) => !overlaps(deskBox(old, from), deskBox(placed, item)) || item.category !== 'breadboard' || legs.length > 0).map(({ placed, item }) => deskBox(placed, item));
  const grounds = inUse.filter((p) => p.kind === 'ground');
  let best: { placed: Placed; pins: Map<string, string>; missing: string[]; cost: number } | undefined;
  for (const [rot, extra] of [[0, 0], [90, 0.12], [270, 0.12], [180, 0.25]] as [Turn, number][]) {
    const { name, code, files, language } = old;
    const placed: Placed = { uid, item: to.id, at: old.at, rot, ...(name !== undefined && { name }), ...(code !== undefined && { code }), ...(files && { files }), ...(language && { language }) };
    placed.at = place(placed, to, deskBox(old, from), taken);
    const at = new Map(to.pins.map((p) => [p.id, toDesk(placed, to, p.at)]));
    const seats = seat(wants, to, at, new Set(fixed.values()));
    const pins = new Map([...fixed, ...seats.pins]);
    // Every ground wire takes the nearest ground that is still free, while there are enough of them.
    const free = to.pins.filter((p) => p.kind === 'ground');
    for (const p of grounds) {
      const pin = [...free].sort((a, b) => far(at.get(a.id)!, ends.get(p.id) ?? []) - far(at.get(b.id)!, ends.get(p.id) ?? []))[0];
      if (!pin) continue;
      pins.set(p.id, pin.id);
      if (free.length > 1) free.splice(free.indexOf(pin), 1);
    }
    const length = [...pins].reduce((s, [a, b]) => s + (ends.get(a) ?? []).reduce((n, e) => n + far(at.get(b)!, [e]), 0), 0);
    const cost = length * (1 + extra) + seats.missing.length * 1e4;
    if (!best || cost < best.cost - 1e-6) best = { placed, pins, missing: seats.missing, cost };
  }
  const { placed, pins, missing } = best!;
  for (const [second, first] of twin) if (pins.has(first)) pins.set(second, pins.get(first)!);
  for (const p of missing) lost.push({ pin: p, why: 'pins' });

  // The same board in another version still fits into the same holes.
  const stay: Placed = { ...placed, at: old.at, rot: old.rot };
  if (legs.length && legs.every(({ pin, end }) => others.some((o) => o.placed.uid === end[0] && pluggedHoles(stay, to, o.placed, o.item).some(([p, hole]) => p === pin && hole === end[1])))) {
    const same = new Map([...pins].map(([a, b]) => [a, legs.some((l) => l.pin === a) ? a : b]));
    if (new Set(same.values()).size === new Set(pins.values()).size) return finish(stay, same, []);
  }
  return finish(placed, pins, legs);

  function finish(put: Placed, map: ReadonlyMap<string, string>, extra: typeof legs): Swap {
    const next: Project = { ...project, items: project.items.map((i) => (i.uid === uid ? put : i)), wires: [] };
    const end = (e: readonly [string, string]): Wire['from'] | undefined => (e[0] !== uid ? [e[0], e[1]] : map.has(e[1]) ? [uid, map.get(e[1])!] : undefined);
    for (const w of project.wires) {
      const side = calmed.get(w.id);
      const [a, b] = [side === 'from' ? ([uid, weak!.id] as End) : end(w.from), side === 'to' ? ([uid, weak!.id] as End) : end(w.to)];
      if (a && b) next.wires.push({ ...w, from: a, to: b });
    }
    const colors: WireColor[] = ['yellow', 'green', 'blue', 'orange', 'purple', 'white'];
    extra.forEach(({ pin, end: hole }, i) => {
      const kind = from.pins.find((p) => p.id === pin)!.kind;
      const a = map.get(pin);
      if (a) next.wires.push({ id: freshId({ ...next, wires: [...project.wires, ...next.wires] }, 'w'), from: [uid, a], to: hole, color: kind === 'ground' ? 'black' : kind === 'rail' || kind === 'supply' ? 'red' : colors[i % colors.length]! });
    });
    const divided = divide(next, put, map);
    const order = new Map(from.pins.map((p, i) => [p.id, i]));
    return { project: next, calmed: [...calmed.keys()], divided, pins: [...map].sort((a, b) => (order.get(a[0]) ?? 999) - (order.get(b[0]) ?? 999)), lost };
  }

  /** Two resistors for every signal that is too strong: one in the wire, one from the pin to ground. */
  function divide(next: Project, put: Placed, map: ReadonlyMap<string, string>): Swap['divided'] {
    const out: Swap['divided'] = [];
    if (!resistor || own === undefined) return out;
    const [leg, other] = resistor.pins.map((p) => p.id) as [string, string];
    const boxes = [...taken, deskBox(put, to)];
    for (const { sender, volts, pin, bus } of wants) {
      const seat = to.pins.find((p) => p.id === map.get(pin.id));
      const most = seat && limitOf(to, 'ioVoltsMax', { pin: seat })?.value;
      if (!sender || bus || !seat || most === undefined || volts <= most + 0.001) continue;
      const wire = next.wires.find((w) => [w.from, w.to].some((e) => e[0] === uid && e[1] === seat.id));
      const lower = [470, 680, 1000, 1500, 2000, 3300, 4700, 10000].filter((r) => (volts * r) / (1000 + r) <= Math.min(most * 0.95, own * 1.02)).at(-1);
      const here = toDesk(put, to, seat.at);
      const ground = to.pins.filter((p) => p.kind === 'ground').sort((a, b) => far(toDesk(put, to, a.at), [here]) - far(toDesk(put, to, b.at), [here]))[0];
      if (!wire || !lower || !ground) continue;
      const away = [wire.from, wire.to].find((e) => e[0] !== uid)!;
      const there = spot(away) ?? here;
      const middle: Point = [here[0] + (there[0] - here[0]) * 0.4, here[1] + (there[1] - here[1]) * 0.4];
      const add = (ohms: number): string => {
        const id = freshId({ ...next, wires: [...project.wires, ...next.wires] }, 'r');
        const placed: Placed = { uid: id, item: resistor.id, at: [0, 0], rot: 0, props: { ohms } };
        placed.at = place(placed, resistor, [...middle, 0, 0], boxes);
        boxes.push(deskBox(placed, resistor));
        next.items = [...next.items, placed];
        return id;
      };
      const [first, second] = [add(1000), add(lower)];
      const join = (a: End, b: End, color: WireColor) => next.wires.push({ id: freshId({ ...next, wires: [...project.wires, ...next.wires] }, 'w'), from: a, to: b, color });
      next.wires = next.wires.filter((w) => w !== wire);
      join(away, [first, leg], wire.color);
      join([first, other], [uid, seat.id], wire.color);
      join([second, leg], [uid, seat.id], wire.color);
      join([second, other], [uid, ground.id], 'black');
      out.push({ part: sender, pin: seat.id, volts, to: Math.round(((volts * lower) / (1000 + lower)) * 100) / 100, ohms: [1000, lower] });
    }
    return out;
  }
}

const far = (at: Point, ends: readonly Point[]): number => ends.reduce((s, e) => s + Math.hypot(e[0] - at[0], e[1] - at[1]), 0);
const overlaps = (a: readonly number[], b: readonly number[], gap = 0): boolean => a[0]! < b[0]! + b[2]! + gap && b[0]! < a[0]! + a[2]! + gap && a[1]! < b[1]! + b[3]! + gap && b[1]! < a[1]! + a[3]! + gap;

/** The new board stands where the old one stood, or as near to it as the parts around allow. */
function place(p: Placed, item: Item, was: readonly number[], taken: readonly (readonly number[])[]): Point {
  const middle: Point = [was[0]! + was[2]! / 2, was[1]! + was[3]! / 2];
  const at = ([x, y]: Point): Point => [round(middle[0] - item.size[0] / 2 + x), round(middle[1] - item.size[1] / 2 + y)];
  const free = (off: Point) => !taken.some((b) => overlaps(deskBox({ ...p, at: at(off) }, item), b, 3));
  for (let ring = 0; ring <= 60; ring++) {
    const r = ring * GRID * 2;
    const steps = ring ? 16 : 1;
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * 2 * Math.PI;
      const off: Point = [Math.round((Math.cos(a) * r) / GRID) * GRID, Math.round((Math.sin(a) * r) / GRID) * GRID];
      if (free(off)) return at(off);
    }
  }
  return at([0, 0]);
}

/** Gives each wire a pin of the new board. */
function seat(wants: readonly Want[], to: Item, at: ReadonlyMap<string, Point>, used: Set<string>): { pins: Map<string, string>; missing: string[] } {
  const pins = new Map<string, string>();
  const missing: string[] = [];
  const pwm = to.pins.some((p) => does(p, 'PWM'));
  const wake = to.pins.some(wakes);
  const busy = new Set(used);
  // A6 of a Nano and A0 of an ESP8266 measure, but never read as a button does. GPIO34 of an ESP32 does both.
  const reader = !/^(?:ATmega|ESP8266)/.test(to.chip ?? '');
  const buses = new Set(wants.flatMap((w) => w.bus?.split(' ')[0] ?? []));
  const fits = (w: Want, p: Pin): boolean => {
    if (w.bus && w.bus !== 'SPI CS') return does(p, w.bus);
    if (p.kind !== 'io' && !(p.kind === 'input' && (w.adc || (w.hears && reader)) && p.id !== 'AREF')) return false;
    if ((p.notes ?? []).some((n) => n.level === 'danger')) return false;
    return (!w.adc || measures(p)) && (!w.pwm || !pwm || does(p, 'PWM')) && (!w.wake || !wake || wakes(p));
  };
  const cost = (w: Want, p: Pin): number => {
    const functions = p.functions ?? [];
    let c = far(at.get(p.id)!, w.ends) / Math.max(1, w.ends.length) / 40;
    const cautions = (of: Pin) => (of.notes ?? []).filter((n) => n.level === 'caution').length;
    if (p.id === w.pin.id && cautions(p) <= cautions(w.pin)) c -= 100;
    // The second converter of an ESP32 stops while WiFi is on. That matters only for measuring.
    const second = functions.some((f) => f.startsWith('ADC2'));
    c += cautions(p) * 5 - (second && !w.adc ? 5 : 0) + (p.optional ? 20 : 0);
    if (w.bus) return c - (does(p, w.bus) ? 10 : 0);
    // Lines that carry the program, then lines of a bus, are kept for their own jobs.
    if (functions.some((f) => f.startsWith('UART'))) c += 6;
    if (functions.some((f) => BUSES.includes(f))) c += functions.some((f) => BUSES.includes(f) && buses.has(f.split(' ')[0]!)) ? 3 : 0.3;
    if (functions.includes('LED_BUILTIN') !== does(w.pin, 'LED_BUILTIN')) c += 1;
    if (!w.adc && measures(p)) c += 0.5;
    if (w.volts > (limitOf(to, 'ioVoltsMax', { pin: p })?.value ?? Infinity) + 0.001) c += 10;
    return c;
  };
  const hard = (w: Want) => (w.bus ? 0 : w.adc ? 1 : w.wake ? 2 : w.pwm ? 3 : 4);
  const chosen: { want: Want; pin: Pin }[] = [];
  for (const want of [...wants].sort((a, b) => hard(a) - hard(b))) {
    // Several parts may share a line of a bus.
    const pin = to.pins.filter((p) => !busy.has(p.id) && fits(want, p)).sort((a, b) => cost(want, a) - cost(want, b))[0];
    if (!pin) {
      missing.push(want.pin.id);
      continue;
    }
    busy.add(pin.id);
    chosen.push({ want, pin });
  }
  // Two wires that both get shorter when they trade places do so.
  for (let round = 0, better = true; better && round < 8; round++) {
    better = false;
    for (const a of chosen)
      for (const b of chosen) {
        if (a === b || !fits(a.want, b.pin) || !fits(b.want, a.pin)) continue;
        if (cost(a.want, b.pin) + cost(b.want, a.pin) >= cost(a.want, a.pin) + cost(b.want, b.pin) - 1e-6) continue;
        [a.pin, b.pin] = [b.pin, a.pin];
        better = true;
      }
  }
  for (const { want, pin } of chosen) pins.set(want.pin.id, pin.id);
  return { pins, missing };
}

import { limitOf, propOf, type Item } from '@coff/catalog';
import { isDiode, ledLimit, ledsOf } from './circuit.ts';
import { buildNets, buildPieces, pinKey, type Net } from './nets.ts';
import type { End, Items, Placed, Project } from './project.ts';

/** What a person does to the circuit while it has power. Nothing of this is part of the project. */
export interface Hands {
  /** Pins of a board: 1, 0 or an input with the resistor to plus inside the chip switched on. Others are inputs. */
  pins?: Record<string, 'high' | 'low' | 'up'>;
  /** Places in the list of contacts that are closed. For a switch with two ways: `true` is the second one. */
  closed?: number[];
  /** Knob of a potentiometer or the light on a light sensor, 0 to 1. */
  turned?: number;
}

export type Trouble = 'light' | 'pin' | 'rail' | 'heat' | 'switch' | 'volts';

export interface Overload {
  kind: Trouble;
  uid: string;
  pin?: string;
  value: number;
  max: number;
}

/** The steady state of a circuit: all voltages and currents after everything has settled. */
export interface Solved {
  /** False when no steady state was found; then nothing else is known. */
  settled: boolean;
  /** A supply that is shorted. Everything is off then. */
  short?: { uid: string; pin: string };
  /** Volts against ground; undefined where the pin hangs in the air. */
  volts(uid: string, pin: string): number | undefined;
  /** Amperes that flow into the item at this pin. */
  amps(uid: string, pin: string): number;
  /** Amperes from the first end of a wire to the second. */
  wire(id: string): number;
  /** Amperes through one light of the item, by its plus leg or by its own minus leg. */
  light(uid: string, pin: string): number | undefined;
  /** Switched relay or closed contact. */
  closed(uid: string): readonly number[];
  overloads: Overload[];
  /** Items whose outputs are not worked out: chips and modules only count with the current they need. */
  skipped: string[];
}

/** Something current flows through. Every flow is what goes into the part at that end. */
interface Part {
  uid: string;
  pins: (string | undefined)[];
  nodes: number[];
  flow(v: readonly number[]): number[];
  /** The flow changes evenly with the voltage. */
  even?: boolean;
}

const SOURCE_OHMS = 0.05;
const CONTACT_OHMS = 0.05;
/** The resistor to plus inside a chip; 20 to 50 kΩ in an ATmega328P, 45 kΩ in an ESP32, 50 to 80 kΩ in an RP2040. */
const PULL_OHMS = 45_000;
/** Resistance of the crystal and the bond wires of a small LED. */
const LED_OHMS = 10;
/** Typical, the catalogue has no number for it: how much more current a transistor passes than its base gets. */
const GAIN = 100;
/** Typical for an optocoupler: half of the current of its light. */
const TRANSFER = 0.5;
const FET_OHMS = 0.1;
const LEAK = 1e-10;
const SHORT_AMPS = 5;

/** Current through a junction that carries `amps` at `volts`. Straight on above `straight`, so that no number gets too large. */
function junction(volts: number, amps: number, slope: number, straight = 1): (v: number) => number {
  const zero = amps * Math.exp(-volts / slope);
  const knee = volts + slope * Math.log(straight / amps);
  return (v) => (v > knee ? straight + ((v - knee) * straight) / slope : zero * Math.exp(v / slope)) - zero;
}

const clamp = (v: number, low = 0, high = 1): number => Math.min(high, Math.max(low, v));

/** Ohms of a part that light or heat changes, between the steps the maker names. */
export function variedOhms(steps: readonly { ohms: number }[], turned: number): number {
  const at = clamp(turned) * (steps.length - 1);
  const i = Math.min(Math.floor(at), steps.length - 2);
  const [a, b] = [steps[i]!.ohms, steps[i + 1]!.ohms];
  return a * (b / a) ** (at - i);
}

/** Two ways, of which one is always closed. */
export const isTwoWay = (item: Item): boolean => item.contacts?.length === 2 && item.contacts[0]![0] === item.contacts[1]![0];
export const isKnob = (item: Item): boolean => !!item.contacts && typeof propOf(item, undefined, 'ohms') === 'number';
/** A contact that the item closes itself when its input gets a signal. */
const isRelay = (item: Item): boolean => !!item.contacts && !!relayInput(item);
const relayInput = (item: Item) => (item.category === 'switch' ? undefined : item.pins.find((p) => p.kind === 'input'));
/** Contacts a person closes: buttons, switches, a magnet switch. */
export const hasContacts = (item: Item): boolean => !!item.contacts && !isKnob(item) && !isRelay(item) && !item.leds;

export function solveCircuit(project: Project, items: Items, hands: ReadonlyMap<string, Hands>): Solved {
  const nets = buildNets(project, items);
  const present = project.items.flatMap((placed) => {
    const item = items.get(placed.item);
    return item && item.category !== 'breadboard' ? [{ placed, item }] : [];
  });

  let count = nets.list.length;
  const loose = new Map<string, number>();
  const nodeOf = (uid: string, pin: string): number => {
    const net = nets.of(uid, pin);
    if (net) return net.id;
    const key = pinKey(uid, pin);
    let node = loose.get(key);
    if (node === undefined) loose.set(key, (node = count++));
    return node;
  };

  const wireEnds = new Set(project.wires.flatMap((w) => [pinKey(...w.from), pinKey(...w.to)]));
  const parts: Part[] = [];
  const lights = new Map<string, Part>();
  /** Where the island that holds this node has its zero. */
  const zeros: number[] = [];
  const supplies: { part: Part; uid: string; pin: string }[] = [];
  const skipped: string[] = [];
  const relays: { uid: string; item: Item; part: Part; closed: boolean }[] = [];
  const closedOf = new Map<string, readonly number[]>();

  const add = (uid: string, pins: (string | undefined)[], flow: Part['flow'], even = false, nodes = pins.map((p) => nodeOf(uid, p!))): Part => {
    const part = { uid, pins, nodes, flow, even };
    parts.push(part);
    return part;
  };
  const resistor = (uid: string, a: string, b: string, ohms: number): Part => add(uid, [a, b], ([x, y]) => [(x! - y!) / ohms, (y! - x!) / ohms], true);
  const source = (uid: string, plus: string, minus: string, volts: number, ohms = SOURCE_OHMS): Part =>
    add(uid, [plus, minus], ([p, m]) => {
      const amps = (p! - m! - volts) / ohms;
      return [amps, -amps];
    }, true);
  /** `extra`: straight resistance behind the junction. */
  const diode = (uid: string, a: string, k: string, pass: (v: number) => number, extra = 0): Part => {
    if (!extra) return add(uid, [a, k], ([x, y]) => [pass(x! - y!), -pass(x! - y!)]);
    const inner = count++;
    const [from, to] = [nodeOf(uid, a), nodeOf(uid, k)];
    add(uid, [a, undefined], ([x, y]) => [(x! - y!) / extra, (y! - x!) / extra], true, [from, inner]);
    return add(uid, [undefined, k], ([x, y]) => [pass(x! - y!), -pass(x! - y!)], false, [inner, to]);
  };

  for (const { placed, item } of present) addItem(placed, item);

  function addItem(placed: Placed, item: Item): void {
    const { uid } = placed;
    const hand = hands.get(uid) ?? {};
    const limit = (name: Parameters<typeof limitOf>[1]) => limitOf(item, name, placed)?.value;
    const ground = item.pins.find((p) => p.kind === 'ground' && nets.of(uid, p.id)) ?? item.pins.find((p) => p.kind === 'ground');
    const wired = (id: string) => !!nets.of(uid, id);
    const supply = item.pins.find((p) => p.kind === 'supply' && wired(p.id));

    // Boards take their power from the USB cable.
    if (item.kind === 'board') {
      if (!ground) return;
      zeros.push(nodeOf(uid, ground.id));
      // Two pins of the same line are one supply; the one with the wire speaks for it.
      const fed = new Set<number>();
      for (const p of [...item.pins].sort((a, b) => Number(wireEnds.has(pinKey(uid, b.id))) - Number(wireEnds.has(pinKey(uid, a.id))))) {
        if (!wired(p.id)) continue;
        const twin = p.kind === 'rail' && fed.has(nodeOf(uid, p.id));
        fed.add(nodeOf(uid, p.id));
        if (p.kind === 'rail' && p.volts !== undefined && !twin) supplies.push({ part: source(uid, p.id, ground.id, p.volts), uid, pin: p.id });
        const state = p.kind === 'io' ? hand.pins?.[p.id] : undefined;
        const logic = limitOf(item, 'logicVolts', { pin: p })?.value;
        if (state && (logic || state === 'low')) supplies.push({ part: source(uid, p.id, ground.id, state === 'low' ? 0 : logic!, state === 'up' ? PULL_OHMS : SOURCE_OHMS), uid, pin: p.id });
      }
      return;
    }

    for (const p of item.pins) {
      if (p.kind !== 'rail' || !wired(p.id)) continue;
      const set = p.adjustable;
      const own = set && 'prop' in set ? propOf(item, placed.props, set.prop) : set ? set.volts : p.volts;
      if (typeof own !== 'number') continue;
      const base = set && 'pin' in set ? set.pin : ground?.id;
      if (!base) continue;
      const into = item.pins.find((o) => o.kind === 'supply');
      if (!into) {
        zeros.push(nodeOf(uid, base));
        supplies.push({ part: source(uid, p.id, base, own), uid, pin: p.id });
        continue;
      }
      // It takes from its input what it gives. One that switches turns volts into amperes instead of heat.
      const less = limit('dropoutVolts') ?? 0;
      const switching = !!set && 'prop' in set;
      const give = ([i, b, o]: readonly number[]) => Math.max(0, Math.min(b! + own - o!, i! - less - o!) / SOURCE_OHMS);
      if (switching) add(uid, [into.id, base, p.id], ([i, b, o]) => {
        const amps = give([i!, b!, o!]);
        const takes = amps * clamp((o! - b!) / Math.max(1, i! - b!));
        return [takes, amps - takes, -amps];
      });
      else add(uid, [into.id, base, p.id], (v) => [give(v), 0, -give(v)]);
    }

    const has = (word: string) => item.pins.find((p) => p.functions?.includes(word))?.id;
    const leg = (id: string) => item.pins.find((p) => p.id === id)?.id;
    const passes = (limit('switchMilliampsMax') ?? 500) / 500;

    const pairs = ledsOf(item);
    for (const pair of pairs) {
      const volts = ledLimit(item, 'forwardVolts', placed, pair) ?? 2;
      const part = diode(uid, ...pair, junction(volts - 0.01 * LED_OHMS, 0.01, 0.05), LED_OHMS);
      // The leg that only this light has stands for it.
      const others = pairs.filter((o) => o !== pair).flat();
      for (const id of pair) if (!others.includes(id)) lights.set(pinKey(uid, id), part);
    }

    const coil = limit('coilOhms');
    const [first, second] = item.pins;
    if (isKnob(item)) {
      const [[middle, one], [, two]] = item.contacts as [[string, string], [string, string]];
      const ohms = propOf(item, placed.props, 'ohms') as number;
      const at = clamp(hand.turned ?? 0.5);
      resistor(uid, one, middle, Math.max(1, ohms * at));
      resistor(uid, middle, two, Math.max(1, ohms * (1 - at)));
      return;
    }
    if (item.leds && has('SINK') && leg('C') && leg('E')) {
      const lit = item.leds[0]!;
      const pass = junction((limit('forwardVolts') ?? 1.2) - 0.01 * LED_OHMS, 0.01, 0.05);
      // The same current as through the light, worked out from the voltage across it.
      add(uid, [lit[0], lit[1], 'C', 'E'], ([a, k, c, e]) => {
        let drop = a! - k!;
        for (let i = 0; i < 20; i++) drop = (drop + a! - k! - LED_OHMS * Math.min(pass(drop), 1)) / 2;
        const amps = TRANSFER * Math.max(0, pass(Math.min(drop, 3))) * Math.tanh((c! - e!) / 0.1);
        return [0, 0, amps, -amps];
      });
    } else if (isRelay(item)) {
      const part = add(uid, item.contacts!.flat(), (v) => v.map(() => 0), true);
      const relay = { uid, item, part, closed: false };
      relays.push(relay);
      part.flow = (v) =>
        item.contacts!.flatMap((_, i) => {
          const closed = isTwoWay(item) ? (i === 1) === relay.closed : relay.closed;
          const amps = closed ? (v[2 * i]! - v[2 * i + 1]!) / CONTACT_OHMS : 0;
          return [amps, -amps];
        });
    } else if (item.contacts) {
      const closed = isTwoWay(item) ? [hand.closed?.length ? 1 : 0] : (hand.closed ?? []);
      closedOf.set(uid, hand.closed ?? []);
      for (const i of closed) {
        const contact = item.contacts[i];
        if (contact) resistor(uid, ...contact, CONTACT_OHMS);
      }
    }

    if (coil !== undefined && first && second) return void resistor(uid, first.id, second.id, coil);
    if (item.varies) return void resistor(uid, first!.id, second!.id, variedOhms(item.varies.steps, hand.turned ?? 0.5));
    if (isDiode(item)) {
      const forward = junction(limit('forwardVolts') ?? 0.8, (limit('forwardMilliampsMax') ?? 200) / 1000, 0.052, 2);
      const zener = limit('zenerVolts');
      const back = zener === undefined ? undefined : junction(zener, 0.005, 0.03);
      return void diode(uid, 'A', 'K', back ? (v) => forward(v) - back(-v) : forward);
    }
    if (item.category === 'semiconductor') {
      const [base, gate] = [has('BASE'), has('GATE')];
      if (base && leg('C') && leg('E')) {
        // Only an NPN pulls to ground.
        const sign = has('SINK') ? 1 : -1;
        const pass = junction(0.7, 0.01, 0.026, passes * 2);
        add(uid, [base, 'C', 'E'], ([b, c, e]) => {
          const [forward, back] = [pass(sign * (b! - e!)), pass(sign * (b! - c!))];
          const into = sign * (forward - back - back / 2);
          const control = sign * (forward / GAIN + back / 2);
          return [control, into, -into - control];
        });
      } else if (gate && leg('D') && leg('S')) {
        const on = limit('turnOnVolts') ?? 4;
        const body = junction(0.8, 0.01, 0.03, passes * 2);
        add(uid, [gate, 'D', 'S'], ([g, d, s]) => {
          const open = clamp((2 * (g! - s!)) / on - 1) ** 2;
          const amps = ((d! - s!) * open) / FET_OHMS - body(s! - d!);
          return [0, amps, -amps];
        });
      }
      return;
    }
    const needs = limit('supplyMilliamps');
    if (item.category === 'motor' && item.pins.length === 2) {
      const top = limit('supplyVoltsMax');
      if (needs && top) resistor(uid, first!.id, second!.id, top / (needs / 1000));
      else skipped.push(uid);
      return;
    }
    if (item.category === 'passive') {
      const ohms = propOf(item, placed.props, 'ohms');
      if (typeof ohms === 'number' && first && second) resistor(uid, first.id, second.id, Math.max(ohms, 0.01));
      // A capacitor is full after a moment and lets nothing through.
      return;
    }
    if (supply && ground && needs) {
      const least = limit('supplyVoltsMin') ?? 3;
      add(uid, [supply.id, ground.id], ([p, m]) => {
        const amps = (needs / 1000) * clamp((p! - m!) / least);
        return [amps, -amps];
      });
    }
    if (item.pins.some((p) => ['io', 'input', 'output'].includes(p.kind)) ? !item.contacts && item.category !== 'sound' : item.category === 'motor' || item.category === 'sensor') skipped.push(uid);
  }

  // Each island gets one zero: the first ground of a supply in it.
  const island = new Links(count);
  for (const p of parts) for (const n of p.nodes) island.join(p.nodes[0]!, n);
  const zeroOf = new Map<number, number>();
  for (const z of zeros) if (!zeroOf.has(island.root(z))) zeroOf.set(island.root(z), z);
  const fixed = new Uint8Array(count);
  for (const z of zeroOf.values()) fixed[z] = 1;
  const live = parts.filter((p) => zeroOf.has(island.root(p.nodes[0]!)));

  let volts: Float64Array | undefined;
  for (let round = 0; round < 8; round++) {
    volts = settle(live, count, fixed, volts);
    if (!volts) break;
    let moved = false;
    for (const r of relays) {
      const [plus, minus, signal] = [r.item.pins.find((p) => p.kind === 'supply'), r.item.pins.find((p) => p.kind === 'ground'), relayInput(r.item)].map((p) => (p ? volts![nodeOf(r.uid, p.id)]! : 0)) as [number, number, number];
      const fed = plus - minus;
      const on = zeroOf.has(island.root(r.part.nodes[0]!)) && fed >= 0.75 * (limitOf(r.item, 'supplyVoltsMin')?.value ?? 0) && fed > 1 && signal - minus >= (limitOf(r.item, 'inputHighVoltsMin', { volts: fed })?.value ?? 0.6 * fed);
      if (on === r.closed) continue;
      r.closed = on;
      moved = true;
    }
    if (!moved) break;
  }
  for (const r of relays) closedOf.set(r.uid, r.closed ? [isTwoWay(r.item) ? 1 : 0] : []);

  const nothing: Solved = { settled: !!volts, volts: () => undefined, amps: () => 0, wire: () => 0, light: () => undefined, closed: (uid) => closedOf.get(uid) ?? [], overloads: [], skipped };
  if (!volts) return nothing;
  const v = volts;
  const flows = new Map(live.map((p) => [p, p.flow(p.nodes.map((n) => v[n]!))]));
  const shorted = supplies.find((s) => Math.abs(flows.get(s.part)?.[0] ?? 0) > SHORT_AMPS);
  if (shorted) return { ...nothing, short: { uid: shorted.uid, pin: shorted.pin } };

  // A node that nothing conducting holds hangs in the air, whatever number came out.
  const held = new Links(count);
  for (const p of live) {
    const at = p.nodes.map((n) => v[n]!);
    slopes(p, at).forEach((row, i) => row.forEach((g, j) => i !== j && Math.abs(g) > 1e-8 && held.join(p.nodes[i]!, p.nodes[j]!)));
  }
  const known = (n: number): boolean => {
    const zero = zeroOf.get(island.root(n));
    return zero !== undefined && held.root(zero) === held.root(n);
  };

  const into = new Map<string, number>();
  for (const [p, amps] of flows) p.pins.forEach((pin, i) => pin !== undefined && into.set(pinKey(p.uid, pin), (into.get(pinKey(p.uid, pin)) ?? 0) + amps[i]!));
  const result: Solved = {
    ...nothing,
    volts: (uid, pin) => {
      const node = nets.of(uid, pin)?.id ?? loose.get(pinKey(uid, pin));
      return node !== undefined && known(node) ? v[node] : undefined;
    },
    amps: (uid, pin) => into.get(pinKey(uid, pin)) ?? 0,
    light: (uid, pin) => {
      const part = lights.get(pinKey(uid, pin));
      return part && (flows.get(part)?.[0] ?? 0);
    },
    wire: wireAmps(project, items, nets.list, (uid, pin) => into.get(pinKey(uid, pin)) ?? 0),
  };
  result.overloads = overloadsOf(present, result);
  return result;
}

/** Limits that the currents break. */
function overloadsOf(present: { placed: Placed; item: Item }[], solved: Solved): Overload[] {
  const out: Overload[] = [];
  const check = (kind: Trouble, uid: string, value: number, max: number | undefined, pin?: string) => {
    if (max !== undefined && value > max * 1.02) out.push({ kind, uid, value, max, ...(pin === undefined ? {} : { pin }) });
  };
  for (const { placed, item } of present) {
    const { uid } = placed;
    const milliamps = (pin: string) => Math.abs(solved.amps(uid, pin)) * 1000;
    for (const pair of ledsOf(item)) {
      const pin = pair.find((p) => solved.light(uid, p) !== undefined);
      if (pin !== undefined) check('light', uid, solved.light(uid, pin)! * 1000, ledLimit(item, 'forwardMilliampsMax', placed, pair), pin);
    }
    for (const p of item.pins) {
      if (p.kind === 'rail') check('rail', uid, milliamps(p.id), limitOf(item, 'railMilliampsMax', { pin: p })?.value, p.id);
      else if (item.kind === 'board' && p.kind === 'io') check('pin', uid, milliamps(p.id), limitOf(item, 'ioMilliampsMax', { pin: p })?.value ?? limitOf(item, 'ioMilliampsSafe', { pin: p })?.value, p.id);
      if (p.functions?.includes('SINK') || (p.functions?.includes('BASE') && p.id === 'C')) check('switch', uid, milliamps(p.id), limitOf(item, 'switchMilliampsMax', placed)?.value, p.id);
    }
    const watts = wattsOf(item, uid, solved);
    if (watts !== undefined) check('heat', uid, watts, limitOf(item, 'powerWattsMax', placed)?.value);
    const top = limitOf(item, 'supplyVoltsMax', placed)?.value;
    const plus = item.kind === 'part' && item.category !== 'passive' ? (item.pins.find((p) => p.kind === 'supply') ?? (item.category === 'motor' ? item.pins[0] : undefined)) : undefined;
    const minus = plus && (item.pins.find((p) => p.kind === 'ground') ?? item.pins[1]);
    const [a, b] = [plus && solved.volts(uid, plus.id), minus && solved.volts(uid, minus.id)];
    if (a !== undefined && b !== undefined) check('volts', uid, Math.abs(a - b), top, plus!.id);
  }
  return out;
}

/** Heat of a part whose currents are all known. */
export function wattsOf(item: Item, uid: string, solved: Solved): number | undefined {
  if (item.kind === 'board' || item.category === 'breadboard' || item.pins.some((p) => p.kind === 'rail' && !item.pins.some((o) => o.kind === 'supply'))) return undefined;
  let watts = 0;
  for (const p of item.pins) {
    const amps = solved.amps(uid, p.id);
    if (Math.abs(amps) < 1e-9) continue;
    const volts = solved.volts(uid, p.id);
    if (volts === undefined) return undefined;
    watts += volts * amps;
  }
  return watts;
}

/** Shares the current of a net among its wires. Wires side by side carry the same. */
function wireAmps(project: Project, items: Items, nets: Net[], into: (uid: string, pin: string) => number): Solved['wire'] {
  let made: Map<string, number> | undefined;
  return (id) => {
    made ??= share();
    return made.get(id) ?? 0;
  };
  function share(): Map<string, number> {
    const pieces = buildPieces(project, items);
    const out = new Map<string, number>();
    const all = buildNets(project, items);
    const byNet = new Map<Net, { id: string; ends: [End, End] }[]>();
    for (const w of project.wires) {
      const net = all.of(...w.from);
      if (net) byNet.set(net, [...(byNet.get(net) ?? []), { id: w.id, ends: [w.from, w.to] }]);
    }
    for (const net of nets) {
      const wires = byNet.get(net);
      if (!wires) continue;
      const spots = new Map<string, number>();
      const spot = ([uid, pin]: End): number => {
        const piece = pieces.of(uid, pin);
        const key = piece ? `#${piece.id}` : pinKey(uid, pin);
        if (!spots.has(key)) spots.set(key, spots.size);
        return spots.get(key)!;
      };
      const ends = wires.map((w) => w.ends.map(spot) as [number, number]);
      const wants: number[] = [];
      for (const c of net.contacts) {
        const amps = into(c.placed.uid, c.pin.id);
        if (amps) {
          const at = spot([c.placed.uid, c.pin.id]);
          wants[at] = (wants[at] ?? 0) + amps;
        }
      }
      const n = spots.size;
      const m = Array.from({ length: n }, () => new Float64Array(n + 1));
      ends.forEach(([a, b]) => {
        if (a === b) return;
        m[a]![a]!++;
        m[b]![b]!++;
        m[a]![b]!--;
        m[b]![a]!--;
      });
      for (let i = 0; i < n; i++) m[i]![n] = -(wants[i] ?? 0);
      // The first spot is the zero.
      m[0]!.fill(0);
      m[0]![0] = 1;
      const x = eliminate(m);
      wires.forEach((w, i) => out.set(w.id, x ? x[ends[i]![0]]! - x[ends[i]![1]]! : 0));
    }
    return out;
  }
}

/** Newton's method: every part is replaced by a straight line at the present voltages until nothing moves any more. */
function settle(parts: readonly Part[], count: number, fixed: Uint8Array, start?: Float64Array): Float64Array | undefined {
  // Large steps are quick, small ones find their way around corners.
  for (const [most, rounds] of [[Infinity, 60], [0.5, 200], [0.06, 1500]] as const) {
    const v = most === Infinity && start ? Float64Array.from(start) : new Float64Array(count);
    for (let round = 0; round < rounds; round++) {
      const m = Array.from({ length: count }, () => new Float64Array(count + 1));
      for (let n = 0; n < count; n++) {
        m[n]![n] = LEAK;
        m[n]![count] = -LEAK * v[n]!;
      }
      for (const p of parts) {
        const at = p.nodes.map((n) => v[n]!);
        const amps = p.flow(at);
        slopes(p, at, amps).forEach((row, i) => {
          const line = m[p.nodes[i]!]!;
          line[count]! -= amps[i]!;
          row.forEach((g, j) => (line[p.nodes[j]!]! += g));
        });
      }
      for (let n = 0; n < count; n++) {
        if (!fixed[n]) continue;
        m[n]!.fill(0);
        m[n]![n] = 1;
      }
      const step = eliminate(m);
      if (!step) break;
      let far = 0;
      for (const s of step) far = Math.max(far, Math.abs(s));
      if (!Number.isFinite(far)) break;
      const share = far > most ? most / far : 1;
      for (let n = 0; n < count; n++) v[n]! += step[n]! * share;
      if (far < 1e-7) return v;
    }
  }
  return undefined;
}

/** How much each flow changes with each voltage. */
function slopes(p: Part, at: number[], amps = p.flow(at)): number[][] {
  const h = p.even ? 1 : 1e-6;
  const rows = amps.map(() => new Array<number>(at.length).fill(0));
  for (let j = 0; j < at.length; j++) {
    const moved = [...at];
    moved[j]! += h;
    p.flow(moved).forEach((a, i) => (rows[i]![j] = (a - amps[i]!) / h));
  }
  return rows;
}

/** Solves linear equations; the right side is the last column. Changes the rows. */
function eliminate(m: Float64Array[]): Float64Array | undefined {
  const n = m.length;
  for (let c = 0; c < n; c++) {
    let best = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[best]![c]!)) best = r;
    const row = m[best]!;
    if (Math.abs(row[c]!) < 1e-18) return undefined;
    m[best] = m[c]!;
    m[c] = row;
    for (let r = c + 1; r < n; r++) {
      const other = m[r]!;
      const f = other[c]! / row[c]!;
      if (f) for (let k = c; k <= n; k++) other[k]! -= f * row[k]!;
    }
  }
  const x = new Float64Array(n);
  for (let r = n - 1; r >= 0; r--) {
    let sum = m[r]![n]!;
    for (let k = r + 1; k < n; k++) sum -= m[r]![k]! * x[k]!;
    x[r] = sum / m[r]![r]!;
  }
  return x;
}

/** Groups of numbers that belong together. */
class Links {
  private readonly up: Int32Array;
  constructor(count: number) {
    this.up = Int32Array.from({ length: count }, (_, i) => i);
  }
  root(n: number): number {
    while (this.up[n] !== n) n = this.up[n] = this.up[this.up[n]!]!;
    return n;
  }
  join(a: number, b: number): void {
    this.up[this.root(a)] = this.root(b);
  }
}

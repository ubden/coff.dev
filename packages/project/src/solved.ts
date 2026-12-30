import { limitOf, type Item } from '@coff/catalog';
import { ledLimit, ledsOf } from './circuit.ts';
import { Equations } from './math.ts';
import { buildNets, buildPieces, pinKey, type Net } from './nets.ts';
import type { End, Items, Placed, Project } from './project.ts';

export type Trouble = 'light' | 'pin' | 'rail' | 'heat' | 'switch' | 'volts';

export interface Overload {
  kind: Trouble;
  uid: string;
  pin?: string;
  value: number;
  max: number;
}

/** What flows in a circuit: at one moment or on average over a stretch of time. */
export interface Solved {
  /** False when no steady state was found; then nothing else is known. */
  settled: boolean;
  /** A supply that is shorted. Everything is off then. */
  short?: { uid: string; pin: string };
  /** Volts against ground; undefined where the pin hangs in the air. */
  volts(uid: string, pin: string): number | undefined;
  /** Amperes that flow into the item at this pin. */
  amps(uid: string, pin: string): number;
  /** The most amperes at this pin during that time, without the shortest peaks. */
  most(uid: string, pin: string): number;
  /** Amperes from the first end of a wire to the second. */
  wire(id: string): number;
  /** Amperes through one light of the item, by its plus leg or by its own minus leg. */
  light(uid: string, pin: string): number | undefined;
  /** Heat of an item. */
  watts(uid: string): number;
  /** Switched relay or closed contact. */
  closed(uid: string): readonly number[];
  overloads: Overload[];
  /** Items whose outputs are not worked out: chips and modules only count with the current they need. */
  skipped: string[];
}

/** The mean of stretches of time of the same length, the latest one last. */
export function meanOf(list: readonly Solved[]): Solved {
  const last = list.at(-1)!;
  if (list.length < 2 || !last.settled || last.short) return last;
  const mean = (read: (s: Solved) => number | undefined): number | undefined => {
    const known = list.map(read).filter((x) => x !== undefined);
    return read(last) === undefined && known.length < list.length / 2 ? undefined : known.reduce((a, b) => a + b, 0) / known.length;
  };
  const worst = new Map<string, Overload>();
  for (const o of list.flatMap((s) => s.overloads)) {
    const key = `${o.uid} ${o.kind} ${o.pin ?? ''}`;
    if (!(worst.get(key)?.value! >= o.value)) worst.set(key, o);
  }
  return {
    ...last,
    volts: (uid, pin) => mean((s) => s.volts(uid, pin)),
    amps: (uid, pin) => mean((s) => s.amps(uid, pin))!,
    most: (uid, pin) => Math.max(...list.map((s) => s.most(uid, pin))),
    wire: (id) => mean((s) => s.wire(id))!,
    light: (uid, pin) => mean((s) => s.light(uid, pin)),
    watts: (uid) => mean((s) => s.watts(uid))!,
    overloads: [...worst.values()],
  };
}

/** Limits that the currents break. */
export function overloadsOf(present: { placed: Placed; item: Item }[], solved: Solved): Overload[] {
  const out: Overload[] = [];
  const check = (kind: Trouble, uid: string, value: number, max: number | undefined, pin?: string) => {
    if (max !== undefined && value > max * 1.02) out.push({ kind, uid, value, max, ...(pin === undefined ? {} : { pin }) });
  };
  for (const { placed, item } of present) {
    const { uid } = placed;
    const milliamps = (pin: string) => solved.most(uid, pin) * 1000;
    for (const pair of ledsOf(item)) {
      const pin = pair.find((p) => solved.light(uid, p) !== undefined);
      if (pin !== undefined) check('light', uid, milliamps(pin), ledLimit(item, 'forwardMilliampsMax', placed, pair), pin);
    }
    for (const p of item.pins) {
      if (p.kind === 'rail') check('rail', uid, milliamps(p.id), limitOf(item, 'railMilliampsMax', { pin: p })?.value, p.id);
      else if (item.kind === 'board' && p.kind === 'io') check('pin', uid, milliamps(p.id), limitOf(item, 'ioMilliampsMax', { pin: p })?.value ?? limitOf(item, 'ioMilliampsSafe', { pin: p })?.value, p.id);
      else if (item.works && p.kind === 'output' && !p.functions?.includes('SINK')) check('pin', uid, milliamps(p.id), limitOf(item, 'ioMilliampsMax', { pin: p })?.value, p.id);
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
  if (item.pins.some((p) => Math.abs(solved.amps(uid, p.id)) >= 1e-9 && solved.volts(uid, p.id) === undefined)) return undefined;
  return solved.watts(uid);
}

/** Shares the current of a net among its wires. Wires side by side carry the same. */
export function wireAmps(project: Project, items: Items, nets: Net[], into: (uid: string, pin: string) => number): Solved['wire'] {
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
      const m = new Equations(n);
      ends.forEach(([a, b]) => {
        if (a === b) return;
        m.row(a)[a]!++;
        m.row(b)[b]!++;
        m.row(a)[b]!--;
        m.row(b)[a]!--;
      });
      for (let i = 0; i < n; i++) m.row(i)[n] = -(wants[i] ?? 0);
      // The first spot is the zero.
      m.row(0).fill(0);
      m.row(0)[0] = 1;
      const x = new Float64Array(n);
      const fine = m.solve(x);
      wires.forEach((w, i) => out.set(w.id, fine ? x[ends[i]![0]]! - x[ends[i]![1]]! : 0));
    }
    return out;
  }
}

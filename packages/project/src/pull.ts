import { Waves } from './math.ts';
import type { Net } from './nets.ts';
import { toDesk, type Items, type Project } from './project.ts';
import { Small, type Resting } from './sweep.ts';

/** How a pin is held: what an oscilloscope needs to know to draw how fast the line moves. */
export interface Pull {
  /** Resistance behind the volts of the line. */
  ohms: number;
  /** Everything that has to be filled: the capacitors of the circuit, and the wires and legs themselves. */
  farads: number;
  /** The share of wires and legs in it. */
  stray: number;
}

/** A leg of a chip: the most that the book of the I2C bus (UM10204) allows for one pin. */
const LEG = 10e-12;
/** A millimetre of wire that lies beside others: about 100 pF for a metre. */
const WIRE = 0.1e-12;
/** So slow that every capacitor is full, and so fast that the resistors do not matter beside them. */
const [SLOW, FAST] = [1, 1e6];

/** Moves a node of the circuit by a very small current and looks how far it gives way. */
export function pullOf({ parts, v, nodes, coils, leak, fixed }: Resting, node: number): Omit<Pull, 'stray'> | undefined {
  if (fixed[node]) return undefined;
  const s = new Small(nodes, coils);
  for (const p of parts) p.small(s, v);
  for (let n = 0; n < nodes; n++) {
    s.still.row(n)[n]! += leak;
    if (!fixed[n]) continue;
    s.still.row(n).fill(0)[n] = 1;
    s.moving.row(n).fill(0);
  }
  const waves = new Waves(nodes + coils);
  const give = (hertz: number): readonly [number, number] | undefined => {
    if (!waves.set(s.still, s.moving, 2 * Math.PI * hertz)) return undefined;
    const [re, im] = waves.reach(node, undefined);
    return [re[node]!, im[node]!];
  };
  const slow = give(SLOW);
  if (!slow) return undefined;
  const ohms = Math.hypot(...slow);
  const fast = give(FAST);
  if (!fast) return undefined;
  // What lets a current through turns the other way round: 1 / (x + iy).
  const farads = Math.max(0, -fast[1] / (fast[0] ** 2 + fast[1] ** 2) / (2 * Math.PI * FAST));
  return { ohms, farads };
}

/** Most modules for I2C bring 10 kΩ along. Used where the catalogue does not know it. */
const USUAL = 10_000;
/** The resistors that modules on this line bring along, all of them together. The circuit has no wires for them, it only knows what the board does. */
export function broughtTo(net: Net): number {
  const modules = new Map(net.contacts.flatMap(({ placed, item, pin }) => (item.i2c && !item.i2c.bare && pin.functions?.some((f) => f === 'I2C SDA' || f === 'I2C SCL') ? [[placed.uid, item.i2c.ohms ?? USUAL] as const] : [])));
  return 1 / [...modules.values()].reduce((sum, ohms) => sum + 1 / ohms, 0);
}

/** What the legs and wires of a line can hold by themselves. */
export function strayOf(project: Project, items: Items, net: Net, at: (uid: string, pin: string) => Net | undefined): number {
  const legs = new Set(net.contacts.flatMap(({ placed, pin }) => (pin.kind === 'io' || pin.kind === 'input' || pin.kind === 'output' ? [`${placed.uid} ${pin.label ?? pin.id}`] : []))).size;
  const places = new Map(project.items.map((p) => [p.uid, p]));
  const point = ([uid, id]: readonly [string, string]) => {
    const placed = places.get(uid);
    const item = placed && items.get(placed.item);
    const pin = item?.pins.find((p) => p.id === id);
    return placed && pin ? toDesk(placed, item!, pin.at) : undefined;
  };
  let long = 0;
  for (const { from, to } of project.wires) {
    if (at(...from) !== net) continue;
    const [a, b] = [point(from), point(to)];
    if (a && b) long += Math.hypot(a[0] - b[0], a[1] - b[1]);
  }
  return legs * LEG + long * WIRE;
}

import { Block, Capacitor, Coil, Curve, Line, type Part, type Store } from './flow.ts';
import { Links, type Equations } from './math.ts';
import { along, type DiodeModel, type Steep } from './spice-devices.ts';
import type { Spice } from './spice-read.ts';

// A model of a maker as parts of the circuit.

/** What the circuit does for a part that is made of others. */
export interface SpiceSocket {
  uid: string;
  /** Names of its legs on the desk, in the order of the model. */
  legs: readonly string[];
  node(leg: string): number;
  /** One more node that nobody sees. */
  inner(): number;
  add<P extends Part>(part: P): P;
  store(part: Store): void;
  /** Tells whether something in it conducts, so that two states of a circuit are not taken for one. */
  opens(f: (v: Float64Array) => boolean): void;
}

/**
 * A diode that the solver comes near to in small steps. Inside of an amplifier a first guess can be wrong by a million
 * volts, and e to the power of that is no use to anybody.
 */
class Junction extends Curve {
  eased = false;
  private was = 0;
  private readonly model: DiodeModel;
  constructor(uid: string, pins: Curve['pins'], nodes: readonly [number, number], model: DiodeModel) {
    super(uid, pins, nodes, model.amps);
    this.model = model;
  }
  override enter(m: Equations, v: Float64Array): void {
    const [a, b] = this.nodes;
    const { steep, breaks } = this.model;
    const full = v[a]! - v[b]!;
    const over = breaks ? -full - breaks.volts : 0;
    const back = breaks && full < 0 ? along(over, -this.was - breaks.volts, breaks) : over;
    const volts = back === over ? along(full, this.was, steep) : -breaks!.volts - back;
    this.eased = volts !== full;
    this.was = volts;
    const i = this.pass(volts);
    const g = (this.pass(volts + 1e-6) - i) / 1e-6;
    const [x, y] = [m.row(a), m.row(b)];
    x[a]! += g;
    x[b]! -= g;
    x[m.size]! += g * volts - i;
    y[b]! += g;
    y[a]! -= g;
    y[m.size]! -= g * volts - i;
  }
}

/** Ohms of a resistor in a model that says it has none. */
const LEAST_OHMS = 1e-6;
/** Ohms between the node that the language calls 0 and the ground of the circuit. */
const GROUND_OHMS = 1e-3;

/** Puts the model into the circuit. Gives back its node 0, when it has one. */
export function addSpice(model: Spice, s: SpiceSocket): number | undefined {
  const { uid } = s;
  const nodes = [...s.legs.map((leg) => s.node(leg)), ...Array.from({ length: model.inner }, () => s.inner())];
  const at = (n: number): number => nodes[n]!;
  const pin = (n: number): string | undefined => s.legs[n];
  const line = (a: number, b: number, ohms: number) => s.add(new Line(uid, [pin(a), pin(b)], [at(a), at(b)], 1 / Math.max(LEAST_OHMS, Math.abs(ohms)) / (ohms < 0 ? -1 : 1)));
  /** The node behind a resistance, or the same one when there is none. */
  const behind = (n: number, ohms: number): { node: number; pin: string | undefined } => {
    if (!(ohms > 0)) return { node: at(n), pin: pin(n) };
    const node = s.inner();
    s.add(new Line(uid, [pin(n), undefined], [at(n), node], 1 / ohms));
    return { node, pin: undefined };
  };
  const diode = (a: number, k: number, d: DiodeModel) => {
    const inner = behind(a, d.ohms);
    s.add(new Junction(uid, [inner.pin, pin(k)], [inner.node, at(k)], d));
  };
  const block = (ends: readonly { node: number; pin: string | undefined }[], looks: readonly number[], pass: (v: readonly number[]) => number[]) =>
    s.add(new Block(uid, [...ends.map((e) => e.pin), ...looks.map(() => undefined)], [...ends.map((e) => e.node), ...looks.map(at)], pass));
  const end = (n: number) => ({ node: at(n), pin: pin(n) });

  for (const p of model.parts) {
    if (p.as === 'resistor') line(...p.at, p.ohms);
    else if (p.as === 'capacitor') s.store(s.add(new Capacitor(uid, [pin(p.at[0]), pin(p.at[1])], [at(p.at[0]), at(p.at[1])], p.farads)));
    else if (p.as === 'coil') s.store(s.add(new Coil(uid, [pin(p.at[0]), pin(p.at[1])], [at(p.at[0]), at(p.at[1])], Math.max(LEAST_OHMS, p.ohms), p.henries, 1e-12)));
    else if (p.as === 'diode') diode(...p.at, p.model);
    else if (p.as === 'bipolar') {
      const { model: m } = p;
      const [c, b, e] = [behind(p.at[0], m.collector), end(p.at[1]), behind(p.at[2], m.emitter)];
      s.opens((v) => m.sign * (v[b.node]! - v[e.node]!) > 0.4);
      /** The same small steps for both of its junctions. `b`, `c`, `e`: places of its ends. */
      const easy = (b: number, c: number, e: number) => {
        const was = [0, 0];
        const one = (v: number[], other: number, which: 0 | 1, steep: Steep): boolean => {
          const full = m.sign * (v[b]! - v[other]!);
          const volts = (was[which] = along(full, was[which]!, steep));
          if (volts === full) return false;
          v[other] = v[b]! - m.sign * volts;
          return true;
        };
        return (v: number[]) => [one(v, e, 0, m.steep[0]), one(v, c, 1, m.steep[1])].includes(true);
      };
      if (!m.based) {
        block([c, b, e], [], ([c, b, e]) => {
          const i = m.amps(m.sign * (b! - e!), m.sign * (b! - c!));
          return [m.sign * i.c, m.sign * i.b, -m.sign * (i.c + i.b)];
        }).ease = easy(1, 0, 2);
        continue;
      }
      // How much the base resists depends on how crowded it is.
      const inside = { node: s.inner(), pin: undefined };
      block([c, b, inside, e], [], ([c, b, i, e]) => {
        const flows = m.amps(m.sign * (i! - e!), m.sign * (i! - c!));
        const into = (b! - i!) / Math.max(LEAST_OHMS, m.base(flows.charge, flows.b));
        return [m.sign * flows.c, into, m.sign * flows.b - into, -m.sign * (flows.c + flows.b)];
      }).ease = easy(2, 0, 3);
    } else if (p.as === 'field') {
      const { model: m } = p;
      const [drain, gate, source, bulk] = p.at;
      const [d, s2] = [behind(drain, m.drain), behind(source, m.source)];
      const g = end(gate);
      s.opens((v) => m.sign * (v[g.node]! - v[s2.node]!) > m.opens);
      // With volts the other way round, drain and source change their places.
      block([d, g, s2, end(bulk)], [], ([d, g, s, b]) => {
        const vds = m.sign * (d! - s!);
        const i = m.sign * (vds >= 0 ? m.amps(m.sign * (g! - s!), vds, m.sign * (b! - s!)) : -m.amps(m.sign * (g! - d!), -vds, m.sign * (b! - d!)));
        return [i, 0, -i, 0];
      });
      if (m.beside < Infinity) line(drain, source, m.beside);
      const body = (to: { node: number; pin: string | undefined }, of: typeof m.body.drain) => {
        const from = behind(bulk, of.ohms);
        const ends = [from, to] as const;
        const [a, k] = m.sign > 0 ? ends : [to, from];
        s.add(new Junction(uid, [a.pin, k.pin], [a.node, k.node], of));
      };
      // A power MOSFET has one diode, past all of its resistances. In the others the bulk has two, and the one to the source does nothing when both are joined.
      body(m.body.source ? d : end(drain), m.body.drain);
      if (m.body.source && (bulk !== source || m.source > 0)) body(s2, m.body.source);
    } else if (p.as === 'volts') {
      const f = p.volts;
      const all = [end(p.at[0]), end(p.at[1]), { node: at(p.current), pin: undefined }];
      // The third node is no voltage but the current, and its equation says what the voltage has to be.
      block(all, p.looks, (v) => [v[2]!, -v[2]!, f(v.slice(3)) - v[0]! + v[1]!, ...p.looks.map(() => 0)]);
    } else {
      const f = p.amps;
      block([end(p.at[0]), end(p.at[1])], p.looks, (v) => {
        const i = f(v.slice(2));
        return [i, -i, ...p.looks.map(() => 0)];
      });
    }
  }
  return model.ground === undefined ? undefined : at(model.ground);
}

/** Joins the node 0 of each model with the ground of its own circuit. Where there is none, it becomes the ground. */
export function joinGrounds(grounds: readonly number[], parts: readonly Part[], zeros: readonly number[], count: number, add: (part: Part) => void, own: (node: number) => void): void {
  const links = new Links(count);
  for (const p of parts) for (const n of p.nodes) links.join(p.nodes[0]!, n);
  for (const g of grounds) {
    const zero = zeros.find((z) => links.root(z) === links.root(g));
    if (zero === undefined) own(g);
    else if (zero !== g) add(new Line('', [undefined, undefined], [g, zero], 1 / GROUND_OHMS));
  }
}

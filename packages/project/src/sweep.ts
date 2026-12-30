import type { Part } from './flow.ts';
import { Equations, Waves } from './math.ts';

/** 4kT at 25 °C, in joules: every resistance hisses with this much for each siemens or ohm. */
export const HEAT = 4 * 1.380649e-23 * 298.15;
/** Twice the charge of an electron: current that crosses a junction comes in grains. */
export const GRAINS = 2 * 1.602176634e-19;

/** A place where noise comes in: a current between two nodes in A²/Hz, or volts in the row of an amplifier in V²/Hz. */
export interface Hiss {
  uid: string;
  into: number;
  from: number | undefined;
  square: number;
}

/** What the catalogue does not say about an amplifier. */
export interface Gap {
  uid: string;
  what: 'speed' | 'noise';
}

/**
 * The circuit near the point where it rests, for signals so small that every curve is a straight line. `still` is
 * what acts at once, `moving` grows with the frequency.
 */
export class Small {
  readonly still: Equations;
  readonly moving: Equations;
  readonly hisses: Hiss[] = [];
  /** Amplifiers whose output is at its end or that have no supply. Small signals do not move them. */
  readonly stuck: string[] = [];
  readonly gaps: Gap[] = [];
  private next: number;

  constructor(nodes: number, extra: number) {
    this.still = new Equations(nodes + extra);
    this.moving = new Equations(nodes + extra);
    this.next = nodes;
  }

  /** One more unknown: the current through something that holds a voltage. */
  current(a: number, b: number | undefined): number {
    const at = this.next++;
    this.still.row(a)[at]! += 1;
    this.still.row(at)[a]! += 1;
    if (b !== undefined) {
      this.still.row(b)[at]! -= 1;
      this.still.row(at)[b]! -= 1;
    }
    return at;
  }

  farads(a: number, b: number, farads: number): void {
    const [x, y] = [this.moving.row(a), this.moving.row(b)];
    x[a]! += farads;
    x[b]! -= farads;
    y[b]! += farads;
    y[a]! -= farads;
  }

  hiss(uid: string, into: number, from: number | undefined, square: number): void {
    if (square > 0) this.hisses.push({ uid, into, from, square });
  }
}

/** How a pin follows the signal, at every frequency that was asked for. */
export interface Curve {
  /** Its size, as a share of the one that goes in. */
  times: Float64Array;
  /** How far it is ahead, in degrees; below zero it lags. Goes on over 180 without a jump. */
  degrees: Float64Array;
  /** Noise at this pin in V/√Hz while no signal goes in. */
  noise: Float64Array;
  /** Volts of all that noise together, over the frequencies that were asked for. */
  hum: number;
  /** Which parts make it, the loudest first. The shares add up to 1. */
  makers: { uid: string; share: number }[];
}

export interface Sweep {
  hertz: readonly number[];
  /** Undefined for a pin that hangs on nothing. */
  curves: (Curve | undefined)[];
  stuck: readonly string[];
  gaps: readonly Gap[];
}

/** Why there is no answer: the signal would go into its own ground, a lead hangs in the air, no way leads from it to ground, or it does not come to rest. */
export type NoSweep = 'same' | 'loose' | 'groundless' | 'unsettled';

/** The frequencies to begin with, from a wave that takes ten seconds to one at which wires begin to act as aerials. */
const WIDEST = [0.1, 1e7] as const;
/** What is shown where the frequency makes no difference. */
const USUAL = [1, 1e6] as const;
/** Points for each ten times: few to find the place, more to draw it. */
export const ROUGH = 12;
const FINE = 60;

/** The frequencies at which something happens, with room on both sides. */
export function closer({ hertz, curves }: Sweep): number[] {
  const places = curves.flatMap((c) => {
    const band = c && bandOf(hertz, c.times);
    return [band?.from, band?.to].filter((f) => f !== undefined);
  });
  if (!places.length) return decades(...USUAL, FINE);
  const low = Math.max(WIDEST[0], 10 ** Math.floor(Math.log10(Math.min(...places)) - 1.5));
  const high = Math.min(WIDEST[1], Math.max(low * 1e4, 10 ** Math.ceil(Math.log10(Math.max(...places)) + 1.5)));
  return decades(Math.min(low, high / 1e4), high, FINE);
}
export const wide = (): number[] => decades(...WIDEST, ROUGH);

/** What the bench knows about its circuit once it rests. */
export interface Resting {
  parts: readonly Part[];
  v: Float64Array;
  nodes: number;
  /** Nodes that are ground. */
  fixed: Uint8Array;
  /** Whether there is a ground in the piece of the circuit to which this node belongs. */
  grounded(node: number): boolean;
  coils: number;
  leak: number;
}

/** Between which lines a curve can lie because no part is exactly what is printed on it. */
export interface Fan {
  low: Float64Array;
  high: Float64Array;
  /** Where the corners of the pass band can lie. */
  from?: readonly [low: number, high: number];
  to?: readonly [low: number, high: number];
  /** The part that moves the corners the most. */
  most?: string;
}

/**
 * `others`: the curve with one part after the other as far off as it may be. What they do together is, near enough,
 * what each does alone, multiplied.
 */
export function fanOf(hertz: readonly number[], { times }: Curve, others: readonly (Curve | undefined)[], uids: readonly string[]): Fan {
  const [low, high] = [new Float64Array(times.length), new Float64Array(times.length)];
  for (let k = 0; k < times.length; k++) {
    let far = 0;
    for (const o of others) if (o && times[k]! > 0 && o.times[k]! > 0) far += Math.abs(Math.log(o.times[k]! / times[k]!));
    low[k] = times[k]! * Math.exp(-far);
    high[k] = times[k]! * Math.exp(far);
  }
  const band = bandOf(hertz, times);
  const moves = others.map((o) => o && bandOf(hertz, o.times));
  const corner = (side: 'from' | 'to') => {
    const at = band?.[side];
    if (at === undefined) return undefined;
    const pulls = moves.map((m) => (m?.[side] === undefined ? 0 : Math.abs(Math.log(m[side] / at))));
    const far = Math.exp(pulls.reduce((a, b) => a + b, 0));
    return { range: [at / far, at * far] as const, pulls };
  };
  const [from, to] = [corner('from'), corner('to')];
  const pulls = uids.map((_, i) => (from?.pulls[i] ?? 0) + (to?.pulls[i] ?? 0));
  const most = Math.max(0, ...pulls);
  return { low, high, ...(from ? { from: from.range } : {}), ...(to ? { to: to.range } : {}), ...(most > 1e-6 ? { most: uids[pulls.indexOf(most)]! } : {}) };
}

/** Points on a scale on which every step multiplies, `each` for each ten times. */
export function decades(from: number, to: number, each: number): number[] {
  const steps = Math.round(Math.log10(to / from) * each);
  return Array.from({ length: steps + 1 }, (_, i) => Number((from * 10 ** (i / each)).toPrecision(12)));
}

/** Sends 1 V of every frequency into one node and looks what arrives at others. `black`: measured against this node, otherwise against ground. */
export function sweepOf(rest: Resting, input: number, black: number | undefined, outputs: readonly (number | undefined)[], hertz: readonly number[]): Sweep | NoSweep {
  const { parts, v, nodes, coils, leak } = rest;
  const fixed = new Set([...rest.fixed.keys()].filter((n) => rest.fixed[n]));
  // Without a supply the black lead is ground.
  if (!rest.grounded(input)) {
    if (black === undefined) return 'groundless';
    if (!rest.grounded(black)) fixed.add(black);
  }
  if (input === black || (fixed.has(input) && (black === undefined || fixed.has(black)))) return 'same';
  const size = nodes + coils + 1;
  const s = new Small(nodes, coils + 1);
  for (const p of parts) p.small(s, v);
  for (let n = 0; n < nodes; n++) s.still.row(n)[n]! += leak;
  const source = s.current(input, black);
  for (const n of fixed) {
    s.still.row(n).fill(0)[n] = 1;
    s.moving.row(n).fill(0);
  }

  // What flows into ground moves nothing.
  const hisses = s.hisses.flatMap((h): Hiss[] => {
    const [into, from] = [h.into, h.from].filter((n): n is number => n !== undefined && !fixed.has(n));
    return into === undefined ? [] : [{ ...h, into, from }];
  });
  const waves = new Waves(size);
  const curves = outputs.map((o) => (o === undefined ? undefined : { times: new Float64Array(hertz.length), degrees: new Float64Array(hertz.length), noise: new Float64Array(hertz.length), hum: 0, makers: [] as Curve['makers'] }));
  const shares = outputs.map(() => new Map<string, number>());
  const last = outputs.map(() => new Map<string, number>());
  for (let i = 0; i < hertz.length; i++) {
    if (!waves.set(s.still, s.moving, 2 * Math.PI * hertz[i]!)) return 'unsettled';
    curves.forEach((c, at) => {
      if (!c) return;
      const out = outputs[at]!;
      // How much of whatever comes in at each place shows at this pin: one answer for the signal and for every noise.
      const [re, im] = waves.reach(out, black);
      const [x, y] = [re[source]!, im[source]!];
      c.times[i] = Math.hypot(x, y);
      let turn = (Math.atan2(y, x) * 180) / Math.PI;
      if (i) turn += 360 * Math.round((c.degrees[i - 1]! - turn) / 360);
      c.degrees[i] = turn;
      const now = new Map<string, number>();
      let all = 0;
      for (const h of hisses) {
        const [a, b] = [re[h.into]! - (h.from === undefined ? 0 : re[h.from]!), im[h.into]! - (h.from === undefined ? 0 : im[h.from]!)];
        const square = (a * a + b * b) * h.square;
        all += square;
        now.set(h.uid, (now.get(h.uid) ?? 0) + square);
      }
      c.noise[i] = Math.sqrt(all);
      if (i) for (const [uid, square] of now) shares[at]!.set(uid, (shares[at]!.get(uid) ?? 0) + ((square + last[at]!.get(uid)!) / 2) * (hertz[i]! - hertz[i - 1]!));
      last[at] = now;
    });
  }
  curves.forEach((c, at) => {
    if (!c) return;
    const all = [...shares[at]!.values()].reduce((a, b) => a + b, 0);
    c.hum = Math.sqrt(all);
    c.makers = [...shares[at]!].map(([uid, square]) => ({ uid, share: all ? square / all : 0 })).sort((a, b) => b.share - a.share);
  });
  return { hertz, curves, stuck: [...new Set(s.stuck)], gaps: s.gaps };
}

export interface PassBand {
  /** The most that arrives, as a share of what goes in, and the frequency at which that happens. */
  top: number;
  at: number;
  /** Where it has fallen to 71 % of that: half the power. Undefined when that does not happen within the curve. */
  from: number | undefined;
  to: number | undefined;
}

/** Which frequencies come through. Undefined when nothing does. */
export function bandOf(hertz: readonly number[], times: Float64Array): PassBand | undefined {
  let peak = 0;
  for (let i = 1; i < times.length; i++) if (times[i]! > times[peak]! * (1 + 1e-9)) peak = i;
  const top = times[peak]!;
  if (!(top > 1e-6)) return undefined;
  const line = Math.log(top * Math.SQRT1_2);
  const edge = (step: -1 | 1): number | undefined => {
    for (let i = peak; times[i + step] !== undefined; i += step) {
      const [a, b] = [Math.log(times[i]!), Math.log(Math.max(times[i + step]!, 1e-300))];
      if (b <= line) return hertz[i]! * (hertz[i + step]! / hertz[i]!) ** ((a - line) / (a - b));
    }
    return undefined;
  };
  return { top, at: hertz[peak]!, from: edge(-1), to: edge(1) };
}

/** Times as decibels. */
export const decibels = (times: number): number => 20 * Math.log10(times);

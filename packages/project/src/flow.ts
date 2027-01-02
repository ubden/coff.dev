import type { Equations } from './math.ts';
import { GRAINS, HEAT, type Small } from './sweep.ts';

type Pair = readonly [string | undefined, string | undefined];

/** Something current flows through. `amps` is what goes into it at each of its nodes. */
export interface Part {
  readonly uid: string;
  /** Pin at each node; undefined for nodes inside the item. */
  readonly pins: readonly (string | undefined)[];
  readonly nodes: readonly number[];
  amps: number[];
  /** Works out `amps` for these voltages. */
  flow(v: Float64Array): void;
  /** Enters what the part does near these voltages as a straight line. */
  enter(m: Equations, v: Float64Array): void;
  /** Whether current could pass between two of its ends right now. */
  joins(v: Float64Array): [number, number][];
  /** Enters what it does to small signals of any frequency near these voltages, and the noise it makes. */
  small(s: Small, v: Float64Array): void;
  /** It entered itself for other voltages than the present ones, because those were too far along a steep curve. */
  eased?: boolean;
}

/** Two ends with a straight line between volts and amperes: a resistor, a supply, a contact. `volts` is what it holds without current. */
export class Line implements Part {
  amps = [0, 0];
  readonly uid: string;
  readonly pins: Pair;
  readonly nodes: readonly [number, number];
  /** 1 / ohms. Zero: nothing passes. */
  passes: number;
  volts: number;
  constructor(uid: string, pins: Pair, nodes: readonly [number, number], passes: number, volts = 0) {
    this.uid = uid;
    this.pins = pins;
    this.nodes = nodes;
    this.passes = passes;
    this.volts = volts;
  }
  flow(v: Float64Array): void {
    const i = this.passes * (v[this.nodes[0]]! - v[this.nodes[1]]! - this.volts);
    this.amps[0] = i;
    this.amps[1] = -i;
  }
  enter(m: Equations, _v?: Float64Array): void {
    const { passes: g, volts } = this;
    if (!g) return;
    const [a, b] = this.nodes;
    const [x, y] = [m.row(a), m.row(b)];
    x[a]! += g;
    x[b]! -= g;
    x[m.size]! += g * volts;
    y[b]! += g;
    y[a]! -= g;
    y[m.size]! -= g * volts;
  }
  joins(): [number, number][] {
    return this.passes > 1e-8 ? [[this.nodes[0], this.nodes[1]]] : [];
  }
  small(s: Small, v: Float64Array): void {
    this.enter(s.still, v);
    s.hiss(this.uid, this.nodes[0], this.nodes[1], HEAT * this.passes);
  }
}

/** Remembers something from one moment to the next. In between it acts like a resistor with a supply behind it. */
export abstract class Store extends Line {
  /** What it remembers: the volts across a capacitor, the amperes through a coil. */
  charge = 0;
  /** Farads or henries. */
  readonly size: number;
  constructor(uid: string, pins: Pair, nodes: readonly [number, number], size: number) {
    super(uid, pins, nodes, 0);
    this.size = size;
  }
  /** For the very moment: it keeps what it remembers, whatever that takes. */
  abstract hold(): void;
  /** For a step of `h` seconds. `soft` swallows sudden changes, otherwise the step is more exact. */
  abstract step(h: number, soft: boolean): void;
  /** As it is after everything has settled. */
  abstract rest(): void;
  /** What it would remember after the step to these voltages. */
  abstract next(v: Float64Array): number;
  /** How fast that changes, in units a second, at the voltages of the last step. */
  abstract readonly speed: number;
  /** How far it may be off in one step. */
  abstract fine(next: number): number;
  /** Changes so slowly that nobody would see it. */
  abstract readonly settled: boolean;
  /** The step is done. */
  take(v: Float64Array): void {
    this.charge = this.next(v);
  }
  protected across = (v: Float64Array): number => v[this.nodes[0]]! - v[this.nodes[1]]!;
}

/** Volts a capacitor may be off in one step. */
const FINE = 0.01;
/** Volts in a second. Slower than this a capacitor counts as settled. */
const CREEP = 1e-4;

/** Keeps its voltage. */
export class Capacitor extends Store {
  hold(): void {
    this.passes = 100;
    this.volts = this.charge;
  }
  step(h: number, soft: boolean): void {
    this.passes = (soft ? 1 : 2) * (this.size / h);
    this.volts = this.charge + (soft ? 0 : this.amps[0]! / this.passes);
  }
  /** It is full, so nothing passes any more. */
  rest(): void {
    this.passes = 0;
  }
  next(v: Float64Array): number {
    return this.across(v);
  }
  get speed(): number {
    return this.amps[0]! / this.size;
  }
  fine(): number {
    return FINE;
  }
  get settled(): boolean {
    return Math.abs(this.speed) < CREEP;
  }
  override small(s: Small): void {
    s.farads(this.nodes[0], this.nodes[1], this.size);
  }
}

/**
 * Keeps its current. For a steady one it is only its wire; the faster the current changes, the more it holds against that.
 * `farads`: its turns lie beside each other, which makes it a small capacitor as well.
 */
export class Coil extends Store {
  private readonly ohms: number;
  private readonly farads: number;
  /** Volts that change its current. */
  private pull = 0;
  constructor(uid: string, pins: Pair, nodes: readonly [number, number], ohms: number, henries: number, farads: number) {
    super(uid, pins, nodes, henries);
    this.ohms = ohms;
    this.farads = farads;
  }
  hold(): void {
    this.passes = 1e-9;
    this.volts = -this.charge / this.passes;
  }
  step(h: number, soft: boolean): void {
    const swing = this.size / (soft ? h : h / 2);
    this.passes = 1 / (swing + this.ohms);
    this.volts = -swing * this.charge - (soft ? 0 : this.pull);
  }
  rest(): void {
    this.passes = 1 / this.ohms;
    this.volts = 0;
  }
  next(v: Float64Array): number {
    return this.passes * (this.across(v) - this.volts);
  }
  override take(v: Float64Array): void {
    super.take(v);
    this.pull = this.across(v) - this.ohms * this.charge;
  }
  get speed(): number {
    return this.pull / this.size;
  }
  fine(next: number): number {
    return Math.max(2e-5, 0.005 * Math.abs(next));
  }
  get settled(): boolean {
    return Math.abs(this.pull) < 1e-3;
  }
  /** Only its wire gets warm. The rest it gives back. */
  heat(): number {
    return this.ohms * this.amps[0]! ** 2;
  }
  override small(s: Small): void {
    const at = s.current(this.nodes[0], this.nodes[1]);
    s.still.row(at)[at]! -= this.ohms;
    s.moving.row(at)[at]! -= this.size;
    s.farads(this.nodes[0], this.nodes[1], this.farads);
    s.hiss(this.uid, at, undefined, HEAT * this.ohms);
  }
}

/**
 * What stops the swinging of a coil whose current was cut off. A real one swings some million times a second between
 * its turns; this lets the voltage rise as high as there, and then die down without the swinging.
 */
export class Brake extends Line {
  override small(): void {}
}

/** A contact inside a chip. How well it conducts depends on the voltage that feeds the chip, between the two nodes of `feed`. */
export class Contact extends Line {
  private readonly feed: readonly [plus: number, minus: number];
  private readonly ohms: (supply: number) => number;
  constructor(uid: string, pins: Pair, nodes: readonly [number, number], feed: readonly [number, number], ohms: (supply: number) => number) {
    super(uid, pins, nodes, 0);
    this.feed = feed;
    this.ohms = ohms;
  }
  close(on: boolean): void {
    this.passes = on ? 1 / this.ohms(0) : 0;
  }
  private fit(v: Float64Array): void {
    if (this.passes) this.passes = 1 / this.ohms(v[this.feed[0]]! - v[this.feed[1]]!);
  }
  override flow(v: Float64Array): void {
    this.fit(v);
    super.flow(v);
  }
  override enter(m: Equations, v: Float64Array): void {
    this.fit(v);
    super.enter(m);
  }
}

/** Reads the voltages every time they have been worked out. Nothing flows through it. */
export class Reader extends Line {
  private readonly read: (v: Float64Array) => void;
  constructor(uid: string, pins: readonly [string, string], nodes: readonly [number, number], read: (v: Float64Array) => void) {
    super(uid, pins, nodes, 0);
    this.read = read;
  }
  override flow(v: Float64Array): void {
    this.read(v);
  }
}

const H = 1e-6;

/** Two ends with any curve between volts and amperes: a diode, a light. */
export class Curve implements Part {
  amps = [0, 0];
  readonly uid: string;
  readonly pins: Pair;
  readonly nodes: readonly [number, number];
  readonly pass: (volts: number) => number;
  constructor(uid: string, pins: Pair, nodes: readonly [number, number], pass: (volts: number) => number) {
    this.uid = uid;
    this.pins = pins;
    this.nodes = nodes;
    this.pass = pass;
  }
  flow(v: Float64Array): void {
    const i = this.pass(v[this.nodes[0]]! - v[this.nodes[1]]!);
    this.amps[0] = i;
    this.amps[1] = -i;
  }
  enter(m: Equations, v: Float64Array): void {
    const [a, b] = this.nodes;
    const volts = v[a]! - v[b]!;
    const i = this.pass(volts);
    const g = (this.pass(volts + H) - i) / H;
    const [x, y] = [m.row(a), m.row(b)];
    const right = g * volts - i;
    x[a]! += g;
    x[b]! -= g;
    x[m.size]! += right;
    y[b]! += g;
    y[a]! -= g;
    y[m.size]! -= right;
  }
  joins(v: Float64Array): [number, number][] {
    const volts = v[this.nodes[0]]! - v[this.nodes[1]]!;
    return (this.pass(volts + H) - this.pass(volts)) / H > 1e-8 ? [[this.nodes[0], this.nodes[1]]] : [];
  }
  small(s: Small, v: Float64Array): void {
    this.enter(s.still, v);
    s.hiss(this.uid, this.nodes[0], this.nodes[1], GRAINS * Math.abs(this.pass(v[this.nodes[0]]! - v[this.nodes[1]]!)));
  }
}

/** Any number of ends. `pass` turns the voltages at its ends into the currents that go in there. */
export class Block implements Part {
  /** Places in `nodes` that belong to circuits which only light or a magnet joins, for example the two sides of an optocoupler. */
  apart: readonly (readonly number[])[] | undefined;
  /** Noise between two of its ends in A²/Hz, by their places in `nodes`. `rows`: how much each current changes with each voltage. */
  noise: ((amps: readonly number[], rows: readonly (readonly number[])[]) => (readonly [into: number, from: number, square: number])[]) | undefined;
  /** For small signals it is more than the straight line of its currents, as an amplifier that gets weaker the faster it has to go. */
  finer: ((s: Small, v: Float64Array) => void) | undefined;
  /** Takes back what a step went too far along a steep curve. True when there was something to take back. */
  ease: ((at: number[]) => boolean) | undefined;
  eased = false;
  amps: number[];
  readonly uid: string;
  readonly pins: readonly (string | undefined)[];
  readonly nodes: readonly number[];
  private readonly at: number[];
  private readonly pass: (at: readonly number[]) => number[];
  constructor(uid: string, pins: readonly (string | undefined)[], nodes: readonly number[], pass: (at: readonly number[]) => number[]) {
    this.uid = uid;
    this.pins = pins;
    this.nodes = nodes;
    this.pass = pass;
    this.amps = nodes.map(() => 0);
    this.at = nodes.map(() => 0);
  }
  private here(v: Float64Array): number[] {
    for (let i = 0; i < this.nodes.length; i++) this.at[i] = v[this.nodes[i]!]!;
    return this.at;
  }
  flow(v: Float64Array): void {
    this.amps = this.pass(this.here(v));
  }
  /** How much each current changes with each voltage. */
  private slopes(at: number[]): { amps: number[]; rows: number[][] } {
    const amps = this.pass(at);
    const rows = amps.map(() => new Array<number>(at.length));
    for (let j = 0; j < at.length; j++) {
      const own = at[j]!;
      at[j] = own + H;
      const moved = this.pass(at);
      at[j] = own;
      for (let i = 0; i < rows.length; i++) rows[i]![j] = (moved[i]! - amps[i]!) / H;
    }
    return { amps, rows };
  }
  enter(m: Equations, v: Float64Array): void {
    const at = this.here(v);
    if (this.ease) this.eased = this.ease(at);
    const { amps, rows } = this.slopes(at);
    for (let i = 0; i < rows.length; i++) {
      const line = m.row(this.nodes[i]!);
      let right = -amps[i]!;
      for (let j = 0; j < this.nodes.length; j++) {
        const g = rows[i]![j]!;
        line[this.nodes[j]!]! += g;
        right += g * at[j]!;
      }
      line[m.size]! += right;
    }
  }
  joins(v: Float64Array): [number, number][] {
    const { rows } = this.slopes(this.here(v));
    return rows.flatMap((row, i) => row.flatMap((g, j): [number, number][] => (i !== j && Math.abs(g) > 1e-8 ? [[this.nodes[i]!, this.nodes[j]!]] : [])));
  }
  small(s: Small, v: Float64Array): void {
    this.enter(s.still, v);
    if (this.noise) {
      const { amps, rows } = this.slopes(this.here(v));
      for (const [into, from, square] of this.noise(amps, rows)) s.hiss(this.uid, this.nodes[into]!, this.nodes[from]!, square);
    }
    this.finer?.(s, v);
  }
}

/** Current through a junction that carries `amps` at `volts`. Straight on above `straight`, so that no number gets too large. */
export function junction(volts: number, amps: number, slope: number, straight = 1): (v: number) => number {
  const zero = amps * Math.exp(-volts / slope);
  const knee = volts + slope * Math.log(straight / amps);
  return (v) => (v > knee ? straight + ((v - knee) * straight) / slope : zero * Math.exp(v / slope)) - zero;
}

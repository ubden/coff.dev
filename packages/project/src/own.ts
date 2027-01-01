import type { Chip, Socket } from './chips.ts';
import { Line } from './flow.ts';
import { CHIP_LEVELS, CHIP_USUAL } from './own-form.ts';

// A chip of one's own in the circuit: what its pins do to the wires, and what it sees of them. What it thinks is a program
// that runs elsewhere, see packages/sketch/src/own.

/** Numbers in the memory for each pin: what it does, its volts, and whether the program watches it. */
const EACH = 3;
/** What one of its pins does. `down` and `up` are weak resistors, `volts` is a voltage in between. */
export type OwnState = 'open' | 'low' | 'high' | 'down' | 'up' | 'volts';
const STATES: readonly OwnState[] = ['open', 'low', 'high', 'down', 'up', 'volts'];
/** Volts of a 1 where the chip has no pin for a supply. */
const NO_SUPPLY_VOLTS = 5;

/** The program of such a chip. The circuit calls it in the middle of its work, so it must not ask the circuit to go on. */
export interface Brain {
  /** The power came on. */
  start(): void;
  /** The power is gone. */
  stop(): void;
  /** Somebody else changed the level of a pin that the program watches. */
  turned(pin: string, high: boolean): void;
  /** The second in `alarm` has come. */
  ring(): void;
}

export class OwnPins implements Chip {
  readonly uid: string;
  readonly single = false;
  readonly watch: Chip['watch'];
  bits: boolean[];
  since = 0;
  alarm = Infinity;
  /** `EACH` numbers for each pin, so that a circuit that was changed goes on with them. */
  memory: number[];
  brain: Brain | undefined;
  /** The circuit is asking right now. */
  busy = false;
  private readonly s: Socket;
  private readonly names: readonly string[];
  private readonly nodes: readonly number[];
  private readonly up: (Line | undefined)[];
  private readonly down: Line[];
  private readonly plus: number | undefined;
  private readonly minus: number;
  private readonly ohms: { out: number; pull: number };

  constructor(s: Socket, plus: string | undefined, minus: string) {
    this.s = s;
    this.uid = s.uid;
    this.ohms = s.item.own?.ohms ?? { out: CHIP_USUAL.outputOhms, pull: CHIP_USUAL.pullOhms };
    this.names = s.item.pins.filter((p) => p.kind !== 'supply' && p.kind !== 'ground' && p.kind !== 'nc').map((p) => p.id);
    this.nodes = this.names.map(s.node);
    this.plus = plus === undefined ? undefined : s.node(plus);
    this.minus = s.node(minus);
    this.up = this.names.map((name, i) => (plus === undefined ? undefined : s.add(new Line(s.uid, [plus, name], [this.plus!, this.nodes[i]!], 0))));
    this.down = this.names.map((name, i) => s.add(new Line(s.uid, [name, minus], [this.nodes[i]!, this.minus], 0)));
    this.memory = this.names.flatMap(() => [0, 0, 0]);
    this.bits = [false, ...this.names.map(() => false)];
    const least = s.item.limits.supplyVoltsMin?.value ?? CHIP_USUAL.supplyVolts[0];
    const needs = s.item.pins.some((p) => p.kind === 'supply');
    this.watch = [
      (v, now) => (!s.wired(minus) || (this.plus === undefined && needs) ? -1 : this.plus === undefined ? 1 : v[this.plus]! - v[this.minus]! - (now ? 0.82 : 0.85) * least),
      // A pin that nobody watches stays what it was, so that the chip is only asked where it matters.
      ...this.nodes.map((node, i) => (v: Float64Array, now: boolean) => (this.watched(i) && this.bits[0] ? this.over(v, node, now) : now ? 1 : -1)),
    ];
  }

  /** Above zero while this node counts as 1. */
  private over = (v: Float64Array, node: number, now: boolean): number => {
    if (!this.s.meets(node, this.minus)) return -1;
    const supply = this.plus === undefined ? NO_SUPPLY_VOLTS : v[this.plus]! - v[this.minus]!;
    return v[node]! - v[this.minus]! - (now ? CHIP_LEVELS.down : CHIP_LEVELS.up) * supply;
  };

  react(before: readonly boolean[]): void {
    const on = this.bits[0]!;
    this.fresh.clear();
    this.busy = true;
    if (!on && before[0]) this.off();
    else if (on && !before[0]) this.brain?.start();
    else if (on)
      for (let i = 0; i < this.names.length && this.bits[0]; i++) {
        // What the chip does itself is no news for it.
        if (this.bits[i + 1] !== before[i + 1] && !this.strong(i)) this.brain?.turned(this.names[i]!, this.bits[i + 1]!);
      }
    this.busy = false;
    this.apply();
  }

  ring(): void {
    if (!this.bits[0]) return;
    this.fresh.clear();
    this.busy = true;
    this.brain?.ring();
    this.busy = false;
    this.apply();
    this.s.touch();
  }

  private off(): void {
    this.reset();
    this.brain?.stop();
  }

  /** All pins let go, and nobody watches them. */
  reset(): void {
    this.memory.fill(0);
    this.alarm = Infinity;
    this.apply();
  }

  /** The program does something at a moment of its own, and not because the circuit asked. */
  act(does: () => void): void {
    does();
    this.moved = true;
    this.settle();
  }

  /** The voltages are those after everything that was switched. */
  settle(): void {
    if (this.busy) return;
    if (this.moved) {
      this.moved = false;
      this.fresh.clear();
      this.apply();
      this.s.touch();
    }
    this.s.settle();
  }
  /** The program did something to a pin that the circuit does not know yet. */
  private moved = false;
  /** Pins that have changed since the voltages were worked out. */
  private readonly fresh = new Set<number>();

  private strong = (i: number): boolean => [1, 2, 5].includes(this.memory[EACH * i]!);

  private watched = (i: number): boolean => this.memory[EACH * i + 2] === 1;

  /** Turns what the pins do into resistances. */
  private apply(): void {
    const { out, pull } = this.ohms;
    this.names.forEach((_, i) => {
      const state = STATES[this.memory[EACH * i]!]!;
      const [up, down] = [this.up[i], this.down[i]!];
      const high = state === 'high' || state === 'up';
      const passes = state === 'open' ? 0 : 1 / (state === 'up' || state === 'down' ? pull : out);
      if (up) up.passes = high ? passes : 0;
      down.passes = high && up ? 0 : passes;
      down.volts = state === 'volts' ? this.memory[EACH * i + 1]! : high ? NO_SUPPLY_VOLTS : 0;
    });
  }

  private at = (pin: string): number => this.names.indexOf(pin);
  has = (pin: string): boolean => this.at(pin) >= 0;
  /** Seconds since the power was switched on. */
  get time(): number {
    return this.s.now();
  }
  get on(): boolean {
    return this.bits[0]!;
  }
  /** Volts of its supply. */
  get supply(): number {
    return this.plus === undefined ? NO_SUPPLY_VOLTS : this.s.at(this.plus) - this.s.at(this.minus);
  }

  /** What a pin does from now on. */
  set(pin: string, state: OwnState, volts = 0): void {
    const i = this.at(pin);
    if (i < 0) return;
    this.memory[EACH * i] = STATES.indexOf(state);
    this.memory[EACH * i + 1] = state === 'volts' ? Math.max(0, Math.min(this.supply, volts)) : 0;
    this.moved = true;
    this.fresh.add(i);
  }
  does = (pin: string): OwnState => STATES[this.memory[EACH * this.at(pin)]!] ?? 'open';

  /** From now on the program hears when somebody changes the level of this pin. */
  look(pin: string, on: boolean): void {
    const i = this.at(pin);
    if (i < 0) return;
    if (on && !this.watched(i)) this.bits[i + 1] = this.level(pin);
    this.memory[EACH * i + 2] = Number(on);
    if (!on) this.bits[i + 1] = false;
  }

  volts(pin: string): number {
    const i = this.at(pin);
    return i < 0 || !this.s.meets(this.nodes[i]!, this.minus) ? 0 : this.s.at(this.nodes[i]!) - this.s.at(this.minus);
  }
  level(pin: string): boolean {
    const i = this.at(pin);
    if (i < 0) return false;
    if (this.watched(i)) return this.bits[i + 1]!;
    // A resistor that was switched on this very moment decides alone when nothing else holds the wire.
    const state = this.fresh.has(i) ? this.does(pin) : 'open';
    if ((state === 'up' || state === 'down') && !this.s.holds(this.nodes[i]!)) return state === 'up';
    return this.volts(pin) > ((CHIP_LEVELS.up + CHIP_LEVELS.down) / 2) * this.supply;
  }
}

import { Bench, meanOf, type AllHands, type End, type Items, type Overload, type PinSource, type Project, type Solved, type Trace } from '@coff/project';
import { powerSource } from './power.ts';

/** Milliseconds of computing for one picture. The rest of the 16 belongs to the drawing. */
const WORK = 9;
/** Milliseconds between two drawings, and drawings between two sets of numbers. */
const DRAW = 30;
const NUMBERS = 6;
/** Milliseconds an overload stays on the screen, so that a short one can be read. */
const HOLD = 2500;

/**
 * A circuit whose time goes on with the clock on the wall. The drawing follows about 30 times a second,
 * the numbers about 5 times, as the mean of what happened in between.
 */
export class Run {
  /** What the numbers show. */
  solved!: Solved;
  /** Seconds in the circuit for each second on the wall. */
  pace = 1;
  paused = false;
  /** Share of the wanted speed that this computer reaches. */
  speed = 1;
  readonly source: PinSource;
  private bench: Bench;
  private hands: AllHands;
  private now!: PinSource;
  private looks: Solved[] = [];
  private probes: readonly End[] = [];
  private traced: Trace | undefined;
  private readonly overloads = new Map<string, { overload: Overload; until: number }>();
  private readonly drawings = new Set<() => void>();
  private readonly numbers: () => void;
  private frame = 0;
  private last = 0;
  private drawn = 0;
  private count = 0;
  /** An overload that is over still stands on the screen for a while. */
  private fading = false;

  /** `numbers` is called when there are new ones. */
  constructor(project: Project, items: Items, hands: AllHands, numbers: () => void) {
    this.numbers = numbers;
    this.hands = hands;
    this.bench = new Bench(project, items, hands);
    this.source = {
      kind: 'simulation',
      read: (uid, pin) => this.now.read(uid, pin),
      wire: (id) => this.now.wire!(id),
      subscribe: (changed) => {
        this.drawings.add(changed);
        return () => this.drawings.delete(changed);
      },
    };
    this.jolt();
  }

  get project(): Project {
    return this.bench.project;
  }

  get items(): Items {
    return this.bench.items;
  }

  get time(): number {
    return this.bench.time;
  }

  get trace(): Trace | undefined {
    return this.traced;
  }

  /** Reads the recorded volts between two pins, or between a pin and ground. Undefined when they are not recorded. */
  reader(red: End, black: End | null): ((i: number) => number) | undefined {
    const place = (end: End) => this.probes.findIndex((p) => p[0] === end[0] && p[1] === end[1]);
    const [trace, a, b] = [this.traced, place(red), black ? place(black) : -1];
    if (!trace || a < 0 || (black && b < 0)) return undefined;
    return b < 0 ? (i) => trace.volts(a, i) : (i) => trace.volts(a, i) - trace.volts(b, i);
  }

  /** Takes over what changed on the desk or under the hands. */
  follow(project: Project, items: Items, hands: AllHands): void {
    const other = project !== this.bench.project || items !== this.bench.items;
    if (!other && hands === this.hands) return;
    this.hands = hands;
    if (other) {
      this.bench = new Bench(project, items, hands, this.bench);
      this.traced = this.probes.length ? this.bench.record(this.probes) : undefined;
    } else this.bench.setHands(hands);
    this.jolt();
  }

  /** Records the voltages of these pins. */
  measure(probes: readonly End[]): void {
    if (probes.length === this.probes.length && probes.every((p, i) => p[0] === this.probes[i]![0] && p[1] === this.probes[i]![1])) return;
    this.probes = probes;
    if (probes.length) this.traced = this.bench.record(probes);
    else {
      this.bench.stopRecording();
      this.traced = undefined;
    }
    this.start();
  }

  setPace(pace: number): void {
    this.pace = pace;
    this.speed = 1;
    this.start();
    this.numbers();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.start();
    this.numbers();
  }

  stop(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  /** Something changed: the new values are there at once, the time goes on afterwards. */
  private jolt(): void {
    this.bench.run(1e-6, WORK);
    this.bench.look();
    this.looks = [this.bench.look()];
    this.publish();
    // The drawing of this very change comes from the caller, after the present rendering.
    queueMicrotask(() => this.redraw());
    this.start();
  }

  private start(): void {
    if (this.frame || this.paused) return;
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  private readonly tick = (at: number): void => {
    this.frame = 0;
    if (this.paused) return;
    const real = Math.min(0.1, Math.max(0, at - this.last) / 1000);
    this.last = at;
    const wanted = real * this.pace;
    if (wanted > 0) this.speed += (this.bench.run(wanted, WORK) / wanted - this.speed) * 0.08;
    // A circuit in which nothing moves needs no time. A measurement goes on, as the paper of a plotter does.
    const rests = this.bench.still && !this.traced;
    if ((rests && !this.fading) || at - this.drawn >= DRAW) {
      this.drawn = at;
      this.looks.push(this.bench.look());
      if (this.looks.length > NUMBERS) this.looks.shift();
      if (rests) this.looks = [this.bench.look()];
      const due = rests || ++this.count % NUMBERS === 0;
      this.publish(due);
      this.redraw();
      if (due) this.numbers();
    }
    if (!rests || this.fading) this.frame = requestAnimationFrame(this.tick);
  };

  private redraw(): void {
    for (const changed of this.drawings) changed();
  }

  private publish(due = true): void {
    const quick = this.looks.at(-1)!;
    if (due) {
      const mean = meanOf(this.looks);
      const until = performance.now() + HOLD;
      for (const overload of mean.overloads) this.overloads.set(`${overload.uid} ${overload.kind} ${overload.pin ?? ''}`, { overload, until });
      for (const [key, { until }] of this.overloads) if (until < performance.now()) this.overloads.delete(key);
      this.fading = this.overloads.size > mean.overloads.length;
      this.solved = { ...mean, overloads: [...this.overloads.values()].map((o) => o.overload) };
    }
    this.now = powerSource(this.bench.project, this.bench.items, this.hands, quick, this.solved);
  }
}

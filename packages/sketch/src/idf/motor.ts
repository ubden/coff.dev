import { beside, type Beside, type Worker } from '../beside.ts';
import type { Machine } from '../machine.ts';
import { bell } from './beats.ts';

/** The part of the ESP32 that makes waves for motors (MCPWM): timers that count, and pins that change at chosen counts. */

export const [PAUSE, UP, DOWN, UP_DOWN] = [0, 1, 2, 3];
export const [EMPTY, FULL] = [0, 1];
export const [KEEP, LOW, HIGH, TOGGLE] = [0, 1, 2, 3];
/** The direction in which a timer counts. */
export const [UPWARD, DOWNWARD] = [0, 1];

/** A wave that repeats: from where to where it is high, in counts of its timer. A stretch may go on over the end of the span. */
export interface Shape {
  span: number;
  highs: readonly (readonly [from: number, to: number])[];
}
const whole = (s: Shape): boolean | undefined => (!s.highs.length ? false : s.highs[0]![1] - s.highs[0]![0] >= s.span ? true : undefined);
const wrap = (n: number, span: number): number => ((n % span) + span) % span;
/** Is it high at this place? An edge counts from its own place on. */
export const isHigh = ({ span, highs }: Shape, at: number): boolean => highs.some(([from, to]) => wrap(at - from, span) < to - from);
const flat = (span: number, high: boolean): Shape => ({ span, highs: high ? [[0, span]] : [] });
export const flip = (s: Shape): Shape => {
  const all = whole(s);
  return all !== undefined ? flat(s.span, !all) : { span: s.span, highs: s.highs.map(([, to], i) => [wrap(to, s.span), wrap(to, s.span) + wrap(s.highs[(i + 1) % s.highs.length]![0] - to, s.span)] as const) };
};
/** Every edge comes later: the rising ones by `rise`, the falling ones by `fall`. What gets too short is gone. */
export const delay = (s: Shape, rise: number, fall: number): Shape => {
  if (whole(s) !== undefined || (!rise && !fall)) return s;
  const highs: [number, number][] = [];
  for (const [from, to] of s.highs) {
    const [a, b] = [from + rise, to + fall];
    const last = highs.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(b, last[1]);
    else if (b > a) highs.push([a, b]);
  }
  const [first, last] = [highs[0], highs.at(-1)];
  if (first && last && last[1] >= first[0] + s.span) return flat(s.span, true);
  return { span: s.span, highs: highs.map(([a, b]) => [wrap(a, s.span), wrap(a, s.span) + b - a]) };
};

/** One pin that shows such a wave. */
class Line implements Worker {
  next = Infinity;
  private readonly m: Machine;
  private readonly beside: Beside;
  readonly pin: number;
  private shape: Shape = flat(1, false);
  private origin = 0;
  private tick = 1;
  /** The circuit repeats the wave by itself: since when, how often. */
  private runs: { begin: number; hertz: number } | undefined;
  constructor(m: Machine, pin: number) {
    [this.m, this.pin, this.beside] = [m, pin, beside(m.world)];
    this.beside.add(this);
  }
  drop(): void {
    this.beside.drop(this);
  }
  /** `origin`: microsecond at which the count was 0, `tick`: microseconds of one count. */
  show(shape: Shape, origin: number, tick: number): void {
    const { m } = this;
    // An operator may have a pin that leads nowhere.
    if (this.pin < 0) return;
    Object.assign(this, { shape, origin, tick });
    const all = whole(shape);
    const [high] = shape.highs;
    const hertz = 1e6 / (shape.span * tick);
    const off = this.runs && high ? wrap(origin + high[0] * tick - this.runs.begin + 0.005, 1e6 / hertz) : 1;
    if (this.runs && all === undefined && shape.highs.length === 1 && this.runs.hertz === hertz && off < 0.01) return m.world.drive(this.pin, { duty: (high![1] - high![0]) / shape.span, hertz });
    this.runs = undefined;
    this.next = Infinity;
    if (all === undefined) this.plan(m.time - 1e-4);
    // An edge that is due right now comes with the work beside the program.
    if (this.next > m.time + 1e-3) m.world.drive(this.pin, (all ?? isHigh(shape, (m.time - origin) / tick)) ? 'high' : 'low');
  }
  /** Finds the first edge after this moment. */
  private plan(time: number): void {
    const { span } = this.shape;
    const at = (time - this.origin) / this.tick;
    let least = Infinity;
    for (const place of this.shape.highs.flat()) least = Math.min(least, wrap(place - at, span) || span);
    this.next = time + least * this.tick;
  }
  go(until: number): void {
    while (this.next < until && !this.beside.over) {
      const { next, shape } = this;
      const high = isHigh(shape, (next - this.origin) / this.tick + 1e-6);
      if (high && shape.highs.length === 1) {
        const [from, to] = shape.highs[0]!;
        const hertz = 1e6 / (shape.span * this.tick);
        this.runs = { begin: next, hertz };
        this.next = Infinity;
        this.beside.drive(this.pin, { duty: (to - from) / shape.span, hertz }, next);
      } else {
        this.beside.drive(this.pin, high ? 'high' : 'low', next);
        this.plan(next + 1e-4);
      }
    }
  }
}

/** A timer that counts up, down or both ways. Everything that it drives follows it. */
export class Wave {
  readonly m: Machine;
  readonly group: number;
  readonly tick: number;
  readonly mode: number;
  peak: number;
  enabled = false;
  running = false;
  readonly drives = new Set<Operator>();
  /** Called at both ends of the count and when it stops, with the count and its direction. */
  calls: ((event: 'full' | 'empty' | 'stop', count: number, way: number) => void) | undefined;
  /** Other timers that start together with an end of this one. */
  readonly leads = new Map<() => void, number>();
  private origin = 0;
  /** Where it stands while it rests. */
  private rest = 0;
  /** It stops when it arrives there. */
  private last: number | undefined;
  constructor(m: Machine, group: number, tick: number, mode: number, peak: number) {
    [this.m, this.group, this.tick, this.mode, this.peak] = [m, group, tick, mode, peak];
  }
  get span(): number {
    return this.mode === UP_DOWN ? 2 * this.peak : this.peak;
  }
  /** How far it is in its span. */
  get place(): number {
    return this.running ? wrap((this.m.time - this.origin) / this.tick + 1e-6, this.span) : this.rest;
  }
  get start(): number {
    return this.origin;
  }
  /** Where a count stands in the span when the timer passes it in this direction. Undefined: it never does. */
  at(count: number, way: number): number | undefined {
    if (this.mode === UP) return way === UPWARD && count < this.peak ? count : undefined;
    if (this.mode === DOWN) return way === DOWNWARD && count < this.peak ? this.peak - 1 - count : undefined;
    if (this.mode !== UP_DOWN) return undefined;
    return way === UPWARD ? (count < this.peak ? count : undefined) : count > 0 ? 2 * this.peak - count : undefined;
  }
  /** Where the count is at an end. */
  end(event: number): number {
    if (this.mode === UP_DOWN) return event === EMPTY ? 0 : this.peak;
    return (event === EMPTY) === (this.mode === UP) ? 0 : this.peak - 1;
  }
  /** Microsecond at which it comes to this place of the span the next time. */
  private when(place: number): number {
    return this.m.time + (wrap(place - this.place - 2e-6, this.span) + 2e-6) * this.tick;
  }
  /** `once`: the end at which it stops again. Undefined: it goes on. */
  go(once?: number): void {
    if (!this.running) {
      this.running = true;
      this.origin = this.m.time - this.rest * this.tick;
    }
    this.last = once;
    this.change();
  }
  halt(event: number): void {
    if (this.running) this.go(event);
  }
  setPeak(peak: number): void {
    const { place } = this;
    this.peak = peak;
    this.jump(wrap(place, this.span));
  }
  /** Goes on from another place. */
  jump(place: number): void {
    this.rest = place;
    this.origin = this.m.time - place * this.tick;
    this.change();
  }
  /** Something about its waves is different now. */
  change(): void {
    for (const o of this.drives) o.show();
    this.plan();
  }
  private readonly stop = (): void => {
    const event = this.last!;
    this.rest = this.end(event);
    for (const o of this.drives) for (const p of o.pins) p.rest(this.rest);
    this.running = false;
    this.calls?.(event === EMPTY ? 'empty' : 'full', event === EMPTY ? 0 : this.peak, event === EMPTY ? UPWARD : DOWNWARD);
    this.calls?.('stop', event === EMPTY ? 0 : this.peak, UPWARD);
    this.change();
  };
  private readonly empty = (): void => this.pass(EMPTY);
  private readonly full = (): void => this.pass(FULL);
  private pass(event: number): void {
    this.calls?.(event === EMPTY ? 'empty' : 'full', event === EMPTY ? 0 : this.mode === UP_DOWN ? this.peak : this.peak - 1, this.mode === DOWN || (this.mode === UP_DOWN && event === FULL) ? DOWNWARD : UPWARD);
    for (const [act, at] of this.leads) if (at === event) act();
    this.plan();
  }
  /** Rings the bell only for what somebody wants to hear. */
  plan(): void {
    const { m } = this;
    const at = (act: () => void, place: number | undefined): void => bell(m).at(act, place === undefined || !this.running || this.mode === PAUSE ? Infinity : this.when(place));
    at(this.stop, this.last === undefined ? undefined : this.end(this.last));
    const heard = (event: number): number | undefined => ((this.calls || [...this.leads.values()].includes(event)) && this.last !== event ? this.end(event) : undefined);
    at(this.empty, heard(EMPTY));
    at(this.full, heard(FULL));
    for (const o of this.drives) for (const c of o.marks) for (const way of [UPWARD, DOWNWARD]) at(c.rings[way]!, c.calls ? this.at(c.value, way) : undefined);
  }
}

/** A number that the count is compared with. */
export class Mark {
  value = 0;
  calls: ((count: number, way: number) => void) | undefined;
  readonly owner: Operator;
  readonly rings: readonly [up: () => void, down: () => void];
  constructor(owner: Operator) {
    this.owner = owner;
    const ring = (way: number) => () => {
      this.calls?.(this.value, way);
      owner.wave?.plan();
    };
    this.rings = [ring(UPWARD), ring(DOWNWARD)];
  }
  set(value: number): void {
    if (value === this.value) return;
    this.value = value;
    this.owner.show();
    if (this.calls) this.owner.wave?.plan();
  }
}

/** Connects a timer with up to two numbers and two pins. */
export class Operator {
  readonly group: number;
  wave: Wave | undefined;
  marks: Mark[] = [];
  pins: Output[] = [];
  /** A fault has stopped it: until the next end of the count, or until the program lets it go on. */
  brake: 'none' | 'cycle' | 'stop' = 'none';
  /** Hears about a brake. */
  braked: ((kind: 'cycle' | 'stop') => void) | undefined;
  constructor(group: number) {
    this.group = group;
  }
  show(): void {
    for (const p of this.pins) p.show();
  }
}

/** One pin of an operator. */
export class Output {
  readonly owner: Operator;
  private readonly m: Machine;
  private readonly line: Line;
  /** The pin itself turns everything round. */
  private readonly turned: boolean;
  /** What happens at an end of the count (`t`), at a mark (`c`) or at a brake (`b`), with its direction. */
  private readonly acts = new Map<string, number>();
  /** The program holds it at this level. -1: it does not. */
  hold = -1;
  /** Level while nothing happens. */
  private level = false;
  /** Its edges come from this pin of the operator, later and maybe the other way round. */
  late: { from: Output; rise: number; fall: number; flip: boolean } | undefined;
  constructor(m: Machine, owner: Operator, pin: number, turned: boolean) {
    [this.m, this.owner, this.line, this.turned] = [m, owner, new Line(m, pin), turned];
    this.show();
  }
  get pin(): number {
    return this.line.pin;
  }
  drop(): void {
    this.line.drop();
  }
  on(what: string, way: number, action: number): void {
    this.acts.set(`${what} ${way}`, action);
    this.show();
  }
  /** The program sets the level once. The next edge changes it again. */
  put(level: number): void {
    this.level = level > 0;
    this.show();
  }
  /** The timer has stopped here. */
  rest(place: number): void {
    const own = this.own();
    this.level = isHigh(own, place);
  }
  /** What the pin does in one span, before edges are made later. */
  private own(): Shape {
    const { wave, marks, brake } = this.owner;
    const span = wave?.span ?? 1;
    if (this.hold >= 0) return flat(span, this.hold > 0);
    if (brake !== 'none') {
      const act = this.acts.get(`b${brake} ${UPWARD}`) ?? this.acts.get(`b${brake} ${DOWNWARD}`) ?? KEEP;
      return flat(span, act === KEEP ? this.level : act === TOGGLE ? !this.level : act === HIGH);
    }
    if (!wave?.running || wave.mode === PAUSE) return flat(span, this.level);
    // At the same count the one that comes last here has the last word, as in the chip.
    const events: [place: number, action: number][] = [];
    const add = (place: number | undefined, what: string, way: number): void => {
      const action = this.acts.get(`${what} ${way}`) ?? KEEP;
      if (action !== KEEP && place !== undefined) events.push([place, action]);
    };
    for (const way of [UPWARD, DOWNWARD]) {
      const ends = wave.mode === UP_DOWN ? [way === UPWARD ? EMPTY : FULL] : (way === UPWARD) === (wave.mode === UP) ? [way === UPWARD ? EMPTY : FULL, way === UPWARD ? FULL : EMPTY] : [];
      if (ends.length) add(wave.end(ends[0]!), `t${ends[0]}`, way);
      marks.forEach((mark, i) => add(wave.at(mark.value, way), `c${i}`, way));
      if (ends.length > 1) add(wave.end(ends[1]!), `t${ends[1]}`, way);
    }
    events.sort((a, b) => a[0] - b[0]);
    const places = [...new Set(events.map(([place]) => place))];
    const act = (high: boolean, place: number): boolean => events.reduce((v, [at, action]) => (at !== place ? v : action === TOGGLE ? !v : action === HIGH), high);
    const round = (high: boolean, edge?: (place: number, high: boolean) => void): boolean =>
      places.reduce((before, place) => {
        const now = act(before, place);
        if (now !== before) edge?.(place, now);
        return now;
      }, high);
    const start = round(this.level);
    // Something that only turns round needs two spans until it is where it was.
    const rounds = round(start) === start ? 1 : 2;
    const edges: [number, boolean][] = [];
    let high = start;
    for (let r = 0; r < rounds; r++) high = round(high, (place, now) => void edges.push([place + r * span, now]));
    if (!edges.length) return flat(span, start);
    const all = span * rounds;
    return { span: all, highs: edges.flatMap(([place, up], i) => (up ? [[place, place + (wrap((edges[(i + 1) % edges.length]![0] - place), all) || all)] as const] : [])) };
  }
  /** Shows on the pin what it has to do from now on. */
  show(): void {
    const { late } = this;
    let shape = (late?.from ?? this).own();
    if (late) {
      shape = delay(shape, late.rise, late.fall);
      if (late.flip) shape = flip(shape);
    }
    if (this.turned) shape = flip(shape);
    const { wave } = this.owner;
    this.line.show(shape, wave?.running ? wave.start : this.m.time, wave?.tick ?? 1);
  }
}

import type { Chip } from './chip.ts';
import type { Flag, Part } from './part.ts';
import type { Wave } from './wave.ts';

export interface Channel {
  name: string;
  /** What is compared, and what will be from the next turn on. */
  value: number;
  next: number;
  /** The bits COM: what happens to the pin. 0: nothing, 1: it turns around, 2: it goes to 0, 3: it goes to 1. */
  how: number;
  /** It makes pulses, so the turn of the counter sets the pin back. */
  pwm: boolean;
  /** No narrow spike at 0: the output simply stays low. */
  clean?: boolean;
  flag: Flag;
  waves: Wave[];
}

/**
 * What all timers have in common. Nothing is counted step by step: the counter is worked out from the cycles whenever
 * somebody asks. Only what the program wants to hear of, and the edges of a wave that is new, are due at a cycle of
 * their own. Whatever happens at a value happens when the counter leaves it, as the time diagrams show.
 */
export abstract class Counter implements Part {
  due = Infinity;
  protected readonly chip: Chip;
  readonly channels: Channel[] = [];
  over!: Flag;
  /** Goes up when the counter turns at a value that the program chose. */
  protected turned: Flag | undefined;
  count = 0;
  protected down = false;
  /** Counts up and down again. */
  protected both = false;
  /** When the overflow is told: at the largest number, at the end that was chosen, or at 0. */
  protected tells: 'most' | 'top' | 'zero' = 'most';
  /** When a new value to compare with counts. */
  protected takes: 'now' | 'top' | 'zero' = 'now';
  protected most = 255;
  /** Cycles for a tick, the cycle from which on the divider counts, and the ticks that are done. 0: it stands still, less: a pin counts. */
  protected divisor = 0;
  protected from = 0;
  protected done = 0;
  /** After writing to the counter the next comparison does not count. */
  protected blocked = false;
  /** Fewer ticks than this pass without anything happening. */
  private calm = 0;
  /** Before this cycle no flag goes up, so that a program that waits for one does not work out the counter each time. */
  private quiet = 0;
  /** Sees to it that the flags are those of now. */
  protected readonly upToDate = (): void => {
    if (this.chip.cycle < this.quiet) return;
    this.come();
    if (this.divisor > 0 && this.calm > 0) this.quiet = this.from + (this.done + this.calm) * this.divisor - 0.001;
  };

  constructor(chip: Chip) {
    this.chip = chip;
    chip.parts.push(this);
  }
  /** The last value before it turns. */
  protected abstract get top(): number;

  protected hook(): void {
    for (const f of [...this.channels.map((c) => c.flag), this.over, this.turned]) {
      if (!f) continue;
      f.sync = this.upToDate;
      f.told = () => this.plan();
    }
  }
  reset(): void {
    Object.assign(this, { count: 0, down: false, both: false, tells: 'most', takes: 'now', divisor: 0, from: this.chip.cycle, done: 0, blocked: false, due: Infinity });
    this.calm = this.quiet = 0;
    for (const c of this.channels) {
      c.value = c.next = c.how = 0;
      c.pwm = false;
      for (const w of c.waves) w.reset();
    }
  }
  /** The divider has another step now. It runs on all the time, so the first tick may come early. */
  protected speed(divisor: number): void {
    if (divisor === this.divisor) return;
    this.divisor = divisor;
    this.quiet = 0;
    if (divisor > 0) this.done = Math.floor((this.chip.cycle - this.from) / divisor + 1e-9);
    this.again();
  }
  protected restart(): void {
    this.from = this.chip.cycle;
    this.done = this.quiet = 0;
  }
  protected again(): void {
    for (const c of this.channels) for (const w of c.waves) w.again();
  }

  protected compare(c: Channel, v: number): void {
    this.come();
    if (v === c.next && v === c.value) return;
    c.next = v;
    if (this.takes === 'now' || !this.divisor) this.latch(c);
    this.plan();
  }
  protected latch(c: Channel): void {
    if (c.value === c.next) return;
    const { top } = this;
    c.value = c.next;
    if (this.top !== top) this.again();
    else for (const w of c.waves) w.again();
  }
  protected jump(v: number): void {
    this.come();
    this.count = v;
    this.blocked = true;
    this.again();
    this.plan();
  }
  /** As if the counter had reached the value, but without the flag. */
  protected force(c: Channel): void {
    if (c.pwm || !c.how) return;
    this.put(c, c.how === 1 ? !c.waves[0]?.high : c.how === 3, this.chip.cycle);
  }
  private put(c: Channel, high: boolean, cycle: number): void {
    for (const w of c.waves) w.put(high, cycle);
  }

  /** An edge at the pin that counts. */
  protected tick(): void {
    this.go(1, 0);
    this.plan();
  }
  /** Counts up to the cycle that it is. */
  come(): void {
    if (this.divisor <= 0) return;
    const now = Math.floor((this.chip.cycle - this.from) / this.divisor + 1e-9);
    const ticks = now - this.done;
    if (ticks <= 0) return;
    if (ticks < this.calm) {
      this.calm -= ticks;
      this.count += this.down ? -ticks : ticks;
    } else this.go(ticks, this.divisor);
    this.done = now;
  }

  /** The output of this channel will not change any more, unless somebody changes a setting. */
  private still(c: Channel, top: number): boolean {
    if (c.how === 0) return true;
    const high = !!c.waves[0]?.high;
    const zero = c.value === 0 && (this.both || c.clean);
    if (c.how === 1 && !c.pwm) return c.value > (this.both || this.count <= top ? top : this.most);
    if (!c.pwm) return high === (c.how === 3);
    if (this.both && c.value > top) return true;
    return c.value >= top ? high === (c.how === 2) : zero ? high === (c.how === 3) : false;
  }
  private exact(c: Channel, top: number): boolean {
    return c.waves.some((w) => w.exact) && !this.still(c, top);
  }

  /** So many ticks of the counter, from one place where something happens to the next. */
  private go(ticks: number, each: number): void {
    this.calm = this.quiet = 0;
    const { channels, both, most } = this;
    let { top } = this;
    let at = this.from + this.done * each;
    const turns = 2 * (both ? 2 * top : top + 1);
    // After two rounds nothing new comes: the flags are up, and the outputs are where they were.
    if (this.count <= top && ticks > 2 * turns && turns > 0 && !channels.some((c) => this.exact(c, top))) {
      const skip = Math.floor(ticks / turns) - 1;
      ticks -= skip * turns;
      at += skip * turns * each;
    }
    const cycle = () => (each ? at : this.chip.cycle);
    while (ticks > 0) {
      const { count } = this;
      if (both && top === 0) return void (this.count = 0);
      if (both && !this.down && count >= top) this.down = true;
      if (this.blocked) {
        // One tick without a comparison.
        this.blocked = false;
        at += each;
        ticks--;
        this.pass(count, cycle(), false, top);
        ({ top } = this);
        continue;
      }
      // The next value that matters, and the ticks until it is left.
      let to = this.down ? 0 : count <= top ? top : most;
      let n: number;
      if (this.down) {
        for (const c of channels) if (c.value <= count && c.value > to) to = c.value;
        n = to ? count - to + 1 : count;
      } else {
        for (const c of channels) if (c.value >= count && c.value < to) to = c.value;
        if (both && count === 0) to = 0;
        n = to - count + (both && to === top ? 0 : 1);
      }
      if (n > ticks) {
        this.count += this.down ? -ticks : ticks;
        this.calm = n - ticks;
        return;
      }
      ticks -= n;
      at += n * each;
      this.count = to;
      if (this.down && to === 0) this.bottom();
      else if (both && !this.down && to === top) this.summit(cycle());
      else this.pass(to, cycle(), true, top);
      ({ top } = this);
    }
  }

  /** The counter leaves this value. */
  private pass(value: number, cycle: number, compare: boolean, top: number): void {
    const { channels, both, down } = this;
    if (compare)
      for (const c of channels) {
        if (c.value !== value) continue;
        c.flag.raise();
        // Down again the other way round, which makes the pulse lie around the turning point.
        if (c.how) this.put(c, c.how === 1 && !c.pwm ? !c.waves[0]?.high : (c.how === 3) !== (c.pwm && down), cycle);
      }
    if (value === top && (!both || down)) this.turned?.raise();
    if (both) {
      this.count = value + (down ? -1 : 1);
      if (value === 0 && this.tells === 'zero') this.over.raise();
      if (down && this.count === 0) this.bottom();
      else if (!down && this.count === top) this.summit(cycle);
      return;
    }
    if (value !== top && value < this.most) return void this.count++;
    this.count = 0;
    if (value === this.most || this.tells === 'top') this.over.raise();
    for (const c of channels) {
      if (c.pwm && c.how) this.put(c, (c.how !== 3) !== !!(c.clean && c.next === 0), cycle);
      if (this.takes === 'zero') this.latch(c);
    }
  }
  /** Up and down: the lowest point. */
  private bottom(): void {
    this.down = false;
    if (this.takes === 'zero') for (const c of this.channels) this.latch(c);
  }
  /** Up and down: the highest point. */
  private summit(cycle: number): void {
    this.down = true;
    if (this.takes !== 'top') return;
    for (const c of this.channels) {
      // A value that leaves the top: the output is as if it had been passed on the way up.
      if (c.value === this.count && c.next < c.value && c.how > 1) this.put(c, c.how === 3, cycle);
      this.latch(c);
    }
  }

  act(): void {
    this.due = Infinity;
    this.come();
    this.plan();
  }
  /** Ticks until a value is left. */
  private until(value: number, top: number): number {
    const { count, both, down } = this;
    if (!both) {
      const end = count <= top ? top : this.most;
      if (value >= count && value <= end) return value - count + 1;
      return value <= top ? end - count + 1 + value + 1 : Infinity;
    }
    if (value > top) return Infinity;
    if (down) return value <= count && value > 0 ? count - value + 1 : count + value + 1;
    if (value >= count && value < top) return value - count + 1;
    return top - count + (value > 0 ? top - value + 1 : top + 1);
  }
  /** Finds the next moment at which somebody has to be told. */
  protected plan(): void {
    const { chip, channels, both, over, turned, count, down } = this;
    this.due = Infinity;
    this.calm = this.quiet = 0;
    if (this.divisor > 0) {
      const { top } = this;
      let ticks = Infinity;
      if (over.wanted) ticks = this.tells === 'zero' ? this.until(0, top) : this.tells === 'top' ? this.until(top, top) : count > top || top === this.most ? this.until(this.most, this.most) : Infinity;
      if (turned?.wanted) ticks = Math.min(ticks, this.until(top, top));
      for (const c of channels) {
        const exact = this.exact(c, top);
        if (c.flag.wanted || exact) ticks = Math.min(ticks, this.until(c.value, top));
        // New values wait for the turning point, and a pulse begins there.
        if ((exact && c.pwm && !both) || (c.value !== c.next && this.takes !== 'now')) ticks = Math.min(ticks, !both ? this.until(top, top) : this.takes === 'top' ? (down ? count + top : top - count || 2 * top) : down ? count || 2 * top : top - count + top);
      }
      if (ticks < Infinity) this.due = this.from + (this.done + Math.max(1, ticks)) * this.divisor;
    }
    chip.think();
  }
}

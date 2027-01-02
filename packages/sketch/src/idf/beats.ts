import { beside, type Beside, type Worker } from '../beside.ts';
import type { Machine } from '../machine.ts';
import { perChip } from './help.ts';

/** Moments and edges for the parts of an ESP32 that work beside its program: timers that ring, and pins that are listened to. */

/** Does things at their own moments. The program stops there, however long it would like to rest. */
class Bell {
  private readonly m: Machine;
  private readonly due = new Map<() => void, number>();
  constructor(m: Machine) {
    this.m = m;
    m.bell = () => this.ring();
  }
  /** Calls `act` at this microsecond. It has one moment only; Infinity takes it away. */
  at(act: () => void, time: number): void {
    if (time < Infinity) this.due.set(act, time);
    else this.due.delete(act);
    this.plan();
  }
  private ring(): void {
    for (const [act, time] of [...this.due].sort((a, b) => a[1] - b[1])) {
      if (time > this.m.time || this.due.get(act) !== time) continue;
      this.due.delete(act);
      act();
    }
    this.plan();
  }
  private plan(): void {
    this.m.alarm = Math.min(Infinity, ...this.due.values());
  }
}
export const bell = perChip((m) => new Bell(m));

/** Listens to a pin beside the program and tells each change with the microsecond at which it came. */
export class Ear implements Worker {
  level: 0 | 1;
  /** So long a new level has to stay, in microseconds. Shorter ones do not count. */
  shortest = 0;
  readonly pin: number;
  private readonly beside: Beside;
  private readonly tell: (level: 0 | 1, time: number) => void;
  private last: number;
  private seen: number;
  /** A change that may still turn out to be too short. */
  private from = Infinity;
  private raw: 0 | 1;
  constructor(m: Machine, pin: number, tell: (level: 0 | 1, time: number) => void) {
    this.beside = beside(m.world);
    this.beside.run(m.time);
    [this.pin, this.tell, this.last] = [pin, tell, m.time];
    this.level = this.raw = this.beside.level(pin, m.time);
    this.seen = this.beside.looks;
    this.beside.add(this);
  }
  drop(): void {
    this.beside.drop(this);
  }
  /** When the pin could read differently. */
  private get look(): number {
    const { calm, looks, since } = this.beside;
    return Math.max(this.last, looks !== this.seen ? since : calm);
  }
  get next(): number {
    return Math.min(this.look, this.from + this.shortest);
  }
  go(until: number): void {
    for (;;) {
      const [look, sure] = [this.look, this.from + this.shortest];
      if (Math.min(look, sure) >= until) return;
      if (sure <= look) {
        this.turn(sure);
        continue;
      }
      this.last = look;
      const now = this.beside.level(this.pin, look);
      this.seen = this.beside.looks;
      if (now === this.raw) continue;
      this.raw = now;
      this.from = now === this.level ? Infinity : look;
      if (!this.shortest && this.from < Infinity) this.turn(look);
    }
  }
  private turn(time: number): void {
    this.from = Infinity;
    this.level = this.raw;
    this.tell(this.level, time);
  }
}

/** Keeps listeners up to date while the program rests, so that a function they call does not come late. */
export class Watch {
  private readonly m: Machine;
  private on = false;
  constructor(m: Machine) {
    this.m = m;
  }
  private readonly look = (): void => {
    const { m } = this;
    m.world.sync(m.time);
    // While nothing moves in the circuit a person may still press or turn something.
    bell(m).at(this.look, m.time + Math.min(500, Math.max(50, beside(m.world).next - m.time + 0.1)));
  };
  set(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    bell(this.m).at(this.look, on ? this.m.time + 50 : Infinity);
  }
}

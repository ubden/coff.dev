import { background, forget } from './libraries/tools-help.ts';
import type { Functions, LibClass } from './library.ts';
import { FnRef, Ref, type Machine } from './machine.ts';
import { alone, together } from './tasks.ts';

/** Ticks that go into the divider of a timer in a second. */
const SOURCE = 80_000_000;
/** The shortest time between two calls that a program here keeps up with, in microseconds. */
const LEAST = 20;

/** One of the clocks in an ESP32 that count beside the program and call a function when they arrive at a number. */
class HardwareTimer {
  /** Ticks in a microsecond. */
  private readonly speed: number;
  private run: unknown;
  private goal = 0;
  private again = true;
  private place: number | undefined;
  /** The number it stands at, and the moment at which it stood there. */
  private count = 0;
  private since: number;
  going = true;

  constructor(m: Machine, speed: number) {
    this.speed = speed;
    this.since = m.time;
  }
  attach(run: unknown): void {
    this.run = run;
  }
  read(m: Machine): number {
    return Math.floor(this.count + (this.going ? (m.time - this.since) * this.speed : 0));
  }
  write(m: Machine, count: number): void {
    this.count = count;
    this.since = m.time;
  }
  go(m: Machine, going: boolean): void {
    this.write(m, this.read(m));
    this.going = going;
  }
  alarm(goal: number, again: boolean): void {
    this.goal = goal;
    this.again = again;
  }
  on(m: Machine): void {
    this.off(m);
    if (this.goal / this.speed < LEAST) m.world.note('timer fast', `Zamanlayıcı ${this.goal / this.speed} mikrosaniyede bir çalışsın isteniyor: kartın başka bir işe zamanı kalmaz. Daha büyük bir sayı ver.`, `The timer is asked to call every ${this.goal / this.speed} microseconds: the board has no time left for anything else. Give it a larger number.`);
    this.place = background(m, () => {
      if (!this.going || this.read(m) < this.goal) return;
      // It starts from the beginning exactly when it arrives, however late the program looks.
      const late = this.again ? Math.min(this.read(m) - this.goal, this.goal - 1) : 0;
      if (this.run instanceof FnRef && !m.asks) m.call(this.run);
      if (this.again) this.write(m, late);
      else this.off(m);
    });
  }
  off(m: Machine): void {
    forget(m, this.place);
    this.place = undefined;
  }
  get armed(): boolean {
    return this.place !== undefined;
  }
}

const of = (m: Machine, timer: Ref | 0): HardwareTimer =>
  timer instanceof Ref ? (timer.at[timer.i] as HardwareTimer) : m.stop('Zamanlayıcı daha yok: önce timer = timerBegin(0, 80, true); yaz.', 'There is no timer yet: write timer = timerBegin(0, 80, true); first.');
type On = (m: Machine, timer: Ref | 0, ...values: never[]) => unknown;

/** The functions for timers, as the core of the ESP32 had them up to version 2 and has them from version 3 on. */
export const TIMERS: Functions = {
  'hw_timer_t* timerBegin(uint8_t number, uint16_t divider, bool up)': (m: Machine, _n: number, divider: number) => new Ref([new HardwareTimer(m, SOURCE / Math.max(2, divider) / 1e6)], 0),
  'hw_timer_t* timerBegin(uint32_t frequency)': (m: Machine, frequency: number) => new Ref([new HardwareTimer(m, Math.max(1, frequency) / 1e6)], 0),
  'void timerAttachInterrupt(hw_timer_t* timer, function run)': ((m, t, run: unknown) => of(m, t).attach(run)) as On,
  'void timerAttachInterrupt(hw_timer_t* timer, function run, bool edge)': ((m, t, run: unknown) => of(m, t).attach(run)) as On,
  'void timerDetachInterrupt(hw_timer_t* timer)': ((m, t) => of(m, t).attach(undefined)) as On,
  'void timerAlarmWrite(hw_timer_t* timer, uint64_t goal, bool again)': ((m, t, goal: number, again: number) => of(m, t).alarm(goal, again !== 0)) as On,
  'void timerAlarmEnable(hw_timer_t* timer)': ((m, t) => of(m, t).on(m)) as On,
  'void timerAlarmDisable(hw_timer_t* timer)': ((m, t) => of(m, t).off(m)) as On,
  'bool timerAlarmEnabled(hw_timer_t* timer)': ((m, t) => Number(of(m, t).armed)) as On,
  'void timerAlarm(hw_timer_t* timer, uint64_t goal, bool again, uint64_t times)': ((m, t, goal: number, again: number) => (of(m, t).alarm(goal, again !== 0), of(m, t).on(m))) as On,
  'void timerStart(hw_timer_t* timer)': ((m, t) => of(m, t).go(m, true)) as On,
  'void timerStop(hw_timer_t* timer)': ((m, t) => of(m, t).go(m, false)) as On,
  'void timerRestart(hw_timer_t* timer)': ((m, t) => of(m, t).write(m, 0)) as On,
  'void timerWrite(hw_timer_t* timer, uint64_t count)': ((m, t, count: number) => of(m, t).write(m, count)) as On,
  'uint64_t timerRead(hw_timer_t* timer)': ((m, t) => of(m, t).read(m)) as On,
  'uint64_t timerReadMicros(hw_timer_t* timer)': ((m, t) => Math.floor(of(m, t).read(m) / of(m, t)['speed'])) as On,
  'uint64_t timerReadMilis(hw_timer_t* timer)': ((m, t) => Math.floor(of(m, t).read(m) / of(m, t)['speed'] / 1000)) as On,
  'void timerEnd(hw_timer_t* timer)': ((m, t) => of(m, t).off(m)) as On,
  // No interrupt and no other task comes in between, whatever the lock is.
  ...Object.fromEntries(['port', 'task'].flatMap((who) => ['', '_ISR', '_SAFE'].flatMap((end) => [[`void ${who}ENTER_CRITICAL${end}(portMUX_TYPE* lock)`, alone], [`void ${who}EXIT_CRITICAL${end}(portMUX_TYPE* lock)`, together]]))),
  ...Object.fromEntries(['port', 'task'].flatMap((who) => [[`void ${who}DISABLE_INTERRUPTS()`, (m: Machine) => void (m.masked = Math.max(1, m.masked))], [`void ${who}ENABLE_INTERRUPTS()`, (m: Machine) => ((m.masked = Math.min(1, m.masked)), together(m))]])),
};
export const TIMER_CLASSES: Record<string, LibClass> = { hw_timer_t: { make: {}, methods: {} } };

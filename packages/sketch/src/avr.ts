import type { PinHand } from '@coff/project';
import { byName, measure, memory, SerialLine, setPace } from './core.ts';
import { namesOf, PLANS, type Plan, type TimerPlan } from './avr-plans.ts';
import { EepromRegisters } from './avr-eeprom.ts';
import { SpiFollower, turned } from './avr-spi.ts';
import { Twi } from './avr-twi.ts';
import { shift, SPI_OBJECT } from './libraries/spi.ts';
import { background, forget } from './libraries/tools-help.ts';
import { theWire } from './libraries/wire.ts';
import type { Functions, Library } from './library.ts';
import { FnRef, Ref, type Machine, type World } from './machine.ts';
import { formatOf } from './uart.ts';

/** What happens inside of the small chips while the program runs, as programs reach it through the registers. */

/** Overflow and the three marks of a timer, as bits. */
const [OVER, A, B, C] = [1, 2, 4, 8];
const MARKS = [A, B, C];
const LETTERS = ['A', 'B', 'C'];

/**
 * What the registers of a timer make of it. `free`: counts to the very end. `clear`: starts again at its top.
 * `fast` and `both`: makes PWM, counting only up or up and down.
 */
interface Shape {
  way: 'free' | 'clear' | 'fast' | 'both';
  top: number;
  /** The mark of output A is the top. */
  own: boolean;
  /** Ticks in a microsecond. */
  speed: number;
  marks: number[];
  /** What each output does at its mark. */
  acts: number[];
}

class Timer {
  readonly plan: TimerPlan;
  /** The largest number it can hold. */
  readonly last: number;
  /** Things that have happened and that nobody has seen to yet. */
  flags = 0;
  shape: Shape = { way: 'free', top: 255, own: false, speed: 0, marks: [], acts: [] };
  private readonly chip: Inside;
  /** Where it stood in its round, and when. */
  private place = 0;
  private since = 0;
  /** Ticks after that moment that have been looked at. */
  private seen = 0;

  constructor(chip: Inside, plan: TimerPlan) {
    this.chip = chip;
    this.plan = plan;
    this.last = plan.kind === 'word' ? 65535 : 255;
  }

  /** Ticks of one round. */
  get round(): number {
    const { way, top } = this.shape;
    return way === 'both' ? Math.max(1, 2 * top) : top + 1;
  }
  /** Ticks to the start of the next round when it stands above its top: then it runs on to the very end. */
  private get late(): number {
    return this.shape.way !== 'both' && this.place > this.shape.top ? this.last + 1 - this.place : 0;
  }
  private get ticks(): number {
    return Math.floor((this.chip.m.time - this.since) * this.shape.speed + 1e-4);
  }
  private at(tick: number): number {
    const { late } = this;
    return tick < late ? this.place + tick : ((late ? tick - late : this.place + tick) % this.round);
  }
  get count(): number {
    const place = this.at(this.ticks);
    return this.shape.way === 'both' && place > this.shape.top ? this.round - place : place;
  }

  /** The places in a round at which something happens. */
  private spots(what: number): number[] {
    const { way, top, marks } = this.shape;
    if (what === OVER) return way === 'clear' && top < this.last ? [] : [0];
    const mark = marks[MARKS.indexOf(what)];
    if (mark === undefined || mark > top) return [];
    return way !== 'both' ? [(mark + 1) % this.round] : mark === 0 || mark === top ? [mark] : [mark, this.round - mark];
  }
  /** The next tick at which this happens. */
  private next(what: number): number {
    const { late, round, seen } = this;
    const least = Math.max(seen + 1, late && what !== OVER ? late + 1 : late);
    const ticks = this.spots(what).map((spot) => {
      const tick = (late || round - this.place) - round + spot;
      return tick < least ? tick + Math.ceil((least - tick) / round) * round : tick;
    });
    // It passes its end on the way when it stood above its top.
    if (what === OVER && this.shape.way === 'clear' && late > seen) ticks.push(late);
    return Math.min(Infinity, ...ticks);
  }
  /** The moment at which one of these happens next. */
  due(what: number): number {
    const { speed } = this.shape;
    if (!speed) return Infinity;
    let tick = Infinity;
    for (const one of [OVER, A, B, C]) if (what & one) tick = Math.min(tick, this.next(one));
    return this.since + tick / speed;
  }

  /** Sees to what has happened until now. */
  update(): void {
    const { ticks } = this;
    if (ticks <= this.seen) return;
    let news = 0;
    for (const what of [OVER, A, B, C]) if (this.next(what) <= ticks) news |= what;
    this.seen = ticks;
    const fresh = news & ~this.flags;
    this.flags |= news;
    if (fresh) this.chip.happened(this, fresh);
  }

  /** Its registers change: what was before counts as it was. */
  change(act: () => void = () => {}): void {
    this.update();
    const { ticks } = this;
    this.place = this.at(ticks);
    this.since = this.shape.speed ? this.since + ticks / this.shape.speed : this.chip.m.time;
    this.seen = 0;
    act();
    this.shape = this.plan.kind === 'small' ? this.small() : this.usual();
    if (this.shape.way === 'both') this.place %= this.round;
    this.show();
  }
  set count(to: number) {
    this.change(() => (this.place = to));
  }

  private get divider(): number {
    const { chip, plan } = this;
    const n = chip.raw(plan.kind === 'small' ? 'TCCR1' : `TCCR${plan.n}B`) & (plan.kind === 'small' ? 15 : 7);
    const steps = plan.steps[n];
    if (steps === undefined) chip.m.world.note(`timer pin ${plan.n}`, `Timer${plan.n} bir pindeki vuruşları saymaya ayarlandı (CS bitleri). Bu burada henüz yok: sayaç duruyor.`, `Timer${plan.n} is set to count pulses on a pin (the bits CS). That is not here yet: the timer stands still.`);
    // While TSM is set, and in a deep sleep, all timers stand still.
    return chip.deep || chip.raw('GTCCR') & 128 || chip.saves(plan.n) ? 0 : (steps ?? 0);
  }

  private usual(): Shape {
    const { chip, plan, last } = this;
    const [a, b] = [chip.raw(`TCCR${plan.n}A`), chip.raw(`TCCR${plan.n}B`)];
    const marks = LETTERS.slice(0, plan.kind === 'word' ? 3 : 2).map((l) => chip.raw(`OCR${plan.n}${l}`));
    const { divider } = this;
    const [mark, wide] = [marks[0]!, chip.raw(`ICR${plan.n}`)];
    const wgm = (a & 3) | ((b >> 1) & (plan.kind === 'word' ? 12 : 4));
    const ways: readonly (readonly [Shape['way'], number, boolean?] | undefined)[] =
      plan.kind === 'word'
        ? [['free', last], ['both', 255], ['both', 511], ['both', 1023], ['clear', mark, true], ['fast', 255], ['fast', 511], ['fast', 1023], ['both', wide], ['both', mark, true], ['both', wide], ['both', mark, true], ['clear', wide], undefined, ['fast', wide], ['fast', mark, true]]
        : [['free', last], ['both', 255], ['clear', mark, true], ['fast', 255], undefined, ['both', mark, true], undefined, ['fast', mark, true]];
    const [way, top, own = false] = ways[wgm] ?? ['free', last];
    return { way, top, own, speed: divider && chip.plan.megahertz / divider, marks, acts: [(a >> 6) & 3, (a >> 4) & 3, (a >> 2) & 3] };
  }

  /** The second timer of an ATtiny85. */
  private small(): Shape {
    const { chip } = this;
    const [a, b] = [chip.raw('TCCR1'), chip.raw('GTCCR')];
    const wave = !!(a & 64 || b & 64);
    // In PWM the first two values both mean the same.
    const act = (bits: number, on: boolean) => (on ? [0, 2, 2, 3][bits]! : wave ? 0 : bits);
    const { divider } = this;
    return { way: wave ? 'fast' : a & 128 ? 'clear' : 'free', top: a & 128 || wave ? chip.raw('OCR1C') : 255, own: false, speed: divider && chip.plan.megahertz / divider, marks: [chip.raw('OCR1A'), chip.raw('OCR1B')], acts: [act((a >> 4) & 3, !!(a & 64)), act((b >> 4) & 3, !!(b & 64))] };
  }

  /** What an output does with its pin. Undefined: the port has it. */
  private hand(i: number): PinHand | undefined {
    const { way, top, own, speed, marks, acts } = this.shape;
    const [act, mark] = [acts[i], marks[i]!];
    if (!act) return undefined;
    const hertz = (speed * 1e6) / this.round;
    if (act === 1 && (way === 'free' || way === 'clear' || (i === 0 && (own || (way === 'fast' && this.plan.kind === 'word' && top > 1023))))) return speed && mark <= top ? { duty: 0.5, hertz: hertz / 2 } : 'low';
    if (act === 1) return undefined;
    if (way === 'free' || way === 'clear') return act === 2 ? 'low' : 'high';
    const part = mark >= top ? 1 : way === 'both' ? mark / top : (mark + 1) / (top + 1);
    const duty = act === 2 ? part : 1 - part;
    if (!speed) return (this.count <= mark) === (act === 2) ? 'high' : 'low';
    return duty <= 0 ? 'low' : duty >= 1 ? 'high' : { duty, hertz };
  }

  /** Gives its pins what they get from it. */
  show(): void {
    const { m, waves } = this.chip;
    const k = memory(m);
    this.plan.outs.forEach((n, i) => {
      if (n === undefined || !m.world.chip.pins.has(n)) return;
      const hand = this.hand(i);
      if (hand === undefined && waves.get(n) !== this) return;
      if (hand === undefined) waves.delete(n);
      else {
        waves.set(n, this);
        const taken = k.taken.get(n);
        if (taken) m.world.note(`timer taken ${n}`, `${taken} kütüphanesi de Timer${this.plan.n} sayacını kullanıyor: gerçek kartta ikisi birbirini bozar.`, `The library ${taken} uses Timer${this.plan.n} as well: on a real board the two disturb each other.`);
      }
      if (k.mode.get(n) === 'out') m.world.drive(n, hand ?? (k.high.get(n) ? 'high' : 'low'));
    });
  }
}

/** An interrupt: whether it is wanted now, and what takes the wish away. */
interface Call {
  name: string;
  ready(): boolean;
  clear(): void;
}
interface Cell {
  get?(): number;
  set?(v: number): void;
}
/** A serial line that the program works by hand. */
interface Wire {
  line: SerialLine;
  /** When the last byte has left. */
  done: number;
  sent: boolean;
  /** The last byte that was read. */
  got: number;
  /** When the next one is complete. What the person types would otherwise come all at once. */
  next: number;
}

/** Why each board started the last time: 8 when the watchdog did it. */
const causes = new WeakMap<World, number>();

class Inside {
  readonly m: Machine;
  readonly plan: Plan;
  /** The chip sleeps so deeply that its timers stand still. */
  deep = false;
  /** Pins that a timer has. */
  readonly waves = new Map<number, Timer>();
  private readonly values = new Map<string, number>();
  private readonly cells = new Map<string, Cell>();
  private readonly timers: Timer[];
  private readonly calls: Call[] = [];
  /** Functions of the program for interrupts, by the name of the interrupt. */
  private readonly own = new Map<string, number>();
  /** Interrupts that came from outside and wait, by their names. */
  private readonly news = new Set<string>();
  private readonly levels = new Map<number, number>();
  private readonly wires = new Map<number, Wire>();
  private readonly spots = new Map<string, Ref>();
  private looks: number | undefined;
  private converter = { due: Infinity, channel: 0, value: 0, warm: false, ready: false };
  private spi = { got: 0, ready: false, from: 0 };
  private follower: SpiFollower | undefined;
  private readonly twi: Twi;
  private readonly eeprom: EepromRegisters;
  /** The watchdog: when it bites, and until when its speed may be set. */
  private dog = { due: Infinity, open: 0, ready: false };

  constructor(m: Machine, plan: Plan) {
    this.m = m;
    this.plan = plan;
    for (const [name, v] of Object.entries(plan.start)) this.values.set(name, v);
    this.timers = plan.timers.map((t) => new Timer(this, t));
    m.code.functions.forEach((f, i) => {
      const name = /^(\w+)_vect$/.exec(f.name)?.[1]?.replace(/^TIM(\d)/, 'TIMER$1');
      if (name) this.own.set(name, i);
    });
    this.twi = new Twi(m, plan.megahertz, (name) => (name === 'TWBR' ? this.read(name) : this.raw(name)), () => this.arrange());
    this.eeprom = new EepromRegisters(m, () => this.arrange());
    this.ports();
    this.clocks();
    this.outside();
    this.measuring();
    this.lines();
    this.rest();
    this.check();
    // The core has started the timers long before setup().
    for (const t of this.timers) t.change();
    for (const [n, v] of memory(m).waves) this.give(n, v);
    memory(m).timers = this;
    m.source = () => this.source();
    m.bell = () => this.arrange();
    this.arrange();
  }

  raw(name: string): number {
    return this.values.get(name) ?? 0;
  }
  read(name: string): number {
    const cell = this.cells.get(name);
    return cell?.get ? cell.get() : this.raw(name);
  }
  write(name: string, v: number): void {
    const cell = this.cells.get(name);
    if (cell?.set) cell.set(v);
    else this.values.set(name, v);
  }
  /** The address of a register: a list of one number that does what the register does. */
  spot(name: string): Ref {
    let ref = this.spots.get(name);
    if (!ref) {
      const at = Object.defineProperty([0], 0, { get: () => this.read(name), set: (v: number) => this.write(name, v) });
      this.spots.set(name, (ref = new Ref(at, 0)));
    }
    return ref;
  }

  private cell(name: string, cell: Cell): void {
    this.cells.set(name, cell);
  }
  /** Something happens besides that the number is kept. */
  private then(name: string, act: () => void): void {
    this.cell(name, { set: (v) => (this.values.set(name, v), act()) });
  }
  /** A number of 16 bits, which has a name for each half as well. */
  private wide(name: string, cell: Required<Cell>): void {
    this.cell(name, cell);
    this.cell(`${name}L`, { get: () => cell.get() & 255, set: (v) => cell.set((cell.get() & 0xff00) | v) });
    this.cell(`${name}H`, { get: () => cell.get() >> 8, set: (v) => cell.set((cell.get() & 255) | (v << 8)) });
  }
  private call(name: string, ready: () => boolean, clear: () => void = () => {}): void {
    this.calls.push({ name, ready, clear });
  }

  // Interrupts

  /** The interrupt that comes next. Those with a low number go first. */
  private source(): FnRef | undefined {
    const next = this.calls.find((c) => c.ready());
    if (!next) return undefined;
    next.clear();
    const fn = this.own.get(next.name);
    if (fn === undefined) return this.m.stop(`${next.name} kesmesi açıldı, ama programda ISR(${next.name}_vect) yok. Gerçek kart bu durumda durmadan baştan başlar.`, `The interrupt ${next.name} is switched on, but the program has no ISR(${next.name}_vect). A real board would start over and over again.`);
    this.arrange();
    return new FnRef(fn);
  }

  /** Says which functions nobody will ever call. */
  private check(): void {
    const { m, calls } = this;
    if (this.own.has('TIMER0_OVF')) m.stop('ISR(TIMER0_OVF_vect) yazılamaz: bu kesmeyi millis() ve delay() kullanıyor. Timer1 ya da Timer2 kullan, ya da ISR(TIMER0_COMPA_vect) yaz.', 'ISR(TIMER0_OVF_vect) cannot be written: millis() and delay() use this interrupt. Take Timer1 or Timer2, or write ISR(TIMER0_COMPA_vect).');
    for (const name of this.own.keys()) if (!calls.some((c) => c.name === name)) m.world.note(`vector ${name}`, `Bu kartın çipinde ${name}_vect adında bir kesme yok ya da burada henüz yok: fonksiyon hiç çağrılmaz.`, `The chip of this board has no interrupt ${name}_vect, or it is not here yet: the function is never called.`);
  }

  /** Sees to everything that is due, and sets the next alarm. */
  arrange(): void {
    const { m, converter, dog, twi } = this;
    for (const t of this.timers) t.update();
    if (converter.due <= m.time) this.measured();
    if (dog.due <= m.time) this.bite();
    if (twi.due <= m.time) twi.finish();
    if (this.calls.some((c) => c.ready())) m.waits = true;
    const wires = [...this.wires].map(([n, w]) => (this.raw(`UCSR${n}B`) & 96 && w.done > m.time ? Math.max(m.time, this.raw(`UCSR${n}B`) & 64 ? w.done : this.room(w)) : Infinity));
    const due = Math.min(converter.due, dog.due, twi.due, this.eeprom.due > m.time ? this.eeprom.due : Infinity, this.spi.from > m.time ? this.spi.from : Infinity, ...wires, ...this.timers.map((t) => t.due((this.mask(t) | this.trigger(t)) & ~t.flags)));
    m.alarm = Math.max(due, m.time + 1e-6);
  }

  // Pins

  private ports(): void {
    const { m } = this;
    const k = memory(m);
    for (const [letter, all] of Object.entries(this.plan.ports)) {
      const pins = Array.from({ length: 8 }, (_, i) => (all[i] !== undefined && m.world.chip.pins.has(all[i]) ? all[i] : undefined));
      const [out, way] = [`PORT${letter}`, `DDR${letter}`];
      /** A number out of one bit for each pin. Lines without a pin keep what was written. */
      const bits = (name: string, of: (n: number) => boolean) => pins.reduce<number>((sum, n, i) => sum | (n === undefined ? this.raw(name) & (1 << i) : of(n) ? 1 << i : 0), 0);
      const put = (v: number) => {
        this.values.set(out, v);
        pins.forEach((n, i) => {
          const on = (v >> i) & 1;
          if (n === undefined || (k.high.get(n) ?? 0) === on) return;
          k.high.set(n, on);
          if (k.mode.get(n) !== 'out') {
            k.mode.set(n, on ? 'up' : 'in');
            m.world.drive(n, on ? 'up' : undefined);
          } else if (!this.waves.has(n)) m.world.drive(n, on ? 'high' : 'low');
        });
      };
      const get = () => bits(out, (n) => !!k.high.get(n));
      this.cell(out, { get, set: put });
      this.cell(way, {
        get: () => bits(way, (n) => k.mode.get(n) === 'out'),
        set: (v) => {
          this.values.set(way, v);
          pins.forEach((n, i) => {
            const on = !!((v >> i) & 1);
            if (n === undefined || (k.mode.get(n) === 'out') === on) return;
            const high = !!k.high.get(n);
            k.mode.set(n, on ? 'out' : high ? 'up' : 'in');
            m.world.drive(n, on ? (high ? 'high' : 'low') : high ? 'up' : undefined);
            if (on) this.renew(n);
          });
        },
      });
      // Writing a 1 here turns the output around.
      this.cell(`PIN${letter}`, { get: () => pins.reduce<number>((sum, n, i) => sum | (n !== undefined && m.world.level(n) ? 1 << i : 0), 0), set: (v) => put(get() ^ v) });
    }
  }

  give(n: number, value: number): boolean {
    const t = this.timers.find((x) => x.plan.outs.includes(n));
    if (!t || t.plan.kind === 'small') return false;
    const letter = LETTERS[t.plan.outs.indexOf(n)]!;
    memory(this.m).mode.set(n, 'out');
    t.change(() => {
      this.values.set(`TCCR${t.plan.n}A`, this.raw(`TCCR${t.plan.n}A`) | (128 >> (2 * LETTERS.indexOf(letter))));
      this.values.set(`OCR${t.plan.n}${letter}`, value);
    });
    this.arrange();
    return true;
  }
  free(n: number): void {
    const t = this.waves.get(n);
    if (!t) return;
    const name = t.plan.kind === 'small' ? (t.plan.outs[0] === n ? 'TCCR1' : 'GTCCR') : `TCCR${t.plan.n}A`;
    const shift = t.plan.kind === 'small' ? 4 : 6 - 2 * t.plan.outs.indexOf(n);
    t.change(() => this.values.set(name, this.raw(name) & ~(3 << shift)));
  }
  renew(n: number): void {
    this.timers.find((t) => t.plan.outs.includes(n) && t.shape.acts[t.plan.outs.indexOf(n)])?.show();
  }

  // Timers

  private flagName(t: Timer, name: 'TIMSK' | 'TIFR'): string {
    return this.plan.timers[0]!.bits[0] === 0 ? `${name}${t.plan.n}` : name;
  }
  /** The interrupts of a timer that are switched on. The core has the overflow of the first one for itself. */
  private mask(t: Timer): number {
    const v = this.raw(this.flagName(t, 'TIMSK'));
    const all = t.plan.bits.reduce((sum, bit, i) => sum | (((v >> bit) & 1) << i), 0);
    return t.plan.n === 0 ? all & ~OVER : all;
  }
  /** Things on a timer that start a measurement. */
  private trigger(t: Timer): number {
    if (!(this.raw('ADCSRA') & 32)) return 0;
    const n = this.raw('ADCSRB') & 7;
    return t.plan.n === 0 ? (n === 3 ? A : n === 4 ? OVER : 0) : t.plan.n === 1 ? (n === 5 ? B : n === 6 ? OVER : 0) : 0;
  }
  happened(t: Timer, what: number): void {
    if (what & this.trigger(t)) this.start();
  }
  /** The chip saves power on this timer. */
  saves(n: number): boolean {
    const bit = { 0: 5, 1: 3, 2: 6 }[n];
    return this.plan.lines[0] === 'USART' && bit !== undefined && !!(this.raw('PRR') & (1 << bit));
  }
  /** millis() counts the overflows of the first timer. */
  private pace(): void {
    const [t, on] = [this.timers[0]!, this.raw(this.flagName(this.timers[0]!, 'TIMSK')) & (1 << this.plan.timers[0]!.bits[0]!)];
    const { way, speed, top } = t.shape;
    setPace(this.m, on && !(way === 'clear' && top < 255) ? (speed / t.round) * ((64 * 256) / this.plan.megahertz) : 0);
  }

  private clocks(): void {
    const changed = (t: Timer, act: () => void) => {
      t.change(act);
      if (t.plan.n === 0) this.pace();
      this.arrange();
    };
    for (const t of this.timers) {
      const { n, kind } = t.plan;
      for (const name of kind === 'small' ? ['TCCR1', 'OCR1A', 'OCR1B', 'OCR1C'] : [`TCCR${n}A`, `TCCR${n}B`]) this.cell(name, { set: (v) => changed(t, () => this.values.set(name, v)) });
      const numbers = kind === 'small' ? [] : kind === 'word' ? [`OCR${n}A`, `OCR${n}B`, `OCR${n}C`, `ICR${n}`] : [`OCR${n}A`, `OCR${n}B`];
      for (const name of numbers) {
        const cell = { get: () => this.raw(name), set: (v: number) => changed(t, () => this.values.set(name, v)) };
        if (kind === 'word') this.wide(name, cell);
        else this.cell(name, cell);
      }
      const count = { get: () => t.count, set: (v: number) => ((t.count = v), this.arrange()) };
      if (kind === 'word') this.wide(`TCNT${n}`, count);
      else this.cell(`TCNT${n}`, count);
    }
    this.then('GTCCR', () => {
      for (const t of this.timers) t.change();
      this.arrange();
    });
    this.then('PRR', () => {
      for (const t of this.timers) t.change();
      this.pace();
      this.arrange();
    });
    for (const name of new Set(this.timers.map((t) => this.flagName(t, 'TIMSK')))) this.then(name, () => (this.pace(), this.arrange()));
    for (const name of new Set(this.timers.map((t) => this.flagName(t, 'TIFR')))) {
      const mine = this.timers.filter((t) => this.flagName(t, 'TIFR') === name);
      this.cell(name, {
        get: () => {
          for (const t of mine) t.update();
          return mine.reduce((sum, t) => t.plan.bits.reduce((all, bit, i) => all | (((t.flags >> i) & 1) << bit), sum), 0);
        },
        // Writing a 1 takes a flag away.
        set: (v) => {
          for (const t of mine) {
            t.update();
            t.plan.bits.forEach((bit, i) => (t.flags &= ~(((v >> bit) & 1) << i)));
          }
          this.arrange();
        },
      });
    }
  }
  private timerCalls(n: number): void {
    const t = this.timers.find((x) => x.plan.n === n);
    if (!t) return;
    for (const [what, name] of [[A, 'COMPA'], [B, 'COMPB'], [C, 'COMPC'], [OVER, 'OVF']] as const) if ((what !== C || t.plan.kind === 'word') && (n || what !== OVER)) this.call(`TIMER${n}_${name}`, () => !!(t.flags & this.mask(t) & what), () => (t.flags &= ~what));
  }

  // From outside

  private outside(): void {
    const { m, plan } = this;
    const tiny = !!plan.timers.find((t) => t.kind === 'small');
    const again = () => this.watch();
    for (const name of tiny ? ['GIMSK', 'PCMSK', 'MCUCR'] : ['EIMSK', 'EICRA', 'EICRB', 'PCICR', 'PCMSK0', 'PCMSK1', 'PCMSK2']) this.then(name, again);
    const wanted = (name: string, bit: number) => !!(this.raw(name) & (1 << bit));
    for (const [n, pin] of Object.entries(plan.outside).map(([k, v]) => [Number(k), v] as const)) {
      const way = () => (this.raw(tiny ? 'MCUCR' : n < 4 ? 'EICRA' : 'EICRB') >> (2 * (n % 4))) & 3;
      const on = () => (tiny ? wanted('GIMSK', 6) : wanted('EIMSK', n));
      this.call(`INT${n}`, () => on() && (this.news.has(`INT${n}`) || (way() === 0 && m.world.level(pin) === 0)), () => this.news.delete(`INT${n}`));
      this.listeners.push({ on, pins: () => [pin], changed: (_, now) => (way() === 1 || (way() === 2 && !now) || (way() === 3 && now)) && this.news.add(`INT${n}`) });
    }
    plan.groups.forEach((pins, g) => {
      const on = () => (tiny ? wanted('GIMSK', 5) : wanted('PCICR', g));
      this.call(`PCINT${g}`, () => on() && this.news.has(`PCINT${g}`), () => this.news.delete(`PCINT${g}`));
      this.listeners.push({ on, pins: () => pins.filter((n, i): n is number => n !== undefined && wanted(tiny ? 'PCMSK' : `PCMSK${g}`, i)), changed: () => this.news.add(`PCINT${g}`) });
    });
    // Writing a 1 takes a flag away.
    const gone = (name: string, list: readonly (readonly [bit: number, call: string])[]) => this.cell(name, { get: () => list.reduce((sum, [bit, call]) => sum | (this.news.has(call) ? 1 << bit : 0), 0), set: (v) => list.forEach(([bit, call]) => (v >> bit) & 1 && this.news.delete(call)) });
    if (tiny) gone('GIFR', [[6, 'INT0'], [5, 'PCINT0']]);
    else {
      gone('EIFR', Object.keys(plan.outside).map((n) => [Number(n), `INT${n}`]));
      gone('PCIFR', plan.groups.map((_, g) => [g, `PCINT${g}`]));
    }
    this.call('WDT', () => this.dog.ready, () => (this.dog.ready = false));
    for (const n of [2, 1, 0]) this.timerCalls(n);
  }
  private readonly listeners: { on: () => boolean; pins: () => number[]; changed: (n: number, now: number) => unknown }[] = [];

  /** Looks at the pins from now on, as long as somebody wants to know about them. */
  private watch(): void {
    const { m, plan } = this;
    const pins = this.listeners.flatMap((l) => (l.on() ? l.pins() : [])).filter((n) => m.world.chip.pins.has(n));
    for (const n of this.levels.keys()) if (!pins.includes(n)) this.levels.delete(n);
    for (const n of pins) if (!this.levels.has(n)) this.levels.set(n, m.world.level(n));
    const hears = Object.keys(plan.lines).some((n) => this.raw(`UCSR${n}B`) & 128);
    const compares = !!(plan.compare && this.raw('ACSR') & 8);
    if (!pins.length && !hears && !compares) {
      forget(m, this.looks);
      this.looks = undefined;
    } else this.looks ??= background(m, () => this.look());
    this.arrange();
  }
  private look(): void {
    const { m, levels } = this;
    for (const l of this.listeners) {
      if (!l.on()) continue;
      for (const n of l.pins()) {
        const now = m.world.level(n);
        if (levels.has(n) && levels.get(n) !== now) l.changed(n, now);
      }
    }
    for (const n of levels.keys()) levels.set(n, m.world.level(n));
    if (this.plan.compare && this.raw('ACSR') & 8) this.compared();
    if (this.calls.some((c) => c.ready())) m.waits = true;
  }

  // Measuring

  private measuring(): void {
    const { m, converter } = this;
    const k = memory(m);
    /** Microseconds of one step of the converter. */
    const step = () => 2 ** Math.max(1, this.raw('ADCSRA') & 7) / this.plan.megahertz;
    this.cell('ADCSRA', {
      get: () => {
        this.arrange();
        return (this.raw('ADCSRA') & 0xaf) | (converter.due < Infinity ? 64 : 0) | (converter.ready ? 16 : 0);
      },
      set: (v) => {
        this.arrange();
        if (v & 16) converter.ready = false;
        this.values.set('ADCSRA', v & 0xaf);
        k.converter = { us: 13 * step(), on: !!(v & 128) };
        if (!(v & 128)) Object.assign(converter, { due: Infinity, warm: false });
        else if (v & 64) this.start();
        this.arrange();
      },
    });
    const value = () => (this.arrange(), converter.value);
    for (const name of ['ADC', 'ADCW']) this.cell(name, { get: () => (this.raw('ADMUX') & 32 ? value() << 6 : value()), set: () => {} });
    this.cell('ADCL', { get: () => this.read('ADC') & 255, set: () => {} });
    this.cell('ADCH', { get: () => this.read('ADC') >> 8, set: () => {} });
    this.call('SPI_STC', () => this.spi.ready && m.time >= this.spi.from && !!(this.raw('SPCR') & 128), () => (this.spi.ready = false));
  }
  /** Begins a measurement, unless one goes on. */
  private start(): void {
    const { converter, m } = this;
    if (converter.due < Infinity || !(this.raw('ADCSRA') & 128)) return;
    const { us } = memory(m).converter ?? { us: 104 };
    // The first one takes longer.
    converter.due = m.time + (converter.warm ? us : (us * 25) / 13);
    converter.warm = true;
    this.pick();
  }
  /** The channel is set from the start of a measurement. */
  private pick(): void {
    const { registers, lines } = this.plan;
    const more = registers.includes('MUX5') && this.raw('ADCSRB') & (lines[0] ? 8 : 32) ? 32 : 0;
    this.converter.channel = (this.raw('ADMUX') & (registers.includes('MUX4') ? 31 : 15)) | more;
  }
  private measured(): void {
    const { converter, m, plan } = this;
    const what = plan.channel(converter.channel);
    const mux = this.raw('ADMUX');
    const against = plan.against[(mux >> 6) | (plan.against.length > 4 ? (mux >> 2) & 4 : 0)];
    const volts = what === 'inside' ? 1.1 : what === 'warmth' ? 0.314 : what === 'ground' ? 0 : what === undefined || !m.world.chip.pins.has(what) ? undefined : m.world.volts(what);
    converter.value = measure(m, volts, against === 'supply' ? undefined : against);
    converter.ready = true;
    const { us } = memory(m).converter ?? { us: 104 };
    // It goes on by itself when nothing else is to start it.
    const free = (this.raw('ADCSRA') & 32) && !(this.raw('ADCSRB') & 7);
    converter.due = free ? converter.due + Math.ceil((m.time - converter.due + 1e-6) / us) * us : Infinity;
    if (free) this.pick();
  }
  private compared(): number {
    const { m, plan } = this;
    const [plus, minus] = plan.compare!;
    const now = Number((this.raw('ACSR') & 64 ? 1.1 : (m.world.volts(plus) ?? 0)) > (m.world.volts(minus) ?? 0));
    const before = this.levels.get(-1) ?? now;
    const way = this.raw('ACSR') & 3;
    if (now !== before && (way === 0 || (way === 2 && !now) || (way === 3 && now))) this.news.add('ANALOG_COMP');
    this.levels.set(-1, now);
    return now;
  }

  // Lines to other chips

  private lines(): void {
    const { m, plan, spi } = this;
    for (const [n, vector] of Object.entries(plan.lines).map(([k, v]) => [Number(k), v] as const)) {
      const w: Wire = { line: new SerialLine(n), done: 0, sent: false, got: 0, next: 0 };
      this.wires.set(n, w);
      const [a, b] = [`UCSR${n}A`, `UCSR${n}B`];
      const open = () => {
        const baud = (plan.megahertz * 1e6) / ((this.raw(a) & 2 ? 8 : 16) * (this.raw(`UBRR${n}`) + 1));
        // UCSRnC has the same bits in the same places as SERIAL_8N1 and its sisters.
        const format = formatOf(this.raw(`UCSR${n}C`));
        if (this.raw(b) & 24 && (w.line.baud !== baud || w.line.format.name !== format.name)) {
          w.line.format = format;
          w.line.begin(m, baud);
        }
        this.watch();
      };
      const each = () => (w.line.format.bits * 1e6) / (w.line.baud || 9600);
      const came = () => {
        if (!(this.raw(b) & 16)) return false;
        const some = w.line.inbox(m).length > 0;
        if (!some) w.next = 0;
        else if (!n && !w.next) w.next = m.time + each();
        return some && m.time >= w.next;
      };
      // The program may have started the line with Serial.begin().
      const line = () => (this.raw(b) & 24 ? w.line : (byName(m, SerialLine, (s) => s.baud > 0 && s['number'] === n) ?? w.line));
      // What Serial.begin() writes into UBRRnH, UBRRnL and U2Xn (HardwareSerial.cpp).
      const pair = () => {
        const { baud } = line();
        if (this.raw(b) & 24 || !baud) return undefined;
        const step = Math.floor((Math.floor((plan.megahertz * 1e6) / 4 / baud) - 1) / 2);
        const fast = step <= 4095 && !(baud === 57600 && plan.megahertz === 16);
        return { fast, step: fast ? step : Math.floor((Math.floor((plan.megahertz * 1e6) / 8 / baud) - 1) / 2) };
      };
      const room = () => m.time >= this.room(w);
      this.values.set(`UCSR${n}C`, 6);
      this.then(`UCSR${n}C`, open);
      this.cell(a, {
        // The core takes the double speed whenever it can.
        get: () => (this.raw(a) & 2 || pair()?.fast ? 2 : 0) | (came() ? 128 : 0) | (w.sent && m.time >= w.done ? 64 : 0) | (room() ? 32 : 0),
        set: (v) => {
          if (v & 64) w.sent = false;
          this.values.set(a, v & 2);
          open();
        },
      });
      this.then(b, open);
      this.wide(`UBRR${n}`, { get: () => this.raw(`UBRR${n}`) || (pair()?.step ?? 0), set: (v) => (this.values.set(`UBRR${n}`, v & 4095), open()) });
      this.cell(`UDR${n}`, {
        get: () => {
          if (w.next) w.next += each();
          return (w.got = line().inbox(m).shift() ?? w.got);
        },
        set: (v) => {
          const { baud, format } = line();
          if (!baud || (this.raw(b) & 24) === 16) return m.world.note(`tx off ${n}`, `Bayt gönderilmiyor: önce UCSR${n}B içinde TXEN${n} biti 1 yapılmalı.`, `The byte is not sent: the bit TXEN${n} in UCSR${n}B has to be 1 first.`);
          // A byte that comes while the last one still waits is lost.
          if (!room()) return m.world.note(`udr full ${n}`, `Bayt kayboldu: öncekiler gitmeden UDR${n} yazıldı. Önce while (!(UCSR${n}A & _BV(UDRE${n}))); ile bekle.`, `A byte is lost: UDR${n} was written before the last ones had left. Wait first with while (!(UCSR${n}A & _BV(UDRE${n})));`);
          w.done = Math.max(w.done, m.time) + (format.bits * 1e6) / baud;
          w.sent = true;
          line().write(m, String.fromCharCode(v & 255));
          this.arrange();
        },
      });
      this.call(`${vector}_RX`, () => !!(this.raw(b) & 128) && came());
      this.call(`${vector}_UDRE`, () => !!(this.raw(b) & 32) && room());
      this.call(`${vector}_TX`, () => !!(this.raw(b) & 64) && w.sent && m.time >= w.done, () => (w.sent = false));
      if (n === 0) this.late();
    }
    if (!plan.lines[0]) this.late();

    if (!plan.registers.includes('SPCR')) return;
    const { twi } = this;
    // The library Wire works with the same registers, so the program can read there what it did, and make it faster with TWBR.
    const wire = () => theWire(m).of(m);
    const hertz = plan.megahertz * 1e6;
    const slow = () => 4 ** (this.raw('TWSR') & 3);
    const paced = () => void (wire().begun && (wire().hertz = hertz / (16 + 2 * this.raw('TWBR') * slow())));
    this.cell('TWBR', { get: () => (wire().begun ? Math.floor((hertz / wire().hertz - 16) / 2 / slow() + 1e-6) : this.raw('TWBR')), set: (v) => (this.values.set('TWBR', v), paced()) });
    this.cell('TWCR', { get: () => (this.arrange(), twi.TWCR || (wire().begun ? 0x45 : 0)), set: (v) => (this.arrange(), (twi.TWCR = v), this.arrange()) });
    this.cell('TWDR', { get: () => twi.data, set: (v) => (twi.data = v) });
    // The state is read together with the two bits for the speed, which are the only ones that a program can write.
    this.cell('TWSR', { get: () => (this.arrange(), twi.status | (this.raw('TWSR') & 3)), set: (v) => (this.values.set('TWSR', v & 3), paced()) });
    this.then('TWAR', () => twi.sit());
    this.then('SPCR', () => {
      const { lines } = m.world.chip;
      const how = this.raw('SPCR');
      if ((how & 0x50) === 0x40) this.follower ??= new SpiFollower(m, lines, spi, () => this.arrange());
      else {
        this.follower?.leave();
        this.follower = undefined;
      }
      if (this.follower) Object.assign(this.follower, { low: !!(how & 32), mode: (how >> 2) & 3 });
      this.arrange();
    });
    // The library may have begun before the program looked at a register.
    for (const [name, v] of Object.entries(SPI_OBJECT.registers(m))) this.values.set(name, v);
    this.cell('SPSR', { get: () => (this.raw('SPSR') & 1) | (spi.ready ? 128 : 0), set: (v) => this.values.set('SPSR', v & 1) });
    this.cell('SPDR', {
      get: () => ((spi.ready = false), spi.got),
      set: (v) => {
        const [how, { lines }] = [this.raw('SPCR'), m.world.chip];
        if (!(how & 64)) return;
        // The other board gives the clock, so this byte waits for its next one.
        if (!(how & 16)) return this.follower?.put(v);
        const k = memory(m);
        if ([lines.sck!, lines.mosi!].some((n) => k.mode.get(n) !== 'out')) return m.world.note('spi pins', 'SPI için SCK ve MOSI pinleri çıkış yapılmalı (DDRB).', 'For SPI the pins SCK and MOSI have to be outputs (DDRB).');
        // As an input that is 0 the pin SS makes this chip a listener again: the bit MSTR goes away.
        if (lines.ss !== undefined && k.mode.get(lines.ss) !== 'out' && m.world.bus.wired(lines.ss) && m.world.level(lines.ss) === 0) {
          this.write('SPCR', how & ~16);
          return m.world.note('spi master', `SPI durdu: SS pini (${lines.ss}) giriş ve 0, bu yüzden çip artık ana kart değil. Onu çıkış yap: pinMode(${lines.ss}, OUTPUT);`, `SPI stopped: the pin SS (${lines.ss}) is an input and 0, so the chip is no longer the master. Make it an output: pinMode(${lines.ss}, OUTPUT);`);
        }
        const steps = [4, 16, 64, 128][how & 3]! / (this.raw('SPSR') & 1 ? 2 : 1);
        spi.got = shift(m, { clock: lines.sck!, out: lines.mosi, in: lines.miso, mode: (how >> 2) & 3 }, [how & 32 ? turned(v) : v], (plan.megahertz * 1e6) / steps)[0]!;
        if (how & 32) spi.got = turned(spi.got);
        spi.ready = true;
        this.arrange();
      },
    });
  }
  /** Interrupts with the higher numbers. */
  private late(): void {
    this.call('ADC', () => this.converter.ready && !!(this.raw('ADCSRA') & 8), () => (this.converter.ready = false));
    this.call(this.plan.registers.includes('WDTCSR') ? 'EE_READY' : 'EE_RDY', () => this.eeprom.ready);
    if (this.plan.compare) this.call('ANALOG_COMP', () => this.news.has('ANALOG_COMP') && !!(this.raw('ACSR') & 8), () => this.news.delete('ANALOG_COMP'));
    // The program itself takes this flag away, in the function for the interrupt.
    if (this.plan.registers.includes('TWCR')) this.call('TWI', () => this.twi.wants);
    for (const n of [3, 4, 5]) this.timerCalls(n);
  }
  /** When the next byte may be written: one leaves while another one waits. */
  private room(w: Wire): number {
    return w.done - (w.line.baud ? (w.line.format.bits * 1e6) / w.line.baud : 0);
  }

  // Everything else

  private rest(): void {
    const { m, plan, dog } = this;
    this.cell('SREG', { get: () => this.raw('SREG') | (m.masked ? 0 : 128), set: (v) => (this.values.set('SREG', v & 127), (m.masked = v & 128 ? 0 : 1)) });
    const { EEAR, EEDR, EECR } = this.eeprom;
    this.wide('EEAR', EEAR);
    this.cell('EEDR', EEDR);
    this.cell('EECR', EECR);
    this.values.set('MCUSR', causes.get(m.world) ?? 1);
    causes.delete(m.world);
    if (plan.compare) this.cell('ACSR', { get: () => (this.raw('ACSR') & 0xcf) | (this.compared() ? 32 : 0) | (this.news.has('ANALOG_COMP') ? 16 : 0), set: (v) => (v & 16 && this.news.delete('ANALOG_COMP'), this.values.set('ACSR', v), this.levels.delete(-1), this.watch()) });
    this.then('CLKPR', () => {
      if (this.raw('CLKPR') & 15) m.world.note('clkpr', 'Program çipin saatini yavaşlatıyor (CLKPR). Burada saat hep aynı hızda kalır; gerçek kartta delay() ve Serial de yavaşlar.', 'The program slows the clock of the chip down (CLKPR). It keeps its speed here; on a real board delay() and Serial slow down as well.');
    });
    const name = plan.registers.includes('WDTCSR') ? 'WDTCSR' : 'WDTCR';
    this.cell(name, {
      get: () => (this.raw(name) & 0x6f) | (dog.ready ? 128 : 0),
      set: (v) => {
        const before = this.raw(name);
        // Its speed only changes shortly after WDCE and WDE were written together.
        const open = m.time <= dog.open;
        if ((v & 24) === 24) dog.open = m.time + 12;
        else if (!open && ((v ^ before) & 39 || (before & 8 && !(v & 8)))) {
          m.world.note('wdt locked', `${name} değişmedi: çip bunu yanlışlıkla olmasın diye kilitler. Hemen önce ${name} = _BV(WDCE) | _BV(WDE); yaz.`, `${name} did not change: the chip locks it, so that it does not happen by mistake. Write ${name} = _BV(WDCE) | _BV(WDE); right before it.`);
          v = (v & ~39) | (before & 47);
        }
        if (v & 128) dog.ready = false;
        this.values.set(name, v & 0x6f);
        this.pat();
      },
    });
  }

  /** Microseconds until the watchdog bites. */
  private get patience(): number {
    const v = this.read(this.plan.registers.includes('WDTCSR') ? 'WDTCSR' : 'WDTCR');
    return v & 0x48 ? 16_000 * 2 ** Math.min(9, (v & 7) | ((v >> 2) & 8)) : Infinity;
  }
  /** Somebody looked after the watchdog: it waits from the beginning. */
  pat(): void {
    this.dog.due = this.m.time + this.patience;
    this.arrange();
  }
  private bite(): void {
    const { m, dog } = this;
    const name = this.plan.registers.includes('WDTCSR') ? 'WDTCSR' : 'WDTCR';
    const v = this.raw(name);
    if (v & 64) {
      dog.ready = true;
      // With both bits set, the next time is the end.
      if (v & 8) this.values.set(name, v & ~64);
      dog.due += this.patience;
      return;
    }
    dog.due = Infinity;
    causes.set(m.world, 8);
    m.world.restart('watchdog', 'Bekçi (watchdog) kartı yeniden başlattı: wdt_reset(); zamanında çalışmadı.', 'The watchdog started the board again: wdt_reset(); did not come in time.');
  }

  /** `wdt_enable`: a number from 0 to 9, or nothing to let it rest. */
  guard(speed: number | undefined): void {
    this.values.set(this.plan.registers.includes('WDTCSR') ? 'WDTCSR' : 'WDTCR', speed === undefined ? 0 : 8 | (speed & 7) | ((speed & 8) << 2));
    this.pat();
  }

  /** Where the bits for sleeping lie: the one that allows it, and the lowest of those that say how deeply. */
  private get beds(): { name: string; on: number; way: number; ways: number } {
    return this.plan.registers.includes('SMCR') ? { name: 'SMCR', on: 1, way: 1, ways: 7 } : { name: 'MCUCR', on: 32, way: 3, ways: 3 };
  }
  /** How deeply it may sleep, and whether it may at all. */
  bed(mode: number | undefined, on?: boolean): void {
    const b = this.beds;
    let v = this.raw(b.name);
    if (mode !== undefined) v = (v & ~(b.ways << b.way)) | ((mode & b.ways) << b.way);
    if (on !== undefined) v = on ? v | b.on : v & ~b.on;
    this.values.set(b.name, v);
  }
  /** `sleep_cpu`: sleeps as the registers say. */
  nap(): void {
    const b = this.beds;
    const v = this.raw(b.name);
    if (!(v & b.on)) return this.m.world.note('sleep off', 'Kart uyumadı: önce sleep_enable(); yazılmalı.', 'The board did not go to sleep: sleep_enable(); has to come first.');
    this.sleep(((v >> b.way) & b.ways) > 1);
  }

  /** Stops the program until an interrupt comes, or until this many microseconds are over. */
  sleep(deep: boolean, us = Infinity): void {
    const { m } = this;
    const { served } = m;
    const until = m.time + us;
    if (m.masked && us === Infinity) m.world.note('sleep masked', 'Kart kesmeler kapalıyken (cli) uyudu: onu hiçbir şey uyandıramaz. Uyumadan önce sei(); yaz.', 'The board went to sleep while interrupts were off (cli): nothing can wake it up. Write sei(); before it sleeps.');
    this.rate(deep);
    m.world.nap = deep ? 'light' : 'idle';
    // In a light sleep the timer behind millis() wakes it up all the time.
    const tick = deep || us < Infinity || !(this.raw(this.flagName(this.timers[0]!, 'TIMSK')) & (1 << this.plan.timers[0]!.bits[0]!)) ? Infinity : this.timers[0]!.due(OVER);
    m.wait = {
      until: Math.min(until, tick),
      test: () => {
        if (m.served === served && m.time < Math.min(until, tick)) return undefined;
        this.rate(false);
        m.world.nap = undefined;
        return 0;
      },
    };
  }
  private rate(deep: boolean): void {
    if (this.deep === deep) return;
    // The timers have to be asked how far they are before they stop.
    for (const t of this.timers) t.update();
    this.deep = deep;
    for (const t of this.timers) t.change();
    this.pace();
    this.arrange();
  }
}

const insides = new WeakMap<Machine, Inside>();
/** The inside of the chip of a board. Undefined on boards with another kind of chip. */
export function inside(m: Machine): Inside | undefined {
  let one = insides.get(m);
  const plan = PLANS[m.world.chip.model];
  if (!one && plan) insides.set(m, (one = new Inside(m, plan)));
  return one;
}

/** The same, but only if the program has already come near it. */
export const started = (m: Machine): Inside | undefined => insides.get(m);

/** A program with functions for interrupts needs the chip from the first moment on, even if it never touches a register. */
export function wakeUp(m: Machine): void {
  if (!m.code.functions.some((f) => /_vect$/.test(f.name))) return;
  m.alarm = 0;
  m.bell = () => void inside(m);
}

const at = (m: Machine, name: string): Ref | 0 => inside(m)?.spot(name) ?? 0;

/** Which port, bit and mask belong to a pin, for libraries and programs that work with any pin. */
const place = (plan: Plan, n: number): [letter: string, bit: number] | undefined => {
  for (const [letter, pins] of Object.entries(plan.ports)) if (pins.includes(n)) return [letter, pins.indexOf(n)];
  return undefined;
};
const group = (plan: Plan, n: number): [group: number, bit: number] | undefined => {
  const g = plan.groups.findIndex((pins) => pins.includes(n));
  return g < 0 ? undefined : [g, plan.groups[g]!.indexOf(n)];
};

/** Words that a program for the small chips may ask for with #ifdef. A register stands for itself, so that messages keep its name. */
export function macrosOf(model: string): Record<string, string> {
  const plan = PLANS[model];
  if (!plan) return {};
  return {
    ...Object.fromEntries(Object.keys(namesOf(plan).types).map((name) => [name, name])),
    F_CPU: `${plan.megahertz * 1e6}UL`,
    '_SFR_BYTE(r)': '(r)',
    '_SFR_WORD(r)': '(r)',
    'bit_is_set(r, n)': '((r) & (1 << (n)))',
    'bit_is_clear(r, n)': '(!((r) & (1 << (n))))',
    'loop_until_bit_is_set(r, n)': 'do { } while (!((r) & (1 << (n))))',
    'loop_until_bit_is_clear(r, n)': 'do { } while ((r) & (1 << (n)))',
    'SIGNAL(v)': 'void v()',
    'EMPTY_INTERRUPT(v)': 'void v() { }',
    // What stands behind it runs once, with the interrupts off, and they come back as they were.
    'ATOMIC_BLOCK(how)': 'for (uint8_t sreg_ = SREG, once_ = (cli(), 1); once_; once_ = 0, SREG = (how) ? sreg_ : 128)',
    ...('TWSR' in namesOf(plan).types && { TW_STATUS: '(TWSR & 0xF8)' }),
    ATOMIC_RESTORESTATE: '1',
    ATOMIC_FORCEON: '0',
  };
}

/** Registers of the small chips that are not here yet, and what does the same. */
export const ELSEWHERE: Record<string, { tr: string; en: string }> = Object.fromEntries([
  ['TWAMR', { tr: '"TWAMR" yazmacı burada henüz yok: kart yalnız TWAR içindeki adreste cevap verir.', en: 'The register "TWAMR" is not here yet: the board only answers at the address in TWAR.' }],
  ...['USIDR', 'USISR', 'USICR', 'USIBR', 'TCCR4A', 'TCCR4B', 'TCCR4C', 'TCCR4D', 'TCCR4E', 'TC4H', 'OCR4A', 'OCR4B', 'OCR4C', 'OCR4D', 'TIMSK4', 'TCNT4'].map((name) => [name, { tr: `"${name}" yazmacı burada henüz yok. Program gerçek kartta çalışır.`, en: `The register "${name}" is not here yet. The program works on a real board.` }]),
]);
/** What to say about registers on a board with another chip. */
export function strangers(): Record<string, { tr: string; en: string }> {
  return Object.fromEntries(Object.keys(namesOf(PLANS['atmega328p']!).types).map((name) => [name, { tr: `"${name}" Uno, Nano ve Mega'nın çipindeki bir yazmaç. Bu kartın çipi başka: pinler için digitalWrite, zamanlama için millis() kullan.`, en: `"${name}" is a register of the chip on the Uno, Nano and Mega. This board has another chip: use digitalWrite for pins and millis() for timing.` }]));
}

/** What the core of the small chips brings on top of the usual functions. */
export function coreOf(model: string): Library[] {
  const plan = PLANS[model];
  if (!plan) return [];
  const { types, bits } = namesOf(plan);
  const tiny = model === 'attiny85';
  const mhz = plan.megahertz;
  const functions: Functions = {
    'uint8_t digitalPinToPort(uint8_t pin)': (_m: Machine, n: number) => (place(plan, n)?.[0].charCodeAt(0) ?? 64) - 64,
    'uint8_t digitalPinToBitMask(uint8_t pin)': (_m: Machine, n: number) => (place(plan, n) ? 1 << place(plan, n)![1] : 0),
    'uint8_t* portOutputRegister(uint8_t port)': (m: Machine, port: number) => at(m, `PORT${String.fromCharCode(64 + port)}`),
    'uint8_t* portInputRegister(uint8_t port)': (m: Machine, port: number) => at(m, `PIN${String.fromCharCode(64 + port)}`),
    'uint8_t* portModeRegister(uint8_t port)': (m: Machine, port: number) => at(m, `DDR${String.fromCharCode(64 + port)}`),
    'uint8_t* digitalPinToPCICR(uint8_t pin)': (m: Machine, n: number) => (group(plan, n) ? at(m, tiny ? 'GIMSK' : 'PCICR') : 0),
    'uint8_t digitalPinToPCICRbit(uint8_t pin)': (_m: Machine, n: number) => (tiny ? 5 : (group(plan, n)?.[0] ?? 0)),
    'uint8_t* digitalPinToPCMSK(uint8_t pin)': (m: Machine, n: number) => (group(plan, n) ? at(m, tiny ? 'PCMSK' : `PCMSK${group(plan, n)![0]}`) : 0),
    'uint8_t digitalPinToPCMSKbit(uint8_t pin)': (_m: Machine, n: number) => group(plan, n)?.[1] ?? 0,
    'unsigned long clockCyclesPerMicrosecond()': () => Math.floor(mhz),
    'unsigned long clockCyclesToMicroseconds(unsigned long cycles)': (_m: Machine, n: number) => Math.floor(n / mhz),
    'unsigned long microsecondsToClockCycles(unsigned long us)': (_m: Machine, n: number) => Math.floor(n * mhz),
    // The first thing that the main function of the core does (wiring.c). A program with its own main has to do it.
    'void init()': (m: Machine) => {
      const chip = started(m);
      if (chip) for (const [name, v] of Object.entries(plan.start)) chip.write(name, v);
      m.masked = 0;
    },
    'void coff_bare_()': (m: Machine) => {
      const chip = inside(m)!;
      for (const name of Object.keys(plan.start)) chip.write(name, 0);
      m.masked = 1;
      m.bare = true;
    },
    // What comes after main (exit in avr-libc): no interrupts, and nothing more for ever.
    'void coff_over_()': (m: Machine) => {
      m.masked = 1;
      m.wait = { until: Infinity };
    },
  };
  return [
    {
      functions,
      constants: { ...bits, NOT_A_PORT: 0, NOT_ON_TIMER: 0, ...(model === 'atmega2560' && { INTERNAL1V1: 2, INTERNAL2V56: 3 }) },
      registers: {
        types,
        read: (m: Machine, name: string) => inside(m)!.read(name),
        write: (m: Machine, v: number, name: string) => inside(m)!.write(name, v),
        at,
      },
    },
  ];
}

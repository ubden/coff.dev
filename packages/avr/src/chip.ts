import { Adc } from './adc.ts';
import { addresses, type ChipPlan, type Register } from './chips.ts';
import { Cpu } from './cpu.ts';
import { Eeprom } from './eeprom.ts';
import { Flash } from './flash.ts';
import type { Outside } from './outside.ts';
import { Flag, type Part } from './part.ts';
import { Pins } from './pins.ts';
import { SpiPort } from './spi.ts';
import { System } from './system.ts';
import { FastTimer, TinyTimer } from './timer-fast.ts';
import { Timer } from './timer.ts';
import { Twi } from './twi.ts';
import { Usart } from './usart.ts';
import { Usi } from './usi.ts';

/** How deeply the chip sleeps. `quiet`: only the converter goes on, so that nothing disturbs it. `deep`: the clock stands still. */
export type Nap = 'idle' | 'quiet' | 'deep';
/** What started the chip, as the bits of MCUSR say it. */
export type Cause = 'power' | 'button' | 'watchdog';

export interface ChipOptions {
  /** Times a second that the clock of the board ticks. */
  hertz: number;
  outside: Outside;
  /** What stays when the power is gone. The chip writes into it. */
  eeprom?: Uint8Array;
  /** Called after the program has changed its own memory or the EEPROM. */
  kept?: (what: 'eeprom' | 'flash') => void;
  /** Where it starts after a reset, in words: not 0 when there is a boot loader. */
  start?: number;
  /** Microseconds between the power and the first instruction. */
  wait?: number;
}

/** A whole chip: the core and everything around it, each part of it in a file of its own. */
export class Chip {
  readonly plan: ChipPlan;
  readonly cpu: Cpu;
  readonly outside: Outside;
  readonly options: ChipOptions;
  /** Cycles in a second now. CLKPR divides the clock of the board. */
  hertz: number;
  /** Microseconds of a cycle. */
  private period: number;
  /** Microsecond at which the cycles would have begun if the clock had always been like this. */
  private zero = 0;
  readonly parts: Part[] = [];
  readonly flags: (Flag | undefined)[] = [];
  private readonly named: Map<string, number>;
  /** The flags that stand in one register. */
  private readonly shown = new Map<number, { bit: number; flag: Flag }[]>();
  private readonly views = new Map<number, () => number>();
  private readonly bits = new Map<string, { at: number; bit: number }>();
  /** The cycle at which the part that works now wanted to. */
  private acting = -1;
  nap: Nap | undefined;
  /** The first word of the interrupt table: 0, or the beginning of the boot section. */
  table = 0;
  /** Times it was started, and why the last time. */
  starts = 0;
  cause: Cause = 'power';

  readonly pins: Pins;
  readonly system: System;
  readonly eeprom: Eeprom;
  readonly flash: Flash;
  readonly timers: Timer[];
  readonly fast: FastTimer | undefined;
  readonly tiny: TinyTimer | undefined;
  readonly usarts: Usart[];
  readonly adc: Adc;
  readonly spi: SpiPort | undefined;
  readonly twi: Twi | undefined;
  readonly usi: Usi | undefined;

  constructor(plan: ChipPlan, options: ChipOptions) {
    this.plan = plan;
    this.options = options;
    this.outside = options.outside;
    this.hertz = options.hertz;
    this.period = 1e6 / options.hertz;
    this.cpu = new Cpu(plan);
    this.named = addresses(plan);
    for (const { name, at, bits } of plan.registers) bits.forEach((b, i) => b !== '-' && name !== 'SREG' && this.bits.set(b, { at, bit: 7 - i }));
    const { cpu } = this;
    cpu.note = (key, tr, en) => this.outside.note(key, tr, en);
    cpu.happen = () => this.happen();
    this.pins = new Pins(this);
    this.system = new System(this);
    this.eeprom = new Eeprom(this);
    this.flash = new Flash(this);
    this.timers = [0, 1, 2, 3, 4, 5].filter((n) => this.has(`TCCR${n}A`) && this.has(`OCR${n}AL`, `OCR${n}A`) && !(n === 4 && this.has('TC4H'))).map((n) => new Timer(this, n));
    this.fast = this.has('TC4H') ? new FastTimer(this) : undefined;
    this.tiny = this.has('TCCR1') ? new TinyTimer(this) : undefined;
    this.usarts = [0, 1, 2, 3].filter((n) => this.has(`UDR${n}`)).map((n) => new Usart(this, n));
    this.adc = new Adc(this);
    this.spi = this.has('SPDR') ? new SpiPort(this) : undefined;
    this.twi = this.has('TWCR') ? new Twi(this) : undefined;
    this.usi = this.has('USICR') ? new Usi(this) : undefined;
    this.zero = options.wait ?? 0;
    this.reset('power');
  }

  /** Whether the chip has one of these registers. */
  has(...names: string[]): boolean {
    return names.some((n) => this.named.has(n));
  }
  /** The address of a register. */
  at(name: string): number {
    const at = this.named.get(name);
    if (at === undefined) throw new Error(`${this.plan.id} has no ${name}`);
    return at;
  }
  /** The register and the place of a bit. */
  bit(name: string): { at: number; bit: number } | undefined {
    return this.bits.get(name);
  }
  /** Whether a bit is set, as it was written last. False when the chip has none of this name. */
  is(name: string): boolean {
    const b = this.bits.get(name);
    return !!b && !!((this.cpu.data[b.at]! >> b.bit) & 1);
  }
  register(at: number): Register | undefined {
    return this.plan.registers.find((r) => r.at === at);
  }
  /** Who hears about it when a program writes or reads a register. */
  on(name: string, write: ((v: number) => void) | undefined, read?: () => number): void {
    const at = this.at(name);
    if (write) this.cpu.writes[at] = write;
    if (read) this.cpu.reads[at] = read;
  }

  /** What a register holds, for a window that only looks. Needed where reading it would do something. */
  view(name: string, look: () => number): void {
    this.views.set(this.at(name), look);
  }

  /** A flag with its bit in a register such as TIFR0 and the one in TIMSK0 that lets it interrupt. */
  flag(bit: string, mask: string, vector: string): Flag {
    const flag = this.source(vector);
    const [f, m] = [this.bits.get(bit), this.bits.get(mask)];
    if (!f || !m) throw new Error(`${bit} ${mask}`);
    const { cpu } = this;
    const shown = this.shown.get(f.at) ?? [];
    shown.push({ bit: 1 << f.bit, flag });
    if (!this.shown.has(f.at)) {
      this.shown.set(f.at, shown);
      // All of them come up to now together, so that a program that waits for one of them runs fast.
      cpu.reads[f.at] = () => {
        let v = 0;
        let last: (() => void) | undefined;
        for (let i = 0; i < shown.length; i++) {
          const s = shown[i]!;
          if (s.flag.sync !== last) (last = s.flag.sync)?.();
          if (s.flag.up) v |= s.bit;
        }
        return v;
      };
      cpu.writes[f.at] = (v) => {
        for (const s of shown) {
          if (!(v & cpu.mask & s.bit)) continue;
          s.flag.sync?.();
          s.flag.clear();
        }
      };
    }
    const write = cpu.writes[m.at];
    cpu.writes[m.at] = (v, at) => {
      if (write) write(v, at);
      else cpu.data[at] = v;
      flag.sync?.();
      flag.allow(!!(v & (1 << m.bit)));
    };
    return flag;
  }
  /** A flag that its owner shows in a register himself. */
  source(vector: string, once = true): Flag {
    const n = this.plan.names.indexOf(vector);
    const flag = new Flag(this.cpu, n, once);
    if (n > 0) this.flags[n] = flag;
    return flag;
  }

  /** The cycle that counts now: the one at which a part wanted to do something, or that of the program. */
  get cycle(): number {
    return this.acting >= 0 ? this.acting : this.cpu.cycles;
  }
  /** Microseconds since the power came on. */
  get now(): number {
    return this.zero + this.cycle * this.period;
  }
  micros(cycle: number): number {
    return this.zero + cycle * this.period;
  }
  cycleAt(time: number): number {
    return Math.ceil((time - this.zero) / this.period - 1e-6);
  }
  /** The clock goes slower or faster from now on. */
  pace(divisor: number): void {
    const { now } = this;
    this.hertz = this.options.hertz / divisor;
    this.period = 1e6 / this.hertz;
    this.zero = now - this.cycle * this.period;
    this.pins.forget();
    this.think();
  }

  /** Finds out what is due next. Whoever changes its `due` or `at` calls this. */
  think(): void {
    let next = Infinity;
    const deep = this.nap === 'quiet' || this.nap === 'deep';
    for (const p of this.parts) {
      if (!deep && p.due < next) next = p.due;
      if (p.at !== undefined && p.at < Infinity) next = Math.min(next, this.cycleAt(p.at));
    }
    this.cpu.event = next;
    if (next < this.cpu.limit) this.cpu.limit = next;
  }
  /** Lets everything that is due do its work, in the right order. */
  private happen(): void {
    if (this.acting >= 0) return;
    const { cycles } = this.cpu;
    for (let i = 0; i < 10_000; i++) {
      let first: Part | undefined;
      let when = Infinity;
      for (const p of this.parts) {
        const at = Math.min(p.due, p.at !== undefined && p.at < Infinity ? this.cycleAt(p.at) : Infinity);
        if (at < when) [first, when] = [p, at];
      }
      if (!first || when > cycles) break;
      this.acting = when;
      try {
        first.act();
      } finally {
        this.acting = -1;
      }
    }
    this.think();
  }

  /** The chip starts from the beginning. Its RAM keeps what was in it. */
  reset(cause: Cause): void {
    const { cpu, plan } = this;
    this.cause = cause;
    this.starts++;
    this.nap = undefined;
    cpu.data.fill(0, 32, plan.ram[0]);
    cpu.sp = cpu.deepest = plan.ram[1];
    cpu.sreg = 0;
    cpu.pc = this.options.start ?? 0;
    cpu.shield = cpu.trapped = false;
    for (const f of this.flags) f?.reset();
    if (this.hertz !== this.options.hertz) this.pace(1);
    // Fuses let the clock settle first.
    if (cause !== 'power') this.zero += 65_000;
    for (const p of this.parts) p.reset();
    this.think();
    cpu.limit = 0;
  }

  /** The program sleeps from now on. */
  sleep(nap: Nap): void {
    this.nap = nap;
    for (const p of this.parts) (p as Part & { nap?(nap: Nap): void }).nap?.(nap);
    this.think();
    this.cpu.limit = 0;
  }
  private wake(): void {
    const { cpu } = this;
    // The crystal has to swing again, which takes 16384 cycles; the PLL of the small chip needs 1024.
    if (this.nap === 'deep' && !this.system.ready) this.zero += (this.plan.large ? 16384 : 1024) * this.period;
    this.nap = undefined;
    this.pins.forget();
    cpu.cycles += cpu.shape.wide ? 5 : 4;
    for (const p of this.parts) (p as Part & { nap?(nap: undefined): void }).nap?.(undefined);
    this.think();
  }

  /** Goes on until this microsecond, at most for so many milliseconds of computing. Stops in front of a stop. */
  run(until: number, work = Infinity): void {
    const { cpu } = this;
    const stop = work === Infinity ? Infinity : performance.now() + work;
    this.pins.look();
    this.hear();
    while (!cpu.trapped) {
      const end = this.cycleAt(until);
      if (cpu.cycles >= end) return;
      if (cpu.event <= cpu.cycles) this.happen();
      this.turn(Math.min(end, cpu.cycles + 200_000));
      if (stop !== Infinity && performance.now() > stop) return;
    }
  }
  /** Something may have come from outside since the last time. */
  private hear(): void {
    for (const u of this.usarts) u.hear();
  }
  private turn(end: number): void {
    const { cpu } = this;
    if (this.nap) {
      if (cpu.waiting && cpu.sreg & 128) this.wake();
      else {
        const next = Math.max(cpu.cycles, Math.min(end, cpu.event));
        if (this.nap === 'idle') cpu.cycles = next;
        // The clock stands still, and only the time goes on.
        else this.zero += (next - cpu.cycles) * this.period;
        if (this.nap !== 'idle') this.think();
        return;
      }
    }
    if (cpu.shield) {
      cpu.shield = false;
      cpu.limit = cpu.cycles + 1;
    } else if (cpu.waiting && cpu.sreg & 128) {
      this.flags[cpu.enter(this.table)]?.taken();
      return;
    } else cpu.limit = Math.min(end, cpu.event);
    cpu.loop();
  }

  /** Does one instruction, or goes into an interrupt. */
  step(): void {
    const { cpu } = this;
    cpu.trapped = false;
    this.pins.look();
    if (cpu.event <= cpu.cycles) this.happen();
    if (this.nap) {
      // Asleep nothing is done: on to the next moment at which something happens.
      const before = this.now;
      this.turn(cpu.event < Infinity ? cpu.event : cpu.cycles + this.hertz / 100);
      if (this.now > before || !this.nap) return;
    }
    if (!cpu.shield && cpu.waiting && cpu.sreg & 128) return void this.flags[cpu.enter(this.table)]?.taken();
    cpu.shield = false;
    cpu.one();
    cpu.trapped = false;
    if (cpu.event <= cpu.cycles) this.happen();
  }

  /** What stands in a register or in the RAM, without doing what reading it would do to the chip. */
  glance(at: number): number {
    const { cpu } = this;
    const view = this.views.get(at);
    if (view) return view() & 255;
    const pin = this.pins.glance(at);
    if (pin !== undefined) return pin;
    if (at < 32 || (at >= this.plan.ram[0] && at <= this.plan.ram[1])) return cpu.data[at]!;
    return at > this.plan.ram[1] ? 0 : cpu.peek(at);
  }
  /** The program uses something that is not built here. */
  missing(name: string, tr: string, en: string): void {
    this.outside.note(`missing ${name}`, tr, en);
  }
}

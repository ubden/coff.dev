import type { Chip } from './chip.ts';
import { pinOf } from './chips.ts';
import { Counter, type Channel } from './counter.ts';
import { Wave } from './wave.ts';

/** Times a second that the fast clock behind the PLL ticks. */
const FAST = 64e6;
/** Microseconds until the PLL holds its speed. */
const LOCK = 100;

/** The PLL: a clock that is faster than the one of the chip. */
export class Pll {
  private since = Infinity;
  constructor(chip: Chip, changed: () => void) {
    const at = chip.at('PLLCSR');
    const on = chip.bit('PLLE')!.bit;
    chip.on('PLLCSR', (v) => {
      if (!(v & (1 << on))) this.since = Infinity;
      else if (this.since === Infinity) this.since = chip.now;
      chip.cpu.data[at] = v & ~1;
      changed();
    }, () => chip.cpu.data[at]! | Number(chip.now >= this.since + LOCK));
  }
  get on(): boolean {
    return this.since < Infinity;
  }
  reset(): void {
    this.since = Infinity;
  }
}

/** What the two fast timers have in common: an end that is always in a register of its own, pairs of outputs that never are 1 at the same time, and a clock that may come from the PLL. */
abstract class FastCounter extends Counter {
  /** The register C: the end. */
  protected end = 0;
  protected readonly pll: Pll;
  protected free = false;

  constructor(chip: Chip) {
    super(chip);
    this.pll = new Pll(chip, () => this.setup());
  }
  protected get top(): number {
    return this.free ? this.most : this.end;
  }
  protected channel(name: string, flag: string, mask: string, vector: string, pin: string): Channel {
    const { chip } = this;
    const { pins } = chip.plan;
    const c: Channel = { name, value: 0, next: 0, how: 0, pwm: false, clean: !chip.plan.large, flag: chip.flag(flag, mask, vector), waves: [new Wave(chip, pinOf(pins[pin]!), false), new Wave(chip, pinOf(pins[`N${pin}`]!), true)] };
    this.channels.push(c);
    return c;
  }
  override reset(): void {
    super.reset();
    this.pll.reset();
    this.end = this.most;
    if (this.chip.has('PLLFRQ')) this.chip.cpu.data[this.chip.at('PLLFRQ')] = 4;
  }
  /** What a channel does from now on. In a pair the first setting means both outputs, one the opposite of the other. */
  protected manage(c: Channel, how: number, pwm: boolean, lags: readonly [number, number]): void {
    const pair = pwm && how === 1;
    c.pwm = pwm;
    c.how = pair ? 2 : how;
    if (!pwm) c.value = c.next;
    const [one, two] = c.waves as [Wave, Wave];
    one.lead(how > 0);
    two.lead(pair);
    one.lag = pair ? lags[0] : 0;
    two.lag = pair ? lags[1] : 0;
  }
  protected abstract setup(): void;
}

/** Timer 1 of the small chip. */
export class TinyTimer extends FastCounter {
  constructor(chip: Chip) {
    super(chip);
    const { cpu } = chip;
    this.over = chip.flag('TOV1', 'TOIE1', 'TIMER1_OVF');
    for (const n of ['A', 'B']) {
      const c = this.channel(n, `OCF1${n}`, `OCIE1${n}`, `TIMER1_COMP${n}`, `OC1${n}`);
      chip.on(`OCR1${n}`, (v) => this.compare(c, v), () => c.next);
    }
    this.hook();
    chip.on('OCR1C', (v) => {
      this.come();
      this.end = v;
      this.again();
      this.plan();
    }, () => this.end);
    chip.on('TCNT1', (v) => this.jump(v), () => (this.come(), this.count));
    for (const name of ['TCCR1', 'DT1A', 'DT1B', 'DTPS1', 'PRR']) this.hears(name);
    const at = chip.at('GTCCR');
    const before = cpu.writes[at]!;
    cpu.writes[at] = (v) => {
      this.come();
      before(v, at);
      if (v & 2) this.restart();
      this.setup();
      for (const [bit, i] of [[4, 0], [8, 1]] as const) if (v & bit) this.force(this.channels[i]!);
    };
  }
  private hears(name: string): void {
    const { cpu } = this.chip;
    const at = this.chip.at(name);
    const before = cpu.writes[at];
    cpu.writes[at] = (v) => {
      this.come();
      if (before) before(v, at);
      else cpu.data[at] = v;
      this.setup();
    };
  }
  protected setup(): void {
    const { chip } = this;
    const { data } = chip.cpu;
    this.come();
    const control = data[chip.at('TCCR1')]!;
    const general = data[chip.at('GTCCR')]!;
    const fast = chip.is('PCKE') && this.pll.on;
    const tick = (fast ? chip.hertz / (chip.is('LSM') ? FAST / 2 : FAST) : 1) * (chip.is('PRTIM1') ? 0 : 1);
    const step = control & 15;
    const pwm = [!!(control & 64), !!(general & 64)];
    this.free = !(control & 128) && !pwm.some((x) => x);
    this.tells = pwm.some((x) => x) ? 'top' : 'most';
    this.takes = pwm.some((x) => x) ? 'zero' : 'now';
    const dead = tick * 2 ** (data[chip.at('DTPS1')]! & 3);
    for (const [i, how] of [(control >> 4) & 3, (general >> 4) & 3].entries()) {
      const lag = data[chip.at(i ? 'DT1B' : 'DT1A')]!;
      this.manage(this.channels[i]!, how, pwm[i]!, [(lag >> 4) * dead, (lag & 15) * dead]);
    }
    this.speed(step ? tick * 2 ** (step - 1) : 0);
    this.plan();
  }
}

/** Timer 4 of the ATmega32U4, with 10 bits and three pairs of outputs. */
export class FastTimer extends FastCounter {
  /** The two highest bits of all its registers go through TC4H. */
  private high = 0;
  constructor(chip: Chip) {
    super(chip);
    const { cpu } = chip;
    this.most = 1023;
    this.over = chip.flag('TOV4', 'TOIE4', 'TIMER4_OVF');
    chip.source('TIMER4_FPF');
    for (const n of ['A', 'B', 'D']) {
      const c = this.channel(n, `OCF4${n}`, `OCIE4${n}`, `TIMER4_COMP${n}`, `OC4${n}`);
      chip.on(`OCR4${n}`, (v) => this.compare(c, this.put10(v)), () => this.get10(c.next));
    }
    this.hook();
    chip.on('OCR4C', (v) => {
      this.come();
      this.end = this.put10(v);
      this.again();
      this.plan();
    }, () => this.get10(this.end));
    chip.on('TCNT4', (v) => this.jump(this.put10(v)), () => (this.come(), this.get10(this.count)));
    chip.on('TC4H', (v) => (this.high = v & 7), () => this.high);
    const copy = { from: chip.at('TCCR4A'), to: chip.at('TCCR4C') };
    for (const name of ['TCCR4A', 'TCCR4B', 'TCCR4C', 'TCCR4D', 'TCCR4E', 'DT4', 'PLLFRQ']) {
      const at = chip.at(name);
      cpu.writes[at] = (v) => {
        this.come();
        cpu.data[at] = name === 'TCCR4B' ? v & ~64 : name === 'TCCR4A' ? v & ~12 : name === 'TCCR4C' ? v & ~2 : v;
        // The settings of A and B stand in both registers.
        if (name === 'TCCR4A') cpu.data[copy.to] = (cpu.data[copy.to]! & 15) | (v & 0xf0);
        if (name === 'TCCR4C') cpu.data[copy.from] = (cpu.data[copy.from]! & 15) | (v & 0xf0);
        if (name === 'TCCR4B' && v & 64) this.restart();
        if ((name === 'TCCR4D' && v & 0xfa) || (name === 'TCCR4E' && v & 0x40)) chip.missing('TCCR4D', 'Program Timer4\'ün hata koruması, PWM6 ya da ENHC4 özelliğini açıyor. Bunlar burada yapılmadı, zamanlayıcı onlarsız çalışır.', 'The program uses the fault protection, PWM6 or ENHC4 of timer 4. These are not built here, the timer runs without them.');
        this.setup();
        if (name === 'TCCR4A') for (const [bit, i] of [[8, 0], [4, 1]] as const) if (v & bit) this.force(this.channels[i]!);
        if (name === 'TCCR4C' && v & 2) this.force(this.channels[2]!);
      };
    }
  }
  private put10(v: number): number {
    return ((this.high & 3) << 8) | v;
  }
  private get10(v: number): number {
    this.high = v >> 8;
    return v & 255;
  }
  protected setup(): void {
    const { chip } = this;
    const { data } = chip.cpu;
    this.come();
    const [a, b, c, d] = ['A', 'B', 'C', 'D'].map((r) => data[chip.at(`TCCR4${r}`)]!) as [number, number, number, number];
    const pwm = [!!(a & 2), !!(a & 1), !!(c & 1)];
    const any = pwm.some((x) => x);
    this.both = any && !!(d & 1);
    if (!this.both) this.down = false;
    this.tells = this.both ? 'zero' : 'top';
    this.takes = any ? 'zero' : 'now';
    // PLLFRQ: whether the timer gets the fast clock, and how much of it.
    const frequency = data[chip.at('PLLFRQ')]!;
    const share = [0, 1, 1.5, 2][(frequency >> 4) & 3]!;
    const vco = [0, 0, 0, 40, 48, 56, 0, 72, 80, 88, 96][frequency & 15] ?? 0;
    const fast = share && vco && this.pll.on ? (vco * 1e6) / share : 0;
    const tick = fast ? chip.hertz / fast : 1;
    const step = b & 15;
    const dead = tick * 2 ** ((b >> 4) & 3);
    const lag = data[chip.at('DT4')]!;
    for (const [i, how] of [a >> 6, (a >> 4) & 3, (c >> 2) & 3].entries()) this.manage(this.channels[i]!, how, pwm[i]!, [(lag >> 4) * dead, (lag & 15) * dead]);
    this.speed(step && !chip.is('PRTIM4') ? tick * 2 ** (step - 1) : 0);
    this.plan();
  }
}

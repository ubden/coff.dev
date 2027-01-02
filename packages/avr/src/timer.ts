import type { Chip } from './chip.ts';
import { pinOf } from './chips.ts';
import { Counter, type Channel } from './counter.ts';
import type { Flag } from './part.ts';
import { Wave } from './wave.ts';

/** How a timer counts. `both`: up and down again. `takes`: when a new value to compare with counts. */
interface Mode {
  both?: boolean;
  pwm?: boolean;
  top: number | 'A' | 'I';
  takes: 'now' | 'zero' | 'top';
}
const FULL: Mode = { top: Infinity, takes: 'now' };
/** The bits WGM of the timers 0 and 2. */
const SMALL: readonly Mode[] = [FULL, { top: 255, both: true, pwm: true, takes: 'top' }, { top: 'A', takes: 'now' }, { top: 255, pwm: true, takes: 'zero' }, FULL, { top: 'A', both: true, pwm: true, takes: 'top' }, FULL, { top: 'A', pwm: true, takes: 'zero' }];
/** The same for those with 16 bits. */
const WIDE: readonly Mode[] = [
  FULL, ...[255, 511, 1023].map((top): Mode => ({ top, both: true, pwm: true, takes: 'top' })), { top: 'A', takes: 'now' }, ...[255, 511, 1023].map((top): Mode => ({ top, pwm: true, takes: 'zero' })),
  { top: 'I', both: true, pwm: true, takes: 'zero' }, { top: 'A', both: true, pwm: true, takes: 'zero' }, { top: 'I', both: true, pwm: true, takes: 'top' }, { top: 'A', both: true, pwm: true, takes: 'top' },
  { top: 'I', takes: 'now' }, FULL, { top: 'I', pwm: true, takes: 'zero' }, { top: 'A', pwm: true, takes: 'zero' },
];
/** What the bits CS divide the clock by. 0: it stands still, -1 and -2: a pin counts, when it falls or rises. */
const DIVIDE = [0, 1, 8, 64, 256, 1024, -1, -2];
/** Timer 2 has more steps and no pin. */
const DIVIDE2 = [0, 1, 8, 32, 64, 128, 256, 1024];

/** The timers 0 to 5 as all these chips have them: 0 and 2 with 8 bits, the others with 16. */
export class Timer extends Counter {
  readonly n: number;
  private readonly wide: boolean;
  readonly caught: Flag | undefined;
  private mode = FULL;
  /** High bytes go through a place that all registers of a timer share. */
  private temp = 0;
  /** ICR: the time of an edge, or the end of the counter. */
  private input = 0;
  private readonly capture: ((on: boolean) => void) | undefined;
  private readonly outer: ((on: boolean) => void) | undefined;
  /** The program asked for the time of an edge. */
  private looked = false;

  constructor(chip: Chip, n: number) {
    super(chip);
    this.n = n;
    const { plan, cpu } = chip;
    this.wide = chip.has(`OCR${n}AL`);
    this.most = this.wide ? 65535 : 255;
    const vector = (what: string) => `TIMER${n}_${what}`;
    this.over = chip.flag(`TOV${n}`, `TOIE${n}`, vector('OVF'));
    for (const c of ['A', 'B', 'C']) {
      const name = `OCR${n}${c}`;
      if (!chip.has(name, `${name}L`)) continue;
      const pin = plan.pins[`OC${n}${c}`];
      const channel: Channel = { name: c, value: 0, next: 0, how: 0, pwm: false, flag: chip.flag(`OCF${n}${c}`, `OCIE${n}${c}`, vector(`COMP${c}`)), waves: pin ? [new Wave(chip, pinOf(pin))] : [] };
      this.channels.push(channel);
      this.pair(name, (v) => this.compare(channel, v), () => channel.next, false);
    }
    this.pair(`TCNT${n}`, (v) => this.jump(v), () => (this.come(), this.count), true);
    if (this.wide) {
      const flag = (this.caught = chip.flag(`ICF${n}`, `ICIE${n}`, vector('CAPT')));
      this.pair(`ICR${n}`, (v) => this.limit(v), () => ((this.looked = true), this.hearing(), this.input), true, () => this.input);
      const pin = plan.pins[`ICP${n}`];
      if (pin) this.capture = chip.pins.watcher(pinOf(pin), (high) => high === chip.is(`ICES${n}`) && this.catch());
      flag.sync = this.upToDate;
      const mask = chip.bit(`ICIE${n}`)!.at;
      const before = cpu.writes[mask]!;
      cpu.writes[mask] = (v, at) => (before(v, at), this.hearing());
    }
    this.hook();
    const clock = plan.pins[`T${n}`];
    if (clock) this.outer = chip.pins.watcher(pinOf(clock), (high) => high === (this.divisor === -2) && this.tick());
    for (const r of ['A', 'B']) {
      const at = chip.at(`TCCR${n}${r}`);
      cpu.writes[at] = (v) => {
        this.come();
        // The bits that force a comparison read as 0.
        cpu.data[at] = r === 'B' && !this.wide ? v & 0x3f : v;
        this.setup();
        if (r === 'B' && !this.wide) this.forces(v);
      };
    }
    if (this.wide) chip.on(`TCCR${n}C`, (v) => (this.come(), this.forces(v)));
    if (n === 0) this.shared();
    if (chip.has('ASSR') && n === 2)
      chip.on('ASSR', (v) => {
        this.come();
        cpu.data[chip.at('ASSR')] = v & 0x60;
        if (v & 0x20) chip.missing('AS2', 'Program Timer2 için 32 kHz kristal istiyor (ASSR içinde AS2). Arduino kartlarında o pinlerde 16 MHz kristal var, bu yüzden Timer2 durur. AS2 bitini 0 bırak.', 'The program wants a 32 kHz crystal for timer 2 (AS2 in ASSR). Arduino boards have the 16 MHz crystal at those pins, so timer 2 stands still. Leave the bit AS2 at 0.');
        this.clock();
      });
  }

  /** A register with one byte, or with two that go together. `shared`: reading it goes through the common place too. */
  private pair(name: string, write: (v: number) => void, read: () => number, shared: boolean, look = read): void {
    const { chip } = this;
    if (!this.wide) return chip.on(name, write, read);
    chip.view(`${name}H`, () => look() >> 8);
    chip.view(`${name}L`, look);
    chip.on(`${name}H`, (v) => (this.temp = v), () => (shared ? this.temp : read() >> 8));
    chip.on(`${name}L`, (v) => write((this.temp << 8) | v), () => {
      const v = read();
      if (shared) this.temp = v >> 8;
      return v & 255;
    });
  }
  /** GTCCR: starts the dividers again, or holds them. */
  private shared(): void {
    const { chip } = this;
    if (!chip.has('GTCCR')) return;
    const at = chip.at('GTCCR');
    // The small chip keeps settings of its timer 1 here as well.
    const keep = chip.has('TCCR1') ? 0x70 : 0;
    chip.cpu.writes[at] = (v) => {
      for (const t of chip.timers) t.come();
      chip.cpu.data[at] = (v & keep) | (v & 128 ? v & 0x83 : 0);
      for (const t of chip.timers) {
        if (v & (t.n === 2 ? 2 : 1)) t.restart();
        t.clock();
      }
    };
  }

  override reset(): void {
    super.reset();
    Object.assign(this, { mode: FULL, temp: 0, input: 0, looked: false });
    this.capture?.(false);
    this.outer?.(false);
  }

  private setup(): void {
    const { chip, n, channels } = this;
    const bit = (name: string) => Number(chip.is(name));
    const wgm = bit(`WGM${n}0`) | (bit(`WGM${n}1`) << 1) | (bit(`WGM${n}2`) << 2) | (this.wide ? bit(`WGM${n}3`) << 3 : 0);
    const mode = (this.wide ? WIDE : SMALL)[wgm]!;
    const fresh = mode !== this.mode;
    this.mode = mode;
    this.both = !!mode.both;
    this.takes = mode.takes;
    this.tells = mode.both ? 'zero' : mode.pwm ? 'top' : 'most';
    this.turned = mode.top === 'I' ? this.caught : undefined;
    if (!mode.both) this.down = false;
    for (const c of channels) {
      const how = (bit(`COM${n}${c.name}1`) << 1) | bit(`COM${n}${c.name}0`);
      if (!fresh && how === c.how) continue;
      c.how = how;
      // With PWM the first setting only turns the output of A around, and only where the end can be chosen.
      const turns = how === 1 && !!mode.pwm;
      c.pwm = !!mode.pwm && !turns;
      if (mode.takes === 'now') c.value = c.next;
      if (turns && !(c.name === 'A' && (mode.top === 'A' || (mode.top === 'I' && !mode.both)))) c.how = 0;
      for (const w of c.waves) {
        w.lead(c.how > 0);
        if (fresh) w.again();
      }
    }
    this.clock();
    this.hearing();
  }
  /** The clock of the counter may be another one now. */
  clock(): void {
    const { chip, n } = this;
    const cs = (Number(chip.is(`CS${n}2`)) << 2) | (Number(chip.is(`CS${n}1`)) << 1) | Number(chip.is(`CS${n}0`));
    const held = chip.is('TSM') && chip.is(n === 2 ? 'PSRASY' : chip.bit('PSRSYNC') ? 'PSRSYNC' : 'PSR0');
    const divisor = chip.is(`PRTIM${n}`) || (n === 2 && chip.is('AS2')) || held ? 0 : (n === 2 ? DIVIDE2 : DIVIDE)[cs]!;
    this.speed(divisor);
    this.outer?.(divisor < 0);
    this.plan();
  }
  protected get top(): number {
    const { top } = this.mode;
    return top === 'A' ? this.channels[0]!.value : top === 'I' ? this.input : Math.min(top, this.most);
  }
  private limit(v: number): void {
    this.come();
    if (v === this.input) return;
    this.input = v;
    if (this.mode.top === 'I') this.again();
    this.plan();
  }
  private forces(v: number): void {
    for (const [i, c] of this.channels.entries()) if (v & (128 >> i)) this.force(c);
    this.plan();
  }

  private hearing(): void {
    const { chip, n, caught } = this;
    this.capture?.(this.mode.top !== 'I' && (this.looked || !!caught?.on || !!caught?.heard || chip.is(`ICES${n}`) || chip.is(`ICNC${n}`)));
  }
  /** An edge came: the counter goes into ICR. Also the comparator can do this. */
  catch(): void {
    if (this.mode.top === 'I') return;
    this.come();
    this.input = this.count;
    this.caught?.raise();
  }
}

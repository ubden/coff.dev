import type { Chip } from './chip.ts';
import { pinOf, type Channel } from './chips.ts';
import type { Flag, Part } from './part.ts';

/** Volts of the reference inside the chip. */
const INSIDE = 1.1;
/** Volts of the sensor for the temperature at 25 degrees. */
const WARMTH: Readonly<Record<string, number>> = { atmega328p: 0.314, atmega32u4: 0.314, attiny85: 0.322 };
const DIVIDE = [2, 2, 4, 8, 16, 32, 64, 128];

/** Measures volts: the converter with its 10 bits. Each measurement takes 13 steps of a clock of its own, the first one 25. */
export class Adc implements Part {
  due = Infinity;
  at = Infinity;
  readonly comparator: Comparator;
  private readonly chip: Chip;
  private readonly flag: Flag;
  private control = 0;
  private busy = false;
  /** It has just been switched on. */
  private first = true;
  /** The cycle from which on its clock counts. */
  private from = 0;
  /** Cycles until the result is there, once the volts are taken. */
  private rest = 0;
  private volts = -1;
  private result = 0;
  /** What the program reads. Between the low and the high byte it does not change. */
  private shown = 0;
  private locked = false;
  private channel: Channel | undefined;
  private heard: Flag | undefined;

  constructor(chip: Chip) {
    this.chip = chip;
    this.flag = chip.source('ADC');
    this.comparator = new Comparator(chip, this);
    chip.on('ADCSRA', (v) => this.write(v), () => (this.control & 0x27) | (this.control & 128) | (this.busy ? 64 : 0) | (this.flag.up ? 16 : 0) | (this.flag.on ? 8 : 0));
    const b = chip.at('ADCSRB');
    chip.cpu.writes[b] = (v) => {
      chip.cpu.data[b] = v;
      this.triggers();
      this.comparator.plan();
    };
    const mux = chip.at('ADMUX');
    chip.cpu.writes[mux] = (v) => {
      chip.cpu.data[mux] = v;
      this.comparator.plan();
    };
    chip.view('ADCL', () => this.value);
    chip.view('ADCH', () => this.value >> 8);
    chip.on('ADCL', () => {}, () => {
      this.locked = true;
      return this.value & 255;
    });
    chip.on('ADCH', () => {}, () => {
      const v = this.value >> 8;
      this.locked = false;
      this.shown = this.result;
      return v;
    });
    chip.parts.push(this);
  }
  reset(): void {
    if (this.heard) this.heard.heard = undefined;
    Object.assign(this, { due: Infinity, at: Infinity, control: 0, busy: false, first: true, from: 0, rest: 0, volts: -1, result: 0, shown: 0, locked: false, heard: undefined });
  }
  get on(): boolean {
    return !!(this.control & 128);
  }
  /** Ten bits, at the left end when the program wants them there. */
  private get value(): number {
    return this.chip.is('ADLAR') ? (this.shown << 6) & 0xffff : this.shown;
  }
  private get step(): number {
    return DIVIDE[this.control & 7]!;
  }

  private write(v: number): void {
    const { chip } = this;
    const before = this.control;
    // Changing a single bit of this register writes all of it, so a flag that is up goes down then too.
    if (v & 16) this.flag.clear();
    this.control = v & 0xa7;
    this.flag.allow(!!(v & 8));
    if (!(v & 128)) {
      this.busy = false;
      this.first = true;
      this.due = this.at = Infinity;
    } else if (!(before & 128)) this.from = chip.cycle;
    this.triggers();
    this.comparator.plan();
    if (v & 64 && this.on && !this.busy) this.start();
    chip.think();
  }
  /** Who starts a measurement when the program lets others do that. */
  private triggers(): void {
    const { chip } = this;
    const { data } = chip.cpu;
    if (this.heard) this.heard.heard = undefined;
    this.heard = undefined;
    if (!(this.control & 32) || !this.on) return;
    const n = data[chip.at('ADCSRB')]! & (chip.fast ? 15 : 7);
    const [t0, t1] = chip.timers as [Chip['timers'][number], Chip['timers'][number] | undefined];
    const interrupt = (name: string) => chip.flags[chip.plan.names.indexOf(name)];
    const list = chip.tiny ? [undefined, this.comparator.flag, interrupt('INT0'), t0.channels[0]!.flag, t0.over, t0.channels[1]!.flag, interrupt('PCINT0')] : [undefined, this.comparator.flag, interrupt('INT0'), t0.channels[0]!.flag, t0.over, t1?.channels[1]!.flag, t1?.over, t1?.caught, chip.fast?.over, ...(chip.fast?.channels.map((c) => c.flag) ?? [])];
    const flag = list[n];
    if (!flag) return;
    this.heard = flag;
    flag.heard = () => {
      if (this.busy || !this.on) return;
      this.from = chip.cycle;
      this.start(0.5);
    };
    flag.told?.();
  }

  private start(more = 0): void {
    const { chip, step } = this;
    const { data } = chip.cpu;
    const mux = data[chip.at('ADMUX')]!;
    const many = chip.plan.channels.length;
    this.channel = chip.plan.channels[(mux & (chip.plan.large && many > 16 ? 31 : 15)) | (chip.is('MUX5') ? 32 : 0)];
    this.busy = true;
    const begin = this.from + Math.ceil((chip.cycle - this.from) / step) * step;
    const [take, all] = this.first ? [13.5, 25] : [1.5 + more, 13 + more];
    this.first = false;
    this.volts = -1;
    this.rest = (all - take) * step;
    this.wait(begin - chip.cycle + take * step);
  }
  private wait(cycles: number): void {
    const { chip } = this;
    // While the chip sleeps its clock goes on, but not the one of the program.
    if (chip.nap === 'quiet') this.at = chip.now + (cycles * 1e6) / chip.hertz;
    else this.due = chip.cycle + cycles;
    chip.think();
  }
  nap(nap: string | undefined): void {
    const { chip } = this;
    if (nap === 'quiet' && this.on) {
      if (!this.busy) this.start();
      else {
        this.at = chip.micros(this.due);
        this.due = Infinity;
      }
    } else if (this.at < Infinity) {
      this.due = chip.cycleAt(this.at);
      this.at = Infinity;
    }
  }

  act(): void {
    this.due = this.at = Infinity;
    if (this.volts < 0) {
      this.volts = 0;
      this.result = this.measure();
      return this.wait(this.rest);
    }
    this.volts = -1;
    this.busy = false;
    if (!this.locked) this.shown = this.result;
    this.flag.raise();
    // Running free, the next one begins at once.
    const { chip } = this;
    if (this.control & 32 && this.on && !(chip.cpu.data[chip.at('ADCSRB')]! & (chip.fast ? 15 : 7))) this.start();
  }

  /** Volts of something on the list of channels. */
  potential(what: Channel | undefined): number {
    const { chip } = this;
    if (what === undefined || what === 'ground') return 0;
    if (what === 'inside') return INSIDE;
    if (what === 'warmth') return WARMTH[chip.plan.id] ?? 0;
    return typeof what === 'string' ? chip.pins.volts(pinOf(what)) : 0;
  }
  private measure(): number {
    const { chip, channel } = this;
    const { plan, outside } = chip;
    const select = (Number(chip.is('REFS2')) << 2) | (Number(chip.is('REFS1')) << 1) | Number(chip.is('REFS0'));
    let against = plan.references[select];
    if (against === undefined) chip.missing('REFS', `Program REFS bitlerine bu çipte olmayan bir ayar yazdı (${select}). Ölçüm besleme gerilimine göre yapılıyor.`, `The program set the bits REFS to something this chip does not have (${select}). It measures against the supply instead.`);
    if (against === 'pin') {
      const volts = outside.reference();
      if (volts === undefined) {
        outside.note('aref', 'Ölçüm AREF pinine göre yapılıyor, ama o pin boşta: sonuç rastgele çıkar. Besleme gerilimine göre ölçmek için ADMUX içinde REFS0 bitini 1 yap.', 'The program measures against the pin AREF, but nothing is connected there: the result is random. To measure against the supply set the bit REFS0 in ADMUX.');
        return Math.floor(1024 * (0.9 + 0.1 * outside.chance()));
      }
      against = volts;
    }
    const full = typeof against === 'number' ? against : outside.supply();
    if (Array.isArray(channel) || (typeof channel === 'object' && channel)) {
      const [plus, minus, gain] = channel as readonly [string, string, number];
      const volts = (this.potential(plus) - this.potential(minus)) * (chip.is('IPR') ? -1 : 1);
      // The small chip counts from 0 up unless the program asks for a sign.
      if (chip.tiny && !chip.is('BIN')) return Math.max(0, Math.min(1023, Math.floor((volts * gain * 1024) / full)));
      return Math.max(-512, Math.min(511, Math.floor((volts * gain * 512) / full))) & 1023;
    }
    if (channel === undefined) chip.missing('MUX', 'Program ADMUX ile bu çipte olmayan bir kanal seçti: sonuç 0 çıkar.', 'The program chose a channel with ADMUX that this chip does not have: the result is 0.');
    return Math.max(0, Math.min(1023, Math.floor((this.potential(channel) * 1024) / full + 1e-6)));
  }
}

/** Compares two voltages. */
export class Comparator implements Part {
  due = Infinity;
  at = Infinity;
  readonly flag: Flag;
  private readonly chip: Chip;
  private readonly adc: Adc;
  private control = 0;
  private was = false;

  constructor(chip: Chip, adc: Adc) {
    this.chip = chip;
    this.adc = adc;
    this.flag = chip.source(chip.plan.names.includes('ANA_COMP') ? 'ANA_COMP' : 'ANALOG_COMP');
    this.flag.told = () => this.plan();
    chip.on('ACSR', (v) => {
      if (v & 16) this.flag.clear();
      this.control = v & 0xc7;
      this.flag.allow(!!(v & 8));
      this.was = this.now();
      this.plan();
    }, () => this.control | (this.now() ? 32 : 0) | (this.flag.up ? 16 : 0) | (this.flag.on ? 8 : 0));
    chip.pins.stirs = () => {
      if (!this.wanted) return;
      this.at = chip.now;
      chip.think();
    };
    chip.parts.push(this);
  }
  reset(): void {
    this.control = 0;
    this.at = Infinity;
    this.was = false;
  }
  private now(): boolean {
    const { chip, adc } = this;
    if (this.control & 128) return false;
    const { pins, channels } = chip.plan;
    const plus = this.control & 64 ? 'inside' : pins['AIN0'];
    const n = (chip.cpu.data[chip.at('ADMUX')]! & (chip.plan.large ? 7 : 3)) | (chip.is('MUX5') ? 32 : 0);
    const minus = chip.is('ACME') && !adc.on ? channels[n] : (pins['AIN1'] ?? 'ground');
    return adc.potential(plus) > adc.potential(minus);
  }
  /** Somebody waits for it, so it has to be looked at again and again. */
  private get wanted(): boolean {
    return !(this.control & 128) && (this.flag.on || !!this.flag.heard || !!(this.control & 4 && !this.chip.tiny));
  }
  plan(): void {
    this.at = this.wanted ? Math.max(this.chip.now, this.chip.pins.still) : Infinity;
    this.chip.think();
  }
  act(): void {
    const now = this.now();
    if (now !== this.was) {
      this.was = now;
      const how = this.control & 3;
      if (how === 0 || now === (how === 3)) this.flag.raise();
      // Its output can also be the edge that timer 1 waits for.
      if (this.control & 4 && now === this.chip.is('ICES1')) this.chip.timers.find((t) => t.n === 1)?.catch();
    }
    this.plan();
  }
}

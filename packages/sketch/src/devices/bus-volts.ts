import { BusChip, twice } from './bus-chip.ts';
import type { Glow, Port } from './device.ts';

/** Ohms to ground at an output that is switched off, by the setting of the chips from Microchip. Zero: it works. */
const RESTS = [0, 1e3, 100e3, 500e3];
/** Seconds that these chips need to write their memory. */
const WRITING = 25e-3;

/** What converters from numbers to volts have in common. */
abstract class Giver extends BusChip {
  private readonly out = new Map<string, string>();

  /** Holds volts at an output, or leaves only a resistor to ground there. */
  protected give(pin: string, volts: number, rest = 0): void {
    const now = rest ? `rest ${rest}` : volts.toFixed(4);
    const before = this.out.get(pin);
    if (before === now) return;
    this.out.set(pin, now);
    const { site } = this;
    if (rest) return site.swing(pin, { shape: 'flat', hertz: 1, reach: 0, middle: 0, ohms: rest });
    if (before?.startsWith('rest')) site.swing(pin, undefined);
    site.drive(pin, { volts });
  }
}

/** The MCP4725: gives a voltage with 12 bits, and keeps one as the start value for the next time. */
export class Mcp4725 extends Giver {
  /** The start value. From the factory it is half of the supply. */
  readonly cells = Uint8Array.of(0x08, 0);
  /** Two bits for switching off, twelve for the voltage. */
  private value = 0;
  /** When its memory is written. */
  private done = 0;

  override start(): void {
    super.start();
    this.value = this.cells[0]! * 256 + this.cells[1]!;
    this.done = 0;
  }
  override feel(): void {
    const { supply } = this;
    this.give(this.job('out')!, (supply * (this.value & 0xfff)) / 4096, RESTS[(this.value >> 12) & 3]!);
  }

  override receive(bytes: readonly number[]): boolean {
    // While it writes its memory it does not listen to new values.
    if (this.site.now() < this.done) return true;
    for (let at = 0; at < bytes.length; ) {
      const way = bytes[at]! >> 5;
      if (way < 2) {
        // The short way: two bytes for each value.
        if (at + 1 >= bytes.length) break;
        this.value = (bytes[at]! & 0x3f) * 256 + bytes[at + 1]!;
        at += 2;
      } else {
        if (at + 2 >= bytes.length || way > 3) break;
        this.value = ((bytes[at]! >> 1) & 3) * 4096 + bytes[at + 1]! * 16 + (bytes[at + 2]! >> 4);
        at += 3;
        if (way === 3) {
          this.cells.set([this.value >> 8, this.value & 255]);
          this.done = this.site.now() + WRITING;
          break;
        }
      }
    }
    this.feel();
    return true;
  }

  override request(count: number): number[] {
    const { value, cells } = this;
    const ready = this.site.now() >= this.done ? 0x80 : 0;
    const all = [ready | 0x40 | ((value >> 12) << 1), (value >> 4) & 255, (value & 15) << 4, ((cells[0]! & 0x30) << 1) | (cells[0]! & 15), cells[1]!];
    return Array.from({ length: count }, (_, i) => all[i % 5]!);
  }
}

/** Volts of the reference inside of the MCP4728. */
const INSIDE = 2.048;
const LOAD = 'LDAC';

/**
 * The MCP4728: four voltages with 12 bits each, and a memory for the start values. Each channel has 16 bits:
 * reference, two for switching off, gain, twelve for the voltage. Left out: a new address, the pin RDY and the
 * messages to all chips at once.
 */
export class Mcp4728 extends Giver {
  /** From the factory: the reference inside, zero volts. */
  readonly cells = Uint8Array.from({ length: 8 }, (_, i) => (i % 2 ? 0 : 0x80));
  /** What came in, and what the outputs show. */
  private given = [0, 0, 0, 0];
  private outputs = [0, 0, 0, 0];
  private done = 0;

  override start(): void {
    super.start();
    this.given = [0, 1, 2, 3].map((i) => this.cells[2 * i]! * 256 + this.cells[2 * i + 1]!);
    this.outputs = [...this.given];
    this.done = 0;
  }

  /** The pin LDAC is low, so that new values go to the outputs at once. Without a wire the board holds it low. */
  private get open(): boolean {
    return this.site.item.pins.every((p) => p.id !== LOAD || (this.site.level(LOAD) ?? 0) < 0.5);
  }
  override feel(): void {
    if (this.open) this.outputs = [...this.given];
    const { supply } = this;
    this.jobs('out').forEach((pin, i) => {
      const word = this.outputs[i]!;
      const top = word & 0x8000 ? INSIDE * (word & 0x1000 ? 2 : 1) : supply;
      this.give(pin, Math.min(supply, (top * (word & 0xfff)) / 4096), RESTS[(word >> 13) & 3]!);
    });
  }
  override edge(pin: string, high: boolean): void {
    if (pin === LOAD && !high) this.feel();
  }

  private keep(from: number, to: number): void {
    for (let i = from; i <= to; i++) this.cells.set([this.given[i]! >> 8, this.given[i]! & 255], 2 * i);
    this.done = this.site.now() + WRITING;
  }

  override receive(bytes: readonly number[]): boolean {
    const [first] = bytes;
    if (first === undefined || this.site.now() < this.done) return true;
    const { given } = this;
    const way = first >> 5;
    const bitOf = (i: number) => (first >> (3 - i)) & 1;
    if (way < 2) {
      // The short way: two bytes for each channel, beginning with A. Reference and gain stay.
      for (let i = 0; i < 4 && 2 * i + 1 < bytes.length; i++) given[i] = (given[i]! & 0x9000) | ((bytes[2 * i]! & 0x30) << 9) | ((bytes[2 * i]! & 15) << 8) | bytes[2 * i + 1]!;
    } else if (way === 2) this.words(bytes, first);
    else if (way === 4) given.forEach((word, i) => (given[i] = (word & 0x7fff) | (bitOf(i) << 15)));
    else if (way === 6) given.forEach((word, i) => (given[i] = (word & 0xefff) | (bitOf(i) << 12)));
    else if (way === 5 && bytes.length > 1) {
      const bits = ((first & 15) << 4) | (bytes[1]! >> 4);
      given.forEach((word, i) => (given[i] = (word & 0x9fff) | (((bits >> (6 - 2 * i)) & 3) << 13)));
    }
    // These settings do not wait for the pin LDAC.
    if (way >= 4) this.outputs = [...given];
    this.feel();
    return true;
  }
  private words(bytes: readonly number[], first: number): void {
    const write = (i: number, at: number) => (this.given[i] = bytes[at]! * 256 + bytes[at + 1]!);
    const kind = (first >> 3) & 3;
    const channel = (first >> 1) & 3;
    if (kind === 0) {
      for (let at = 0; at + 2 < bytes.length; at += 3) {
        const i = (bytes[at]! >> 1) & 3;
        write(i, at + 1);
        // The lowest bit asks to leave the output as it is for now.
        if (!(bytes[at]! & 1)) this.outputs[i] = this.given[i]!;
      }
      return;
    }
    let last = -1;
    for (let i = channel, at = 1; i < (kind === 3 ? channel + 1 : 4) && at + 1 < bytes.length; i++, at += 2) {
      write(i, at);
      if (!(first & 1)) this.outputs[i] = this.given[i]!;
      last = i;
    }
    if (last >= 0) this.keep(channel, last);
  }

  override request(count: number): number[] {
    const ready = this.site.now() >= this.done ? 0x80 : 0;
    const all = this.given.flatMap((word, i) => {
      const head = ready | 0x40 | (i << 4);
      return [head, word >> 8, word & 255, head, this.cells[2 * i]!, this.cells[2 * i + 1]!];
    });
    return Array.from({ length: count }, (_, i) => all[i % all.length]!);
  }
}

/** Which two inputs a channel of the PCF8591 compares, for its four ways to measure. -1: ground. */
const PAIRS: readonly (readonly (readonly [number, number])[])[] = [
  [[0, -1], [1, -1], [2, -1], [3, -1]],
  [[0, 3], [1, 3], [2, 3]],
  [[0, -1], [1, -1], [2, 3]],
  [[0, 1], [2, 3]],
];

/**
 * The usual blue module with this chip has a light sensor at its first input and a heat sensor at the second one.
 * Each hangs on ground, with a resistor of 1000 ohms to the supply. So in the dark and in the cold the voltage goes up.
 */
const PULL = 1000;
/** Ohms of a GL5528, the usual light sensor of this size. */
const inLight = (lux: number): number => 12_600 * (Math.max(lux, 0.1) / 10) ** -0.7;
/** Ohms of the usual heat sensor: 10000 at 25 degrees, less when it is warm. */
const inHeat = (celsius: number): number => 10_000 * Math.exp(3950 * (1 / (celsius + 273.15) - 1 / 298.15));
/** The light at the output of that module takes so much current that the chip does not reach its supply any more: 4.2 V of 5 V. */
const LOADED = 0.84;

/** The PCF8591: measures four voltages with 8 bits and gives one. Each answer begins with the result from the time before. */
export class Pcf8591 extends Giver {
  private control = 0;
  private channel = 0;
  private last = 0x80;
  private value = 0;
  /** It sits on the module with sensors. */
  private readonly felt = this.site.item.senses?.some((s) => s.id === 'lux') ?? false;

  override start(): void {
    super.start();
    Object.assign(this, { control: 0, channel: 0, last: 0x80, value: 0 });
  }
  override feel(): void {
    const pin = this.job('out')!;
    // Switched off the output holds nothing.
    if (!(this.control & 0x40)) this.set(pin, undefined);
    else this.set(pin, { volts: this.given });
  }
  private get given(): number {
    return Math.min((this.top * this.value) / 256, this.felt ? LOADED * this.supply : Infinity);
  }
  /** The green light at the output of the module begins to shine at about 2 V. */
  override light(name: string): Glow | undefined {
    if (name !== 'out') return undefined;
    return { level: this.control & 0x40 ? Math.max(0, Math.min(1, (this.given - 1.9) / 2.3)) : 0 };
  }

  /** Volts of the reference. On modules it is the supply. */
  protected get top(): number {
    const pin = this.job('reference');
    return (pin === undefined ? undefined : this.site.volts(pin)) ?? this.supply;
  }
  /** Volts at an input. */
  protected at(input: number): number {
    const pin = this.jobs('in')[input];
    // Caps on the module join its sensors with the inputs. Without them the pins of the module count.
    if (this.felt && input >= 0 && input !== 2 && this.site.props?.caps !== 'off') {
      // The knob goes from one end to the other in 20 notches.
      if (input === 3) return (this.supply * Math.max(0, Math.min(20, this.site.sense('notches') + 10))) / 20;
      const ohms = input ? inHeat(this.site.sense('celsius')) : inLight(this.site.sense('lux'));
      return (this.supply * ohms) / (ohms + PULL);
    }
    return input < 0 || pin === undefined ? 0 : (this.site.volts(pin) ?? 0);
  }

  private measure(): number {
    const [plus, minus] = PAIRS[(this.control >> 4) & 3]![this.channel]!;
    const steps = Math.floor(((this.at(plus) - this.at(minus)) / (this.top || Infinity)) * 256 + 1e-6);
    return minus < 0 ? Math.max(0, Math.min(255, steps)) : Math.max(-128, Math.min(127, steps)) & 255;
  }

  override receive(bytes: readonly number[]): boolean {
    if (!bytes.length) return true;
    this.control = bytes[0]! & 0x77;
    this.channel = Math.min(this.control & 3, PAIRS[(this.control >> 4) & 3]!.length - 1);
    if (bytes.length > 1) this.value = bytes.at(-1)!;
    this.feel();
    this.version++;
    return true;
  }

  override request(count: number): number[] {
    return Array.from({ length: count }, () => {
      const { last } = this;
      // It measures while the result from before is on its way.
      this.last = this.measure();
      if (this.control & 4) this.channel = (this.channel + 1) % PAIRS[(this.control >> 4) & 3]!.length;
      return last;
    });
  }
}

/** Volts at the end of the range, by the setting of its amplifier. */
const SPANS = [6.144, 4.096, 2.048, 1.024, 0.512, 0.256, 0.256, 0.256];
/** Measurements in a second. */
const SPEEDS = [128, 250, 490, 920, 1600, 2400, 3300, 3300];
/** Seconds that it needs to wake up. */
const WAKE = 25e-6;
/** Seconds that its alarm pin shows a new result while it measures on and on. */
const READY = 8e-6;
const signed = (word: number): number => (word << 16) >> 16;

/** The ADS1015: measures volts at four pins with 12 bits, quicker than its big brother ADS1115, and gives alarm. */
export class Ads1015 extends BusChip {
  protected readonly speeds: readonly number[] = SPEEDS;
  /** Steps from zero to the end of the range. */
  protected readonly steps: number = 2048;
  /** Result, settings, lower and upper limit. */
  private words = [0, 0x8583, 0x8000, 0x7fff];
  private place = 0;
  /** When the present measurement ends. */
  private due = Infinity;
  /** Results in a row beyond the limits. */
  private beyond = 0;
  private alarm = false;
  /** When the alarm for a new result ends. */
  private brief = Infinity;

  override start(): void {
    super.start();
    Object.assign(this, { words: [0, 0x8583, 0x8000, 0x7fff], place: 0, due: Infinity, beyond: 0, alarm: false, brief: Infinity });
  }

  private get setting(): number {
    return this.words[1]!;
  }
  private get time(): number {
    return 1 / this.speeds[(this.setting >> 5) & 7]!;
  }
  /** The last result, as a program would fetch it. */
  get result(): number {
    this.settle();
    return signed(this.words[0]!);
  }
  /** Nothing holds this input. */
  open(input: number): boolean {
    const pin = this.jobs('in')[input];
    return pin !== undefined && this.site.volts(pin) === undefined;
  }
  /** Volts at an input. More than its own supply never comes in. */
  private volts(input: number): number {
    const pin = this.jobs('in')[input];
    return Math.max(-0.3, Math.min(this.supply + 0.3, (pin === undefined ? undefined : this.site.volts(pin)) ?? 0));
  }

  override act(): void {
    this.settle();
    if (this.site.now() >= this.brief) {
      this.alarm = false;
      this.brief = Infinity;
    }
    this.show();
  }

  private settle(): void {
    const now = this.site.now();
    if (now < this.due) return;
    const way = (this.setting >> 12) & 7;
    const [plus, minus] = way >= 4 ? [way - 4, -1] : ([[0, 1], [0, 3], [1, 3], [2, 3]][way] as [number, number]);
    const volts = this.volts(plus) - (minus < 0 ? 0 : this.volts(minus));
    const { steps } = this;
    const found = Math.max(-steps, Math.min(steps - 1, Math.round((volts / SPANS[(this.setting >> 9) & 7]!) * steps)));
    // With 12 bits the lowest four stay empty.
    this.words[0] = (found * (32768 / steps)) & 0xffff;
    // It measures once and goes to sleep, or on and on.
    const once = this.setting & 0x100;
    if (once) this.due = Infinity;
    else this.due += Math.ceil((now - this.due + 1e-9) / this.time) * this.time;
    this.judge(!!once);
  }

  /** What the alarm pin says about a new result. */
  private judge(once: boolean): void {
    const [result, setting, low, high] = this.words.map((word, i) => (i === 1 ? word : signed(word))) as [number, number, number, number];
    if ((setting & 3) === 3) return;
    if (high < 0 && low >= 0) {
      // Limits the wrong way round mean: tell about each result.
      this.alarm = true;
      this.brief = once ? Infinity : this.site.now() + READY;
      return;
    }
    const window = setting & 0x10;
    const out = result > high || (!!window && result < low);
    this.beyond = out ? this.beyond + 1 : 0;
    if (this.beyond >= [1, 2, 4][setting & 3]!) this.alarm = true;
    else if (!(setting & 4) && !out && (window || result < low)) this.alarm = false;
  }
  /** The pin pulls to ground or lets go. */
  private show(): void {
    const pin = this.job('alert');
    if (pin === undefined) return;
    const { setting } = this;
    this.set(pin, (setting & 3) !== 3 && this.alarm !== !!(setting & 8) ? 'low' : undefined);
  }

  override receive(bytes: readonly number[]): boolean {
    const [place, high, low] = bytes;
    if (place === undefined) return true;
    this.place = place & 3;
    if (high === undefined || low === undefined || this.place === 0) return true;
    this.settle();
    const value = high * 256 + low;
    if (this.place !== 1) this.words[this.place] = value;
    else {
      const now = this.site.now();
      const busy = this.due !== Infinity;
      this.words[1] = value & 0x7fff;
      // The top bit starts a single measurement. Without sleep it goes on by itself.
      if (!(value & 0x100)) this.due = now + this.time;
      else if (value & 0x8000) this.due = now + (busy ? 0 : WAKE) + this.time;
      else this.due = Infinity;
      if ((value & 3) === 3 || this.brief === Infinity) this.alarm = false;
      this.beyond = 0;
    }
    this.show();
    return true;
  }

  override request(count: number): number[] {
    this.settle();
    // The top bit of the settings says that nothing is being measured.
    const value = this.place === 1 ? this.setting | (this.due === Infinity ? 0x8000 : 0) : this.words[this.place]!;
    // An alarm that stays until somebody looks ends when the result is fetched.
    if (this.place === 0 && this.setting & 4) this.alarm = false;
    this.show();
    return twice(value, count);
  }
}

/** The ADS1115: the same with 16 bits, and slower. */
export class Ads1115 extends Ads1015 {
  protected override readonly speeds = [8, 16, 32, 64, 128, 250, 475, 860];
  protected override readonly steps = 32768;
}

/** The MCP3208: measures volts at eight pins with 12 bits, over SPI. The MCP3204 is the same with four. */
export class Mcp3208 extends BusChip {
  /** Bits since the one that starts a measurement. Zero: it waits for that one. */
  private count = 0;
  private order = 0;
  private value = 0;

  override start(): void {
    this.count = 0;
  }
  override edge(pin: string, _high: boolean): void {
    // Each measurement begins and ends with the select pin.
    if (pin === this.ports[0]?.select) this.count = 0;
  }

  /** What is chosen measures against ground, or against its neighbour. */
  private measure(): number {
    const { site, order } = this;
    const pins = this.jobs('in');
    const volts = (input: number) => (pins[input] === undefined ? undefined : site.volts(pins[input])) ?? 0;
    // One with four inputs does not look at the top bit.
    const input = (order & 7) % pins.length;
    const share = (volts(input) - (order & 8 ? 0 : volts(input ^ 1))) / (site.volts(this.job('reference')!) || Infinity);
    return Math.max(0, Math.min(4095, Math.floor(share * 4096 + 1e-6)));
  }

  private step(given: number): number {
    if (!this.count) {
      this.count = given;
      this.order = 0;
      return 1;
    }
    const at = this.count++;
    if (at <= 4) this.order = this.order * 2 + given;
    if (at === 5) this.value = this.measure();
    // An empty bit, the number from its top bit on, and once more the other way round.
    if (at <= 5) return 1;
    return at === 6 || at > 29 ? 0 : (this.value >> (at <= 18 ? 18 - at : at - 18)) & 1;
  }

  override swap(byte: number, _port: Port): number {
    let back = 0;
    for (let i = 7; i >= 0; i--) back = back * 2 + this.step((byte >> i) & 1);
    return back;
  }
}


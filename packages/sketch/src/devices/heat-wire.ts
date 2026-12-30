import { Device, pinWith } from './device.ts';
import { word } from './measure-registers.ts';

/**
 * Thermometers that measure the air or the board around them ("celsius"). All of them have a few places with 16 bits.
 * The first byte of a message picks a place, and it stays picked: a program may read it again and again.
 */
abstract class Thermometer extends Device {
  protected place = 0;
  /** The moment of the next value. */
  protected due = Infinity;

  /** Which bits of the first byte count. */
  protected abstract readonly places: number;
  protected abstract read(at: number): number[];
  protected abstract write(at: number, bytes: readonly number[]): void;
  protected abstract measure(now: number): void;

  override receive(bytes: readonly number[]): boolean {
    if (!bytes.length) return true;
    this.place = bytes[0]! & this.places;
    if (bytes.length > 1) this.write(this.place, bytes.slice(1));
    return true;
  }
  override request(count: number): number[] {
    const bytes = this.read(this.place);
    return Array.from({ length: count }, (_, i) => bytes[i % bytes.length]!);
  }
  override act(): void {
    const now = this.site.now();
    if (now >= this.due) this.measure(now);
  }
  /** It falls asleep. A measurement that is going on is still finished. */
  protected rest(): void {
    if (this.due > this.site.now() + BUSY) this.due = Infinity;
  }
  /**
   * The alarm pin only pulls to GND. Otherwise a resistor holds it at 1. Boards without this resistor
   * have the function SINK at the pin: there nobody holds the wire, so the program needs INPUT_PULLUP.
   */
  protected pull(low: boolean): void {
    const id = this.job('out');
    if (id === undefined) return;
    const bare = this.site.item.pins.find((p) => p.id === id)?.functions?.includes('SINK');
    this.site.drive(id, low ? 'low' : bare ? undefined : 'up');
  }
}

/**
 * The TMP102 and the TMP117 tell four addresses apart with one leg: on GND, on plus, on SDA or on SCL.
 * Undefined: the board does not bring this leg out, so solder pads on it choose the address.
 */
function byLeg(chip: Device): number | undefined {
  const { item } = chip.site;
  const leg = item.pins.find((p) => p.functions?.includes('I2C address'))?.id;
  if (leg === undefined) return undefined;
  const joined = chip.site.others(leg).flatMap((c) => (c.device === chip ? [c.pin] : []));
  const line = (['I2C SDA', 'I2C SCL'] as const).findIndex((name) => joined.includes(pinWith(item, name)?.id ?? ''));
  return 0x48 + (line < 0 ? Number((chip.site.level(leg) ?? 0) > 0.5) : 2 + line);
}

/** Seconds that an LM75 or a TMP102 needs for one measurement. */
const BUSY = 0.01;

const two = (value: number): number[] => [(value >> 8) & 255, value & 255];
/** A word with one new byte or two. */
const mixed = (old: number, bytes: readonly number[]): number => (bytes[0]! << 8) | (bytes[1] ?? old & 255);
const signed = (value: number): number => (value << 16) >> 16;

/** The alarm of the LM75 and of the chips made after it: on above the upper limit, off below the lower one. */
class Guard {
  /** The upper limit was passed, now the lower one is watched. */
  hot = false;
  /** In the interrupt mode the alarm waits here until somebody reads. */
  called = false;
  private times = 0;

  look(above: boolean, below: boolean, needed: number): void {
    this.times = (this.hot ? below : above) ? this.times + 1 : 0;
    if (this.times < needed) return;
    this.times = 0;
    this.hot = !this.hot;
    this.called = true;
  }
}
/** How many values in a row have to be beyond a limit. */
const QUEUE = [1, 2, 4, 6];

/**
 * The LM75A or LM75B of NXP: 11 bits, 0.125 degrees, a new value each 0.1 s. The older LM75 with 9 bits
 * has the same places, only with zeros in the last ones.
 */
export class Lm75 extends Thermometer {
  protected readonly places = 3;
  private temperature = 0;
  private config = 0;
  private lower = 0;
  private upper = 0;
  private guard = new Guard();

  override start(): void {
    this.temperature = this.config = this.place = 0;
    this.lower = 75 << 8;
    this.upper = 80 << 8;
    this.guard = new Guard();
    this.due = this.site.now() + BUSY;
    this.show();
  }
  protected override measure(now: number): void {
    this.due = this.config & 1 ? Infinity : now + 0.1;
    this.temperature = word(this.site.sense('celsius') * 8) << 5;
    // Only the first nine bits are compared.
    const nine = (value: number) => signed(value) >> 7;
    this.guard.look(nine(this.temperature) > nine(this.upper), nine(this.temperature) < nine(this.lower), QUEUE[(this.config >> 3) & 3]!);
    this.show();
  }
  private show(): void {
    const on = this.config & 2 ? this.guard.called : this.guard.hot;
    this.pull(on === !(this.config & 4));
  }
  protected override read(at: number): number[] {
    this.guard.called = false;
    this.show();
    return at === 1 ? [this.config] : two([this.temperature, 0, this.lower, this.upper][at]!);
  }
  protected override write(at: number, bytes: readonly number[]): void {
    if (at === 1) {
      const asleep = this.config & 1;
      this.config = bytes[0]! & 31;
      if (this.config & 1) {
        this.guard.called = false;
        this.rest();
      } else if (asleep) this.due = this.site.now() + BUSY;
    } else if (at === 2) this.lower = mixed(this.lower, bytes) & 0xff80;
    else if (at === 3) this.upper = mixed(this.upper, bytes) & 0xff80;
    this.show();
  }
}

/** Left out in all three: the alarm answer at the address 0x0c and the reset that a program sends to everybody (0x06 to the address 0). */
export class Tmp102 extends Thermometer {
  protected readonly places = 3;
  private celsius = 0;
  private config = 0;
  private lower = 0;
  private upper = 0;
  private guard = new Guard();

  override get ownAddress(): number | undefined {
    return byLeg(this);
  }
  override start(): void {
    this.celsius = this.place = 0;
    this.config = 0x60a0;
    this.lower = 75 << 8;
    this.upper = 80 << 8;
    this.guard = new Guard();
    this.due = this.site.now() + BUSY;
    this.show();
  }
  /** The last bit tells the two ways of writing a temperature apart: 12 bits, or 13 for more than 128 degrees. */
  private get wide(): boolean {
    return !!(this.config & 16);
  }
  private inSixteenths(value: number): number {
    return signed(value) >> (this.wide ? 3 : 4);
  }
  protected override measure(now: number): void {
    this.due = this.config & 0x100 ? Infinity : now + [4, 1, 0.25, 0.125][(this.config >> 6) & 3]!;
    this.celsius = word(this.site.sense('celsius') * 16);
    this.guard.look(this.celsius >= this.inSixteenths(this.upper), this.celsius < this.inSixteenths(this.lower), QUEUE[(this.config >> 11) & 3]!);
    this.show();
  }
  private show(): void {
    const on = this.config & 0x200 ? this.guard.called : this.guard.hot;
    this.pull(on === !(this.config & 0x400));
  }
  protected override read(at: number): number[] {
    this.guard.called = false;
    this.show();
    if (at === 0) return two(this.wide ? (this.celsius << 3) | 1 : this.celsius << 4);
    if (at === 2) return two(this.lower);
    if (at === 3) return two(this.upper);
    // While it sleeps, the first bit is 1 as soon as a single measurement is ready. Bit 5 shows the alarm.
    const ready = this.config & 0x100 && this.due === Infinity ? 0x8000 : 0;
    const alarm = this.guard.hot === !!(this.config & 0x400) ? 32 : 0;
    return two(this.config | ready | alarm);
  }
  protected override write(at: number, bytes: readonly number[]): void {
    if (at === 1) {
      const asleep = this.config & 0x100;
      const value = mixed(this.config, bytes);
      this.config = (value & 0x1fd0) | 0x6000;
      if (!(value & 0x100)) {
        if (asleep) this.due = this.site.now() + BUSY;
      } else if (value & 0x8000) this.due = this.site.now() + BUSY;
      else this.rest();
    } else if (at === 2) this.lower = mixed(this.lower, bytes);
    else if (at === 3) this.upper = mixed(this.upper, bytes);
    this.show();
  }
}

/** One measurement of the TMP117 takes this long, in seconds. */
const TURN = 0.0155;
const TURNS = [1, 8, 32, 64];
const CYCLES = [0, 0.125, 0.25, 0.5, 1, 4, 8, 16];

/**
 * The TMP117: 1/128 degree. It takes the mean of 1, 8, 32 or 64 measurements and rests in between.
 * Left out: the memory that keeps the settings without power.
 */
export class Tmp117 extends Thermometer {
  protected readonly places = 15;
  private readonly words = new Uint16Array(16);
  /** The two flags: a value was above the upper limit, or below the lower one. */
  private hot = false;
  private cold = false;

  override get ownAddress(): number | undefined {
    return byLeg(this);
  }
  override start(): void {
    this.place = 0;
    this.reset(0.0015);
  }
  private reset(wait: number): void {
    this.words.set([0x8000, 0x0220, 0x6000, 0x8000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x0117]);
    this.hot = this.cold = false;
    this.due = this.site.now() + wait + this.busy;
    this.show();
  }
  /** How long it measures for one value. */
  private get busy(): number {
    return TURNS[(this.words[1]! >> 5) & 3]! * TURN;
  }
  /** 1: it sleeps, 3: one value and then it sleeps, otherwise value after value. */
  private get mode(): number {
    return (this.words[1]! >> 10) & 3;
  }
  protected override measure(now: number): void {
    const { words: w } = this;
    const fast = (w[1]! >> 5) & 3;
    this.due = now + Math.max(CYCLES[(w[1]! >> 7) & 7]!, [TURN, 0.125, 0.5, 1][fast]!);
    if (this.mode === 3) {
      w[1] = (w[1]! & ~0xc00) | 0x400;
      this.due = Infinity;
    }
    const value = word(this.site.sense('celsius') * 128 + signed(w[7]!));
    w[0] = value & 0xffff;
    w[1] = w[1]! | 0x2000;
    if (value > signed(w[2]!)) this.hot = true;
    if (w[1]! & 16) {
      // As a thermostat only the first flag is used: on above the upper limit, off below the lower one.
      if (value < signed(w[3]!)) this.hot = false;
      this.cold = false;
    } else if (value < signed(w[3]!)) this.cold = true;
    this.show();
  }
  private show(): void {
    const config = this.words[1]!;
    const on = config & 4 ? !!(config & 0x2000) : this.hot || this.cold;
    this.pull(on === !(config & 8));
  }
  protected override read(at: number): number[] {
    const { words: w } = this;
    let value = w[at]!;
    if (at === 1) {
      value |= (this.hot ? 0x8000 : 0) | (this.cold ? 0x4000 : 0);
      if (!(value & 16)) this.hot = this.cold = false;
    }
    // Whoever has read the value or the flags knows about it.
    if (at < 2) w[1] = w[1]! & ~0x2000;
    this.show();
    return two(value);
  }
  protected override write(at: number, bytes: readonly number[]): void {
    const { words: w } = this;
    const value = mixed(w[at]!, bytes);
    if (at === 1) {
      if (value & 2) return this.reset(0.002);
      w[1] = (value & 0x0ffc) | (w[1]! & 0x2000);
      this.due = this.mode === 1 ? Infinity : this.site.now() + this.busy;
    } else if (at === 4) w[4] = value & 0x8000;
    else if (at > 1 && at < 9) w[at] = value;
    this.show();
  }
}

/** Each step of the MCP9808 in degrees, and how long it measures for it. */
const FINE = [
  [0.5, 0.03],
  [0.25, 0.065],
  [0.125, 0.13],
  [0.0625, 0.25],
] as const;

/** The MCP9808: 13 bits, and next to the temperature three bits that compare it with the limits. */
export class Mcp9808 extends Thermometer {
  protected readonly places = 15;
  private config = 0;
  private fine = 3;
  private readonly limits = [0, 0, 0];
  private celsius = 0;
  /** Above the upper limit, below the lower one, and at the limit that is called critical. */
  private over = false;
  private under = false;
  private critical = false;
  /** For the interrupt mode: there is something new, and what the program has been called for last. */
  private called = false;
  private told = 0;

  override start(): void {
    this.config = this.celsius = this.place = 0;
    this.fine = 3;
    this.limits.fill(0);
    this.over = this.under = this.critical = this.called = false;
    this.told = 0;
    this.due = this.site.now() + 0.25;
    this.show();
  }
  protected override measure(now: number): void {
    const [step, time] = FINE[this.fine]!;
    this.due = now + time;
    this.celsius = Math.round(this.site.sense('celsius') / step) * step;
    const [upper, lower, top] = this.limits as [number, number, number];
    // The gap counts only on the way down.
    const gap = [0, 1.5, 3, 6][(this.config >> 9) & 3]!;
    const { celsius } = this;
    this.over = celsius > upper || (this.over && celsius > upper - gap);
    this.under = celsius < lower - gap || (this.under && celsius < lower);
    this.critical = celsius >= top || (this.critical && celsius >= top - gap);
    const side = !(this.config & 8) ? 0 : this.over ? 1 : this.under ? 2 : 0;
    this.called = !!(this.config & 8) && (this.called || side !== this.told);
    this.told = side;
    this.show();
  }
  private get alarm(): boolean {
    if (!(this.config & 8)) return false;
    if (this.critical) return true;
    if (this.config & 4) return false;
    return this.config & 1 ? this.called : this.over || this.under;
  }
  private show(): void {
    // Switched off, the pin is free, whatever the direction is.
    this.pull(!!(this.config & 8) && this.alarm === !(this.config & 2));
  }
  protected override read(at: number): number[] {
    if (at === 8) return [this.fine];
    const flags = (this.critical ? 0x8000 : 0) | (this.over ? 0x4000 : 0) | (this.under ? 0x2000 : 0);
    const value = [0, this.config | (this.alarm ? 16 : 0), ...this.limits.map((n) => (n * 16) & 0x1ffc), ((this.celsius * 16) & 0x1fff) | flags, 0x0054, 0x0400][at];
    return two(value ?? 0);
  }
  protected override write(at: number, bytes: readonly number[]): void {
    const locked = this.config & 0xc0;
    if (at === 1) {
      const value = mixed(this.config, bytes);
      if (value & 32) this.called = false;
      const slept = this.config & 0x100;
      // Behind a lock only the bits below stay free, and only a restart opens it. It cannot fall asleep then.
      if (locked) this.config = locked | (this.config & 0x60f) | (value & 0xc0) | (slept && value & 0x100);
      else this.config = value & 0x7cf;
      if (this.config & 0x100) this.due = Infinity;
      else if (slept) this.due = this.site.now() + FINE[this.fine]![1];
    } else if (at >= 2 && at <= 4) {
      if (!(this.config & (at === 4 ? 0x80 : 0x40))) this.limits[at - 2] = ((mixed(0, bytes) & 0x1ffc) << 19) / (16 << 19);
    } else if (at === 8) this.fine = bytes[0]! & 3;
    this.show();
  }
}

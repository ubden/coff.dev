import { Cabled, countFor } from './air-registers.ts';

/** The numbers that turn the counts of a DPS310 into degrees and pascals. */
export interface PressTrim {
  c0: number;
  c1: number;
  c00: number;
  c10: number;
  c01: number;
  c11: number;
  c20: number;
  c21: number;
  c30: number;
}
/** Those of our chip. A real one has others, but of the same size. */
const OURS: PressTrim = { c0: 208, c1: -262, c00: 80512, c10: -54210, c01: -2760, c11: 1180, c20: -8730, c21: 65, c30: -1412 };

/** What one unit is worth for 1, 2, 4 … 128 looks at a time. Table 9. */
export const UNITS = [524288, 1572864, 3670016, 7864320, 253952, 516096, 1040384, 2088960] as const;
/** Seconds for one value with as many looks. Table 16. */
const LONG = [0.0036, 0.0052, 0.0084, 0.0148, 0.0276, 0.0532, 0.1044, 0.2068] as const;

const signed = (n: number, bits: number): number => (n >= 2 ** (bits - 1) ? n - 2 ** bits : n);

/** The 18 bytes from 0x10 on. Table 18. */
function burn(t: PressTrim): number[] {
  const [a, b, c, d] = [t.c0 & 0xfff, t.c1 & 0xfff, t.c00 & 0xfffff, t.c10 & 0xfffff];
  const two = (n: number) => [(n >> 8) & 255, n & 255];
  return [a >> 4, ((a & 15) << 4) | (b >> 8), b & 255, c >> 12, (c >> 4) & 255, ((c & 15) << 4) | (d >> 16), (d >> 8) & 255, d & 255, ...two(t.c01), ...two(t.c11), ...two(t.c20), ...two(t.c21), ...two(t.c30)];
}
export function pressTrimOf(b: readonly number[]): PressTrim {
  const two = (at: number) => signed(b[at]! * 256 + b[at + 1]!, 16);
  return {
    c0: signed(b[0]! * 16 + (b[1]! >> 4), 12),
    c1: signed((b[1]! & 15) * 256 + b[2]!, 12),
    c00: signed(b[3]! * 4096 + b[4]! * 16 + (b[5]! >> 4), 20),
    c10: signed((b[5]! & 15) * 65536 + b[6]! * 256 + b[7]!, 20),
    c01: two(8),
    c11: two(10),
    c20: two(12),
    c21: two(14),
    c30: two(16),
  };
}
/** Degrees Celsius. `raw`: the count divided by its unit. Section 4.9.2. */
export const pressCelsiusOf = ({ c0, c1 }: PressTrim, raw: number): number => c0 * 0.5 + c1 * raw;
/** Pascals. Section 4.9.1. */
export const pressPascalsOf = (t: PressTrim, raw: number, warm: number): number => t.c00 + raw * (t.c10 + raw * (t.c20 + raw * t.c30)) + warm * t.c01 + warm * raw * (t.c11 + raw * t.c21);

/** Seconds after the power came on until it is ready, and until its numbers can be read. */
const [READY, NUMBERS] = [0.012, 0.04];

/** DPS310 for pressure and temperature. The store for 32 values (FIFO) and the interrupt on the pin SDO are left out. */
export class Dps310 extends Cabled {
  private from = 0;
  /** Second at which the work began, and the values that have come since. */
  private begun = 0;
  private done = { warm: 0, press: 0 };

  override start(): void {
    this.fresh({ 0x0d: 0x10, 0x28: 0x80 });
    this.from = this.site.now();
    this.done = { warm: 0, press: 0 };
    this.advice = undefined;
  }

  private get mode(): number {
    return this.memory[0x08]! & 7;
  }

  protected override write(at: number, byte: number): void {
    this.settle();
    if (at === 0x0c) {
      if ((byte & 15) === 9) this.start();
      return;
    }
    if (at < 0x06 || at > 0x09) return;
    this.memory[at] = at === 0x08 ? (this.memory[at]! & 0x30) | (byte & 7) : byte;
    this.begun = this.site.now();
    this.done = { warm: 0, press: 0 };
    this.advice = undefined;
    // Both kinds of values have a setting for many looks and a bit that belongs to it.
    const wrong = ([[0x06, 4], [0x07, 8]] as const).some(([where, bit]) => (this.memory[where]! & 7) > 3 && !(this.memory[0x09]! & bit));
    if (this.mode && wrong) this.advice = { tr: "DPS310 yanlış değer veriyor: 8'den fazla ölçümün ortalaması isteniyor, ama 0x09 numaralı register'da kaydırma biti (P_SHIFT, T_SHIFT) 1 değil.", en: 'The DPS310 gives wrong values: an average of more than 8 looks is wanted, but the shift bit (P_SHIFT, T_SHIFT) in register 0x09 is not 1.' };
  }

  protected override read(at: number): number {
    const now = this.site.now() - this.from;
    if (at >= 0x10 && at <= 0x21) return now < NUMBERS ? 0 : burn(OURS)[at - 0x10]!;
    this.settle();
    if (at === 0x08) return this.memory[at]! | (now < NUMBERS ? 0 : 0x80) | (now < READY ? 0 : 0x40);
    // Reading a value clears the sign for a new one.
    if (at === 0x02) this.memory[0x08]! &= ~0x10;
    if (at === 0x05) this.memory[0x08]! &= ~0x20;
    return this.memory[at]!;
  }

  private settle(): void {
    const { mode } = this;
    if (!mode || mode === 3 || mode === 4) return;
    const past = this.site.now() - Math.max(this.begun, this.from + READY);
    const [press, warm] = [0x06, 0x07].map((at) => ({ long: LONG[this.memory[at]! & 7]!, often: 2 ** ((this.memory[at]! >> 4) & 7) })) as [{ long: number; often: number }, { long: number; often: number }];
    if (mode < 3) {
      if (past < (mode === 1 ? press : warm).long) return;
      if (mode === 1) this.layPress();
      else this.layWarm();
      this.memory[0x08]! &= ~7;
      return;
    }
    // When more is wanted than fits into a second it works as fast as it can.
    const [doesWarm, doesPress] = [mode !== 5, mode !== 6];
    const busy = (doesWarm ? warm.long * warm.often : 0) + (doesPress ? press.long * press.often : 0);
    const slow = Math.max(1, busy);
    const count = (often: number, long: number) => (past < long ? 0 : Math.floor(((past - long) * often) / slow) + 1);
    const first = doesWarm ? warm.long : 0;
    const came = { warm: doesWarm ? count(warm.often, warm.long) : 0, press: doesPress ? count(press.often, first + press.long) : 0 };
    if (came.warm > this.done.warm) this.layWarm();
    if (came.press > this.done.press) this.layPress();
    this.done = came;
  }

  /** Writes a count in 24 bits, the high byte first. */
  private lay(at: number, raw: number, setting: number, shifted: boolean): void {
    // Without the shift the number does not fit. What a real chip shows then is in no document; it is surely wrong.
    const n = (setting & 7) > 3 && !shifted ? (raw * 128) & 0xffffff : raw & 0xffffff;
    this.memory.set([n >> 16, (n >> 8) & 255, n & 255], at);
  }
  private get warmCount(): number {
    const unit = UNITS[this.memory[0x07]! & 7]!;
    return countFor(unit, this.site.sense('celsius'), (n) => pressCelsiusOf(OURS, n / unit), -unit);
  }
  private layWarm(): void {
    this.lay(0x03, this.warmCount, this.memory[0x07]!, !!(this.memory[0x09]! & 8));
    this.memory[0x08]! |= 0x20;
  }
  private layPress(): void {
    const [unit, warm] = [UNITS[this.memory[0x06]! & 7]!, this.warmCount / UNITS[this.memory[0x07]! & 7]!];
    this.lay(0x00, countFor(unit, this.site.sense('hectopascal') * 100, (n) => pressPascalsOf(OURS, n / unit, warm), -unit), this.memory[0x06]!, !!(this.memory[0x09]! & 4));
    this.memory[0x08]! |= 0x10;
  }
}

/** Values in a second by the three bits of the LPS22HB. Table 17. */
const OFTEN = [0, 1, 10, 25, 50, 75, 0, 0] as const;
/** Seconds for a single value. The data sheet gives none, it is our choice. */
const ONCE = 0.012;

/** LPS22HB for pressure and temperature. The filter, the store for 32 values and the numbers for a shift (RPDS) are left out. */
export class Lps22 extends Cabled {
  private begun = 0;
  private done = 0;
  private once = false;
  /** Pressure that counts as zero, for the edge or for the value as well. */
  private zero = { at: 0, all: false };

  override start(): void {
    this.fresh({ 0x0f: 0xb1, 0x11: 0x10 });
    this.zero = { at: 0, all: false };
    this.done = 0;
    this.once = false;
    this.show();
  }

  protected override next(at: number): number {
    return this.memory[0x11]! & 0x10 ? super.next(at) : at;
  }

  protected override write(at: number, byte: number): void {
    this.settle();
    if (at === 0x11 && byte & 4) return this.start();
    if (![0x0b, 0x0c, 0x0d, 0x10, 0x11, 0x12, 0x14].includes(at)) return;
    // Starting the memory anew is over at once.
    this.memory[at] = at === 0x11 ? byte & 0x7f : byte;
    if (at === 0x10 || (at === 0x11 && byte & 1)) {
      this.begun = this.site.now();
      this.done = 0;
      this.once = at === 0x11 && !(this.memory[0x10]! & 0x70);
    }
    if (at === 0x0b && byte & 0x50) this.zero = { at: 0, all: false };
    if (at === 0x12) this.show();
  }

  protected override read(at: number): number {
    this.settle();
    const byte = this.memory[at]!;
    if (at === 0x2a) this.memory[0x27]! &= ~0x11;
    if (at === 0x2c) this.memory[0x27]! &= ~0x22;
    if (at === 0x25) this.memory[0x25] = 0;
    if (at === 0x2a || at === 0x25) this.show();
    return byte;
  }

  override act(): void {
    if (this.job('out') && this.memory[0x12]!) this.settle();
  }

  private settle(): void {
    const often = OFTEN[(this.memory[0x10]! >> 4) & 7]!;
    const past = this.site.now() - this.begun;
    const rounds = often ? Math.floor(past * often) : this.once && past >= ONCE ? 1 : 0;
    if (rounds <= this.done) return;
    this.done = rounds;
    if (!often) {
      this.once = false;
      this.memory[0x11]! &= ~1;
    }
    const setting = this.memory[0x0b]!;
    const here = Math.round(this.site.sense('hectopascal') * 4096);
    // AUTORIFP and AUTOZERO keep the pressure of this moment. The first is for the edge only, the second for the value too.
    if (setting & 0xa0) this.zero = { at: here, all: !!(setting & 0x20) };
    this.memory[0x0b]! &= 0x5f;
    const { at, all } = this.zero;
    const press = all ? here - at : here;
    this.memory.set([press & 255, (press >> 8) & 255, (press >> 16) & 255], 0x28);
    this.pairLow(0x2b, Math.round(this.site.sense('celsius') * 100));
    // A value that nobody has read has been written over.
    this.memory[0x27] = 3 | ((this.memory[0x27]! & 3) << 4);
    // The edge counts in sixteenths of a hectopascal, to both sides of what was kept.
    const edge = ((this.memory[0x0d]! << 8) | this.memory[0x0c]!) * 256;
    if (setting & 8) this.memory[0x25] = setting & 1 && here - at > edge ? 5 : setting & 2 && here - at < -edge ? 6 : 0;
    this.show();
  }

  /** Its pin for "a value is there" and "the pressure is over the edge". */
  private show(): void {
    const pin = this.job('out');
    if (!pin) return;
    const setting = this.memory[0x12]!;
    const [high, low] = [this.memory[0x25]! & 1, this.memory[0x25]! & 2];
    const on = [!!(setting & 4 && this.memory[0x27]! & 1), !!high, !!low, !!(high || low)][setting & 3]!;
    const up = on !== !!(setting & 0x80);
    this.site.drive(pin, up ? (setting & 0x40 ? undefined : 'high') : 'low');
  }
}

export const PRESS = { dps310: Dps310, lps22hb: Lps22 };

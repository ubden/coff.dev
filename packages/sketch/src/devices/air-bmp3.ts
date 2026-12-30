import { Cabled, countFor, Filter } from './air-registers.ts';

/** The numbers that the maker burns into each chip, three for degrees and eleven for pascals. */
export interface SmallTrim {
  t: readonly number[];
  p: readonly number[];
}

/** Those of our chip. A real one has others, but of the same size. */
const OURS: SmallTrim = {
  t: [27450, 18900, -9],
  p: [-1150, -820, 35, 0, 25500, 30100, 3, -6, 14200, 28, -58],
};

/** Bytes of each number and whether it has a sign, as they lie one after the other from 0x31 on. */
const FORM = { t: [2, 2, -1], p: [-2, -2, -1, -1, 2, 2, -1, -1, -2, -1, -1] } as const;

function burn(trim: SmallTrim): number[] {
  return (['t', 'p'] as const).flatMap((list) => FORM[list].flatMap((form, i) => Array.from({ length: Math.abs(form) }, (_, byte) => (trim[list][i]! >> (8 * byte)) & 255)));
}
/** Reads them back from 21 bytes. */
export function smallTrimOf(bytes: readonly number[]): SmallTrim {
  let at = 0;
  const list = (forms: readonly number[]) =>
    forms.map((form) => {
      const raw = bytes[at++]! + (Math.abs(form) > 1 ? bytes[at++]! * 256 : 0);
      const bits = 8 * Math.abs(form);
      return form < 0 && raw >= 2 ** (bits - 1) ? raw - 2 ** bits : raw;
    });
  return { t: list(FORM.t), p: list(FORM.p) };
}

/** Degrees Celsius. Formula of the data sheet, section 9.2. */
export function smallCelsiusOf({ t }: SmallTrim, raw: number): number {
  const [t1, t2, t3] = t as [number, number, number];
  const a = raw - t1 * 256;
  return (a * t2) / 2 ** 30 + (a * a * t3) / 2 ** 48;
}
/** Pascals. Section 9.3. */
export function smallPascalsOf({ p }: SmallTrim, raw: number, warm: number): number {
  const [p1, p2, p3, p4, p5, p6, p7, p8, p9, p10, p11] = p as [number, number, number, number, number, number, number, number, number, number, number];
  const base = p5 * 8 + (p6 * warm) / 64 + (p7 * warm ** 2) / 256 + (p8 * warm ** 3) / 32768;
  const line = raw * ((p1 - 16384) / 2 ** 20 + ((p2 - 16384) * warm) / 2 ** 29 + (p3 * warm ** 2) / 2 ** 32 + (p4 * warm ** 3) / 2 ** 37);
  return base + line + raw * raw * ((p9 + p10 * warm) / 2 ** 48) + (raw ** 3 * p11) / 2 ** 65;
}

/** Seconds for one measurement by the settings. Section 3.9.2. */
export const smallTime = (press: number | undefined, warm: number | undefined): number =>
  (234 + (press === undefined ? 0 : 392 + 2 ** press * 2000) + (warm === undefined ? 0 : 313 + 2 ** warm * 2000)) / 1e6;

/** BMP388 and BMP390 for pressure and temperature. The store for many values (FIFO) is left out. */
export class Bmp3 extends Cabled {
  protected override readonly paired = true;
  protected override readonly blanks = 1;
  private begun = 0;
  private done = 0;
  private readonly warm = new Filter();
  private readonly press = new Filter();

  override start(): void {
    this.fresh({ 0x00: this.site.item.chip?.includes('390') ? 0x60 : 0x50, 0x03: 0x10, 0x06: 0x80, 0x09: 0x80, 0x10: 1, 0x19: 2, 0x1c: 2 });
    burn(OURS).forEach((byte, i) => (this.memory[0x31 + i] = byte));
    this.begun = this.done = 0;
    this.warm.forget();
    this.press.forget();
    this.tell(false);
  }

  /** 0 asleep, 1 and 2 once, 3 again and again. */
  private get mode(): number {
    return (this.memory[0x1b]! >> 4) & 3;
  }
  private get long(): number {
    const [on, often] = [this.memory[0x1b]!, this.memory[0x1c]!];
    return smallTime(on & 1 ? Math.min(5, often & 7) : undefined, on & 2 ? Math.min(5, (often >> 3) & 7) : undefined);
  }
  private get pause(): number {
    return 0.005 * 2 ** Math.min(17, this.memory[0x1d]! & 31);
  }

  protected override write(at: number, byte: number): void {
    this.settle();
    if (at === 0x7e) {
      if (byte === 0xb6) this.start();
      return;
    }
    if (at < 0x15 || at > 0x1f) return;
    this.memory[at] = byte;
    if (at === 0x1f) {
      this.warm.forget();
      this.press.forget();
    }
    if (at !== 0x1b && at !== 0x1c && at !== 0x1d) return;
    this.begun = this.site.now();
    this.done = 0;
    this.advice = undefined;
    // So many looks do not fit between two values: the chip reports an error and stays quiet.
    if (this.mode === 3 && this.long > this.pause) {
      this.memory[0x02]! |= 4;
      this.advice = { tr: `BMP3xx ölçmüyor: bir ölçüm ${Math.ceil(this.long * 1000)} ms sürüyor, ama ${this.pause * 1000} ms'de bir sonuç isteniyor. Oversampling değerini küçült ya da ODR için daha yavaş bir hız seç.`, en: `The BMP3xx does not measure: one measurement takes ${Math.ceil(this.long * 1000)} ms, but a value is wanted every ${this.pause * 1000} ms. Lower the oversampling or choose a slower ODR.` };
    }
  }

  protected override read(at: number): number {
    this.settle();
    const byte = this.memory[at]!;
    // Reading clears what was reported.
    if (at === 0x02 || at === 0x11) this.memory[at] = 0;
    if (at >= 0x04 && at <= 0x06) this.memory[0x03]! &= ~0x20;
    if (at >= 0x07 && at <= 0x09) this.memory[0x03]! &= ~0x40;
    return byte;
  }

  override act(): void {
    if (this.job('out') && this.memory[0x19]! & 0x40) this.settle();
  }

  private settle(): void {
    const { mode, long, pause } = this;
    if (!mode || !(this.memory[0x1b]! & 3) || (mode === 3 && long > pause)) return;
    const past = this.site.now() - this.begun;
    const rounds = past < long ? 0 : mode === 3 ? Math.floor((past - long) / pause) + 1 : 1;
    if (rounds <= this.done) return;
    this.lay(rounds - this.done);
    this.done = rounds;
    if (mode !== 3) this.memory[0x1b]! &= ~0x30;
  }

  private lay(rounds: number): void {
    const [on, often] = [this.memory[0x1b]!, this.memory[0x1c]!];
    const slow = 2 ** ((this.memory[0x1f]! >> 1) & 7);
    const put = (at: number, raw: number, setting: number) => {
      const step = 2 ** (slow > 1 ? 0 : 8 - Math.min(5, setting & 7));
      const n = Math.min(2 ** 24 - step, Math.round(raw / step) * step);
      this.memory.set([n & 255, (n >> 8) & 255, n >> 16], at);
      return n;
    };
    let raw = countFor(2 ** 24 - 1, this.warm.take(this.site.sense('celsius'), slow, rounds), (n) => smallCelsiusOf(OURS, n));
    if (on & 2) raw = put(0x07, raw, often >> 3);
    const warm = smallCelsiusOf(OURS, raw);
    const pascals = this.press.take(this.site.sense('hectopascal') * 100, slow, rounds);
    if (on & 1) put(0x04, countFor(2 ** 24 - 1, pascals, (n) => smallPascalsOf(OURS, n, warm)), often);
    this.memory[0x03]! |= (on & 1) << 5 | (on & 2) << 5;
    this.memory[0x11]! |= 8;
    if (this.memory[0x19]! & 0x40) this.tell(true);
  }

  /** Its pin for "a value is there". Without a memory of its own the signal is over at once, so it stays until the next value is read. */
  private tell(there: boolean): void {
    const pin = this.job('out');
    if (pin) this.site.drive(pin, there === !!(this.memory[0x19]! & 2) ? 'high' : 'low');
  }
}

export const BMP3 = { bmp388: Bmp3 };

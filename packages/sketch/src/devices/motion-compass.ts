import type { Text } from '@coff/catalog';
import type { Device } from './device.ts';
import { Asked, Lean } from './motion-lean.ts';

/** Both chips are sold on boards that look the same, and most programs know only one of them. */
const TRAP: Record<'real' | 'new', Text> = {
  new: { tr: 'Program HMC5883L çipini 0x1E adresinde arıyor, bu modülün üstünde ise QMC5883L var. Adresi 0x0D, yazmaçları da farklıdır. QMC5883LCompass kütüphanesini kullan.', en: 'The program looks for an HMC5883L at 0x1E, but this module carries a QMC5883L. Its address is 0x0D and its registers are different. Use the library QMC5883LCompass.' },
  real: { tr: 'Program QMC5883L çipini 0x0D adresinde arıyor, bu modülün üstünde ise HMC5883L var. Adresi 0x1E, yazmaçları da farklıdır. Adafruit HMC5883 Unified kütüphanesini kullan.', en: 'The program looks for a QMC5883L at 0x0D, but this module carries an HMC5883L. Its address is 0x1E and its registers are different. Use the library Adafruit HMC5883 Unified.' },
};

const ASLEEP: Text = { tr: 'QMC5883L beklemede, bu yüzden değerleri değişmez. setup içinde init() çağır ya da 0x09 yazmacına 0x1D yaz.', en: 'The QMC5883L is waiting, so its values do not change. Call init() in setup or write 0x1D to its register 0x09.' };
const HALF: Text = { tr: 'QMC5883L hep aynı değeri verir, çünkü altı baytın sonuncusu (0x05) okunmuyor. Üç ekseni birlikte oku.', en: 'The QMC5883L always gives the same values because the last of its six bytes (0x05) is not read. Read the three axes together.' };

/** Measurements a second. */
const RATES = [10, 50, 100, 200];

/** The QMC5883L, the compass on most blue modules of today. Its temperature is left out: it only says by how much it has changed. */
export class Qmc5883l extends Lean {
  private readonly asked = new Asked();
  private began = 0;
  private seen = 0;
  /** From the first value that is read to the last one nothing new comes in. */
  private held = false;
  private missed = false;
  private blocked = 0;

  override start(): void {
    this.settle();
    this.fresh({ 0x0d: 0xff });
    this.again();
    this.missed = false;
    this.advice = undefined;
  }
  private again(): void {
    this.began = this.site.now();
    this.seen = this.blocked = 0;
    this.held = false;
  }

  override beside(address: number): Device | undefined {
    if (this.asked.really(address, 0x1e)) this.advice = TRAP.new;
    return undefined;
  }

  private get count(): number {
    const set = this.memory[9]!;
    return (set & 3) === 1 ? Math.floor((this.site.now() - this.began) * RATES[(set >> 2) & 3]!) : 0;
  }

  protected override next(at: number): number {
    // With this bit it goes round from the status to the first value.
    return at === 6 && this.memory[0x0a]! & 0x40 ? 0 : super.next(at);
  }

  protected override write(at: number, byte: number): void {
    // The two places at the end are not in the data sheet, but some libraries write there and look whether it stayed.
    if (at < 9 || (at > 0x0b && at !== 0x20 && at !== 0x21)) return;
    if (at === 0x0a && byte & 0x80) return this.start();
    const before = this.memory[at];
    this.memory[at] = byte;
    if (at !== 9) return;
    if (before !== byte) this.again();
    if (byte & 3) this.advice = undefined;
  }

  protected override read(at: number): number {
    const { count, memory } = this;
    if (at === 6) {
      const state = (count > this.seen ? 1 : 0) | (this.missed || count > this.seen + 1 ? 4 : 0);
      this.missed = false;
      return state;
    }
    if (at > 5) return memory[at]!;
    if (count > this.seen) {
      if (this.held) {
        this.missed = true;
        if (++this.blocked > 5) this.advice = HALF;
      } else {
        const perGauss = memory[9]! & 0x10 ? 3000 : 12000;
        this.field().forEach((micro, i) => this.pairLow(2 * i, Math.round((micro / 100) * perGauss)));
        this.missed ||= count > this.seen + 1;
      }
      this.seen = count;
    }
    if (!(memory[9]! & 3)) this.advice = ASLEEP;
    this.held = at < 5;
    if (at === 5) {
      this.blocked = 0;
      if (this.advice === HALF) this.advice = undefined;
    }
    return memory[at]!;
  }

  override act(): void {
    const pin = this.job('out');
    if (pin !== undefined) this.site.drive(pin, !(this.memory[0x0a]! & 1) && this.count > this.seen ? 'high' : 'low');
  }
}

/** Steps for one gauss for each setting of the gain. */
const GAINS = [1370, 1090, 820, 660, 440, 390, 330, 230];
/** Measurements a second. The last setting is not allowed. */
const SPEEDS = [0.75, 1.5, 3, 7.5, 15, 30, 75, 15];
/** Seconds that a single measurement takes. */
const SINGLE = 0.006;
/** What the chip makes itself to test its three axes, in gauss. */
const TEST = [1.16, 1.16, 1.08];
/** Where the values of x, y and z lie: z stands between the other two. */
const PLACES = [3, 7, 5];

const ONCE: Text = { tr: 'HMC5883L bir kez ölçtü ve durdu, bu yüzden değerleri değişmez. Sürekli ölçmesi için 0x02 yazmacına 0 yaz.', en: 'The HMC5883L has measured once and stopped, so its values do not change. Write 0 to its register 0x02 to have it measure on and on.' };

/** The HMC5883L of Honeywell, the compass of the older modules. */
export class Hmc5883l extends Lean {
  private readonly asked = new Asked();
  private began = 0;
  private seen = 0;
  private told = 0;
  /** The gain of the measurement before a change also counts for the first one after it. */
  private gain = 1;
  private changed = 0;
  /** Which of the six bytes have been read. Until it is all of them nothing new comes in. */
  private taken = 0;
  private reads = 0;

  override start(): void {
    this.settle();
    // It wants to measure once and then rest. The last three places say H43.
    this.fresh({ 0: 0x10, 1: 0x20, 2: 1, 10: 0x48, 11: 0x34, 12: 0x33 });
    this.gain = 1;
    this.advice = undefined;
    this.again();
  }
  private again(): void {
    this.began = this.site.now();
    this.seen = this.told = this.changed = this.taken = this.reads = 0;
  }

  override beside(address: number): Device | undefined {
    if (this.asked.really(address, 0x0d)) this.advice = TRAP.real;
    return undefined;
  }

  private get count(): number {
    const passed = this.site.now() - this.began;
    const mode = this.memory[2]! & 3;
    if (mode === 0) return Math.max(0, Math.floor(passed * SPEEDS[(this.memory[0]! >> 2) & 7]!) - 1);
    return mode === 1 && passed >= SINGLE ? 1 : 0;
  }

  private measure(count: number): void {
    const set = (this.memory[1]! >> 5) & 7;
    if (count - this.changed > 1) this.gain = set;
    const test = [0, 1, -1, 0][this.memory[0]! & 3]!;
    const field = test ? TEST.map((v) => v * test) : this.field().map((micro) => micro / 100);
    field.forEach((gauss, i) => {
      const steps = Math.round(gauss * GAINS[this.gain]!);
      // A field that is too strong gives a value that nothing else can give.
      this.pair(PLACES[i]!, steps < -2048 || steps > 2047 ? -4096 : steps);
    });
    this.gain = set;
    this.seen = count;
    this.reads = 0;
  }

  protected override next(at: number): number {
    // After the last value it goes back to the first one.
    return at === 8 ? 3 : super.next(at);
  }

  protected override write(at: number, byte: number): void {
    if (at > 2) return;
    this.memory[at] = byte;
    if (at === 1) this.changed = this.count;
    else this.again();
    if (at === 2 && !(byte & 3)) this.advice = undefined;
  }

  protected override read(at: number): number {
    const { memory, count } = this;
    if (at === 2 && count && memory[2]! & 1) return 2;
    if (at === 9) return (count > this.seen ? 1 : 0) | (this.taken ? 2 : 0);
    if (at < 3 || at > 8) return at > 12 ? 0 : memory[at]!;
    if (!this.taken && count > this.seen) this.measure(count);
    this.taken |= 1 << (at - 3);
    if (this.taken === 63) this.taken = 0;
    // Somebody who reads the same measurement again and again waits for something that never comes.
    if (at === 3 && ++this.reads > 3 && memory[2]! & 3) this.advice = ONCE;
    return memory[at]!;
  }

  override act(): void {
    const pin = this.job('out');
    if (pin === undefined) return;
    // The line rests at high and goes down for a moment with each new measurement. The real one does so for 250 microseconds.
    const { count } = this;
    this.site.drive(pin, count > this.told ? 'low' : 'high');
    this.told = count;
  }
}

import type { Glow } from './device.ts';
import { Registers } from './measure-registers.ts';

/** Volts that the chip gets; every module makes them out of what it is given. The numbers for the pads are shares of them. */
const SUPPLY = 3.3;
/** Picofarads of a pad with nothing on it: those of the pin itself. And how many a finger adds, our choice. */
const [PAD, FINGER] = [15, 10];
/** How many measurements make one number. */
const TIMES = [4, 6, 10, 18];
const PADS = 12;
/** Places that may be written at any time: the switch for running and the eight pins that can do other things. */
const always = (at: number): boolean => at === 0x5e || (at >= 0x73 && at <= 0x7a) || at === 0x80;

/**
 * Feels fingers on up to twelve pads: MPR121. It charges each pad for a moment and looks how full it got; a
 * finger makes the pad larger, so the number falls. Left out: noticing a hand from a distance with the
 * thirteenth channel, and using the pads as pins for lights.
 */
export class Mpr121 extends Registers {
  /** What each pad shows without a finger. */
  private readonly rest = new Float64Array(PADS);
  /** How often in a row a pad looked different from what is known about it. */
  private readonly counts = new Uint8Array(PADS);
  private touched = 0;
  private news = false;
  private due = 0;

  override start(): void {
    this.reset();
    this.advice = undefined;
  }
  private reset(): void {
    this.fresh({ 0x5c: 0x10, 0x5d: 0x24 });
    this.rest.fill(0);
    this.counts.fill(0);
    this.touched = 0;
    this.tell(false);
  }

  /** Its address pin can also be connected to one of the two wires; that gives two more addresses. */
  override get ownAddress(): number | undefined {
    const { i2c, pins } = this.site.item;
    const leg = i2c?.legs?.[0];
    if (leg === undefined) return undefined;
    const near = this.site.others(leg);
    const on = (wire: string) => near.some((c) => c.device === this && pins.find((p) => p.id === c.pin)?.functions?.includes(wire));
    return on('I2C SDA') ? 0x5c : on('I2C SCL') ? 0x5d : undefined;
  }

  /** How many pads it looks at. 0: it rests. */
  private get many(): number {
    return Math.min(PADS, this.memory[0x5e]! & 15);
  }
  /** Seconds from one number to the next. */
  private get beat(): number {
    const way = this.memory[0x5d]!;
    return (2 ** (way & 7) * TIMES[(way >> 3) & 3]!) / 1000;
  }

  override act(): void {
    const now = this.site.now();
    if (!this.many || now < this.due) return;
    this.due = Math.max(this.due + this.beat, now);
    this.look(false);
  }

  /** Current in millionths of an ampere and time in millionths of a second that charge a pad: its own, or the same for all. */
  private charge(pad: number): number {
    const amps = this.memory[0x5f + pad]! & 63 || this.memory[0x5c]! & 63;
    const time = (this.memory[0x6c + (pad >> 1)]! >> (pad % 2 ? 4 : 0)) & 7 || this.memory[0x5d]! >> 5;
    return time ? amps * 2 ** (time - 2) : 0;
  }
  private measure(pad: number): number {
    const picofarads = PAD + (this.site.sense('pads') === pad + 1 ? FINGER : 0);
    // It cannot charge a pad higher than its supply.
    return Math.round(1024 * Math.min(SUPPLY - 0.7, this.charge(pad) / picofarads) / SUPPLY);
  }

  /** Looks at every pad. `first`: it starts to run and has to learn how a pad without a finger looks. */
  private look(first: boolean): void {
    const { memory, rest } = this;
    const lock = memory[0x5e]! >> 6;
    let touched = 0;
    for (let pad = 0; pad < this.many; pad++) {
      const now = this.measure(pad);
      if (first && lock >= 2) rest[pad] = lock === 2 ? now & ~31 : now;
      const was = (this.touched >> pad) & 1;
      const under = rest[pad]! - now;
      const is = was ? Number(!(under < memory[0x42 + 2 * pad]!)) : Number(under > memory[0x41 + 2 * pad]!);
      const patience = (memory[0x5b]! >> (was ? 4 : 0)) & 7;
      this.counts[pad] = is === was ? 0 : this.counts[pad]! + 1;
      const state = this.counts[pad]! > patience ? is : was;
      if (state !== was) this.counts[pad] = 0;
      if (!state && lock !== 1) rest[pad] = this.follow(rest[pad]!, now);
      touched |= state << pad;
      this.pairLow(4 + 2 * pad, now);
      memory[0x1e + pad] = rest[pad]! >> 2;
    }
    if (touched !== this.touched && !first) this.tell(true);
    this.touched = touched;
    this.pairLow(0, touched);
  }

  /**
   * What a pad looks like without a finger changes slowly with warmth and damp air, so the chip goes after
   * it: all the way when it is close, otherwise by a small step. Its waiting times are left out.
   */
  private follow(rest: number, now: number): number {
    const [most, step] = now > rest ? [this.memory[0x2b]! & 63, this.memory[0x2c]! & 63] : [this.memory[0x2f]! & 63, this.memory[0x30]! & 63];
    const gap = Math.abs(now - rest);
    return gap <= most ? now : rest + Math.sign(now - rest) * Math.min(step, gap);
  }

  /** Looks for a charge that fills an empty pad as far as the program wants. */
  private tune(): void {
    const goal = (this.memory[0x7f]! << 2) / 1024;
    for (let pad = 0; pad < this.many; pad++) {
      for (let time = 1; time <= 7; time++) {
        const amps = Math.floor((goal * SUPPLY * PAD) / 2 ** (time - 2));
        if (amps > 63) continue;
        this.memory[0x5f + pad] = Math.max(1, amps);
        const at = 0x6c + (pad >> 1);
        this.memory[at] = pad % 2 ? (this.memory[at]! & 0x0f) | (time << 4) : (this.memory[at]! & 0xf0) | time;
        break;
      }
    }
  }

  /** Its alarm pin goes to 0 when a finger comes or goes, and back when the program has looked. */
  private tell(news: boolean): void {
    if (this.news !== news) this.version++;
    this.news = news;
    const pin = this.job('out');
    // A resistor on the module makes the 1.
    if (pin !== undefined) this.site.drive(pin, news ? 'low' : 'high', SUPPLY);
  }

  /** Some modules have a light on that pin. */
  override light(): Glow | undefined {
    return { level: Number(this.news) };
  }

  protected override write(at: number, byte: number): void {
    if (at === 0x80) {
      if (byte === 0x63) this.reset();
      return;
    }
    if (this.many && !always(at)) {
      this.advice = { tr: 'Çip çalışırken ayarları değişmez. Önce 0x5E numaralı yere 0 yaz, ayarları değiştir, sonra yeniden çalıştır. Kütüphane bunu kendisi yapar.', en: 'The settings do not change while the chip is running. First write 0 to place 0x5E, change the settings, then start it again. The library does this by itself.' };
      return;
    }
    // What it has measured cannot be written, only how a pad looks without a finger.
    if (at < 0x1d) return;
    const ran = this.many;
    super.write(at, byte);
    if (at >= 0x1e && at < 0x1e + PADS) this.rest[at - 0x1e] = byte << 2;
    if (at !== 0x5e || ran || !this.many) return;
    if (this.memory[0x7b]! & 1) this.tune();
    this.look(true);
    this.due = this.site.now() + this.beat;
  }

  protected override read(at: number): number {
    if (at <= 1 && this.news) this.tell(false);
    if (at <= 1 && !this.many) this.advice = { tr: 'MPR121 daha dokunuşlara bakmıyor. Açılınca bekler; kütüphanenin begin() komutu onu çalıştırır.', en: 'The MPR121 is not looking for touches yet. After switching on it waits; begin() of the library starts it.' };
    return super.read(at);
  }
}

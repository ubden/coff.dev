import type { Cause, Chip, Nap } from './chip.ts';
import type { Flag, Part } from './part.ts';

/** Bits that protect others: whoever wants to change those has to do it within this many cycles. */
const SOON = 4;

/** What belongs to the chip as a whole: sleep, watchdog, the divider of the clock, the cause of the last reset, and the power switches of the parts. */
export class System implements Part {
  due = Infinity;
  at = Infinity;
  /** Sleep modes in which the crystal goes on, so that the chip is back at once. */
  ready = false;
  private readonly chip: Chip;
  private readonly flag: Flag;
  private readonly watch: string;
  /** Cycle until which a protected bit may be changed. */
  private open = { table: -1, clock: -1, watch: -1 };
  /** The setting of the watchdog, as its register has it. */
  private dog = 0;
  /** Microsecond at which it was calmed last. */
  private fed = 0;

  constructor(chip: Chip) {
    this.chip = chip;
    const { cpu } = chip;
    this.watch = chip.has('WDTCR') ? 'WDTCR' : 'WDTCSR';
    this.flag = chip.source('WDT');
    this.flag.took = () => {
      // With both bits set the interrupt comes first, and the next time the reset.
      if (this.dog & 8) this.dog &= ~64;
      this.flag.allow(!!(this.dog & 64));
    };
    chip.on(this.watch, (v) => this.setDog(v), () => this.dog | (this.flag.up ? 128 : 0));
    chip.on('CLKPR', (v) => this.divide(v));
    const status = chip.at('MCUSR');
    // Only a 0 does something here.
    cpu.writes[status] = (v) => (cpu.data[status]! &= v);
    this.control();
    cpu.onSleep = () => this.sleep();
    cpu.onReset = () => this.feed();
    for (const name of ['PRR', 'PRR0', 'PRR1']) if (chip.has(name)) chip.on(name, (v) => this.power(name, v));
    if (chip.has('OSCCAL')) chip.on('OSCCAL', (v) => {
      cpu.data[chip.at('OSCCAL')] = v;
      if (v !== FACTORY) chip.missing('OSCCAL', 'Program OSCCAL ile çipin iç saatini ayarlıyor. Buradaki saat zaten tam doğru çalışır, ayar bir şey değiştirmez.', 'The program trims the clock inside the chip with OSCCAL. The clock here is exact anyway, so this changes nothing.');
    });
    if (chip.has('USBCON')) chip.on('USBCON', (v) => {
      cpu.data[chip.at('USBCON')] = v;
      if (v & 128) chip.missing('USBCON', 'Program çipin içindeki USB bölümünü açtı (USBCON). Bu bölüm burada yok: bilgisayar kartı bir aygıt olarak görmez, Serial ile yazılanlar gelmez. Pinler ve çipin geri kalanı çalışır. Yazı için Serial1 kullan: TX1 ve RX1 pinleri.', 'The program switched on the USB part inside the chip (USBCON). That part is not built here: the computer does not see the board as a device, and nothing written with Serial arrives. The pins and the rest of the chip work. For text use Serial1: the pins TX1 and RX1.');
    });
    chip.parts.push(this);
  }

  reset(): void {
    const { chip } = this;
    const { data } = chip.cpu;
    const bit: Record<Cause, number> = { power: 1, button: 2, watchdog: 8 };
    data[chip.at('MCUSR')] = (chip.cause === 'power' ? 0 : this.causes) | bit[chip.cause];
    this.causes = data[chip.at('MCUSR')]!;
    if (chip.has('OSCCAL')) data[chip.at('OSCCAL')] = FACTORY;
    this.open = { table: -1, clock: -1, watch: -1 };
    chip.table = 0;
    // After its own reset the watchdog goes on, at its fastest.
    this.dog = chip.cause === 'watchdog' ? 8 : 0;
    this.fed = chip.now;
    this.plan();
  }
  /** What MCUSR held when the chip stopped. The program may have cleared it. */
  private causes = 0;

  /** MCUCR: pull-ups, and where the table of the interrupts lies. */
  private control(): void {
    const { chip } = this;
    const { cpu } = chip;
    const at = chip.at('MCUCR');
    const pud = chip.bit('PUD')!.bit;
    const before = cpu.writes[at];
    cpu.writes[at] = (v) => {
      if (chip.bit('IVSEL')) {
        if (v & 1 && !(v & 2)) this.open.table = cpu.cycles + SOON;
        else if (v & 2 && !(v & 1) && cpu.cycles <= this.open.table) chip.table = chip.plan.words - chip.plan.boot / 2;
        else if (!(v & 3) && cpu.cycles <= this.open.table) chip.table = 0;
        v = (v & ~2) | (chip.table ? 2 : 0);
      }
      if (before) before(v, at);
      else cpu.data[at] = v;
      chip.pins.pull(!(v & (1 << pud)));
    };
  }

  /** CLKPR: first its highest bit alone, then within four cycles the divisor. */
  private divide(v: number): void {
    const { chip } = this;
    const { cpu } = chip;
    const at = chip.at('CLKPR');
    if (v === 128) this.open.clock = cpu.cycles + SOON;
    else if (!(v & 128) && cpu.cycles <= this.open.clock) {
      const n = Math.min(v & 15, 8);
      cpu.data[at] = n;
      chip.pace(2 ** n);
      this.open.clock = -1;
    }
  }

  private power(name: string, v: number): void {
    const { chip } = this;
    const at = chip.at(name);
    const before = chip.cpu.data[at]!;
    for (const t of chip.timers) t.come();
    chip.cpu.data[at] = v;
    if (v !== before) for (const t of chip.timers) t.clock();
  }

  // The watchdog

  private setDog(v: number): void {
    const { chip } = this;
    const { cpu } = chip;
    if (v & cpu.mask & 128) this.flag.clear();
    const now = cpu.cycles;
    const free = now <= this.open.watch;
    let dog = this.dog;
    if (v & 16 && v & 8) this.open.watch = now + SOON;
    else if (free) this.open.watch = -1;
    if (free && !(v & 16)) dog = (dog & ~0x2f) | (v & 0x2f);
    // Switching it on needs no key, switching it off does.
    else dog |= v & 8;
    if (cpu.data[chip.at('MCUSR')]! & 8) dog |= 8;
    dog = (dog & ~64) | (v & 64);
    if ((dog ^ this.dog) & 0x27) this.fed = Math.min(this.fed + this.period, chip.now);
    if (!(this.dog & 72) && dog & 72) this.fed = chip.now;
    this.dog = dog;
    this.flag.allow(!!(dog & 64));
    this.plan();
  }
  /** Microseconds it waits: 16 ms, and twice as long with each step. */
  private get period(): number {
    return 16_000 * 2 ** Math.min((this.dog & 7) | ((this.dog & 32) >> 2), 9);
  }
  private feed(): void {
    this.fed = this.chip.now;
    this.plan();
  }
  private plan(): void {
    this.at = this.dog & 72 ? this.fed + this.period : Infinity;
    this.chip.think();
  }
  act(): void {
    this.fed = this.chip.now;
    this.plan();
    if (this.dog & 64) this.flag.raise();
    else {
      this.causes = this.chip.cpu.data[this.chip.at('MCUSR')]!;
      this.chip.reset('watchdog');
      this.chip.outside.note('watchdog', 'Bekçi (watchdog) zamanında sakinleştirilmediği için çipi yeniden başlattı. Program "wdr" komutunu (wdt_reset) daha sık çalıştırmalı.', 'The watchdog restarted the chip because nobody calmed it in time. The program should use "wdr" (wdt_reset) more often.');
    }
  }

  // Sleep

  private sleep(): void {
    const { chip } = this;
    if (!chip.is('SE')) return;
    const mode = (['SM2', 'SM1', 'SM0'] as const).reduce((m, b) => m * 2 + Number(chip.is(b)), 0);
    const nap: Nap = mode === 0 ? 'idle' : mode === 1 ? 'quiet' : 'deep';
    // Standby keeps the crystal going.
    this.ready = mode === 6 || mode === 7;
    if (!(chip.cpu.sreg & 128)) chip.outside.note('sleep without interrupts', 'Program kesmeler kapalıyken uyudu (cli). Onu artık yalnız RESET uyandırır. "sleep" komutundan önce "sei" yaz.', 'The program went to sleep while interrupts are off (cli). Now only RESET wakes it. Put "sei" in front of "sleep".');
    chip.sleep(nap);
  }
}

/** What the maker writes into OSCCAL. It differs from chip to chip. */
const FACTORY = 0x9f;

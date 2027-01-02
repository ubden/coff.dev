import type { Chip } from './chip.ts';
import { pinOf } from './chips.ts';
import type { Hand, Spi } from './outside.ts';
import type { Flag, Part } from './part.ts';

const turned = (v: number): number => {
  let r = 0;
  for (let i = 0; i < 8; i++) r |= ((v >> i) & 1) << (7 - i);
  return r;
};

/** SPI, as the one that gives the clock or as one that follows another board. */
export class SpiPort implements Part {
  due = Infinity;
  private readonly chip: Chip;
  private readonly flag: Flag;
  private control = 0;
  private double = false;
  /** The byte that comes in, and the one that the program can read. */
  private coming = 0;
  private got = 0;
  /** What goes back to another board next. */
  private next = 0;
  /** A byte was written while another one was on its way. */
  private crash = false;
  /** The flag was seen, so the next use of SPDR clears it. */
  private seen = false;
  private following = false;
  /** Where somebody looks at the single bits: the byte on its way, the edges of the clock that are left, and the cycles between two of them. */
  private byte = 0;
  private edges = 0;
  private half = 0;
  private bit: Hand;
  private readonly lines: { ss: number; mosi: number; miso: number; sck: number };

  constructor(chip: Chip) {
    this.chip = chip;
    const { pins } = chip.plan;
    this.lines = { ss: pinOf(pins['SS']!), mosi: pinOf(pins['MOSI']!), miso: pinOf(pins['MISO']!), sck: pinOf(pins['SCK']!) };
    this.flag = chip.source('SPI_STC');
    chip.on('SPCR', (v) => this.setup(v), () => this.control);
    chip.on('SPSR', (v) => (this.double = !!(v & 1)), () => {
      this.seen = this.flag.up;
      return (this.flag.up ? 128 : 0) | (this.crash ? 64 : 0) | Number(this.double);
    });
    chip.view('SPSR', () => (this.flag.up ? 128 : 0) | (this.crash ? 64 : 0) | Number(this.double));
    chip.view('SPDR', () => this.got);
    chip.on('SPDR', (v) => this.write(v), () => {
      this.look();
      return this.got;
    });
    chip.parts.push(this);
  }
  reset(): void {
    Object.assign(this, { due: Infinity, double: false, coming: 0, got: 0, next: 0, crash: false, seen: false, edges: 0, bit: undefined });
    this.setup(0);
  }
  private look(): void {
    if (!this.seen) return;
    this.seen = this.crash = false;
    this.flag.clear();
  }
  private get leads(): boolean {
    return !!(this.control & 16);
  }

  private setup(v: number): void {
    const { chip, lines } = this;
    const { pins } = chip;
    const on = !!(v & 64);
    // Somebody else wants to lead: with SS as an input at 0 this chip gives the lead away.
    if (on && v & 16 && !pins.out(lines.ss) && pins.level(lines.ss) === 0) {
      v &= ~16;
      this.flag.raise();
      chip.outside.note('spi ss', `SPI başlarken SS pini (${pins.name(lines.ss)}) giriş ve 0 idi. O zaman çip yöneten değil dinleyen olur. SS pinini çıkış yap.`, `SS (${pins.name(lines.ss)}) was an input at 0 when SPI started. The chip then becomes the one that listens. Make SS an output.`);
    }
    this.control = v;
    this.flag.allow(!!(v & 128));
    const leads = on && this.leads;
    const listens = on && !this.leads;
    const out = (hand: () => Hand) => (pin: number) => (pins.out(pin) ? hand() : undefined);
    const input = (pin: number): Hand => (pins.out(pin) ? undefined : pins.plain(pin));
    pins.own(lines.sck, leads ? out(() => (!!(this.control & 8) !== !!(this.edges & 1) ? 'high' : 'low')) : listens ? input : undefined);
    pins.own(lines.mosi, leads ? out(() => this.bit ?? pins.plain(lines.mosi)) : listens ? input : undefined);
    pins.own(lines.miso, leads ? input : undefined);
    if (listens !== this.following) {
      this.following = listens;
      const self = this;
      const peer: Parameters<Spi['follow']>[0] = {
        get mode() {
          return (self.control >> 2) & 3;
        },
        begin: () => (this.control & 32 ? turned(this.next) : this.next),
        end: (byte) => {
          if (this.flag.up) chip.outside.note('spi late', 'SPI ile gelen bir bayt kayboldu: program öncekini SPDR yazmacından okumadan yenisi geldi.', 'A byte that came over SPI is lost: the next one arrived before the program had read it from SPDR.');
          this.got = this.next = this.control & 32 ? turned(byte) : byte;
          this.seen = false;
          this.flag.raise();
        },
      };
      chip.outside.spi.follow(listens ? peer : undefined);
    }
  }

  private write(v: number): void {
    const { chip } = this;
    this.look();
    if (!(this.control & 64)) return;
    if (!this.leads) return void (this.next = v);
    if (this.due < Infinity) return void (this.crash = true);
    const divisor = [4, 16, 64, 128][this.control & 3]! / (this.double ? 2 : 1);
    const low = !!(this.control & 32);
    this.byte = low ? turned(v) : v;
    const back = chip.outside.spi.swap(this.byte, chip.hertz / divisor, (this.control >> 2) & 3);
    this.coming = low ? turned(back) : back;
    if (chip.outside.spi.bits?.()) {
      this.half = divisor / 2;
      this.edges = 16;
      if (!(this.control & 4)) this.put(7);
      this.due = chip.cycle + this.half;
    } else this.due = chip.cycle + 8 * divisor;
    chip.think();
  }
  /** A bit gets onto the line. */
  private put(n: number): void {
    this.bit = this.byte & (1 << n) ? 'high' : 'low';
    this.show(this.lines.mosi);
  }
  private show(pin: number): void {
    const { pins, outside } = this.chip;
    outside.spi.move?.(() => pins.update(pin));
  }
  /** The next edge of the clock. With CPHA the first of the two puts the bit there and the second one reads it, without it is the other way round. */
  private turn(): void {
    const { chip, lines, edges } = this;
    const n = (edges - 1) >> 1;
    const first = !(edges & 1);
    const late = !!(this.control & 4);
    // What is read stood there before the edge, which makes the other side go on to its next bit.
    if (first !== late && !chip.pins.level(lines.miso) && chip.outside.spi.held?.()) this.coming &= ~(1 << (this.control & 32 ? 7 - n : n));
    this.edges--;
    this.show(lines.sck);
    if (first !== late) return;
    if (late) this.put(n);
    else if (n) this.put(n - 1);
  }
  act(): void {
    if (this.edges) {
      this.turn();
      if (this.edges) {
        this.due += this.half;
        return;
      }
    }
    this.due = Infinity;
    this.got = this.coming;
    this.seen = false;
    this.flag.raise();
  }
}

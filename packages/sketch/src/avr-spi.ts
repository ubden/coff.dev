import type { Chip, Machine } from './machine.ts';
import { selected, type SpiPeer } from './peers.ts';

/** The SPI part of the small chips when another board gives the clock (SPCR without MSTR). */
export class SpiFollower implements SpiPeer {
  /** The smallest bit goes first (DORD). */
  low = false;
  mode = 0;
  private readonly m: Machine;
  private readonly pins: Chip['lines'];
  /** What SPDR gives when it is read, the flag SPIF, and the moment from which on a function for the interrupt gets to it. */
  private readonly spi: { got: number; ready: boolean; from: number };
  private readonly changed: () => void;
  /** What goes out next. Without a new byte in SPDR the last one that came in goes back. */
  private next = 0;
  /** A byte is on its way. */
  private busy = false;

  constructor(m: Machine, pins: Chip['lines'], spi: { got: number; ready: boolean; from: number }, changed: () => void) {
    this.m = m;
    this.pins = pins;
    this.spi = spi;
    this.changed = changed;
    m.world.bus.follow?.({ clock: pins.sck!, hears: pins.mosi!, speaks: pins.miso, select: pins.ss }, this);
  }
  leave(): void {
    this.m.world.bus.follow?.({ clock: this.pins.sck!, hears: this.pins.mosi!, speaks: this.pins.miso, select: this.pins.ss }, undefined);
  }

  /** The program writes SPDR. In the middle of a byte that comes to nothing (WCOL). */
  put(byte: number): void {
    if (!this.busy) this.next = byte;
  }

  chosen(): boolean {
    return selected(this.m, this.pins.ss);
  }
  begin(): number {
    this.busy = true;
    return this.low ? turned(this.next) : this.next;
  }
  end(byte: number): void {
    const { spi, m } = this;
    this.busy = false;
    const got = this.low ? turned(byte) : byte;
    if (spi.ready) m.world.note('spi late', `SPI ile gelen bir bayt kayboldu: program öncekini SPDR'den okumadan yenisi geldi. Bu kart her bayt için birkaç mikrosaniye ister: diğer kart iki bayt arasında delayMicroseconds(20); ile beklesin.`, `A byte that came over SPI is lost: the next one arrived before the program had read it from SPDR. This board needs a few microseconds for each byte: the other board should wait with delayMicroseconds(20); between two bytes.`);
    spi.got = this.next = got;
    spi.ready = true;
    // The jump takes 4 cycles and more, and the function first puts the registers away: about 24 cycles until it reads the byte.
    spi.from = m.time + 1.5;
    this.changed();
  }
}

export const turned = (v: number): number => Array.from({ length: 8 }, (_, i) => ((v >> i) & 1) << (7 - i)).reduce((a, b) => a | b, 0);

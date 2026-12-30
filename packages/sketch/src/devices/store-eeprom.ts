import type { Text } from '@coff/catalog';
import { Device, type Site } from './device.ts';
import { LeggedChip } from './store-chip.ts';
import { Ds3231 } from './tools-clock.ts';

/** What the memory chips of the 24 family have in common: two bytes for the place, then the bytes to store. */
class Cells {
  readonly bytes: Uint8Array;
  private readonly page: number;
  /** Seconds for storing a page. */
  private readonly time: number;
  private place = 0;
  /** Second at which the last page is stored. */
  private ready = 0;

  constructor(size: number, page: number, time: number) {
    this.bytes = new Uint8Array(size).fill(255);
    this.page = page;
    this.time = time;
  }

  start(): void {
    this.place = 0;
    this.ready = 0;
  }
  busy = (now: number): boolean => now < this.ready;

  receive(bytes: readonly number[], now: number, locked: boolean): void {
    if (bytes.length < 2) return;
    this.place = (bytes[0]! * 256 + bytes[1]!) % this.bytes.length;
    const values = bytes.slice(2);
    // A protected chip nods to everything and keeps nothing.
    if (!values.length || locked) return;
    const from = this.place - (this.place % this.page);
    for (const value of values) {
      this.bytes[this.place] = value;
      // Behind the last place of a page comes its first one again.
      this.place = from + ((this.place + 1) % this.page);
    }
    this.ready = now + this.time;
  }

  request(count: number): number[] {
    return Array.from({ length: count }, () => {
      const byte = this.bytes[this.place]!;
      this.place = (this.place + 1) % this.bytes.length;
      return byte;
    });
  }
}

const WAIT = (ms: number): Text => ({
  tr: `Bellek çipi son yazılanı saklarken cevap vermez. Her yazmadan sonra bekle: delay(${ms});`,
  en: `The memory chip does not answer while it stores what was written last. Wait after each write: delay(${ms});`,
});

/** The memory chip 24LC256: 32,768 bytes in pages of 64. */
export class Memory24lc256 extends LeggedChip {
  protected readonly share = 0.7;
  private readonly memory = new Cells(32768, 64, 5e-3);
  readonly cells = this.memory.bytes;

  override start(): void {
    this.memory.start();
  }
  protected get busy(): boolean {
    const busy = this.memory.busy(this.site.now());
    this.advice = busy ? WAIT(5) : undefined;
    return busy;
  }
  override receive(bytes: readonly number[]): boolean {
    const pin = this.job('protect');
    const locked = pin !== undefined && this.bit(pin) === 1;
    if (locked && bytes.length > 2) this.advice = { tr: 'Bellek çipi yazılanı saklamıyor, çünkü WP bacağı VCC\'ye bağlı. Yazmak için WP\'yi GND\'ye bağla.', en: 'The memory chip does not store what is written, because its leg WP is at VCC. Connect WP to GND to write.' };
    this.memory.receive(bytes, this.site.now(), locked);
    this.version++;
    return true;
  }
  override request(count: number): number[] {
    return this.memory.request(count);
  }
}

/** The memory AT24C32 that sits next to the clock DS3231: 4096 bytes in pages of 32. */
class Memory24c32 extends Device {
  private readonly memory = new Cells(4096, 32, 10e-3);
  readonly cells = this.memory.bytes;
  /** The clock of the whole module, which the desk may have moved by now. */
  private readonly now: () => number;

  constructor(site: Site, now: () => number) {
    super(site);
    this.now = now;
  }

  override start(): void {
    this.memory.start();
  }
  get busy(): boolean {
    return this.memory.busy(this.now());
  }
  override receive(bytes: readonly number[]): boolean {
    this.memory.receive(bytes, this.now(), false);
    return true;
  }
  override request(count: number): number[] {
    return this.memory.request(count);
  }
}

/** Address of the memory while its three bridges on the module are open. */
const MEMORY = 0x57;

/** A module with the clock DS3231 and a memory chip of its own at a second address. */
export class ClockModule extends Ds3231 {
  private readonly chip: Memory24c32;
  readonly cells: Uint8Array;

  constructor(site: Site) {
    super(site);
    this.chip = new Memory24c32(site, () => this.site.now());
    this.cells = this.chip.cells;
  }

  override start(): void {
    super.start();
    this.chip.start();
  }

  /** The chip that answers at another address than the clock. */
  override beside(address: number): Device | undefined {
    const busy = address === MEMORY && this.chip.busy;
    this.advice = busy ? WAIT(10) : undefined;
    return address === MEMORY && !busy ? this.chip : undefined;
  }
}

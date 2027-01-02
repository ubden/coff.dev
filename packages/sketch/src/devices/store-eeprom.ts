import type { Text } from '@coff/catalog';
import { Device, type Site } from './device.ts';
import { LeggedChip } from './store-chip.ts';

/** What the memory chips of the 24 family have in common: the place in two bytes, or in one where that is enough, then the bytes to store. */
class Cells {
  readonly bytes: Uint8Array;
  /** Bytes that say the place, before the ones to store. */
  readonly head: number;
  private readonly page: number;
  /** Seconds for storing a page. */
  private readonly time: number;
  private place = 0;
  /** Second at which the last page is stored. */
  private ready = 0;

  constructor(size: number, page: number, time: number) {
    this.bytes = new Uint8Array(size).fill(255);
    this.head = size > 2048 ? 2 : 1;
    this.page = page;
    this.time = time;
  }

  start(): void {
    this.place = 0;
    this.ready = 0;
  }
  busy = (now: number): boolean => now < this.ready;

  /** `piece`: the small ones have several addresses, and each of them stands for 256 more bytes. */
  receive(bytes: readonly number[], now: number, locked: boolean, piece = 0): void {
    const { head } = this;
    if (bytes.length < head) return;
    this.place = (head === 2 ? bytes[0]! * 256 + bytes[1]! : piece * 256 + bytes[0]!) % this.bytes.length;
    const values = bytes.slice(head);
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

const WAIT = (ms: number, head: number): Text => ({
  // Programs for larger chips send two bytes for the place, and a small one stores the second of them.
  tr: `Bellek çipi son yazılanı saklarken cevap vermez.${head === 1 ? ' Bu küçük çip yer için tek bayt ister. İki bayt gönderirsen ikincisini veri sanıp saklar.' : ''} Her yazmadan sonra ${ms} milisaniye bekle.`,
  en: `The memory chip does not answer while it stores what was written last.${head === 1 ? ' This small chip wants a single byte for the place. If you send two, it takes the second one for data and stores it.' : ''} Wait ${ms} milliseconds after each write.`,
});

/** One of the further addresses of a small memory. */
class Piece extends Device {
  private readonly all: Memory24;
  private readonly piece: number;
  constructor(all: Memory24, piece: number) {
    super(all.site);
    this.all = all;
    this.piece = piece;
  }
  override receive(bytes: readonly number[]): boolean {
    const good = this.all.receive(bytes, this.piece);
    this.advice = this.all.advice;
    return good;
  }
  override request(count: number): number[] {
    return this.all.request(count);
  }
}

/** The 24LC256 holds 32,768 bytes in pages of 64. */
const LARGE = { bytes: 32768, page: 64, milliseconds: 5 };

/** A memory chip of the 24 family, alone or beside a clock. The catalogue says how large it is. */
export class Memory24 extends LeggedChip {
  protected readonly share = 0.7;
  private readonly memory: Cells;
  private readonly wait: Text;
  private readonly pieces: readonly Piece[];
  readonly cells: Uint8Array;

  constructor(site: Site) {
    super(site);
    const { bytes, page, milliseconds, addresses = 1 } = { ...LARGE, ...site.item.works?.stores };
    this.pieces = Array.from({ length: addresses - 1 }, (_, i) => new Piece(this, i + 1));
    this.memory = new Cells(bytes, page, milliseconds / 1000);
    this.wait = WAIT(milliseconds, this.memory.head);
    this.cells = this.memory.bytes;
  }

  override start(): void {
    this.memory.start();
  }
  protected get busy(): boolean {
    const busy = this.memory.busy(this.site.now());
    this.advice = busy ? this.wait : undefined;
    return busy;
  }
  /** It sits at several addresses in a row, where the chip is a small one. */
  override beside(address: number): Device | undefined {
    if (!this.pieces.length || this.busy) return undefined;
    return this.pieces[address - Number(this.ownAddress ?? this.site.item.i2c!.addresses[0]) - 1];
  }
  override receive(bytes: readonly number[], piece = 0): boolean {
    const pin = this.job('protect');
    const locked = pin !== undefined && this.bit(pin) === 1;
    if (locked && bytes.length > this.memory.head) this.advice = { tr: 'Bellek çipi yazılanı saklamıyor, çünkü WP bacağı VCC\'ye bağlı. Yazmak için WP\'yi GND\'ye bağla.', en: 'The memory chip does not store what is written, because its leg WP is at VCC. Connect WP to GND to write.' };
    this.memory.receive(bytes, this.site.now(), locked, piece);
    this.version++;
    return true;
  }
  override request(count: number): number[] {
    return this.memory.request(count);
  }
}

import type { Item } from '@coff/catalog';
import { Device } from './device.ts';

/** Bits for movements to the left, right, down and up over the chip, then nearer, away, clockwise and the other way. */
const [LEFT, RIGHT, DOWN, UP] = [1, 2, 4, 8];
/** What a hand does over the part, in the order of the sense: each movement a quarter turn further than the one before. */
const TURNS = [UP, RIGHT, DOWN, LEFT];
/** How often a wave goes back and forth. The chip counts it; how often is our choice. */
const WAVES = 3;
/** Volts that the chip gets. */
const SUPPLY = 3.3;

/** Quarter turns by which the chip sits turned on its board, as it is drawn there. */
function turned(item: Item): number {
  for (const shape of item.drawing) if ('id' in shape && shape.id === 'sensor' && 'rot' in shape) return (((shape.rot ?? 0) / 90) % 4 + 4) % 4;
  return 0;
}

/**
 * Sees which way a hand moves: PAJ7620U2. A light that nobody can see shines on the hand and a tiny camera
 * looks at it. Which way is up depends on how the chip sits on the board. Left out: following a finger
 * (cursor mode), feeling only that something is near, and what it knows about the size of the hand.
 */
export class Paj7620 extends Device {
  /** Two books of places; the byte at 0xEF chooses one. */
  private readonly books = [new Uint8Array(256), new Uint8Array(256)];
  private book = 0;
  private place = 0;
  private awake = true;
  /** What the hand did last, and what it does while the next picture is not finished. */
  private hand = 0;
  private coming: { hand: number; at: number } | undefined;
  /** Second at which the hand was gone. */
  private gone = 0;

  override start(): void {
    const [first, second] = this.books as [Uint8Array, Uint8Array];
    first.fill(0);
    second.fill(0);
    for (const [at, value] of [[0x00, 0x20], [0x01, 0x76], [0x02, 0x01], [0x40, 0x01], [0x41, 0xff], [0x42, 0xff]] as const) first[at] = value;
    second[0x04] = 0x30;
    second[0x65] = 0xb4;
    this.book = this.place = this.hand = 0;
    this.awake = true;
    this.coming = undefined;
    this.gone = -1;
    this.advice = undefined;
    this.tell();
  }

  private get runs(): boolean {
    return this.awake && this.books[1]![0x72]! % 2 === 1;
  }
  /** Seconds from one picture to the next: about 120 in a second, or 240. */
  private get beat(): number {
    return (77 + this.books[1]![0x65]! + 256 * this.books[1]![0x66]!) * 32e-6;
  }

  override feel(): void {
    const hand = this.site.sense('gesture');
    if (hand === this.hand) return;
    if (this.hand && !hand) this.gone = this.site.now();
    this.hand = hand;
    if (hand) this.coming = { hand, at: this.site.now() + this.beat };
  }

  override act(): void {
    const { coming } = this;
    if (!coming || this.site.now() < coming.at) return;
    this.coming = undefined;
    if (!this.runs) return;
    const first = this.books[0]!;
    if (coming.hand === 9) {
      first[0x44]! |= 1 & first[0x42]!;
      first[0xb7] = WAVES;
    } else first[0x43]! |= this.seen(coming.hand) & first[0x41]!;
    this.tell();
  }

  /** The bit for a movement, by how the chip sits and which way round it takes the picture. */
  private seen(hand: number): number {
    // Nearer, away, clockwise and the other way round look the same however the chip sits.
    let bit = hand > 4 ? 1 << (hand - 1) : TURNS[(([0, 2, 3, 1][hand - 1] as number) - turned(this.site.item) + 4) % 4]!;
    const mirror = this.books[1]![0x04]! & 3;
    const swap = (a: number, b: number) => void (bit = bit === a ? b : bit === b ? a : bit);
    if (mirror & 1) swap(DOWN, UP);
    // The usual settings turn the picture over in this direction, so that is how it is meant.
    if (!(mirror & 2)) swap(LEFT, RIGHT);
    if (mirror === 0 || mirror === 3) swap(64, 128);
    return bit;
  }

  /** The alarm pin is 0 from a movement until the program has read it. */
  private tell(): void {
    const pin = this.job('out');
    const first = this.books[0]!;
    if (pin === undefined) return;
    const news = first[0x43]! !== 0 || first[0x44]! !== 0;
    // A resistor on the module makes the 1.
    this.site.drive(pin, news === ((first[0x40]! & 16) !== 0) ? 'high' : 'low', SUPPLY);
  }

  override receive(bytes: readonly number[]): boolean {
    this.awake = true;
    if (!bytes.length) return true;
    this.place = bytes[0]!;
    for (const byte of bytes.slice(1)) {
      const at = this.place;
      this.place = (at + 1) & 255;
      if (at === 0xef) this.book = byte & 1;
      else if (!this.book && at === 0x03) this.awake = (byte & 1) === 1;
      // The numbers of the chip and what it has seen cannot be written.
      else if (this.book || (at > 0x03 && at !== 0x43 && at !== 0x44)) this.books[this.book]![at] = byte;
    }
    this.tell();
    return true;
  }

  override request(count: number): number[] {
    return Array.from({ length: count }, () => {
      const at = this.place;
      this.place = (at + 1) & 255;
      if (this.book) return this.books[1]![at]!;
      const first = this.books[0]!;
      if (at === 0xb8) return this.hand || this.gone < 0 ? (this.hand ? 0 : 255) : Math.min(255, Math.floor((this.site.now() - this.gone) / this.beat));
      const byte = first[at]!;
      if (at !== 0x43 && at !== 0x44) return byte;
      if (!this.runs) this.advice = { tr: 'PAJ7620U2 daha çalışmıyor, el hareketlerini görmez. Kütüphanenin begin() ya da paj7620Init() komutu onu çalıştırır.', en: 'The PAJ7620U2 is not running yet, so it sees no movements. begin() or paj7620Init() of the library starts it.' };
      if (first[0x40]! & 1) first[at] = 0;
      this.tell();
      return byte;
    });
  }
}

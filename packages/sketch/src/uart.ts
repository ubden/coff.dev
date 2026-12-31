/** Speeds that differ by less than this share still understand each other. */
const CLOSE = 0.045;

/** A pin that listens to a serial line. Bytes come in one after the other, as fast as the line allows. */
export class Ear {
  /** Bits in a second that it expects. */
  readonly baud: number;
  /** Bytes that wait for the program. What comes on top is lost. */
  private readonly room: number;
  private readonly here: number[] = [];
  private readonly coming: { byte: number; at: number }[] = [];
  /** Speed of somebody who talks faster or slower than expected. */
  odd: number | undefined;
  /** Bytes for which there was no room. */
  lost = 0;

  private readonly now: () => number;

  /** `now`: the second it is for whoever listens. */
  constructor(baud: number, room: number, now: () => number) {
    this.baud = baud;
    this.room = room;
    this.now = now;
  }

  /** Somebody sends bytes from this second on. */
  hear(bytes: string, baud: number, at: number): void {
    const fits = Math.abs(baud / this.baud - 1) < CLOSE;
    if (!fits) this.odd = baud;
    let time = Math.max(at, this.coming.at(-1)?.at ?? 0);
    for (let i = 0; i < bytes.length; i++) {
      time += 10 / baud;
      const byte = bytes.charCodeAt(i) & 255;
      if (fits) this.coming.push({ byte, at: time });
      // At another speed the bits fall into the wrong places. Slower ones are read several times, quick ones get lost.
      else for (let n = baud < this.baud ? Math.min(4, Math.round(this.baud / baud)) : i % Math.max(1, Math.round(baud / this.baud)) ? 0 : 1; n > 0; n--) this.coming.push({ byte: (byte * 37 + n * 83) & 255 & (n % 2 ? 0xf8 : 0xff), at: time });
    }
  }

  /** Seconds until the next byte has come in. Infinity: nobody sends anything. */
  get soon(): number {
    const [next] = this.coming;
    return next ? Math.max(0, next.at - this.now()) : Infinity;
  }

  /** The bytes that have come in. Whoever reads them takes them out of the list. */
  bytes(): number[] {
    const now = this.now();
    while (this.coming.length && this.coming[0]!.at <= now) {
      const { byte } = this.coming.shift()!;
      if (this.here.length < this.room) this.here.push(byte);
      else this.lost++;
    }
    return this.here;
  }
}

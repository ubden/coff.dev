/** How a serial line packs its bytes: `8N1` is 8 bits, no check bit and 1 stop bit. */
export class Format {
  readonly data: number;
  /** The check bit makes the number of ones even or odd. */
  readonly check: 'N' | 'E' | 'O';
  readonly stop: number;
  constructor(data = 8, check: 'N' | 'E' | 'O' = 'N', stop = 1) {
    this.data = data;
    this.check = check;
    this.stop = stop;
  }
  /** Bits that go by for one byte, with the one that begins it. */
  get bits(): number {
    return 1 + this.data + (this.check === 'N' ? 0 : 1) + this.stop;
  }
  /** As programs write it. */
  get name(): string {
    return `SERIAL_${this.data}${this.check}${this.stop}`;
  }
  /** A receiver only looks at the first stop bit, so their number is no matter. */
  same(other: Format): boolean {
    return this.data === other.data && this.check === other.check;
  }
  /** The levels of the line for one byte. */
  levels(byte: number): number[] {
    const bits = Array.from({ length: this.data }, (_, i) => (byte >> i) & 1);
    const odd = bits.reduce((sum, b) => sum ^ b, 0);
    return [0, ...bits, ...(this.check === 'N' ? [] : [this.check === 'E' ? odd : odd ^ 1]), ...new Array<number>(this.stop).fill(1)];
  }
}
export const PLAIN = new Format();
const CHECKS = ['N', 'N', 'E', 'O'] as const;
/** The numbers that the core for the ATmega gives to SERIAL_5N1 up to SERIAL_8O2: the bits of its register UCSRC (HardwareSerial.h). */
export const FORMATS: Readonly<Record<string, number>> = Object.fromEntries(['N', 'E', 'O'].flatMap((check, c) => [1, 2].flatMap((stop) => [5, 6, 7, 8].map((data) => [`SERIAL_${data}${check}${stop}`, (c && (c + 1) << 4) | (stop === 2 ? 8 : 0) | ((data - 5) << 1)]))));
export const formatOf = (config: number): Format => new Format(5 + ((config >> 1) & 3), CHECKS[(config >> 4) & 3], config & 8 ? 2 : 1);

/** Speeds that differ by less than this share still understand each other. */
const CLOSE = 0.045;

/** Seconds that a level lasts as long as nobody changes it. */
const LASTING = 1e9;

/** A pin that listens to a serial line. Bytes come in one after the other, as fast as the line allows. */
export class Ear {
  /** Bits in a second that it expects. */
  readonly baud: number;
  readonly format: Format;
  /** Bytes that wait for the program. What comes on top is lost. */
  private readonly room: number;
  private readonly here: number[] = [];
  private readonly coming: { byte: number; at: number }[] = [];
  /** Speed of somebody who talks faster or slower than expected. */
  odd: number | undefined;
  /** How somebody packs his bytes who does it in another way than expected. */
  strange: Format | undefined;
  /** Bytes for which there was no room. */
  lost = 0;
  /** What was on the line lately, one piece for each byte: when it began, how long a bit lasted and the levels. */
  private line: { from: number; bit: number; levels: number[] }[] = [];
  /** The moments from which the listener looked for the beginning of a byte, the last one at the end. */
  private looks: number[] = [];

  private readonly now: () => number;

  /** `now`: the second it is for whoever listens. */
  constructor(baud: number, room: number, now: () => number, format: Format = PLAIN) {
    this.baud = baud;
    this.room = room;
    this.now = now;
    this.format = format;
  }

  /** Somebody sends bytes from this second on. */
  hear(bytes: string, baud: number, at: number, format: Format = PLAIN): void {
    const [close, same] = [Math.abs(baud / this.baud - 1) < CLOSE, format.same(this.format)];
    if (!close) this.odd = baud;
    else if (!same) this.strange = format;
    const each = format.bits / baud;
    if (close && same) {
      let time = Math.max(at, this.coming.at(-1)?.at ?? 0);
      for (let i = 0; i < bytes.length; i++) this.coming.push({ byte: bytes.charCodeAt(i) & 255, at: (time += each) });
      return;
    }
    // The listener looks at the line at its own moments and finds other bits there.
    let from = Math.max(at, this.end);
    // It may be in the middle of a byte that goes on otherwise than it seemed.
    while (this.coming.length && this.coming.at(-1)!.at > from) this.coming.pop();
    while (this.looks.length && this.looks.at(-1)! > from) this.looks.pop();
    if (!this.looks.length) this.looks.push(from - 1);
    for (const c of bytes) {
      this.line.push({ from, bit: 1 / baud, levels: format.levels(c.charCodeAt(0) & 255) });
      from += each;
    }
    this.sample();
    this.looks = this.looks.slice(-40);
    this.line = this.line.filter((p) => p.from + p.levels.length * p.bit > this.looks[0]! - 1 / this.baud);
  }

  /** A line that a program makes itself, bit by bit, for example with a PIO: it has this level from this second on. */
  edge(high: boolean, at: number): void {
    const last = this.line.at(-1);
    if (last && this.raw) last.bit = at - last.from;
    if (!this.looks.length) this.looks.push(at - 1);
    this.raw = true;
    this.sample(at);
    this.line = [...this.line.filter((p) => p.from + p.levels.length * p.bit > this.looks.at(-1)! - 1 / this.baud), { from: at, bit: LASTING, levels: [Number(high)] }];
    this.looks = this.looks.slice(-1);
  }
  private raw = false;

  /** When the last byte on the line has gone by. */
  private get end(): number {
    const last = this.line.at(-1);
    return last ? last.from + last.levels.length * last.bit : -Infinity;
  }
  private level(at: number): number {
    const piece = this.line.findLast((p) => p.from <= at);
    return piece?.levels[Math.floor((at - piece.from) / piece.bit + 1e-6)] ?? 1;
  }
  /** Where the line next goes from 1 to 0. */
  private fall(after: number): number | undefined {
    let before = this.level(after);
    for (const { from, bit, levels } of this.line)
      if (from + levels.length * bit > after)
        for (const [i, level] of levels.entries()) {
          const at = from + i * bit;
          if (at <= after) continue;
          if (before && !level) return at;
          before = level;
        }
    return undefined;
  }
  /** Reads bytes off the line as the receiver of a chip does: it waits for a 0 and then looks into the middle of each bit. `until`: what comes later is not known yet. */
  private sample(until = Infinity): void {
    const bit = 1 / this.baud;
    const { data, check } = this.format;
    for (let start = this.fall(this.looks.at(-1)!); start !== undefined; start = this.fall(this.looks.at(-1)!)) {
      // A 0 that is too short does not count as a beginning.
      if (this.level(start + bit / 2)) {
        this.looks.push(start + bit / 2);
        continue;
      }
      const last = 1 + data + (check === 'N' ? 0 : 1);
      const at = start + (last + 0.5) * bit;
      if (at > until) return;
      let byte = 0;
      for (let i = 0; i < data; i++) byte |= this.level(start + (1.5 + i) * bit) << i;
      this.looks.push(at);
      // A line that is still 0 where the byte should end did not bring one.
      if (this.raw && !this.level(at)) continue;
      // The core throws a byte away when its check bit is wrong.
      if (check === 'N' || this.format.levels(byte)[1 + data] === this.level(start + (1.5 + data) * bit)) this.coming.push({ byte, at });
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
    if (this.raw) this.sample(now);
    while (this.coming.length && this.coming[0]!.at <= now) {
      const { byte } = this.coming.shift()!;
      if (this.here.length < this.room) this.here.push(byte);
      else this.lost++;
    }
    return this.here;
  }
}

/** What a listener with other settings makes of these bytes. */
export function through(bytes: string, baud: number, format: Format, heard: number, as: Format): string {
  const ear = new Ear(heard, Infinity, () => Infinity, as);
  ear.hear(bytes, baud, 0, format);
  return String.fromCharCode(...ear.bytes());
}

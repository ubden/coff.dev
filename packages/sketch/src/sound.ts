import type { Bus, SoundLines } from './wiring.ts';

/** How samples lie in the memory of a program. */
export interface SoundShape {
  /** Samples of one side in a second. */
  rate: number;
  bits: number;
  /** 1: the same sample goes to both sides, and only one side is read. */
  sides: 1 | 2;
  /** With one side: a microphone on the right side is read. */
  right?: boolean;
}

/** Bytes of one sample: 24 bits lie in the upper part of 32. */
export const sampleBytes = (bits: number): number => (bits <= 8 ? 1 : bits <= 16 ? 2 : 4);
/** Samples that go to the parts in one piece. A program that writes each one by itself is not slowed down by that. */
const PIECE = 64;
/** A gap in the sound up to this many seconds is a mistake. A longer one is a pause. */
const GAP = 0.05;
/** Gaps after which somebody hears that the sound is broken. */
const GAPS = 5;

/** Numbers from -1 to 1 out of bytes, the lowest byte first. */
export function readSamples(bytes: Uint8Array, bits: number): Float32Array {
  const size = sampleBytes(bits);
  const from = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Float32Array.from({ length: Math.floor(bytes.length / size) }, (_, i) => (size === 1 ? from.getInt8(i) / 128 : size === 2 ? from.getInt16(i * 2, true) / 32_768 : from.getInt32(i * 4, true) / 2_147_483_648));
}

/** Bytes out of numbers from -1 to 1. What is louder than that is cut off. */
export function writeSamples(samples: ArrayLike<number>, bits: number): Uint8Array {
  const size = sampleBytes(bits);
  const bytes = new Uint8Array(samples.length * size);
  const to = new DataView(bytes.buffer);
  const top = 2 ** (bits - 1);
  for (let i = 0; i < samples.length; i++) {
    const n = Math.max(-top, Math.min(top - 1, Math.round(samples[i]! * top)));
    if (size === 1) to.setInt8(i, n);
    else if (size === 2) to.setInt16(i * 2, n * 2 ** (16 - bits), true);
    else to.setInt32(i * 4, n * 2 ** (32 - bits), true);
  }
  return bytes;
}

/** The same numbers as they go over the wire: left and right in turn, the largest byte first. */
export function wireBytes(left: ArrayLike<number>, right: ArrayLike<number>, bits: number): number[] {
  const size = sampleBytes(bits);
  const bytes = writeSamples(Float64Array.from({ length: left.length * 2 }, (_, i) => (i % 2 ? right : left)[i >> 1]!), bits);
  return Array.from(bytes, (_, i) => bytes[i - (i % size) + size - 1 - (i % size)]!);
}

type Tell = (key: string, tr: string, en: string) => void;

/** The way out of a program for its sound: it fills a memory, and the chip sends that on at an even pace. All times are seconds of the program. */
export class SoundOut {
  shape: SoundShape;
  readonly lines: SoundLines;
  /** Samples of one side that the memory holds. */
  readonly room: number;
  /** The second at which everything in the memory has been sent. */
  until = -Infinity;
  /** Bytes of a sample that is not complete yet. */
  private rest = new Uint8Array(0);
  /** Samples that have not gone to the parts yet, and the second at which the first one is heard. */
  private left: number[] = [];
  private right: number[] = [];
  private from = 0;
  private gaps = 0;
  private readonly bus: Bus;
  private readonly tell: Tell;

  constructor(bus: Bus, tell: Tell, lines: SoundLines, shape: SoundShape, room: number) {
    this.bus = bus;
    this.tell = tell;
    this.lines = lines;
    this.shape = shape;
    this.room = Math.max(1, room);
  }

  /** Bytes of one moment: a sample for each side that the program writes. */
  get frame(): number {
    return sampleBytes(this.shape.bits) * this.shape.sides;
  }
  /** Bytes that fit in now without waiting. */
  free(now: number): number {
    return Math.max(0, Math.floor(this.room - Math.max(0, this.until - now) * this.shape.rate + 1e-6)) * this.frame;
  }
  /** The second from which on so many bytes fit in. */
  when(bytes: number): number {
    return this.until - (this.room - Math.min(this.room, Math.ceil(bytes / this.frame))) / this.shape.rate;
  }

  /** Takes bytes of the program. They are heard after those that wait already. */
  write(bytes: Uint8Array, now: number): void {
    const { rate, bits, sides } = this.shape;
    if (this.rest.length) {
      const all = new Uint8Array(this.rest.length + bytes.length);
      all.set(this.rest);
      all.set(bytes, this.rest.length);
      bytes = all;
    }
    const count = Math.floor(bytes.length / this.frame);
    this.rest = bytes.slice(count * this.frame);
    if (!count) return;
    const samples = readSamples(bytes.subarray(0, count * this.frame), bits);
    if (now > this.until) {
      this.flush(now);
      // Nothing was left to send for a moment. The ear hears that as a crackle.
      if (now - this.until < GAP && now - this.until > 1 / rate && ++this.gaps === GAPS)
        this.tell('sound gaps', 'Ses kesik kesik geliyor: program yeni sesi geç veriyor ve arada hat boş kalıyor. Sesi döngünün içinde beklemeden gönder, delay() ve uzun yazdırmaları çıkar ya da belleği büyüt.', 'The sound is broken: the program gives new sound too late, and the line is empty in between. Send the sound without waiting in the loop, take out delay() and long prints, or make the memory larger.');
      this.until = now;
    }
    if (!this.left.length) this.from = this.until;
    for (let i = 0; i < count; i++) {
      const left = samples[i * sides]!;
      this.left.push(left);
      this.right.push(sides === 2 ? samples[i * 2 + 1]! : left);
    }
    this.until += count / rate;
    if (this.left.length >= PIECE) this.flush(now);
  }

  /** Everything that it has goes to the parts. */
  flush(now: number): void {
    if (!this.left.length) return;
    this.bus.sound?.(this.lines, Float32Array.from(this.left), Float32Array.from(this.right), this.shape.rate, this.from - now, this.shape.bits);
    this.left = [];
    this.right = [];
  }

  /** Forgets what waits: the line is silent from now on. */
  hush(now: number): void {
    this.left = [];
    this.right = [];
    this.rest = new Uint8Array(0);
    if (this.until > now) this.bus.sound?.(this.lines, new Float32Array(1), new Float32Array(1), this.shape.rate, 0, this.shape.bits);
    this.until = Math.min(this.until, now);
  }
}

/** The way in: the chip listens at an even pace and keeps the last of it until the program fetches it. */
export class SoundIn {
  readonly shape: SoundShape;
  readonly lines: SoundLines;
  readonly room: number;
  /** The second at which the next sample for the program was heard. */
  from: number;
  private readonly bus: Bus;
  private readonly tell: Tell;

  constructor(bus: Bus, tell: Tell, lines: SoundLines, shape: SoundShape, room: number, now: number) {
    this.bus = bus;
    this.tell = tell;
    this.lines = lines;
    this.shape = shape;
    this.room = Math.max(1, room);
    this.from = now;
  }

  get frame(): number {
    return sampleBytes(this.shape.bits) * this.shape.sides;
  }
  /** Bytes that the program can fetch now without waiting. */
  ready(now: number): number {
    const { rate } = this.shape;
    // What is too old has been written over.
    if ((now - this.from) * rate > this.room) this.from = now - this.room / rate;
    return Math.max(0, Math.floor((now - this.from) * rate + 1e-6)) * this.frame;
  }
  /** The second from which on there are so many bytes. */
  when(bytes: number): number {
    return this.from + Math.ceil(bytes / this.frame) / this.shape.rate;
  }
  /** Forgets what it has. */
  hush(now: number): void {
    this.from = now;
  }

  /** The next bytes. They have to be there already, see `when`. */
  read(bytes: number, now: number): Uint8Array {
    const { rate, bits, sides, right } = this.shape;
    const count = Math.floor(bytes / this.frame);
    const heard = this.bus.record?.(this.lines, count, rate, now - this.from, bits) ?? {};
    this.from += count / rate;
    const still = new Float32Array(count);
    if (sides === 2) {
      const [l, r] = [heard.left ?? still, heard.right ?? still];
      return writeSamples(Float32Array.from({ length: count * 2 }, (_, i) => (i % 2 ? r : l)[i >> 1]!), bits);
    }
    const [one, other] = right ? [heard.right, heard.left] : [heard.left, heard.right];
    if (!one && other)
      this.tell(
        'sound side',
        right ? 'Program sağ kanalı okuyor, mikrofon ise sol kanalda. Mikrofonun L/R ucunu 3,3 V hattına bağla ya da programda sol kanalı seç.' : 'Program sol kanalı okuyor, mikrofon ise sağ kanalda. Mikrofonun L/R ucunu GND hattına bağla ya da programda sağ kanalı seç.',
        right ? 'The program reads the right side, but the microphone is on the left one. Connect its L/R pin to 3.3 V, or choose the left side in the program.' : 'The program reads the left side, but the microphone is on the right one. Connect its L/R pin to GND, or choose the right side in the program.',
      );
    return writeSamples(one ?? still, bits);
  }
}

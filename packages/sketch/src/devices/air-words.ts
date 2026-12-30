import type { Text } from '@coff/catalog';
import { Device } from './device.ts';

/** The check byte that many sensors put behind their numbers: polynomial x8 + x5 + x4 + 1. */
export function checkByte(bytes: readonly number[], start = 0xff): number {
  let crc = start;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = crc & 0x80 ? ((crc << 1) ^ 0x31) & 255 : crc << 1;
  }
  return crc;
}

/** Numbers of 16 bits as they travel: the high byte, the low byte and a check byte for both. */
export const packed = (words: readonly number[]): number[] =>
  words.flatMap((word) => {
    const pair = [(word >> 8) & 255, word & 255];
    return [...pair, checkByte(pair)];
  });

/** Such numbers read back. Undefined when bytes are missing or a check byte is wrong. */
export function unpacked(bytes: readonly number[], count: number): number[] | undefined {
  if (bytes.length < count * 3) return undefined;
  const parts = Array.from({ length: count }, (_, i) => bytes.slice(i * 3, i * 3 + 3));
  return parts.every(([high, low, check]) => checkByte([high!, low!]) === check) ? parts.map(([high, low]) => high! * 256 + low!) : undefined;
}

/** A share of 0 to 1 as a whole number up to `top`. */
export const countOf = (share: number, top = 65535): number => Math.max(0, Math.min(top, Math.round(share * top)));

/** How much water the air can hold, by its temperature. Only the relation of two such numbers counts. */
export const room = (celsius: number): number => Math.exp((17.62 * celsius) / (243.12 + celsius));

/** What a reader gets back that comes too early. */
export const EARLY = (name: string, ms: number): Text => ({
  tr: `${name} ölçümünü bitirmeden okundu ve cevap vermedi. Emirden sonra en az ${ms} ms bekle.`,
  en: `The ${name} was read before its measurement was over and gave no answer. Wait at least ${ms} ms after the command.`,
});

/**
 * A chip that takes commands of one or two bytes and lays an answer down for each of them. The answer can be
 * fetched once, and only when the time for the command is over.
 */
export abstract class Commands extends Device {
  private ready = 0;
  private bytes: number[] | undefined;
  /** Until this second it hears nothing, because it starts again or is busy. */
  protected deaf = 0;

  override start(): void {
    this.ready = this.deaf = 0;
    this.bytes = undefined;
    this.advice = undefined;
  }

  /**
   * Lays an answer down that can be fetched in `seconds`. Without bytes there is none. The millisecond that a
   * data sheet asks for where nothing is measured is only a reserve: the examples of the maker read at once.
   */
  protected answer(bytes?: number[], seconds = 0): void {
    this.bytes = bytes;
    this.ready = this.site.now() + (seconds > 1e-3 ? seconds : 0);
  }
  /** It does nothing else for this long. */
  protected rest(seconds: number): void {
    this.answer();
    this.deaf = this.site.now() + seconds;
  }

  /** What a command does. False: it refuses it. */
  protected abstract obey(bytes: readonly number[]): boolean;
  /** Somebody asks although the answer is not there yet, `ms` after the command at the earliest. */
  protected early(_seconds: number): void {}

  override receive(bytes: readonly number[]): boolean {
    if (this.site.now() < this.deaf) return false;
    return bytes.length ? this.obey(bytes) : true;
  }

  override request(count: number): number[] {
    const now = this.site.now();
    if (now < this.deaf || !this.bytes) return [];
    // A hair of room: a program that waits for exactly this long is not too early.
    if (now < this.ready - 1e-6) {
      this.early(this.ready - now);
      return [];
    }
    const bytes = this.bytes;
    this.bytes = undefined;
    this.advice = undefined;
    return Array.from({ length: count }, (_, i) => bytes[i] ?? 255);
  }
}

import type { Format } from './uart.ts';

/** Messages that are kept, and bytes of each. */
const KEEP = 400;
const ROOM = 64;

/** What went over the wires at once, between a board and whoever answered. */
export interface Message {
  /** Counts the messages since somebody began to listen. */
  n: number;
  /** Second at which it began. */
  at: number;
  bus: 'i2c' | 'spi' | 'uart';
  /** Who speaks: the board, or the part that sends over a serial line. */
  from: string;
  /** Pins of the speaker by what they carry, for example SDA: A4. */
  pins: Readonly<Record<string, string>>;
  /** Who listens or answers. */
  to: readonly string[];
  /** Bits in a second, where it is known. */
  hertz: number | undefined;
  /** Serial: how the bytes are packed, unless it is as usual. */
  format?: Format;
  address?: number;
  /** I2C: the board asked for bytes. */
  asks?: boolean;
  /** I2C: 0 it arrived, 2 nobody answered, 3 the part refused it. */
  answer?: 0 | 2 | 3;
  /** The first bytes that the speaker sent. */
  sent: number[];
  /** The first bytes that came back. */
  back: number[];
  /** All bytes, also those that are not kept. */
  count: number;
}

type Head = Omit<Message, 'n' | 'sent' | 'back' | 'count'>;

/** Listens to every message on the desk. */
export class Tap {
  readonly messages: Message[] = [];
  /** All messages so far. */
  heard = 0;
  /** Bytes that still belong to the last message arrive before this second. */
  private until = -1;
  private open = '';

  /** One message of its own. */
  note(head: Head, sent: ArrayLike<number>, back: ArrayLike<number> = []): void {
    this.open = '';
    this.begin(head, sent, back, Math.max(sent.length, back.length));
  }

  /**
   * Bytes of a line without an end mark. They belong to the last message as long as the same ones speak and
   * nobody stops for longer than `gap` seconds. `count`: when more bytes went by than are given here.
   */
  add(head: Head, sent: ArrayLike<number>, back: ArrayLike<number>, gap: number, end: number, count = sent.length): void {
    const key = `${head.bus} ${head.from} ${Object.values(head.pins).join()} ${head.to.join()}`;
    const last = this.messages.at(-1);
    if (last && key === this.open && head.at <= this.until) {
      for (let i = 0; i < sent.length && last.sent.length < ROOM; i++) last.sent.push(sent[i]!);
      for (let i = 0; i < back.length && last.back.length < ROOM; i++) last.back.push(back[i]!);
      last.count += count;
    } else this.begin(head, sent, back, count);
    this.open = key;
    this.until = end + gap;
  }

  /** A pin like chip select moved: what comes now is something new. */
  cut(): void {
    this.open = '';
  }

  clear(): void {
    this.messages.length = 0;
    this.open = '';
  }

  private begin(head: Head, sent: ArrayLike<number>, back: ArrayLike<number>, count: number): void {
    const some = (list: ArrayLike<number>) => Array.from({ length: Math.min(ROOM, list.length) }, (_, i) => list[i]!);
    this.messages.push({ ...head, n: this.heard++, sent: some(sent), back: some(back), count });
    if (this.messages.length > KEEP) this.messages.splice(0, this.messages.length - KEEP);
  }
}

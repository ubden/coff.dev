import type { Format } from './uart.ts';

/** Messages that are kept, and bytes of each: the screen of an oscilloscope draws them all. */
const KEEP = 2000;
const ROOM = 256;
/** Signals of a one-wire line that are kept of one message: a reset and the bits of its bytes. */
const SLOTS = 8 * ROOM + 1;
/** Bytes of sound in one message. It never ends, so it is cut into pieces that somebody can look at. */
const SOUND = 1024;
/** Messages of sound that are kept: more would push out everything else. */
const SOUNDS = 400;

/** One-wire: the long signal at the beginning with or without an answer, and the bits that the board writes and reads. */
export type Slot = 'reset' | 'alone' | 'write 0' | 'write 1' | 'read 0' | 'read 1';

/** What went over the wires at once, between a board and whoever answered. */
export interface Message {
  /** Counts the messages since somebody began to listen. */
  n: number;
  /** Second at which it began. */
  at: number;
  bus: 'i2c' | 'spi' | 'uart' | 'onewire' | 'dht' | 'lights' | 'i2s';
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
  /** I2C: the board asked for bytes. Sound: it came from a microphone. */
  asks?: boolean;
  /** I2C: 0 it arrived, 2 nobody answered, 3 the part refused it. */
  answer?: 0 | 2 | 3;
  /** The first bytes that the speaker sent. */
  sent: number[];
  /** The first bytes that came back. */
  back: number[];
  /** All bytes, also those that are not kept. */
  count: number;
  /** When bytes did not follow each other at once: the second at which the byte of this number began. The first one begins with the message. */
  later?: [byte: number, at: number][];
  /** I2C: the board keeps the lines for its next message. There is no STOP between the two. */
  stays?: true;
  /** SPI: how the clock runs, 0 to 3. */
  mode?: number;
  /** Sound: bits for each side. The bytes stand in the order in which they go over the wire, the left side first. */
  wide?: number;
  /** One-wire: every signal with the second at which it began. */
  slots?: [what: Slot, at: number][];
}

export type Head = Omit<Message, 'n' | 'sent' | 'back' | 'count'>;
const soundKey = ({ from, pins, asks }: Pick<Message, 'from' | 'pins' | 'asks'>): string => `${from} ${Object.values(pins).join()} ${asks ?? false}`;

/** Listens to every message on the desk. */
export class Tap {
  readonly messages: Message[] = [];
  /** All messages so far. */
  heard = 0;
  /** Bytes that still belong to the last message arrive before this second. */
  private until = -1;
  private open = '';
  private readonly keep: number;
  constructor(keep = KEEP) {
    this.keep = keep;
  }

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
      // A break shows on the line.
      if (head.at > this.until - gap + 1e-9 && (last.later?.length ?? 0) < ROOM) (last.later ??= []).push([last.count, head.at]);
      last.count += count;
    } else this.begin(head, sent, back, count);
    this.open = key;
    this.until = end + gap;
  }

  /** Sound: each piece follows the last one without a pause. One that begins earlier takes the place of what was still to come. */
  stream(head: Head & { hertz: number; wide: number }, bytes: readonly number[]): void {
    const key = soundKey(head);
    const each = 8 / head.hertz;
    const back = !!head.asks;
    // A serial line that speaks meanwhile begins a message of its own afterwards.
    this.open = '';
    let known = this.sounds.get(key);
    if (known && head.at < known.until - each) known = this.withdraw(key, head, each);
    let from = 0;
    const last = known && Math.abs(known.until - head.at) < each && this.messages.includes(known.last) ? known.last : undefined;
    if (last) {
      from = Math.min(bytes.length, SOUND - last.count);
      (back ? last.back : last.sent).push(...bytes.slice(0, from));
      last.count += from;
    }
    for (; from < bytes.length; from += SOUND) {
      const piece = bytes.slice(from, from + SOUND);
      this.begin({ ...head, at: head.at + from * each }, back ? [] : piece, back ? piece : [], piece.length, SOUND);
      if (this.messages.filter((m) => m.bus === 'i2s').length > SOUNDS) this.messages.splice(this.messages.findIndex((m) => m.bus === 'i2s'), 1);
    }
    const now = this.messages.findLast((m) => m.bus === 'i2s' && soundKey(m) === key);
    if (now) this.sounds.set(key, { last: now, until: now.at + now.count * each });
  }
  private readonly sounds = new Map<string, { last: Message; until: number }>();

  /** Takes back the sound from a moment on. What is left of the message before it stays. */
  private withdraw(key: string, { at, wide }: { at: number; wide: number }, each: number): { last: Message; until: number } | undefined {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const m = this.messages[i]!;
      if (m.bus !== 'i2s' || soundKey(m) !== key) continue;
      const left = Math.floor((at - m.at) / each / (wide / 4) + 1e-6) * (wide / 4);
      if (left <= 0) {
        this.messages.splice(i, 1);
        continue;
      }
      if (left < m.count) {
        m.count = left;
        m.sent.splice(left);
        m.back.splice(left);
      }
      return { last: m, until: m.at + m.count * each };
    }
    return undefined;
  }

  /** One-wire: a signal that lasts so many seconds. A reset begins a new message. */
  slot(head: Head, what: Slot, lasts: number): void {
    const key = `onewire ${head.from} ${Object.values(head.pins).join()}`;
    let last = this.messages.at(-1);
    const first = what === 'reset' || what === 'alone';
    // Nobody takes longer between two bits of one exchange.
    if (first || !last?.slots || key !== this.open || head.at > this.until) {
      this.begin(head, [], [], 0);
      last = this.messages.at(-1)!;
      last.slots = [];
      this.open = key;
      this.bits = [];
    }
    this.until = head.at + lasts + 0.01;
    if (last.slots!.length < SLOTS) last.slots!.push([what, head.at]);
    if (first) return;
    this.bits.push(what);
    if (this.bits.length < 8) return;
    // The smallest bit comes first. A byte of which the board reads at least a part came from the other side.
    const byte = this.bits.reduce((sum, b, i) => sum | (Number(b.endsWith('1')) << i), 0);
    const list = this.bits.some((b) => b.startsWith('read')) ? last.back : last.sent;
    if (list.length < ROOM) list.push(byte);
    last.count++;
    this.bits = [];
  }
  private bits: Slot[] = [];

  /** The last message goes on without a STOP. */
  stay(): void {
    const last = this.messages.at(-1);
    if (last?.bus === 'i2c') last.stays = true;
  }

  /** A pin like chip select moved: what comes now is something new. */
  cut(): void {
    this.open = '';
  }

  clear(): void {
    this.messages.length = 0;
    this.sounds.clear();
    this.open = '';
  }

  private begin(head: Head, sent: ArrayLike<number>, back: ArrayLike<number>, count: number, room = ROOM): void {
    const some = (list: ArrayLike<number>) => Array.from({ length: Math.min(room, list.length) }, (_, i) => list[i]!);
    this.messages.push({ ...head, n: this.heard++, sent: some(sent), back: some(back), count });
    if (this.messages.length > this.keep) this.messages.splice(0, this.messages.length - this.keep);
  }
}

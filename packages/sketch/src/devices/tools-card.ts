import { Device, type Port } from './device.ts';

/** Checksum of ISO 14443-3 type A, the low byte first. */
export function crcA(bytes: ArrayLike<number>, from = 0x6363): [low: number, high: number] {
  let crc = from;
  for (const byte of Array.from(bytes)) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >> 1) ^ 0x8408 : crc >> 1;
  }
  return [crc & 255, crc >> 8];
}

/** What a card sends back, and how many bits of the last byte count (0: all of them). */
interface Answer {
  bytes: number[];
  bits: number;
}
const whole = (bytes: number[]): Answer => ({ bytes, bits: 0 });
const signed = (bytes: number[]): Answer => whole([...bytes, ...crcA(bytes)]);
/** Four bits: 0xA says yes, 0x4 says "this is not allowed now". */
const YES: Answer = { bytes: [0x0a], bits: 4 };
const NO: Answer = { bytes: [0x04], bits: 4 };

const FREE = [255, 255, 255, 255, 255, 255];

/** A MIFARE Classic card with 1 KB: 16 sectors of 4 blocks of 16 bytes. The last block of a sector holds its keys. */
class Card {
  static readonly ID = [0xde, 0xad, 0xbe, 0xef];
  readonly blocks = Array.from({ length: 64 }, (_, i) => {
    if (i === 0) return [...Card.ID, Card.check, 0x08, 0x04, 0x00, ...new Array<number>(8).fill(0)];
    return i % 4 === 3 ? [...FREE, 0xff, 0x07, 0x80, 0x69, ...FREE] : new Array<number>(16).fill(0);
  });
  private state: 'idle' | 'ready' | 'active' | 'halted' = 'idle';
  private sector = -1;
  private writes: number | undefined;

  static get check(): number {
    return Card.ID.reduce((sum, b) => sum ^ b, 0);
  }

  /** The field of the reader is gone, and the card with it. */
  sleep(): void {
    Object.assign(this, { state: 'idle', sector: -1, writes: undefined });
  }

  /** Something it did not expect sends it back to the start, without an answer. */
  private lost(): undefined {
    this.sleep();
    return undefined;
  }

  /** `short`: only seven bits were sent. */
  hear(bytes: readonly number[], short: boolean): Answer | undefined {
    const [first, second] = bytes;
    if (short) {
      const calls = first === 0x52 || (first === 0x26 && this.state !== 'halted');
      if (!calls || this.state === 'ready' || this.state === 'active') return this.state === 'halted' ? undefined : this.lost();
      this.state = 'ready';
      return whole([0x04, 0x00]);
    }
    if (this.state === 'ready' && first === 0x93) {
      if (second === 0x20) return whole([...Card.ID, Card.check]);
      if (second !== 0x70 || ![...Card.ID, Card.check].every((b, i) => bytes[2 + i] === b)) return this.lost();
      this.state = 'active';
      return signed([0x08]);
    }
    if (this.state !== 'active') return this.state === 'halted' ? undefined : this.lost();
    const body = bytes.slice(0, -2);
    if (crcA(body).some((b, i) => bytes[body.length + i] !== b)) return this.lost();
    if (this.writes !== undefined) {
      const block = this.writes;
      this.writes = undefined;
      if (body.length !== 16) return this.lost();
      this.blocks[block] = [...body];
      return YES;
    }
    if (first === 0x50) {
      this.sleep();
      this.state = 'halted';
      return undefined;
    }
    const block = second ?? 0;
    if (first === 0x30 || first === 0xa0) {
      if (block > 63 || Math.floor(block / 4) !== this.sector) return NO;
      if (first === 0xa0) {
        // The first block comes from the factory and stays as it is.
        if (block === 0) return NO;
        this.writes = block;
        return YES;
      }
      const data = [...this.blocks[block]!];
      // The first key never leaves the card.
      if (block % 4 === 3) data.fill(0, 0, 6);
      return signed(data);
    }
    return this.lost();
  }

  /** Opens a sector with one of its two keys. */
  open(second: boolean, block: number, key: readonly number[], id: readonly number[]): boolean {
    const lock = this.blocks[block | 3];
    const right = this.state === 'active' && lock !== undefined && key.every((b, i) => lock[(second ? 10 : 0) + i] === b) && id.every((b, i) => b === Card.ID[i]);
    this.sector = right ? Math.floor(block / 4) : -1;
    if (!right) this.sleep();
    return right;
  }
}

// Registers of the chip
const COMMAND = 0x01;
const IRQ = 0x04;
const IRQ2 = 0x05;
const ERROR = 0x06;
const STATUS2 = 0x08;
const FIFO = 0x09;
const LEVEL = 0x0a;
const CONTROL = 0x0c;
const FRAMING = 0x0d;
const MODE = 0x11;
const ANTENNA = 0x14;
const CRC_HIGH = 0x21;
const TIMER = 0x2a;

/** Values after a reset where they are not zero (tables 21 to 147). */
const RESET: Record<number, number> = {
  0x01: 0x20, 0x02: 0x80, 0x04: 0x14, 0x07: 0x21, 0x0b: 0x08, 0x0c: 0x10, 0x11: 0x3f, 0x14: 0x80, 0x16: 0x10, 0x17: 0x84, 0x18: 0x84, 0x19: 0x4d, 0x1c: 0x62, 0x1f: 0xeb,
  0x21: 0xff, 0x22: 0xff, 0x23: 0x88, 0x24: 0x26, 0x25: 0x87, 0x26: 0x48, 0x27: 0x88, 0x28: 0x20, 0x29: 0x20, 0x33: 0x80, 0x36: 0x40, 0x37: 0x92, 0x3c: 0xff, 0x3e: 0x03,
};
/** Seconds for one bit in the air: 106 kbit/s. */
const BIT = 128 / 13.56e6;
/** Seconds between a question and the answer of a card. */
const PAUSE = 91e-6;

/** The card reader chip MFRC522 and the card that may lie on it. */
export class Mfrc522 extends Device {
  private readonly memory = new Uint8Array(64);
  private queue: number[] = [];
  private readonly card = new Card();
  /** Address of the exchange that runs, or undefined before its first byte. */
  private order: number | undefined;
  /** What will have happened at a moment that is still to come. */
  private due: { at: number; does: () => void } | undefined;

  override start(): void {
    this.reset();
  }

  private reset(): void {
    this.memory.fill(0);
    for (const [at, value] of Object.entries(RESET)) this.memory[Number(at)] = value;
    this.queue = [];
    this.order = undefined;
    this.due = undefined;
    this.card.sleep();
  }

  override feel(): void {
    if (!this.site.sense('card')) this.card.sleep();
  }

  override edge(pin: string, high: boolean): void {
    if (pin === this.job('reset')) this.reset();
    else if (pin === this.job('select') && !high) this.order = undefined;
  }

  /** The first byte says which register and which way. When reading, each byte asks for the next one. */
  override swap(byte: number, _port: Port): number | undefined {
    if (!this.high('reset', true)) return undefined;
    this.settle();
    const { order } = this;
    if (order === undefined) {
      this.order = byte;
      return 0;
    }
    const place = (order >> 1) & 63;
    if (order & 0x80) {
      this.order = byte | 0x80;
      return this.read(place);
    }
    this.write(place, byte);
    return 0;
  }

  private settle(): void {
    if (!this.due || this.site.now() < this.due.at) return;
    const { does } = this.due;
    this.due = undefined;
    does();
  }

  private read(place: number): number {
    if (place === FIFO) return this.queue.shift() ?? 0;
    if (place === LEVEL) return this.queue.length;
    return this.memory[place]!;
  }

  private write(place: number, byte: number): void {
    const { memory } = this;
    if (place === IRQ || place === IRQ2) {
      // The highest bit says whether the marked bits are set or cleared.
      if (byte & 0x80) memory[place]! |= byte & 0x7f;
      else memory[place]! &= ~byte;
    } else if (place === FIFO) {
      if (this.queue.length < 64) this.queue.push(byte);
      else memory[ERROR]! |= 0x10;
    } else if (place === LEVEL) {
      if (byte & 0x80) {
        this.queue = [];
        memory[ERROR]! &= ~0x10;
      }
    } else if (place === STATUS2) memory[STATUS2] = (byte & 0xc0) | (byte & memory[STATUS2]! & 0x08);
    else if (place === COMMAND) this.command(byte);
    else if (place === FRAMING) {
      memory[FRAMING] = byte & 0x7f;
      if (byte & 0x80 && (memory[COMMAND]! & 15) === 0x0c) this.send();
    } else if (place !== ERROR && place !== 0x07 && place !== 0x37 && place !== CRC_HIGH && place !== CRC_HIGH + 1) {
      memory[place] = byte;
      // Without the field a card has no power.
      if (place === ANTENNA && !(byte & 3)) this.card.sleep();
    }
  }

  private command(byte: number): void {
    const { memory } = this;
    const code = byte & 15;
    if (code === 7) {
      memory[COMMAND] = (byte & 0x30) | (memory[COMMAND]! & 15);
      return;
    }
    memory[COMMAND] = byte & 0x3f;
    this.due = undefined;
    if (code === 0) return;
    memory[ERROR] = 0;
    if (code === 0x0f) this.reset();
    else if (code === 0x0c) return;
    else if (code === 0x03) {
      const preset = [0, 0x6363, 0xa671, 0xffff][memory[MODE]! & 3]!;
      const [low, high] = crcA(this.queue, preset);
      this.queue = [];
      memory[CRC_HIGH] = high;
      memory[CRC_HIGH + 1] = low;
      memory[IRQ2]! |= 0x04;
    } else if (code === 0x0e) this.unlock();
    // The others end at once here.
    else this.idle();
  }

  private idle(irq = 0x10): void {
    this.memory[COMMAND]! &= 0x30;
    this.memory[IRQ]! |= irq;
  }

  /** Seconds that the timer of the chip runs, or undefined when it does not start by itself. */
  private get timer(): number | undefined {
    const { memory } = this;
    if (!(memory[TIMER]! & 0x80)) return undefined;
    const scale = ((memory[TIMER]! & 15) << 8) | memory[TIMER + 1]!;
    return (((memory[TIMER + 2]! << 8) | memory[TIMER + 3]!) + 1) * ((2 * scale + 1) / 13.56e6);
  }

  private get present(): boolean {
    return (this.memory[ANTENNA]! & 3) !== 0 && this.site.sense('card') > 0;
  }

  /** Nobody answers. Only the timer says so. */
  private silence(from: number): void {
    const { timer } = this;
    this.due = timer === undefined ? undefined : { at: from + timer, does: () => void (this.memory[IRQ]! |= 0x01) };
  }

  /** Sends what is in the queue to the card and keeps what comes back. */
  private send(): void {
    const { memory } = this;
    const bytes = this.queue;
    const last = memory[FRAMING]! & 7;
    this.queue = [];
    memory[IRQ]! |= 0x40;
    const sent = this.site.now() + (bytes.length * 9 - (last ? 8 - last : 0) + 2) * BIT;
    const answer = this.present ? this.card.hear(bytes, last === 7 && bytes.length === 1) : undefined;
    if (!answer) return this.silence(sent);
    this.due = {
      at: sent + PAUSE + (answer.bytes.length * 9 + 2) * BIT,
      does: () => {
        this.queue = [...answer.bytes];
        memory[CONTROL] = (memory[CONTROL]! & 0xf8) | answer.bits;
        // The end of a message was heard. The command itself goes on until the program stops it.
        memory[IRQ]! |= 0x20;
      },
    };
  }

  /** The key, the block and the number of the card are in the queue. */
  private unlock(): void {
    const { memory } = this;
    if (this.queue.length < 12) return;
    const [way, block, ...rest] = this.queue.splice(0, 12) as [number, number, ...number[]];
    const now = this.site.now();
    if (!this.present || !this.card.open(way === 0x61, block, rest.slice(0, 6), rest.slice(6))) return this.silence(now);
    // Three messages go back and forth, about 20 bytes.
    this.due = {
      at: now + 180 * BIT + 3 * PAUSE,
      does: () => {
        memory[STATUS2]! |= 0x08;
        this.idle();
      },
    };
  }
}

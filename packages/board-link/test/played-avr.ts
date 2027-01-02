import type { Signals } from '../src/line.ts';
import { PlayedBoard, type Faults } from './played.ts';

export interface PlayedAvr extends Faults {
  signature?: readonly number[];
  /** Speed of its loader. */
  baud?: number;
  /** What its old program says all the time. */
  chatter?: string;
  /** One address of its memory that does not keep what is written. */
  worn?: number;
}

const FLASH = 32768;

/** An Uno, Nano or Pro Mini. STK500 as in the application note AVR061. */
export class PlayedUno extends PlayedBoard {
  readonly flash: Uint8Array;
  awake = false;
  starts = 0;
  protected readonly with: PlayedAvr;
  private words: number[] = [];
  private at = 0;

  constructor(all: PlayedAvr = {}, size = FLASH) {
    super(all);
    this.with = all;
    this.flash = new Uint8Array(size).fill(0xff);
  }

  protected override onSignals(before: Required<Signals>): void {
    // A capacitor: only the moment in which the wire is switched on counts.
    if (!before.dtr && this.dtr) {
      this.starts++;
      this.awake = true;
      this.words = [];
      if (this.with.noise) this.say(this.with.noise);
    }
  }

  protected onByte(byte: number): void {
    if (this.speed !== (this.with.baud ?? 115200)) return;
    if (!this.awake) return this.with.chatter ? this.say(this.with.chatter) : undefined;
    const { words } = this;
    words.push(byte);
    const length = { 0x30: 2, 0x41: 3, 0x42: 22, 0x45: 7, 0x50: 2, 0x51: 2, 0x55: 4, 0x56: 6, 0x74: 5, 0x75: 2 }[words[0]!] ?? (words[0] === 0x64 ? (words.length < 4 ? 5 : 5 + words[1]! * 256 + words[2]!) : 1);
    if (words.length < length) return;
    this.words = [];
    if (words[0] === 0x20 || words.at(-1) !== 0x20) return this.say([0x15]);
    this.say([0x14, ...this.answer(words), 0x10]);
  }

  private answer(w: readonly number[]): number[] {
    const count = w[1]! * 256 + w[2]!;
    switch (w[0]) {
      case 0x41:
        return [3];
      case 0x55:
        this.at = (w[1]! + w[2]! * 256) * 2;
        return [];
      case 0x64:
        this.put(this.at, w.slice(4, 4 + count));
        return [];
      case 0x74:
        return [...this.flash.subarray(this.at, this.at + count)];
      case 0x75:
        return [...(this.with.signature ?? [0x1e, 0x95, 0x0f])];
      case 0x51:
        this.awake = false;
        return [];
      default:
        return [];
    }
  }

  protected put(at: number, data: readonly number[]): void {
    this.flash.set(data, at);
    if (this.with.worn !== undefined) this.flash[this.with.worn] = 0;
  }
}

/** A Mega. STK500 version 2 as in the application note AVR068. */
export class PlayedMega extends PlayedUno {
  private message: number[] = [];
  private place = 0;

  constructor(all: PlayedAvr = {}) {
    super(all, 262144);
  }

  protected override onByte(byte: number): void {
    if (this.speed !== 115200 || !this.awake) return;
    const m = this.message;
    if (!m.length && byte !== 0x1b) return;
    m.push(byte);
    const length = m.length >= 5 ? 6 + m[2]! * 256 + m[3]! : Infinity;
    if (m.length < length) return;
    this.message = [];
    if (m.reduce((sum, b) => sum ^ b, 0)) return this.reply(m[1]!, [m[5]!, 0xc1]);
    this.reply(m[1]!, this.work(m.slice(5, -1)));
  }

  private reply(turn: number, body: readonly number[]): void {
    const message = [0x1b, turn, body.length >> 8, body.length & 255, 0x0e, ...body];
    this.say([...message, message.reduce((sum, b) => sum ^ b, 0)]);
  }

  private work(b: readonly number[]): number[] {
    const [id] = b as [number];
    const count = b[1]! * 256 + b[2]!;
    switch (id) {
      case 0x01:
        return [id, 0, 8, ...new TextEncoder().encode('AVRISP_2')];
      case 0x06:
        this.place = (((b[1]! & 127) << 24) | (b[2]! << 16) | (b[3]! << 8) | b[4]!) * 2;
        return [id, 0];
      case 0x10:
        return [id, 0];
      case 0x11:
        this.awake = false;
        return [id, 0];
      case 0x13:
        this.put(this.place, b.slice(10, 10 + count));
        this.place += count;
        return [id, 0];
      case 0x14: {
        const out = [...this.flash.subarray(this.place, this.place + count)];
        this.place += count;
        return [id, 0, ...out, 0];
      }
      case 0x1b:
        return [id, 0, (this.with.signature ?? [0x1e, 0x98, 0x01])[b[4]!]!, 0];
      default:
        return [id, 0xc9];
    }
  }
}

/** A Leonardo. It is its own loader for eight seconds after the port was opened with 1200. AVR109. */
export class PlayedLeonardo extends PlayedUno {
  /** Becomes true when the board leaves the computer to come back as its loader. */
  left = false;
  private got: number[] = [];
  private place = 0;

  override onClose(): void {
    if (this.speed === 1200 && !this.dtr) this.left = this.awake = true;
  }
  protected override onSignals(): void {}

  protected override onByte(byte: number): void {
    if (!this.awake) return;
    const g = this.got;
    g.push(byte);
    const letter = String.fromCharCode(g[0]!);
    const length = { A: 3, T: 2, g: 4, B: 4 }[letter] ?? 1;
    if (g.length < length || (letter === 'B' && g.length < 4 + g[1]! * 256 + g[2]!)) return;
    this.got = [];
    const count = g[1]! * 256 + g[2]!;
    if (letter === 'S') this.say('CATERIN');
    else if (letter === 'b') this.say([0x59, 0, 128]);
    else if (letter === 's') this.say([...(this.with.signature ?? [0x1e, 0x95, 0x87])].reverse());
    else if (letter === 'A') this.step((g[1]! * 256 + g[2]!) * 2);
    else if (letter === 'B') {
      this.put(this.place, g.slice(4));
      this.say([13]);
    } else if (letter === 'g') this.say(this.flash.subarray(this.place, this.place + count));
    else if ('PLTE'.includes(letter)) {
      if (letter === 'E') this.awake = false;
      this.say([13]);
    } else this.say('?');
  }
  private step(at: number): void {
    this.place = at;
    this.say([13]);
  }
}

import type { Kinds } from './device.ts';
import { LinePart } from './talk-line.ts';

/** Amperes with its fan and its laser on, and asleep. */
const [WORKS, SLEEPS] = [0.1, 200e-6];
/** Seconds between two messages when it talks on its own. */
const EVERY = 1;
/** Seconds after the start until the fan has brought in enough new air for a whole answer. */
const FULL = 10;

/**
 * How much of the dust is how small. The person sets the dust below 2.5 thousandths of a millimetre; the shares
 * of the smaller and the larger grains are our choice, as they are often found in rooms.
 */
const [SMALLER, LARGER] = [0.68, 1.2];
/** Grains above 0.3, 0.5, 1, 2.5, 5 and 10 thousandths of a millimetre in 0.1 litres of air, for each µg/m³. Our choice as well. */
const GRAINS = [185, 54, 9.5, 0.9, 0.25, 0.1];

const both = (n: number): [number, number] => [(n >> 8) & 255, n & 255];

/** The 32 bytes of a message: two for the start, the length, 13 numbers and the sum of all bytes before it. */
export function dustMessage(dust: number): number[] {
  const mass = [dust * SMALLER, dust, dust * LARGER].map(Math.round);
  // The first three are for a test with dust of one kind, the next three for ordinary air. Real sensors tell them apart in thick dust only.
  const words = [...mass, ...mass, ...GRAINS.map((n) => Math.min(0xffff, Math.round(dust * n))), 0];
  const bytes = [0x42, 0x4d, ...both(words.length * 2 + 2), ...words.flatMap(both)];
  return [...bytes, ...both(bytes.reduce((sum, b) => sum + b, 0))];
}

/** Counts dust with a laser and a small fan: PMS5003 and its relatives with the same message. */
export class Pms extends LinePart {
  /** Second since which the fan turns. Undefined while it sleeps. */
  private turns: number | undefined;
  /** It talks on its own. Otherwise it waits to be asked. */
  private talks = true;
  private next = 0;
  /** The program has sent it to sleep. */
  private told = false;
  private bytes = '';

  override start(): void {
    this.open(9600);
    this.talks = true;
    this.told = false;
    this.turns = undefined;
    this.bytes = '';
    this.site.load(SLEEPS);
    this.look();
  }
  override feel(): void {
    this.look();
  }

  /** Whether it may work: by its two pins and by what the program has said. */
  private look(): void {
    const free = this.high('reset', true);
    if (!free) {
      this.talks = true;
      this.told = false;
    }
    const on = free && this.high('off', true) && !this.told;
    if (on === (this.turns !== undefined)) return;
    const now = this.site.now();
    this.turns = on ? now : undefined;
    this.next = now + EVERY;
    this.site.load(on ? WORKS : SLEEPS);
    this.version++;
  }

  override act(): void {
    this.bytes += this.heard();
    while (this.command());
    this.look();
    const now = this.site.now();
    if (this.turns === undefined || now < this.next) return;
    if (this.talks) this.tell(this.next);
    while (this.next <= now) this.next += EVERY;
  }

  private tell(at: number): void {
    if (this.turns === undefined) return;
    const share = Math.min(1, (this.site.now() - this.turns) / FULL);
    this.say(String.fromCharCode(...dustMessage(this.site.sense('dust') * share)), at);
  }

  /** Takes one message of 7 bytes out of what has come. */
  private command(): boolean {
    const from = this.bytes.indexOf('\x42\x4d');
    if (from < 0) {
      this.bytes = this.bytes.slice(-1);
      return false;
    }
    if (this.bytes.length < from + 7) return false;
    const bytes = Array.from(this.bytes.slice(from, from + 7), (c) => c.charCodeAt(0));
    const [, , code, , value, high, low] = bytes as [number, number, number, number, number, number, number];
    if (bytes.slice(0, 5).reduce((sum, b) => sum + b, 0) !== high * 256 + low) {
      this.bytes = this.bytes.slice(from + 2);
      return true;
    }
    this.bytes = this.bytes.slice(from + 7);
    // Awake or not it hears the commands for sleep and for its way of talking. The manual names no answer to them.
    if (code === 0xe1) this.talks = value === 1;
    else if (code === 0xe4) this.told = value === 0;
    else if (code === 0xe2 && !this.talks) this.tell(0);
    return true;
  }
}

/** Seconds that a carbon dioxide sensor of this kind warms up. The manual of the MH-Z19C names one minute, the one of the MH-Z19B three. */
const WARMS = 60;
/** Parts in a million that it tells while it warms up. People have seen this number on many real ones; the manuals name none. */
const COLD = 410;
/** Seconds of one turn of the pulse, and of its fixed start and its fixed end. */
const [TURN, EDGE] = [1.004, 0.002];
/** The last byte of a message: together with bytes 1 to 7 it makes 0. */
export const dioxideSum = (bytes: readonly number[]): number => (256 - (bytes.slice(1, 8).reduce((sum, b) => sum + b, 0) & 255)) & 255;

/** Measures carbon dioxide with infrared light and answers over a serial line and with a long pulse: MH-Z19B and MH-Z19C. */
export class Mhz extends LinePart {
  private from = 0;
  private bytes = '';
  /** Highest value that it tells, as it leaves the factory. */
  private range = 5000;
  /** Sets its zero by itself, once a day. */
  private selfs = true;
  /** Second at which this turn of the pulse began, and how long it stays high. */
  private turn = 0;
  private long = 0;
  private up: boolean | undefined;

  override start(): void {
    this.open(9600);
    this.from = this.turn = this.site.now();
    this.bytes = '';
    this.up = undefined;
    this.long = this.pulse();
  }

  private get dioxide(): number {
    return this.site.now() - this.from < WARMS ? COLD : Math.round(this.site.sense('co2'));
  }
  /** Seconds that the pulse stays high. The desk moves in steps of about a millisecond, so it can be that much off. */
  private pulse(): number {
    return EDGE + (Math.min(this.dioxide, this.range) / this.range) * (TURN - 2 * EDGE);
  }

  override act(): void {
    this.bytes += this.heard();
    while (this.command());
    const out = this.job('out');
    if (out === undefined) return;
    const now = this.site.now();
    if (now >= this.turn + TURN) {
      this.turn += TURN * Math.floor((now - this.turn) / TURN);
      this.long = this.pulse();
    }
    const up = now < this.turn + this.long;
    if (up !== this.up) this.site.drive(out, up ? 'high' : 'low', 3.3);
    this.up = up;
  }

  private command(): boolean {
    const from = this.bytes.indexOf('\xff');
    if (from < 0) this.bytes = '';
    if (from < 0 || this.bytes.length < from + 9) return false;
    const bytes = Array.from(this.bytes.slice(from, from + 9), (c) => c.charCodeAt(0));
    if (dioxideSum(bytes) !== bytes[8]) {
      this.bytes = this.bytes.slice(from + 1);
      return true;
    }
    this.bytes = this.bytes.slice(from + 9);
    this.answer(bytes[2]!, bytes);
    return true;
  }

  private answer(code: number, bytes: readonly number[]): void {
    const { dioxide } = this;
    // The manuals name the first of these only. The others are known from people who have looked at real ones.
    if (code === 0x86) this.reply(code, ...both(Math.min(dioxide, this.range)), Math.round(this.site.sense('celsius')) + 40);
    else if (code === 0x85) this.reply(code, 0, 0, ...both(dioxide));
    else if (code === 0x79) {
      this.selfs = bytes[3] === 0xa0;
      this.reply(code, 1);
    } else if (code === 0x7d) this.reply(code, 0, 0, 0, 0, 0, Number(this.selfs));
    else if (code === 0x99) {
      // One manual puts the range at the bytes 3 and 4, real ones take it from 6 and 7.
      const range = (bytes[6]! << 8) + bytes[7]! || (bytes[3]! << 8) + bytes[4]!;
      if (range >= 1000) this.range = Math.min(10_000, range);
      this.reply(code, 1);
    } else if (code === 0x9b) this.reply(code, 0, 0, ...both(this.range));
    // The amount that its zero stands for (the manuals name 400), and how much it adds to the temperature.
    else if (code === 0x9c) this.reply(code, 0, 0, 0x01, 0x90);
    else if (code === 0xa3) this.reply(code, 0, 40);
    else if (code === 0x78) {
      // It starts anew and has to warm up again.
      this.reply(code, 1);
      this.from = this.site.now();
    } else if (code === 0xa0) this.reply(code, ...Array.from('0443', (c) => c.charCodeAt(0)));
    // Setting the zero (0x87) and the span (0x88) changes nothing here, because this one is always right.
  }
  private reply(...bytes: number[]): void {
    const all = [0xff, ...bytes, ...new Array<number>(7 - bytes.length).fill(0)];
    this.say(String.fromCharCode(...all, dioxideSum(all)));
  }
}

export const DUST: Kinds = { pms5003: Pms, 'mh-z19': Mhz };

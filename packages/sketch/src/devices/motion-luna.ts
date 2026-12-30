import { LinePart } from './talk-line.ts';

/** The places with a meaning after the power came on: address 0x10, 100 measurements a second, at least 100 of returned light, 0 to 900 cm. */
const FACTORY: readonly [at: number, value: number][] = [[0x22, 0x10], [0x25, 1], [0x26, 100], [0x2a, 100], [0x30, 0x20], [0x31, 0x03]];
/** Version 3.3.9, a serial number of our own and the word for "it is a Luna". */
const NAMES: readonly [at: number, text: string][] = [[0x0a, '\x09\x03\x03'], [0x10, 'COFF0000000001'], [0x3c, 'LUNA']];
/** Settings that "save" keeps. */
const [FIRST, LAST] = [0x22, 0x31];

/** Bytes in a second, and measurements that it makes inside in a second. All others are a whole part of them. */
const SPEED = 115200;
const INSIDE = 500;
/** Nearer than this many centimetres its numbers mean nothing. */
const BLIND = 20;
/**
 * Light that comes back from a white wall. The manual only gives the ends: 100 is just enough, which is so at
 * 8 metres, and usually it stays below 30000. In between it falls with the square of the distance, our choice.
 */
const light = (cm: number): number => Math.min(30000, Math.round(100 * (800 / Math.max(cm, 1)) ** 2));

/**
 * The TF-Luna. It talks over a serial line on its own; with its pin 5 at ground it waits on I2C instead.
 * Left out: the switch at a distance on pin 6, saving power, other speeds of the line, the formats with a
 * time or a number in them, and the filters.
 */
export class TfLuna extends LinePart {
  private memory = new Uint8Array(64);
  private saved: Uint8Array | undefined;
  private place = 0;
  /** Undefined until it has looked at its pin 5. */
  private wired: boolean | undefined;
  private address = 0x10;
  private due = 0;
  private asked = false;
  private format = 1;
  private bytes = '';
  private news = false;

  /** What was saved stays when the power goes. */
  override resume(before: TfLuna): void {
    this.saved = before.saved;
  }

  override start(): void {
    this.memory.fill(0);
    if (this.saved) this.memory.set(this.saved, FIRST);
    else this.restore();
    for (const [at, text] of NAMES) this.memory.set([...text].map((c) => c.charCodeAt(0)), at);
    this.address = this.memory[0x22]!;
    this.format = 1;
    this.bytes = '';
    this.asked = false;
    this.news = false;
    this.advice = undefined;
    this.wired = undefined;
    this.due = this.site.now() + this.beat;
  }
  private restore(): void {
    this.memory.fill(0, FIRST);
    for (const [at, value] of FACTORY) this.memory[at] = value;
    for (const [at, text] of NAMES) this.memory.set([...text].map((c) => c.charCodeAt(0)), at);
  }

  override feel(): void {
    const wired = !this.high('mode', true);
    if (wired === this.wired) return;
    this.wired = wired;
    if (wired) this.site.drive(this.tx, undefined);
    else this.open(SPEED);
    this.show(false);
  }
  /** Nobody is there on I2C while it uses the serial line. */
  override get ownAddress(): number {
    return this.wired ? this.address : -1;
  }

  private two(at: number): number {
    return this.memory[at]! + this.memory[at + 1]! * 256;
  }
  private pair(at: number, value: number): void {
    this.memory[at] = value & 255;
    this.memory[at + 1] = (value >> 8) & 255;
  }
  /** Seconds between two measurements. */
  private get beat(): number {
    return Math.max(2, Math.round(INSIDE / (this.two(0x26) || 100))) / INSIDE;
  }
  /** It only measures when it is told to. */
  private get waits(): boolean {
    return this.wired ? this.memory[0x23] === 1 : this.two(0x26) === 0;
  }

  override act(): void {
    if (!this.wired) {
      this.bytes += this.heard();
      while (this.command());
    }
    const now = this.site.now();
    while (this.due <= now) {
      const at = this.due;
      this.due += this.beat;
      if (!this.memory[0x25] || (this.waits && !this.asked)) continue;
      this.asked = false;
      this.measure(at);
      if (!this.wired) this.say(this.frame(), at);
    }
  }

  private measure(at: number): void {
    const cm = this.site.sense('centimetres');
    const amp = light(cm);
    const far = Math.round(cm);
    // Too little light: a number for "nothing there" stands for the distance.
    this.pair(0, amp < this.two(0x2a) ? this.two(0x2c) : Math.min(Math.max(far, this.two(0x2e)), this.two(0x30)));
    this.pair(2, amp);
    this.pair(4, Math.round(this.site.sense('celsius') * 100));
    this.pair(6, Math.floor(at * 1000));
    this.show(true);
    if (this.wired) this.advice = cm < BLIND ? { tr: 'Önündeki cisim 20 cm\'den yakın. Bu sensör o kadar yakını doğru ölçemez, gerçek hayatta çıkan sayıya güvenme.', en: 'The thing in front of it is nearer than 20 cm. This sensor cannot measure that close; do not trust the number in real life.' } : undefined;
  }

  /** Pin 6 on I2C: 1 from a new number until the program reads something. */
  private show(news: boolean): void {
    this.news = news;
    const pin = this.job('out');
    if (pin !== undefined) this.site.drive(pin, this.wired && news ? 'high' : 'low', 3.3);
  }

  /** One message on the serial line, as the program has chosen it. */
  private frame(): string {
    const cm = this.two(0);
    if (this.format === 2) return `${(cm / 100).toFixed(2)}\r\n`;
    const far = this.format === 6 ? cm * 10 : cm;
    const warm = Math.round((this.two(4) / 100 + 256) * 8);
    return closed([0x59, 0x59, far & 255, far >> 8, this.memory[2]!, this.memory[3]!, ...(this.format === 9 ? [] : [warm & 255, warm >> 8])]);
  }

  /** Takes one order off the serial line: 0x5A, how long it is, what to do, more about it, and a sum that it does not check. */
  private command(): boolean {
    const from = this.bytes.indexOf('Z');
    this.bytes = from < 0 ? '' : this.bytes.slice(from);
    const size = this.bytes.charCodeAt(1);
    if (!(size >= 4)) {
      if (this.bytes.length > 1) this.bytes = this.bytes.slice(1);
      return this.bytes.length > 1;
    }
    if (this.bytes.length < size) return false;
    const [, , what = 0, a = 0, b = 0] = [...this.bytes.slice(0, size)].map((c) => c.charCodeAt(0));
    this.bytes = this.bytes.slice(size);
    if (what === 0x01) this.answer(what, ...this.memory.subarray(0x0a, 0x0d));
    else if (what === 0x02) {
      this.answer(what, 0);
      this.again();
    } else if (what === 0x03) {
      this.pair(0x26, Math.min(250, a + b * 256));
      this.due = this.site.now() + this.beat;
      this.answer(what, a, b);
    } else if (what === 0x04) this.asked = true;
    else if (what === 0x05) {
      if ([1, 2, 6, 9].includes(a)) this.format = a;
      this.answer(what, this.format);
    } else if (what === 0x07) {
      this.memory[0x25] = a & 1;
      this.answer(what, a & 1);
    } else if (what === 0x10) {
      this.restore();
      this.answer(what, 0);
    } else if (what === 0x11) {
      this.save();
      this.answer(what, 0);
    }
    return true;
  }
  private answer(what: number, ...more: number[]): void {
    this.say(closed([0x5a, more.length + 4, what, ...more]));
  }
  private save(): void {
    this.saved = this.memory.slice(FIRST, LAST + 1);
  }
  private again(): void {
    this.start();
    this.feel();
  }

  override receive(bytes: readonly number[]): boolean {
    if (!bytes.length) return true;
    this.place = bytes[0]!;
    for (const byte of bytes.slice(1)) {
      const at = this.place++;
      if (at === 0x20 && byte === 1) this.save();
      else if (at === 0x21 && byte === 2) this.again();
      else if (at === 0x24 && byte === 1) this.asked = true;
      else if (at === 0x29 && byte === 1) this.restore();
      else if (at >= FIRST && at <= LAST) this.memory[at] = byte;
    }
    return true;
  }
  override request(count: number): number[] {
    if (this.news) this.show(false);
    return Array.from({ length: count }, () => this.memory[this.place++] ?? 0);
  }
}

/** The bytes and the last two digits of their sum behind them. */
const closed = (bytes: number[]): string => String.fromCharCode(...bytes, bytes.reduce((sum, b) => sum + b, 0) & 255);

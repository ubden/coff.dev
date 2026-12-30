import { Registers } from './measure-registers.ts';

/** Room for samples that nobody has fetched yet. */
const ROOM = 32;
/** Samples in a second, by the setting. */
const RATES = [50, 100, 200, 400, 800, 1000, 1600, 3200];
/** Light that comes back, in nanoamperes for each milliampere through the LED: with a finger and without. */
const FINGER = 244;
const NOTHING = 2;
/** Part of the infrared light that comes and goes with each heartbeat. */
const BEAT = 0.01;
/** Seconds for measuring the temperature of the chip. */
const WARM_TIME = 29e-3;

/** How much blood is in the finger during one heartbeat, 0 to 1: it comes quickly and goes slowly. */
const blood = (at: number): number => (at < 0.2 ? 0.5 - 0.5 * Math.cos((Math.PI * at) / 0.2) : 0.5 + 0.5 * Math.cos((Math.PI * (at - 0.2)) / 0.8));

/**
 * How much stronger the beat is in red light than in infrared. The usual formula turns this number into
 * percent of oxygen: -45.06 r² + 30.354 r + 94.845. This is the way back.
 */
const redShare = (percent: number): number => (30.354 + Math.sqrt(Math.max(0, 30.354 ** 2 - 4 * 45.06 * (percent - 94.845)))) / (2 * 45.06);

/** The MAX30102: shines red and infrared light into a finger and measures what comes back. */
export class Max30102 extends Registers {
  /** Red and infrared by turns for each sample, 18 bits each. */
  private readonly samples = Array.from({ length: ROOM }, () => [0, 0, 0, 0]);
  /** The byte of the sample that is fetched next. */
  private byte = 0;
  private full = false;
  /** When the last sample was taken. */
  private last = 0;
  /** Place within the heartbeat, 0 to 1. */
  private phase = 0;
  private warmAt = Infinity;

  override start(): void {
    this.fresh({ 0x00: 1, 0xfe: 3, 0xff: 0x15 });
    this.empty();
    this.last = this.site.now();
    this.warmAt = Infinity;
  }

  private empty(): void {
    this.memory.fill(0, 4, 7);
    this.byte = 0;
    this.full = false;
  }

  /** The lights that take turns: 1 is red, 2 is infrared. */
  private get lights(): number[] {
    const { memory } = this;
    const mode = memory[9]! & 7;
    if (memory[9]! & 0x80) return [];
    if (mode === 2) return [1];
    if (mode === 3) return [1, 2];
    if (mode !== 7) return [];
    const slots = [memory[0x11]! & 7, (memory[0x11]! >> 4) & 7, memory[0x12]! & 7, (memory[0x12]! >> 4) & 7];
    const end = slots.indexOf(0);
    return end < 0 ? slots : slots.slice(0, end);
  }

  /** Several samples can be made into one. */
  private get rate(): number {
    return RATES[(this.memory[0x0a]! >> 2) & 7]! / 2 ** Math.min(5, this.memory[8]! >> 5);
  }

  private count(light: number): number {
    const { memory, site } = this;
    const touched = site.sense('touch') > 0.5;
    const current = memory[light === 1 ? 0x0c : 0x0d]! * 0.2;
    const beat = touched ? BEAT * (light === 1 ? redShare(site.sense('oxygen')) : 1) * blood(this.phase) : 0;
    const back = current * (touched ? FINGER : NOTHING) * (1 - beat);
    const range = 2048 * 2 ** ((memory[0x0a]! >> 5) & 3);
    // Short flashes give fewer bits. The number always begins at the top bit.
    const step = 2 ** (3 - (memory[0x0a]! & 3));
    return Math.floor(Math.min(2 ** 18 - 1, (back / range) * 2 ** 18) / step) * step;
  }

  /** Takes the samples of the time that has passed. */
  private fill(): void {
    const { memory, site, lights } = this;
    const now = site.now();
    if (now >= this.warmAt) {
      const warm = Math.round(site.sense('celsius') * 16);
      memory[0x1f] = (warm >> 4) & 255;
      memory[0x20] = warm & 15;
      memory[1]! |= 2;
      memory[0x21] = 0;
      this.warmAt = Infinity;
    }
    if (!lights.length) return void (this.last = now);
    const { rate } = this;
    let due = Math.floor((now - this.last) * rate + 1e-6);
    if (due <= 0) return;
    this.last += due / rate;
    const share = site.sense('pulse') / 60 / rate;
    const rolls = (memory[8]! & 0x10) !== 0;
    // Nobody needs those that are lost anyway.
    const skip = Math.max(0, due - 2 * ROOM);
    this.phase = (this.phase + skip * share) % 1;
    if (rolls) memory[4] = (memory[4]! + skip) % ROOM;
    for (due -= skip; due > 0; due--) {
      this.phase = (this.phase + share) % 1;
      if (this.full && !rolls) {
        memory[5] = Math.min(31, memory[5]! + 1);
        continue;
      }
      this.samples[memory[4]!] = lights.map((light) => (light === 1 || light === 2 ? this.count(light) : 0));
      memory[4] = (memory[4]! + 1) % ROOM;
      this.full = memory[4] === memory[6];
      memory[0]! |= 0x40;
      const waiting = this.full ? ROOM : (memory[4]! - memory[6]! + ROOM) % ROOM;
      if (ROOM - waiting <= (memory[8]! & 15)) memory[0]! |= 0x80;
    }
  }

  protected override write(at: number, byte: number): void {
    this.fill();
    if (at <= 1 || at >= 0xfe) return;
    if (at === 9 && byte & 0x40) return this.start();
    if (at === 0x21) {
      if (byte & 1) this.warmAt = this.site.now() + WARM_TIME;
      return;
    }
    this.memory[at] = byte;
    if (at === 4 || at === 6) this.full = false;
    if (at === 6) this.byte = 0;
    // A new way to measure begins with an empty store.
    if (at === 9 && (byte & 7) !== 0) this.last = this.site.now();
  }

  protected override next(at: number): number {
    return at === 7 ? 7 : (at + 1) & 255;
  }

  protected override read(at: number): number {
    this.fill();
    const { memory } = this;
    if (at === 7) return this.fetch();
    const byte = memory[at]!;
    // Reading what happened clears it.
    if (at <= 1) memory[at] = 0;
    return byte;
  }

  /** The next byte out of the store: three for each light. */
  private fetch(): number {
    const { memory } = this;
    const place = memory[6]!;
    const sample = this.samples[place]!;
    const value = sample[Math.floor(this.byte / 3)] ?? 0;
    const byte = (value >> (16 - 8 * (this.byte % 3))) & 255;
    this.byte++;
    if (this.byte >= 3 * Math.max(1, this.lights.length)) {
      this.byte = 0;
      // Without a new sample the old one comes again.
      if (this.full || place !== memory[4]) memory[6] = (place + 1) % ROOM;
      this.full = false;
      memory[0]! &= ~0x40;
    }
    return byte;
  }
}

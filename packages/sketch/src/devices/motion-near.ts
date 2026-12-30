import { Device } from './device.ts';

/** Seconds from the end of the sleep until it answers. */
const BOOT = 0.0014;
/** Milliseconds before every distance measurement, and what the light of a second look adds. */
const BEFORE = 3.2;
const averageOf = (samples: number): number => 1.3 + samples * 0.0645;
/** Milliseconds until enough light has come back from something white, 10 centimetres away. Twice as far takes four times as long. */
const WHITE = 0.73;
const QUICKEST = 0.18;
/** Beyond this the numbers inside of the chip run over, says the data sheet. */
const OVER = 200;
/** One count of the light meter, without amplification and after 100 ms. */
const LUX = 0.32;
const GAINS = [20, 10, 5, 2.5, 1.67, 1.25, 1, 40];
/** The number at 0x96 that stands for whole millimetres. Smaller ones let the result count in 2 or 3 mm. */
const WHOLE = 253;

type Job = { due: number; first: number; on: boolean };

/**
 * Measures short distances with invisible light, and how bright it is: VL6180X. Places in its memory have two
 * bytes. How much light comes back is our choice: that of something white, which gives back 88 percent.
 * Left out: the list of the last results, light that bounces back from a window in front, and how strong
 * sunlight shortens the distance.
 */
export class Vl6180x extends Device {
  private readonly memory = new Uint8Array(0x400);
  private place = 0;
  private ready = 0;
  /** Measurements that run, or wait for their next turn. */
  private far: Job | undefined;
  private bright: Job | undefined;
  private line: boolean | undefined;

  override start(): void {
    this.reset();
    this.ready = 0;
    this.advice = undefined;
  }
  private reset(): void {
    this.memory.fill(0);
    const fresh = {
      0x00: 0xb4, 0x01: 1, 0x02: 3, 0x03: 1, 0x04: 2, 0x10: 0x60, 0x11: 0x20, 0x16: 1, 0x19: 0xff, 0x1b: 0xff, 0x1c: 0x31, 0x21: 0x14, 0x2c: 0xa0, 0x2d: 0x11,
      0x3a: 0xff, 0x3b: 0xff, 0x3e: 0xff, 0x3f: 0x06, 0x4d: 1, 0x4e: 1, 0x97: WHOLE, 0x10a: 48, 0x212: 0x29,
    };
    for (const [at, value] of Object.entries(fresh)) this.memory[Number(at)] = value;
    this.far = this.bright = undefined;
    this.show();
  }

  /** While its sleep pin is low nobody is there. A program can give the chip another address, until the next start. */
  override get ownAddress(): number {
    return !this.high('off', true) || this.site.now() < this.ready ? -1 : this.memory[0x212]! & 127;
  }
  override edge(pin: string, high: boolean): void {
    if (pin !== this.job('off')) return;
    if (high) {
      this.ready = this.site.now() + BOOT;
      this.show();
    } else this.reset();
  }

  private two(at: number): number {
    return this.memory[at]! * 256 + this.memory[at + 1]!;
  }

  /** What comes out for the distance of now, and how many milliseconds it takes. */
  private look(): { value: number; error: number; ms: number } {
    const { memory } = this;
    const mm = this.site.sense('centimetres') * 10;
    const count = averageOf(memory[0x10a]!);
    const flash = Math.max(QUICKEST, WHITE * (mm / 100) ** 2);
    const most = memory[0x1c]! & 63;
    if (flash + count > most) return { value: 255, error: 7, ms: BEFORE + most };
    const scale = (this.two(0x96) || WHOLE) / WHOLE;
    const value = Math.round(mm * scale) + ((memory[0x24]! << 24) >> 24);
    const error = value < 0 ? 14 : mm * scale > OVER ? 15 : 0;
    return { value: error === 15 ? 255 : Math.max(0, Math.min(255, value)), error, ms: BEFORE + flash + count };
  }
  private get shutter(): number {
    return (this.two(0x40) & 511) + 1;
  }

  override act(): void {
    this.settle();
  }
  private settle(): void {
    const now = this.site.now();
    const { memory, bright, far } = this;
    if (bright && now >= bright.due) {
      const counts = Math.round((this.site.sense('lux') * GAINS[memory[0x3f]! & 7]! * this.shutter) / 100 / LUX);
      const value = Math.min(65535, counts);
      memory[0x50] = value >> 8;
      memory[0x51] = value & 255;
      memory[0x4e] = (counts > 65535 ? 0x10 : 0) | 1;
      this.tell(value, this.two(0x3a), this.two(0x3c), 3);
      // One after the other: the distance follows the light at once.
      if (memory[0x2a3]! & 1) this.far = { due: now + this.look().ms / 1000, first: now, on: false };
      this.bright = this.again(bright, memory[0x3e]!, this.shutter);
    }
    if (far && now >= far.due) {
      const seen = this.look();
      memory[0x62] = memory[0x64] = seen.value;
      memory[0x4d] = (seen.error << 4) | 1;
      this.tell(seen.value, memory[0x19]!, memory[0x1a]!, 0);
      this.far = this.again(far, memory[0x1b]!, seen.ms);
    }
  }
  /** The next turn of something that goes on by itself. */
  private again(job: Job, pause: number, ms: number): Job | undefined {
    if (!job.on) return undefined;
    const first = Math.max(job.first + (Math.min(pause, 254) + 1) / 100, this.site.now());
    return { due: first + ms / 1000, first, on: true };
  }

  /** Whether a result is worth a message: always, or only when it is under or over a border. */
  private tell(value: number, high: number, low: number, at: 0 | 3): void {
    const { memory } = this;
    const way = (memory[0x14]! >> at) & 7;
    if (!(way === 4 || (way & 1 && value < low) || (way & 2 && value > high)) || way > 4) return;
    memory[0x4f] = (memory[0x4f]! & ~(7 << at)) | (way << at);
    this.show();
  }
  /** Its alarm pin can only pull down; a resistor on the module makes the 1. It is 0 while the chip sleeps. */
  private show(): void {
    const way = this.memory[0x11]!;
    const line = this.high('off', true) && ((way & 0x1e) !== 0x10 || (this.memory[0x4f] !== 0) === ((way & 0x20) !== 0));
    if (line === this.line) return;
    this.line = line;
    const pin = this.job('out');
    if (pin !== undefined) this.site.drive(pin, line ? 'high' : 'low', 2.8);
  }

  override receive(bytes: readonly number[]): boolean {
    if (!bytes.length) return true;
    this.place = bytes[0]! * 256 + (bytes[1] ?? 0);
    if (bytes.length === 1 || this.place > 0x3ff) this.advice = { tr: 'Bu çip VL6180X. Yerleri iki baytla söylenir, bu yüzden VL53L0X için yazılmış bir kütüphane onunla çalışmaz. VL6180X kütüphanesini kullan.', en: 'This chip is a VL6180X. Its places are told with two bytes, so a library written for the VL53L0X does not work with it. Use a library for the VL6180X.' };
    for (const byte of bytes.slice(2)) this.write(this.place++, byte);
    return true;
  }
  override request(count: number): number[] {
    this.settle();
    return Array.from({ length: count }, () => {
      const at = this.place++;
      const byte = this.memory[at] ?? 0;
      return (at === 0x4d && this.busy(this.far)) || (at === 0x4e && this.busy(this.bright)) ? byte & 0xfe : byte;
    });
  }
  private busy(job: Job | undefined): boolean {
    return job !== undefined && this.site.now() >= job.first;
  }

  private write(at: number, byte: number): void {
    const now = this.site.now();
    this.settle();
    const { memory } = this;
    if (at === 0x15) {
      memory[0x4f]! &= ~((byte & 1 ? 7 : 0) | (byte & 2 ? 0x38 : 0) | (byte & 4 ? 0xc0 : 0));
      this.show();
      return;
    }
    if (at === 0x18 && byte & 1) {
      // Only one thing at a time: a new measurement breaks off the other one. What goes on by itself is stopped with the same bit.
      if (this.bright && !this.bright.on) this.bright = undefined;
      this.far = this.far?.on ? undefined : { due: now + this.look().ms / 1000, first: now, on: (byte & 2) !== 0 };
      return;
    }
    if (at === 0x38 && byte & 1) {
      if (this.far && !this.far.on) this.far = undefined;
      this.bright = this.bright?.on ? undefined : { due: now + this.shutter / 1000, first: now, on: (byte & 2) !== 0 };
      return;
    }
    // Results are only for reading; a repair that takes no time is over at once.
    if (at > 0x3ff || at === 0x18 || at === 0x38 || at === 0x2e || (at >= 0x4d && at < 0x84)) return;
    memory[at] = byte;
    this.show();
  }
}

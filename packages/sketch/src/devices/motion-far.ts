import { Device } from './device.ts';

/** Speed of the clock inside, in the way the chip writes it down, and what its slow clock counts in a millisecond. Each real chip has other numbers here. */
export const FAST = 0xb000;
export const SLOW = 744;
/** Microseconds that every measurement needs besides the two times in its memory. */
export const EXTRA = 4528;
/** Microseconds for one round of light flashes by the length of the flash train. */
export const roundOf = (fast: number, period: number): number => (2304 * 2 * (period + 1) * 2 ** 6) / fast;
/** A time in rounds as the chip writes it down: a number of 8 bits and how often it is doubled. */
export const roundsOf = (value: number): number => (value & 255) * 2 ** (value >> 8) + 1;

/** Seconds from the end of the sleep until it answers. */
const BOOT = 0.0012;
/** How far it sees in the dark by its distance setting, in millimetres. The last one needs 140 ms for a measurement to get to 4 metres. */
const SHORT = 1360;
const MEDIUM = 2900;
const LONG = 3600;
const FARTHEST = 4000;
/** Slightly more than what was measured comes out of the chip. The libraries put this right. */
export const GAIN = 2048 / 2011;
/** Light flashes that have to come back for a result, in millions a second. */
const FAINT = 1.5;

/**
 * The VL53L1X. Places in its memory have two bytes. ST has not published them, so they follow what the open
 * libraries use. Left out: choosing a part of the field of view, the correction for a window in front and
 * the changes with temperature.
 */
export class Vl53l1x extends Device {
  private readonly memory = new Uint8Array(512);
  private place = 0;
  private ready = 0;
  private mode: 'off' | 'once' | 'on' = 'off';
  private due = 0;
  /** A result waits for the program. */
  private news = false;
  private looked = 0;
  private count = 0;
  private line: boolean | undefined;

  override start(): void {
    this.reset();
    this.ready = 0;
    this.advice = undefined;
  }
  private reset(): void {
    this.memory.fill(0);
    const fresh = { 0x01: 0x29, 0x06: FAST >> 8, 0x07: FAST & 255, 0x30: 0x11, 0x46: 0x20, 0x5e: 1, 0x5f: 0xcc, 0x60: 0x0b, 0x61: 1, 0x62: 0xf1, 0x63: 0x09, 0x64: 1, 0x65: 0x68, 0x67: 0x80, 0x69: 0x78, 0x7f: 199, 0x80: 0xff, 0xde: SLOW >> 8, 0xdf: SLOW & 255, 0xe5: 3, 0x10f: 0xea, 0x110: 0xcc, 0x111: 0x10 };
    for (const [at, value] of Object.entries(fresh)) this.memory[Number(at)] = value;
    this.mode = 'off';
    this.news = false;
    this.count = 0;
    this.show();
  }

  /** While its sleep pin is low nobody is there. A program can give the chip another address. */
  override get ownAddress(): number {
    return !this.high('off', true) || this.site.now() < this.ready ? -1 : this.memory[1]! & 127;
  }
  override edge(pin: string, high: boolean): void {
    if (pin !== this.job('off')) return;
    if (high) this.ready = this.site.now() + BOOT;
    else this.reset();
  }

  private two(at: number): number {
    return this.memory[at]! * 256 + this.memory[at + 1]!;
  }
  private pair(at: number, value: number): void {
    this.memory[at] = value >> 8;
    this.memory[at + 1] = value & 255;
  }
  /** Seconds for one measurement. */
  private get time(): number {
    const { memory } = this;
    return (roundsOf(this.two(0x5e)) * roundOf(FAST, memory[0x60]!) + roundsOf(this.two(0x61)) * roundOf(FAST, memory[0x63]!) + EXTRA) / 1e6;
  }
  /** Seconds from one measurement to the next. */
  private get beat(): number {
    const pause = this.memory.subarray(0x6c, 0x70).reduce((sum, b) => sum * 256 + b, 0) / SLOW / 1000;
    return Math.max(this.time, pause);
  }

  override act(): void {
    this.settle();
  }

  /** Writes down the distance when a measurement is over. Until the program has cleared the last news it stays as it is. */
  private settle(): void {
    const now = this.site.now();
    if (this.mode === 'off' || this.news || now < this.due) return;
    const { memory } = this;
    const far = this.site.sense('centimetres') * 10;
    const flashes = memory[0x60]!;
    const most = flashes < 9 ? SHORT : flashes < 13 ? MEDIUM : this.time < 0.139 ? LONG : FARTHEST;
    const seen = far <= most;
    // 9: everything is fine. 5: nothing in the part it looks at. 4: too little light came back.
    memory[0x89] = seen ? 9 : most < LONG ? 5 : 4;
    memory[0x8b] = this.count;
    this.count = this.count === 255 ? 128 : this.count + 1;
    // A program can shift all results. The number counts in quarters of a millimetre.
    const shift = ((this.two(0x1e) << 19) >> 19) / 4;
    this.pair(0x96, seen ? Math.max(0, Math.round((far + shift) * GAIN)) : 0);
    this.pair(0x98, seen ? Math.min(65535, Math.round(FAINT * (most / Math.max(far, 40)) ** 2 * 128)) : 0);
    this.pair(0x8c, 200 << 8);
    this.news = this.wanted(seen ? far : undefined);
    this.looked = 0;
    if (this.mode === 'once') this.mode = 'off';
    else this.next(now);
    this.show();
  }
  private next(now: number): void {
    const { beat } = this;
    if (now >= this.due) this.due += Math.ceil((now - this.due + 1e-9) / beat) * beat;
  }

  /** Whether this distance is worth a message: always, or only on one side of two borders. */
  private wanted(far: number | undefined): boolean {
    const way = this.memory[0x46]!;
    if (way & 0x20) return true;
    if (far === undefined) return (way & 0x40) !== 0;
    const [top, low] = [this.two(0x72), this.two(0x74)];
    return [far < low, far > top, far < low || far > top, far >= low && far <= top][way & 3]!;
  }

  /** Its pin for alarms gives 2.8 V. Usually it goes to 0 when there is news. */
  private show(): void {
    const line = this.news !== ((this.memory[0x30]! & 0x10) !== 0);
    if (line === this.line) return;
    this.line = line;
    const pin = this.job('out');
    if (pin !== undefined) this.site.drive(pin, line ? 'high' : 'low', 2.8);
  }

  override receive(bytes: readonly number[]): boolean {
    if (!bytes.length) return true;
    this.place = bytes[0]! * 256 + (bytes[1] ?? 0);
    if (bytes.length === 1 || this.place > 0x1ff) this.advice = { tr: 'Bu çip VL53L1X. Yerleri iki baytla söylenir, bu yüzden VL53L0X için yazılmış bir kütüphane onunla çalışmaz. VL53L1X kütüphanesini kullan.', en: 'This chip is a VL53L1X. Its places are told with two bytes, so a library written for the VL53L0X does not work with it. Use a library for the VL53L1X.' };
    for (const byte of bytes.slice(2)) this.write(this.place++, byte);
    return true;
  }
  override request(count: number): number[] {
    this.settle();
    return Array.from({ length: count }, () => this.read(this.place++));
  }

  private write(at: number, byte: number): void {
    const now = this.site.now();
    this.settle();
    if (at === 0) {
      this.reset();
      this.memory[0xe5] = byte & 1 ? 3 : 0;
      return;
    }
    if (at === 0x86) {
      if (byte & 1 && this.news) {
        this.news = false;
        if (this.mode === 'on') this.next(now);
        this.show();
      }
      return;
    }
    if (at === 0x87) {
      this.memory[at] = byte;
      const run = byte & 0xf0;
      this.mode = run === 0x40 || run === 0x20 ? 'on' : run === 0x10 ? 'once' : 'off';
      this.count = 0;
      this.due = now + this.time;
      return;
    }
    // Its name and its results are only for reading.
    if (at > 0x87) return;
    this.memory[at] = byte;
    this.show();
  }

  private read(at: number): number {
    if (at === 0x31) return (this.memory[at]! & 0xfe) | Number(this.line);
    // The same result again and again: the program has not said that it has seen it.
    if (at === 0x96 && this.news && this.mode === 'on' && ++this.looked > 3) this.advice = { tr: 'Mesafe hep aynı kalıyor, çünkü program sonucu aldığını söylemiyor. Her okumadan sonra clearInterrupt() çağır, sensör yeni ölçümünü o zaman verir.', en: 'The distance stays the same because the program does not say that it has taken the result. Call clearInterrupt() after each reading; only then does the sensor give its next measurement.' };
    return this.memory[at] ?? 0;
  }
}

import { Device, pinWith } from './device.ts';

/** The check byte of Dallas chips. */
export const dallas = (bytes: readonly number[], begin = 0): number =>
  bytes.reduce((sum, byte) => {
    let crc = sum ^ byte;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >> 1) ^ 0x8c : crc >> 1;
    return crc;
  }, begin);

/** Every sensor has another number, which always stays the same for the same part. */
function numberOf(uid: string): number[] {
  let mix = 0x811c9dc5;
  for (const c of uid) mix = Math.imul(mix ^ c.codePointAt(0)!, 0x01000193) >>> 0;
  mix = Math.imul(mix ^ (mix >>> 15), 0x2c1b3c6d) >>> 0;
  const seven = [0x28, mix & 255, (mix >>> 8) & 255, (mix >>> 16) & 255, mix >>> 24, 0, 0];
  return [...seven, dallas(seven)];
}

/** Seconds for one measurement with 9, 10, 11 and 12 bits. */
const SECONDS = [93.75e-3, 187.5e-3, 375e-3, 750e-3];
/** Seconds to write the settings into the memory that stays. */
const STORE = 10e-3;

/**
 * The thermometer DS18B20. It hears single bits, because all sensors on the wire speak at once while the
 * board looks for their numbers. A 0 wins on the wire, whoever sends it.
 */
export class Ds18b20 extends Device {
  readonly number = numberOf(this.site.uid);
  /** Its pin for the messages. */
  readonly data = this.job('data') ?? pinWith(this.site.item, '1-Wire')?.id ?? 'DQ';
  /** Upper alarm, lower alarm and number of bits. They stay without power. */
  private readonly kept = [0x4b, 0x46, 0x7f];
  private pad: number[] = [];
  private stage: 'off' | 'choose' | 'match' | 'search' | 'order' | 'store' | 'speak' | 'work' = 'off';
  private bits: number[] = [];
  private turn = 0;
  private ready = 0;
  private next: number | undefined;
  private alarm = false;

  override start(): void {
    // 85 degrees until the first measurement is over.
    this.pad = [0x50, 0x05, ...this.kept, 0xff, 0x0c, 0x10];
    Object.assign(this, { stage: 'off', bits: [], turn: 0, ready: 0, next: undefined, alarm: false });
  }

  /** The long low signal that starts every exchange. Gives whether the sensor answers. */
  reset(): boolean {
    this.stage = 'choose';
    this.bits = [];
    return true;
  }

  private settle(): void {
    if (this.next === undefined || this.site.now() < this.ready) return;
    this.pad[0] = this.next & 255;
    this.pad[1] = (this.next >> 8) & 255;
    // After a measurement this byte is no longer the one from the start, so a program can tell a real 85 °C from none.
    this.pad[6] = 0x10 - (this.next & 15);
    const whole = this.next >> 4;
    this.alarm = whole >= (this.pad[2]! << 24) >> 24 || whole <= (this.pad[3]! << 24) >> 24;
    this.next = undefined;
  }

  private say(bytes: readonly number[]): void {
    this.stage = 'speak';
    this.bits = bytes.flatMap((b) => Array.from({ length: 8 }, (_, i) => (b >> i) & 1));
  }

  /** One bit from the board. */
  write(bit: 0 | 1): void {
    this.settle();
    if (this.stage === 'search') {
      // Whoever has another bit here is out until the next reset.
      if (this.numberBit(this.turn) !== bit) this.stage = 'off';
      else if (++this.turn === 64) this.stage = 'order';
      this.bits = [];
      return;
    }
    if (this.stage === 'off' || this.stage === 'speak' || this.stage === 'work') return;
    this.bits.push(bit);
    if (this.stage === 'match' && this.bits.length === 64) {
      this.stage = this.bytes().every((b, i) => b === this.number[i]) ? 'order' : 'off';
      this.bits = [];
    } else if (this.stage === 'store' && this.bits.length === 24) {
      const [high, low, how] = this.bytes() as [number, number, number];
      this.pad.splice(2, 3, high, low, (how & 0x60) | 0x1f);
      this.stage = 'off';
    } else if (this.stage === 'choose' && this.bits.length === 8) this.choose(this.bytes()[0]!);
    else if (this.stage === 'order' && this.bits.length === 8) this.order(this.bytes()[0]!);
  }

  /** The bit it puts on the wire when the board asks. */
  read(): 0 | 1 {
    this.settle();
    if (this.stage === 'search') {
      const bit = this.numberBit(this.turn);
      this.bits.push(0);
      return (this.bits.length === 1 ? bit : 1 - bit) as 0 | 1;
    }
    if (this.stage === 'speak') return (this.bits.shift() ?? 1) as 0 | 1;
    // While it works it answers 0.
    return this.stage === 'work' && this.site.now() < this.ready ? 0 : 1;
  }

  private numberBit(i: number): number {
    return (this.number[i >> 3]! >> (i & 7)) & 1;
  }

  private bytes(): number[] {
    return Array.from({ length: this.bits.length / 8 }, (_, i) => this.bits.slice(i * 8, i * 8 + 8).reduce((sum, b, j) => sum | (b << j), 0));
  }

  /** Commands that say which of the sensors is meant. */
  private choose(command: number): void {
    this.bits = [];
    this.turn = 0;
    if (command === 0xcc) this.stage = 'order';
    else if (command === 0x55) this.stage = 'match';
    else if (command === 0x33) this.say(this.number);
    else if (command === 0xf0 || (command === 0xec && this.alarm)) this.stage = 'search';
    else this.stage = 'off';
  }

  /** Commands for the thermometer itself. */
  private order(command: number): void {
    const now = this.site.now();
    this.bits = [];
    this.stage = 'work';
    if (command === 0x44) {
      const bits = (this.pad[4]! >> 5) & 3;
      const warm = Math.max(-55, Math.min(125, this.site.sense('celsius')));
      this.next = (Math.round(warm * 16) >> (3 - bits)) << (3 - bits);
      this.ready = now + SECONDS[bits]!;
    } else if (command === 0xbe) this.say([...this.pad, dallas(this.pad)]);
    else if (command === 0x4e) this.stage = 'store';
    else if (command === 0x48) {
      this.kept.splice(0, 3, ...this.pad.slice(2, 5));
      this.ready = Math.max(this.ready, now + STORE);
    } else if (command === 0xb8) this.pad.splice(2, 3, ...this.kept);
    // It has a supply of its own, so it answers 1.
    else if (command === 0xb4) this.say([255]);
    else this.stage = 'off';
  }
}

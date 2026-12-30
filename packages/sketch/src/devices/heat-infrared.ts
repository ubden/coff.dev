import { Device, pinWith } from './device.ts';
import { Registers, word } from './measure-registers.ts';
import { numberOf } from './talk-line.ts';

/** The check byte of SMBus over all bytes of a message, addresses included: CRC-8 with x^8 + x^2 + x + 1. */
export const pec = (bytes: readonly number[]): number => {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = ((crc << 1) ^ (crc & 128 ? 7 : 0)) & 255;
  }
  return crc;
};

const KELVIN = 273.15;
/** Places in the fixed memory that a program may change. */
const OPEN_CELLS = [0, 1, 2, 3, 4, 5, 14, 15, 25];
const EMISSIVITY = 4;
/** Seconds: until the first value, between two values, and how long SDA has to be low to wake it. */
const [FIRST, EACH, KNOCK] = [0.25, 0.1, 0.033];

/**
 * The MLX90614 looks at the warmth that a thing sends out: the sense "target". "celsius" is its own temperature.
 * The target is taken as dull and dark. When a program sets an emissivity below 1, the chip thinks that a part
 * of the light comes from the room, so the number for a hot thing goes up, as on the real one.
 * Left out: PWM output, the slow filters, the raw light values and a new address (the cell can be written only).
 */
export class Mlx90614 extends Device {
  private readonly cells = new Uint16Array(32);
  private room = 0;
  private thing = 0;
  private command = 0;
  private due = 0;
  private measured = false;
  private asleep = false;
  private low: number | undefined;

  override start(): void {
    this.cells.fill(0);
    this.cells[EMISSIVITY] = 0xffff;
    this.cells[14] = this.address;
    // From -20 to 120 degrees, in hundredths of a kelvin. It counts only for the PWM output.
    this.cells.set([39315, 25315]);
    const own = numberOf(this.site.uid);
    this.cells.set([own & 0xffff, own >>> 16, 0, 0], 28);
    this.room = this.thing = this.command = 0;
    this.measured = this.asleep = false;
    this.low = undefined;
    this.due = this.site.now() + FIRST;
    this.advice = undefined;
  }
  private get address(): number {
    return Number(this.site.item.i2c?.addresses[0] ?? 0x5a);
  }
  override get ownAddress(): number | undefined {
    return this.asleep ? -1 : undefined;
  }

  private look(): void {
    const now = this.site.now();
    if (now < this.due) return;
    this.measured = true;
    this.due = now + EACH;
    const room = this.site.sense('celsius') + KELVIN;
    const target = this.site.sense('target') + KELVIN;
    const share = Math.max(0.1, this.cells[EMISSIVITY]! / 65535);
    this.room = Math.round(room * 50);
    // The light goes with the fourth power of the temperature.
    const thing = Math.max(0, (target ** 4 - room ** 4) / share + room ** 4) ** 0.25;
    this.thing = Math.max(0x27ad, Math.min(0x7fff, Math.round(thing * 50)));
  }

  override receive(bytes: readonly number[]): boolean {
    if (!bytes.length) return true;
    this.command = bytes[0]!;
    const early = bytes.length === 1 && this.command < 0x20 && !this.measured && this.site.now() < this.due;
    this.advice = early
      ? {
          tr: 'MLX90614 ilk ölçümünü güç geldikten 0,25 saniye sonra bitirir. Program daha önce okudu. setup sonuna delay(300); koy.',
          en: 'The MLX90614 finishes its first measurement 0.25 seconds after the power comes on. The program reads earlier. Put delay(300); at the end of setup.',
        }
      : undefined;
    if (bytes.length === 1) return true;
    const last = bytes.at(-1)!;
    // Without the right check byte nothing happens.
    if (pec([this.address << 1, ...bytes.slice(0, -1)]) !== last) return false;
    if (this.command === 0xff) {
      if (this.site.item.chip?.includes('-A')) {
        this.advice = { tr: 'Bu MLX90614 5 V ile çalışan türdendir ve uyuyamaz. Uyku yalnız 3 V türünde vardır.', en: 'This MLX90614 is the kind for 5 V and cannot sleep. Only the kind for 3 V can.' };
        return false;
      }
      this.asleep = true;
      this.advice = { tr: "MLX90614 uyuyor. Uyandırmak için SDA hattını en az 33 ms boyunca 0'da tut, sonra 0,25 saniye bekle.", en: 'The MLX90614 is asleep. To wake it, keep the line SDA at 0 for at least 33 ms, then wait 0.25 seconds.' };
      this.version++;
      return true;
    }
    const cell = this.command - 0x20;
    if (bytes.length !== 4 || !OPEN_CELLS.includes(cell)) return false;
    const value = bytes[1]! | (bytes[2]! << 8);
    // A cell has to be made empty first. Writing over an old value does not work.
    if (value === 0 || this.cells[cell] === 0) this.cells[cell] = value;
    return true;
  }

  override request(count: number): number[] {
    const { command, address } = this;
    let value = 0;
    if (command < 0x20) {
      this.look();
      value = command === 6 ? this.room : command === 7 ? this.thing : 0;
    } else if (command < 0x40) value = this.cells[command - 0x20]!;
    else if (command === 0xf0) value = this.measured ? 0x10 : 0;
    const bytes = [value & 255, value >> 8];
    // The flags are read without asking for them first.
    const said = command === 0xf0 ? [(address << 1) | 1, command] : [address << 1, command, (address << 1) | 1];
    bytes.push(pec([...said, ...bytes]));
    return Array.from({ length: count }, (_, i) => bytes[i] ?? 255);
  }

  override edge(pin: string, high: boolean): void {
    if (!this.asleep || pin !== pinWith(this.site.item, 'I2C SDA')?.id) return;
    const now = this.site.now();
    if (!high) this.low = now;
    else if (this.low !== undefined && now - this.low >= KNOCK) {
      this.asleep = this.measured = false;
      this.advice = undefined;
      this.due = now + FIRST;
    }
  }
}

/** How much of the warm thing a dot of the picture sees: the four in the middle all of it, the edge nothing. */
const SEES = Array.from({ length: 64 }, (_, i) => {
  const far = Math.hypot((i % 8) - 3.5, (i >> 3) - 3.5);
  return Math.max(0, Math.min(1, 1 - (far - 0.75) / 2.25));
});

/**
 * The AMG8833, a camera for warmth with 8 x 8 dots. The room ("celsius") is all around, and in the middle there is
 * something round with the temperature "target". Between them the dots change step by step.
 * Left out: the 15 seconds until the real one is steady, and the pause of the two stand-by modes.
 */
export class Amg8833 extends Registers {
  private due = 0;
  private dots: number[] = [];
  private before: number[] = [];

  override start(): void {
    this.fresh({});
    this.dots = [];
    this.before = [];
    this.due = this.site.now() + 0.1;
    this.show();
  }
  private get sleeps(): boolean {
    return this.memory[0] === 0x10;
  }

  override act(): void {
    const now = this.site.now();
    if (now < this.due || this.sleeps) return;
    this.due = now + (this.memory[2]! & 1 ? 1 : 0.1);
    const { memory: m } = this;
    const room = this.site.sense('celsius');
    const target = this.site.sense('target');
    this.before = this.dots;
    this.dots = SEES.map((share) => word((room + (target - room) * share) * 4));
    const last = this.before;
    const twice = m[7]! & 0x20 && last.length;
    this.dots.forEach((dot, i) => this.pairLow(0x80 + 2 * i, (twice ? Math.round((dot + last[i]!) / 2) : dot) & 0xfff));
    // The temperature of the chip has a sign in front instead of the usual two's complement.
    const own = Math.min(2047, Math.round(Math.abs(room) * 16));
    this.pairLow(0x0e, own | (room < 0 ? 0x800 : 0));
    this.watch();
  }

  /** Compares each dot with the limits, or its change since the last picture. */
  private watch(): void {
    const { memory: m } = this;
    const limit = (at: number) => ((m[at]! | (m[at + 1]! << 8)) << 20) >> 20;
    const [above, below, back] = [limit(8), limit(10), limit(12)];
    this.dots.forEach((dot, i) => {
      const at = 0x10 + (i >> 3);
      const bit = 1 << (i & 7);
      const value = m[3]! & 2 ? dot : dot - (this.before[i] ?? dot);
      const was = m[at]! & bit;
      if (value > above || value < below) m[at] = m[at]! | bit;
      else if (was && value < above - back && value > below + back) m[at] = m[at]! & ~bit;
    });
    if (m.subarray(0x10, 0x18).some(Boolean)) m[4] = m[4]! | 2;
    this.show();
  }
  private show(): void {
    const pin = this.job('out');
    const calls = this.memory.subarray(0x10, 0x18).some(Boolean);
    // Nobody holds the pin until a program switches it on.
    if (pin !== undefined) this.site.drive(pin, !(this.memory[3]! & 1) ? undefined : calls ? 'low' : 'high', 3.3);
  }

  protected override write(at: number, byte: number): void {
    const { memory: m } = this;
    if (at === 1) {
      // 0x30 takes back the alarms, 0x3f also all settings.
      if (byte === 0x3f) {
        this.fresh({});
        this.due = this.site.now() + 0.05;
      }
      m[4] = 0;
      m.fill(0, 0x10, 0x18);
    } else if (at === 5) m[4] = m[4]! & ~(byte & 14);
    // A program writes 0x50, 0x45, 0x57 and 0 to the place 0x1f before it changes the average. Not checked here.
    else if (at <= 13 && at !== 4) m[at] = byte;
    if (at === 0 && byte === 0) this.due = Math.max(this.due, this.site.now() + 0.05);
    this.show();
  }
}

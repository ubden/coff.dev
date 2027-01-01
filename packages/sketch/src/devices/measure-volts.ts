import { Device, type Port } from './device.ts';
import { Registers, word } from './measure-registers.ts';

/** Seconds for one measurement with 9, 10, 11 and 12 bits. */
const ADC_TIMES = [84e-6, 148e-6, 276e-6, 532e-6];

/** The INA219: measures the current by the volts that a small resistor on the board takes away, and the volts behind it. */
export class Ina219 extends Registers {
  /** Settings, volts at the resistor, volts behind it, power, current, scale. */
  private words = [0x399f, 0, 0, 0, 0, 0];
  private begun = 0;
  private done = 0;

  override start(): void {
    this.words = [0x399f, 0, 0, 0, 0, 0];
    this.begin();
    // A real board takes much longer to start than this chip, so a first result is always there.
    this.begun -= 2 * this.time;
  }
  private begin(): void {
    this.begun = this.site.now();
    this.done = 0;
  }

  /** Nothing is connected to the side where the current comes in, or to the one where it goes out. */
  get open(): boolean {
    return this.site.volts(this.job('plus')!) === undefined || this.site.volts(this.job('minus')!) === undefined;
  }

  /** Seconds for the volts at the resistor and behind it, as far as they are switched on. */
  private get time(): number {
    const one = (how: number) => (how & 8 ? 532e-6 * 2 ** (how & 7) : ADC_TIMES[how & 3]!);
    const [setting] = this.words as [number];
    return (setting & 1 ? one((setting >> 3) & 15) : 0) + (setting & 2 ? one((setting >> 7) & 15) : 0);
  }

  private measure(): void {
    const { site, words } = this;
    const [setting, , , , , scale] = words as [number, number, number, number, number, number];
    const { time } = this;
    if (!time) return;
    const rounds = Math.floor((site.now() - this.begun) / time);
    // Without bit 2 it measures once for each order.
    if (rounds <= this.done || (!(setting & 4) && this.done)) return;
    this.done = rounds;
    const [plus, minus] = [site.volts(this.job('plus')!), site.volts(this.job('minus')!)];
    // The resistor joins both sides, so an open one has the volts of the other.
    const behind = minus ?? plus ?? 0;
    const before = plus ?? behind;
    if (setting & 1) {
      const most = 4000 * 2 ** ((setting >> 11) & 3);
      words[1] = Math.max(-most, Math.min(most, word((before - behind) / 10e-6)));
    }
    if (setting & 2) {
      const most = setting & 0x2000 ? 8000 : 4000;
      words[2] = (Math.max(0, Math.min(most, Math.round(behind / 4e-3))) << 3) | 2;
    }
    const current = Math.trunc((words[1]! * scale) / 4096);
    const power = Math.trunc((Math.abs(current) * (words[2]! >> 3)) / 5000);
    words[4] = word(current);
    words[3] = power & 0xffff;
    if (Math.abs(current) > 32767 || power > 65535) words[2]! |= 1;
  }

  override receive(bytes: readonly number[]): boolean {
    const [place, high, low] = bytes;
    if (place === undefined) return true;
    this.place = place;
    if (high === undefined || low === undefined) return true;
    this.measure();
    const value = high * 256 + low;
    if (place === 0) {
      if (value & 0x8000) return this.start(), true;
      this.words[0] = value;
      this.begin();
    }
    // The lowest bit of the scale is always 0.
    if (place === 5) this.words[5] = value & 0xfffe;
    return true;
  }

  override request(count: number): number[] {
    this.measure();
    const value = (this.words[this.place] ?? 0) & 0xffff;
    if (this.place === 3) this.words[2]! &= ~2;
    return Array.from({ length: count }, (_, i) => (i % 2 ? value & 255 : value >> 8));
  }
}

/** The MCP3008: measures volts at eight pins with 10 bits, over SPI. The MCP3004 is the same with four. */
export class Mcp3008 extends Device {
  /** Bits since the one that starts a measurement. Zero: it waits for that one. */
  private count = 0;
  private order = 0;
  private value = 0;

  override start(): void {
    this.count = 0;
  }
  override edge(pin: string, _high: boolean): void {
    // Each measurement begins and ends with the select pin.
    if (this.ports.some((port) => port.select === pin)) this.count = 0;
  }

  /** What is chosen measures against ground, or against its neighbour. */
  private measure(): number {
    const { site, order } = this;
    const pins = this.jobs('in');
    const volts = (input: number) => (pins[input] === undefined ? undefined : site.volts(pins[input])) ?? 0;
    // One with four inputs does not look at the top bit.
    const input = (order & 7) % pins.length;
    const share = (volts(input) - (order & 8 ? 0 : volts(input ^ 1))) / (site.volts(this.job('reference')!) || Infinity);
    return Math.max(0, Math.min(1023, Math.floor(share * 1024)));
  }

  private bit(given: number): number {
    if (!this.count) {
      this.count = given;
      this.order = 0;
      return 1;
    }
    const at = this.count++;
    if (at <= 4) this.order = this.order * 2 + given;
    if (at === 5) this.value = this.measure();
    // An empty bit, the number from its top bit on, and once more the other way round.
    if (at <= 5) return 1;
    return at === 6 || at > 25 ? 0 : (this.value >> (at <= 16 ? 16 - at : at - 16)) & 1;
  }

  override swap(byte: number, _port: Port): number {
    let back = 0;
    for (let i = 7; i >= 0; i--) back = back * 2 + this.bit((byte >> i) & 1);
    return back;
  }
}

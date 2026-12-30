import type { PinHand } from '@coff/project';
import { Device } from './device.ts';

const MODE1 = 0;
const MODE2 = 1;
const FIRST_LED = 0x06;
const ALL_LEDS = 0xfa;
const PRESCALE = 0xfe;
const RESTART = 0x80;
const AUTO_INCREMENT = 0x20;
const SLEEP = 0x10;
/** The clock inside, in hertz. */
const CLOCK = 25e6;

/** The PCA9685: sixteen outputs that switch on and off by themselves, for servos and lights. */
export class Pca9685 extends Device {
  private readonly memory = new Uint8Array(256);
  private place = 0;
  /** After sleeping the outputs stay quiet until a program starts them again. */
  private quiet = false;
  private readonly shown: string[] = [];

  override start(): void {
    this.memory.fill(0);
    this.memory[MODE1] = 0x11;
    this.memory[MODE2] = 0x04;
    this.memory.set([0xe2, 0xe4, 0xe8, 0xe0], 2);
    // All outputs start with the bit "always off".
    for (let i = 0; i < 16; i++) this.memory[FIRST_LED + i * 4 + 3] = 0x10;
    this.memory[PRESCALE] = 0x1e;
    this.place = 0;
    this.quiet = false;
    this.shown.length = 0;
  }

  override feel(): void {
    this.show();
  }

  override edge(pin: string): void {
    if (pin === this.job('off')) this.show();
  }

  /** The servo supply feeds the motors only. The chip itself lives from VCC. */
  private get volts(): number {
    return this.site.volts('VCC') ?? 0;
  }

  override receive(bytes: readonly number[]): boolean {
    if (this.volts < 2) return false;
    this.place = bytes[0]!;
    for (const byte of bytes.slice(1)) {
      this.write(this.place, byte);
      this.next();
    }
    if (bytes.length > 1) this.show();
    return true;
  }

  override request(count: number): number[] {
    return Array.from({ length: count }, () => {
      // Registers for all outputs at once can only be written.
      const byte = this.volts < 2 ? 255 : this.place >= ALL_LEDS && this.place < PRESCALE ? 0 : this.memory[this.place]!;
      this.next();
      return byte;
    });
  }

  private next(): void {
    if (this.memory[MODE1]! & AUTO_INCREMENT) this.place = this.place === 69 || this.place === PRESCALE ? 0 : (this.place + 1) & 255;
  }

  private write(place: number, byte: number): void {
    const { memory } = this;
    if (place === MODE1) {
      const slept = (memory[MODE1]! & SLEEP) !== 0;
      const sleeps = (byte & SLEEP) !== 0;
      // Sleeping while something is on leaves a mark, and a 1 at the same place starts it again.
      let mark = memory[MODE1]! & RESTART;
      if (sleeps && !slept && this.busy) {
        mark = RESTART;
        this.quiet = true;
      }
      if (byte & RESTART && !sleeps) {
        mark = 0;
        this.quiet = false;
      }
      memory[MODE1] = (byte & 0x7f) | mark;
    } else if (place === PRESCALE) {
      // While the outputs run, their frequency cannot be changed.
      if (memory[MODE1]! & SLEEP) memory[PRESCALE] = Math.max(3, byte);
    } else if (place >= ALL_LEDS && place < PRESCALE) {
      for (let i = 0; i < 16; i++) memory[FIRST_LED + i * 4 + place - ALL_LEDS] = byte;
      this.wake();
    } else {
      memory[place] = byte;
      if (place >= FIRST_LED && place < FIRST_LED + 64) this.wake();
    }
  }

  private wake(): void {
    this.quiet = false;
    this.memory[MODE1]! &= ~RESTART;
  }

  private get busy(): boolean {
    return Array.from({ length: 16 }, (_, i) => this.memory[FIRST_LED + i * 4 + 3]! & 0x10).some((off) => !off);
  }

  /** Share of the time that an output is on. */
  private duty(output: number): number {
    const { memory } = this;
    const at = FIRST_LED + output * 4;
    const [on, off] = [memory[at]! + memory[at + 1]! * 256, memory[at + 2]! + memory[at + 3]! * 256];
    if (off & 0x1000 || memory[MODE1]! & SLEEP || this.quiet) return 0;
    if (on & 0x1000) return 1;
    return (((off & 4095) - (on & 4095) + 4096) % 4096) / 4096;
  }

  private show(): void {
    const { memory } = this;
    const hertz = CLOCK / (4096 * (memory[PRESCALE]! + 1));
    const way = memory[MODE2]!;
    const volts = this.volts;
    const off = this.high('off', false);
    this.jobs('out').forEach((pin, i) => {
      let hand: PinHand | undefined;
      // "OE" at 1 switches everything off at once.
      if (off) hand = (way & 3) === 0 ? 'low' : (way & 3) === 1 && way & 4 ? 'high' : undefined;
      else {
        const duty = way & 0x10 ? 1 - this.duty(i) : this.duty(i);
        hand = duty <= 0 ? 'low' : duty >= 1 ? (way & 4 ? 'high' : undefined) : { hertz, duty };
      }
      const now = `${typeof hand === 'object' ? `${hand.hertz} ${hand.duty}` : hand} ${volts.toFixed(2)}`;
      if (now === this.shown[i]) return;
      this.shown[i] = now;
      this.site.drive(pin, hand, volts);
    });
  }
}

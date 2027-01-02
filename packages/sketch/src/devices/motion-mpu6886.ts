import { Device } from './device.ts';
import { Lean } from './motion-lean.ts';
import { word } from './measure-registers.ts';

/** Counts for one degree per second in its four ranges. */
const TURNS = [131, 65.5, 32.8, 16.4];

/**
 * The MPU-6886, acceleration and turning, as it sits inside of small computers from M5Stack. X points to the right and
 * Y to the upper edge of the picture on their display, so a board whose right side goes down shows it on X.
 * Left out: its memory for many values (FIFO), the alarm at movements and the self-test.
 */
export class Mpu6886 extends Lean {
  private seen = 0;
  private began = 0;

  override start(): void {
    this.settle();
    // It sleeps until a program wakes it up.
    this.fresh({ 0x1a: 0x80, 0x6b: 0x41, 0x75: 0x19 });
    this.began = this.site.now();
    this.seen = 0;
  }

  private get asleep(): boolean {
    return (this.memory[0x6b]! & 0x40) !== 0;
  }

  /** Measurements since it woke up. */
  private get count(): number {
    const filter = this.memory[0x1a]! & 7;
    const hertz = filter === 0 || filter === 7 ? 8000 : 1000 / (1 + this.memory[0x19]!);
    return this.asleep ? this.seen : Math.floor((this.site.now() - this.began) * hertz);
  }

  private measure(): void {
    if (this.asleep) return;
    const { memory } = this;
    const perG = 16384 >> ((memory[0x1c]! >> 3) & 3);
    const perDegree = TURNS[(memory[0x1b]! >> 3) & 3]!;
    // The sliders know a front and a left side: the front is the upper edge, the right side is X.
    const [front, left, up] = this.pull() as [number, number, number];
    [-left, front, up].forEach((g, i) => this.pair(0x3b + 2 * i, word(g * perG)));
    this.pair(0x41, word((this.site.sense('celsius') - 25) * 326.8));
    const [over, down, around] = this.turning() as [number, number, number];
    [-down, over, around].forEach((speed, i) => this.pair(0x43 + 2 * i, word(speed * perDegree)));
  }

  protected override write(at: number, byte: number): void {
    // The measured values and the name of the chip cannot be changed.
    if ((at >= 0x39 && at <= 0x48) || at === 0x75) return;
    if (at === 0x6b) {
      if (byte & 0x80) return this.start();
      // The last values stay while it sleeps.
      if (byte & 0x40) this.measure();
      else if (this.asleep) {
        this.began = this.site.now();
        this.seen = 0;
      }
    }
    this.memory[at] = byte;
  }

  protected override read(at: number): number {
    if (at === 0x3a) {
      const { count } = this;
      const fresh = count > this.seen;
      this.seen = count;
      return fresh ? 1 : 0;
    }
    if (at >= 0x3b && at <= 0x48) this.measure();
    return this.memory[at]!;
  }
}

/** A microphone on a board that sends a stream of single bits (PDM). The bits are too quick to be worked out here; libraries ask how loud it is around it. */
export class BitMicrophone extends Device {
  override start(): void {}

  /** 0 to 1. */
  get loudness(): number {
    return this.site.sense('loudness') / 100;
  }
}

import type { Device, Site } from './device.ts';
import { Lean } from './motion-lean.ts';
import { Lis3dh } from './motion-lis3dh.ts';

/** How often a hand turns round in a second when it shakes a small board, and how strongly it does so along x, y and z of the chip, in g. */
const SHAKES = 5;
const SWINGS = [1, 1.5, 1.2];

/**
 * The LSM303AGR on the back of a micro:bit. Its acceleration side answers as an LIS3DH does, with finer steps.
 * Its compass side is a second chip at 0x1E. The chip lies upside down behind the board, with its x to the right
 * and its y to the lower edge.
 */
export class Lsm303agr extends Lis3dh {
  protected override readonly finest = [0.98, 1.95, 3.9, 11.72];
  protected override readonly called = 'LSM303AGR';
  private readonly compass = new Compass(this.site);

  override start(): void {
    super.start();
    this.compass.start();
  }
  override feel(): void {
    super.feel();
    // The surroundings of a part that stays on the desk are new ones after each change of the circuit.
    (this.compass as { site: Site }).site = this.site;
    this.compass.feel();
  }
  override beside(address: number): Device | undefined {
    return address === 0x1e ? this.compass : undefined;
  }

  /** What both sides feel, turned to the front of the board as its own software does it: to the right edge, to the logo, and out of the back. In g and in microtesla. */
  get sides(): { pull: readonly number[]; north: readonly number[] } {
    return { pull: front(this.pull()), north: front(this.compass.north()) };
  }

  protected override pull(at = this.site.now()): number[] {
    if (this.site.sense('falling') > 0.5) return [0, 0, 0];
    const still = turned(this.up());
    if (this.shaken === undefined) return still;
    const swing = Math.sin(2 * Math.PI * SHAKES * (at - this.shaken));
    return still.map((g, i) => g + SWINGS[i]! * swing);
  }
}

/** From forward, left and up on the board to x, y and z of the chip behind it. A chip that is pulled at from above feels it as its minus. */
const turned = ([forward, left, up]: readonly number[]): number[] => [left!, -forward!, -up!];

/** The chip counts to the lower edge, the board to the logo. */
const front = ([x, y, z]: readonly number[]): number[] => [x!, -y!, z!];

/** Measurements a second. */
const RATES = [10, 20, 50, 100];
/** Microtesla of one step. */
const STEP = 0.15;
/** Seconds that a single measurement takes. */
const SINGLE = 0.0094;

/** The compass side: three axes with 16 bits. Left out: its alarms, its memory for the error of hard iron works, its temperature. */
class Compass extends Lean {
  private began = 0;
  private seen = 0;
  private onward = false;

  override start(): void {
    this.settle();
    this.fresh({ 0x4f: 0x40, 0x60: 3, 0x63: 0xe0 });
    this.began = this.site.now();
    this.seen = 0;
  }

  /** In microtesla along the sides of the chip. */
  north = (): number[] => turned(this.field());

  override receive(bytes: readonly number[]): boolean {
    this.onward = (bytes[0]! & 0x80) !== 0;
    return super.receive([bytes[0]! & 0x7f, ...bytes.slice(1)]);
  }
  protected override next(at: number): number {
    return this.onward ? (at + 1) & 0x7f : at;
  }

  private get count(): number {
    const passed = this.site.now() - this.began;
    const way = this.memory[0x60]! & 3;
    return way === 0 ? Math.floor(passed * RATES[(this.memory[0x60]! >> 2) & 3]!) : way === 1 && passed >= SINGLE ? 1 : 0;
  }

  protected override write(at: number, byte: number): void {
    if (!((at >= 0x45 && at <= 0x4a) || (at >= 0x60 && at <= 0x63) || at === 0x65 || at === 0x66)) return;
    if (at === 0x60 && byte & 0x60) return this.start();
    this.memory[at] = byte;
    if (at !== 0x60) return;
    this.began = this.site.now();
    this.seen = 0;
  }

  protected override read(at: number): number {
    const fresh = this.count - this.seen;
    if (at === 0x67) return (fresh > 0 ? 0x0f : 0) | (fresh > 1 ? 0xf0 : 0);
    if (at === 0x68 && fresh > 0) {
      this.north().forEach((micro, i) => this.pairLow(0x68 + 2 * i, micro / STEP));
      this.seen = this.count;
    }
    return this.memory[at]!;
  }
}

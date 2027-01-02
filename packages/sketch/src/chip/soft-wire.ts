import { pinWith, type Device } from '../devices/device.ts';
import type { World } from '../machine.ts';

/**
 * I2C that a program makes itself, pin by pin, or with the shift register of a small chip. On this desk the parts
 * understand whole messages, not single bits. So somebody has to sit at the wires, read the bits off them, hand the
 * messages on, and pull the data line down where a part would do so. That is what this does.
 */
export class SoftWire {
  readonly data: number;
  readonly clock: number;
  /** A part holds the line down now. */
  holds = false;
  private readonly world: World;
  /** What the program does with the two lines: it only ever pulls them down or lets go. */
  private sda = true;
  private scl = true;
  private step: 'idle' | 'address' | 'write' | 'read' = 'idle';
  /** Bits of this byte that have gone by, the ninth says yes or no. */
  private bit = 0;
  private byte = 0;
  private address = 0;
  private sent: number[] = [];
  private back: number[] = [];
  private taken = 0;
  /** The program said no to the last byte: it wants no more. */
  private enough = false;
  /** Microsecond at which the clock went up last, and how long a bit takes. */
  private rose = 0;
  private period = 10;

  constructor(world: World, data: number, clock: number) {
    this.world = world;
    this.data = data;
    this.clock = clock;
  }
  private get hertz(): number {
    return 1e6 / Math.max(1, this.period);
  }

  /** A pin of the program changed. */
  hear(pin: number, high: boolean, time: number): void {
    if (pin === this.data) {
      if (high === this.sda) return;
      this.sda = high;
      // With the clock at 1 a change of the data line is no bit: down it begins a message, up it ends one.
      if (this.scl && !high) this.begin();
      else if (this.scl) this.end();
    } else if (high !== this.scl) {
      this.scl = high;
      if (high) this.rise(time);
      else this.fall();
    }
  }

  private begin(): void {
    this.flush();
    this.step = 'address';
    this.bit = -1;
    this.byte = 0;
    this.holds = false;
  }
  private end(): void {
    this.flush();
    this.step = 'idle';
    this.holds = false;
  }
  /** What was said since the address goes to the part in one piece. */
  private flush(): void {
    const { bus } = this.world;
    if (this.step === 'write') bus.send(this.data, this.clock, this.address, this.sent, this.hertz);
    else if (this.step === 'read') bus.took?.(this.taken);
    this.sent = [];
  }

  /** Everybody looks at the data line now. */
  private rise(time: number): void {
    if (time > this.rose && time - this.rose < 1000) this.period = time - this.rose;
    this.rose = time;
    if (this.step === 'idle' || this.bit < 0) return;
    if (this.bit < 8) this.byte = ((this.byte << 1) | Number(this.sda && !this.holds)) & 255;
    else if (this.step === 'read') this.enough = this.sda;
  }
  /** The next bit gets onto the line. */
  private fall(): void {
    if (this.step === 'idle') return;
    this.bit++;
    if (this.bit === 8) this.whole();
    else if (this.bit === 9) this.next();
    if (this.step === 'read' && this.bit < 8) this.holds = !((this.back[this.taken] ?? 255) & (128 >> this.bit));
  }
  /** Eight bits are there. Now whoever listens says yes by pulling the line down. */
  private whole(): void {
    const { bus } = this.world;
    const { byte } = this;
    if (this.step === 'address') {
      this.address = byte >> 1;
      if (byte & 1) {
        this.back = bus.ask(this.data, this.clock, this.address, MANY, this.hertz, 'first') ?? [];
        this.holds = this.back.length > 0;
      } else if (!(this.holds = !!bus.there?.(this.data, this.clock, this.address))) bus.send(this.data, this.clock, this.address, [], this.hertz);
    } else if (this.step === 'write') {
      this.sent.push(byte);
      this.holds = true;
    } else {
      // The line belongs to the program for its answer.
      this.holds = false;
      this.taken++;
    }
  }
  /** The ninth bit is over. */
  private next(): void {
    const yes = this.holds;
    this.holds = false;
    this.bit = 0;
    const { byte } = this;
    this.byte = 0;
    if (this.step === 'address') {
      this.taken = 0;
      this.enough = false;
      this.step = !yes ? 'idle' : byte & 1 ? 'read' : 'write';
    } else if (this.step === 'read') {
      if (this.enough) this.back = [];
      else if (this.taken >= this.back.length) this.back.push(...(this.world.bus.ask(this.data, this.clock, this.address, MANY, this.hertz, 'more') ?? [255]));
    }
  }
}
/** Bytes that are asked for at once. How many the program really takes shows only at the end. */
const MANY = 32;

/** The two pins between which a part with I2C hangs, when this pin is one of them. */
export function softWire(world: World, pin: number): SoftWire | undefined {
  const end = (device: Device, what: string) => pinWith(device.site.item, what)?.id;
  for (const { device, pin: id } of world.bus.at(pin)) {
    if (!device.site.item.i2c) continue;
    const [data, clock] = [end(device, 'I2C SDA'), end(device, 'I2C SCL')];
    const other = id === data ? clock : id === clock ? data : undefined;
    if (other === undefined) continue;
    for (const n of world.chip.pins.keys()) if (n !== pin && world.bus.at(n).some((c) => c.device === device && c.pin === other)) return id === data ? new SoftWire(world, pin, n) : new SoftWire(world, n, pin);
  }
  return undefined;
}

import type { Chip } from './chip.ts';
import { pinOf } from './chips.ts';
import type { Flag } from './part.ts';

/**
 * The USI of the small chip: a shift register and a counter that programs make SPI or I2C of. Its clock is the pin
 * itself, a timer, or a bit that the program sets.
 */
export class Usi {
  private readonly chip: Chip;
  private readonly started: Flag;
  private readonly full: Flag;
  private readonly data: number;
  private readonly clock: number;
  private stopped = false;
  private control = 0;
  private bits = 0;
  private buffer = 0;
  private count = 0;
  /** What the output holds. It follows the register only during one half of the clock. */
  private out = 0;
  /** The clock line stays down until the program has cleared a flag. */
  private hold = false;
  private readonly hears: (on: boolean) => void;
  private readonly follows: (on: boolean) => void;

  constructor(chip: Chip) {
    this.chip = chip;
    const { pins } = chip;
    this.data = pinOf(chip.plan.pins['SDA']!);
    this.clock = pinOf(chip.plan.pins['SCL']!);
    this.started = chip.source('USI_START', false);
    this.full = chip.source('USI_OVF', false);
    chip.on('USIDR', (v) => {
      this.bits = v;
      this.show();
    }, () => this.bits);
    chip.on('USIBR', () => {}, () => this.buffer);
    chip.on('USISR', (v) => this.status(v), () => (Number(this.started.up) << 7) | (Number(this.full.up) << 6) | (Number(this.stopped) << 5) | (Number(this.two && this.bits >> 7 !== pins.level(this.data)) << 4) | this.count);
    chip.on('USICR', (v) => this.write(v), () => this.control);
    this.follows = pins.watcher(this.clock, (high) => this.edge(high));
    this.hears = pins.watcher(this.data, (high) => this.bend(high));
    pins.lead(pinOf(chip.plan.pins['MISO']!), () => (this.mode !== 1 ? null : this.out ? 'high' : 'low'));
    // Its clock can also be the timer.
    const match = chip.timers[0]!.channels[0]!.flag;
    this.match = () => this.shift();
    this.timer = match;
    chip.parts.push(this);
  }
  due = Infinity;
  act(): void {}
  private readonly timer: Flag;
  private readonly match: () => void;

  reset(): void {
    Object.assign(this, { stopped: false, bits: 0, buffer: 0, count: 0, out: 0, hold: false });
    this.write(0);
  }
  private get mode(): number {
    return (this.control >> 4) & 3;
  }
  private get two(): boolean {
    return this.mode > 1;
  }
  /** The clock comes from the pin. */
  private get outer(): boolean {
    return !!(this.control & 8);
  }

  private write(v: number): void {
    const { chip } = this;
    const before = this.mode;
    this.control = v & 0xfe;
    if (!(v & 8)) this.control &= ~2;
    this.started.allow(!!(v & 128));
    this.full.allow(!!(v & 64));
    this.timer.heard = (v & 12) === 4 ? this.match : undefined;
    if (this.mode !== before) this.wires();
    this.follows(this.outer || this.two || !!(v & 128));
    this.hears(this.two);
    // The input is taken as it was before the clock moves.
    const strobe = v & 2 && !(v & 12);
    const level = strobe ? chip.pins.level(this.data) : 0;
    if (v & 1) {
      const port = chip.at('PORTB');
      const { mask } = chip.cpu;
      chip.cpu.mask = 255;
      chip.cpu.writes[port]!(chip.cpu.data[port]! ^ (1 << (this.clock & 7)), port);
      chip.cpu.mask = mask;
      if (v & 8 && v & 2) this.step();
    }
    if (strobe) this.shift(level);
    this.show();
  }
  private status(v: number): void {
    const { cpu } = this.chip;
    if (v & cpu.mask & 128) this.started.clear();
    if (v & cpu.mask & 64) this.full.clear();
    if (v & cpu.mask & 32) this.stopped = false;
    this.count = v & 15;
    if (this.hold && !this.started.up && !(this.mode === 3 && this.full.up)) {
      this.hold = false;
      this.chip.pins.update(this.clock);
    }
  }

  /** In the mode with two wires both pins only pull to ground or let go. */
  private wires(): void {
    const { pins, cpu } = this.chip;
    const port = this.chip.at('PORTB');
    const one = (pin: number) => !!(cpu.data[port]! & (1 << (pin & 7)));
    pins.own(this.data, this.two ? (pin) => (pins.out(pin) && !(this.out && one(pin)) ? 'low' : undefined) : undefined);
    pins.update(pinOf(this.chip.plan.pins['MISO']!));
    pins.own(this.clock, this.two ? (pin) => (pins.out(pin) && (this.hold || !one(pin)) ? 'low' : undefined) : undefined);
  }
  /** The output follows the register while its latch is open. */
  private show(): void {
    const { pins, plan } = this.chip;
    if (this.outer && pins.level(this.clock) === (this.control & 4 ? 0 : 1)) return;
    const out = this.bits >> 7;
    if (out === this.out) return;
    this.out = out;
    pins.update(this.two ? this.data : pinOf(plan.pins['MISO']!));
  }

  private step(): void {
    this.count = (this.count + 1) & 15;
    if (this.count) return;
    this.buffer = this.bits;
    this.full.raise();
    if (this.mode === 3) this.wait();
  }
  private shift(level = this.chip.pins.level(this.data)): void {
    this.bits = ((this.bits << 1) | level) & 255;
    this.step();
    if (!this.outer) this.show();
  }
  /** The clock pin moved. */
  private edge(high: boolean): void {
    if (!this.two) this.started.raise();
    if (!this.outer) return;
    // Bits come in with one edge and go out with the other. The counter counts both.
    if (high === !(this.control & 4)) this.bits = ((this.bits << 1) | this.chip.pins.level(this.data)) & 255;
    if (!(this.control & 2)) this.step();
    this.show();
  }
  /** The data line moved while the clock was up: somebody begins or ends. */
  private bend(high: boolean): void {
    if (this.chip.pins.level(this.clock) === 0) return;
    if (high) this.stopped = true;
    else {
      this.started.raise();
      this.wait();
    }
  }
  private wait(): void {
    this.hold = true;
    // The start only holds the line once the clock has gone down; for the program that comes to the same.
    this.chip.pins.update(this.clock);
  }
}

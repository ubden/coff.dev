import { pinName, pinOf } from './chips.ts';
import type { Chip } from './chip.ts';
import type { Hand } from './outside.ts';
import { Flag, type Part } from './part.ts';

/** Microseconds between two looks at a circuit that never stands still, such as one with a capacitor that fills. */
const LOOKS = [1, 20] as const;
/** The same for a pin that hangs in the air. */
const AIR = 100;

interface Port {
  letter: number;
  pin: number;
  ddr: number;
  out: number;
  /** Bits that lead to a pin. */
  there: number;
  /** What PINx gave last, and which look it belongs to. */
  seen: number;
  look: number;
  /** Inputs that the program switched off with DIDR: they read 0. */
  off: number;
  until: number;
  /** The last change by the program: its cycle, and what was driven before. */
  moved: number;
  old: number;
}

/** Somebody who wants to know when a pin changes. */
interface Watcher {
  pin: number;
  on: boolean;
  was: number;
  edge(high: boolean): void;
}

/** The pins: what the registers of the ports do with them, who takes them over, and what hears their changes. */
export class Pins implements Part {
  due = Infinity;
  at = Infinity;
  private readonly chip: Chip;
  private readonly ports: (Port | undefined)[] = [];
  /** Takes a pin over, whatever its port says. Gives what it does; undefined: it only listens. */
  private readonly owners: (((pin: number) => Hand) | undefined)[] = [];
  /** Takes an output over. `null`: not now. */
  private readonly leads: ((() => Hand | null) | undefined)[] = [];
  private readonly hands: Hand[] = [];
  private readonly watchers: Watcher[] = [];
  private looks = 1;
  private calm = -1;
  private changed = -1;
  private pace: number = LOOKS[0];
  private pullups = true;
  /** Before this cycle nothing changes by itself. */
  private good = 0;

  constructor(chip: Chip) {
    this.chip = chip;
    const { cpu, plan } = chip;
    for (const [letter, there] of Object.entries(plan.ports)) {
      const n = letter.charCodeAt(0) - 65;
      const [pin, ddr, out] = ['PIN', 'DDR', 'PORT'].map((s) => chip.at(s + letter)) as [number, number, number];
      const port: Port = (this.ports[n] = { letter: n, pin, ddr, out, there, seen: 0, look: 0, off: 0, until: 0, moved: -9, old: 0 });
      cpu.reads[pin] = () => this.read(port);
      // Writing a 1 to PINx turns the output around.
      cpu.writes[pin] = (v) => this.write(port, out, cpu.data[out]! ^ (v & cpu.mask & there));
      cpu.writes[ddr] = (v) => this.write(port, ddr, v & there);
      cpu.writes[out] = (v) => this.write(port, out, v & there);
    }
    this.outside();
    this.groups();
    this.deaf();
    chip.parts.push(this);
  }

  reset(): void {
    for (const port of this.ports) if (port) this.refresh(port, 255);
    for (const w of this.watchers) w.on = false;
    this.at = Infinity;
    this.pullups = true;
  }

  // What the pins do

  private write(port: Port, at: number, v: number): void {
    const { data } = this.chip.cpu;
    const before = data[at]!;
    if (before === v) return;
    port.old = this.driven(port);
    port.moved = this.chip.cpu.cycles;
    data[at] = v;
    this.refresh(port, before ^ v);
  }
  /** The bits that it drives to 1. */
  private driven(port: Port): number {
    const { data } = this.chip.cpu;
    return data[port.out]! & data[port.ddr]!;
  }
  /** Works out anew what these pins do. */
  private refresh(port: Port, bits: number): void {
    bits &= port.there;
    for (let i = 0; bits; i++, bits >>= 1) if (bits & 1) this.update(port.letter * 8 + i);
  }
  /** The same for one pin. */
  update(pin: number): void {
    const hand = this.hand(pin);
    const before = this.hands[pin];
    if (hand === before || (typeof hand === 'object' && typeof before === 'object' && hand.duty === before.duty && hand.hertz === before.hertz)) return;
    this.hands[pin] = hand;
    this.chip.outside.drive(pin, hand, this.chip.now);
    this.stir();
  }
  private hand(pin: number): Hand {
    const owner = this.owners[pin];
    if (owner) return owner(pin);
    return this.plain(pin);
  }
  /** What the registers of its port say. */
  plain(pin: number): Hand {
    const port = this.ports[pin >> 3]!;
    const { data } = this.chip.cpu;
    const bit = 1 << (pin & 7);
    const one = data[port.out]! & bit;
    if (!(data[port.ddr]! & bit)) return one && this.pullups ? 'up' : undefined;
    return this.leads[pin]?.() ?? (one ? 'high' : 'low');
  }
  /** Whether its port makes it an output. */
  out(pin: number): boolean {
    return !!(this.chip.cpu.data[this.ports[pin >> 3]!.ddr]! & (1 << (pin & 7)));
  }
  /** Somebody takes a pin over, or gives it back. */
  own(pin: number, owner: ((pin: number) => Hand) | undefined): void {
    this.owners[pin] = owner;
    this.update(pin);
  }
  /** A timer may lead this output. When two of them can, the first one that wants to does. */
  lead(pin: number, hand: () => Hand | null): void {
    const before = this.leads[pin];
    this.leads[pin] = before ? () => before() ?? hand() : hand;
  }
  /** All pull-ups at once, by the bit PUD. */
  pull(on: boolean): void {
    if (on === this.pullups) return;
    this.pullups = on;
    for (const port of this.ports) if (port) this.refresh(port, 255);
  }

  // What they read

  /** Somebody else who wants to know when anything moves. */
  stirs: (() => void) | undefined;
  /** The microsecond until which nothing changes by itself. */
  get still(): number {
    return this.calm;
  }
  /** Something changed, so what was read does not count any more. */
  private stir(): void {
    this.calm = -1;
    this.good = 0;
    this.pace = LOOKS[0];
    this.stirs?.();
    if (this.watchers.some((w) => w.on) && this.at > this.chip.now) {
      this.at = this.chip.now;
      this.chip.think();
    }
  }
  /** Lets the world come up to this moment and finds out for how long the pins stay as they are. */
  private come(time: number): void {
    const { outside } = this.chip;
    const next = outside.quiet(time);
    this.looks++;
    this.changed = outside.changed;
    // A change right now is not one that goes on.
    if (next >= time - 1e-3) this.calm = Math.max(next, time + 2e-3);
    else {
      this.calm = time + this.pace;
      this.pace = Math.min(LOOKS[1], this.pace * 1.5);
    }
  }
  /** The clock has changed, so a cycle is another moment than before. */
  forget(): void {
    this.good = 0;
  }
  private fresh(): void {
    const { now, outside } = this.chip;
    if (now >= this.calm || outside.changed !== this.changed) this.come(now);
  }
  level(pin: number): 0 | 1 {
    this.fresh();
    return this.chip.outside.level(pin);
  }
  volts(pin: number): number {
    this.fresh();
    return this.chip.outside.volts(pin);
  }
  private read(port: Port): number {
    const { chip } = this;
    const { outside, cpu } = chip;
    const { cycles } = cpu;
    // Programs ask for a pin again and again, and most of the time nothing has happened.
    if (cycles < this.good && port.look === this.looks && cycles > port.moved && port.until === Infinity) return port.seen;
    const { now } = chip;
    this.fresh();
    this.good = this.calm === Infinity ? Infinity : chip.cycleAt(this.calm) - 1;
    if (port.look !== this.looks || now >= port.until) {
      let v = 0;
      port.until = Infinity;
      for (let i = 0; i < 8; i++) {
        if (!(port.there & ~port.off & (1 << i))) continue;
        v |= outside.level(port.letter * 8 + i) << i;
        if (!outside.calm) port.until = now + AIR;
      }
      port.seen = v;
      port.look = this.looks;
    }
    // A change goes through two small memories first: the instruction right after an output still reads the old level.
    if (cycles <= port.moved) {
      const own = cpu.data[port.ddr]!;
      return (port.seen & ~own) | (port.old & own);
    }
    return port.seen;
  }
  /** What PINx would give, for somebody who looks at the chip from outside. The program itself may never have read it. */
  glance(at: number): number | undefined {
    const port = this.ports.find((p) => p?.pin === at);
    if (!port) return undefined;
    let v = 0;
    for (let i = 0; i < 8; i++) {
      if (!(port.there & ~port.off & (1 << i))) continue;
      const pin = port.letter * 8 + i;
      const hand = this.hands[pin];
      if (hand === 'high' || (hand !== 'low' && this.chip.outside.level(pin))) v |= 1 << i;
    }
    return v;
  }

  // Who hears their changes

  /** Somebody wants to know about this pin as long as `on` is set with `watch`. */
  watcher(pin: number, edge: (high: boolean) => void): (on: boolean) => void {
    const w: Watcher = { pin, on: false, was: 0, edge };
    this.watchers.push(w);
    return (on) => {
      if (on === w.on) return;
      w.on = on;
      if (!on) return;
      w.was = this.level(pin);
      // From the next moment on at which something can change.
      this.at = Math.min(this.at, Math.max(this.calm, this.chip.now));
      this.chip.think();
    };
  }
  /** Something may have happened since the program stood still. */
  look(): void {
    if (this.chip.outside.changed === this.changed) return;
    this.stir();
  }
  act(): void {
    this.at = Infinity;
    const on = this.watchers.filter((w) => w.on);
    if (!on.length) return;
    const time = this.chip.now;
    this.come(time);
    for (const w of on) {
      const level = this.chip.outside.level(w.pin);
      if (level === w.was || !w.on) continue;
      w.was = level;
      w.edge(level === 1);
    }
    this.at = Math.min(this.at, this.calm);
  }

  /** The external interrupts INT0 and up. */
  private outside(): void {
    const { chip } = this;
    const { cpu } = chip;
    const small = !chip.has('EICRA');
    const [flags, mask] = small ? ['GIFR', 'GIMSK'] : ['EIFR', 'EIMSK'];
    for (let n = 0; n < 8; n++) {
      const pin = chip.plan.pins[`INT${n}`];
      if (!pin) continue;
      const bit = chip.bit(`INT${n}`)!.bit;
      const control = small ? 'MCUCR' : n < 4 ? 'EICRA' : 'EICRB';
      const shift = chip.bit(`ISC${n}0`)!.bit;
      const flag = chip.source(`INT${n}`);
      const sense = () => (cpu.data[chip.at(control)]! >> shift) & 3;
      const low = { now: false };
      // A low level asks as long as it lasts, and has no flag.
      const level = () => {
        low.now = !sense() && flag.on && this.chip.outside.level(pinOf(pin)) === 0;
        if (low.now) flag.raise();
      };
      flag.took = () => !sense() && low.now && flag.raise();
      const watch = this.watcher(pinOf(pin), (high) => {
        const how = sense();
        if (!how) {
          if (high) ((low.now = false), flag.clear());
          else level();
        } else if (how === 1 || high === (how === 3)) flag.raise();
      });
      const plan = () => {
        const on = !!(cpu.data[chip.at(mask)]! & (1 << bit));
        flag.allow(on);
        watch(on || sense() > 0);
        if (!sense()) {
          flag.clear();
          if (on) ((this.fresh(), level()));
        }
      };
      this.chain(control, plan);
      this.chain(mask, plan);
      this.bits(flags, bit, flag, () => sense() > 0);
    }
  }
  /** The interrupts that several pins share. */
  private groups(): void {
    const { chip } = this;
    const { cpu, plan } = chip;
    const small = !chip.has('PCICR');
    plan.groups.forEach((pins, g) => {
      const control = small ? 'GIMSK' : 'PCICR';
      const bit = small ? chip.bit('PCIE')!.bit : g;
      const mask = small ? 'PCMSK' : `PCMSK${g}`;
      const flag = chip.source(`PCINT${g}`);
      const watches = pins.map((pin) => (pin ? this.watcher(pinOf(pin), () => flag.raise()) : undefined));
      const think = () => {
        flag.allow(!!(cpu.data[chip.at(control)]! & (1 << bit)));
        watches.forEach((w, i) => w?.(!!(cpu.data[chip.at(mask)]! & (1 << i))));
      };
      this.chain(control, think);
      this.chain(mask, think);
      this.bits(small ? 'GIFR' : 'PCIFR', bit, flag, () => true);
    });
  }
  /** DIDR: pins that only carry volts can have their input switched off. */
  private deaf(): void {
    const { chip } = this;
    const { plan, cpu } = chip;
    for (const r of plan.registers) {
      if (!r.name.startsWith('DIDR')) continue;
      const pins = r.bits.map((b) => {
        const n = Number(/\d+/.exec(b)?.[0] ?? -1);
        const pin = b.startsWith('AIN') ? plan.pins[`AIN${n}`] : b === '-' ? undefined : plan.channels[n < 8 ? n : n + 24];
        return typeof pin === 'string' ? pinOf(pin) : -1;
      });
      cpu.writes[r.at] = (v) => {
        cpu.data[r.at] = v;
        for (const [i, pin] of pins.entries()) {
          const port = this.ports[pin >> 3];
          if (pin < 0 || !port) continue;
          port.off = v & (128 >> i) ? port.off | (1 << (pin & 7)) : port.off & ~(1 << (pin & 7));
          port.look = 0;
        }
      };
    }
  }
  /** Several parts of the chip look at the same register. */
  private chain(name: string, then: () => void): void {
    const { cpu } = this.chip;
    const at = this.chip.at(name);
    const before = cpu.writes[at];
    cpu.writes[at] = (v) => {
      if (before) before(v, at);
      else cpu.data[at] = v;
      then();
    };
  }
  /** The bit of a flag in its register. */
  private bits(name: string, bit: number, flag: Flag, shown: () => boolean): void {
    const { cpu } = this.chip;
    const at = this.chip.at(name);
    const [read, write] = [cpu.reads[at], cpu.writes[at]];
    cpu.reads[at] = () => ((read?.(at) ?? 0) & ~(1 << bit)) | (Number(flag.up && shown()) << bit);
    cpu.writes[at] = (v) => {
      write?.(v, at);
      if (v & cpu.mask & (1 << bit) && shown()) flag.clear();
    };
  }

  /** The name of a pin, for messages. */
  name = pinName;
}

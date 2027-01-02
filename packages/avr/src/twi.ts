import type { Chip } from './chip.ts';
import { pinOf } from './chips.ts';
import type { Called } from './outside.ts';
import type { Flag, Part } from './part.ts';

/** I2C, byte by byte, as programs reach it through TWCR, TWDR and TWSR. The numbers of the states stand in the data sheets, in the chapter about the 2-wire serial interface. */

const [INT, EA, STA, STO, EN, IE] = [128, 64, 32, 16, 4, 1];
/** Nothing is going on. */
const QUIET = 0xf8;
/** Bytes that are asked for at once. How many the program really takes shows only later. */
const MANY = 32;

export class Twi implements Part, Called {
  due = Infinity;
  private readonly chip: Chip;
  private readonly flag: Flag;
  private data = 255;
  private status = QUIET;
  private control = 0;
  /** What ends the present step. False: it is not over yet. */
  private step: (() => boolean | void) | undefined;
  /** This chip has the wires. */
  private own = false;
  /** Whom it talks to, and what it has sent or got so far. */
  private talk: { address: number; way: 'write' | 'read' | 'nobody'; bytes: number[]; read: number } | undefined;
  /** Steps that come up because another board calls this one, each with its state. */
  private steps: { status: number; byte?: number }[] = [];
  private serving = false;
  private reply: number[] | undefined;
  private wanted = 0;
  /** Nothing more is asked for after `wanted`. */
  private last = true;
  private seated = false;

  constructor(chip: Chip) {
    this.chip = chip;
    this.flag = chip.source('TWI', false);
    chip.on('TWCR', (v) => this.write(v), () => this.control | (this.flag.up ? INT : 0));
    chip.on('TWDR', (v) => (this.data = v), () => this.data);
    const at = chip.at('TWSR');
    chip.on('TWSR', (v) => (chip.cpu.data[at] = v & 3), () => this.status | chip.cpu.data[at]!);
    const own = chip.at('TWAR');
    chip.cpu.writes[own] = (v) => {
      chip.cpu.data[own] = v;
      if (this.seated) chip.outside.wires.answer(this);
      this.sit();
    };
    chip.parts.push(this);
  }
  reset(): void {
    const { data } = this.chip.cpu;
    data[this.chip.at('TWAR')] = 0xfe;
    this.control = 0;
    Object.assign(this, { due: Infinity, step: undefined, own: false, talk: undefined, status: QUIET, data: 255, serving: false, steps: [] });
    if (this.seated) this.chip.outside.wires.answer(undefined);
    this.seated = false;
    this.wires();
  }
  /** Both pins belong to it while it is on. They only ever pull to ground, or let go. */
  private wires(): void {
    const { pins, plan } = this.chip;
    for (const name of ['SDA', 'SCL']) {
      const pin = pinOf(plan.pins[name]!);
      pins.own(pin, this.control & EN ? () => (pins.out(pin) ? undefined : pins.plain(pin)) : undefined);
    }
  }

  /** Bits in a second. */
  private get hertz(): number {
    const { chip } = this;
    const { data } = chip.cpu;
    return chip.hertz / (16 + 2 * data[chip.at('TWBR')]! * 4 ** (data[chip.at('TWSR')]! & 3));
  }
  private go(bits: number, step: () => boolean | void): void {
    this.step = step;
    this.due = this.chip.cycle + (bits * this.chip.hertz) / this.hertz;
    this.chip.think();
  }
  act(): void {
    const { step } = this;
    this.due = Infinity;
    if (!step) return;
    if (step() === false) this.due = this.chip.cycle + this.chip.hertz * 1e-4;
    else if (this.step === step) this.step = undefined;
  }
  private say(status: number): void {
    this.status = status;
    this.flag.raise();
  }

  private write(v: number): void {
    const before = this.control;
    this.control = v & (EA | STA | STO | EN | IE);
    if ((before ^ v) & EN) this.wires();
    this.flag.allow(!!(v & IE));
    this.sit();
    if (!(v & EN)) {
      Object.assign(this, { step: undefined, due: Infinity, own: false, talk: undefined, status: QUIET });
      this.flag.clear();
      this.chip.think();
    } else if (v & INT) {
      // Only a 1 in TWINT takes the flag away and lets the chip go on.
      this.flag.clear();
      this.move(v);
    }
  }
  private move(v: number): void {
    if (this.serving) this.next();
    else if (v & STO) this.go(1, () => this.stop(!!(v & STA)));
    else if (v & STA) this.go(1, () => this.start());
    else if (!this.own) return;
    else if (!this.talk) this.go(9, () => this.call());
    else if (this.talk.way === 'read') this.go(9, () => this.take(!!(v & EA)));
    else this.go(9, () => this.give());
  }

  /** What was written goes on its way. False: the other board is not ready for it yet. */
  private flush(): boolean {
    const { wires } = this.chip.outside;
    const { talk } = this;
    if (wires.late) return !!wires.late();
    this.talk = undefined;
    if (talk?.way === 'write') wires.send(talk.address, talk.bytes, this.hertz);
    else if (talk?.way === 'read') wires.took(talk.read);
    return !wires.late;
  }
  private start(): boolean | void {
    if (!this.flush()) return false;
    this.say(this.own ? 0x10 : 0x08);
    this.own = true;
  }
  private stop(again: boolean): boolean | void {
    if (!this.flush()) return false;
    Object.assign(this, { own: false, status: QUIET });
    this.control &= ~STO;
    if (again) this.go(1, () => this.start());
  }
  /** The address has gone by. */
  private call(): boolean | void {
    const { wires } = this.chip.outside;
    const address = this.data >> 1;
    if (!(this.data & 1)) {
      const there = wires.there(address);
      if (!there) wires.send(address, [], this.hertz);
      this.talk = { address, way: there ? 'write' : 'nobody', bytes: [], read: 0 };
      return this.say(there ? 0x18 : 0x20);
    }
    const bytes = wires.late ? wires.late() : wires.ask(address, MANY, this.hertz, 'first');
    if (wires.late) return false;
    this.talk = { address, way: bytes ? 'read' : 'nobody', bytes: bytes ?? [], read: 0 };
    this.say(bytes ? 0x40 : 0x48);
  }
  private give(): void {
    const talk = this.talk!;
    if (talk.way === 'write') {
      talk.bytes.push(this.data);
      return this.say(0x28);
    }
    // The program did not look at the state. The wires say why nobody listens.
    this.chip.outside.wires.send(talk.address, [this.data], this.hertz);
    this.say(0x30);
  }
  private take(more: boolean): boolean | void {
    const { wires } = this.chip.outside;
    const talk = this.talk!;
    if (talk.read >= talk.bytes.length) {
      const next = wires.late ? wires.late() : wires.ask(talk.address, MANY, this.hertz, 'more');
      if (wires.late) return false;
      talk.bytes.push(...(next ?? [255]));
    }
    this.data = talk.bytes[talk.read++]!;
    this.say(more ? 0x50 : 0x58);
  }

  // Called by another board

  /** Others can call it as long as it has an address and says yes to it. */
  private sit(): void {
    const on = !!(this.control & EN && this.control & EA && this.address && this.address !== 127);
    if (on === this.seated) return;
    // It says no only once, to the last byte, and goes on with what it is at.
    if (!on && this.serving) return;
    this.seated = on;
    this.chip.outside.wires.answer(on ? this : undefined);
  }
  get address(): number {
    return this.chip.cpu.data[this.chip.at('TWAR')]! >> 1;
  }
  busy(): boolean {
    return this.serving;
  }
  receive(bytes: readonly number[]): number {
    this.begin([{ status: 0x60 }, ...bytes.map((byte) => ({ status: 0x80, byte })), { status: 0xa0 }]);
    return bytes.length;
  }
  request(count: number, open?: 'first' | 'more'): void {
    this.reply = [];
    this.wanted = open ? 1 : count;
    this.last = !open;
    this.begin([{ status: open === 'more' ? 0xb8 : 0xa8 }]);
  }
  took(): void {
    this.begin([{ status: 0xc0 }]);
  }
  answer(): number[] | undefined {
    return this.reply?.length === this.wanted ? this.reply : undefined;
  }
  private begin(steps: { status: number; byte?: number }[]): void {
    this.steps = steps;
    this.serving = true;
    this.next();
  }
  /** The program has seen to the last step. */
  private next(): void {
    if (this.status === 0xa8 || this.status === 0xb8) {
      this.reply!.push(this.data);
      this.steps = this.reply!.length < this.wanted ? [{ status: 0xb8 }] : this.last ? [{ status: 0xc0 }] : [];
    }
    const step = this.steps.shift();
    if (!step) {
      this.serving = false;
      this.status = QUIET;
      return this.sit();
    }
    if (step.byte !== undefined) this.data = step.byte;
    this.say(step.status);
  }
}

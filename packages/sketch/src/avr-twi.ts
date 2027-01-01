import type { Library } from './library.ts';
import type { Machine } from './machine.ts';
import type { I2cPeer, Open } from './peers.ts';

/** The I2C part of the small chips, byte by byte, as programs reach it through TWCR, TWDR and TWSR. The numbers of the states stand in the data sheet of the ATmega328P, chapter 22. */

const [INT, EA, STA, STO, EN, IE] = [128, 64, 32, 16, 4, 1];
/** Nothing is going on. */
const QUIET = 0xf8;
/** Bytes that are asked for at once. How many the program really takes shows only later. */
const MANY = 32;

export class Twi implements I2cPeer {
  /** When the present step is over. */
  due = Infinity;
  /** The flag TWINT: a step is over and the program has to say what comes next. */
  flag = false;
  /** What lies in TWDR. */
  data = 255;
  status = QUIET;
  private readonly m: Machine;
  private readonly raw: (name: string) => number;
  /** Something changed that an interrupt may wait for. */
  private readonly changed: () => void;
  private control = 0;
  /** What ends the present step. False: it is not over yet. */
  private act: (() => boolean | void) | undefined;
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

  private readonly megahertz: number;

  constructor(m: Machine, megahertz: number, raw: (name: string) => number, changed: () => void) {
    this.m = m;
    this.megahertz = megahertz;
    this.raw = raw;
    this.changed = changed;
  }

  /** Bits in a second, as TWBR and TWSR set them. */
  private get hertz(): number {
    return (this.megahertz * 1e6) / (16 + 2 * this.raw('TWBR') * 4 ** (this.raw('TWSR') & 3));
  }
  private step(bits: number, act: () => boolean | void): void {
    this.act = act;
    this.due = this.m.time + (bits * 1e6) / this.hertz;
  }

  /** The time of the present step is over. */
  finish(): void {
    const { act } = this;
    if (!act) return void (this.due = Infinity);
    if (act() === false) return void (this.due = this.m.time + 100);
    if (this.act === act) {
      this.act = undefined;
      this.due = Infinity;
    }
  }
  private say(status: number): void {
    this.status = status;
    this.flag = true;
  }

  get wants(): boolean {
    return this.flag && !!(this.control & IE);
  }
  get TWCR(): number {
    return this.control | (this.flag ? INT : 0);
  }
  set TWCR(v: number) {
    this.control = v & (EA | STA | STO | EN | IE);
    this.sit();
    if (!(v & EN)) Object.assign(this, { act: undefined, due: Infinity, flag: false, own: false, talk: undefined, status: QUIET });
    // Only a 1 in TWINT takes the flag away and lets the chip go on.
    else if (v & INT) {
      this.flag = false;
      this.go(v);
    }
  }
  private go(v: number): void {
    if (this.serving) this.next();
    else if (v & STO) this.step(1, () => this.stop(!!(v & STA)));
    else if (v & STA) this.step(1, () => this.start());
    else if (!this.own) return;
    else if (!this.talk) this.step(9, () => this.call());
    else if (this.talk.way === 'read') this.step(9, () => this.take(!!(v & EA)));
    else this.step(9, () => this.give());
  }

  private get lines(): readonly [sda: number, scl: number] {
    const { sda, scl } = this.m.world.chip.lines;
    return [sda!, scl!];
  }

  /** What was written goes on its way. False: the other board is not ready for it yet. */
  private flush(): boolean {
    const { bus } = this.m.world;
    const { talk } = this;
    if (bus.late) return !!bus.late();
    this.talk = undefined;
    if (talk?.way === 'write') bus.send(...this.lines, talk.address, talk.bytes, this.hertz);
    else if (talk?.way === 'read') bus.took?.(talk.read);
    return !bus.late;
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
    if (again) this.step(1, () => this.start());
  }
  /** The address has gone by. */
  private call(): boolean | void {
    const { bus } = this.m.world;
    const address = this.data >> 1;
    if (!(this.data & 1)) {
      const there = bus.there?.(...this.lines, address) ?? false;
      if (!there) bus.send(...this.lines, address, [], this.hertz);
      this.talk = { address, way: there ? 'write' : 'nobody', bytes: [], read: 0 };
      return this.say(there ? 0x18 : 0x20);
    }
    const bytes = bus.late ? bus.late() : bus.ask(...this.lines, address, MANY, this.hertz, 'first');
    if (bus.late) return false;
    this.talk = { address, way: bytes ? 'read' : 'nobody', bytes: bytes ?? [], read: 0 };
    this.say(bytes ? 0x40 : 0x48);
  }
  private give(): void {
    const { talk, m } = this;
    if (talk!.way === 'write') {
      talk!.bytes.push(this.data);
      return this.say(m.world.bus.put?.(this.data) === false ? 0x30 : 0x28);
    }
    // The program did not look at the state. The bus says why nobody listens.
    m.world.bus.send(...this.lines, talk!.address, [this.data], this.hertz);
    this.say(0x30);
  }
  private take(more: boolean): boolean | void {
    const { bus } = this.m.world;
    const talk = this.talk!;
    if (talk.read >= talk.bytes.length) {
      const next = bus.late ? bus.late() : bus.ask(...this.lines, talk.address, MANY, this.hertz, 'more');
      if (bus.late) return false;
      talk.bytes.push(...(next ?? [255]));
    }
    this.data = talk.bytes[talk.read++]!;
    this.say(more ? 0x50 : 0x58);
  }

  // Called by another board

  /** Others can call it as long as it has an address and says yes to it. */
  sit(): void {
    const { m } = this;
    const on = !!(this.control & EN && this.control & EA && this.raw('TWAR') >> 1);
    if (on === this.seated) return;
    // It says no only once, to the last byte, and goes on with what it is at.
    if (!on && this.serving) return;
    this.seated = on;
    m.world.bus.answer?.(...this.lines, on ? this : undefined);
  }
  get address(): number {
    return this.raw('TWAR') >> 1;
  }
  busy(): boolean {
    return this.serving;
  }
  receive(bytes: readonly number[]): number {
    this.begin([{ status: 0x60 }, ...bytes.map((byte) => ({ status: 0x80, byte })), { status: 0xa0 }]);
    return bytes.length;
  }
  request(count: number, open?: Open): void {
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
  private begin(steps: Twi['steps']): void {
    this.steps = steps;
    this.serving = true;
    this.next(true);
  }
  /** The program has seen to the last step. */
  private next(first = false): void {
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
    if (first) this.changed();
  }
}

/** Names for the states, from the header util/twi.h. */
const STATES = {
  TW_START: 0x08, TW_REP_START: 0x10,
  TW_MT_SLA_ACK: 0x18, TW_MT_SLA_NACK: 0x20, TW_MT_DATA_ACK: 0x28, TW_MT_DATA_NACK: 0x30, TW_MT_ARB_LOST: 0x38,
  TW_MR_ARB_LOST: 0x38, TW_MR_SLA_ACK: 0x40, TW_MR_SLA_NACK: 0x48, TW_MR_DATA_ACK: 0x50, TW_MR_DATA_NACK: 0x58,
  TW_ST_SLA_ACK: 0xa8, TW_ST_ARB_LOST_SLA_ACK: 0xb0, TW_ST_DATA_ACK: 0xb8, TW_ST_DATA_NACK: 0xc0, TW_ST_LAST_DATA: 0xc8,
  TW_SR_SLA_ACK: 0x60, TW_SR_ARB_LOST_SLA_ACK: 0x68, TW_SR_GCALL_ACK: 0x70, TW_SR_ARB_LOST_GCALL_ACK: 0x78, TW_SR_DATA_ACK: 0x80, TW_SR_DATA_NACK: 0x88, TW_SR_GCALL_DATA_ACK: 0x90, TW_SR_GCALL_DATA_NACK: 0x98, TW_SR_STOP: 0xa0,
  TW_NO_INFO: 0xf8, TW_BUS_ERROR: 0, TW_STATUS_MASK: 0xf8, TW_READ: 1, TW_WRITE: 0,
};
export const TWI_STATES: Library = { constants: STATES };

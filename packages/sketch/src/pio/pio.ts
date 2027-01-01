import type { PinHand } from '@coff/project';
import { beside, type Beside, type Worker } from '../beside.ts';
import type { World } from '../machine.ts';
import { CLKDIV, decode, EXECCTRL, PINCTRL, read, RESET, SHIFTCTRL, STATUS, type Instruction, type Registers } from './registers.ts';

/**
 * The PIO of the RP2040 and the RP2350: small processors with nine instructions that work on pins, at the pace of the
 * chip and next to the program. What they do is in chapter 3 of the data sheet of the RP2040 and 11 of that of the RP2350.
 *
 * A state machine does up to 150 million instructions a second, far more than could be worked out one by one. But
 * nearly all of them only count or wait, so whole rounds of a loop are done at once:
 *   - a round that changes nothing outside but counts x or y down is repeated as often as its jumps go the same way,
 *   - a round that ends as it began, with each of its pins going up and down once, is given to the circuit as a wave,
 *     and the state machine rests until something happens that it could notice.
 */

/** Its dividers count in 256ths of a clock cycle, and so does all the time in here. */
const PARTS = 256;
/** Rounds of at most this many seconds are given to the circuit as a wave. */
const WAVE = 1e-3;
/** Changes of pins and tests of jumps that are remembered to recognise a round. */
const KEPT = 64;

export const EMPTY = 1; // it waits for something in its inbox
export const FULL = 2; // for room in its outbox
const PIN = 3; // for a pin
const FLAG = 4; // for one of the eight flags

const rotate = (v: number, by: number): number => ((v << by) | (v >>> (32 - by))) >>> 0;
const some = (count: number): number => (count >= 32 ? 0xffffffff : 2 ** count - 1);
function reversed(v: number): number {
  let out = 0;
  for (let i = 0; i < 32; i++) if ((v >>> i) & 1) out += 2 ** (31 - i);
  return out;
}

/** The state machine as it was when it came to an address. */
interface Mark {
  /** Number of the step. */
  step: number;
  time: number;
  epoch: number;
  looks: number;
  x: number;
  y: number;
  isr: number;
  isrCount: number;
  osr: number;
  osrCount: number;
  tests: number;
  edges: number;
}

/** Waves that the circuit makes by itself while the state machine goes round and round. */
interface Tune {
  /** Address at which the round begins, and how long it takes. */
  to: number;
  span: number;
  pins: ReadonlyMap<number, PinHand>;
  joined: Set<number>;
  /** All pins are on their own. The moment at which a round began. */
  since: number | undefined;
}

export class StateMachine {
  readonly n: number;
  regs: Registers = { ...RESET };
  on = false;
  pc = 0;
  x = 0;
  y = 0;
  isr = 0;
  /** Bits that came in and that went out. */
  isrCount = 0;
  osr = 0;
  osrCount = 32;
  readonly tx: number[] = [];
  readonly rx: number[] = [];
  /** The four places of version 1 that `mov rxfifo[y], isr` uses. */
  readonly places = [0, 0, 0, 0];
  /** Moment of the next instruction. Infinity: it waits or is off. */
  next = Infinity;
  /** Called after a word has left the inbox, and after one has come into the outbox. */
  feed: (() => void) | undefined;
  drain: (() => void) | undefined;

  // ---- what the registers say
  div = PARTS;
  side = { count: 0, optional: false };
  top = 31;
  bottom = 0;
  sidePins = 0;
  sideDirs = false;
  outBase = 0;
  outCount = 0;
  setBase = 0;
  setCount = 5;
  inBase = 0;
  inCount = 32;
  jmpPin = 0;
  inRight = true;
  outRight = true;
  autopush = false;
  autopull = false;
  pushAt = 32;
  pullAt = 32;
  txRoom = 4;
  rxRoom = 4;
  enable: number | undefined;
  status = { of: 0, n: 0 };
  readonly code: Instruction[] = [];

  // ---- how it stands
  /** An instruction from outside of the memory that comes next. */
  given: Instruction | undefined;
  /** What it waits for, and the moment at which it tried. */
  stall = 0;
  since = 0;
  /** The present instruction has been tried before. */
  tried = false;

  // ---- what it did lately, by the number of the step
  step = 0;
  usedX = 0;
  usedY = 0;
  usedPins = 0;
  usedFifo = 0;
  usedFlags = 0;
  usedLook = 0;
  /** Goes up when something from outside has changed it. */
  epoch = 0;
  readonly marks: (Mark | undefined)[] = [];
  readonly tests: { which: 0 | 1 | 2; value: number }[] = Array.from({ length: KEPT }, () => ({ which: 0, value: 0 }));
  testCount = 0;
  readonly edges: { time: number; pin: number; hand: PinHand | undefined }[] = Array.from({ length: KEPT }, () => ({ time: 0, pin: 0, hand: undefined }));
  edgeCount = 0;
  tune: Tune | undefined;

  constructor(n: number) {
    this.n = n;
  }
}

/** One PIO: four state machines that share 32 instructions, eight flags and what they tell the pins. */
export class Block {
  readonly n: number;
  readonly memory = new Uint16Array(32);
  /** Which of the 32 places belong to a program. */
  used = 0;
  readonly machines = [0, 1, 2, 3].map((n) => new StateMachine(n));
  flags = 0;
  /** What the pins are told: 1 or 0, and whether they are outputs. */
  out = 0;
  dirs = 0;
  /** The first pin of the 32 that it can reach. */
  base = 0;
  constructor(n: number) {
    this.n = n;
  }
}

export type Pull = 'up' | 'down' | undefined;

/** What the program itself does with the pins. */
export interface Pins {
  /** It has set the pin up after a PIO, or before one asked for it. */
  has(pin: number): boolean;
  /** The resistor it has switched on. */
  pull(pin: number): Pull;
  /** Somebody else has the pin now. */
  free(pin: number): void;
}

/** All PIOs of a chip. */
export class Pio implements Worker {
  readonly blocks: readonly Block[];
  /** 0 on the RP2040, 1 on the RP2350. */
  readonly version: 0 | 1;
  private readonly world: World;
  private readonly beside: Beside;
  private readonly clock: () => number;
  private hertz = 0;
  /** Parts of a cycle in a microsecond, and the moment from which they count. */
  private speed = 1;
  private from = 0;
  private at = 0;
  /** The last moment that was worked out. */
  private now = 0;
  /** Up to here everything is worked out in this go. */
  private end = 0;
  /** Another state machine may be due earlier than was thought. */
  private woken = false;
  /** One of them waits for a pin. */
  private waits = false;
  /** Which PIO each pin listens to, and the resistor in it. */
  readonly pads = new Map<number, { block: number; pull: Pull }>();
  private readonly program: Pins;
  /** Called when a state machine raises a flag. */
  raised: (() => void) | undefined;

  constructor(world: World, clock: () => number, program: Pins) {
    this.world = world;
    this.clock = clock;
    this.program = program;
    this.version = world.chip.model.startsWith('rp2350') ? 1 : 0;
    this.blocks = Array.from({ length: this.version ? 3 : 2 }, (_, n) => new Block(n));
    this.beside = beside(world);
    this.beside.add(this);
    // The memory holds zeros after the start, and that is `jmp 0`.
    for (const b of this.blocks) for (const s of b.machines) this.learn(b, s);
    this.retune();
  }

  // ---- time

  /** The clock of the chip may be another one from now on. */
  private retune(): void {
    const hertz = this.clock();
    if (hertz === this.hertz) return;
    for (const b of this.blocks) for (const s of b.machines) if (s.tune) this.touch(b, s);
    this.at = this.microsecond(this.now);
    this.from = this.now;
    this.hertz = hertz;
    this.speed = (hertz * PARTS) / 1e6;
  }
  private part = (microsecond: number): number => this.from + (microsecond - this.at) * this.speed;
  private microsecond = (part: number): number => this.at + (part - this.from) / this.speed;

  get next(): number {
    let next = Infinity;
    for (const { machines } of this.blocks) for (const s of machines) next = Math.min(next, s.stall === PIN ? Math.max(this.now, this.part(this.beside.calm)) : s.next);
    return this.microsecond(next);
  }

  go(until: number): void {
    this.retune();
    const end = (this.end = this.part(until));
    for (;;) {
      let first: StateMachine | undefined;
      let block: Block | undefined;
      let [next, second] = [end, end];
      this.waits = false;
      for (const b of this.blocks)
        for (const s of b.machines) {
          if (s.stall === PIN) this.waits = true;
          else if (s.next < next) [first, block, second, next] = [s, b, next, s.next];
          else if (s.next < second) second = s.next;
        }
      if (this.waits) {
        // The pins may change at this moment, before anybody does his next step.
        const look = Math.max(this.now, this.part(this.beside.calm));
        if (look < next) {
          this.now = look;
          this.watch(look);
          continue;
        }
        second = Math.min(second, Math.max(look, next + 1));
      }
      if (!first) break;
      this.woken = false;
      const [s, b] = [first, block!];
      // Of several that are due at the same moment the first one goes on, so that they take turns.
      do {
        this.now = s.next;
        this.work(b, s, second);
      } while (s.next < second && !this.woken && !this.beside.over);
      if (this.beside.over) return;
    }
    this.now = Math.max(this.now, end);
  }

  /** The program does something at this moment. Everything before it is worked out first. */
  private meet(time: number): number {
    this.beside.run(time);
    // As long as its pins are waves it does not count the time, so it is behind.
    this.now = Math.max(this.now, this.part(time));
    this.retune();
    return this.now;
  }

  /** The clock of the chip is another one from this moment on. */
  paced(time: number): void {
    this.meet(time);
  }

  /** The moment it is at, in microseconds of the program. */
  get time(): number {
    return this.microsecond(this.now);
  }

  // ---- pins

  /** Somebody waits for a pin: looks whether it is what it should be. */
  private watch(time: number): void {
    this.beside.look(this.microsecond(time));
    for (const b of this.blocks) for (const s of b.machines) if (s.stall === PIN) this.wake(s, time);
  }

  /** 1 or 0 as a state machine sees a pin. */
  private level(b: Block, s: StateMachine, index: number): 0 | 1 {
    const pin = b.base + (index & 31);
    s.usedLook = s.step;
    if (!this.world.chip.pins.has(pin)) return 0;
    const pad = this.pads.get(pin);
    const mine = !this.program.has(pin);
    // What it gives itself it also sees, unless the circuit makes a wave of it.
    if (pad && mine) {
      const giver = this.blocks[pad.block]!;
      const bit = pin - giver.base;
      if ((giver.dirs >>> bit) & 1 && !giver.machines.some((g) => g.tune?.joined.has(pin))) return ((giver.out >>> bit) & 1) as 0 | 1;
    }
    if (!pad && mine) {
      // The pins of an RP2350 are cut off until a program sets them up (9.7 of its data sheet).
      if (this.version) {
        this.world.note(`pio cut ${pin}`, `Pico 2'de ${pin} numaralı pin, program onu ayarlayana kadar kapalıdır ve PIO hep 0 okur. Programın başında onu giriş yap.`, `On a Pico 2 pin ${pin} is cut off until the program sets it up, so the PIO always reads 0. Make it an input at the start of the program.`);
        // The program may still do that, which changes nothing in the circuit.
        this.beside.calm = Math.min(this.beside.calm, this.microsecond(this.now) + 20);
        return 0;
      }
      // Those of an RP2040 have a resistor to ground at the start.
      if (!this.pulled.has(pin)) {
        this.pulled.add(pin);
        this.beside.drive(pin, 'down', this.microsecond(this.now));
      }
    }
    const time = this.microsecond(this.now);
    if (time >= this.beside.calm) this.watch(this.now);
    return this.beside.level(pin, time);
  }
  private readonly pulled = new Set<number>();

  /** What a PIO tells a pin right now. */
  private handOf(b: Block, pin: number): PinHand | undefined {
    const bit = pin - b.base;
    return (b.dirs >>> bit) & 1 ? ((b.out >>> bit) & 1 ? 'high' : 'low') : this.pads.get(pin)?.pull;
  }

  /** The pin listens to this PIO from now on. */
  lend(block: number, pin: number, time: number): void {
    this.meet(time);
    const before = this.pads.get(pin);
    this.pads.set(pin, { block, pull: this.program.has(pin) ? this.program.pull(pin) : before ? before.pull : 'down' });
    this.program.free(pin);
    this.show(pin, time);
  }

  /** The resistor in a pin that belongs to a PIO. */
  pull(pin: number, pull: Pull, time: number): void {
    const pad = this.pads.get(pin);
    if (!pad) return;
    this.meet(time);
    pad.pull = pull;
    this.show(pin, time);
  }
  private show(pin: number, time: number): void {
    const pad = this.pads.get(pin);
    if (pad && !this.program.has(pin)) this.beside.drive(pin, this.handOf(this.blocks[pad.block]!, pin), time);
  }

  /** Changes what the pins are told. `mask` and `values` count from the first pin of the PIO. */
  private tell(b: Block, s: StateMachine | undefined, dirs: boolean, mask: number, values: number): void {
    const before = dirs ? b.dirs : b.out;
    const after = ((before & ~mask) | (values & mask)) >>> 0;
    let change = (before ^ after) >>> 0;
    if (dirs) b.dirs = after;
    else {
      b.out = after;
      // Pins that only listen keep the value for later.
      change = (change & b.dirs) >>> 0;
    }
    if (!change) return;
    if (s) s.usedPins = s.step;
    // Somebody may wait for exactly that.
    if (this.waits) this.woken = true;
    const time = this.microsecond(this.now);
    for (let bit = 0; change; bit++, change >>>= 1) {
      if (!(change & 1)) continue;
      const pin = b.base + bit;
      if (this.pads.get(pin)?.block !== b.n || this.program.has(pin) || !this.world.chip.pins.has(pin)) continue;
      const hand = this.handOf(b, pin);
      if (!s) {
        this.beside.drive(pin, hand, time);
        continue;
      }
      const e = s.edges[s.edgeCount++ % KEPT]!;
      [e.time, e.pin, e.hand] = [this.now, pin, hand];
      const wave = s.tune?.pins.get(pin);
      if (wave === undefined) this.beside.drive(pin, hand, time);
      else if (!s.tune!.joined.has(pin)) {
        if (hand === 'high') s.tune!.joined.add(pin);
        this.beside.drive(pin, hand === 'high' ? wave : hand, time);
      }
    }
  }

  private out(b: Block, s: StateMachine, dirs: boolean, base: number, count: number, value: number, keep: number): void {
    // Where side-set wants the same pin, side-set wins.
    this.tell(b, s, dirs, (rotate(some(count), base) & ~keep) >>> 0, rotate(value >>> 0, base));
  }

  // ---- one instruction

  /** Does the instruction whose moment has come. `limit`: until then nobody else does anything. */
  private work(b: Block, s: StateMachine, limit: number): void {
    const { given } = s;
    const i = given ?? s.code[s.pc]!;
    s.step++;
    let kept = 0;
    if (i.side !== undefined) {
      const count = s.side.count - Number(s.side.optional);
      const mask = rotate(some(count), s.sidePins);
      if (!s.tried) this.tell(b, s, s.sideDirs, mask, rotate(i.side, s.sidePins));
      kept = mask;
    }
    /** Address it goes on at, if not the next one. */
    let to: number | undefined;
    switch (i.op) {
      case 0:
        if (this.jumps(b, s, i.how)) to = i.arg;
        break;
      case 1: {
        const { how, arg } = i;
        const want = how >> 2;
        const kind = how & 3;
        if (kind === 2) {
          const [c, bit] = this.flag(b, s, arg);
          s.usedFlags = s.step;
          if (((c.flags >> bit) & 1) !== want) return this.hold(s, FLAG);
          if (want) this.setFlags(c, c.flags & ~(1 << bit));
        } else if (this.level(b, s, kind === 0 ? arg : kind === 1 ? s.inBase + arg : s.jmpPin + (arg & 3)) !== want) return this.hold(s, PIN);
        break;
      }
      case 2: {
        const count = i.arg || 32;
        if (!s.tried) {
          const v = this.source(b, s, i.how, count) & some(count);
          s.isr = (count === 32 ? v : s.inRight ? (s.isr >>> count) | (v << (32 - count)) : (s.isr << count) | v) >>> 0;
          s.isrCount = Math.min(32, s.isrCount + count);
        }
        if (s.autopush && s.isrCount >= s.pushAt) {
          if (s.rx.length >= s.rxRoom) return this.hold(s, FULL);
          this.push(s);
        }
        break;
      }
      case 3: {
        if (s.autopull && s.osrCount >= s.pullAt) {
          if (!s.tx.length) return this.hold(s, EMPTY);
          this.pull32(s);
          s.next += s.div;
          s.tried = true;
          return;
        }
        const count = i.arg || 32;
        const v = ((s.outRight ? s.osr : s.osr >>> (32 - count)) & some(count)) >>> 0;
        s.osr = count === 32 ? 0 : (s.outRight ? s.osr >>> count : s.osr << count) >>> 0;
        s.osrCount = Math.min(32, s.osrCount + count);
        if (s.autopull && s.osrCount >= s.pullAt && s.tx.length) this.pull32(s);
        if (i.how === 0) {
          if (s.enable === undefined || (v >>> s.enable) & 1) this.out(b, s, false, s.outBase, s.outCount, v, s.sideDirs ? 0 : kept);
        } else if (i.how === 4) this.out(b, s, true, s.outBase, s.outCount, v, s.sideDirs ? kept : 0);
        else if (i.how === 1) this.setX(s, v);
        else if (i.how === 2) this.setY(s, v);
        else if (i.how === 5) to = v & 31;
        else if (i.how === 6) [s.isr, s.isrCount] = [v, count];
        else if (i.how === 7) {
          // Its own delay does not count, the one of the new instruction does.
          this.leave(s, given, undefined, 0, limit);
          s.given = decode(v & 0xffff, s.side);
          return;
        }
        break;
      }
      case 4:
        if (i.arg & 16) this.place(s, i);
        else if (i.how & 4) {
          // PULL
          const [only, block] = [i.how & 2, i.how & 1];
          if (s.autopull && s.osrCount === 0) break;
          if (only && s.osrCount < s.pullAt) break;
          if (s.tx.length) this.pull32(s);
          else if (block) return this.hold(s, EMPTY);
          else {
            // Nothing there: it takes x.
            s.usedX = s.step;
            [s.osr, s.osrCount] = [s.x, 0];
          }
        } else {
          const [only, block] = [i.how & 2, i.how & 1];
          if (only && s.isrCount < s.pushAt) break;
          if (s.rx.length < s.rxRoom) this.push(s);
          else if (block) return this.hold(s, FULL);
          else [s.isr, s.isrCount] = [0, 0];
        }
        break;
      case 5: {
        // `nop` is written as mov y, y.
        if (i.arg === i.how && (i.how === 1 || i.how === 2)) break;
        let v = this.moved(b, s, i.arg & 7);
        const change = i.arg >> 3;
        if (change === 1) v = ~v >>> 0;
        else if (change === 2) v = reversed(v);
        if (i.how === 0) this.out(b, s, false, s.outBase, s.outCount, v, s.sideDirs ? 0 : kept);
        else if (i.how === 1) this.setX(s, v);
        else if (i.how === 2) this.setY(s, v);
        else if (i.how === 3 && this.version) this.out(b, s, true, s.outBase, s.outCount, v, s.sideDirs ? kept : 0);
        else if (i.how === 4) {
          this.leave(s, given, undefined, 0, limit);
          s.given = decode(v & 0xffff, s.side);
          return;
        } else if (i.how === 5) to = v & 31;
        else if (i.how === 6) [s.isr, s.isrCount] = [v, 0];
        else if (i.how === 7) [s.osr, s.osrCount] = [v, 0];
        break;
      }
      case 6: {
        const [c, bit] = this.flag(b, s, i.arg);
        s.usedFlags = s.step;
        if (i.how & 2) this.setFlags(c, c.flags & ~(1 << bit));
        else {
          if (!s.tried) this.setFlags(c, c.flags | (1 << bit));
          // It waits until somebody has cleared the flag.
          if (i.how & 1 && (!s.tried || (c.flags >> bit) & 1)) return this.hold(s, FLAG);
        }
        break;
      }
      default:
        if (i.how === 0) this.out(b, s, false, s.setBase, s.setCount, i.arg, s.sideDirs ? 0 : kept);
        else if (i.how === 1) this.setX(s, i.arg);
        else if (i.how === 2) this.setY(s, i.arg);
        else if (i.how === 4) this.out(b, s, true, s.setBase, s.setCount, i.arg, s.sideDirs ? kept : 0);
    }
    if (i.op !== 3) this.refill(s);
    this.leave(s, given, to, i.delay, limit);
  }

  /** The instruction is over. */
  private leave(s: StateMachine, given: Instruction | undefined, to: number | undefined, delay: number, limit: number): void {
    const { pc } = s;
    s.tried = false;
    s.next += s.div * (1 + delay);
    if (given) {
      s.given = undefined;
      if (to !== undefined) s.pc = to;
      if (!s.on) s.next = Infinity;
      return;
    }
    s.pc = to ?? (pc === s.top ? s.bottom : (pc + 1) & 31);
    if (s.pc <= pc) this.circle(s, limit);
  }

  /** It cannot go on now. */
  private hold(s: StateMachine, why: number): void {
    s.stall = why;
    s.since = s.next;
    s.next = Infinity;
    s.tried = true;
    s.usedFifo = s.step;
    if (why !== EMPTY) this.refill(s);
  }
  /** Whenever nothing takes bits from it, the empty register fills up by itself. */
  private refill(s: StateMachine): void {
    if (s.autopull && s.osrCount >= s.pullAt && s.tx.length) this.pull32(s);
  }

  /** Tries again at its first cycle from this moment on. */
  private wake(s: StateMachine, time: number): void {
    if (!s.stall) return;
    s.stall = 0;
    s.next = s.since + Math.max(0, Math.ceil((time - s.since) / s.div - 1e-9)) * s.div;
    this.woken = true;
  }

  private jumps(b: Block, s: StateMachine, how: number): boolean {
    const test = (which: 0 | 1 | 2, value: number): boolean => {
      const t = s.tests[s.testCount++ % KEPT]!;
      [t.which, t.value] = [which, value];
      return value !== 0;
    };
    switch (how) {
      case 0:
        return true;
      case 1:
        return !test(0, s.x);
      case 2: {
        const goes = test(0, s.x);
        s.x = (s.x - 1) >>> 0;
        return goes;
      }
      case 3:
        return !test(1, s.y);
      case 4: {
        const goes = test(1, s.y);
        s.y = (s.y - 1) >>> 0;
        return goes;
      }
      case 5:
        return test(2, (s.x - s.y) >>> 0);
      case 6:
        return this.level(b, s, s.jmpPin) === 1;
      default:
        return s.osrCount < s.pullAt;
    }
  }

  /** What `in` takes. Of the pins it only needs so many. */
  private source(b: Block, s: StateMachine, how: number, count = 32): number {
    if (how === 0) return this.pins(b, s, count);
    if (how === 1) return this.getX(s);
    if (how === 2) return this.getY(s);
    return how === 6 ? s.isr : how === 7 ? s.osr : 0;
  }
  /** What `mov` takes. */
  private moved(b: Block, s: StateMachine, how: number): number {
    if (how !== 5) return this.source(b, s, how);
    const { of, n } = s.status;
    if (of === 2) {
      // Version 1: one of the flags, perhaps of the PIO before or behind this one.
      s.usedFlags = s.step;
      const c = this.blocks[(b.n + [0, 2, 1, 0][n >> 3]!) % 3]!;
      return (c.flags >> (n & 7)) & 1 ? 0xffffffff : 0;
    }
    return (of ? s.rx : s.tx).length < n ? 0xffffffff : 0;
  }

  private pins(b: Block, s: StateMachine, count: number): number {
    let v = 0;
    for (let i = 0; i < Math.min(s.inCount, count); i++) if (this.level(b, s, s.inBase + i)) v += 2 ** i;
    return v;
  }
  private getX(s: StateMachine): number {
    s.usedX = s.step;
    return s.x;
  }
  private getY(s: StateMachine): number {
    s.usedY = s.step;
    return s.y;
  }
  private setX(s: StateMachine, v: number): void {
    s.usedX = s.step;
    s.x = v;
  }
  private setY(s: StateMachine, v: number): void {
    s.usedY = s.step;
    s.y = v;
  }

  private pull32(s: StateMachine): void {
    [s.osr, s.osrCount] = [s.tx.shift()!, 0];
    s.usedFifo = s.step;
    s.feed?.();
  }
  private push(s: StateMachine): void {
    s.rx.push(s.isr);
    [s.isr, s.isrCount] = [0, 0];
    s.usedFifo = s.step;
    s.drain?.();
  }
  /** `mov rxfifo[y], isr` and `mov osr, rxfifo[y]` of version 1. */
  private place(s: StateMachine, i: Instruction): void {
    if (!this.version) return;
    const n = (i.arg & 8 ? i.arg : this.getY(s)) & 3;
    s.usedFifo = s.step;
    if (i.how & 4) [s.osr, s.osrCount] = [s.places[n]!, 0];
    else s.places[n] = s.isr;
  }

  // ---- flags

  /** The PIO and the number of the flag that an instruction means. */
  private flag(b: Block, s: StateMachine, arg: number): [Block, number] {
    const how = arg >> 3;
    const n = arg & 7;
    // rel: the number of the state machine is added to the last two bits.
    if (how === 2 || (!this.version && how & 2)) return [b, (n & 4) | ((n + s.n) & 3)];
    if (this.version && how) return [this.blocks[(b.n + (how === 1 ? 2 : 1)) % 3]!, n];
    return [b, n];
  }
  private setFlags(b: Block, flags: number): void {
    const more = flags & ~b.flags;
    if (flags === b.flags) return;
    b.flags = flags;
    for (const c of this.blocks) for (const s of c.machines) if (s.stall === FLAG) this.wake(s, this.now);
    if (more) this.raised?.();
  }
  /** The program sets or clears flags. */
  putFlags(block: number, clear: number, set: number, time: number): void {
    this.meet(time);
    const b = this.blocks[block]!;
    for (const s of b.machines) this.touch(b, s);
    this.setFlags(b, (b.flags & ~clear) | set);
  }

  // ---- many rounds at once

  /** It has come back to an address: perhaps it does the same again and again. */
  private circle(s: StateMachine, limit: number): void {
    const to = s.pc;
    const m = s.marks[to];
    if (m && m.epoch === s.epoch && m.isr === s.isr && m.isrCount === s.isrCount && m.osr === s.osr && m.osrCount === s.osrCount && s.usedFifo <= m.step && s.usedFlags <= m.step) {
      const looked = s.usedLook > m.step;
      if (!looked || m.looks === this.beside.looks) {
        const span = s.next - m.time;
        const [dx, dy] = [(s.x - m.x) | 0, (s.y - m.y) | 0];
        if (s.usedPins <= m.step) {
          if ((!dx || s.usedX <= m.step) && (!dy || s.usedY <= m.step)) {
            // Its own pins and those of the others stay as they are up to `limit`. Without a look at them it does not matter what the others do.
            const end = looked ? Math.min(limit, this.part(this.beside.calm)) : this.end;
            let rounds = Math.floor((end - s.next) / span);
            if (dx || dy) {
              if (s.testCount - m.tests > KEPT) rounds = 0;
              for (let k = m.tests; k < s.testCount && rounds > 0; k++) {
                const { which, value } = s.tests[k % KEPT]!;
                rounds = Math.min(rounds, alike(value, which === 0 ? dx : which === 1 ? dy : (dx - dy) | 0));
              }
            }
            if (rounds > 0) {
              s.x = (s.x + rounds * dx) >>> 0;
              s.y = (s.y + rounds * dy) >>> 0;
              s.next += rounds * span;
            }
          }
        } else if (!dx && !dy && !looked) this.sing(s, span, m.edges);
      }
    }
    const now = m ?? (s.marks[to] = {} as Mark);
    now.step = s.step;
    now.time = s.next;
    now.epoch = s.epoch;
    now.looks = this.beside.looks;
    now.x = s.x;
    now.y = s.y;
    now.isr = s.isr;
    now.isrCount = s.isrCount;
    now.osr = s.osr;
    now.osrCount = s.osrCount;
    now.tests = s.testCount;
    now.edges = s.edgeCount;
  }
  /** A round has ended as it began, so it goes on like that. Its pins may do that without it. */
  private sing(s: StateMachine, span: number, from: number): void {
    const { tune } = s;
    if (tune) {
      if (tune.to !== s.pc || tune.joined.size < tune.pins.size) return;
      tune.since = s.next;
      s.next = Infinity;
      return;
    }
    if (span > WAVE * this.hertz * PARTS || s.edgeCount - from > KEPT) return;
    const seen = new Map<number, { up?: number; down?: number }>();
    for (let k = from; k < s.edgeCount; k++) {
      const { time, pin, hand } = s.edges[k % KEPT]!;
      const e = seen.get(pin) ?? {};
      const way = hand === 'high' ? 'up' : hand === 'low' ? 'down' : undefined;
      if (!way || e[way] !== undefined) return;
      e[way] = time;
      seen.set(pin, e);
    }
    const pins = new Map<number, PinHand>();
    for (const [pin, { up, down }] of seen) {
      if (up === undefined || down === undefined) return;
      pins.set(pin, { duty: ((down - up + span) % span) / span, hertz: (this.hertz * PARTS) / span });
    }
    if (pins.size) s.tune = { to: s.pc, span, pins, joined: new Set(), since: undefined };
  }

  /** Something from outside will change this state machine: it goes on step by step from here. */
  private touch(b: Block, s: StateMachine): void {
    s.epoch++;
    const { tune } = s;
    if (!tune) return;
    const { now } = this;
    if (tune.since !== undefined) {
      this.end = now;
      s.next = tune.since + Math.floor((now - tune.since) / tune.span) * tune.span;
      while (s.next < now) {
        this.now = s.next;
        this.work(b, s, now);
      }
      this.now = now;
      // The rounds before now say nothing about those after it.
      s.epoch++;
    }
    s.tune = undefined;
    for (const pin of tune.joined) this.show(pin, this.microsecond(now));
  }

  // ---- for the program

  machine = (n: number): [Block, StateMachine] => {
    const b = this.blocks[n >> 2]!;
    return [b, b.machines[n & 3]!];
  };

  /** New registers, or some of them. */
  configure(n: number, regs: Partial<Registers>, time: number): void {
    this.meet(time);
    const [b, s] = this.machine(n);
    this.touch(b, s);
    this.settle(b, s, { ...s.regs, ...regs });
  }
  private settle(b: Block, s: StateMachine, regs: Registers): void {
    const { clkdiv, execctrl, shiftctrl, pinctrl } = regs;
    const { FJOIN_RX, FJOIN_TX, RX_GET, RX_PUT } = SHIFTCTRL;
    // A divider of 0 stands for 65536.
    const div = (read(clkdiv, CLKDIV.INT) || 65536) * PARTS + read(clkdiv, CLKDIV.FRAC);
    const [rx, tx] = [read(shiftctrl, FJOIN_RX), read(shiftctrl, FJOIN_TX)];
    const places = this.version ? read(shiftctrl, RX_GET) + read(shiftctrl, RX_PUT) : 0;
    const rooms = { txRoom: rx ? 0 : tx ? 8 : 4, rxRoom: tx || places ? 0 : rx ? 8 : 4 };
    // Joining or parting the queues empties them.
    if (rooms.txRoom !== s.txRoom || rooms.rxRoom !== s.rxRoom) s.tx.length = s.rx.length = 0;
    const status = STATUS[this.version];
    const optional = read(execctrl, EXECCTRL.SIDE_EN) === 1;
    if (div !== s.div && s.next < Infinity) s.next = this.now + div;
    Object.assign(s, rooms, {
      regs,
      div,
      side: { count: read(pinctrl, PINCTRL.SIDESET_COUNT), optional },
      top: read(execctrl, EXECCTRL.WRAP_TOP),
      bottom: read(execctrl, EXECCTRL.WRAP_BOTTOM),
      sidePins: read(pinctrl, PINCTRL.SIDESET_BASE),
      sideDirs: read(execctrl, EXECCTRL.SIDE_PINDIR) === 1,
      outBase: read(pinctrl, PINCTRL.OUT_BASE),
      outCount: Math.min(32, read(pinctrl, PINCTRL.OUT_COUNT)),
      setBase: read(pinctrl, PINCTRL.SET_BASE),
      setCount: Math.min(5, read(pinctrl, PINCTRL.SET_COUNT)),
      inBase: read(pinctrl, PINCTRL.IN_BASE),
      inCount: (this.version && read(shiftctrl, SHIFTCTRL.IN_COUNT)) || 32,
      jmpPin: read(execctrl, EXECCTRL.JMP_PIN),
      inRight: read(shiftctrl, SHIFTCTRL.IN_SHIFTDIR) === 1,
      outRight: read(shiftctrl, SHIFTCTRL.OUT_SHIFTDIR) === 1,
      autopush: read(shiftctrl, SHIFTCTRL.AUTOPUSH) === 1,
      autopull: read(shiftctrl, SHIFTCTRL.AUTOPULL) === 1,
      pushAt: read(shiftctrl, SHIFTCTRL.PUSH_THRESH) || 32,
      pullAt: read(shiftctrl, SHIFTCTRL.PULL_THRESH) || 32,
      enable: read(execctrl, EXECCTRL.INLINE_OUT_EN) ? read(execctrl, EXECCTRL.OUT_EN_SEL) : undefined,
      status: { of: read(execctrl, status.SEL), n: read(execctrl, status.N) },
    });
    this.learn(b, s);
  }
  private learn(b: Block, s: StateMachine): void {
    s.code.length = 0;
    for (const word of b.memory) s.code.push(decode(word, s.side));
  }

  /** The program writes into the memory of a PIO. */
  store(block: number, at: number, words: ArrayLike<number>, time: number): void {
    this.meet(time);
    const b = this.blocks[block]!;
    for (const s of b.machines) this.touch(b, s);
    for (let i = 0; i < words.length; i++) b.memory[at + i] = words[i]!;
    for (const s of b.machines) this.learn(b, s);
  }

  /** Switches state machines on or off, given as bits. */
  enable(block: number, mask: number, on: boolean, time: number): void {
    const now = this.meet(time);
    const b = this.blocks[block]!;
    for (const s of b.machines) {
      if (!((mask >> s.n) & 1) || s.on === on) continue;
      this.touch(b, s);
      s.on = on;
      s.stall = 0;
      s.next = on ? now : Infinity;
    }
  }

  /** What it was doing is forgotten; x, y and the queues stay. */
  restart(n: number, time: number): void {
    const now = this.meet(time);
    const [b, s] = this.machine(n);
    this.touch(b, s);
    Object.assign(s, { isr: 0, isrCount: 0, osrCount: 32, given: undefined, tried: false, stall: 0, next: s.on ? now : Infinity });
  }

  clear(n: number, time: number, which: 'both' | 'tx' = 'both'): void {
    this.meet(time);
    const [b, s] = this.machine(n);
    this.touch(b, s);
    s.tx.length = 0;
    if (which === 'both') s.rx.length = 0;
    if (s.stall === FULL) this.wake(s, this.now);
  }

  /** Does an instruction at once, also when the state machine is off. */
  exec(n: number, word: number, time: number): void {
    const now = this.meet(time);
    const [b, s] = this.machine(n);
    this.touch(b, s);
    const { stall, next, tried, given } = s;
    Object.assign(s, { stall: 0, next: now, tried: false, given: decode(word, s.side) });
    this.work(b, s, now);
    // It waits itself now, for example for something in the inbox.
    if (s.stall) return;
    if (s.given) {
      // OUT EXEC and MOV EXEC bring one more.
      s.next = now + s.div;
      return;
    }
    s.given = given;
    s.tried = tried;
    s.next = !s.on ? Infinity : stall ? now + s.div : Math.max(next, now + s.div);
  }

  /** Puts a word into the inbox. False when it is full. */
  put(n: number, word: number, time: number): boolean {
    const now = this.meet(time);
    const [b, s] = this.machine(n);
    if (s.tx.length >= s.txRoom) return false;
    this.touch(b, s);
    s.tx.push(word >>> 0);
    if (s.stall === EMPTY) this.wake(s, now);
    else if (s.on && s.next - now > s.div) this.refill(s);
    return true;
  }
  /** Takes a word out of the outbox. Undefined when it is empty. */
  get(n: number, time: number): number | undefined {
    const now = this.meet(time);
    const [b, s] = this.machine(n);
    if (!s.rx.length) return undefined;
    this.touch(b, s);
    const word = s.rx.shift();
    if (s.stall === FULL) this.wake(s, now);
    return word;
  }

  /** The state machine as it stands at this moment. */
  look(n: number, time: number): StateMachine {
    const [b, s] = (this.meet(time), this.machine(n));
    // While its pins are waves it stands still in here, so it has to catch up.
    if (s.tune) this.touch(b, s);
    return s;
  }
  /** How many words wait in its queues. */
  waiting(n: number, time: number): { tx: number; rx: number; txRoom: number; rxRoom: number } {
    this.meet(time);
    const { tx, rx, txRoom, rxRoom } = this.machine(n)[1];
    return { tx: tx.length, rx: rx.length, txRoom, rxRoom };
  }

  // ---- programs in the memory

  /** Where a program of this length fits, looking from the end as the SDK does it. -1: nowhere. */
  place32(block: number, length: number, origin: number): number {
    const { used } = this.blocks[block]!;
    const taken = (at: number): boolean => (used & (some(length) << at)) !== 0;
    if (origin >= 0) return origin + length <= 32 && !taken(origin) ? origin : -1;
    for (let at = 32 - length; at >= 0; at--) if (!taken(at)) return at;
    return -1;
  }
  /** Puts a program there. Its jumps count from its first instruction, so they move with it. */
  load(block: number, at: number, words: ArrayLike<number>, time: number): void {
    this.store(block, at, Array.from(words, (w) => (w >> 13 === 0 ? w + at : w)), time);
    const b = this.blocks[block]!;
    b.used = (b.used | (some(words.length) << at)) >>> 0;
  }
  unload(block: number, at: number, length: number): void {
    const b = this.blocks[block]!;
    b.used = (b.used & ~(some(length) << at)) >>> 0;
  }

  /** Sets pins or their directions without a program. `mask` counts from the first pin of the PIO. */
  force(block: number, dirs: boolean, mask: number, values: number, time: number): void {
    this.meet(time);
    this.tell(this.blocks[block]!, undefined, dirs, mask >>> 0, values >>> 0);
  }
}

/** How many more rounds a test for zero ends the same way when its number changes by `by` in each. */
function alike(value: number, by: number): number {
  if (!by) return Infinity;
  if (!value) return 0;
  return by < 0 ? Math.floor((value - 1) / -by) : Math.floor((0xffffffff - value) / by);
}

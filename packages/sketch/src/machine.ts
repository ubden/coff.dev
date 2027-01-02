import type { Camera } from '@coff/catalog';
import type { PinHand } from '@coff/project';
import type { Beside } from './beside.ts';
import type { CardLanes } from './card-lanes.ts';
import type { Net } from './net.ts';
import type { Picture } from './view.ts';
import type { Partition } from './partitions.ts';
import type { Talk } from './talk.ts';
import type { UsbHost } from './usb-host.ts';
import type { Bus } from './wiring.ts';
import { readable } from './lex.ts';
import { fail, SketchError, type Problem } from './problem.ts';

/** A place that holds a value: what `&x` gives. */
export class Ref {
  readonly at: unknown[];
  readonly i: number;
  constructor(at: unknown[], i: number) {
    this.at = at;
    this.i = i;
  }
}

/** Points at a function of the program. */
export class FnRef {
  readonly fn: number;
  constructor(fn: number) {
    this.fn = fn;
  }
}

/** What an object with virtual functions knows about its class. */
export class Kind {
  readonly name: string;
  /** The classes it passes for. */
  readonly line: ReadonlySet<string>;
  /** The functions it brings for what its classes have promised. */
  readonly table = new Map<object, FnRef>();
  constructor(name: string, line: ReadonlySet<string>) {
    this.name = name;
    this.line = line;
  }
}

/** What a list answers to this whose items all lie in the same bytes: how to make a second one, and how to take over another. */
export const TWIN = Symbol('twin');
export interface Twin {
  copy(): unknown[];
  take(from: unknown[]): boolean;
}

export interface FnInfo {
  name: string;
  /** Where its code starts. */
  start: number;
  /** Values that it takes, `this` included, and places for its variables. */
  params: number;
  locals: number;
  gives: boolean;
}

/** A function of the libraries. It gets the machine and the values, and gives a value back. */
export type Native = (m: Machine, ...values: never[]) => unknown;

/** A program ready to run. */
export interface Code {
  ops: Int32Array;
  /** Line and column of each instruction, 65536 × line + column. */
  spots: Float64Array;
  consts: unknown[];
  functions: FnInfo[];
  natives: Native[];
  globals: number;
  /** Places the main part needs for its own values. */
  locals: number;
}

/** What the program can reach outside of itself: the pins of its board and what is wired to them. */
export interface World {
  readonly chip: Chip;
  /** How often its program has started. */
  readonly starts?: number;
  /** How deeply the chip sleeps now. What it takes from a battery depends on it. */
  nap?: 'idle' | 'light' | 'deep' | undefined;
  /** Lets the circuit catch up with the program, in microseconds since the power came on. */
  sync(time: number): void;
  /** True when the time has to go in small steps, because somebody waits for a pin to change. */
  watching?: boolean;
  /** Looks whether something happened that the program wants to know at once. */
  check?(): void;
  /** What a pin does from now on, or from another microsecond on. Undefined: it only listens. */
  drive(pin: number, hand: PinHand | undefined, time?: number): void;
  /** What works in the chip next to the program. */
  beside?: Beside | undefined;
  /** Lets only the circuit come up to this microsecond. Gives the one up to which nothing changes in it by itself, or one that is over when something always moves. */
  quiet?(time: number): number;
  /** Another number after every change in the circuit. */
  readonly changed?: number;
  /** Lets what works next to the programs of all boards come up to this microsecond, one change at a time. False: there is only one such board. */
  together?(time: number): boolean;
  /** The microsecond up to which the circuit has come. */
  readonly circuit?: number;
  /** 1 or 0 as the chip reads it. */
  level(pin: number): 0 | 1;
  /** What it read last stays as it is until somebody else changes something. */
  readonly calm?: boolean;
  /** Counts what the program did to its pins. */
  readonly changes?: number;
  /** Volts on a pin. Undefined when nothing holds it. */
  volts(pin: number): number | undefined;
  /** Volts on the pin AREF, on the boards that have one. */
  reference?(): number | undefined;
  /** The parts it can talk to. */
  readonly bus: Bus;
  /** Which board on the desk this is. */
  readonly uid: string;
  /** The network it can join. */
  readonly net: Net;
  /** What a phone can say to it over Bluetooth. A program that offers such a line puts it here. */
  readonly talks: Talk[];
  /** Bytes for the computer. `baud`: how fast they go, where that matters. */
  print(bytes: string, baud?: number): void;
  /** Bytes from the computer that the program has not read yet. */
  readonly inbox: number[];
  /** Between 0 and 1. */
  chance(): number;
  /** A finger lies on the pin. */
  touched(pin: number): boolean;
  /** The computer that the board is plugged into, for programs that are a keyboard or a mouse. */
  host?(): UsbHost;
  /** What stands before the camera of the board: a number from `VIEWS`. */
  sees?(): number;
  /** A picture of the person that stands there instead: a photo, or what the camera of their computer sees. */
  shown?(): Picture | undefined;
  /** The program starts from the beginning. `why`: a note about it, as the others go. */
  restart(...why: [] | Parameters<World['note']>): void;
  /** Something the person should know, once for each key. */
  note(key: string, tr: string, en: string): void;
  /** What a note with this key said has turned out all right. */
  unsay?(key: string): void;
}

/** What the program has to know about the chip of its board. */
export interface Chip {
  kind: 'avr' | 'fast';
  /** `microbit`: the micro:bit while it runs its own MicroPython. To an Arduino program it is one of the others. */
  family: 'avr' | 'esp32' | 'esp8266' | 'rp2040' | 'linux' | 'microbit' | 'other';
  /** In small letters: esp32, esp32-s3, atmega328p. For a Raspberry Pi which one it is: 4-model-b, zero-w. */
  model: string;
  /** Numbers of the pins and what they can do. */
  pins: ReadonlyMap<number, ChipPin>;
  /** Names of pins in MicroPython, as in `Pin("D5")`. Most boards only have numbers. */
  named?: ReadonlyMap<string, number> | undefined;
  /** Volts of a 1. */
  volts: number;
  adcBits: number;
  adcVolts: number;
  /** What `analogReference` can choose on a board whose core has a list of its own, in volts. */
  ranges?: readonly number[];
  /** The number of A0 on boards that also take a plain 0 for it. */
  a0?: number;
  /** Pins of I2C and SPI when the program names none. */
  lines: { sda?: number; scl?: number; sda1?: number; scl1?: number; mosi?: number; miso?: number; sck?: number; ss?: number; spi1?: readonly [sck: number, mosi: number, miso: number, ss: number] };
  /** Pins of its serial lines by their number. The first one is there when `Serial` also goes over pins, not only over USB. */
  uarts: readonly (SerialPins | undefined)[];
  /** The ESP32 has a second number for the pin of its colour light: digitalWrite with it makes the light white. */
  rgb?: { alias: number; pin: number; order?: 'RGB' | undefined } | undefined;
  /** A colour light on the board that gets its power from a pin: the pin with its data, and the one that has to be high. */
  light?: { data: number; feeds: number } | undefined;
  /** Pins of SD_MMC that need no setPins: clock, command and data lines 0 to 3. */
  sdmmc?: readonly number[];
  /** The pins for a memory card without SPI on a chip of ST. */
  sdio?: CardLanes;
  /** The wires to the card slot where the SD library takes them instead of SPI. `as`: only when a program names this number as CS. */
  slot?: { sck: number; mosi: number; miso: number; ss: number; as?: number };
  /** The camera of the board, or the one for its socket. `lamp`: the pin of a lamp beside it. */
  camera?: (Omit<Camera, 'source' | 'where' | 'lamp'> & { lamp?: number | undefined }) | undefined;
  /** The digital microphone on the board: clock, data and the pin that gives it power. */
  mic?: { clock: number; in: number; power?: number | undefined } | undefined;
  /** Pins between the chip and the memory of the board. A program that uses them stops the board. */
  flash?: readonly number[] | undefined;
  /** Pins that the core for this board makes high before setup, so that what hangs on them has power. */
  wakes?: readonly number[] | undefined;
  /** What the person has set for this board before the program is uploaded, see options.ts. */
  set?: Settings;
}

/** Settings of a board that change how a program runs. What is missing is as usual. */
export interface Settings {
  /** Megahertz of the processor. */
  mhz?: number;
  /** Bytes of flash on the board. */
  flash?: number;
  /** How that flash is shared out. Only on an ESP32. */
  table?: readonly Partition[];
  /** Bytes for the files of LittleFS. 0: there is no such area. `chosen`: the person has said how many. */
  files?: number;
  chosen?: boolean;
  /** Bytes of extra memory that is switched on. 0: on, but the chip does not find any. */
  psram?: number;
  /** The core that setup() and loop() run on. */
  core?: number;
  /** The serial line that the computer listens to when it is not the first one. -1: none of them. */
  monitor?: number;
  /** printf leaves numbers with a point out. */
  noFloats?: boolean;
}

/** The pin that `analogRead` measures with this number: analogRead(0) means A0 on many boards. */
export const analogPin = ({ pins, a0 }: Chip, n: number): number => (a0 !== undefined && !pins.get(n)?.analog && pins.get(n + a0)?.analog ? n + a0 : n);

/** Numbers of the pins of a serial line. */
export interface SerialPins {
  rx: number;
  tx: number;
}

export interface ChipPin {
  id: string;
  analog: boolean;
  pwm: boolean;
  touch: boolean;
  /** analogWrite gives a flat voltage here. */
  dac: boolean;
  /** Times a second that analogWrite switches. */
  hertz: number;
}

/** Instructions. Each may be followed by numbers that belong to it. */
export const Op = {
  END: 0,
  CONST: 1, // place in the list of constants
  INT: 2, // the number itself
  LOAD: 3, // place of a local variable
  STORE: 4,
  GLOAD: 5, // place of a global variable
  GSTORE: 6,
  REF: 7, // address of a local variable
  GREF: 8,
  OPEN: 9, // address → list and index
  MAKEREF: 10, // list and index → address
  GET: 11, // list, index → value
  SET: 12, // list, index, value →
  SETK: 13, // list, index, value → value
  FIELD: 14, // list → list, given index
  DUP: 15,
  DUP2: 16,
  POP: 17,
  ADD: 18,
  SUB: 19,
  MUL: 20,
  DIV: 21,
  IDIV: 22,
  MOD: 23,
  AND: 24,
  OR: 25,
  XOR: 26,
  SHL: 27,
  SHR: 28,
  USHR: 29,
  LT: 30,
  GT: 31,
  LE: 32,
  GE: 33,
  EQ: 34,
  NE: 35,
  NOT: 36,
  NEG: 37,
  INV: 38,
  BOOL: 39,
  I8: 40,
  U8: 41,
  I16: 42,
  U16: 43,
  I32: 44,
  U32: 45,
  F32: 46,
  TRUNC: 47, // number with a point → whole number, as the chips do it
  JMP: 48,
  JZ: 49,
  JNZ: 50,
  CALL: 51, // number of the function
  CALLV: 52, // number of values; the function lies below them
  RET: 53,
  RETV: 54,
  NATIVE: 55, // number of the function, number of values
  NATIVEV: 56, // the same, the value is dropped
  MAKE: 57, // constant: something that makes a fresh value
  COPY: 58, // struct → a copy of its own
  INTO: 59, // struct, struct → : copies the second into the first
  MOVE: 60, // address, n → address moved by n items
  APART: 61, // address, address → items between them
  MUL32: 62,
  INCL: 63, // place, amount, kind of number: i++ on a local variable
  SAME: 64, // two addresses point at the same place
  W64: 65,
  ONCE: 66, // global flag, target: jumps when it was here before
  SWAP: 67,
  LINE: 68, // a new statement starts
} as const;

const NAMES = Object.keys(Op);

/** Time one instruction takes, in microseconds. The real compiler does better or worse, so this is only about right. */
function costs(kind: 'avr' | 'fast'): Float64Array {
  const c = new Float64Array(NAMES.length).fill(kind === 'avr' ? 0.06 : 0.02);
  const set = (list: Record<string, number>) => Object.entries(list).forEach(([k, v]) => (c[Op[k as keyof typeof Op]] = v));
  set({ LINE: 0, CONST: 0.02, POP: 0.01, DUP: 0.02, SWAP: 0.01 });
  // 16 steps in a microsecond: an int costs a few of them, a number with a point more than a hundred.
  if (kind === 'avr') set({ I16: 0.12, U16: 0.12, I32: 0.3, U32: 0.3, F32: 6, TRUNC: 4, DIV: 24, IDIV: 14, MOD: 14, MUL32: 4, CALL: 0.6, CALLV: 0.8, RET: 0.4, RETV: 0.4, GET: 0.25, SET: 0.25, SETK: 0.25 });
  else set({ F32: 0.02, IDIV: 0.05, MOD: 0.05, DIV: 0.1, CALL: 0.05, CALLV: 0.05 });
  return c;
}
export const COSTS = { avr: costs('avr'), fast: costs('fast') };
/** Two cores at work do twice as much in the same time. */
const SHARED = COSTS.fast.map((c) => c / 2);

interface Frame {
  pc: number;
  fp: number;
  fn: number;
  /** Set for a function that was called from outside, in the middle of something else. */
  wait?: Wait | undefined;
  aside?: boolean;
  /** What happens after the last word of the function that a task began with. It gets what the function gives. */
  end?: (value?: unknown) => void;
}

/** One of several functions that run side by side: its own variables, and where it is. */
export interface Strand {
  stack: unknown[];
  frames: Frame[];
  pc: number;
  sp: number;
  fp: number;
  fn: number;
  wait: Wait | undefined;
}

/** Something the program waits for. */
export interface Wait {
  /** The latest moment, in microseconds. */
  until: number;
  /** Microseconds between two looks. */
  each?: number;
  /** Gives the value the program goes on with, or undefined to wait on. */
  test?: () => unknown;
  /** The value when the time is over. */
  late?: unknown;
  /** The function that waits gives no value. */
  silent?: boolean;
  /** It only lets the time go by and holds its core: a task below it gets no turn there. */
  busy?: boolean;
}

/** Microseconds between two looks at pins that call a function when they change. */
const LOOK = 20;
/** Microseconds in a library after which somebody who waits for a pin gets a look in between, for example while it writes on a display. */
const LONG = 100;

/** Runs a program step by step in the time of the circuit. */
export class Machine {
  /** Microseconds since the board started. */
  time = 0;
  /** Set while the program waits. */
  wait: Wait | undefined;
  /** What stopped the program. */
  problem: Problem | undefined;
  readonly code: Code;
  readonly globals: unknown[];
  world: World;
  /** Line of the program that runs now. */
  line = 0;
  /** Bytes for the variables of functions. A program that calls itself without end runs out of them. */
  private readonly depth: number;
  private cost: Float64Array;
  private stack: unknown[] = [];
  private frames: Frame[] = [];
  private readonly asked: { fn: number; values: unknown[]; end?: (value?: unknown) => void }[] = [];
  private pc = 0;
  private sp = 0;
  private fp = 0;
  private fn = -1;
  /** Interrupts wait while this is above zero. */
  masked = 0;
  /** The next moment at which something inside of the chip is due, and what happens then. It sets the moment after that. */
  alarm = Infinity;
  bell: (() => void) | undefined;
  /** Something may want to interrupt the program. */
  waits = false;
  /** How often that has happened. */
  served = 0;
  /** What the chip itself wants to call now, if anything. */
  source: (() => FnRef | undefined) | undefined;
  /** With several tasks: lets the right one go on. It says until when, and whether all of them only wait. */
  turn: (() => { until: number; idle: boolean }) | undefined;
  /** Called after each round of loop(). */
  round: (() => void) | undefined;
  /** Lines at which the program stops, and whether it does so at the very next one. */
  stops: ReadonlySet<number> = new Set();
  stepping = false;
  /** It stands in front of `line` until `goOn`. */
  halted = false;
  /** The program has a main function of its own, so nothing of the core has started. */
  bare = false;
  /**
   * For loops that only wait: how often a library looked at something that stays as it is, and until when it does.
   * `spun`: the end of the loop that came last. Since then the program changed something (`busy`), or only something in its own
   * function (`own`), which is gone when loop() starts anew (`fresh`). `stirred` and `soon` are the same for the whole round of
   * loop(), over all the loops inside of it.
   */
  private looks = 0;
  private due = Infinity;
  private spun = -1;
  private busy = true;
  private own = true;
  private fresh = false;
  private stirred = true;
  private soon = Infinity;

  /** What a step costs when one core is at work, and when two are. */
  private costs: readonly [Float64Array, Float64Array] = [COSTS.fast, SHARED];
  private two = false;

  constructor(code: Code, world: World, kind: 'avr' | 'fast' = 'avr') {
    this.code = code;
    this.world = world;
    this.cost = COSTS[kind];
    this.depth = kind === 'avr' ? 120 : 900;
    this.globals = new Array(code.globals).fill(0);
    this.sp = code.locals;
  }

  /** A function of a library changed nothing, and it gives the same answer until this moment. */
  same(until = Infinity): void {
    this.looks++;
    if (until < this.due) this.due = until;
  }

  /** A round of loop() is over. */
  anew(): void {
    this.fresh = true;
    if (this.round) this.round();
    else this.same();
  }

  /** Has the program call one of its functions as soon as it can. */
  call(fn: FnRef, ...values: unknown[]): void {
    this.asked.push({ fn: fn.fn, values });
    this.waits = true;
  }
  /** The same for somebody who has to know when the function is over, such as a board that waits for an answer. */
  serve(fn: FnRef, values: unknown[], end: (value?: unknown) => void): void {
    this.asked.push({ fn: fn.fn, values, end });
    this.waits = true;
  }

  get asks(): number {
    return this.asked.length;
  }

  /** Does nothing more. */
  rest(): void {
    this.turn = undefined;
    this.wait = { until: Infinity };
  }

  /** Goes round an empty loop for ever. Other tasks go on, but those below this one get no turn on its core. */
  spin(): void {
    if (this.turn) this.wait = { until: Infinity, busy: true };
    else this.rest();
  }

  /** Goes on with another function that runs beside this one. Gives this one, to come back to it. */
  change(to: Strand): Strand {
    const { stack, frames, pc, sp, fp, fn, wait } = this;
    ({ stack: this.stack, frames: this.frames, pc: this.pc, sp: this.sp, fp: this.fp, fn: this.fn, wait: this.wait } = to);
    this.busy = true;
    return { stack, frames, pc, sp, fp, fn, wait };
  }
  /** Starts a function here. `end`: what happens after its last word. */
  begin(f: FnRef, values: unknown[], end: (value?: unknown) => void): void {
    this.frames.push({ pc: this.pc, fp: this.fp, fn: this.fn, end });
    this.open(f.fn, values);
  }
  /** Does the main part up to its end, for a program that has one. False: it was not over at this microsecond. */
  finish(until: number): boolean {
    this.steps(until);
    return this.code.ops[this.pc] === Op.END && !this.frames.length;
  }
  /**
   * Calls one of its functions at once, also in the middle of another one, and says what it gives. For a program whose main
   * part is over and that only answers from then on. False: the function was not over at this microsecond.
   */
  ask(f: FnRef, values: unknown[], until: number): { value: unknown } | false {
    const { pc } = this;
    let given: { value: unknown } | undefined;
    // Such a program ends with an instruction that only stops.
    this.pc = this.code.ops.length - 1;
    let over = this.time;
    this.begin(f, values, (value) => ((given = { value }), (over = this.time)));
    while (!given && this.time < until) this.steps(until);
    if (!given) return false;
    this.time = over;
    this.pc = pc;
    return given;
  }
  /** Two cores are at work. */
  set both(yes: boolean) {
    this.two = yes;
    this.cost = this.costs[yes ? 1 : 0];
  }
  /** Runs so many times as fast as the chip usually does. */
  set pace(times: number) {
    this.costs = times === 1 ? [COSTS.fast, SHARED] : [COSTS.fast.map((c) => c / times), SHARED.map((c) => c / times)];
    this.both = this.two;
  }

  /** Goes on after a stop. `step`: only up to the next line. */
  goOn(step = false): void {
    this.halted = false;
    this.stepping = step;
  }

  /** Where the program is now. Inside of a library it is the place in the program that called it. */
  spot(pc = this.pc): { line: number; col: number; length: number } {
    const of = (at: number): number => this.code.spots[Math.max(0, at - 1)] ?? 0;
    let s = of(pc);
    for (let i = this.frames.length - 1; s < 65536 && i >= 0; i--) s = of(this.frames[i]!.pc);
    return { line: Math.floor(s / 65536), col: s % 65536, length: 1 };
  }

  /** Stops the program with a message. */
  stop(tr: string, en: string): never {
    return fail(this.spot(), readable(tr), readable(en));
  }

  /** Runs until this moment, at most for `work` milliseconds of computing. */
  run(until: number, work = Infinity): void {
    if (this.problem) return;
    const stop = work === Infinity ? Infinity : performance.now() + work;
    try {
      while (this.time < until && !this.halted) {
        const next = this.turn?.();
        const end = next ? Math.min(until, next.until) : until;
        if (next?.idle) {
          if (this.waits && !this.masked && this.enter()) continue;
          this.pass(end);
          if (this.waits && !this.masked) this.enter();
          if (performance.now() > stop) return;
          continue;
        }
        if (this.wait) {
          if (!this.waiting(end)) continue;
          if (performance.now() > stop) return;
          if (this.wait) continue;
        }
        if (this.waits && !this.masked) this.enter();
        this.steps(Math.min(end, this.alarm, this.world.watching ? this.time + LOOK : Infinity));
        this.ring();
        if (this.world.watching) this.world.check?.();
        if (performance.now() > stop) return;
      }
      this.world.sync(this.time);
    } catch (e) {
      if (!(e instanceof SketchError)) throw e;
      this.problem = e.problem;
    }
  }

  private ring(): void {
    if (this.time < this.alarm) return;
    this.alarm = Infinity;
    this.bell?.();
  }

  /** Lets the time pass. */
  private pass(to: number): void {
    this.time = Math.max(this.time, Math.min(to, this.alarm, this.world.watching ? this.time + 50 : Infinity));
    this.world.sync(this.time);
    this.ring();
    if (this.world.watching) this.world.check?.();
  }

  /** Lets the time pass while the program waits. False when nothing more is to do before `until`. */
  private waiting(until: number): boolean {
    const w = this.wait!;
    // What came up in the last moment does not have to wait for the next one.
    if (this.waits && !this.masked && this.enter()) return true;
    this.pass(Math.min(until, w.until, this.time + (w.each ?? Infinity)));
    if (this.waits && !this.masked && this.enter()) return true;
    const found = w.test?.();
    if (found !== undefined || this.time >= w.until) {
      this.wait = undefined;
      if (!w.silent) this.stack[this.sp++] = found !== undefined ? found : (w.late ?? 0);
    }
    return true;
  }

  /** Starts a function that was asked for from outside. False when nobody wants anything. */
  private enter(): boolean {
    const own = this.asked.length ? undefined : this.source?.();
    const next: (typeof this.asked)[number] | undefined = own ? { fn: own.fn, values: [] } : this.asked.shift();
    this.waits = !!next;
    if (!next) return false;
    const { fn, values, end } = next;
    const info = this.code.functions[fn]!;
    if (this.frames.length >= this.depth) return this.stop(`Bellek bitti: "${info.name}" kendi kendini durmadan kesiyor.`, `Out of memory: "${info.name}" keeps interrupting itself.`);
    this.frames.push({ pc: this.pc, fp: this.fp, fn: this.fn, wait: this.wait, aside: true, ...(end && { end }) });
    this.wait = undefined;
    this.masked++;
    this.open(fn, values);
    this.served++;
    return true;
  }
  private open(fn: number, values: unknown[]): void {
    const info = this.code.functions[fn]!;
    this.fp = this.sp;
    for (let i = 0; i < info.params; i++) this.stack[this.sp++] = values[i] ?? 0;
    this.sp = this.fp + info.locals;
    this.fn = fn;
    this.pc = info.start;
  }

  private leave(gives: boolean): void {
    const { stack } = this;
    const frame = this.frames.pop()!;
    const value = gives ? stack[this.sp - 1] : undefined;
    this.sp = this.fp;
    if (gives && !frame.aside && !frame.end) stack[this.sp++] = value;
    this.pc = frame.pc;
    this.fp = frame.fp;
    this.fn = frame.fn;
    if (frame.aside) {
      // The function may have let others in itself.
      this.masked = Math.max(0, this.masked - 1);
      this.wait = frame.wait;
      this.busy = true;
    }
    frame.end?.(value);
  }

  private range(list: unknown, i: number): never {
    if (typeof list === 'number' && list) return this.stop(`Bu adres yalnız bir sayı (${list}): orada programın hiçbir değişkeni yok. Adres almak için &ad yaz.`, `This address is only a number (${list}): no variable of the program lies there. Write &name for an address.`);
    if (!Array.isArray(list)) return this.stop('Bu adres hiçbir yeri göstermiyor (nullptr).', 'This address points at nothing (nullptr).');
    const n = list === this.stack || list === this.globals ? 1 : list.length;
    if (!n) return this.stop(`Liste boş, istenen sıra ${i}. Önce içine bir şey koy ya da .empty() ile boş mu diye bak.`, `The list is empty and number ${i} was asked for. Put something into it first, or ask .empty() before.`);
    return this.stop(`Listenin dışına çıkıldı: ${n} öğesi var, istenen sıra ${i}. Sayma 0'dan başlar, son öğe ${n - 1}.`, `Outside of the list: it has ${n} items and number ${i} was asked for. Counting starts at 0, the last item is ${n - 1}.`);
  }

  /** Works through the instructions. Comes back when the time is over, the program waits or a function is asked for. */
  private steps(until: number): void {
    const { stack, globals, cost } = this;
    const { ops, consts, functions, natives } = this.code;
    let { pc, sp, fp, time, busy, own } = this;
    const stops = this.stops.size ? this.stops : undefined;
    let left = 20_000;
    /** Keeps the fields in step with the local copies, for messages and for the libraries. */
    const save = () => {
      this.pc = pc;
      this.sp = sp;
      this.fp = fp;
      this.time = time;
      this.busy = busy;
      this.own = own;
    };
    try {
      while (time < until) {
        const op = ops[pc++]!;
        time += cost[op]!;
        switch (op) {
          case Op.LINE:
            this.line = ops[pc++]!;
            if (this.stepping || (stops && stops.has(this.line))) {
              this.halted = true;
              this.stepping = false;
              save();
              return;
            }
            break;
          case Op.CONST:
            stack[sp++] = consts[ops[pc++]!];
            break;
          case Op.INT:
            stack[sp++] = ops[pc++]!;
            break;
          case Op.LOAD:
            stack[sp++] = stack[fp + ops[pc++]!];
            break;
          case Op.STORE:
            stack[fp + ops[pc++]!] = stack[--sp];
            own = true;
            break;
          case Op.GLOAD:
            stack[sp++] = globals[ops[pc++]!];
            break;
          case Op.GSTORE: {
            const at = ops[pc++]!;
            const v = stack[--sp];
            // Many programs keep what they read in a variable: the same value again is no change.
            if (globals[at] === v) break;
            globals[at] = v;
            busy = true;
            break;
          }
          case Op.REF:
            stack[sp++] = new Ref(stack, fp + ops[pc++]!);
            break;
          case Op.GREF:
            stack[sp++] = new Ref(globals, ops[pc++]!);
            break;
          case Op.OPEN: {
            const r = stack[sp - 1] as Ref;
            if (!(r instanceof Ref)) {
              save();
              this.range(r, 0);
            }
            stack[sp - 1] = r.at;
            stack[sp++] = r.i;
            break;
          }
          case Op.MAKEREF: {
            const i = stack[--sp] as number;
            stack[sp - 1] = new Ref(stack[sp - 1] as unknown[], i);
            break;
          }
          case Op.GET: {
            const i = stack[--sp] as number;
            const list = stack[sp - 1] as unknown[];
            const v = list?.[i];
            if (v === undefined) {
              save();
              this.range(list, i);
            }
            stack[sp - 1] = v;
            break;
          }
          case Op.SET:
          case Op.SETK: {
            const v = stack[--sp];
            const i = stack[--sp] as number;
            const list = stack[--sp] as unknown[];
            if (list?.[i] === undefined) {
              save();
              this.range(list, i);
            }
            list[i] = v;
            busy = true;
            if (op === Op.SETK) stack[sp++] = v;
            break;
          }
          case Op.FIELD:
            stack[sp - 1] = (stack[sp - 1] as unknown[])[ops[pc++]!];
            break;
          case Op.DUP:
            stack[sp] = stack[sp - 1];
            sp++;
            break;
          case Op.DUP2:
            stack[sp] = stack[sp - 2];
            stack[sp + 1] = stack[sp - 1];
            sp += 2;
            break;
          case Op.SWAP: {
            const v = stack[sp - 1];
            stack[sp - 1] = stack[sp - 2];
            stack[sp - 2] = v;
            break;
          }
          case Op.POP:
            sp--;
            break;
          case Op.ADD:
            sp--;
            stack[sp - 1] = (stack[sp - 1] as number) + (stack[sp] as number);
            break;
          case Op.SUB:
            sp--;
            stack[sp - 1] = (stack[sp - 1] as number) - (stack[sp] as number);
            break;
          case Op.MUL:
            sp--;
            stack[sp - 1] = (stack[sp - 1] as number) * (stack[sp] as number);
            break;
          case Op.MUL32:
            sp--;
            stack[sp - 1] = Math.imul(stack[sp - 1] as number, stack[sp] as number);
            break;
          case Op.DIV:
            sp--;
            stack[sp - 1] = (stack[sp - 1] as number) / (stack[sp] as number);
            break;
          case Op.IDIV:
          case Op.MOD: {
            const b = stack[--sp] as number;
            if (b === 0) {
              save();
              this.stop('Bir sayı sıfıra bölünüyor. Bölmeden önce sıfır olmadığına bak.', 'A number is divided by zero. Check that it is not zero first.');
            }
            const a = stack[sp - 1] as number;
            // Zero has no sign here: -0 would be a different thing for a comparison by identity.
            stack[sp - 1] = (op === Op.IDIV ? Math.trunc(a / b) : a % b) + 0;
            break;
          }
          case Op.AND:
            sp--;
            stack[sp - 1] = (stack[sp - 1] as number) & (stack[sp] as number);
            break;
          case Op.OR:
            sp--;
            stack[sp - 1] = (stack[sp - 1] as number) | (stack[sp] as number);
            break;
          case Op.XOR:
            sp--;
            stack[sp - 1] = (stack[sp - 1] as number) ^ (stack[sp] as number);
            break;
          case Op.SHL: {
            const n = stack[--sp] as number;
            stack[sp - 1] = n > 31 ? 0 : (stack[sp - 1] as number) << n;
            break;
          }
          case Op.SHR: {
            const n = stack[--sp] as number;
            stack[sp - 1] = (stack[sp - 1] as number) >> Math.min(31, n);
            break;
          }
          case Op.USHR: {
            const n = stack[--sp] as number;
            stack[sp - 1] = n > 31 ? 0 : (stack[sp - 1] as number) >>> n;
            break;
          }
          case Op.LT:
            sp--;
            stack[sp - 1] = (stack[sp - 1] as number) < (stack[sp] as number) ? 1 : 0;
            break;
          case Op.GT:
            sp--;
            stack[sp - 1] = (stack[sp - 1] as number) > (stack[sp] as number) ? 1 : 0;
            break;
          case Op.LE:
            sp--;
            stack[sp - 1] = (stack[sp - 1] as number) <= (stack[sp] as number) ? 1 : 0;
            break;
          case Op.GE:
            sp--;
            stack[sp - 1] = (stack[sp - 1] as number) >= (stack[sp] as number) ? 1 : 0;
            break;
          case Op.EQ:
            sp--;
            stack[sp - 1] = stack[sp - 1] === stack[sp] ? 1 : 0;
            break;
          case Op.NE:
            sp--;
            stack[sp - 1] = stack[sp - 1] !== stack[sp] ? 1 : 0;
            break;
          case Op.SAME: {
            sp--;
            const [a, b] = [stack[sp - 1], stack[sp]];
            stack[sp - 1] = a === b || (a instanceof Ref && b instanceof Ref && ((a.at === b.at && a.i === b.i) || (Array.isArray(a.at[a.i]) && a.at[a.i] === b.at[b.i]))) || (a instanceof FnRef && b instanceof FnRef && a.fn === b.fn) ? 1 : 0;
            break;
          }
          case Op.NOT:
            stack[sp - 1] = stack[sp - 1] ? 0 : 1;
            break;
          case Op.BOOL:
            stack[sp - 1] = stack[sp - 1] ? 1 : 0;
            break;
          case Op.NEG:
            stack[sp - 1] = 0 - (stack[sp - 1] as number);
            break;
          case Op.INV:
            stack[sp - 1] = ~(stack[sp - 1] as number);
            break;
          case Op.I8:
            stack[sp - 1] = ((stack[sp - 1] as number) << 24) >> 24;
            break;
          case Op.U8:
            stack[sp - 1] = (stack[sp - 1] as number) & 255;
            break;
          case Op.I16:
            stack[sp - 1] = ((stack[sp - 1] as number) << 16) >> 16;
            break;
          case Op.U16:
            stack[sp - 1] = (stack[sp - 1] as number) & 65535;
            break;
          case Op.I32:
            stack[sp - 1] = (stack[sp - 1] as number) | 0;
            break;
          case Op.U32:
            stack[sp - 1] = (stack[sp - 1] as number) >>> 0;
            break;
          case Op.F32:
            stack[sp - 1] = Math.fround(stack[sp - 1] as number);
            break;
          case Op.W64:
            stack[sp - 1] = Math.trunc(stack[sp - 1] as number);
            break;
          case Op.TRUNC: {
            // Too large numbers stay at the edge.
            const v = stack[sp - 1] as number;
            stack[sp - 1] = Number.isNaN(v) ? 0 : v >= 4294967296 ? 4294967295 : v <= -2147483648 ? -2147483648 : Math.trunc(v) + 0;
            break;
          }
          case Op.INCL: {
            const at = fp + ops[pc++]!;
            stack[at] = wrap((stack[at] as number) + ops[pc++]!, ops[pc++]!);
            own = true;
            break;
          }
          case Op.JMP: {
            const to = ops[pc]!;
            if (to < pc) {
              // A whole round changed nothing, so the next ones do the same until something else does.
              this.stirred ||= busy;
              this.soon = Math.min(this.soon, this.due);
              if (this.fresh) {
                if (!this.stirred) time = Math.max(time, Math.min(until, this.soon));
                this.stirred = false;
                this.soon = Infinity;
              } else if (this.spun === pc && !busy && !own) time = Math.max(time, Math.min(until, this.due));
              this.spun = pc;
              this.due = Infinity;
              busy = own = this.fresh = false;
            }
            pc = to;
            if (--left < 0) return;
            break;
          }
          case Op.JZ:
            pc = stack[--sp] ? pc + 1 : ops[pc]!;
            break;
          case Op.JNZ:
            pc = stack[--sp] ? ops[pc]! : pc + 1;
            break;
          case Op.ONCE: {
            const g = ops[pc++]!;
            const to = ops[pc++]!;
            if (globals[g]) pc = to;
            else globals[g] = 1;
            break;
          }
          case Op.CALL:
          case Op.CALLV: {
            let fn = ops[pc++]!;
            if (op === Op.CALLV) {
              const at = sp - fn - 1;
              const f = stack[at];
              if (!(f instanceof FnRef)) {
                save();
                this.stop('Çağrılan fonksiyon verilmemiş (nullptr).', 'The function that is called was never set (nullptr).');
              }
              // The values move down over the place of the function.
              for (let k = at; k < sp - 1; k++) stack[k] = stack[k + 1];
              sp--;
              fn = (f as FnRef).fn;
            }
            const info = functions[fn]!;
            if (this.frames.length >= this.depth) {
              save();
              this.stop(`Bellek bitti: "${info.name}" kendini durmadan çağırıyor.`, `Out of memory: "${info.name}" keeps calling itself.`);
            }
            this.frames.push({ pc, fp, fn: this.fn });
            fp = sp - info.params;
            sp = fp + info.locals;
            this.fn = fn;
            pc = info.start;
            if (--left < 0) return;
            break;
          }
          case Op.RET:
          case Op.RETV:
            save();
            this.leave(op === Op.RETV);
            ({ pc, sp, fp, busy } = this);
            if (this.wait) return;
            // The next one that waits comes soon, but the program itself has to get on as well.
            if (this.waits && !this.masked) until = Math.min(until, time + 1);
            break;
          case Op.NATIVE:
          case Op.NATIVEV: {
            const f = natives[ops[pc++]!] as unknown as (m: Machine, a?: unknown, b?: unknown, c?: unknown, d?: unknown, e?: unknown, ...rest: unknown[]) => unknown;
            const n = ops[pc++]!;
            sp -= n;
            save();
            const began = time;
            const { looks } = this;
            const v = n < 6 ? f(this, stack[sp], n > 1 ? stack[sp + 1] : undefined, n > 2 ? stack[sp + 2] : undefined, n > 3 ? stack[sp + 3] : undefined, n > 4 ? stack[sp + 4] : undefined) : f(this, ...stack.slice(sp, sp + n));
            time = this.time;
            if (this.looks === looks) busy = true;
            if (this.wait) {
              this.wait.silent = op === Op.NATIVEV;
              return;
            }
            if (time - began > LONG && this.world.watching && !this.masked) {
              // What it did is done, and the time for it goes by step by step.
              this.wait = { until: time, late: v ?? 0, silent: op === Op.NATIVEV };
              time = began;
              return;
            }
            if (op === Op.NATIVE) stack[sp++] = v ?? 0;
            if ((this.waits && !this.masked) || this.alarm < until) return;
            break;
          }
          case Op.MAKE:
            stack[sp++] = (consts[ops[pc++]!] as (m: Machine) => unknown)(this);
            break;
          case Op.COPY:
            stack[sp - 1] = copy(stack[sp - 1]);
            break;
          case Op.INTO: {
            const from = stack[--sp];
            into(stack[--sp] as unknown[], from as unknown[]);
            busy = true;
            break;
          }
          case Op.MOVE: {
            const n = stack[--sp] as number;
            const r = stack[sp - 1] as Ref;
            if (!(r instanceof Ref)) {
              save();
              this.range(r, 0);
            }
            stack[sp - 1] = new Ref(r.at, r.i + n);
            break;
          }
          case Op.APART:
            sp--;
            stack[sp - 1] = (stack[sp - 1] as Ref).i - (stack[sp] as Ref).i;
            break;
          case Op.END:
            pc--;
            time = until;
            return;
          default:
            throw new Error(`unknown instruction ${op} at ${pc - 1}`);
        }
      }
    } finally {
      save();
    }
  }
}

/** Kinds of whole numbers for INCL. */
export const KINDS = ['i8', 'u8', 'i16', 'u16', 'i32', 'u32'] as const;

/** What is left of a number in a variable of this kind. */
export function wrap(v: number, kind: number): number {
  switch (kind) {
    case 0: return (v << 24) >> 24;
    case 1: return v & 255;
    case 2: return (v << 16) >> 16;
    case 3: return v & 65535;
    case 4: return v | 0;
    default: return v >>> 0;
  }
}

/** A list or struct with everything in it. Objects of the libraries are shared. */
export function copy(v: unknown): unknown {
  if (!Array.isArray(v)) return v;
  const twin = (v as { [TWIN]?: Twin })[TWIN];
  return twin ? twin.copy() : v.map(copy);
}

export function into(to: unknown[], from: unknown[]): void {
  if ((to as { [TWIN]?: Twin })[TWIN]?.take(from)) return;
  for (let i = 0; i < Math.min(from.length, to.length); i++) {
    const v = from[i];
    // An object stays one of its class.
    if (to[i] instanceof Kind) continue;
    if (Array.isArray(v) && Array.isArray(to[i])) into(to[i] as unknown[], v);
    else to[i] = copy(v);
  }
}

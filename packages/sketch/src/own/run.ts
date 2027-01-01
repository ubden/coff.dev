import type { Item, Text } from '@coff/catalog';
import type { Brain, OwnPins, OwnState } from '@coff/project';
import { Canvas } from '../devices/device.ts';
import { fromBytes } from '../lex.ts';
import { FnRef, Machine, Ref, type Code } from '../machine.ts';
import { SketchError, type Problem } from '../problem.ts';
import { Ear } from '../uart.ts';
import { chipWorld } from './world.ts';

// The program of a chip of one's own at work. The interface is the documented one for custom chips
// (https://docs.wokwi.com/chips-api/getting-started): the program says in chip_init what it wants to hear about, and is
// called when that happens. It answers at once, because no time goes by for it: whoever wants to wait starts a timer.

/** What `pin_init` and `pin_mode` take. */
export const MODE = { INPUT: 0, OUTPUT: 1, INPUT_PULLUP: 2, INPUT_PULLDOWN: 3, ANALOG: 4, OUTPUT_LOW: 16, OUTPUT_HIGH: 17 } as const;
export const EDGE = { RISING: 1, FALLING: 2, BOTH: 3 } as const;

/** Microseconds of work for one answer. That is about five million steps: whoever needs more hangs in a loop. */
const PATIENCE = 100_000;
/** The shortest time of a timer, in seconds. */
const QUICKEST = 5e-8;
/** What a timer gets that repeats with a time of 0. */
const RESTLESS = 1e-6;
/** Lines of its log that are kept, letters in a line, and things of one kind that it can have. */
const ROOM = { lines: 500, letters: 500, timers: 64, attributes: 64, buses: 8 } as const;

/** What the program of a chip can reach outside of itself. */
export interface Host {
  readonly item: Item;
  readonly pins: OwnPins | undefined;
  /** The second at which the circuit is. */
  now(): number;
  /** What a control of the chip or a setting in the project says. */
  value(name: string): number | string | undefined;
  /** Sends bytes over a serial line, beginning at the second `at`. */
  say(pin: string, bytes: string, baud: number, at: number): void;
  /** SDA or SCL moved. */
  wire?(data: boolean, high: boolean): void;
}

/** One of its pins. The supply and GND are there too, but they do not listen. */
export interface ChipPinState {
  id: string;
  kind: 'signal' | 'plus' | 'minus';
  mode: number;
  high: boolean;
  volts: number | undefined;
  watch?: { user: unknown; edge: number; call: unknown } | undefined;
  /** What a library of a board does with it while it moves no real wire. */
  forced?: boolean | undefined;
}

interface Timer {
  user: unknown;
  call: unknown;
  due: number;
  every: number;
}
export interface I2cSeat {
  user: unknown;
  address: number;
  sda: number;
  scl: number;
  connect: unknown;
  read: unknown;
  write: unknown;
  disconnect: unknown;
}
export interface SpiSeat {
  user: unknown;
  sck: number;
  mosi: number;
  miso: number;
  mode: number;
  done: unknown;
  /** The memory for the bytes that come now. */
  busy: { buffer: Ref; count: number; got: number; bits: number; byte: number } | undefined;
  /** The last bit of a byte stays on the wire until the clock turns, because many programs read it only now. */
  holds?: boolean;
}
interface UartSeat {
  user: unknown;
  rx: number;
  tx: number;
  baud: number;
  heard: unknown;
  written: unknown;
  ear: Ear;
  /** Second at which its bytes are out. */
  out: number;
}
/** A level that a pin gets at a moment of its own: bits of a message whose wires nobody works out as volts. */
interface Play {
  at: number;
  pin: number;
  high: boolean | undefined;
}

export interface LogLine {
  /** Seconds since the power was switched on. */
  at: number;
  text: string;
}

export class Runner implements Brain {
  machine: Machine | undefined;
  problem: Problem | undefined;
  /** Goes up when something changes that people can see. */
  version = 0;
  readonly pins: ChipPinState[] = [];
  readonly timers: Timer[] = [];
  readonly attributes: { name: string; usual: number; float: boolean }[] = [];
  readonly strings: string[] = [];
  readonly i2c: I2cSeat[] = [];
  readonly spi: SpiSeat[] = [];
  readonly uarts: UartSeat[] = [];
  screen: Canvas | undefined;
  /** chip_init is at work. */
  starting = false;
  /** Pins that gave a voltage in between, and those that were measured. */
  readonly analog = { out: new Set<string>(), in: new Set<string>() };
  private readonly host: Host;
  private readonly code: Code | undefined;
  private readonly plays: Play[] = [];
  private readonly lines: LogLine[] = [];
  private line = '';
  private readonly said = new Set<string>();
  /** Microsecond of the machine at which the present answer takes too long. */
  private limit = 0;
  private deep = 0;

  /** Without `code` the chip does nothing: its program cannot be read. */
  constructor(code: Code | undefined, host: Host) {
    this.code = code;
    this.host = host;
  }

  // The power

  get on(): boolean {
    return !!this.machine;
  }

  start(): void {
    this.clear();
    if (!this.code) return;
    const machine = new Machine(this.code, chipWorld(this), 'fast');
    this.machine = machine;
    this.starting = true;
    this.guard(() => {
      this.limit = machine.time + PATIENCE;
      if (!machine.finish(this.limit)) this.hangs();
    });
    this.starting = false;
    this.wake();
    this.version++;
  }

  stop(): void {
    this.machine = undefined;
    this.version++;
  }

  private clear(): void {
    for (const list of [this.pins, this.timers, this.attributes, this.strings, this.i2c, this.spi, this.uarts, this.plays, this.lines] as unknown[][]) list.length = 0;
    this.analog.in.clear();
    this.analog.out.clear();
    this.said.clear();
    this.notes.clear();
    this.line = '';
    this.problem = undefined;
    this.deep = 0;
    this.screen = undefined;
  }

  // Calling the program

  /** A mistake stops this chip. The circuit goes on without it. */
  private guard(does: () => void): void {
    try {
      does();
    } catch (e) {
      if (!(e instanceof SketchError)) throw e;
      this.problem = e.problem;
      this.machine = undefined;
      this.host.pins?.reset();
      this.version++;
    }
  }

  private hangs(): never {
    return this.machine!.stop(
      'Çipin programı burada takıldı: bir cevap çok uzun sürdü. Çip bir döngüde bekleyemez. Beklemek için timer_start(…) kullan, bir pin için pin_watch(…).',
      'The program of the chip got stuck here: one answer took too long. A chip cannot wait in a loop. Use timer_start(…) to wait, and pin_watch(…) for a pin.',
    );
  }

  /** Calls a function of the program, when it gave one. */
  call(fn: unknown, ...values: unknown[]): unknown {
    const { machine } = this;
    if (!machine || !(fn instanceof FnRef)) return undefined;
    // Calls inside of a call share the time.
    if (this.deep) {
      const got = machine.ask(fn, values, this.limit);
      return got ? got.value : this.hangs();
    }
    let given: unknown;
    this.guard(() => {
      this.deep++;
      this.limit = machine.time + PATIENCE;
      const got = machine.ask(fn, values, this.limit);
      if (!got) this.hangs();
      else given = got.value;
    });
    this.deep = 0;
    return given;
  }

  /** The same from outside, while the circuit stands still. */
  from(does: () => void): void {
    const { pins } = this.host;
    if (!pins || pins.busy) does();
    else pins.act(does);
    this.wake();
  }

  // Pins

  /** Tells the circuit what this pin does now. */
  show(n: number): void {
    const p = this.pins[n];
    if (!p || p.kind !== 'signal') return;
    this.host.pins?.set(p.id, stateOf(p), p.volts);
  }

  read(p: ChipPinState): boolean {
    if (p.forced !== undefined) return p.forced;
    if (p.kind !== 'signal') return p.kind === 'plus';
    if (isOut(p)) return p.high;
    const { pins } = this.host;
    if (!pins) return p.mode === MODE.INPUT_PULLUP;
    pins.settle();
    return pins.level(p.id);
  }

  measure(p: ChipPinState): number {
    const { pins } = this.host;
    if (p.kind !== 'signal') return p.kind === 'plus' ? (pins?.supply ?? 0) : 0;
    this.analog.in.add(p.id);
    if (!pins) return 0;
    pins.settle();
    return Math.max(0, Math.min(pins.supply, pins.volts(p.id)));
  }

  /** Looks at a pin when the program wants to hear about it, or when bits come over it. */
  listen(n: number): void {
    const p = this.pins[n];
    if (p?.kind === 'signal') this.host.pins?.look(p.id, !!p.watch || this.i2c.some((s) => s.sda === n || s.scl === n) || this.spi.some((s) => (s.busy || s.holds) && s.sck === n));
  }

  turned(id: string, high: boolean): void {
    this.pins.forEach((p, n) => {
      if (p.id === id) this.edge(n, high);
    });
    this.wake();
  }

  private edge(n: number, high: boolean): void {
    for (const s of this.spi) if ((s.busy || s.holds) && s.sck === n) this.shift(s, high);
    const bus = this.i2c[0];
    if (bus && (bus.sda === n || bus.scl === n)) this.host.wire?.(bus.sda === n, high);
    const w = this.pins[n]?.watch;
    if (w && w.edge & (high ? EDGE.RISING : EDGE.FALLING)) this.call(w.call, w.user, n, Number(high));
  }

  /** A library of a board works this pin without moving the wire. Undefined: it lets go. */
  force(id: string, high: boolean | undefined): void {
    this.pins.forEach((p, n) => {
      if (p.id !== id) return;
      const before = this.read(p);
      p.forced = high;
      const now = high ?? this.read(p);
      if (now !== before) this.edge(n, now);
    });
  }

  /** The same at moments that are still to come. */
  play(id: string, steps: readonly (readonly [at: number, high: boolean | undefined])[]): void {
    const n = this.pins.findIndex((p) => p.id === id && p.watch);
    if (n < 0) return;
    for (const [at, high] of steps) this.plays.push({ at, pin: n, high });
    this.wake();
  }

  // Time

  now = (): number => this.host.now();

  /** The next moment at which something is due. */
  private get next(): number {
    let at = this.plays[0]?.at ?? Infinity;
    for (const t of this.timers) at = Math.min(at, t.due);
    for (const u of this.uarts) at = Math.min(at, u.out, this.host.now() + u.ear.soon);
    return at;
  }

  wake(): void {
    if (this.host.pins) this.host.pins.alarm = this.machine ? this.next : Infinity;
  }

  /** Does everything whose moment has come. */
  ring(): void {
    const now = this.now() + 1e-12;
    // Something that is due again at once waits for its next turn, so that the circuit gets on.
    for (const t of [...this.timers]) {
      if (t.due > now) continue;
      t.due = t.every ? t.due + t.every : Infinity;
      if (t.due <= now) t.due = now + t.every;
      this.call(t.call, t.user);
    }
    while (this.plays.length && this.plays[0]!.at <= now) {
      const { pin, high } = this.plays.shift()!;
      this.force(this.pins[pin]!.id, high);
    }
    for (const u of this.uarts) {
      if (u.ear.soon <= 1e-12) for (const byte of u.ear.bytes().splice(0)) this.call(u.heard, u.user, byte);
      if (u.out > now) continue;
      u.out = Infinity;
      this.call(u.written, u.user);
    }
    this.wake();
  }

  startTimer(n: number, seconds: number, repeat: boolean): void {
    const t = this.timers[n];
    if (!t) return;
    // Again and again without a pause would be all that the chip does, and the circuit would hardly get on.
    const restless = repeat && !(seconds > 0);
    if (restless) this.note(`timer ${n}`, 'Bir zamanlayıcı 0 aralıkla tekrarlıyor. Burada mikrosaniyede bir çağrılır ve devreyi yavaşlatır. Aralığı büyüt. Bir pini beklemek için pin_watch(…) kullan.', 'A timer repeats with a time of 0. Here it is called once in a microsecond, and it slows the circuit down. Give it a longer time. To wait for a pin use pin_watch(…).');
    const every = restless ? RESTLESS : Math.max(QUICKEST, seconds);
    t.due = this.now() + every;
    t.every = repeat ? every : 0;
  }

  // SPI

  startSpi(s: SpiSeat, buffer: Ref, count: number): void {
    s.busy = { buffer, count, got: 0, bits: 0, byte: 0 };
    this.listen(s.sck);
    if (!(s.mode & 1)) this.answer(s);
  }

  stopSpi(s: SpiSeat): void {
    const { busy } = s;
    if (s.holds) this.letGo(s);
    if (!busy) return;
    this.endSpi(s);
    this.call(s.done, s.user, busy.buffer, busy.got);
  }

  private endSpi(s: SpiSeat): void {
    s.busy = undefined;
    this.listen(s.sck);
    if (!s.holds) this.show(s.miso);
  }
  /** The time of the last bit is over. */
  private letGo(s: SpiSeat): void {
    s.holds = false;
    this.listen(s.sck);
    if (!s.busy) this.show(s.miso);
  }

  /** A whole byte. Gives the one that goes back. */
  swap(s: SpiSeat, byte: number): number | undefined {
    const { busy } = s;
    if (!busy) return undefined;
    const back = Number(busy.buffer.at[busy.buffer.i + busy.got] ?? 0) & 255;
    this.take(s, byte);
    return back;
  }

  private take(s: SpiSeat, byte: number): void {
    const busy = s.busy!;
    if (busy.buffer.i + busy.got < busy.buffer.at.length) busy.buffer.at[busy.buffer.i + busy.got] = byte;
    if (++busy.got < busy.count) return;
    this.endSpi(s);
    this.call(s.done, s.user, busy.buffer, busy.got);
  }

  /** The clock moved by hand, as shiftOut does it. */
  private shift(s: SpiSeat, high: boolean): void {
    if (s.holds) this.letGo(s);
    const { busy } = s;
    if (!busy) return;
    const first = high !== !!(s.mode & 2);
    if (first === !(s.mode & 1)) {
      const p = this.pins[s.mosi];
      busy.byte = ((busy.byte << 1) | Number(p ? this.read(p) : true)) & 255;
      if (++busy.bits < 8) return;
      const { byte } = busy;
      busy.bits = busy.byte = 0;
      s.holds = true;
      this.take(s, byte);
    } else this.answer(s);
  }

  /** Puts the bit on the wire that goes back next. */
  private answer(s: SpiSeat): void {
    const p = this.pins[s.miso];
    if (!p || !s.busy || s.holds) return;
    const { buffer, got, bits } = s.busy;
    this.host.pins?.set(p.id, (Number(buffer.at[buffer.i + got] ?? 0) >> (7 - bits)) & 1 ? 'high' : 'low');
  }

  // Serial lines

  hear(id: string, bytes: string, baud: number, at: number): void {
    for (const u of this.uarts) {
      if (this.pins[u.rx]?.id !== id) continue;
      u.ear.hear(bytes, baud, at);
      if (u.ear.odd !== undefined) this.note(`baud ${baud}`, `Çip ${u.baud} baud ile dinliyor, karşı taraf ${baud} baud ile konuşuyor. İkisinin hızı aynı olmalı.`, `The chip listens with ${u.baud} baud, but the other side talks with ${baud} baud. Both need the same speed.`);
    }
    this.wake();
  }

  write(u: UartSeat, bytes: number[]): boolean {
    const p = this.pins[u.tx];
    if (u.out !== Infinity || !p) return false;
    const now = this.now();
    u.out = now + (10 * bytes.length) / u.baud;
    this.host.say(p.id, String.fromCharCode(...bytes), u.baud, now);
    return true;
  }

  addUart(u: Omit<UartSeat, 'ear' | 'out'>): number {
    this.uarts.push({ ...u, out: Infinity, ear: new Ear(u.baud, 4096, this.now) });
    return this.uarts.length - 1;
  }

  // Words

  /** What printf writes. A line is over at its end sign. */
  print(text: string): void {
    const parts = (this.line + text).split('\n');
    this.line = parts.pop()!.slice(-ROOM.letters);
    for (const p of parts) this.log(fromBytes(p.replace(/\r$/, '')));
    this.version++;
  }
  private log(text: string): void {
    this.lines.push({ at: this.host.now(), text: text.slice(0, ROOM.letters) });
    if (this.lines.length > ROOM.lines) this.lines.splice(0, this.lines.length - ROOM.lines);
  }
  get words(): readonly LogLine[] {
    return this.line ? [...this.lines, { at: this.host.now(), text: fromBytes(this.line) }] : this.lines;
  }

  /** Something the person should know, once for each start. */
  readonly notes = new Map<string, Text>();
  note(key: string, tr: string, en: string): void {
    if (this.said.has(key)) return;
    this.said.add(key);
    this.notes.set(key, { tr, en });
    this.version++;
  }

  /** Makes room for one more thing of a kind, or says that there are too many. */
  room(what: 'timers' | 'attributes' | 'buses', count: number): void {
    if (count >= ROOM[what]) this.machine!.stop(`Bir çipte bundan en çok ${ROOM[what]} tane olabilir.`, `A chip can have ${ROOM[what]} of these at most.`);
  }
  value = (name: string): number | string | undefined => this.host.value(name);
  get item(): Item {
    return this.host.item;
  }
}

const isOut = ({ mode }: ChipPinState): boolean => mode === MODE.OUTPUT || mode === MODE.OUTPUT_LOW || mode === MODE.OUTPUT_HIGH;

function stateOf(p: ChipPinState): OwnState {
  if (isOut(p)) return p.high ? 'high' : 'low';
  if (p.mode === MODE.INPUT_PULLUP) return 'up';
  if (p.mode === MODE.INPUT_PULLDOWN) return 'down';
  return p.mode === MODE.ANALOG && p.volts !== undefined ? 'volts' : 'open';
}

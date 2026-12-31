import type { Item } from '@coff/catalog';
import { isFlat, isPulse, resetsOf, type Bench, type PinHand } from '@coff/project';
import { wakeUp } from './avr.ts';
import { boardOf, type Board } from './board.ts';
import { compile, showVariable } from './compile.ts';
import { CORE, mode, watch, write } from './core.ts';
import type { Engine, Language, Program } from './engine.ts';
import { fromBytes, readable, toBytes } from './lex.ts';
import { HEADERS } from './libraries/index.ts';
import type { Library } from './library.ts';
import { FnRef, Machine, type Chip, type World } from './machine.ts';
import { second, SMALL_TASKS } from './tasks.ts';
import { Net } from './net.ts';
import { readPython } from './python/index.ts';
import { SketchError, type Problem } from './problem.ts';
import type { Talk } from './talk.ts';
import { Lines, Wiring, type Bus } from './wiring.ts';

/** Every header a program can use. */
export const LIBRARIES: Record<string, Library> = { '': CORE, ...HEADERS, 'Arduino.h': {}, 'avr/pgmspace.h': {}, 'math.h': {}, 'string.h': {}, 'stdio.h': {}, 'stdlib.h': {}, 'stdint.h': {}, 'stdbool.h': {}, 'limits.h': {}, 'float.h': {}, 'stddef.h': {}, 'inttypes.h': {}, 'avr/interrupt.h': {}, 'avr/io.h': {}, 'ctype.h': {}, 'esp_sleep.h': {}, 'esp_system.h': {}, 'driver/rtc_io.h': {}, 'freertos/FreeRTOS.h': {}, 'freertos/task.h': {}, 'freertos/queue.h': {}, 'freertos/semphr.h': {}, 'freertos/timers.h': {}, 'freertos/event_groups.h': {}, 'esp_task_wdt.h': {}, 'Arduino_FreeRTOS.h': SMALL_TASKS, 'task.h': {}, 'queue.h': {}, 'semphr.h': {}, 'timers.h': {}, 'event_groups.h': {}, 'soc/soc.h': {}, 'soc/rtc_cntl_reg.h': {} };

export type Built = { program: Program; problem?: undefined } | { program?: undefined; problem: Problem };

/** Reads a program for a board. */
export function build(source: string, item: Item, language: Language = 'arduino'): Built {
  const board = boardOf(item);
  if (!board) throw new Error(`${item.id} runs no sketches`);
  try {
    if (language === 'python') return { program: readPython(source, board.chip) };
    const { code, warnings, lines, variables } = compile(source, { sizes: board.sizes, family: board.chip.family, libraries: LIBRARIES, names: board.names, macros: board.macros, always: board.always, hints: board.hints });
    return {
      program: {
        language,
        source,
        warnings,
        lines,
        start: (world) => {
          const machine = new Machine(code, world, board.chip.kind);
          wakeUp(machine);
          // Programs for the Pico can have a second part for the other core.
          const [setup, loop] = ['setup1', 'loop1'].map((name) => code.functions.findIndex((f) => f.name === name && !f.params)).map((i) => (i < 0 ? undefined : new FnRef(i)));
          if (board.chip.family === 'rp2040' && (setup || loop)) second(machine, setup, loop);
          return machine;
        },
        values: (engine) => variables.map((v) => ({ name: v.name, value: engine instanceof Machine ? showVariable(engine, v) : '–' })),
      },
    };
  } catch (e) {
    if (e instanceof SketchError) return { problem: e.problem };
    throw e;
  }
}

/** Seconds that go by between two looks at the other boards. */
const SLICE = 1e-3;
/** Microseconds a program may be ahead of the circuit when it reads a pin. Where nothing moves in the circuit, there is nothing to miss. */
const AHEAD = 12;
const CALM = 1000;
/** Characters of the serial monitor that are kept. */
const ROOM = 60_000;

/** A board that works through its program. */
export class Controller implements World {
  readonly uid: string;
  readonly item: Item;
  readonly board: Board;
  readonly chip: Chip;
  readonly program: Program;
  machine: Engine;
  watching = false;
  inbox: number[] = [];
  /** What the program told its pins, for the drawing. */
  readonly hands = new Map<string, PinHand>();
  /** What came over the serial line, in bytes. */
  private bytes = '';
  /** Counts every byte that ever came, also those that are not kept any more. */
  received = 0;
  readonly notes = new Map<string, Problem>();
  readonly bus: Bus;
  readonly net: Net;
  talks: Talk[] = [];
  /** Pins that carry messages, with the name of the line, for example "I2C SDA". */
  readonly carries = new Map<number, string>();
  private readonly rig: Rig;
  /** Second of the circuit at which the program started. */
  private start = 0;
  /** Pins the program has read or set. */
  readonly used = new Set<number>();
  /** Pins at which the program feels for a finger, and those with a finger on them. */
  readonly touchPins = new Set<number>();
  readonly touching = new Set<number>();
  /** Lines in front of which the program stops. */
  stops: ReadonlySet<number> = new Set();
  private again = false;
  private why: [] | [key: string, tr: string, en: string] = [];
  private readonly last = new Map<number, 0 | 1>();
  calm = false;
  private seed = 1;

  constructor(rig: Rig, uid: string, item: Item, program: Program) {
    this.rig = rig;
    this.uid = uid;
    this.item = item;
    this.board = boardOf(item)!;
    this.chip = this.board.chip;
    this.program = program;
    this.net = rig.net;
    this.bus = new Lines(rig.wiring, uid, this.board, () => this.at, (key, tr, en) => this.note(key, tr, en), this.carries);
    this.machine = program.start(this);
    this.reset();
  }

  /** The program starts again, as with the button on the board. */
  reset(): void {
    for (const n of this.board.ids.keys()) if (this.hands.size) this.drive(n, undefined);
    this.hands.clear();
    this.last.clear();
    this.used.clear();
    this.notes.clear();
    this.inbox = [];
    this.talks = [];
    this.watching = this.again = false;
    this.leave();
    this.machine = this.program.start(this);
    this.machine.stops = this.stops;
    this.start = this.rig.bench.time;
    if (this.machine instanceof Machine)
      for (const n of this.chip.wakes ?? []) {
        mode(this.machine, n, 'out');
        write(this.machine, n, 1);
      }
  }

  /** Seconds since the start of the program. */
  get time(): number {
    return this.machine.time / 1e6;
  }

  get changes(): number {
    return this.rig.changes;
  }

  /** Second of the circuit up to which the program has run. */
  get at(): number {
    return this.start + this.time;
  }

  get problem(): Problem | undefined {
    return this.machine.problem;
  }

  stopAt(lines: ReadonlySet<number>): void {
    this.stops = this.machine.stops = lines;
  }

  /** The text in the serial monitor. */
  get text(): string {
    return fromBytes(this.bytes).replace(/\r+\n|\r/g, '\n');
  }

  /** What came over the serial line since the last time somebody asked. */
  news(): string {
    const fresh = Math.min(this.received - this.asked, this.bytes.length);
    this.asked = this.received;
    return fresh ? fromBytes(this.bytes.slice(-fresh)).replace(/\r+\n|\r/g, '\n') : '';
  }
  private asked = 0;

  clear(): void {
    this.bytes = '';
  }

  /** Something pulls its reset pin to ground. The program stops, and starts from the beginning when that is over. */
  held = false;
  hold(yes: boolean): void {
    if (yes === this.held) return;
    this.held = yes;
    this.reset();
  }

  /** A line the person sends over the serial line. */
  send(words: string): void {
    // 64 bytes fit into the board. What comes on top is lost.
    for (const c of toBytes(`${words}\n`)) if (this.inbox.length < (this.chip.kind === 'avr' ? 64 : 256)) this.inbox.push(c.charCodeAt(0));
  }

  run(until: number, work: number): void {
    this.machine.run((until - this.start) * 1e6, work);
    if (!this.again) return;
    this.reset();
    if (this.why.length) this.note(...this.why);
    this.why = [];
  }

  sync(time: number): void {
    const { bench } = this.rig;
    const more = this.start + time / 1e6 - bench.time;
    if (more > 1e-9) bench.run(more);
  }

  check(): void {
    if (this.machine instanceof Machine) watch(this.machine);
  }

  drive(pin: number, hand: PinHand | undefined): void {
    const ids = this.board.ids.get(pin);
    if (!ids) return;
    this.used.add(pin);
    const before = this.hands.get(ids[0]!);
    if (before === hand || (isPulse(before) && isPulse(hand) && before.duty === hand.duty && before.hertz === hand.hertz) || (isFlat(before) && isFlat(hand) && before.volts === hand.volts)) return;
    this.sync(this.machine?.time ?? 0);
    for (const id of ids) {
      if (hand === undefined) this.hands.delete(id);
      else this.hands.set(id, hand);
      this.rig.bench.drive(this.uid, id, hand);
    }
    this.rig.wiring.now = this.at;
    for (const id of ids) this.rig.wiring.tell(this.uid, id, hand);
    this.rig.changes++;
  }

  volts(pin: number): number | undefined {
    this.used.add(pin);
    const { bench } = this.rig;
    const ids = this.board.ids.get(pin);
    if (!ids || !this.board.ground) return undefined;
    if (this.start + this.machine.time / 1e6 - bench.time > (bench.still ? CALM : AHEAD) * 1e-6) this.sync(this.machine.time);
    for (const id of ids) {
      const v = bench.probe(this.uid, id, this.board.ground);
      if (v !== undefined) return v;
    }
    const button = this.board.buttons.find((b) => ids.includes(b.pin));
    if (button && ids.some((id) => bench.pressed(this.uid, id))) return button.high ? this.chip.volts : 0;
    const hand = this.hands.get(ids[0]!);
    if (hand === undefined) return !button?.pulled ? undefined : button.high ? 0 : this.chip.volts;
    if (isFlat(hand)) return hand.volts;
    if (isPulse(hand)) return (this.at * hand.hertz) % 1 < hand.duty ? this.chip.volts : 0;
    return hand === 'high' || hand === 'up' ? this.chip.volts : 0;
  }

  reference(): number | undefined {
    const { ground } = this.board;
    return ground && this.item.pins.some((p) => p.id === 'AREF') ? this.rig.bench.probe(this.uid, 'AREF', ground) : undefined;
  }

  level(pin: number): 0 | 1 {
    const v = this.volts(pin);
    let now: 0 | 1;
    // Nothing holds the pin: it follows the hum of the mains, and what it reads means nothing.
    if (v === undefined) now = Math.sin(this.machine.time * 3.14159e-4 + pin) + 0.8 * (this.chance() - 0.5) > 0 ? 1 : 0;
    else now = v >= this.board.high ? 1 : v <= this.board.low ? 0 : (this.last.get(pin) ?? (v > (this.board.high + this.board.low) / 2 ? 1 : 0));
    this.last.set(pin, now);
    this.calm = v !== undefined && this.rig.bench.still && !isPulse(this.hands.get(this.board.ids.get(pin)![0]!));
    return now;
  }

  print(bytes: string): void {
    this.bytes += bytes;
    this.received += bytes.length;
    if (this.bytes.length > ROOM * 1.2) this.bytes = this.bytes.slice(-ROOM);
  }

  chance(): number {
    // The same start gives the same course, so that a strange moment can be seen again.
    this.seed = (this.seed * 48271) % 2147483647;
    return this.seed / 2147483647;
  }

  touched(pin: number): boolean {
    this.touchPins.add(pin);
    this.used.add(pin);
    return this.touching.has(pin);
  }

  /** Nothing that its program opened is there any more. */
  leave(): void {
    this.rig.wiring.deafen(this.uid);
    this.net.forget(this);
  }

  restart(...why: [] | [key: string, tr: string, en: string]): void {
    this.again = true;
    this.why = why;
    this.machine.rest();
  }

  note(key: string, tr: string, en: string): void {
    if (!this.notes.has(key)) this.notes.set(key, { ...this.machine.spot(), text: { tr: readable(tr), en: readable(en) } });
  }
}

/** A circuit together with the programs on its boards. */
export class Rig {
  bench: Bench;
  controllers: Controller[] = [];
  /** Counts what programs did to their pins. */
  changes = 0;
  /** The parts that understand messages. */
  readonly wiring: Wiring;
  readonly net = new Net();
  private off = false;

  constructor(bench: Bench, programs: ReadonlyMap<string, Program> = new Map()) {
    this.bench = bench;
    this.wiring = new Wiring(bench, () => this.controllers);
    this.net.opening = (name, host) => this.controllers.some((c) => c.uid !== host.uid && /softAP|AP_IF|beginAP|autoConnect/.test(c.program.source) && c.program.source.includes(name));
    for (const [uid, program] of programs) this.load(uid, program);
  }

  /** Puts a program on a board, which starts it. Without one the person sets the pins. */
  load(uid: string, program: Program | undefined): void {
    this.controllers.find((c) => c.uid === uid)?.leave();
    this.controllers = this.controllers.filter((c) => c.uid !== uid);
    this.bench.release(uid);
    const placed = this.bench.project.items.find((p) => p.uid === uid);
    const item = placed && this.bench.items.get(placed.item);
    if (item && program) this.controllers.push(new Controller(this, uid, item, program));
    this.look();
  }

  /** The reset pin of each board, if it has a wire. One is enough: they are all the same line. */
  private resets: { c: Controller; pin: string | undefined }[] = [];
  private look(): void {
    this.resets = this.controllers.map((c) => ({ c, pin: c.board.ground && resetsOf(c.item).find((id) => this.bench.wired(c.uid, id)) }));
  }

  /** The circuit was changed while everything goes on. */
  move(bench: Bench): void {
    this.bench = bench;
    this.wiring.move(bench);
    const here = new Set(bench.project.items.map((p) => p.uid));
    for (const c of this.controllers) if (!here.has(c.uid)) c.leave();
    this.controllers = this.controllers.filter((c) => here.has(c.uid));
    this.look();
  }

  /** Everything on the desk that a phone can talk to right now. */
  get talks(): { uid: string; talk: Talk }[] {
    const parts = [...this.wiring.all()].flatMap(({ device, on }) => (on && device.phone ? [{ uid: device.site.uid, talk: device.phone }] : []));
    return [...parts, ...this.controllers.flatMap((c) => (c.problem ? [] : c.talks.map((talk) => ({ uid: c.uid, talk }))))];
  }

  /** At least one program still runs. */
  get busy(): boolean {
    return !this.off && this.controllers.some((c) => !c.problem);
  }

  /** The board whose program stands still in front of a line. Time stands still with it. */
  get halted(): Controller | undefined {
    return this.controllers.find((c) => c.machine.halted);
  }

  /** Lets time go on. Stops early after `work` milliseconds of computing. Returns the seconds that passed. */
  run(seconds: number, work = Infinity): number {
    const { bench, controllers } = this;
    this.wiring.tend();
    if (!controllers.length) return bench.run(seconds, work);
    const begin = bench.time;
    const end = begin + seconds;
    const stop = work === Infinity ? Infinity : performance.now() + work;
    if (this.off && !bench.short && !bench.lost) {
      // The power is back: every program starts from the beginning.
      this.off = false;
      for (const c of controllers) c.reset();
    }
    while (bench.time < end - 1e-10 && !bench.short && !bench.lost && !this.halted) {
      const left = stop - performance.now();
      if (left <= 0) break;
      let to = Math.min(end, bench.time + SLICE);
      for (const { c, pin } of this.resets) {
        const volts = pin === undefined ? undefined : bench.probe(c.uid, pin, c.board.ground!);
        c.hold(bench.pressed(c.uid, 'RESET') || (volts !== undefined && volts < 0.3 * c.chip.volts));
      }
      for (const c of controllers) {
        if (c.problem || c.held) continue;
        c.run(to, left);
        to = Math.max(bench.time, Math.min(to, c.at));
      }
      if (to > bench.time) bench.run(to - bench.time, Math.max(1, stop - performance.now()));
      this.wiring.tend();
    }
    if (bench.short) this.off = true;
    return bench.time - begin;
  }
}

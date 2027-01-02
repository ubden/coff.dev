import type { Item } from '@coff/catalog';
import { isFlat, isPulse, resetsOf, type Bench, type ChipState, type PinHand } from '@coff/project';
import { wakeUp } from './avr.ts';
import type { Beside } from './beside.ts';
import { boardOf, stampOf, type Board } from './board.ts';
import { readAssembly, readCompiled, strayAssembly } from './chip/program.ts';
import { compile, showVariable } from './compile.ts';
import { CORE, mode, watch, write } from './core.ts';
import type { Tape } from './devices/device.ts';
import { isStrip } from './devices/lights.ts';
import { stockBoard } from './devices/store-kept.ts';
import type { Engine, GoesOn, Language, Program } from './engine.ts';
import { placed } from './files.ts';
import { fromBytes, readable, toBytes } from './lex.ts';
import { HEADERS } from './libraries/index.ts';
import { photoOf } from './libraries/camera.ts';
import type { Library } from './library.ts';
import { FnRef, Machine, type Chip, type World } from './machine.ts';
import { second, SMALL_TASKS } from './tasks.ts';
import { Net } from './net.ts';
import { appSetting, isApp } from './idf/app.ts';
import { IDF, WITH_ARDUINO } from './idf/index.ts';
import { startApp } from './idf/watchdog.ts';
import { placeRouters, tendRouters } from './net-desk.ts';
import { settle, setUp } from './options.ts';
import { readPython, speaksPython } from './python/index.ts';
import { SketchError, type Problem } from './problem.ts';
import type { Talk } from './talk.ts';
import { SORTING } from './sorting.ts';
import { PLAIN, through } from './uart.ts';
import type { More } from './units.ts';
import { UsbHost } from './usb-host.ts';
import type { Picture } from './view.ts';
import { Lines, Wiring, type Bus } from './wiring.ts';

/** Every header a program can use. */
export const LIBRARIES: Record<string, Library> = { '': CORE, ...HEADERS, 'Arduino.h': {}, 'avr/pgmspace.h': {}, 'math.h': {}, 'string.h': {}, 'stdio.h': {}, 'stdlib.h': SORTING, 'stdint.h': {}, 'stdbool.h': {}, 'limits.h': {}, 'float.h': {}, 'stddef.h': {}, 'inttypes.h': {}, 'stdarg.h': {}, 'avr/interrupt.h': {}, 'avr/io.h': {}, 'ctype.h': {}, 'esp_sleep.h': {}, 'esp32-hal-psram.h': {}, 'driver/rtc_io.h': {}, 'freertos/FreeRTOS.h': {}, 'freertos/task.h': {}, 'freertos/queue.h': {}, 'freertos/semphr.h': {}, 'freertos/timers.h': {}, 'freertos/event_groups.h': {}, 'esp_task_wdt.h': {}, 'Arduino_FreeRTOS.h': SMALL_TASKS, 'task.h': {}, 'queue.h': {}, 'semphr.h': {}, 'timers.h': {}, 'event_groups.h': {}, ...IDF };

export type Built = { program: Program; problem?: undefined } | { program?: undefined; problem: Problem };

/** Reads a program for a board. `more`: its other files, and the libraries of the project. */
export function build(source: string, item: Item, language: Language = 'arduino', more: More = {}): Built {
  if (!boardOf(item, language)) throw new Error(`${item.id} runs no sketches`);
  if (language === 'python' && !speaksPython(item))
    return { problem: { line: 1, col: 1, length: 1, text: { tr: `${item.name} MicroPython çalıştırmaz. Programı Arduino diliyle yaz ya da ESP32 veya Raspberry Pi Pico gibi MicroPython çalıştıran bir kart seç.`, en: `${item.name} does not run MicroPython. Write the program in the Arduino language, or take a board that runs MicroPython, such as an ESP32 or a Raspberry Pi Pico.` } } };
  try {
    const board = setUp(item, language, more, language === 'arduino' && isApp(source, more) ? 'python' : language)!;
    if (language === 'python' || board.chip.family === 'linux') return { program: readPython(source, board.chip, more) };
    if (language === 'assembly') return { program: readAssembly(source, item, board, more) };
    if (language === 'compiled') return { program: readCompiled(source, item, board) };
    const app = language === 'arduino' && board.chip.family === 'esp32' && isApp(source, more) ? appSetting(source, more, board) : undefined;
    const macros = { ...(app?.setting.macros ?? board.macros), ...(more.now !== undefined && stampOf(new Date(more.now * 1000), 'UTC')) };
    const { code, warnings, lines, variables, files } = compile(source, { sizes: board.sizes, family: board.chip.family, libraries: LIBRARIES, names: board.names, always: board.chip.family === 'esp32' ? [...board.always, { homes: WITH_ARDUINO }] : board.always, hints: board.hints, ...app?.setting, macros }, more);
    return {
      program: {
        language,
        source,
        warnings: [...warnings, ...strayAssembly(more)],
        lines,
        files,
        board,
        start: (world) => {
          const machine = new Machine(code, world, board.chip.kind);
          if (app) startApp(machine, app.app);
          settle(machine);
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
/** The same when one of several boards has something that works next to its program, such as the PIO of a Pico. */
const THIN = 2e-5;
/** Microseconds a program may be ahead of the circuit when it reads a pin. Where nothing moves in the circuit, there is nothing to miss. */
const AHEAD = 12;
const CALM = 1000;
/** The dice of a board. */
const TOP = 2147483647;
const next = (seed: number): number => (seed * 48271) % TOP;
/** Characters of the serial monitor that are kept. */
const ROOM = 60_000;

/** A pin that is really held at 1 or 0. */
const strong = (hand: PinHand | undefined): boolean => hand === 'high' || hand === 'low';

/** A board that works through its program. */
export class Controller implements World {
  readonly uid: string;
  readonly item: Item;
  readonly board: Board;
  readonly chip: Chip;
  readonly program: Program;
  machine: Engine;
  watching = false;
  beside: Beside | undefined;
  inbox: number[] = [];
  /** The computer it writes to as a keyboard or whose pointer it moves. Undefined until a program does that. */
  computer: UsbHost | undefined;
  /** What the program told its pins, for the drawing. */
  readonly hands = new Map<string, PinHand>();
  /** What came over the serial line, in bytes. */
  private bytes = '';
  /** Counts every byte that ever came, also those that are not kept any more. */
  received = 0;
  readonly notes = new Map<string, Problem>();
  readonly bus: Bus;
  readonly net: Net;
  nap: World['nap'];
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
  /** Of the hum on loose pins. How often they are looked at must not change the numbers that a program draws. */
  private hum = 1;

  constructor(rig: Rig, uid: string, item: Item, program: Program) {
    this.rig = rig;
    this.uid = uid;
    this.item = item;
    this.board = program.board ?? boardOf(item, program.language)!;
    // Two boards with the same program must not throw the same dice.
    this.seed += 7_368_787 * (rig.made++ % 290);
    this.chip = this.board.chip;
    this.program = program;
    this.net = rig.net;
    this.bus = new Lines(rig.wiring, uid, this.board, () => this.at, (key, tr, en) => this.note(key, tr, en), this.carries);
    this.machine = program.start(this);
    this.reset();
  }

  host(): UsbHost {
    return (this.computer ??= new UsbHost());
  }

  starts = 0;
  /** The program starts again, as with the button on the board. */
  reset(): void {
    for (const n of this.board.ids.keys()) if (this.hands.size) this.drive(n, undefined);
    this.hands.clear();
    this.last.clear();
    this.used.clear();
    this.notes.clear();
    this.inbox = [];
    this.talks = [];
    // The page stays, but a board that went away holds no key down any more.
    this.computer?.gone();
    this.watching = this.again = false;
    this.nap = this.beside = undefined;
    this.leave();
    this.starts++;
    this.machine = this.program.start(this);
    this.machine.stops = this.stops;
    this.start = this.rig.bench.time;
    // What its own pins switch is off until the program says so.
    for (const p of this.item.pins) if (p.switched && !this.hands.has(p.switched.by)) this.rig.bench.drive(this.uid, p.switched.by, undefined);
    if (this.machine instanceof Machine)
      for (const n of this.chip.wakes ?? []) {
        mode(this.machine, n, 'out');
        write(this.machine, n, 1);
      }
    // Its pins start with these resistors: "Pull" in the table of alternative functions, BCM2835 ARM Peripherals.
    if (this.chip.family === 'linux') {
      for (const n of this.chip.pins.keys()) this.drive(n, n < 9 ? 'up' : 'down');
      this.used.clear();
    }
  }

  /** It has not begun yet, and the supply of the board needed a moment to rise. */
  waits(): void {
    if (!this.machine.time) this.start = this.rig.bench.time;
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
    const { problem } = this.machine;
    return problem && placed(problem, this.program.files);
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

  /** The person halted it in the middle of its program. Its pins stay as they are, and its clock stands still while the circuit goes on. */
  paused = false;
  private pause(yes: boolean): void {
    this.paused = yes;
    // It goes on from where it was, and not with all that it missed.
    if (yes) this.start = Math.max(this.start, this.rig.bench.time - this.time);
  }
  /** What the person does with this board, and what lies on its reset pin. */
  obey(reset: string | undefined): void {
    const { bench } = this.rig;
    const { stopped, paused } = bench.hand(this.uid) ?? {};
    const volts = reset === undefined ? undefined : bench.probe(this.uid, reset, this.board.ground!);
    this.hold(!!stopped || bench.pressed(this.uid, 'RESET') || (volts !== undefined && volts < 0.3 * this.chip.volts));
    this.pause(!!paused && !this.held);
  }
  /** It takes no step now. */
  get rests(): boolean {
    return this.held || this.paused || !!this.problem;
  }

  /** A line the person sends over the serial line. */
  send(words: string, end = '\n'): void {
    const { problem } = this;
    if (problem && this.machine.wake?.()) {
      // What went wrong stays in the list, and the time in which the board did nothing does not count.
      this.notes.set('ended', problem);
      this.start = Math.max(this.start, this.rig.bench.time - this.time);
    }
    // 64 bytes fit into the board. What comes on top is lost.
    for (const c of this.across(toBytes(`${words}${end}`), this.window, this.rate)) if (this.inbox.length < (this.chip.kind === 'avr' ? 64 : 256)) this.inbox.push(c.charCodeAt(0));
  }

  /** A line that the person sends over another serial line than the one to the computer, see `Sent.into`. `pin`: the one on which the program sends. */
  sendOver(pin: string, words: string, end = '\n'): void {
    this.bus.type?.(pin, toBytes(`${words}${end}`));
  }

  /** What the key Tab adds to a line that somebody types at the prompt of MicroPython. Undefined: nobody waits for one. */
  goesOn(line: string): GoesOn | undefined {
    return this.machine.goesOn?.(line);
  }

  run(until: number, work: number): void {
    this.rig.wiring.running.add(this.uid);
    this.machine.run((until - this.start) * 1e6, work);
    this.rig.wiring.running.delete(this.uid);
    if (!this.again) return;
    this.reset();
    if (this.why.length) this.note(...this.why);
    this.why = [];
  }

  sync(time: number): void {
    // What works next to the program is late, so it comes first.
    this.beside?.run(time);
    this.own(time);
  }
  /** Second at which something next to the program wants to do something. */
  get besides(): number {
    return this.beside && !this.held && !this.paused ? this.start + this.beside.next / 1e6 : Infinity;
  }
  /** That goes on while the program sleeps, and also after it has ended. */
  aside(until: number, turn = false): void {
    this.beside?.run((until - this.start) * 1e6, turn);
  }
  together(time: number): boolean {
    return this.rig.together(this.start + time / 1e6);
  }
  /** The circuit alone comes up to this moment. */
  private own(time: number): void {
    const { bench } = this.rig;
    if (this.late.size) {
      for (const id of this.late) bench.drive(this.uid, id, this.hands.get(id));
      this.late.clear();
    }
    const to = this.start + time / 1e6;
    if (to - bench.time < 1e-9) return;
    // Nobody can change a pin in the past, so the other boards come up to this moment first. With work beside a program the steps are thin anyway.
    if (this.rig.controllers.length > 1 && !this.rig.controllers.some((c) => c.beside)) this.rig.wiring.even(this.uid, to);
    if (to - bench.time > 1e-9) bench.run(to - bench.time);
  }

  /** Pins that only lead to lights which take their bits one by one. The circuit does not have to work out each of these. */
  private quick(id: string): boolean {
    const { bench, wiring } = this.rig;
    if (bench.recording) return false;
    if (this.quickAt !== bench.version) (this.quicks.clear(), (this.quickAt = bench.version));
    let yes = this.quicks.get(id);
    if (yes === undefined) {
      const ends = bench.reach(this.uid, id);
      this.quicks.set(id, (yes = ends.length > 0 && ends.every(([uid, pin]) => isStrip(wiring.device(uid), pin) || bench.project.items.some((p) => p.uid === uid && bench.items.get(p.item)?.category === 'passive'))));
    }
    return yes;
  }
  private quickAt = -1;
  private readonly quicks = new Map<string, boolean>();
  /** Such pins, as long as the circuit has not heard of their last change. */
  private readonly late = new Set<string>();

  quiet(time: number): number {
    this.sync(time);
    return (this.rig.bench.quiet - this.start) * 1e6;
  }
  get changed(): number {
    return this.rig.bench.changed;
  }
  get circuit(): number {
    return (this.rig.bench.time - this.start) * 1e6;
  }

  check(): void {
    if (this.machine instanceof Machine) watch(this.machine);
  }

  drive(pin: number, hand: PinHand | undefined, time = this.machine?.time ?? 0): void {
    const ids = this.board.ids.get(pin);
    if (!ids) return;
    this.used.add(pin);
    const before = this.hands.get(ids[0]!);
    if (before === hand || (isPulse(before) && isPulse(hand) && before.duty === hand.duty && before.hertz === hand.hertz) || (isFlat(before) && isFlat(hand) && before.volts === hand.volts)) return;
    const quick = this.beside?.busy === true && strong(before) && strong(hand) && ids.length === 1 && this.quick(ids[0]!);
    if (!quick) this.sync(time);
    for (const id of ids) {
      if (hand === undefined) this.hands.delete(id);
      else this.hands.set(id, hand);
      if (quick) this.late.add(id);
      else this.rig.bench.drive(this.uid, id, hand);
    }
    this.rig.wiring.now = this.start + time / 1e6;
    for (const id of ids) this.rig.wiring.tell(this.uid, id, hand);
    this.rig.changes++;
  }

  /** No other board can change the pin in between. */
  private alone = (ids: readonly string[]): boolean => this.rig.controllers.length < 2 || !ids.some((id) => this.rig.bench.shared(this.uid, id));

  volts(pin: number): number | undefined {
    this.used.add(pin);
    const { bench } = this.rig;
    const ids = this.board.ids.get(pin);
    if (!ids || !this.board.ground) return undefined;
    if (this.beside ? !this.beside.busy : this.start + this.machine.time / 1e6 - bench.time > (bench.still && this.alone(ids) ? CALM : AHEAD) * 1e-6) this.sync(this.machine.time);
    const held = this.rig.wiring.holds(this.uid, ids);
    if (held === 'low' || held === 'high') return held === 'low' ? 0 : this.chip.volts;
    if (isFlat(held)) return held.volts;
    for (const id of ids) {
      const v = bench.probe(this.uid, id, this.board.ground);
      if (v !== undefined) return v;
    }
    const button = this.board.buttons.find((b) => ids.includes(b.pin));
    if (button && ids.some((id) => bench.pressed(this.uid, id))) return button.high ? this.chip.volts : 0;
    const hand = this.hands.get(ids[0]!);
    // A finger brings the pad to ground, where the other hand is. Against the strong resistor in the chip it is too weak.
    const pad = hand === undefined ? this.board.pads.find((p) => ids.includes(p.pin)) : undefined;
    if (pad && (pad.pulled || bench.feels(this.uid, pad.pin))) return bench.feels(this.uid, pad.pin) ? 0 : this.chip.volts;
    if (hand === undefined) return held === 'up' ? this.chip.volts : !button?.pulled ? undefined : button.high ? 0 : this.chip.volts;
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
    if (v === undefined) now = Math.sin(this.machine.time * 3.14159e-4 + pin) + 0.8 * ((this.hum = next(this.hum)) / TOP - 0.5) > 0 ? 1 : 0;
    else now = v >= this.board.high ? 1 : v <= this.board.low ? 0 : (this.last.get(pin) ?? (v > (this.board.high + this.board.low) / 2 ? 1 : 0));
    this.last.set(pin, now);
    const ids = this.board.ids.get(pin)!;
    this.calm = v !== undefined && this.rig.bench.still && this.alone(ids) && !isPulse(this.hands.get(ids[0]!));
    return now;
  }

  /** Bits in a second on the line to the computer, where the program sets them, and those that a person chose for the window. */
  rate: number | undefined;
  window: number | undefined;
  /** What arrives when both sides do not have the same speed. */
  private across(bytes: string, from: number | undefined, to: number | undefined): string {
    return from && to && from !== to ? through(bytes, from, PLAIN, to, PLAIN) : bytes;
  }

  print(bytes: string, baud?: number): void {
    this.rate = baud;
    bytes = this.across(bytes, baud, this.window);
    this.bytes += bytes;
    this.received += bytes.length;
    if (this.bytes.length > ROOM * 1.2) this.bytes = this.bytes.slice(-ROOM);
  }

  chance(): number {
    // The same start gives the same course, so that a strange moment can be seen again.
    return (this.seed = next(this.seed)) / TOP;
  }

  touched(pin: number): boolean {
    this.touchPins.add(pin);
    this.used.add(pin);
    return this.touching.has(pin) || !!this.board.ids.get(pin)?.some((id) => this.rig.bench.feels(this.uid, id));
  }

  sees = (): number => this.rig.bench.sense(this.uid, 'view');
  private before: { picture: Picture; view: number } | undefined;
  /** Holds a picture before the camera, until a button picks something else. */
  show(picture: Picture | undefined): void {
    this.before = picture && { picture, view: this.sees() };
  }
  shown = (): Picture | undefined => {
    if (this.before?.view !== this.sees()) this.before = undefined;
    return this.before?.picture;
  };

  /** The last picture its program took. */
  get photo(): Picture | undefined {
    return this.machine instanceof Machine ? photoOf(this.machine) : undefined;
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
    if (!this.notes.has(key)) this.notes.set(key, { ...placed(this.machine.spot(), this.program.files), text: { tr: readable(tr), en: readable(en) } });
  }
  unsay(key: string): void {
    this.notes.delete(key);
  }
}

/** A circuit together with the programs on its boards. */
export class Rig {
  bench: Bench;
  controllers: Controller[] = [];
  /** So many programs have been put on a micro:bit here. */
  made = 0;
  /** Counts what programs did to their pins. */
  changes = 0;
  /** The parts that understand messages. */
  readonly wiring: Wiring;
  readonly net = new Net();
  private off = false;

  /** `clock`: seconds since 1970, where it is not the time of the computer. */
  constructor(bench: Bench, programs: ReadonlyMap<string, Program> = new Map(), clock?: () => number) {
    this.bench = bench;
    // With a clock of its own everything is the same on every computer, wherever that stands.
    if (clock) Object.assign(this.net, { clock, ahead: () => 0 });
    this.wiring = new Wiring(bench, () => this.controllers, () => this.net.clock());
    this.net.opening = (name, host) => this.controllers.some((c) => c.uid !== host.uid && /softAP|AP_IF|beginAP|autoConnect|WIFI_IF_AP/.test(c.program.source) && c.program.source.includes(name));
    placeRouters(this.net, bench);
    for (const [uid, program] of programs) this.load(uid, program);
  }

  /** What the chip of this board does now. */
  doing = (uid: string): ChipState => {
    const c = this.controllers.find((one) => one.uid === uid);
    if (!c) return 'run';
    if (c.nap) return c.nap;
    return this.net.isOn(c) ? 'wifi' : this.net.air.of(c) ? 'bluetooth' : 'run';
  };

  /** Boards that have got what the project kept for them. */
  readonly stocked = new Set<string>();

  /** Puts a program on a board, which starts it. Without one the person sets the pins. */
  load(uid: string, program: Program | undefined): void {
    this.controllers.find((c) => c.uid === uid)?.leave();
    this.controllers = this.controllers.filter((c) => c.uid !== uid);
    this.bench.release(uid);
    const placed = this.bench.project.items.find((p) => p.uid === uid);
    const item = placed && this.bench.items.get(placed.item);
    if (item && program) {
      if (placed.keeps && !this.stocked.has(uid)) stockBoard({ net: this.net, uid, chip: (program.board ?? boardOf(item, program.language)!).chip }, placed.kept);
      this.stocked.add(uid);
      this.controllers.push(new Controller(this, uid, item, program));
    }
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
    placeRouters(this.net, bench);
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

  /** What amplifiers with samples played since the last time, for every part that hangs on them. */
  get music(): Map<string, Tape[]> {
    const heard = new Map<string, Tape[]>();
    for (const { device, on } of this.wiring.all()) {
      const played = on ? device.tapes?.() : undefined;
      if (played) for (const leg of played.legs) for (const [uid] of this.wiring.ends(device, leg)) if (uid !== device.site.uid) heard.set(uid, played.pieces);
    }
    return heard;
  }

  /** At least one program still runs. */
  get busy(): boolean {
    return !this.off && this.controllers.some((c) => !c.rests);
  }

  /** The board whose program stands still in front of a line. Time stands still with it. */
  get halted(): Controller | undefined {
    return this.controllers.find((c) => c.machine.halted);
  }

  /** Lets time go on. Stops early after `work` milliseconds of computing. Returns the seconds that passed. */
  run(seconds: number, work = Infinity): number {
    const { bench, controllers } = this;
    this.wiring.tend();
    // Chips that a person wrote send their messages between two slices.
    if (!controllers.length && this.wiring.chips().next().done) return bench.run(seconds, work);
    const begin = bench.time;
    const end = begin + seconds;
    const stop = work === Infinity ? Infinity : performance.now() + work;
    if (this.off && !bench.short && !bench.lost) {
      // The power is back: every program starts from the beginning.
      this.off = this.stands = false;
      for (const c of controllers) c.reset();
    }
    if (!this.stands) this.rise();
    while (bench.time < end - 1e-10 && !bench.short && !bench.lost && !this.halted) {
      const left = stop - performance.now();
      if (left <= 0) break;
      let to = Math.min(end, bench.time + (controllers.length > 1 && controllers.some((c) => c.beside) ? THIN : SLICE));
      for (const { c, pin } of this.resets) c.obey(pin);
      for (const c of this.wiring.inTurn(controllers)) {
        if (c.rests) continue;
        c.run(to, left);
        to = Math.max(bench.time, Math.min(to, c.at));
      }
      this.aside(to);
      if (to > bench.time) bench.run(to - bench.time, Math.max(1, stop - performance.now()));
      this.wiring.tend();
      for (const c of controllers) c.computer?.tend(c.time);
      this.net.air.phone.tend(bench.time);
      tendRouters(this.net, bench);
    }
    if (bench.short) this.off = true;
    return bench.time - begin;
  }

  /** The supply of every board stands. */
  private stands = false;
  /** A board begins its program only when its supply stands: a large capacitor on the line takes a moment to fill. */
  private rise(): void {
    const { bench } = this;
    this.stands = true;
    const lines = this.controllers.flatMap((c) => c.item.pins.flatMap((p) => (p.kind === 'rail' && p.volts !== undefined && c.board.ground && bench.wired(c.uid, p.id) ? [{ uid: c.uid, pin: p.id, ground: c.board.ground, volts: p.volts }] : [])));
    for (let i = 0; i < 20 && lines.some((l) => (bench.probe(l.uid, l.pin, l.ground) ?? l.volts) < 0.98 * l.volts); i++) {
      bench.run(1e-3);
      for (const c of this.controllers) c.waits();
    }
  }

  /** Two boards may talk over wires with what works next to their programs, so neither of them runs ahead. */
  together(to: number): boolean {
    if (this.turns || !this.several) return false;
    this.turns = true;
    this.aside(to);
    this.turns = false;
    return true;
  }
  private turns = false;
  private get several(): boolean {
    return this.controllers.filter((c) => c.beside).length > 1;
  }
  /** What works next to the programs does so up to this second, in the right order across all boards. */
  private aside(to: number): void {
    const { several } = this;
    for (;;) {
      let first: Controller | undefined;
      let [at, second] = [to, to];
      for (const c of this.controllers) {
        const next = c.beside ? c.besides : Infinity;
        if (next < at) [first, second, at] = [c, at, next];
        else if (next < second) second = next;
      }
      if (!first) return;
      first.aside(Math.max(second, at + 1e-10), several);
    }
  }
}

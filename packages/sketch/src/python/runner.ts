import type { Engine, GoesOn } from '../engine.ts';
import { FILE, lineIn } from '../files.ts';
import { toBytes } from '../lex.ts';
import type { World } from '../machine.ts';
import { SketchError, type Problem, type Spot } from '../problem.ts';
import { COSTS, Op, type Code } from './code.ts';
import { compileProgram } from './compile.ts';
import { absolute, Disk, diskOf, isInside } from './disk.ts';
import { explain } from './explain.ts';
import type { Files } from './files.ts';
import { andThen as then, call, Call, got, Later, Resume, Wait, type Steps } from './later.ts';
import { measure, reach, textsOf } from './memory.ts';
import { lacks } from './microbit/core.ts';
import { func, libraries, ordered, type Library } from './native.ts';
import { goesOn } from './prompt-words.ts';
import { binary, compare, contains, delItem, getItem, setItem, truth, unary, wide } from './operate.ts';
import { parse } from './parse.ts';
import { caller, format, repr, str, writing } from './show.ts';
import * as V from './value.ts';
import { Bound, Cell, Class, Dict, DONE, era, Exc, Float, Fn, Instance, Iter, ListIter, Module, Native, raise, Raised, Range, RangeIter, Tuple, typeOf, type Named, type Value } from './value.ts';

/** A function at work: where it stands, its variables, and behind them the values it is working with. */
export class Frame {
  readonly fn: Fn;
  readonly code: Code;
  readonly regs: Value[];
  pc = 0;
  /** Where the next value goes. */
  sp: number;
  /** The generator this belongs to. */
  gen: Gen | undefined;
  /** What is done with the result before the caller gets it. */
  then: ((v: Value) => Value) | undefined;
  /** What the body of a class has made so far, and the class as soon as it is there. */
  names: Map<string, Value> | undefined;
  home: { cls?: Class } | undefined;
  /** It has made an object that wants to know when nobody holds it any more. */
  made = false;
  /** Bytes of the stack a call takes: about 200, and four for every variable. */
  readonly bytes: number;
  constructor(fn: Fn) {
    const { code } = fn;
    this.fn = fn;
    this.code = code;
    this.sp = code.slots;
    this.bytes = 200 + 4 * code.slots;
    // With some room for the values it works with. Filled, because the computer is slow with arrays that change their kind.
    const regs: Value[] = [];
    for (let i = code.slots + 6; i > 0; i--) regs.push(undefined);
    this.regs = regs;
    this.gen = undefined;
    this.then = undefined;
    this.names = undefined;
    this.home = undefined;
  }
  /** Where it is. The number points behind the instruction that it works on. */
  get spot(): Spot {
    return this.code.spots[Math.max(0, this.pc / 2 - 1)] ?? { line: 1, col: 1, length: 1 };
  }
}

/** A function written in TypeScript that has not finished. */
class Task {
  readonly bytes = 120;
  readonly steps: Steps;
  /** What a thread begins with, which nobody sees in `steps`. */
  readonly with: readonly Value[] | undefined;
  constructor(steps: Steps, begin?: readonly Value[]) {
    this.steps = steps;
    this.with = begin;
  }
}

/** Below it everything waits until an interrupt is over. */
class Aside {
  readonly wait: Pause | undefined;
  readonly result: Value;
  constructor(wait: Pause | undefined, result: Value) {
    this.wait = wait;
    this.result = result;
  }
}

/** Below it stands TypeScript that needs a result at once. */
class Floor {
  value: Value = null;
}

/** One line of work of the program. A second one comes from `_thread`. */
interface Strand {
  readonly id: number;
  frames: (Frame | Task | Aside | Floor)[];
  wait: Pause | undefined;
  stack: number;
  result: Value;
}

interface Pause {
  until: number;
  test?: (() => Value | undefined) | undefined;
  each: number;
  result: Value;
}

/** What a function with `yield` or `async` gives. */
export class Gen {
  readonly cls = V.GENERATOR;
  readonly name: string;
  /** Not there any more when it is over. */
  frame: Frame | undefined;
  running = false;
  started = false;
  /** Written with `async`. */
  readonly async: boolean;
  constructor(frame: Frame) {
    this.name = frame.code.name;
    this.async = frame.code.kind === 'coroutine';
    this.frame = frame;
    frame.gen = this;
  }
  show(): string {
    if (era.three) return `<${this.async ? 'coroutine' : 'generator'} object ${this.name} at 0x${V.idOf(this).toString(16)}>`;
    return `<generator object '${this.name}' at ${V.idOf(this).toString(16)}>`;
  }
}

/** What `yield` gives in a function written with async, so that an `async for` tells it from a wait. */
export class Handed {
  readonly value: Value;
  constructor(value: Value) {
    this.value = value;
  }
}

/** Goes through an object of the program with its `__next__`. */
class OwnIter extends Iter {
  readonly next: (m: Runner) => Value;
  constructor(f: Value) {
    super();
    this.next = () => new Later(until(f, V.STOP_ITERATION));
  }
}
/** Goes through an object that only has `__getitem__`. */
class ItemIter extends Iter {
  private readonly f: Value;
  private i = 0;
  constructor(f: Value) {
    super();
    this.f = f;
  }
  next(): Value {
    return new Later(until(this.f, V.INDEX_ERROR, this.i++));
  }
}
function* until(f: Value, end: Class, ...args: Value[]): Steps {
  try {
    return yield* call(f, ...args);
  } catch (e) {
    if (e instanceof Raised && e.exc.cls.is(end)) return DONE;
    throw e;
  }
}

/** Something that happens at a moment, whatever the program does then. */
export interface Alarm {
  time: number;
  go: (m: Runner) => void;
}

const PENDING = Symbol('pending');
/** The result of something that leaves no value on the stack. */
const NOTHING = Symbol('nothing');
/** Microseconds a function written in TypeScript takes at least. */
const NATIVE = 2;
/** Microseconds between two looks while somebody waits for a pin to change. */
const LOOK = 20;
/** Microseconds of the program between two looks at the clock of the computer. */
const TURN = 5000;

interface Chip {
  /** How long an instruction takes compared with the RP2040. */
  slow: number;
  /** Bytes for the values of the program. */
  heap: number;
  /** Bytes for functions that call each other. */
  stack: number;
}
/**
 * Speed: the same calculation took 19.8 s on an RP2040 at 125 MHz, 10.3 s on an RP2350, 15.4 s on an ESP32,
 * 8.9 s on an ESP32-S3, 13.2 s on an ESP32-C3, 17.4 s on an ESP32-S2 and 45.6 s on an ESP8266 at 80 MHz
 * (scruss.com, January 2025). The bytes are what `gc.mem_free()` shows on such boards, only about right.
 */
const CHIPS: Record<string, Chip> = {
  rp2040: { slow: 1, heap: 192_064, stack: 8192 },
  rp2350: { slow: 0.52, heap: 480_000, stack: 8192 },
  esp32: { slow: 0.78, heap: 160_000, stack: 15_360 },
  'esp32-s2': { slow: 0.88, heap: 160_000, stack: 15_360 },
  'esp32-s3': { slow: 0.45, heap: 200_000, stack: 15_360 },
  'esp32-c3': { slow: 0.67, heap: 160_000, stack: 15_360 },
  esp8266: { slow: 2.3, heap: 38_000, stack: 6144 },
  // Worked out from its clock: a Cortex-M4 with 64 MHz. Nobody has timed this calculation on it.
  microbit: { slow: 1.3, heap: 64_512, stack: 7168 },
  // A Raspberry Pi is faster still, 10 to 100 times an RP2040. A loop that never sleeps would hold up the whole desk then. Calls are counted one by one there.
  linux: { slow: 0.2, heap: 67_108_864, stack: Infinity },
};
/** The letters that a terminal sends for these keys. */
const [CTRL_B, CTRL_C, CTRL_D] = [2, 3, 4];
/** So many functions of Python 3 may call each other: `sys.getrecursionlimit()`. */
const DEEP = 1000;
export const chipOf = (model: string, family: string): Chip => CHIPS[Object.keys(CHIPS).filter((k) => model.startsWith(k)).sort((a, b) => b.length - a.length)[0] ?? family] ?? CHIPS['rp2040']!;

/** What `object.__init__` does: nothing. */
const INIT = func('__init__(*args)', () => null);
V.OBJECT.attrs.set('__init__', INIT);

const nameOf = (v: Value): string => typeOf(v).name;
/** A method of a built-in class that gets an object of a class made from it. */
const underneath = (fn: Native, v: Value): boolean => v instanceof Instance && v.native !== undefined && fn.way.params[0]?.name === 'self' && !fn.way.name.includes('attr');

/** A chip that works through a program in MicroPython, or the Python 3 of a Raspberry Pi. */
export class Runner implements Engine {
  time = 0;
  problem: Problem | undefined;
  halted = false;
  stops: ReadonlySet<number> = new Set();
  readonly world: World;
  readonly disk: Disk;
  readonly chip: Chip;
  /** What `import` finds. */
  readonly libraries: ReadonlyMap<string, Library>;
  /** The text of the program. */
  readonly source: string;
  /** The program is over. Nothing of it goes on. */
  over = false;
  /** Runs Python 3. */
  readonly three: boolean;
  /** What a program for Python 3 wants to happen when somebody presses Ctrl+C, instead of a KeyboardInterrupt. */
  onBreak: Value;
  /** The letter that stops the program: that of Ctrl+C. -1: none does, as `micropython.kbd_intr` says. */
  breaksAt = CTRL_C;
  /** The board waits at its prompt, where Ctrl+C only takes back the line. */
  private prompts = false;
  /** A mistake has ended the program, and the prompt waits behind it. */
  private fell = false;
  /** The global names of the program. */
  readonly main = new Module('__main__');
  readonly modules = new Map<string, Module>([['__main__', this.main]]);
  /** `sys.modules`: those that came out of a file. A program can take one away, and the next import reads its file again. */
  readonly listed = new V.Dict();
  /** Files that import found by way of `/lib` in sys.path. The board writes them with this stroke in front. */
  private readonly fromLib = new Set<string>();
  /** What a generator that has ended gave back. */
  result: Value = null;
  /** Bytes in use, those counted in that nobody needs any more. */
  used: number;
  /** Bytes a program has at the start. */
  base: number;
  /** While true no interrupt gets through. */
  masked = false;
  /** Looks at pins, about every 20 microseconds. */
  readonly watchers = new Set<(m: Runner) => void>();
  /**
   * What the clock of the board showed when the power came on, in seconds since 1970, on ESP boards since 2000.
   * Nobody has set it then: a Pico starts on the first of January 2021, an ESP32 on the first of January 2000.
   */
  clock: number;

  private readonly code: Code;
  private frames: (Frame | Task | Aside | Floor)[] = [];
  /** Nobody below this number of frames goes on now. */
  private floor = 0;
  private wait: Pause | undefined;
  /** All strands, the main one first. Empty while there is only one, which is nearly always. */
  private strands: Strand[] = [];
  /** The strand whose frames, wait, stack and result are the ones above. */
  private strand: Strand | undefined;
  private stepping = false;
  private resting = false;
  private readonly costs: Float64Array;
  private readonly slow: number;
  /** Bytes of the stack in use. */
  private stack = 0;
  private readonly alarms: Alarm[] = [];
  private readonly asked: { fn: Value; args: Value[] }[] = [];
  private readonly kept = new Map<unknown, unknown>();
  /** Objects that do something as soon as nobody holds them any more, as `__del__` says in Python 3. */
  private readonly kin = new Map<Value, (m: Runner) => void>();
  /** Values that only a function written in TypeScript holds for now. */
  readonly open = new Set<unknown>();
  /** What does not count as holding something: lists that a library keeps for itself, and the numbers of its threads. */
  readonly weak = new Set<unknown>();
  private texts: Set<string> | undefined;
  private spare = 0;
  /** Moment at which the last letter has left the serial line. */
  private sent = 0;
  private last: Spot = { line: 1, col: 1, length: 1 };

  /** The files of the person that belong to the program, and all that came with it. */
  readonly own: ReadonlySet<string>;
  private readonly files: Files | undefined;

  constructor(code: Code, source: string, world: World, files?: Files) {
    this.files = files;
    this.own = new Set([code.file, ...(files?.paths.slice(0, files.foreign) ?? [])]);
    this.code = code;
    this.world = world;
    this.source = source;
    this.three = world.chip.family === 'linux';
    this.libraries = libraries(world.chip.family);
    this.disk = diskOf(world);
    this.chip = chipOf(world.chip.model, world.chip.family);
    this.slow = this.chip.slow;
    // A Raspberry Pi asks the internet for the time.
    this.clock = this.three ? Math.round(world.net.clock()) : world.chip.family === 'rp2040' ? 1_609_459_200 : 0;
    this.costs = COSTS.map((c) => c * this.slow);
    this.base = this.used = 4864 + Math.round(source.length * 0.6);
    this.main.set('__file__', this.three ? '/home/pi/main.py' : 'main.py');
    if (this.three) {
      this.main.set('__doc__', code.doc ?? null);
      this.main.set('__package__', null);
      this.listed.set('__main__', this.main);
    }
    const task = new Task(this.life(source));
    this.frames.push(task);
    // The first step of its life waits for the first call of `run`.
    this.wait = { until: 0, each: Infinity, result: undefined };
  }

  /** From the first line to the prompt behind the last one. */
  private *life(source: string): Steps {
    const { paths = [], texts = [] } = this.files ?? {};
    if (!this.disk.program(source, new Map(paths.slice(1).map((p, i) => [p, texts[i + 1]!])))) {
      this.problem = { line: 1, col: 1, length: 1, text: { tr: `Programın dosyaları karta sığmıyor. Kartta ${Math.round(this.disk.room / 1024)} KB yer var.`, en: `The files of the program do not fit on the board. It has room for ${Math.round(this.disk.room / 1024)} KB.` } };
      return yield new Wait(Infinity);
    }
    try {
      // The board starts with boot.py, except for the micro:bit. Both see the same variables.
      const boot = this.three || this.world.chip.family === 'microbit' ? -1 : paths.indexOf('boot.py');
      if (boot > 0) {
        this.main.set('__file__', 'boot.py');
        yield* call(new Fn(this.read(texts[boot]!, 'boot.py'), this.main));
        this.main.set('__file__', 'main.py');
      }
      yield* call(new Fn(this.code, this.main));
    } catch (e) {
      if (!(e instanceof Raised)) throw e;
      if (this.three) return yield* this.finish(e.exc);
      if (e.exc.cls.is(V.KEYBOARD_INTERRUPT)) this.print(this.traceback(e.exc) + this.banner());
      else if (!e.exc.cls.is(V.SYSTEM_EXIT)) {
        this.crash(e.exc);
        this.fell = true;
        yield new Wait(Infinity, () => (this.fell ? undefined : null));
      }
    }
    if (this.three) return yield* this.finish();
    return yield* this.prompt();
  }

  /** The program ends, and nothing comes after it: the computer goes on without it. */
  private *finish(exc?: Exc): Steps {
    yield* era.end(this, exc);
    this.over = true;
    // Whoever switches it off has stopped the program too, which is no mistake.
    if (exc && !exc.cls.is(V.SYSTEM_EXIT) && !exc.cls.is(V.KEYBOARD_INTERRUPT)) this.crash(exc, false);
    this.stopAll();
    return yield new Wait(Infinity);
  }
  /** Somebody types, although a mistake has ended the program. Its variables are still there. */
  wake(): boolean {
    if (!this.fell) return false;
    this.fell = false;
    this.problem = undefined;
    return true;
  }
  /** Ends a word at the prompt, as the key Tab does. */
  goesOn(line: string): GoesOn | undefined {
    return !this.three && (this.prompts || this.fell) ? goesOn(this, line) : undefined;
  }
  /** What can be imported: the modules of this board, and the files that lie next to the program. */
  importable(): string[] {
    const { family } = this.world.chip;
    const own = (this.files?.paths ?? []).slice(1).flatMap((p) => /^(?:lib\/)?(\w+)(?:\.py|\/__init__\.py)$/.exec(p)?.[1] ?? []);
    return [...own, ...[...this.libraries].filter(([, l]) => !l.families || l.families.includes(family)).map(([name]) => name)];
  }
  /** Goes on without the program. Somebody pressed Ctrl+C, or `pkill` did it. */
  private broken(): boolean {
    const { inbox } = this.world;
    // Before its first line there is nothing to stop yet.
    const i = this.over || this.prompts || !this.time ? -1 : inbox.indexOf(this.breaksAt);
    if (i < 0) return false;
    if (this.three) {
      inbox.splice(0, i + 1);
      this.world.print('^C');
    } else inbox.splice(i, 1);
    if (this.onBreak) {
      this.interrupt(this.onBreak, 2, null);
      return false;
    }
    if (this.strand) this.turnTo(this.strands[0]!);
    this.wait = undefined;
    this.raised(new Raised(new Exc(V.KEYBOARD_INTERRUPT)));
    return true;
  }

  /** The board waits for more lines, as it does on a real one. */
  private *prompt(): Steps {
    let lines = '';
    for (;;) {
      this.prompts = true;
      const line = yield* got(this.readLine(lines ? '... ' : '>>> ', true));
      this.prompts = false;
      if (typeof line !== 'string') {
        // A key instead of a line.
        if (line === CTRL_D && !lines) {
          this.print('\nMPY: soft reboot\n');
          this.world.restart();
          this.rest();
          return yield new Wait(Infinity);
        }
        if (line === CTRL_B) this.print(`\n${this.banner()}`);
        else this.print('\n');
        if (line !== CTRL_D) {
          lines = '';
          continue;
        }
      } else if (lines ? line !== '' : /:\s*(#.*)?$|^\s*@/.test(line)) {
        lines += `${line}\n`;
        continue;
      }
      const source = lines || (line as string);
      lines = '';
      try {
        yield* call(new Fn(this.read(source, '<stdin>', true), this.main));
      } catch (e) {
        if (!(e instanceof Raised)) throw e;
        this.print(this.traceback(e.exc));
      }
    }
  }

  /** The first words of a board that waits for lines. */
  private banner(): string {
    const [, , , version, board] = (this.now(this.libraries.get('os')!.open(this).get('uname')!) as Tuple).items;
    return `MicroPython ${str(version)}; ${str(board)}\nType "help()" for more information.\n`;
  }

  /** Reads what the person types, up to the end of the line, and shows it as it comes. With `keys` it gives back the letter of Ctrl+B, C or D, pressed instead of a line. */
  readLine(words: string, keys = false): Value {
    this.print(words);
    const m = this;
    return new Later(
      (function* () {
        let typed: number[] = [];
        for (;;) {
          const c = Number(yield new Wait(Infinity, () => m.world.inbox.shift()));
          m.time += 20;
          if (c === 10 || c === 13) break;
          if (keys && (c === CTRL_C || ((c === CTRL_B || c === CTRL_D) && !typed.length))) return c;
          if (c === CTRL_D && !typed.length) raise(V.EOF_ERROR, ...(m.three ? ['EOF when reading a line'] : []));
          if (c === 8 || c === 127) {
            if (typed.length) m.world.print('\b \b');
            // A letter such as ş has two bytes.
            while (typed.length && (typed.pop()! & 0xc0) === 0x80);
            typed = [...typed];
          } else {
            typed.push(c);
            m.world.print(String.fromCharCode(c));
          }
        }
        m.world.print('\r\n');
        return new TextDecoder().decode(Uint8Array.from(typed));
      })(),
    );
  }

  /** Reads another file of the program. */
  read(source: string, file: string, show = false): Code {
    // The files of the project are known by their names beside the program.
    if (this.disk.home && file.startsWith(this.disk.home)) file = file.slice(this.disk.home.length);
    const i = this.files?.paths.indexOf(file) ?? -1;
    const code = this.files?.codes.get(i);
    // It may have changed since then: a program can write its own modules.
    if (code && this.files!.texts[i] === source) return code;
    return this.reading(file, () => compileProgram(parse(source, i > 0 ? i * FILE + 1 : 1), file, show));
  }
  /** Mistakes in what is read become a SyntaxError of the program. */
  reading<T>(file: string, work: () => T): T {
    try {
      return work();
    } catch (e) {
      if (!(e instanceof SketchError)) throw e;
      const exc = new Exc(V.SYNTAX_ERROR, [era.three && file !== '<stdin>' ? e.problem.text.en : 'invalid syntax']);
      exc.trace.push({ file, spot: e.problem, name: '' });
      exc.hint = { tr: `${file}, ${lineIn(e.problem.line)}. satır: ${e.problem.text.tr}`, en: `${file}, line ${lineIn(e.problem.line)}: ${e.problem.text.en}` };
      throw new Raised(exc);
    }
  }

  /** The text that MicroPython shows for an exception nobody caught. */
  traceback(exc: Exc): string {
    if (era.three) return era.trace(this, exc);
    const places = exc.trace.map((p) => `  File "${this.fromLib.has(p.file) ? '/' : ''}${p.file}", line ${lineIn(p.spot.line)}${p.name ? `, in ${p.name}` : ''}\n`).reverse().join('');
    return `Traceback (most recent call last):\n${places}${exc.cls.name}: ${str(exc)}\n`;
  }

  /** What was called besides the program has failed, and the program ends with it. */
  fail(exc: Exc): void {
    this.crash(exc);
  }
  private crash(exc: Exc, show = true): void {
    if (show) this.print(this.traceback(exc));
    const place = exc.trace.find((p) => this.own.has(p.file));
    this.problem = { ...(place?.spot ?? this.last), text: explain(exc, this) };
  }

  // ---- Engine

  get line(): number {
    return this.spot().line;
  }

  /** The file that is at work, which may be a library, and the line in it. */
  get place(): { file: string; line: number } {
    const f = this.frames.findLast((x) => x instanceof Frame) as Frame | undefined;
    return { file: f?.code.file ?? this.code.file, line: (f?.spot ?? this.last).line };
  }

  spot(): Spot {
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const f = this.frames[i];
      if (f instanceof Frame && this.own.has(f.code.file)) return f.spot;
    }
    return this.last;
  }

  goOn(step = false): void {
    this.halted = false;
    this.stepping = step;
  }

  rest(): void {
    this.resting = true;
    this.wait ??= { until: Infinity, each: Infinity, result: null };
  }

  run(until: number, work = Infinity): void {
    if (this.problem || this.resting) return;
    const stop = work === Infinity ? Infinity : performance.now() + work;
    const [before, family, key, machine, { three, school }] = [caller.call, caller.family, V.own.key, caller.machine, era];
    era.three = this.three;
    era.school = this.world.chip.family === 'microbit';
    caller.machine = this;
    caller.call = (fn, args) => this.now(fn, ...args);
    caller.family = this.world.chip.family;
    V.own.key = (v) => this.key(v);
    try {
      while (this.time < until && !this.halted && !this.problem && !this.resting) {
        this.tend();
        let to = until;
        if (this.alarms.length) to = Math.min(to, this.alarms[0]!.time);
        if (this.watchers.size) to = Math.min(to, this.time + (this.wait ? 50 : LOOK));
        if (stop !== Infinity) to = Math.min(to, this.time + (this.wait ? 1e6 : TURN));
        if (this.strand) this.turns(to);
        else if (this.wait) this.waiting(to);
        else this.execute(to);
        if (stop !== Infinity && performance.now() > stop) break;
      }
      this.world.sync(this.time);
    } catch (e) {
      if (!(e instanceof SketchError)) throw e;
      this.problem = e.problem;
    } finally {
      Object.assign(era, { three, school });
      caller.machine = machine;
      caller.call = before;
      caller.family = family;
      V.own.key = key;
    }
  }

  /** What does not depend on the program: alarms, pins, interrupts and tidying up. */
  private tend(): void {
    while (this.alarms.length && this.alarms[0]!.time <= this.time) this.alarms.shift()!.go(this);
    if (this.watchers.size) {
      this.world.sync(this.time);
      for (const look of this.watchers) look(this);
    }
    const top = this.frames.at(-1);
    if (this.used > this.chip.heap + this.spare && !this.wait && top instanceof Frame) {
      try {
        this.collect();
      } catch (e) {
        // As if the next instruction had asked for the memory.
        top.pc += 2;
        this.raised(e);
      }
    }
    if (this.world.inbox.length && this.broken()) return;
    if (!this.asked.length || this.masked) return;
    // Interrupts belong to the main strand.
    if (this.strand) this.turnTo(this.strands[0]!);
    if (this.frames.some((f) => f instanceof Aside)) return;
    const { fn, args } = this.asked.shift()!;
    this.frames.push(new Aside(this.wait, this.result));
    this.wait = undefined;
    try {
      const v = this.start(fn, args);
      if (v !== PENDING && !this.wait) this.give(v);
      else if (this.wait) (this.wait as Pause).result = null;
    } catch (e) {
      this.raised(e);
    }
  }

  /** Lets the time go by while the program waits. */
  private waiting(until: number): void {
    const w = this.wait!;
    let result = w.test?.();
    if (result === undefined && this.time < w.until) {
      this.time = Math.max(this.time, Math.min(until, w.until, this.time + w.each));
      if (this.time < w.until) return;
      result = w.test?.();
    }
    this.wait = undefined;
    const top = this.frames.at(-1);
    if (top instanceof Task || top instanceof Aside) this.give(result ?? w.result ?? null);
  }

  // ---- threads

  /** Begins a second line of work. */
  spawn(fn: Value, args: Value[], named?: Named): number {
    if (!this.strand) this.strands.push((this.strand = { id: 1, frames: this.frames, wait: undefined, stack: 0, result: null }));
    const id = this.strands.at(-1)!.id + 1;
    this.strands.push({ id, frames: [new Task(this.thread(fn, args, named), [fn, ...args])], wait: { until: this.time, each: Infinity, result: undefined }, stack: 0, result: null });
    return id;
  }
  /** The number of the strand that is at work, and how many there are. */
  get threads(): { id: number; count: number } {
    return { id: this.strand?.id ?? 1, count: this.strands.length || 1 };
  }
  /** The strands besides the main one, by their numbers. */
  get others(): number[] {
    return this.strands.slice(1).map((s) => s.id);
  }
  /** Ends all other strands, whatever they are at. */
  alone(): void {
    if (this.strand !== this.strands[0]) return;
    this.strands = [];
    this.strand = undefined;
  }
  private *thread(fn: Value, args: Value[], named?: Named): Steps {
    try {
      yield new Call(fn, args, named);
    } catch (e) {
      if (!(e instanceof Raised)) throw e;
      if (e.exc.cls.is(V.SYSTEM_EXIT)) return null;
      this.print(`Unhandled exception in thread started by ${repr(fn)}\n${this.traceback(e.exc)}`);
      const { tr, en } = explain(e.exc, this);
      this.world.note('thread', `İkinci işte (_thread) bir hata oldu ve o iş durdu: ${tr}`, `Something went wrong in the second thread, and it stopped: ${en}`);
    }
    return null;
  }
  /** Goes on with another strand. */
  private turnTo(s: Strand): void {
    const now = this.strand!;
    if (s === now) return;
    Object.assign(now, { wait: this.wait, stack: this.stack, result: this.result });
    this.strand = s;
    this.frames = s.frames;
    this.wait = s.wait;
    this.stack = s.stack;
    this.result = s.result;
  }
  /**
   * The strands take turns of at most a millisecond. An ESP32 does the same; the two halves of a Pico really work at the
   * same time, so a program that has much to work out in both of them is slower here.
   */
  private turns(to: number): void {
    const from = this.strands.indexOf(this.strand!);
    const count = this.strands.length;
    let share = Math.min(to, this.time + 1000);
    const pauses = this.strands.map((s) => (s === this.strand ? this.wait : s.wait));
    // Somebody who measures a pulse or sleeps gets his turn in time.
    for (const w of pauses) if (w) share = Math.min(share, Math.max(this.time + LOOK, Math.min(w.until, w.test ? this.time + w.each : Infinity)));
    for (let i = this.stepping ? 0 : 1; i <= count; i++) {
      this.turnTo(this.strands[(from + i) % count]!);
      const w = this.wait;
      if (w) {
        this.waiting(this.time);
        if (this.wait === w) continue;
      }
      if (!this.wait) this.execute(share);
      if (!this.frames.length) this.end();
      return;
    }
    const next = Math.min(to, ...pauses.map((w) => Math.min(w!.until, this.time + w!.each)));
    this.time = Math.max(this.time, next);
  }
  /** The chip goes to sleep: timers, interrupts and other threads end. Only the one who called this goes on. */
  stopAll(): void {
    this.masked = true;
    this.alarms.length = 0;
    this.watchers.clear();
    this.strands = [];
    this.strand = undefined;
  }
  private end(): void {
    const over = this.strand!;
    this.turnTo(this.strands[0]!);
    this.strands = this.strands.filter((s) => s !== over);
    if (this.strands.length > 1) return;
    this.strands = [];
    this.strand = undefined;
  }

  // ---- for functions written in TypeScript

  /** Lets the circuit catch up. */
  sync(): void {
    this.world.sync(this.time);
  }

  /** This took so many microseconds on an RP2040. */
  took(us: number): void {
    this.time += us * this.slow;
  }

  /** Waits in the middle of a function written in TypeScript: what follows in it happens later. */
  pause(us: number): void {
    if (us > 0) this.time += us;
  }

  /** Waits for some microseconds as the last thing that a function does. */
  sleep(us: number): void {
    if (!(us > 0)) return;
    if (us < LOOK || this.wait) this.time += us;
    else this.wait = { until: this.time + us, each: Infinity, result: null };
  }

  /** Does something at a moment. Gives back what `cancel` needs. */
  at(time: number, go: (m: Runner) => void): Alarm {
    const alarm = { time, go };
    const i = this.alarms.findIndex((a) => a.time > time);
    this.alarms.splice(i < 0 ? this.alarms.length : i, 0, alarm);
    return alarm;
  }
  cancel(alarm: Alarm | undefined): void {
    const i = alarm ? this.alarms.indexOf(alarm) : -1;
    if (i >= 0) this.alarms.splice(i, 1);
  }

  /** The program jumps into a function as soon as it can. False when too many wait already: eight, as on the board. */
  interrupt(fn: Value, ...args: Value[]): boolean {
    if (this.asked.length >= 8) return false;
    this.asked.push({ fn, args });
    return true;
  }

  /** Something that belongs to this run of the program. */
  keep<T>(key: unknown, make: () => T): T {
    if (!this.kept.has(key)) this.kept.set(key, make());
    return this.kept.get(key) as T;
  }

  /** Shows a text over the serial line, as `print` does. */
  print(text: string): void {
    this.write(toBytes(text.replace(/\n/g, '\r\n')));
  }
  /** Where `print` writes to instead of the line to the computer. */
  out: ((bytes: string) => void) | undefined;
  /** The same with bytes that go as they are. */
  write(bytes: string): void {
    if (!bytes) return;
    if (this.out) return this.out(bytes);
    this.world.print(bytes);
    if (this.world.chip.family === 'rp2040' || this.three) this.took(20 + bytes.length);
    else {
      // 115200 bits a second. The line keeps 128 letters, then the program has to wait.
      this.sent = Math.max(this.sent, this.time) + bytes.length * 86.8;
      this.took(10 + bytes.length * 0.5);
      this.time = Math.max(this.time, this.sent - 128 * 86.8);
    }
  }

  float(v: number): Float {
    this.used += 16;
    return new Float(v);
  }
  text(s: string): string {
    this.take(17 + s.length);
    return s;
  }
  tuple(items: readonly Value[]): Tuple {
    this.used += 8 + 4 * items.length;
    return new Tuple(items);
  }

  truth(v: Value): boolean {
    return truth(this, v);
  }

  /** The file in whose code the program is right now. */
  get here(): Module {
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const f = this.frames[i];
      if (f instanceof Frame) return f.fn.module;
    }
    return this.main;
  }

  /** Counts bytes that a new value needs, and looks for ones that nobody needs any more when they run out. */
  take(bytes: number): void {
    this.used += bytes;
    if (this.used > this.chip.heap + this.spare) this.collect(bytes);
  }

  /** Counts what is still in use. This stops the program for a few milliseconds, as on the board. */
  collect(bytes = 0): void {
    this.took(3000);
    const live = this.base + measure(this.roots, (this.texts ??= textsOf(this.code)));
    this.used = live + bytes;
    if (this.used <= this.chip.heap) this.spare = 0;
    if (this.used <= this.chip.heap + this.spare) return;
    this.used = live;
    // Small values are counted when they are there already. The program needs a little to go on after the exception.
    if (live > this.chip.heap) this.spare = live - this.chip.heap + 1024;
    raise(V.MEMORY_ERROR, `memory allocation failed, allocating ${Math.round(bytes) || 512} bytes`);
  }

  /** Where the program can get at its values from. */
  private get roots(): Value[] {
    return [...this.modules.values(), this.result, ...this.asked.flatMap((a) => [a.fn, ...a.args]), ...[this.frames, ...this.strands.map((s) => s.frames)].flat().flatMap((f) => (f instanceof Frame ? [f.regs, f.names] : []))];
  }
  /** Calls `lost` once the program has no way to this object any more. */
  watch(o: Value, lost: (m: Runner) => void): void {
    this.kin.set(o, lost);
    for (const f of this.frames) if (f instanceof Frame && !this.libraries.has(f.code.file.replace(/\.py$/, ''))) f.made = true;
  }
  unwatch(o: Value): void {
    this.kin.delete(o);
  }
  /** Looks for objects that nobody holds any more. A function has ended, or somebody needs what they use. */
  part(): void {
    if (!this.kin.size || this.over) return;
    const held = this.held();
    for (const [o, lost] of [...this.kin]) {
      if (held.has(o)) continue;
      this.kin.delete(o);
      lost(this);
    }
  }
  /** Whether the program still has a way to this object. */
  holds(v: Value): boolean {
    return this.held().has(v);
  }
  private held(): Set<unknown> {
    const { weak } = this;
    for (const x of [this, this.world, this.disk]) weak.add(x);
    const all = this.strands.length ? this.strands.filter((s) => !weak.has(s.id)).map((s) => s.frames) : [this.frames];
    // The values of a call lie above `sp` until a function written in TypeScript is done with them.
    const above = all.flatMap((frames) => frames.flatMap((f, i) => (f instanceof Frame && i + 1 < frames.length && !(frames[i + 1] instanceof Frame) ? [f.regs] : [])));
    return reach([...this.modules.values(), this.result, this.onBreak, this.asked, this.kept, this.open, ...all, ...above], weak);
  }

  /** The exception that is being handled right now, which `raise` alone raises again. */
  get handled(): Exc | undefined {
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const f = this.frames[i];
      const h = f instanceof Frame ? f.code.handlers.find((x) => f.pc - 2 >= x.from && f.pc - 2 < x.to) : undefined;
      const exc = h && (f as Frame).regs[h.slot];
      if (exc instanceof Exc) return exc;
    }
    return undefined;
  }
  /** The variables of the function that is at work. Undefined outside of functions. */
  get locals(): Dict | undefined {
    const f = this.frames.findLast((x) => x instanceof Frame);
    if (!f || f.code.kind === 'module') return undefined;
    if (f.names) return new Dict(f.names);
    return new Dict(f.code.locals.flatMap((name, i) => {
      const v = f.regs[i] instanceof Cell ? (f.regs[i] as Cell).v : f.regs[i];
      return name && !name.startsWith('.') && v !== undefined ? [[name, v] as const] : [];
    }));
  }

  // ---- calling

  /**
   * What a `__repr__` says while somebody looks at the variables. The time does not go on, and what the program
   * wrote itself is not run: it may print, count or wait.
   */
  glance(fn: Value, args: Value[]): Value {
    if (fn instanceof Fn && (this.own.has(fn.code.file) || this.files?.paths.includes(fn.code.file))) return undefined;
    const { time, halted, problem } = this;
    this.halted = false;
    try {
      return this.now(fn, ...args);
    } catch {
      return undefined;
    } finally {
      Object.assign(this, { time, halted, problem });
    }
  }

  /** Takes a value that comes later, but is needed at once. */
  soon(v: Value): Value {
    return v instanceof Later ? this.now(func('soon()', () => v)) : v;
  }

  /** Calls a function of the program and waits here for its result. For small things such as `__eq__`; better is `yield* call(...)`. */
  now(fn: Value, ...args: Value[]): Value {
    const { floor, wait, result } = this;
    const bottom = new Floor();
    this.wait = undefined;
    this.frames.push(bottom);
    const own = (this.floor = this.frames.length);
    const late = this.time + 2e7;
    try {
      const v = this.start(fn, args);
      if (v !== PENDING) bottom.value = v;
      while (this.frames.length > own || this.wait) {
        if (this.wait) {
          const w = this.wait as Pause;
          if (w.until === Infinity && !w.test) break;
          this.waiting(this.time + 1000);
        } else this.execute(this.time + 1000);
        if (this.time > late) throw new SketchError(this.spot(), 'Bu fonksiyon hiç bitmiyor, oysa sonucu hemen gerekiyor.', 'This function never ends, but its result is needed at once.');
      }
      return bottom.value;
    } finally {
      this.frames.length = own - 1;
      this.floor = floor;
      this.wait = this.resting ? this.wait : wait;
      this.result = result;
    }
  }

  /** Begins a call. Gives the result, or PENDING when it comes to the frame below later. */
  private start(fn: Value, args: Value[], named?: Named): Value {
    let owner: Value;
    if (fn instanceof Bound) {
      owner = fn.self;
      args = [fn.fn instanceof Native && !fn.fn.way.name.includes('attr') ? V.bare(owner) : owner, ...args];
      fn = fn.fn;
    }
    let v: Value;
    if (args.length && fn instanceof Native && underneath(fn, args[0])) {
      owner = args[0];
      args = [V.bare(owner), ...args.slice(1)];
    }
    if (fn instanceof Fn) {
      const f = this.bind(fn, undefined, args, 0, args.length, named);
      if (f.code.kind === 'generator' || f.code.kind === 'coroutine') return new Gen(f);
      return this.enter(f);
    } else if (fn instanceof Native) {
      this.time += NATIVE * this.slow;
      v = this.whole(fn.run(this, ...(ordered(fn.way, args, named) as never[])), owner);
    } else if (fn instanceof Class) {
      v = this.make(fn, args, named);
    } else {
      const f = fn instanceof Instance ? this.method(fn, '__call__') : undefined;
      if (f === undefined) raise(V.TYPE_ERROR, `'${nameOf(fn)}' object isn't callable`);
      return this.start(f, args, named);
    }
    return v instanceof Later ? this.later(v) : v === undefined ? null : v;
  }

  /** What gives the object back that it was called on gives all of it, also when a class of the program stands on a built-in one. */
  private whole(v: Value, owner: Value): Value {
    return this.three && v instanceof Instance && owner instanceof Instance && owner.native === v ? owner : v;
  }
  /** Puts a function on top. */
  private enter(f: Frame | Task): typeof PENDING {
    this.stack += f.bytes;
    this.frames.push(f);
    if (this.stack > this.chip.stack || (this.three && this.frames.length > DEEP)) {
      this.leave();
      raise(V.RUNTIME_ERROR, 'maximum recursion depth exceeded');
    }
    return PENDING;
  }
  private leave(): void {
    this.stack -= (this.frames.pop() as Frame | Task).bytes;
  }

  /** Makes a frame with the values of a call in their places. They stand in `from`, from number `at` on. */
  private bind(fn: Fn, self: Value | undefined, from: readonly Value[], at: number, count: number, named?: Named): Frame {
    const { code } = fn;
    const f = new Frame(fn);
    const { regs } = f;
    let given = count;
    if (self !== undefined) {
      regs[0] = self;
      given++;
    }
    if (!named && given === code.positional && code.params.length === given && code.star < 0 && code.stars < 0) {
      for (let i = 0, to = given - count; i < count; i++) regs[to++] = from[at + i];
    } else this.fill(fn, regs, self === undefined ? from.slice(at, at + count) : [self, ...from.slice(at, at + count)], named);
    for (const b of code.boxed) regs[b] = new Cell(regs[b]);
    for (let i = 0; i < fn.closure.length; i++) regs[code.free + i] = fn.closure[i];
    // The variables of a plain call stand on the stack, or are given back when it ends. Those of a generator stay with it.
    this.used += code.kind === 'generator' || code.kind === 'coroutine' ? 32 + 4 * code.slots : 16 * code.boxed.length;
    return f;
  }

  private fill(fn: Fn, regs: Value[], args: readonly Value[], named: Named | undefined): void {
    const { params, positional, defaults, star, stars } = fn.code;
    const n = args.length;
    if (this.three) {
      const words = unfit(fn, n, named);
      if (words) raise(V.TYPE_ERROR, `${qualified(fn)}() ${words}`);
    }
    if (n > positional && star < 0) raise(V.TYPE_ERROR, `function takes ${positional} positional arguments but ${n} were given`);
    for (let i = 0; i < Math.min(n, positional); i++) regs[i] = args[i];
    if (star >= 0) regs[star] = new Tuple(args.slice(positional));
    const more = stars >= 0 ? new Dict() : undefined;
    if (more) regs[stars] = more;
    for (const [name, v] of named ?? []) {
      const i = params.indexOf(name);
      if (i < 0) {
        if (!more) raise(V.TYPE_ERROR, `unexpected keyword argument '${name}'`);
        more!.set(name, v);
      } else {
        if (regs[i] !== undefined) raise(V.TYPE_ERROR, `function got multiple values for argument '${name}'`);
        regs[i] = v;
      }
    }
    for (let i = 0; i < params.length; i++) {
      if (regs[i] !== undefined) continue;
      const v = i < positional ? (i >= positional - defaults ? fn.defaults[i - positional + defaults] : undefined) : fn.named?.get(params[i]!);
      if (v !== undefined) regs[i] = v;
      else if (i >= positional) raise(V.TYPE_ERROR, `function missing required keyword argument '${params[i]}'`);
      else if (named?.size) raise(V.TYPE_ERROR, `function missing required positional argument #${i + 1}`);
      else raise(V.TYPE_ERROR, `function takes ${positional - defaults} positional arguments but ${n} were given`);
    }
  }

  /** Makes an object of a class. */
  private make(cls: Class, args: Value[], named?: Named): Value {
    if (this.three) {
      const call = cls.meta?.find('__call__');
      if (call !== undefined) return this.calling(call, cls, args, named);
      if (cls.abstract?.length) raise(V.TYPE_ERROR, `Can't instantiate abstract class ${cls.name} without an implementation for abstract method${cls.abstract.length > 1 ? 's' : ''} ${cls.abstract.map((n) => `'${n}'`).join(', ')}`);
    }
    if (cls.make) return cls.make(this, cls, args, named);
    if (!cls.bases.length) return new Instance(cls);
    this.used += 32;
    const fresh = cls.find('__new__');
    const f = fresh instanceof V.StaticMethod ? fresh.fn : fresh;
    if (f instanceof Fn) return then(new Later(this.fresh(f, cls, args, named)), (v) => v);
    return this.init(cls.is(V.BASE_EXCEPTION) ? new Exc(cls, args) : new Instance(cls), args, named);
  }
  private calling(fn: Value, first: Value, args: Value[], named?: Named): Later {
    return new Later((function* () {
      return yield new Call(fn, [first, ...args], named);
    })());
  }
  private *fresh(f: Fn, cls: Class, args: Value[], named?: Named): Steps {
    const o = yield new Call(f, [cls, ...args], named);
    // Whoever writes a `__new__` alone has used the values there.
    if (this.three && o instanceof Instance && (o.cls.find('__init__') ?? INIT) === INIT) return o;
    return o instanceof Instance && o.cls.is(cls) ? yield* got(this.init(o, args, named)) : o;
  }

  private init(o: Instance, args: Value[], named?: Named): Value {
    const init = o.cls.find('__init__');
    const native = o instanceof Exc ? undefined : o.cls.native;
    const under = (): Value => {
      if (!native || o.native !== undefined) return o;
      return then(native.make!(this, native, args, named), (v) => {
        o.native = v;
        return o;
      });
    };
    if (this.three && init instanceof Native && init !== INIT && !o.cls.make && !(o instanceof Exc)) return then(this.calling(init, o, args, named), under);
    if (init instanceof Fn) {
      const f = this.bind(init, o, args, 0, args.length, named);
      f.then = (v) => (v === null ? under() : raise(V.TYPE_ERROR, `__init__() should return None, not '${nameOf(v)}'`));
      return this.enter(f);
    }
    if (o instanceof Exc) return named?.size ? (this.three ? raise(V.TYPE_ERROR, `${o.cls.name}() takes no keyword arguments`) : raise(V.TYPE_ERROR, "function doesn't take keyword arguments")) : o;
    if (this.three && !native && args.length + (named?.size ?? 0)) raise(V.TYPE_ERROR, `${o.cls.name}() takes no arguments`);
    if (!native && args.length + (named?.size ?? 0)) raise(V.TYPE_ERROR, `function takes 0 positional arguments but ${args.length + (named?.size ?? 0)} were given`);
    return under();
  }

  /** Makes a class out of what its body left behind. */
  type(name: string, bases: Value[], attrs: Map<string, Value>, home: { cls?: Class } = {}, named: Named = new Map()): Value {
    for (const b of bases) {
      if (!(b instanceof Class) || [V.BOOL, V.NONE, V.FUNCTION, V.GENERATOR, V.RANGE, V.TYPE, V.MODULE].includes(b)) raise(V.TYPE_ERROR, `type '${b instanceof Class ? b.name : nameOf(b)}' isn't an acceptable base type`);
    }
    const list = bases as Class[];
    if (new Set(list.flatMap((b) => b.native ?? [])).size > 1) raise(V.TYPE_ERROR, 'multiple bases have instance lay-out conflict');
    attrs.delete('__qualname__');
    home.cls = new Class(name, list.length ? list : [V.OBJECT], attrs);
    return this.three ? era.grow(this, home.cls, named) : home.cls;
  }

  private later(l: Later): Value {
    const task = new Task(l.steps);
    this.enter(task);
    return this.drive(task, undefined);
  }

  /** Lets a function written in TypeScript go on until it has to wait for something. Gives its result, or PENDING. */
  private drive(task: Task, v: Value, error?: Raised): Value {
    for (let n = 0; ; n++) {
      let r: IteratorResult<Call | Resume | Wait, Value>;
      try {
        r = error ? task.steps.throw(error) : task.steps.next(v);
      } catch (e) {
        this.leave();
        throw e;
      }
      if (r.done) {
        this.leave();
        return r.value === undefined ? null : r.value;
      }
      error = undefined;
      const ask = r.value;
      if (ask instanceof Wait) {
        this.wait = { until: ask.until, test: ask.test, each: ask.each, result: null };
        return PENDING;
      }
      try {
        v = ask instanceof Call ? this.start(ask.fn, ask.args, ask.named) : this.resume(ask.gen, ask.value, ask.error);
      } catch (e) {
        error = new Raised(this.excOf(e));
        continue;
      }
      if (v === PENDING) return PENDING;
      // A long calculation stops for a look at the clock, so that the board can be stopped too.
      if (n > 1000) this.wait ??= { until: this.time, each: Infinity, result: null };
      if (this.wait) {
        (this.wait as Pause).result = v;
        return PENDING;
      }
    }
  }

  /** Lets a generator go on up to its next value. */
  private resume(it: Value, value: Value, error: Value): Value {
    if (!(it instanceof Gen)) {
      if (error !== undefined) throw new Raised(error as Exc);
      this.result = null;
      this.time += 0.6 * this.slow;
      const v = it instanceof Iter ? it.next(this) : raise(V.TYPE_ERROR, `'${nameOf(it)}' object isn't an iterator`);
      return v instanceof Later ? this.later(v) : v;
    }
    const f = it.frame;
    if (it.running) raise(V.VALUE_ERROR, 'generator already executing');
    if (!f) {
      if (error !== undefined) throw new Raised(error as Exc);
      this.result = null;
      return DONE;
    }
    if (!it.started && value !== null) raise(V.TYPE_ERROR, "can't send non-None value to a just-started generator");
    this.enter(f);
    it.running = true;
    if (error !== undefined) {
      const below = f.sp > f.code.slots && f.code.ops[f.pc] === Op.SEND ? f.regs[f.sp - 1] : undefined;
      if (below instanceof Gen) {
        // It waits for another generator, which gets the exception first.
        f.pc += 2;
        try {
          const v = this.resume(below, null, error);
          if (v !== PENDING) f.regs[f.sp++] = v;
        } catch (e) {
          this.raised(e);
        }
      } else {
        if (below instanceof Iter) below.drop?.(this);
        this.raised(new Raised(error as Exc));
      }
      return PENDING;
    }
    if (it.started) f.regs[f.sp++] = value;
    it.started = true;
    return PENDING;
  }

  /** Hands a result to whoever waits for it. */
  private give(v: Value): void {
    for (;;) {
      const top = this.frames.at(-1);
      if (top instanceof Frame) {
        if (v !== NOTHING) top.regs[top.sp++] = v;
        return;
      }
      if (top instanceof Task) {
        try {
          v = this.drive(top, v);
        } catch (e) {
          this.raised(e);
          return;
        }
        if (v === PENDING) return;
        continue;
      }
      if (top instanceof Floor) top.value = v;
      else if (top) this.back();
      return;
    }
  }
  /** An interrupt is over. */
  private back(): void {
    const aside = this.frames.pop() as Aside;
    this.wait = aside.wait;
    this.result = aside.result;
  }

  private excOf(e: unknown): Exc {
    if (e instanceof Raised) return e.exc;
    if (e instanceof RangeError) return /call stack/.test(e.message) ? V.made(V.RUNTIME_ERROR, ['maximum recursion depth exceeded']) : new Exc(V.MEMORY_ERROR, ['memory allocation failed']);
    throw e;
  }

  /** Looks for somebody who catches an exception. */
  private raised(e: unknown): void {
    let exc = this.excOf(e);
    let made = false;
    for (;;) {
      const top = this.frames.at(-1);
      if (top instanceof Frame) {
        const { code } = top;
        if (exc.again) exc.again = false;
        else {
          const self = code.locals[0] === 'self' ? top.regs[0] : undefined;
          exc.trace.push({ file: code.file, spot: top.spot, name: code.name, module: top.fn.module, locals: code.locals, self: self instanceof Cell ? self.v : (self as Value | undefined) });
        }
        const at = top.pc - 2;
        if (this.three && exc.context === undefined) {
          const h = code.handlers.find((x) => at >= x.from && at < x.to);
          const old = h && top.regs[h.slot];
          if (old instanceof Exc && old !== exc && !chain(old).has(exc)) exc.context = old;
        }
        const t = code.tries.find((x) => at >= x.from && at < x.to);
        if (t) {
          top.sp = code.slots + t.depth;
          top.regs[top.sp++] = exc;
          top.pc = t.catch;
          if (made) this.part();
          return;
        }
        if (this.own.has(code.file)) this.last = top.spot;
        this.leave();
        made ||= top.made;
        if (top.gen) {
          top.gen.frame = undefined;
          top.gen.running = false;
          if (exc.cls.is(V.STOP_ITERATION)) exc = Object.assign(new Exc(V.RUNTIME_ERROR, ['generator raised StopIteration']), this.three && { cause: exc });
        }
      } else if (top instanceof Task) {
        try {
          const v = this.drive(top, null, new Raised(exc));
          if (v !== PENDING) this.give(v);
          return;
        } catch (e2) {
          exc = this.excOf(e2);
        }
      } else if (top instanceof Aside) {
        this.back();
        if (this.three) {
          // What the handler of a signal raises goes on in the program itself.
          this.wait = undefined;
          continue;
        }
        this.print(`Unhandled exception in IRQ callback handler\n${this.traceback(exc)}`);
        const { tr, en } = explain(exc, this);
        this.world.note('interrupt', `Kesme fonksiyonunda bir hata oldu: ${tr}`, `Something went wrong in the interrupt function: ${en}`);
        return;
      } else throw new Raised(exc);
    }
  }

  // ---- attributes

  /** `o.name`. The result may come later. */
  attr(o: Value, name: string): Value {
    const v = this.look(o, name);
    if (v !== undefined) return v;
    throw new Raised(V.made(V.ATTRIBUTE_ERROR, [o instanceof Class ? `type object '${o.name}' has no attribute '${name}'` : `'${nameOf(o instanceof V.Super ? o.self : o)}' object has no attribute '${name}'`], { about: name, of: o }));
  }

  /** The same, but undefined when there is none. */
  look(o: Value, name: string): Value | undefined {
    if (era.school && lacks(o, name)) return undefined;
    if (o instanceof Instance) {
      const own = o.attrs.get(name);
      if (own !== undefined) return own;
      const v = o.cls.find(name);
      if (v !== undefined) return this.tie(v, o, o.cls);
      if (o.native !== undefined) {
        const n = this.look(o.native, name);
        if (n !== undefined) return n;
      }
      if (name === '__class__') return o.cls;
      if (name === '__dict__' && !this.three) return new Dict(o.attrs);
      if (o instanceof Exc) {
        if (name === 'args') return new Tuple(o.args);
        if ((name === 'value' && o.cls.is(V.STOP_ITERATION)) || (name === 'errno' && o.cls.is(V.OS_ERROR))) return o.args[0] ?? null;
      }
      const more = this.three ? era.look(this, o, name) : undefined;
      if (more !== undefined) return more;
      const f = o.cls.find('__getattr__');
      return f === undefined ? undefined : new Later(call(new Bound(o, f), name));
    }
    if (this.three) {
      const more = o instanceof Module || o instanceof V.Super ? undefined : era.look(this, o, name);
      if (more !== undefined) return more;
    }
    if (o instanceof Module) {
      if (name === '__dict__') return new Dict([...o.cells].flatMap(([k, c]) => (c.v === undefined ? [] : [[k, c.v] as const])));
      const v = o.get(name);
      // A module may have a function that answers for names it does not have.
      const answers = v === undefined && !name.startsWith('__') ? o.get('__getattr__') : undefined;
      return answers instanceof Fn ? new Later(call(answers, name)) : v;
    }
    if (o instanceof Class) {
      const v = o.find(name);
      if (v === INIT && o.native) return func('__init__(self, *args, **named)', (m, self: Instance, args: Value[], named: Named) => m.under(self, o.native!, args, named));
      if (v !== undefined) return v instanceof V.StaticMethod ? v.fn : v instanceof V.ClassMethod ? new Bound(o, v.fn) : v;
      if (name === '__name__' || name === '__qualname__') return o.name;
      if (name === '__bases__') return new Tuple(o.bases);
      if (name === '__class__') return V.TYPE;
      if (name === '__dict__') return new Dict(o.attrs);
      return undefined;
    }
    if (o instanceof V.Super) return this.above(o, name);
    const v = typeOf(o).find(name);
    if (v !== undefined && v !== INIT) return this.tie(v, o, typeOf(o));
    if (name === '__class__') return typeOf(o);
    if (name === '__name__') {
      if (o instanceof Fn) return o.code.name;
      if (o instanceof Native) return o.way.name;
      if (o instanceof Gen) return o.name;
    }
    return undefined;
  }

  /** What `super().name` gives. */
  private above(o: V.Super, name: string): Value | undefined {
    const { self } = o;
    if (this.three) {
      const v = (self instanceof Class ? self : typeOf(self)).after(o.cls, name);
      if (v !== undefined && v !== INIT) return this.tie(v, self, self instanceof Class ? self : typeOf(self));
    } else for (const base of o.cls.bases) {
      const v = base.find(name);
      if (v !== undefined && v !== INIT) return this.tie(v, self, self instanceof Class ? self : typeOf(self));
    }
    if (name === '__init__') {
      const { native } = o.cls;
      return native && !(self instanceof Exc) ? func('__init__(*args, **named)', (m, args: Value[], named: Named) => m.under(self as Instance, native, args, named)) : INIT;
    }
    return self instanceof Instance && self.native !== undefined ? this.look(self.native, name) : undefined;
  }

  /** Makes what stands underneath an object whose class was derived from one written in TypeScript. */
  under(self: Instance, native: Class, args: Value[], named: Named): Value {
    return then(native.make!(this, native, args, named), (v) => {
      self.native = v;
      return null;
    });
  }

  /** Ties what a class holds to one of its objects. */
  private tie(v: Value, self: Value, cls: Class): Value {
    if (v instanceof Fn || v instanceof Native) return new Bound(self, v);
    if (typeof v !== 'object' || v === null) return v;
    if (v instanceof V.Property) return v.get === null ? raise(V.ATTRIBUTE_ERROR, 'unreadable attribute') : new Later(call(v.get, self));
    if (v instanceof V.Field) return v.get(this, V.bare(self) as never);
    if (v instanceof V.StaticMethod) return v.fn;
    if (v instanceof V.ClassMethod) return new Bound(cls, v.fn);
    if (this.three && v instanceof Instance) {
      const get = this.method(v, '__get__');
      if (get !== undefined) return new Later(call(get, self, cls));
    }
    return v;
  }

  /** A special method of an object, such as `__len__`. */
  method(o: Instance, name: string): Value | undefined {
    const v = o.cls.find(name);
    return v === undefined ? undefined : this.tie(v, o, o.cls);
  }

  /** `raw`: past a `__setattr__` of the program. */
  setAttr(o: Value, name: string, v: Value, raw = false): Value {
    if (this.three && o instanceof Fn) return ((o.attrs ??= new Map()).set(name, v), null);
    if (o instanceof Instance) {
      const c = o.cls.find(name);
      if (this.three) {
        const own = raw ? undefined : o.cls.find('__setattr__');
        if (own !== undefined && own !== V.OBJECT.more?.get('__setattr__')) return new Later(call(own, o, name, v));
        const set = c instanceof Instance ? this.method(c, '__set__') : undefined;
        if (set !== undefined) return new Later(call(set, o, v));
        if (c instanceof V.Property && c.set === null) return V.hinted(V.ATTRIBUTE_ERROR, `${name} yalnız okunur, ona = ile değer verilmez.`, `${name} can only be read, not set with =.`, `property '${name}' of '${o.cls.name}' object has no setter`);
      }
      if (c instanceof V.Property) return c.set === null ? raise(V.ATTRIBUTE_ERROR, `'${o.cls.name}' object has no attribute '${name}'`) : new Later(call(c.set, o, v));
      if (c instanceof V.Field) {
        if (!c.set) raise(V.ATTRIBUTE_ERROR, `'${o.cls.name}' object has no attribute '${name}'`);
        c.set!(this, V.bare(o) as never, v);
        return null;
      }
      // Only classes of the program take new attributes.
      if (!o.cls.make && !(o instanceof Exc && KNOWN.has(o.cls))) {
        if (!o.attrs.has(name)) this.take(8);
        o.attrs.set(name, v);
        return null;
      }
    } else if (o instanceof Module && (o.name === '__main__' || this.three)) return (o.set(name, v), null);
    else if (o instanceof Module && (!this.libraries.has(o.name) || LOOSE.has(o.name) || this.libraries.get(o.name)!.source)) return (o.set(name, v), null);
    else if (o instanceof Class && !o.make && !KNOWN.has(o)) return (o.attrs.set(name, v), null);
    const exc = V.made(V.ATTRIBUTE_ERROR, [o instanceof Class ? `type object '${o.name}' has no attribute '${name}'` : `'${nameOf(o)}' object has no attribute '${name}'`], { about: name, of: o });
    const there = o instanceof Instance ? o.cls.find(name) : o instanceof Module ? o.get(name) : o instanceof Class ? o.find(name) : undefined;
    // `led.value = 1`
    if (this.three && !(o instanceof Class)) exc.args = [there === undefined ? `${exc.args[0]} and no __dict__ for setting new attributes` : `'${nameOf(o)}' object attribute '${name}' is read-only`];
    if (there instanceof Native) exc.hint = { tr: `${name} bir fonksiyon, ona = ile değer verilmez. Değer parantezin içine yazılır: ${name}(...)`, en: `${name} is a function and takes no value with =. The value goes into brackets: ${name}(...)` };
    else if (there !== undefined) exc.hint = { tr: `${name} buradan değiştirilemez.`, en: `${name} cannot be changed like this.` };
    throw new Raised(exc);
  }

  delAttr(o: Value, name: string): Value {
    if (o instanceof Instance) {
      const c = o.cls.find(name);
      if (c instanceof V.Property && c.del !== null) return new Later(call(c.del, o));
      if (this.three && c instanceof Instance && this.method(c, '__delete__') !== undefined) return new Later(call(this.method(c, '__delete__'), o));
      if (o.attrs.delete(name)) return null;
    } else if (o instanceof Module && o.get(name) !== undefined) return (o.set(name, undefined), null);
    else if (o instanceof Class && !KNOWN.has(o) && o.attrs.delete(name)) return null;
    return raise(V.ATTRIBUTE_ERROR, `'${nameOf(o)}' object has no attribute '${name}'`);
  }

  /** What an object of the program is found by in a dict. */
  private key(o: Instance): Value {
    const hash = this.method(o, '__hash__');
    // Members of an IntEnum are found by their number as well.
    if (hash === undefined || (o.native !== undefined && o.cls.find('__hash__') instanceof Native)) {
      if (o.native !== undefined && !(o.native instanceof Instance)) return V.keyOf(o.native);
      if (this.method(o, '__eq__') !== undefined) raise(V.TYPE_ERROR, `unsupported type for __hash__: '${o.cls.name}'`);
      return o;
    }
    // Objects with the same hash that are equal count as one key.
    const h = this.now(hash);
    const all = this.keep('hashes', () => new Map<Value, Instance[]>());
    const same = all.get(h) ?? [];
    const twin = same.find((x) => x === o || compare(this, Op.EQ, x, o));
    if (!twin) all.set(h, [...same, o]);
    return twin ?? o;
  }

  // ---- going through things

  /** What `for` goes through. It may come later. */
  iterate(v: Value): Value {
    if (Array.isArray(v)) return new ListIter(v as Value[]);
    if (v instanceof Range) return new RangeIter(v);
    if (v instanceof Gen || v instanceof Iter) return v;
    const items = this.items(v);
    if (items) return new ListIter(items);
    if (v instanceof Instance) {
      const f = this.method(v, '__iter__');
      if (f !== undefined) return then(new Later(call(f)), (r) => this.iterator(r));
      const item = this.method(v, '__getitem__');
      if (item !== undefined) return new ItemIter(item);
      if (v.native !== undefined) return this.iterate(v.native);
    }
    // The members of an Enum.
    const f = v instanceof Class ? v.meta?.find('__iter__') : undefined;
    if (f !== undefined) return then(new Later(call(f, v)), (r) => this.iterator(r));
    return raise(V.TYPE_ERROR, `'${nameOf(v)}' object isn't iterable`);
  }
  /** What an `__iter__` gave. */
  private iterator(v: Value): Value {
    const f = v instanceof Instance ? this.method(v, '__next__') : undefined;
    return f === undefined ? this.iterate(v) : new OwnIter(f);
  }

  /** All values at once, when nobody has to work for them. */
  items(v: Value): readonly Value[] | undefined {
    if (Array.isArray(v)) return v as Value[];
    if (typeof v === 'string') return wide(v) ?? v.split('');
    if (v instanceof Tuple) return v.items;
    if (v instanceof Dict) return v.keys();
    if (v instanceof V.PySet) return [...v.map.values()];
    if (v instanceof V.DictView) return v.list();
    if (v instanceof V.Bytes) return Array.from(v.data);
    if (v instanceof V.NumberList || v instanceof V.MemoryView) return Array.from(v.data as ArrayLike<number | bigint>, (n) => (v.code === 'f' || v.code === 'd' ? new Float(Number(n)) : typeof n === 'bigint' ? V.small(n) : n));
    if (v instanceof Range) {
      this.take(4 * v.length);
      return Array.from({ length: v.length }, (_, i) => v.start + i * v.step);
    }
    return undefined;
  }

  /** Goes through anything that has several values and then on with all of them. */
  all(v: Value, go: (items: readonly Value[]) => Value): Value {
    const items = this.items(v);
    if (items) {
      this.time += items.length * 0.4 * this.slow;
      return go(items);
    }
    return new Later(this.collectAll(v, go));
  }
  private *collectAll(v: Value, go: (items: readonly Value[]) => Value): Steps {
    const it = yield* got(this.iterate(v));
    const out: Value[] = [];
    this.open.add(out);
    try {
      for (;;) {
        const x = yield new Resume(it);
        if (x === DONE) return yield* got(go(out));
        this.take(4);
        out.push(x);
      }
    } finally {
      this.open.delete(out);
    }
  }

  // ---- libraries

  /** Whether a library has other modules inside of it. */
  private folder(name: string): boolean {
    return [...this.libraries.keys()].some((k) => k.startsWith(`${name}.`));
  }
  /** `import a.b`. `last`: gives b, else a. */
  private *load(path: string, last: boolean): Steps {
    const { here } = this;
    // A module that starts with a point is looked for next to the one that asks for it.
    path = absolute(path, String(here.get('__name__')), here.get('__path__') !== undefined) ?? raise(V.IMPORT_ERROR, !this.three ? "can't perform relative import" : here.get('__path__') !== undefined || String(here.get('__name__')).includes('.') ? 'attempted relative import beyond top-level package' : 'attempted relative import with no known parent package');
    let first: Module | undefined;
    let above: Module | undefined;
    let name = '';
    for (const part of path.split('.')) {
      name = name ? `${name}.${part}` : part;
      let there = this.modules.get(name);
      if (!there || (there.get('__file__') !== undefined && !this.listed.has(name))) {
        const library = this.libraries.get(name);
        const fits = library && (!library.families || library.families.includes(this.world.chip.family));
        there = new Module(name);
        // A file on the board comes first, and one in `lib` last: MicroPython looks for them in the order of sys.path.
        const own = this.file(name, !!fits);
        const program = own ?? (fits && library.source ? { path: `${name}.py`, source: library.source } : undefined);
        if (fits && !own) for (const [k, v] of library.open(this)) there.set(k, v);
        if (program) {
          this.modules.set(name, there);
          this.listed.set(name, there);
          const root = own && (this.three || (own.path.startsWith('lib/') && !/^lib(\.|$)/.test(name))) ? '/' : '';
          if (root && !this.three) this.fromLib.add(program.path);
          there.set('__file__', own?.bare && this.three ? null : root + program.path);
          if (own?.folder) there.set('__path__', this.three ? [root + own.folder] : root + own.folder);
          there.busy = true;
          try {
            this.took(program.source.length * 5);
            if (own) this.loaded(own);
            const code = this.read(program.source, program.path);
            if (this.three) {
              there.set('__doc__', code.doc ?? null);
              there.set('__package__', own?.folder ? name : name.slice(0, Math.max(0, name.lastIndexOf('.'))));
            }
            yield* call(new Fn(code, there));
            there.busy = false;
          } catch (e) {
            this.modules.delete(name);
            this.listed.delete(name);
            throw e;
          }
        } else if (!fits && !this.folder(name)) raise(V.IMPORT_ERROR, this.three ? `no module named '${name}'${above && (above.name === 'os' || !this.folder(above.name)) ? `; '${above.name}' is not a package` : ''}` : `no module named '${path}'`);
        this.modules.set(name, there);
        if (this.three) this.listed.set(name, there);
        above?.set(part, there);
      }
      above = there;
      first ??= there;
    }
    return last ? above : first;
  }
  /** The file on the board that `import` takes. `builtIn`: there is a library with this name. */
  private file(name: string, builtIn: boolean): ReturnType<Disk['module']> {
    if (isInside(name, this.three)) return undefined;
    const found = this.disk.module(name);
    // For Python 3 a folder without `__init__.py` is a module only when there is no other.
    if (found?.bare && builtIn && this.three) return undefined;
    if (found || builtIn) return found;
    // Programs may add folders of their own: `sys.path.append('/modules')`.
    const paths = this.modules.get('sys')?.get('path');
    for (const p of Array.isArray(paths) ? paths : ['/lib']) {
      const there = typeof p === 'string' && p !== '.frozen' ? this.disk.module(name, Disk.path(p, this.disk.home)) : undefined;
      if (there) return there;
    }
    return undefined;
  }
  /** A module takes its place in the memory, like the program itself. */
  private loaded({ path, source }: { path: string; source: string }): void {
    const size = Math.round(source.length * 0.6);
    this.base += size;
    this.used += size;
    textsOf(this.read(source, path), (this.texts ??= textsOf(this.code)));
  }
  /** Whether the program of the person itself is at work, and not a library in between. */
  get mine(): boolean {
    const top = this.frames[this.frames.length - 1];
    return !(top instanceof Frame) || this.own.has(top.code.file);
  }
  /** For functions written in TypeScript that need another module. */
  import(path: string): Value {
    return new Later(this.load(path, true));
  }
  private *from(o: Module, name: string): Steps {
    const v = this.look(o, name);
    if (v !== undefined) return yield* got(v);
    if (this.libraries.has(`${o.name}.${name}`) || this.file(`${o.name}.${name}`, false)) return yield* this.load(`${o.name}.${name}`, true);
    throw new Raised(V.made(V.IMPORT_ERROR, [`can't import name ${name}`], { about: name, of: o }));
  }

  /** `from o import *` of Python 3, when the module says in `__all__` which names it gives away. */
  private *star(o: Module, names: Value, to: Module): Steps {
    for (const name of this.items(names) ?? []) {
      const path = `${o.name}.${String(name)}`;
      to.set(String(name), yield* got(this.look(o, String(name)) ?? (this.libraries.has(path) || this.file(path, false) ? yield* this.load(path, true) : this.attr(o, String(name)))));
    }
    return NOTHING;
  }

  // ---- the machine

  /** Works through instructions until this moment. */
  private execute(until: number): void {
    const { frames } = this;
    while (this.time < until && !this.wait && !this.halted && frames.length > this.floor) {
      const top = frames[frames.length - 1];
      if (!(top instanceof Frame)) return;
      try {
        this.work(top, until);
      } catch (e) {
        this.raised(e);
      }
    }
  }

  /**
   * Works in one call, until another one is on top. That this is a function of its own makes it several times
   * faster: the computer improves a function when it is called often, and leaving a loop inside of one costs much.
   */
  private work(f: Frame, until: number): void {
    const { frames, costs } = this;
    const stops = this.floor === 0 && this.stops.size ? this.stops : undefined;
    const { regs, code } = f;
    const { ops, consts, names } = code;
    const { cells } = f.fn;
    let { time } = this;
    let { pc, sp } = f;
    try {
      while (time < until) {
        const op = ops[pc]!;
        const arg = ops[pc + 1]!;
        pc += 2;
        time += costs[op]!;
        let r: Value;
        // The numbers of Op stand here as they are: only then the computer jumps straight to the right one.
        switch (op) {
          case 0 /* LINE */:
            if ((this.stepping || stops?.has(arg)) && this.floor === 0 && this.own.has(code.file)) {
              this.halted = true;
              f.pc = pc;
              f.sp = sp;
              this.time = time;
              return;
            }
            continue;
          case 1 /* CONST */:
            regs[sp++] = consts[arg];
            continue;
          case 2 /* LOAD */:
            if ((r = regs[arg]) === undefined) unset(code, arg);
            regs[sp++] = r;
            continue;
          case 3 /* STORE */:
            regs[arg] = regs[--sp];
            continue;
          case 4 /* DEL */:
            if (regs[arg] === undefined) unset(code, arg);
            regs[arg] = undefined;
            if (this.kin.size) {
              f.sp = sp;
              this.time = time;
              this.part();
            }
            continue;
          case 5 /* CLOAD */:
            if ((r = (regs[arg] as Cell).v) === undefined) unset(code, arg);
            regs[sp++] = r;
            continue;
          case 6 /* CSTORE */:
            (regs[arg] as Cell).v = regs[--sp];
            continue;
          case 7 /* CDEL */:
            if ((regs[arg] as Cell).v === undefined) unset(code, arg);
            (regs[arg] as Cell).v = undefined;
            continue;
          case 8 /* GLOAD */: {
            const c = cells[arg]!;
            r = c.v === undefined ? c.known : c.v;
            if (r === undefined) raise(V.NAME_ERROR, `name '${code.globals[arg]}' isn't defined`);
            regs[sp++] = r;
            continue;
          }
          case 9 /* GSTORE */:
            cells[arg]!.v = regs[--sp];
            continue;
          case 10 /* GDEL */:
            if (cells[arg]!.v === undefined) raise(V.NAME_ERROR, `name '${code.globals[arg]}' isn't defined`);
            cells[arg]!.v = undefined;
            if (this.kin.size) {
              f.sp = sp;
              this.time = time;
              this.part();
            }
            continue;
          case 11 /* NLOAD */:
            if ((r = f.names!.get(names[arg]!)) !== undefined) {
              regs[sp++] = r;
              pc += 2;
            }
            continue;
          case 12 /* NSTORE */:
            f.names!.set(names[arg]!, regs[--sp]);
            continue;
          case 13 /* NDEL */:
            if (!f.names!.delete(names[arg]!)) raise(V.NAME_ERROR, `name '${names[arg]}' isn't defined`);
            continue;
          case 14 /* ATTR */: {
            const o = regs[--sp];
            const name = names[arg]!;
            if (o instanceof Instance && (r = o.attrs.get(name)) !== undefined) {
              regs[sp++] = r;
              continue;
            }
            if (o instanceof Module && (r = o.cells.get(name)?.v) !== undefined) {
              regs[sp++] = r;
              continue;
            }
            f.pc = pc;
            this.time = time;
            r = this.attr(o, name);
            break;
          }
          case 15 /* SETATTR */: case 16 /* DELATTR */: {
            const o = regs[--sp];
            f.pc = pc;
            this.time = time;
            r = then(op === Op.SETATTR ? this.setAttr(o, names[arg]!, regs[--sp]) : this.delAttr(o, names[arg]!), nothing);
            break;
          }
          case 17 /* INDEX */: {
            const key = regs[--sp];
            const o = regs[--sp];
            if (typeof key === 'number' && Array.isArray(o) && key >= 0 && key < o.length) {
              regs[sp++] = o[key];
              continue;
            }
            f.pc = pc;
            this.time = time;
            r = getItem(this, o, key);
            break;
          }
          case 18 /* SETINDEX */: {
            const key = regs[--sp];
            const o = regs[--sp];
            const v = regs[--sp];
            if (typeof key === 'number' && Array.isArray(o) && key >= 0 && key < o.length) {
              o[key] = v;
              continue;
            }
            f.pc = pc;
            this.time = time;
            r = then(setItem(this, o, key, v), nothing);
            break;
          }
          case 19 /* DELINDEX */: {
            const key = regs[--sp];
            f.pc = pc;
            this.time = time;
            r = then(delItem(this, regs[--sp], key), nothing);
            break;
          }
          case 20 /* SLICE */:
            sp -= 3;
            regs[sp] = new V.Slice(regs[sp], regs[sp + 1], regs[sp + 2]);
            sp++;
            continue;
          case 21 /* ADD */: case 22 /* SUB */: case 23 /* MUL */: case 24 /* DIV */: case 25 /* FLOOR */: case 26 /* MOD */: case 27 /* POW */: case 28 /* MATMUL */: case 29 /* AND */: case 30 /* OR */: case 31 /* XOR */: case 32 /* SHL */: case 33 /* SHR */: {
            const b = regs[--sp];
            const a = regs[--sp];
            if (typeof a === 'number' && typeof b === 'number') {
              // The usual cases in short. The rest is in operate.ts.
              if (op === Op.ADD) r = a + b;
              else if (op === Op.SUB) r = a - b;
              else if (op === Op.MUL) r = a * b + 0;
              else r = NaN;
              if (Number.isSafeInteger(r)) {
                regs[sp++] = r;
                continue;
              }
            } else if (a instanceof Float && b instanceof Float && op <= Op.MUL) {
              this.used += 16;
              regs[sp++] = new Float(op === Op.ADD ? a.v + b.v : op === Op.SUB ? a.v - b.v : a.v * b.v);
              continue;
            }
            f.pc = pc;
            this.time = time;
            r = binary(this, op, arg === 1, a, b);
            break;
          }
          case 34 /* LT */: case 35 /* GT */: case 36 /* LE */: case 37 /* GE */: case 38 /* EQ */: case 39 /* NE */: {
            const b = regs[--sp];
            const a = regs[--sp];
            if (typeof a === 'number' && typeof b === 'number') {
              regs[sp++] = op === Op.LT ? a < b : op === Op.GT ? a > b : op === Op.LE ? a <= b : op === Op.GE ? a >= b : op === Op.EQ ? a === b : a !== b;
              continue;
            }
            f.pc = pc;
            f.sp = sp;
            this.time = time;
            r = compare(this, op, a, b);
            break;
          }
          case 40 /* IN */: {
            const box = regs[--sp];
            const item = regs[--sp];
            f.pc = pc;
            f.sp = sp;
            this.time = time;
            r = contains(this, box, item);
            if (arg) r = then(r, opposite);
            break;
          }
          case 41 /* IS */: {
            const b = regs[--sp];
            const a = regs[--sp];
            regs[sp++] = same(a, b) !== (arg === 1);
            continue;
          }
          case 42 /* NOT */:
            r = regs[sp - 1];
            regs[sp - 1] = !(typeof r === 'boolean' ? r : ((f.pc = pc), (this.time = time), (r = truth(this, r)), (time = this.time), r));
            continue;
          case 43 /* NEG */: case 44 /* POS */: case 45 /* INV */: {
            const a = regs[--sp];
            if (typeof a === 'number' && op === Op.NEG) {
              regs[sp++] = 0 - a;
              continue;
            }
            f.pc = pc;
            this.time = time;
            r = unary(this, op, a);
            break;
          }
          case 46 /* JMP */:
            pc = arg;
            continue;
          case 47 /* JZ */: case 48 /* JNZ */: case 49 /* JZK */: case 50 /* JNZK */: {
            r = regs[--sp];
            let yes: boolean;
            if (typeof r === 'boolean') yes = r;
            else if (typeof r === 'number') yes = r !== 0;
            else {
              f.pc = pc;
              f.sp = sp;
              this.time = time;
              yes = truth(this, r);
              time = this.time;
            }
            if (yes === (op === Op.JNZ || op === Op.JNZK)) {
              pc = arg;
              if (op >= Op.JZK) sp++;
            }
            continue;
          }
          case 51 /* CALL */: {
            const at = sp - arg - 1;
            let fn = regs[at];
            let self: Value | undefined;
            if (fn instanceof Bound) {
              self = fn.self;
              fn = fn.fn;
            }
            f.pc = pc;
            f.sp = at;
            this.time = time;
            if (fn instanceof Fn) {
              const g = this.bind(fn, self, regs, at + 1, arg);
              if (g.code.kind === 'function') {
                this.enter(g);
                return;
              }
              r = new Gen(g);
            } else if (fn instanceof Native) r = this.native(fn, self, regs, at + 1, arg);
            else {
              r = this.start(fn, self === undefined ? regs.slice(at + 1, sp) : [self, ...regs.slice(at + 1, sp)]);
              if (r === PENDING) return;
            }
            sp = at;
            break;
          }
          case 52 /* CALLK */: case 53 /* CALLX */: {
            let args: Value[];
            const named = new Map<string, Value>();
            if (op === Op.CALLK) {
              const { count, names: list } = consts[arg] as { count: number; names: string[] };
              sp -= count;
              const by = count - list.length;
              args = regs.slice(sp, sp + by);
              for (let i = 0; i < list.length; i++) named.set(list[i]!, regs[sp + by + i]);
            } else {
              if (arg) for (const [k, v] of (regs[--sp] as Dict).map.values()) named.set(k as string, v);
              args = regs[--sp] as Value[];
            }
            const fn = regs[--sp];
            f.pc = pc;
            f.sp = sp;
            this.time = time;
            r = this.start(fn, args, named.size ? named : undefined);
            if (r === PENDING) return;
            break;
          }
          case 54 /* RET */: {
            r = regs[--sp];
            f.pc = pc;
            this.time = time;
            if (code.kind === 'module') this.last = f.spot;
            this.leave();
            if (code.kind === 'function' && !f.then) {
              const below = frames[frames.length - 1];
              if (below instanceof Frame) {
                below.regs[below.sp++] = r;
                if (f.made) this.part();
                return;
              }
            }
            if (f.gen) {
              f.gen.frame = undefined;
              f.gen.running = false;
              this.result = r;
              r = DONE;
            } else if (f.then) {
              r = f.then(r);
              if (r instanceof Later) r = this.later(r);
            }
            if (r !== PENDING) this.give(r);
            if (f.made) this.part();
            return;
          }
          case 55 /* MAKE */: {
            const c = consts[arg] as Code;
            sp -= c.defaults + c.named.length;
            regs[sp] = this.function(f, c, sp);
            sp++;
            continue;
          }
          case 56 /* CLASS */: {
            const named = arg >= 65536 ? (regs[--sp] as Dict) : undefined;
            const count = arg & 65535;
            sp -= count;
            f.pc = pc;
            f.sp = sp - 1;
            this.time = time;
            this.body(regs[sp - 1] as Fn, regs.slice(sp, sp + count), named);
            return;
          }
          case 57 /* LIST */: case 58 /* TUPLE */: case 59 /* SET */: {
            sp -= arg;
            const items = regs.slice(sp, sp + arg);
            this.used += 16 + 4 * arg;
            regs[sp++] = op === Op.LIST ? items : op === Op.TUPLE ? new Tuple(items) : ((f.pc = pc), (this.time = time), new V.PySet(items));
            continue;
          }
          case 60 /* DICT */: {
            sp -= 2 * arg;
            f.pc = pc;
            this.time = time;
            const d = new Dict();
            for (let i = sp; i < sp + 2 * arg; i += 2) d.set(regs[i], regs[i + 1]);
            this.used += 24 + 8 * arg;
            regs[sp++] = d;
            continue;
          }
          case 61 /* ADDITEM */:
            r = regs[--sp];
            (regs[sp - 1 - arg] as Value[]).push(r);
            this.used += 4;
            continue;
          case 62 /* ADDSET */:
            r = regs[--sp];
            f.pc = pc;
            this.time = time;
            (regs[sp - 1 - arg] as V.PySet).add(r);
            this.used += 4;
            continue;
          case 63 /* ADDPAIR */:
            sp -= 2;
            f.pc = pc;
            this.time = time;
            (regs[sp - 1 - arg] as Dict).set(regs[sp], regs[sp + 1]);
            this.used += 8;
            continue;
          case 64 /* EXTEND */: {
            r = regs[--sp];
            f.pc = pc;
            this.time = time;
            r = this.extend(regs[sp - 1] as Value[] | V.PySet, r);
            break;
          }
          case 65 /* MERGE */: {
            const more = V.bare(regs[--sp]);
            const into = regs[sp - 1] as Dict;
            f.pc = pc;
            if (!(more instanceof Dict)) raise(V.TYPE_ERROR, `'${nameOf(more)}' object isn't a mapping`);
            for (const [k, v] of more.map.values()) {
              if (this.three && arg && typeof k !== 'string') raise(V.TYPE_ERROR, 'keywords must be strings');
              if (arg && into.has(k)) raise(V.TYPE_ERROR, `function got multiple values for argument '${str(k)}'`);
              into.set(k, v);
            }
            continue;
          }
          case 66 /* ASTUPLE */:
            regs[sp - 1] = new Tuple(regs[sp - 1] as Value[]);
            continue;
          case 67 /* UNPACK */: case 68 /* UNPACKX */: {
            r = regs[--sp];
            f.pc = pc;
            this.time = time;
            const items = this.items(r);
            const [before, after] = op === Op.UNPACK ? [arg, 0] : [arg >> 8, arg & 255];
            if (!items) {
              // The values have to be worked out first. Then this instruction comes once more.
              pc -= 2;
              r = new Later(this.some(r, op === Op.UNPACK ? arg + 1 : Infinity));
              break;
            }
            const n = items.length;
            if (n < before + after) V.told(V.VALUE_ERROR, `need more than ${n} values to unpack`, `${op === Op.UNPACK ? '' : 'at least '}${before + after}`);
            if (op === Op.UNPACK) {
              if (n > arg) raise(V.VALUE_ERROR, `too many values to unpack (expected ${arg})`);
              for (let i = n; i > 0; ) regs[sp++] = items[--i];
            } else {
              for (let i = n; i > n - after; ) regs[sp++] = items[--i];
              regs[sp++] = items.slice(before, n - after);
              for (let i = before; i > 0; ) regs[sp++] = items[--i];
            }
            continue;
          }
          case 69 /* ITER */:
            f.pc = pc;
            this.time = time;
            r = this.iterate(regs[--sp]);
            break;
          case 70 /* NEXT */: {
            const it = regs[sp - 1];
            if (it instanceof RangeIter || it instanceof ListIter) r = it.next();
            else {
              f.pc = pc;
              f.sp = sp;
              this.time = time;
              r = this.resume(it, null, undefined);
              ({ time } = this);
              if (r === PENDING) return;
            }
            if (r === DONE) {
              sp--;
              pc = arg;
            } else {
              regs[sp++] = r;
              // The next instruction is only for values that come later.
              pc += 2;
            }
            if (this.wait) {
              f.pc = pc;
              f.sp = sp;
              return;
            }
            continue;
          }
          case 71 /* ENDFOR */:
            if (regs[sp - 1] === DONE) {
              sp -= 2;
              pc = arg;
            }
            continue;
          case 72 /* POP */:
            sp--;
            if (arg === 1 && regs[sp] instanceof Gen) era.lost(this, regs[sp] as Gen);
            continue;
          case 73 /* DUP */:
            regs[sp] = regs[sp - 1];
            sp++;
            continue;
          case 74 /* DUP2 */:
            regs[sp] = regs[sp - 2];
            regs[sp + 1] = regs[sp - 1];
            sp += 2;
            continue;
          case 75 /* SWAP */:
            r = regs[sp - 1];
            regs[sp - 1] = regs[sp - 2];
            regs[sp - 2] = r;
            continue;
          case 76 /* ROT3 */:
            r = regs[sp - 1];
            regs[sp - 1] = regs[sp - 2];
            regs[sp - 2] = regs[sp - 3];
            regs[sp - 3] = r;
            continue;
          case 78 /* SEND */:
            r = regs[--sp];
            f.pc = pc;
            f.sp = sp;
            this.time = time;
            r = this.resume(regs[sp - 1], r, undefined);
            if (r === PENDING) return;
            break;
          case 79 /* ENDSEND */: case 77 /* YIELD */:
            if (op === Op.ENDSEND) {
              if (regs[sp - 1] === DONE) {
                sp -= 2;
                regs[sp++] = this.result;
                continue;
              }
              // Passes the value on, which is what a yield does.
              pc = arg;
            }
            r = regs[--sp];
            if (op === Op.YIELD && arg === 1) r = new Handed(r);
            f.pc = pc;
            f.sp = sp;
            this.time = time;
            f.gen!.running = false;
            this.leave();
            this.give(r);
            return;
          case 80 /* AWAIT */: {
            const o = regs[--sp];
            f.pc = pc;
            this.time = time;
            r = arg === 0 ? this.iterate(o) : arg === 1 ? new Later(call(this.attr(o, '__aiter__'))) : new Later(this.nextOf(o));
            break;
          }
          case 81 /* RAISE */: {
            if (arg === 0) {
              const exc = this.three ? this.handled : undefined;
              if (exc) throw new Raised(exc);
              raise(V.RUNTIME_ERROR, 'No active exception to reraise');
            }
            sp -= arg;
            r = regs[sp];
            if (this.three && arg === 2) {
              f.pc = pc;
              r = new Later(raising(r, regs[sp + 1]));
              break;
            }
            if (r instanceof Exc) throw new Raised(r);
            if (r instanceof Class && KNOWN.has(r) && r.is(V.BASE_EXCEPTION)) raise(r);
            f.pc = pc;
            r = new Later(raising(r));
            break;
          }
          case 82 /* RERAISE */: {
            const exc = regs[--sp] as Exc;
            exc.again = true;
            throw new Raised(exc);
          }
          case 83 /* MATCH */: {
            const cls = regs[--sp];
            regs[sp - 1] = matches(regs[sp - 1] as Exc, cls);
            continue;
          }
          case 84 /* TYPEOF */:
            regs[sp - 1] = typeOf(regs[sp - 1]);
            continue;
          case 85 /* WITH */: {
            const o = regs[sp - 1];
            f.pc = pc;
            this.time = time;
            regs[sp - 1] = this.attr(o, arg ? '__aexit__' : '__exit__');
            const enter = this.look(o, arg ? '__aenter__' : '__enter__');
            r = enter === undefined ? o : new Later(call(enter));
            break;
          }
          case 86 /* IMPORT */: {
            const path = names[arg]!;
            f.pc = pc;
            this.time = time;
            r = new Later(path.endsWith('|') ? this.load(path.slice(0, -1), true) : this.load(path, false));
            break;
          }
          case 87 /* FROM */: {
            const o = regs[sp - 1] as Module;
            f.pc = pc;
            this.time = time;
            r = o.get(names[arg]!) ?? new Later(this.from(o, names[arg]!));
            break;
          }
          case 88 /* STAR */: {
            const o = regs[--sp] as Module;
            const list = this.three ? o.get('__all__') : undefined;
            if (list === undefined) {
              for (const [k, c] of o.cells) if (!k.startsWith('_') && c.v !== undefined) f.fn.module.set(k, c.v);
              continue;
            }
            f.pc = pc;
            this.time = time;
            r = new Later(this.star(o, list, f.fn.module));
            break;
          }
          case 89 /* FORMAT */: {
            const how = regs[--sp] as string;
            const v = regs[--sp];
            f.pc = pc;
            f.sp = sp;
            this.time = time;
            this.took(writing([v]));
            r = this.text(format(arg === 1 ? repr(v) : arg === 2 ? str(v) : v, how));
            break;
          }
          case 90 /* JOIN */:
            sp -= arg;
            r = regs.slice(sp, sp + arg).join('');
            this.used += 17 + (r as string).length;
            regs[sp++] = r;
            continue;
          case 91 /* BOX */:
            regs[arg] = new Cell();
            continue;
          case 92 /* SUPER */: {
            const self = arg >= 65536 ? (regs[arg - 65536] as Cell).v : regs[arg];
            const cls = f.fn.home?.cls;
            if (!cls) raise(V.RUNTIME_ERROR, "super(): can't find self");
            regs[sp++] = new V.Super(cls!, self);
            continue;
          }
          case 93 /* SHOW */:
            r = regs[--sp];
            f.pc = pc;
            f.sp = sp;
            this.time = time;
            if (r !== null) this.print(`${repr(r)}\n`);
            ({ time } = this);
            continue;
          case 94 /* ANNEXT */: {
            const exc = regs[--sp] as Exc;
            if (!exc.cls.is(V.STOP_ASYNC_ITERATION)) {
              exc.again = true;
              throw new Raised(exc);
            }
            sp--;
            pc = arg;
            continue;
          }
          default:
            throw new Error(`instruction ${op}`);
        }
        // What was not worked out right here. It may come later, or the program may have to wait now.
        if (r instanceof Later) {
          f.pc = pc;
          f.sp = sp;
          r = this.later(r);
          if (r === PENDING) return;
        }
        ({ time } = this);
        if (r !== NOTHING) regs[sp++] = r === undefined ? null : r;
        if (this.wait) {
          f.pc = pc;
          f.sp = sp;
          return;
        }
      }
      f.pc = pc;
      f.sp = sp;
      this.time = time;
    } catch (e) {
      f.pc = pc;
      this.time = Math.max(this.time, time);
      throw e;
    }
  }

  // What `work` leaves to others. A function inside of it that looks at its variables would make all of it slow.

  /** Makes a function, with the values for its parameters that lie on the stack from `at` on. */
  private function(f: Frame, c: Code, at: number): Fn {
    const { regs } = f;
    const late = at + c.defaults;
    const fn = new Fn(c, f.fn.module, regs.slice(at, late), c.named.length ? new Map(c.named.map((k, i) => [k, regs[late + i]])) : undefined, c.closure.map((i) => regs[i] as Cell));
    fn.home = f.home ?? f.fn.home;
    this.used += 32;
    return fn;
  }
  /** Starts the body of a class. */
  private body(body: Fn, bases: Value[], named?: Dict): void {
    const g = this.bind(body, undefined, [], 0, 0);
    const attrs = (g.names = new Map<string, Value>([['__module__', body.module.name]]));
    const home = (g.home = {});
    if (this.three) attrs.set('__doc__', body.code.doc ?? null);
    g.then = () => this.type(body.code.name, bases, attrs, home, new Map([...(named?.map.values() ?? [])].map(([k, v]) => [k as string, v])));
    this.enter(g);
  }
  private extend(into: Value[] | V.PySet, from: Value): Value {
    return this.all(from, (items) => {
      for (const v of items) into instanceof V.PySet ? into.add(v) : into.push(v);
      return NOTHING;
    });
  }
  private *nextOf(o: Value): Steps {
    return yield* got(this.iterate(yield* call(this.attr(o, '__anext__'))));
  }

  /** Calls a function written in TypeScript with values that lie on the stack. */
  private native(fn: Native, self: Value | undefined, regs: readonly Value[], at: number, count: number): Value {
    // `list.append(self, v)` in a class made from list, which some write instead of `super().append(v)`.
    if (self === undefined && count && underneath(fn, regs[at])) return this.native(fn, regs[at], regs, at + 1, count - 1);
    // The attributes belong to the object itself, not to the list or dict in it.
    return self instanceof Instance && self.native !== undefined && !fn.way.name.includes('attr') ? this.whole(this.reach(fn, self.native, regs, at, count), self) : this.reach(fn, self, regs, at, count);
  }
  private reach(fn: Native, self: Value | undefined, regs: readonly Value[], at: number, count: number): Value {
    this.time += NATIVE * this.slow;
    const { way } = fn;
    const run = fn.run as (m: Runner, ...values: Value[]) => Value;
    const given = self === undefined ? count : count + 1;
    if (given === way.positional && given === way.params.length && !way.more && !way.moreNamed) {
      if (count === 0) return self === undefined ? run(this) : run(this, self);
      if (count === 1) return self === undefined ? run(this, regs[at]) : run(this, self, regs[at]);
    }
    const args = regs.slice(at, at + count);
    if (self !== undefined) args.unshift(self);
    const all = ordered(way, args, undefined);
    switch (all.length) {
      case 1: return run(this, all[0]);
      case 2: return run(this, all[0], all[1]);
      case 3: return run(this, all[0], all[1], all[2]);
      default: return run(this, ...all);
    }
  }

  /** Up to so many values of something that has to work for them. */
  private *some(v: Value, count: number): Steps {
    const it = yield* got(this.iterate(v));
    const out: Value[] = [];
    while (out.length < count) {
      const x = yield new Resume(it);
      if (x === DONE) break;
      out.push(x);
    }
    return new Tuple(out);
  }
}

const unset = (code: Code, slot: number): never => {
  throw new Raised(V.made(V.NAME_ERROR, ['local variable referenced before assignment'], { about: code.locals[slot] }));
};

/** An exception, and those that were being handled when it came. */
const chain = (exc: Exc | undefined): Set<Exc> => {
  const all = new Set<Exc>();
  for (let e = exc; e && !all.has(e); e = e.context) all.add(e);
  return all;
};

/** `Dog.bark` for a function that stands in a class. */
export const qualified = (fn: Fn): string => {
  const { name } = fn.code;
  const cls = fn.home?.cls;
  const there = cls?.attrs.get(name);
  return there !== undefined && !(there instanceof Fn && there !== fn) ? `${cls!.name}.${name}` : name;
};
/** What is wrong with the values of a call, in the words of Python 3. */
function unfit(fn: Fn, given: number, named: Named | undefined): string | undefined {
  const { params, positional, defaults, star, stars } = fn.code;
  const all = [...params].slice(0, positional);
  for (const k of named?.keys() ?? []) {
    const i = params.indexOf(k);
    if (i < 0 && stars < 0) return `got an unexpected keyword argument '${k}'`;
    if (i >= 0 && i < Math.min(given, positional)) return `got multiple values for argument '${k}'`;
  }
  if (given > positional && star < 0) {
    const least = positional - defaults;
    return `takes ${defaults ? `from ${least} to ${positional}` : positional} positional argument${positional === 1 && !defaults ? '' : 's'} but ${given} ${given === 1 ? 'was' : 'were'} given`;
  }
  const missing = all.filter((p, i) => i >= given && i < positional - defaults && !named?.has(p));
  const late = missing.length ? missing : params.slice(positional).filter((p) => !named?.has(p) && fn.named?.get(p) === undefined);
  if (!late.length) return undefined;
  const list = late.map((n) => `'${n}'`);
  return `missing ${late.length} required ${missing.length ? 'positional' : 'keyword-only'} argument${late.length > 1 ? 's' : ''}: ${list.length < 3 ? list.join(' and ') : `${list.slice(0, -1).join(', ')}, and ${list.at(-1)!}`}`;
}

const nothing = (): Value => NOTHING;
const opposite = (v: Value): Value => !v;

/** Whether an exception is one of those that stand behind `except`. */
function matches(exc: Exc, cls: Value): boolean {
  if (cls instanceof Class) return exc.cls.is(cls);
  return cls instanceof Tuple ? cls.items.some((c) => matches(exc, c)) : raise(V.TYPE_ERROR, 'exceptions must derive from BaseException');
}

/** `a is b` */
const same = (a: Value, b: Value): boolean => a === b;

/** `cause`: what stands behind `from`. */
function* raising(v: Value, cause?: Value): Steps {
  const exc = v instanceof Class && v.is(V.BASE_EXCEPTION) ? yield* call(v) : v;
  if (!(exc instanceof Exc)) raise(V.TYPE_ERROR, 'exceptions must derive from BaseException');
  if (cause !== undefined) (exc as Exc).cause = (cause instanceof Class ? yield* call(cause) : cause) as Exc | null;
  throw new Raised(exc as Exc);
}

/** Classes that every program knows. Nothing can be added to them. */
const KNOWN = new Set<Class>(Object.values(V).filter((v) => v instanceof Class));
/** Libraries that a file with the same name does not replace. */
/** Libraries that are programs in Python on a real board, with settings that programs change: `ntptime.host = ...`. */
const LOOSE = new Set(['ntptime']);

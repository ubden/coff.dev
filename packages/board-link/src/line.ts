import { indexOf, join } from './bytes.ts';
import { gone, silent, stopped, type BoardTrouble } from './trouble.ts';

/** The two wires of a serial port that a board uses to start again. True: the wire is switched on, which means low for the chip. */
export interface Signals {
  dtr?: boolean;
  rts?: boolean;
}

/** What carries bytes to a board and back. It is given from outside: a browser, the installed program or a test has one of its own. */
export interface Cable {
  /** `heard` gets what the board sends. `gone`: the board left by itself. Both wires are switched on afterwards. */
  open(heard: (bytes: Uint8Array) => void, gone: () => void, speed: number): Promise<void>;
  /** Fails with the word `stuck` when the board is there but takes no more. */
  write(bytes: Uint8Array): Promise<void>;
  setSignals(signals: Signals): Promise<void>;
  /** The line stays open, and the board does not start again. */
  setSpeed(speed: number): Promise<void>;
  close(): Promise<void>;
}

/** How far the work is. `all` is 0 while nobody knows. */
export interface Step {
  doing: 'connect' | 'erase' | 'read' | 'write' | 'check';
  done: number;
  all: number;
}
export type Progress = (step: Step) => void;

export interface LineOptions {
  /** Stops the work between two steps. */
  signal?: AbortSignal | undefined;
  /** All waiting times are made longer or shorter by this. Tests are in a hurry. */
  pace?: number;
}

/** Nobody needs more than this at once. A board that never stops talking must not fill the memory. */
const MOST = 4_000_000;
/** A board that has not taken a piece after so many milliseconds will not take it any more. */
const TAKES = 10_000;

/** An open line with the bytes that came in and were not read yet. */
export class Line {
  readonly cable: Cable;
  /** Bytes a second, ten bits each. */
  speed = 0;
  /** Gets everything that comes in, for somebody who wants to look at it too. */
  ear: ((bytes: Uint8Array) => void) | undefined;
  /** How many bytes came in since the line was opened. */
  came = 0;
  /** Called when the board leaves by itself. */
  left: (() => void) | undefined;
  private signal: AbortSignal | undefined;
  private readonly pace: number;
  private parts: Uint8Array[] = [];
  private waiting: (() => void) | undefined;
  private lost = false;
  private tidying = false;

  constructor(cable: Cable, { signal, pace = 1 }: LineOptions = {}) {
    [this.cable, this.pace] = [cable, pace];
    this.watch(signal);
  }

  /** The next piece of work has a stop button of its own. */
  watch(signal: AbortSignal | undefined): void {
    this.signal = signal;
    this.tidying = false;
    signal?.addEventListener('abort', () => this.wake());
  }

  async open(speed: number): Promise<void> {
    this.guard();
    this.parts = [];
    this.lost = false;
    this.speed = speed;
    await this.cable.open(
      (bytes) => {
        this.came += bytes.length;
        this.parts.push(bytes.slice());
        while (this.parts.length > 1 && this.parts.reduce((n, p) => n + p.length, 0) > MOST) this.parts.shift();
        this.ear?.(bytes);
        this.wake();
      },
      () => {
        this.lost = true;
        this.wake();
        this.left?.();
      },
      speed,
    );
  }

  /** Closes the line. It never fails: the cable may be out. */
  async close(): Promise<void> {
    await this.cable.close().catch(() => undefined);
  }

  private wake(): void {
    const { waiting } = this;
    this.waiting = undefined;
    waiting?.();
  }

  /** From now on a pressed stop does not end anything more. For the last steps, which leave the board in order. */
  tidy(): void {
    this.tidying = true;
  }

  /** Ends the work when somebody pressed stop or pulled the cable. */
  guard(): void {
    if (this.signal?.aborted && !this.tidying) throw stopped();
    if (this.lost) throw gone();
  }

  /** The moment in so many milliseconds. */
  in(ms: number): number {
    return performance.now() + ms * this.pace;
  }

  /** Waits for the next bytes. False: the time is over. */
  private async next(until: number): Promise<boolean> {
    this.guard();
    const left = until - performance.now();
    if (left <= 0) return false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await new Promise<void>((done) => {
      this.waiting = done;
      timer = setTimeout(done, left);
    });
    clearTimeout(timer);
    this.waiting = undefined;
    this.guard();
    return true;
  }

  private all(): Uint8Array {
    if (this.parts.length !== 1) this.parts = [join(this.parts)];
    return this.parts[0]!;
  }

  private take(n: number): Uint8Array {
    const all = this.all();
    this.parts = [all.subarray(n)];
    return all.subarray(0, n);
  }

  /** Does nothing for some milliseconds. */
  async rest(ms: number): Promise<void> {
    const until = this.in(ms);
    while (await this.next(until));
  }

  /** A board can leave bytes lying in the cable for ever. A pressed stop, a pulled cable and the time end that too. */
  async write(bytes: ArrayLike<number>): Promise<void> {
    this.guard();
    let over: { trouble?: BoardTrouble } | undefined;
    const done = (how: typeof over) => ((over = how), this.wake());
    this.cable.write(bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes)).then(
      () => done({}),
      (e: unknown) => done({ trouble: e === 'stuck' ? silent() : gone() }),
    );
    const until = this.in(TAKES);
    while (!over) if (!(await this.next(until)) && !over) throw silent();
    if (over.trouble) throw over.trouble;
  }

  async signals(signals: Signals): Promise<void> {
    this.guard();
    await this.cable.setSignals(signals).catch(() => undefined);
  }

  async setSpeed(speed: number): Promise<void> {
    this.guard();
    try {
      await this.cable.setSpeed(speed);
    } catch {
      throw gone();
    }
    this.speed = speed;
  }

  /** Something came in that nobody has read yet. */
  get waits(): boolean {
    return this.all().length > 0;
  }

  /** Exactly so many bytes. */
  async read(n: number, ms: number): Promise<Uint8Array> {
    const until = this.in(ms);
    while (this.all().length < n) if (!(await this.next(until)) && this.all().length < n) throw silent();
    return this.take(n);
  }

  /** Everything up to these bytes, with them. */
  async until(end: ArrayLike<number>, ms: number): Promise<Uint8Array> {
    const until = this.in(ms);
    for (;;) {
      const at = indexOf(this.all(), end);
      if (at >= 0) return this.take(at + end.length);
      if (!(await this.next(until)) && indexOf(this.all(), end) < 0) throw silent();
    }
  }

  /** What is there, or the next that comes. Empty: nothing came in this time. */
  async some(ms: number): Promise<Uint8Array> {
    const until = this.in(ms);
    while (!this.all().length && (await this.next(until)));
    return this.take(this.all().length);
  }

  /** Waits until the board is silent for `ms`, at most `most`, and gives what it said until then. */
  async quiet(ms: number, most = ms * 10): Promise<Uint8Array> {
    const end = this.in(most);
    const parts: Uint8Array[] = [];
    while (performance.now() < end) {
      const piece = await this.some(ms);
      if (!piece.length) break;
      parts.push(piece);
    }
    return join(parts);
  }

  /** Forgets what came in and was not read. */
  drop(): void {
    this.parts = [];
  }
}

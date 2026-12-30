import { Registers, word } from './measure-registers.ts';

const DEGREE = Math.PI / 180;
/** Counts for one degree per second in its four ranges. */
const TURNS = [131, 65.5, 32.8, 16.4];
/** One step of the threshold for movements, in g. */
const JOLT = 0.032;

/** Seconds without another change after which it no longer turns. */
const STILL = 0.03;
/** Nothing turns faster than this many degrees a second: somebody moved a slider or put a robot back on its feet. */
const FASTEST = 2000;

/** The MPU-6050: feels where down is and how fast it turns. */
export class Mpu6050 extends Registers {
  private seen = 0;
  private began = 0;
  /** What it felt the last time, and whether it has moved since a program asked. */
  private rest: readonly number[] = [];
  private moved = false;
  /** Roll and pitch at the last change, when that was, and how fast both changed. */
  private lean: readonly number[] = [];
  private leaned = 0;
  private turns: readonly number[] = [0, 0];

  override start(): void {
    // It sleeps until a program wakes it up.
    this.fresh({ 0x6b: 0x40, 0x75: 0x68 });
    // The pin for alarms rests at 0 and does not hang in the air.
    if (this.site.item.pins.some((p) => p.id === 'INT')) this.site.drive('INT', 'low');
    this.began = this.site.now();
    this.seen = 0;
    this.rest = this.pull;
    this.moved = false;
    this.lean = this.leans;
    this.leaned = this.began;
    this.turns = [0, 0];
  }

  private get leans(): number[] {
    return [this.site.sense('roll'), this.site.sense('pitch')];
  }

  /** Lying still it only feels what keeps it from falling: one g upwards. */
  private get pull(): number[] {
    const roll = this.site.sense('roll') * DEGREE;
    const pitch = this.site.sense('pitch') * DEGREE;
    return [-Math.sin(pitch), Math.sin(roll) * Math.cos(pitch), Math.cos(roll) * Math.cos(pitch)];
  }

  /** Somebody tilts it. */
  override feel(): void {
    const { pull, rest, memory, leans, lean } = this;
    this.rest = pull;
    const passed = this.site.now() - this.leaned;
    if (passed > 1e-3 && leans.some((at, i) => at !== lean[i])) {
      const turns = leans.map((at, i) => (((at - lean[i]! + 540) % 360) - 180) / passed);
      this.turns = turns.some((t) => Math.abs(t) > FASTEST) ? [0, 0] : turns;
      this.lean = leans;
      this.leaned += passed;
    }
    if (!this.asleep && memory[0x38]! & 0x40 && pull.some((g, i) => Math.abs(g - rest[i]!) > memory[0x1f]! * JOLT)) this.moved = true;
  }

  private get asleep(): boolean {
    return (this.memory[0x6b]! & 0x40) !== 0;
  }

  /** Measurements since it woke up. */
  private get count(): number {
    const filter = this.memory[0x1a]! & 7;
    const hertz = (filter === 0 || filter === 7 ? 8000 : 1000) / (1 + this.memory[0x19]!);
    return this.asleep ? this.seen : Math.floor((this.site.now() - this.began) * hertz);
  }

  private measure(): void {
    if (this.asleep) return;
    const { site, memory } = this;
    const perG = 16384 >> ((memory[0x1c]! >> 3) & 3);
    const perDegree = TURNS[(memory[0x1b]! >> 3) & 3]!;
    this.pull.forEach((g, i) => this.pair(0x3b + 2 * i, word(g * perG)));
    this.pair(0x41, word((site.sense('celsius') - 36.53) * 340));
    const [x = 0, y = 0] = site.now() - this.leaned < STILL ? this.turns : [];
    [x, y, site.sense('spin')].forEach((speed, i) => this.pair(0x43 + 2 * i, word(speed * perDegree)));
  }

  protected override write(at: number, byte: number): void {
    // The measured values and the name of the chip cannot be changed.
    if ((at >= 0x3a && at <= 0x48) || at === 0x75) return;
    if (at === 0x6b) {
      if (byte & 0x80) return this.start();
      // The last values stay while it sleeps.
      if (byte & 0x40) this.measure();
      else if (this.asleep) {
        this.began = this.site.now();
        this.seen = 0;
      }
    }
    if (at === 0x68) return;
    this.memory[at] = byte;
  }

  protected override read(at: number): number {
    if (at === 0x3a) {
      const { count } = this;
      const fresh = count > this.seen;
      this.seen = count;
      const moved = this.moved ? 0x40 : 0;
      // Reading clears it.
      this.moved = false;
      return moved | (fresh ? 1 : 0);
    }
    if (at >= 0x3b && at <= 0x48) this.measure();
    return this.memory[at]!;
  }
}

/** Beats of the clock in one PWM pulse of the AS5600: 128 at the start, 4095 for the angle, 128 at the end. */
const BEATS = 4351;

/** The AS5600: feels the angle of a magnet above it. */
export class As5600 extends Registers {
  private readonly turns = this.site.item.pins.find((p) => p.id === 'DIR')?.id;
  /** Pairs that a program can read again and again without saying where. */
  private held = -1;

  override start(): void {
    // The strength of its amplifier. The middle of the range says that the magnet has the right distance.
    this.fresh({ 0x1a: 64 });
  }

  /** The angle as it is, 4096 steps for one turn. */
  private get raw(): number {
    const steps = Math.round((this.site.sense('magnet') / 360) * 4096);
    const back = this.turns !== undefined && (this.site.level(this.turns) ?? 0) > 0.5;
    return (back ? -steps : steps) & 4095;
  }

  private at(place: number): number {
    return ((this.memory[place]! & 15) << 8) | this.memory[place + 1]!;
  }

  /** The angle within the part of the turn that a program chose. */
  private get angle(): number {
    const [from, to, most] = [this.at(1), this.at(3), this.at(5)];
    const span = to ? (to - from) & 4095 : most;
    const way = (this.raw - from) & 4095;
    if (!span) return way;
    if (way <= span) return Math.min(4095, Math.floor((way * 4096) / span));
    // Outside it stays at the nearer end.
    return way < (span + 4096) / 2 ? 4095 : 0;
  }

  protected override write(at: number, byte: number): void {
    if (at >= 1 && at <= 8) this.memory[at] = byte;
    this.feel();
  }

  protected override read(at: number): number {
    if (at === 0x0b) return 0x20;
    this.pair(0x0c, this.raw);
    this.pair(0x0e, this.angle);
    return this.memory[at]!;
  }

  override receive(bytes: readonly number[]): boolean {
    this.held = [0x0c, 0x0e, 0x1b].find((at) => at === bytes[0]) ?? -1;
    return super.receive(bytes);
  }
  protected override next(at: number): number {
    return at === this.held + 1 ? this.held : (at + 1) & 255;
  }

  override feel(): void {
    const out = this.job('out');
    if (out === undefined) return;
    const { site, angle } = this;
    const power = Math.max(...site.item.pins.filter((p) => p.kind === 'supply').map((p) => site.volts(p.id) ?? 0));
    const how = (this.memory[8]! >> 4) & 3;
    if (how >= 2) site.drive(out, { duty: (128 + angle) / BEATS, hertz: 115 * 2 ** (this.memory[8]! >> 6) }, power);
    else site.drive(out, 'high', power * (how ? 0.1 + (0.8 * angle) / 4096 : angle / 4096));
  }
}

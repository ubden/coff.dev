import { KNOCK, Lean, Taps } from './motion-lean.ts';
import { word } from './measure-registers.ts';

/** g and degrees a second for one step, by the two bits of the range. */
const PULLS = [0.061e-3, 0.488e-3, 0.122e-3, 0.244e-3];
const TURNS = [8.75e-3, 17.5e-3, 35e-3, 70e-3];
const SLOW = 4.375e-3;
/** Measurements a second. The newer kinds say 12.5 instead of 13. */
const RATES = [0, 13, 26, 52, 104, 208, 416, 833, 1660, 3330, 6660];

/** One of the two sensors: since when it measures, and how many values were fetched. */
interface Half {
  began: number;
  seen: number;
}

/**
 * The LSM6DS3 and its sisters LSM6DS33, LSM6DS3TR-C, LSM6DSO and LSM6DSOX. They differ in the number they
 * call themselves, in the steps of the thermometer and in where the search for taps is set. Left out: the
 * memory for many values (FIFO), counting steps with the two newest kinds, finding out which side is up, falling, the filters and
 * the second bus for more sensors.
 */
export class Lsm6ds3 extends Lean {
  private kind: 'old' | 'c' | 'x' = 'old';
  private readonly taps = new Taps();
  private halves: { pull: Half; turn: Half } = { pull: { began: 0, seen: 0 }, turn: { began: 0, seen: 0 } };
  private tapped = 0;
  private woken = 0;
  /** Knocks since the step counter was set to zero. */
  private walked = 0;
  /** Until when the chip says so, when it does not wait for somebody to look. */
  private until = 0;
  private last = -1;
  private lines = '';
  /** A second set of registers behind the first one. Nothing in it does anything here. */
  private readonly hidden = new Uint8Array(128);
  private get behind(): boolean {
    return this.memory[1]! >= 0x40;
  }

  override start(): void {
    this.settle();
    // One that is soldered on a board has its name in the title.
    const { name, chip = name } = this.site.item;
    this.kind = /TR-C/i.test(chip) ? 'c' : /DSO/i.test(chip) ? 'x' : 'old';
    this.reset();
    this.advice = undefined;
  }

  private reset(): void {
    this.fresh({ 0x0f: { old: 0x69, c: 0x6a, x: 0x6c }[this.kind], 0x12: 4, ...(this.kind === 'old' ? { 0x18: 0x38, 0x19: 0x38 } : this.kind === 'x' ? { 0x18: 0xe0 } : {}) });
    this.hidden.fill(0);
    this.halves = { pull: { began: 0, seen: 0 }, turn: { began: 0, seen: 0 } };
    this.taps.reset();
    this.tapped = this.woken = this.walked = 0;
    this.lines = '';
    this.show();
  }

  protected override next(at: number): number {
    return this.memory[0x12]! & 4 ? (at + 1) & 0x7f : at;
  }

  private hertz(at: 0x10 | 0x11): number {
    const speed = this.memory[at]! >> 4;
    if (this.kind !== 'old' && (speed === 1 || (speed === 11 && at === 0x10))) return 12.5;
    return RATES[speed] ?? 0;
  }
  private waiting(half: 'pull' | 'turn'): boolean {
    const { began, seen } = this.halves[half];
    return Math.floor((this.site.now() - began) * this.hertz(half === 'pull' ? 0x10 : 0x11)) > seen;
  }
  private fetch(half: 'pull' | 'turn'): void {
    const own = this.halves[half];
    own.seen = Math.floor((this.site.now() - own.began) * this.hertz(half === 'pull' ? 0x10 : 0x11));
  }
  /** The greatest g it can tell. */
  private get most(): number {
    return [2, 16, 4, 8][(this.memory[0x10]! >> 2) & 3]!;
  }

  /** Whether the step counter is switched on. Each kind has its switch at another place. */
  private get counting(): boolean {
    const { memory, kind } = this;
    return (memory[0x19]! & 4) !== 0 && (kind === 'old' ? (memory[0x58]! & 0x40) !== 0 : kind === 'c' && (memory[0x19]! & 0x10) !== 0);
  }

  /** Looks for taps and for being woken up by itself. */
  override act(): void {
    const { memory, kind } = this;
    const hertz = this.hertz(0x10);
    if (!hertz) return;
    const now = this.site.now();
    const moved = this.knocked();
    if (moved && this.counting && hertz >= 26) this.walked++;
    // The two newer kinds have a main switch for this.
    const knocked = moved && (kind === 'old' || memory[0x58]! >= 0x80);
    const felt = Math.min(KNOCK, this.most);
    const axes = memory[kind === 'x' ? 0x56 : 0x58]! & 0x0e;
    const long = memory[0x5a]!;
    const rest = (((long >> 2) & 3) * 4 || 2) / hertz;
    const two = memory[0x5b]! >= 0x80;
    const tap = this.taps.find(now, knocked && axes !== 0 && felt > ((memory[0x59]! & 31) * this.most) / 32, { rest, window: ((long >> 4) * 32 || 16) / hertz, two });
    const hold = memory[kind === 'x' ? 0x56 : 0x58]! & 1;
    if (tap) {
      this.tapped = 0x40 | (tap === 'two' ? 0x10 : 0x20) | (axes & 2 ? 1 : axes & 4 ? 2 : 4);
      this.until = hold ? Infinity : now + rest;
    }
    if (knocked && felt / 2 > ((memory[0x5b]! & 63) * this.most) / 64) {
      this.woken = 0x0f;
      this.until = hold ? Infinity : now + Math.max(1 / hertz, 0.002);
    }
    if (now > this.until) this.tapped = this.woken = 0;
    this.show();
  }

  /** The two pins for alarms. */
  private show(): void {
    const { memory } = this;
    const low = (memory[0x12]! & 0x20) !== 0;
    const on = [0, 1].map((i) => {
      const data = memory[0x0d + i]!;
      const event = memory[0x5e + i]!;
      const yes = (data & 1 && this.waiting('pull')) || (data & 2 && this.waiting('turn')) || (event & 0x40 && this.tapped & 0x20) || (event & 8 && this.tapped & 0x10) || (event & 0x20 && this.woken);
      return !!yes !== low;
    });
    const lines = on.join();
    if (lines === this.lines) return;
    this.lines = lines;
    this.jobs('out').forEach((pin, i) => this.site.drive(pin, on[i] ? 'high' : 'low'));
  }

  protected override write(at: number, byte: number): void {
    if (at !== 1 && this.behind) return void (this.hidden[at] = byte);
    // Here only the chip itself writes.
    if (at === 0x0f || (at >= 0x1b && at <= 0x2d)) return;
    if (at === 0x12 && byte & 1) return this.reset();
    if (at === 0x10 || at === 0x11) {
      const own = this.halves[at === 0x10 ? 'pull' : 'turn'];
      if (byte >> 4 !== this.memory[at]! >> 4) Object.assign(own, { began: this.site.now(), seen: 0 });
      if (byte >> 4) this.advice = undefined;
    }
    if (at === 0x19 && byte & 2) this.walked = 0;
    this.memory[at] = at === 0x12 ? byte & 0x7f : byte;
    this.show();
  }

  protected override read(at: number): number {
    const { memory } = this;
    if (at !== 1 && this.behind) return this.hidden[at]!;
    const again = (at & 1) === 1 && this.last === at - 1;
    this.last = at;
    if (at === 0x1e) return (this.waiting('pull') ? 1 : 0) | (this.waiting('turn') ? 2 : 0) | (this.waiting('pull') || this.waiting('turn') ? 4 : 0);
    if (at === 0x1b || at === 0x1c) {
      const found = at === 0x1b ? this.woken : this.tapped;
      if (this.until === Infinity) {
        if (at === 0x1b) this.woken = 0;
        else this.tapped = 0;
      }
      this.show();
      return found;
    }
    // Somebody who walks swings twice with each step.
    if (at === 0x4b || at === 0x4c) return (this.walked >> 1 >> (at === 0x4b ? 0 : 8)) & 255;
    if (at < 0x20 || at > 0x2d || again) return memory[at]!;
    const [pulls, turns] = [this.hertz(0x10), this.hertz(0x11)];
    if (!pulls && !turns) this.advice = { tr: 'Bu sensör açılınca uyur, bu yüzden hep 0 verir. İvme için 0x10, dönme için 0x11 yazmacına 0x40 yaz. Kütüphanede bunu begin() yapar.', en: 'This sensor sleeps after switching on, so it always gives 0. Write 0x40 to its register 0x10 for acceleration and to 0x11 for turning. In the library begin() does this.' };
    if (at < 0x22) {
      if (pulls || turns) this.pairLow(0x20, word((this.site.sense('celsius') - 25) * (this.kind === 'old' ? 16 : 256)));
    } else if (at < 0x28) {
      if (turns && this.waiting('turn')) {
        const range = memory[0x11]!;
        const step = range & 2 ? SLOW : TURNS[(range >> 2) & 3]!;
        this.turning().forEach((v, i) => this.pairLow(0x22 + 2 * i, word(v / step)));
        this.fetch('turn');
      }
    } else if (pulls && this.waiting('pull')) {
      const step = PULLS[(memory[0x10]! >> 2) & 3]!;
      this.pull().forEach((v, i) => this.pairLow(0x28 + 2 * i, word(v / step)));
      this.fetch('pull');
    }
    this.show();
    return memory[at]!;
  }
}

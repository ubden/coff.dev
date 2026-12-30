import { KNOCK, Lean, Taps } from './motion-lean.ts';
import { word } from './measure-registers.ts';

/** The greatest g by the number for the range; every other number means 2. */
const MOST: Readonly<Record<number, number>> = { 3: 2, 5: 4, 8: 8, 12: 16 };
/** Milliseconds that each order takes: starting the sense for movement, starting the one for turning, and finding the zero. */
const START = { pull: 3.2, turn: 55, other: 0.35 };
const ZERO = 250;
/** Milliseconds that an alarm stays by the lowest four bits of its place. */
const STAYS = [0, 0.3125, 0.625, 1.25, 2.5, 5, 10, 20, 40, 80, 160, 320, 640, 1280, 2560, Infinity];
const WINDOWS = [50, 100, 150, 200, 250, 375, 500, 700];
/** What one step of the corrections is worth, in g and in degrees a second. */
const FINE = { pull: 0.0039, turn: 0.061 };

type Name = 'pull' | 'turn';
/** One of the two senses: how it runs (0 asleep, 1 awake, 2 dozing or half awake), since when, and how many values were fetched. */
interface Half {
  runs: number;
  began: number;
  seen: number;
}

/**
 * The BMI160. Left out: the memory for many values (FIFO), the second bus for a compass, counting steps,
 * finding out which side is up, falling, lying flat or still, the self test and the filters.
 */
export class Bmi160 extends Lean {
  private readonly taps = new Taps();
  private halves!: { pull: Half; turn: Half };
  /** The order that runs at the moment, and until when. */
  private order: { byte: number; until: number } | undefined;
  /** Alarms that are on by their bit in 0x1C and, from bit 8, in 0x1D, and until when. */
  private alarms = new Map<number, number>();
  /** The last value that the search for movement saw, when, and how many in a row were different. */
  private before: number[] | undefined;
  private looked = 0;
  private moves = 0;
  private strong: number | undefined;
  private lines = '';

  override start(): void {
    this.settle();
    this.reset();
    this.advice = undefined;
  }

  private reset(): void {
    this.fresh({
      0x00: 0xd1, 0x1b: 0x10, 0x21: 0x80, 0x40: 0x28, 0x41: 3, 0x42: 0x28, 0x44: 0x0b, 0x45: 0x88, 0x46: 0x80, 0x47: 0x10, 0x4b: 0x20, 0x4c: 0x80, 0x4d: 0x42, 0x4e: 0x4c,
      0x5a: 7, 0x5b: 0x30, 0x5c: 0x81, 0x5d: 0x0b, 0x5e: 0xc0, 0x60: 0x14, 0x61: 0x14, 0x62: 0x24, 0x63: 4, 0x64: 0x0a, 0x65: 0x18, 0x66: 0x48, 0x67: 8, 0x68: 0x11, 0x7a: 0x15, 0x7b: 3,
    });
    this.halves = { pull: { runs: 0, began: 0, seen: 0 }, turn: { runs: 0, began: 0, seen: 0 } };
    this.order = undefined;
    this.alarms.clear();
    this.taps.reset();
    this.before = this.strong = undefined;
    this.moves = 0;
    this.lines = '';
    this.show();
  }

  private hertz(half: Name): number {
    return this.halves[half].runs === 1 || (half === 'pull' && this.halves.pull.runs === 2) ? 100 / 2 ** (8 - (this.memory[half === 'pull' ? 0x40 : 0x42]! & 15)) : 0;
  }
  private count(half: Name): number {
    return Math.floor((this.site.now() - this.halves[half].began) * this.hertz(half) + 1e-6);
  }
  private waiting(half: Name): boolean {
    return this.count(half) > this.halves[half].seen;
  }
  private get most(): number {
    return MOST[this.memory[0x41]! & 15] ?? 2;
  }

  /** Does what an order says when its time is over. */
  private obey(): void {
    const { order, memory } = this;
    const now = this.site.now();
    if (!order || now < order.until) return;
    this.order = undefined;
    const { byte } = order;
    if (byte === 3) return this.zero();
    const kind = (byte >> 2) & 3;
    if (kind === 2) memory[0x03] = (memory[0x03]! & ~3) | (byte & 3);
    else {
      const half = this.halves[kind === 0 ? 'pull' : 'turn'];
      if (half.runs !== (byte & 3)) Object.assign(half, { runs: byte & 3, began: order.until, seen: 0 });
      const at = kind === 0 ? 4 : 2;
      memory[0x03] = (memory[0x03]! & ~(3 << at)) | ((byte & 3) << at);
    }
  }

  /** Calls what it feels right now the values that the program has asked for: 0, +1 or -1 g, and no turning. */
  private zero(): void {
    const { memory } = this;
    const wish = memory[0x69]!;
    this.pull().forEach((g, i) => {
      const want = (wish >> (4 - 2 * i)) & 3;
      if (want) memory[0x71 + i] = Math.max(-128, Math.min(127, Math.round(([0, 1, -1, 0][want]! - g) / FINE.pull))) & 255;
    });
    if (wish & 0x40) this.turning().forEach((v, i) => {
      const steps = Math.max(-512, Math.min(511, Math.round(-v / FINE.turn))) & 1023;
      memory[0x74 + i] = steps & 255;
      memory[0x77] = (memory[0x77]! & ~(3 << (2 * i))) | ((steps >> 8) << (2 * i));
    });
    memory[0x1b]! |= 8;
  }
  private fix(half: Name, values: number[]): number[] {
    const { memory } = this;
    if (!(memory[0x77]! & (half === 'pull' ? 0x40 : 0x80))) return values;
    return values.map((v, i) => v + FINE[half] * (half === 'pull' ? (memory[0x71 + i]! << 24) >> 24 : ((memory[0x74 + i]! | (((memory[0x77]! >> (2 * i)) & 3) << 8)) << 22) >> 22));
  }

  /** Looks for taps, movement and strong pushes by itself. */
  override act(): void {
    this.obey();
    const { memory } = this;
    const now = this.site.now();
    const hertz = this.hertz('pull');
    const wanted = memory[0x50]! & 0x37;
    const pushes = memory[0x51]! & 7;
    if (hertz && (wanted || pushes)) {
      const knocked = this.knocked();
      const felt = Math.min(KNOCK, this.most);
      const share = this.most / 2;
      if (wanted & 0x30) {
        const rest = memory[0x63]! & 0x80 ? 0.02 : 0.03;
        const edge = ((memory[0x64]! & 31) * 0.0625 || 0.03125) * share;
        const tap = this.taps.find(now, knocked && felt > edge, { rest, window: WINDOWS[memory[0x63]! & 7]! / 1000, two: (wanted & 0x10) !== 0 });
        // Knocks come from above here, so it is the z axis.
        if (tap) memory[0x1e] = (memory[0x1e]! & 15) | 0x40;
        if (tap === 'two') this.alarm(4, wanted & 0x10, memory[0x63]! & 0x40 ? 0.075 : 0.05);
        else if (tap) this.alarm(5, wanted & 0x20, memory[0x63]! & 0x40 ? 0.075 : 0.05);
      }
      if (wanted & 7) this.moving(knocked, felt, wanted & 7, hertz);
      if (pushes) this.pushed(pushes);
    }
    for (const [bit, until] of this.alarms) if (now >= until) this.alarms.delete(bit);
    this.show();
  }
  private moving(knocked: boolean, felt: number, axes: number, hertz: number): void {
    const { memory } = this;
    const count = this.count('pull');
    if (count === this.looked) return;
    this.looked = count;
    const values = this.pull();
    const { before } = this;
    this.before = values;
    if (!before) return;
    const edge = (memory[0x60]! * 0.00391 || 0.00195) * (this.most / 2);
    const steps = values.map((g, i) => (knocked && i === 2 ? felt : g - before[i]!));
    const first = steps.findIndex((s, i) => axes & (1 << i) && Math.abs(s) > edge);
    if (first < 0) {
      this.moves = 0;
      return;
    }
    if (++this.moves <= (memory[0x5f]! & 3)) return;
    memory[0x1e] = (memory[0x1e]! & 0xf0) | (1 << first) | (steps[first]! < 0 ? 8 : 0);
    this.alarm(2, 1, ((memory[0x5f]! & 3) + 1) / hertz);
  }
  private pushed(axes: number): void {
    const { memory } = this;
    const now = this.site.now();
    const edge = (memory[0x5e]! * 0.00781 || 0.00391) * (this.most / 2);
    const values = this.fix('pull', this.pull());
    const first = values.findIndex((g, i) => axes & (1 << i) && Math.abs(g) > edge);
    if (first < 0) this.strong = undefined;
    else if (now - (this.strong ??= now) >= (memory[0x5d]! + 1) * 0.0025) {
      memory[0x1f] = (memory[0x1f]! & 0xf0) | (1 << first) | (values[first]! < 0 ? 8 : 0);
      this.alarm(10, 1, 0.0025);
    }
  }
  private alarm(bit: number, wanted: number, usual: number): void {
    if (!wanted) return;
    const stays = STAYS[this.memory[0x54]! & 15]!;
    this.alarms.set(bit, this.site.now() + (stays ? stays / 1000 : usual));
  }

  /** Its two pins for alarms, once the program has made them outputs. */
  private show(): void {
    const { memory } = this;
    const how = memory[0x53]!;
    const data = (memory[0x51]! & 0x10) !== 0 && (this.waiting('pull') || this.waiting('turn'));
    const on = [0, 1].map((i) => {
      const own = how >> (4 * i);
      if (!(own & 8)) return undefined;
      const map = memory[0x55 + 2 * i]!;
      const news = (data && memory[0x56]! & (i ? 8 : 0x80)) || [...this.alarms.keys()].some((bit) => map & (bit === 10 ? 2 : 1 << bit));
      const high = !!news === ((own & 2) !== 0);
      return high && own & 4 ? undefined : high ? ('high' as const) : ('low' as const);
    });
    const lines = on.join();
    if (lines === this.lines) return;
    this.lines = lines;
    this.jobs('out').forEach((pin, i) => this.site.drive(pin, on[i]));
  }

  protected override write(at: number, byte: number): void {
    this.obey();
    const { memory } = this;
    const now = this.site.now();
    if (at === 0x7e) {
      if (byte === 0xb6) return this.reset();
      if (this.order) {
        // It does one thing at a time.
        memory[0x02]! |= 0x40;
        this.advice = { tr: 'BMI160 bir önceki emri daha bitirmedi, bu yüzden yeni emri dinlemedi. Dönme ölçerin uyanması 55 milisaniye sürer; araya delay(80) koy.', en: 'The BMI160 was still busy with the last order, so it did not listen to the new one. Waking up the sense for turning takes 55 milliseconds; put delay(80) in between.' };
        return;
      }
      if (byte === 0xb1) this.alarms.clear();
      // It dozes only when it may skip measurements.
      if (byte === 0x12 && !(memory[0x40]! & 0x80)) return;
      const ms = byte === 3 ? ZERO : byte >= 0x10 && byte <= 0x12 ? START.pull : byte === 0x15 || byte === 0x17 ? START.turn : byte === 0x14 || (byte >= 0x18 && byte <= 0x1a) ? START.other : 0;
      if (byte === 3) memory[0x1b]! &= ~8;
      if (byte === 0x11 || byte === 0x12 || byte === 0x15) this.advice = undefined;
      // With everything asleep it needs a moment more.
      if (ms) this.order = { byte, until: now + (ms + (memory[0x03] ? 0 : 0.3)) / 1000 };
      this.show();
      return;
    }
    if (at < 0x40 || at > 0x7d) return;
    const own = at === 0x40 ? this.halves.pull : at === 0x42 ? this.halves.turn : undefined;
    if (own && (byte & 15) !== (memory[at]! & 15)) Object.assign(own, { began: now, seen: 0 });
    if ((at === 0x7b || at === 0x51) && byte & 8) this.advice = { tr: 'Simülasyonda BMI160 adım saymaz ve düştüğünü anlamaz. Gerçek çip ikisini de yapar.', en: 'In the simulation the BMI160 does not count steps and does not notice that it falls. The real chip does both.' };
    memory[at] = byte;
    this.show();
  }

  protected override read(at: number): number {
    this.obey();
    const { memory } = this;
    if (at === 0x02) {
      const errors = memory[at]!;
      memory[at] = 0;
      return errors;
    }
    if (at >= 0x0c && at <= 0x17) {
      const half: Name = at < 0x12 ? 'turn' : 'pull';
      const hertz = this.hertz(half);
      if (!hertz && !this.order) this.advice = { tr: "Bu sensör açılınca uyur, bu yüzden hep 0 verir. 0x7E yazmacına ivme için 0x11, dönme için 0x15 yaz ve arada bekle. Kütüphanede bunu I2cInit() ya da begin() yapar.", en: 'This sensor sleeps after switching on, so it always gives 0. Write 0x11 for acceleration and 0x15 for turning to its register 0x7E and wait in between. In the library I2cInit() or begin() does this.' };
      if (hertz && this.waiting(half)) {
        const step = half === 'pull' ? this.most / 32768 : (2000 / 2 ** (memory[0x43]! & 7)) / 32768;
        const values = this.fix(half, half === 'pull' ? this.pull() : this.turning());
        values.forEach((v, i) => this.pairLow((half === 'pull' ? 0x12 : 0x0c) + 2 * i, word(v / step)));
        this.halves[half].seen = this.count(half);
      }
      this.show();
      return memory[at]!;
    }
    if (at >= 0x18 && at <= 0x1a) return (Math.floor(this.site.now() / 39.0625e-6) >> (8 * (at - 0x18))) & 255;
    if (at === 0x1b) return (memory[at]! & 0x3f) | (this.waiting('pull') ? 0x80 : 0) | (this.waiting('turn') ? 0x40 : 0);
    if (at === 0x1c || at === 0x1d) {
      const shift = at === 0x1c ? 0 : 8;
      let bits = 0;
      for (const bit of this.alarms.keys()) if (bit >> 3 === shift >> 3) bits |= 1 << (bit & 7);
      if (at === 0x1d && memory[0x51]! & 0x10 && (this.waiting('pull') || this.waiting('turn'))) bits |= 0x10;
      return bits;
    }
    // Only good while the sense for turning is awake.
    if (at === 0x20 && this.halves.turn.runs === 1) this.pairLow(0x20, word((this.site.sense('celsius') - 23) * 512));
    return at === 0x7e ? 0 : memory[at]!;
  }
}

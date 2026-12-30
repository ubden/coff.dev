import type { Device, Site } from './device.ts';
import { word, Registers } from './measure-registers.ts';
import { Asked, Lean } from './motion-lean.ts';

/** Counts for one degree per second in the four ranges. */
const TURNS = [131, 65.5, 32.8, 16.4];
/** One step of the threshold for movements, in g. */
const JOLT = 0.004;

/** Counts of the compass for one microtesla with 16 and with 14 bits. */
const FINE = 1 / 0.15;
const COARSE = 1 / 0.6;
/** Seconds of one single measurement of the compass. */
const SINGLE = 7.2e-3;

/** The compass chip AK8963, which sits inside the MPU-9250 and has an address of its own. */
class Ak8963 extends Registers {
  private readonly look: () => number[];
  private began = 0;
  private seen = 0;
  /** Its values stay as they are from the first one that is read until ST2 is read. */
  private held = false;

  constructor(site: Site, look: () => number[]) {
    super(site);
    this.look = look;
  }

  override start(): void {
    this.fresh({ 0x00: 0x48 });
    this.seen = 0;
    this.held = false;
    this.advice = undefined;
  }

  private get mode(): number {
    return this.memory[0x0a]! & 15;
  }
  private get count(): number {
    const passed = this.site.now() - this.began;
    if (this.mode === 1) return passed >= SINGLE ? 1 : 0;
    return this.mode === 2 ? Math.floor(passed * 8) : this.mode === 6 ? Math.floor(passed * 100) : 0;
  }

  private measure(): void {
    if (this.held || this.count <= this.seen) return;
    const [x = 0, y = 0, z = 0] = this.look();
    const step = this.memory[0x0a]! & 0x10 ? FINE : COARSE;
    // Its axes lie across those of the other chip: x and y change places and z points down.
    [y, x, -z].forEach((v, i) => this.pairLow(3 + 2 * i, Math.round(v * step)));
  }

  protected override write(at: number, byte: number): void {
    if (at === 0x0b && byte & 1) return this.start();
    if (at !== 0x0a && at !== 0x0c && at !== 0x0f) return;
    if (at === 0x0a) {
      this.memory.fill(0, 2, 10);
      this.began = this.site.now();
      this.seen = 0;
      this.held = false;
      this.advice = undefined;
    }
    this.memory[at] = byte;
  }

  protected override read(at: number): number {
    const { memory, count } = this;
    // The factors for the three axes can only be seen in a mode of their own. 128 means that nothing has to be corrected.
    if (at >= 0x10 && at <= 0x12) return this.mode === 15 ? 128 : 0;
    if (at === 2) return (count > this.seen ? 1 : 0) | (count > this.seen + 1 ? 2 : 0);
    if (at >= 3 && at <= 8) {
      if (!this.mode && !this.advice && !memory.subarray(3, 9).some((v) => v))
        this.advice = { tr: 'Pusula çipi AK8963 kapalı, bu yüzden hep 0 verir. 0x0A yazmacına 0x16 yaz, sonra saniyede 100 kez ölçer.', en: 'The compass chip AK8963 is switched off, so it always gives 0. Write 0x16 to its register 0x0A and it measures 100 times a second.' };
      if (this.held && at === 3) this.advice = { tr: 'AK8963 hep aynı değeri verir, çünkü ölçümden sonra ST2 okunmuyor. Üç eksenin altı baytıyla birlikte yedinci baytı da oku.', en: 'The AK8963 always gives the same values because ST2 is not read after them. Read a seventh byte together with the six bytes of the three axes.' };
      this.measure();
      this.held = this.mode !== 0;
      return memory[at]!;
    }
    if (at === 9) {
      // This byte tells the chip that the program has read everything.
      this.held = false;
      this.advice = undefined;
      this.seen = count;
      if (this.mode === 1 && count) memory[0x0a]! &= 0x10;
      return memory[0x0a]! & 0x10;
    }
    return memory[at]!;
  }
}

/**
 * The MPU-9250: acceleration, turning and a compass chip behind a door. A module with an MPU-6500 is the
 * same without the compass. Left out: its memory for many values (FIFO), its own I2C master, the self-test
 * and the corrections of the acceleration.
 */
export class Mpu9250 extends Lean {
  private readonly name = [[/6500/, 0x70], [/9255/, 0x73], [/./, 0x71]].find(([what]) => (what as RegExp).test(this.site.item.chip ?? 'MPU-9250'))![1] as number;
  private readonly compass = this.name === 0x70 ? undefined : new Ak8963(this.site, () => this.field());
  private readonly asked = new Asked();
  private seen = 0;
  private told = 0;
  private began = 0;
  private moved = false;
  /** What it felt the last time, for the alarm at movements. */
  private rest: readonly number[] = [0, 0, 0];
  private rested = 0;
  private line = '';

  override start(): void {
    this.settle();
    // Unlike the MPU-6050 it is awake from the start.
    this.fresh({ 0x6b: 1, 0x75: this.name });
    this.began = this.site.now();
    this.seen = this.told = 0;
    this.moved = false;
    this.rest = this.pull();
    this.rested = this.began;
    this.line = '';
    this.advice = undefined;
    this.compass?.start();
    this.show(false);
  }

  /** The compass can be reached while the door is open and the chip does not use the wires itself. */
  override beside(address: number): Device | undefined {
    const open = this.memory[0x37]! & 2 && !(this.memory[0x6a]! & 0x20);
    const really = this.asked.really(address, 0x0c);
    if (address !== 0x0c) return undefined;
    if (open && this.compass) {
      this.advice = undefined;
      return this.compass;
    }
    if (!really) return undefined;
    if (!this.compass) this.advice = { tr: 'Bu modülün üstünde MPU-6500 var. O ivmeyi ve dönmeyi ölçer, içinde pusula yoktur; bu yüzden 0x0C adresinde kimse cevap vermez.', en: 'This module carries an MPU-6500. It measures acceleration and turning and has no compass inside, so nobody answers at 0x0C.' };
    else this.advice = { tr: 'MPU-9250 içindeki pusula henüz görünmüyor. Önce 0x37 yazmacına 2 yaz (bypass), sonra 0x0C adresi cevap verir.', en: 'The compass inside the MPU-9250 cannot be seen yet. Write 2 to register 0x37 first (bypass), then the address 0x0C answers.' };
    return undefined;
  }

  private get asleep(): boolean {
    return (this.memory[0x6b]! & 0x40) !== 0;
  }
  private get hertz(): number {
    const filter = this.memory[0x1a]! & 7;
    const base = this.memory[0x1b]! & 3 ? 32000 : filter === 0 || filter === 7 ? 8000 : 1000;
    return base / (base === 1000 ? 1 + this.memory[0x19]! : 1);
  }
  /** Measurements since it woke up. */
  private get count(): number {
    return this.asleep ? this.seen : Math.floor((this.site.now() - this.began) * this.hertz);
  }

  private measure(): void {
    if (this.asleep) return;
    const { site, memory } = this;
    const perG = 16384 >> ((memory[0x1c]! >> 3) & 3);
    const range = (memory[0x1b]! >> 3) & 3;
    this.pull().forEach((g, i) => this.pair(0x3b + 2 * i, word(g * perG)));
    this.pair(0x41, word((site.sense('celsius') - 21) * 333.87));
    this.turning().forEach((speed, i) => {
      // The correction that a program wrote counts in steps of the range for 1000 degrees a second.
      const own = (((memory[0x13 + 2 * i]! << 8) | memory[0x14 + 2 * i]!) << 16) >> 16;
      this.pair(0x43 + 2 * i, word(speed * TURNS[range]! + (own * 4) / 2 ** range));
    });
  }

  override act(): void {
    // What it said about the compass was meant for that one question.
    this.advice = undefined;
    if (this.asleep) return;
    const { memory, count } = this;
    const now = this.site.now();
    const slow = memory[0x6b]! & 0x20;
    if (memory[0x69]! & 0x80 && now - this.rested >= (slow ? 1 / (0.24 * 2 ** Math.min(11, memory[0x1e]! & 15)) : 1e-3)) {
      const pull = this.pull();
      if (pull.some((g, i) => Math.abs(g - this.rest[i]!) > memory[0x1f]! * JOLT)) this.moved = true;
      if (memory[0x69]! & 0x40) this.rest = pull;
      this.rested = now;
    }
    const fresh = count > this.told;
    this.told = count;
    // Without the latch the pin only shows a short pulse for each new value.
    const latch = (memory[0x37]! & 0x20) !== 0;
    const enabled = memory[0x38]!;
    this.show((enabled & 1 && (latch ? count > this.seen : fresh)) || (enabled & 0x40 && this.moved) ? true : false);
    if (!latch) this.moved = this.moved && !(enabled & 0x40);
  }

  /** The pin for alarms. */
  private show(on: boolean): void {
    const level = on === !(this.memory[0x37]! & 0x80) ? 'high' : 'low';
    if (level === this.line) return;
    this.line = level;
    const pin = this.job('out');
    if (pin !== undefined) this.site.drive(pin, level);
  }

  protected override write(at: number, byte: number): void {
    if ((at >= 0x3a && at <= 0x60) || at === 0x75) return;
    if (at === 0x6b) {
      if (byte & 0x80) return this.start();
      // The last values stay while it sleeps.
      if (byte & 0x40) this.measure();
      else if (this.asleep) {
        this.began = this.site.now();
        this.seen = this.told = 0;
      }
    }
    if (at === 0x69 && !(this.memory[0x69]! & 0x80)) this.rest = this.pull();
    this.memory[at] = byte;
  }

  protected override read(at: number): number {
    if (at === 0x3a) {
      const { count } = this;
      const found = (count > this.seen ? 1 : 0) | (this.moved ? 0x40 : 0);
      // Reading clears it.
      this.seen = count;
      this.moved = false;
      if (this.memory[0x37]! & 0x20) this.show(false);
      return found;
    }
    if (at >= 0x3b && at <= 0x48) {
      this.measure();
      if (this.memory[0x37]! & 0x10) this.seen = this.count;
    }
    return this.memory[at]!;
  }
}

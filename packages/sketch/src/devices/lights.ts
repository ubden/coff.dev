import { colorLight, itemLights, limitOf } from '@coff/catalog';
import { Device, type Glow, type Kinds } from './device.ts';

/** The eye sees a light that is on for a quarter of the time about half as bright as one that is always on. */
const seen = (share: number): number => Math.sqrt(Math.min(1, share));

/** Whether the supply of a part is on. Messages stop at one without. */
const awake = ({ site }: Device): boolean => site.item.pins.some((p) => p.kind === 'supply' && (site.volts(p.id) ?? 0) > 2.5);

/** Share of the time that the digits are on, for the eight steps of brightness. */
const PULSE = [1, 2, 4, 10, 11, 12, 13, 14].map((n) => n / 16);
/** Current that the TM1637 takes for itself, in amperes. */
const TM1637_AMPS = 0.005;

/** The chip TM1637: digits that keep shining after a message on two wires. Its messages look like I2C, but it has no address. */
export class Tm1637 extends Device {
  readonly clock = this.job('clock')!;
  readonly data = this.job('data')!;
  /** One byte for each digit, bit 0 is the bar on top. */
  private readonly memory = new Uint8Array(6);
  private readonly names = itemLights(this.site.item, this.site.props).flatMap((l) => l.signal?.slice(6) ?? []);
  private address = 0;
  private fixed = false;
  /** Share of the time that the digits are on. */
  private pulse = 0;
  /** What the two wires are now. */
  private wire = { clock: true, data: true };
  /** Between start and stop. */
  private open = false;
  private first = true;
  private byte = 0;
  /** Bits of this byte so far. The ninth is the answer of the chip. */
  private count = 0;
  private answers = false;
  /** The program has let go of the data wire, so the chip may pull it down. */
  private free = false;

  override start(): void {
    this.memory.fill(0);
    if (this.answers) this.answer(false);
    Object.assign(this, { address: 0, fixed: false, pulse: 0, open: false, count: 0, free: false, wire: { clock: this.high('clock', true), data: this.high('data', true) } });
    this.changed();
  }

  /** A whole message, from start to stop. */
  override receive(bytes: readonly number[]): boolean {
    bytes.forEach((b, i) => this.take(b, i === 0));
    this.changed();
    return true;
  }

  override edge(pin: string, high: boolean): void {
    const { wire } = this;
    if (pin === this.data) {
      const moved = high !== wire.data;
      wire.data = high;
      // While the chip answers, the wire is not free for a start or a stop.
      if (this.open && this.count >= 8) {
        // When nothing moved, the program has let go of the wire, or has taken it back.
        this.free = high && !moved ? !this.free : !high;
        if (!wire.clock) this.answer(this.free);
      } else if (moved && wire.clock) {
        this.open = !high;
        this.first = true;
        this.byte = this.count = 0;
      }
    } else if (pin === this.clock && high !== wire.clock) {
      wire.clock = high;
      if (!this.open) return;
      if (high) {
        if (this.count < 8 && wire.data) this.byte |= 1 << this.count;
        this.count++;
      } else if (this.count === 8) {
        this.take(this.byte, this.first);
        this.first = false;
        this.answer(this.free || this.site.level(this.data) !== 1);
        this.changed();
      } else if (this.count > 8) {
        this.answer(false);
        this.free = false;
        this.byte = this.count = 0;
      }
    }
  }

  /** Pulls the data wire down to say that a byte has arrived. Never while the program still holds it up. */
  private answer(pulls: boolean): void {
    if (pulls === this.answers) return;
    this.answers = pulls;
    this.site.drive(this.data, pulls ? 'low' : undefined);
  }

  private take(byte: number, first: boolean): void {
    if (!first) {
      if (this.address < 6) this.memory[this.address] = byte;
      if (!this.fixed) this.address++;
    } else if (byte >> 6 === 1) this.fixed = !!(byte & 4);
    else if (byte >> 6 === 2) this.pulse = byte & 8 ? PULSE[byte & 7]! : 0;
    else if (byte >> 6 === 3) this.address = byte & 15;
  }

  private lit(name: string): boolean {
    // The two dots in the middle hang on the point of the second digit. Other boards have a point behind each digit.
    const [digit, bar] = name === 'colon' ? [1, 7] : [Number(name[0]), name.endsWith('dp') ? 7 : 'abcdefg'.indexOf(name[1]!)];
    return !!((this.memory[digit]! >> bar) & 1);
  }

  private changed(): void {
    this.version++;
    if (!this.names.length) {
      // The loose chip: the circuit works out the lights on its legs.
      this.site.load(TM1637_AMPS);
      return void this.site.scan?.({ rows: this.pulse ? [...this.memory] : [], on: this.pulse });
    }
    const most = (limitOf(this.site.item, 'supplyMilliampsPeak')?.value ?? 80) / 1000;
    const share = this.names.filter((n) => this.lit(n)).length / this.names.length;
    this.site.load(TM1637_AMPS + ((most - TM1637_AMPS) * share * this.pulse) / PULSE[7]!);
  }

  override light(name: string): Glow {
    return { level: this.lit(name) ? seen(this.pulse) : 0 };
  }
}

/** Current of one light, in amperes: dark, and all of it with all three colors at full if its maker says nothing else. */
const DARK_AMPS = 0.001;
const FULL_AMPS = 0.06;

/**
 * Data sheet of the WS2812B: a 0 is high for 0.4 us and a 1 for 0.8 us, each give or take 0.15 us, and the wire has to be low
 * for more than 50 us before the lights show what came.
 */
const ONE = 0.6e-6;
const BREAK = 50e-6;
/** The shortest 0 and the longest 1 that newer versions of the chip still take. */
const PULSES = [0.2e-6, 1e-6] as const;

/** Lights in a row with a chip WS2812 in each. Each one keeps the first three bytes and hands on the rest. */
export class Ws2812 extends Device {
  readonly data = this.job('data')!;
  readonly next = this.job('next');
  readonly count = itemLights(this.site.item, this.site.props).length;
  /** Green, red, blue. A few want red first. */
  private readonly redFirst = colorLight(this.site.item)?.order === 'RGB';
  private readonly memory = new Uint8Array(this.count * 3);
  private readonly full = (limitOf(this.site.item, 'supplyMilliampsPeak')?.value ?? 0) / 1000 / itemLights(this.site.item).length || FULL_AMPS;
  /** A program that makes the pulses itself: when the wire went up and down last, and the bits so far. */
  private up = 0;
  private down = 0;
  private bits = 0;
  private bytes: number[] = [];

  override start(): void {
    this.memory.fill(0);
    this.bits = 0;
    this.changed();
  }

  /** One bit after the other, told apart by how long the wire is up. Libraries do not come this way, they hand over all bytes at once. */
  override edge(pin: string, high: boolean): void {
    if (pin !== this.data) return;
    const now = this.site.now();
    if (high) {
      this.act(now);
      this.up = now;
      return;
    }
    // The wire is pulled low for the first time: that is not the end of a pulse.
    if (this.up <= this.down) return;
    const long = now - this.up;
    if (!this.bits) this.bytes = [];
    if ((this.bits & 7) === 0) this.bytes.push(0);
    if (long > ONE) this.bytes[this.bits >> 3]! |= 0x80 >> (this.bits & 7);
    this.bits++;
    this.down = now;
    if (this.bits >= 8 && (long < PULSES[0] || long > PULSES[1])) {
      const us = Math.round(long * 1e8) / 100;
      this.advice = {
        tr: `Işıklar yanlış renkler gösterebilir: veri kablosu her bitte 0,4 ya da 0,8 mikrosaniye açık kalmalı, burada ${us.toLocaleString('tr')} mikrosaniye kalıyor. Programın hızını denetle.`,
        en: `The lights may show wrong colours: the data wire has to be high for 0.4 or 0.8 microseconds for each bit, but here it is ${us} microseconds. Check the speed of the program.`,
      };
    }
  }
  /** The wire was quiet for long enough: the lights show what came. */
  override act(now = this.site.now()): void {
    if (!this.bits || this.up > this.down || now - this.down <= BREAK) return;
    // Bits that do not fill a byte are lost on the way.
    const whole = this.bits >> 3;
    this.bits = 0;
    if (whole) this.receive(this.bytes.slice(0, whole));
  }

  /** Bytes from one break on the wire to the next one. */
  override receive(bytes: readonly number[]): boolean {
    const mine = this.memory.length;
    this.memory.set(bytes.slice(0, mine));
    this.changed();
    if (this.next !== undefined && bytes.length > mine) for (const { device, pin } of this.site.others(this.next)) if (device instanceof Ws2812 && device !== this && pin === device.data && awake(device)) device.receive(bytes.slice(mine));
    return true;
  }

  private changed(): void {
    this.version++;
    const sum = this.memory.reduce((a, b) => a + b, 0);
    this.site.load(this.count * DARK_AMPS + (sum / 765) * (this.full - DARK_AMPS));
  }

  override light(name: string): Glow | undefined {
    const at = Number(name) * 3;
    if (!(at < this.memory.length)) return undefined;
    const [x, y, b] = this.memory.subarray(at, at + 3) as unknown as [number, number, number];
    const [r, g] = this.redFirst ? [x, y] : [y, x];
    const top = Math.max(r, g, b);
    if (!top) return { level: 0, color: 0 };
    // The color at its brightest, and how bright it is.
    const full = (v: number) => Math.round((v * 255) / top);
    return { level: seen(top / 255), color: (full(r) << 16) | (full(g) << 8) | full(b) };
  }
}

/** The pin through which such lights get their colours. */
export const isStrip = (device: Device | undefined, pin: string): boolean => device instanceof Ws2812 && device.data === pin;

/** Digits and colored lights: TM1637, WS2812. */
export const LIGHTS: Kinds = { tm1637: Tm1637, ws2812: Ws2812 };

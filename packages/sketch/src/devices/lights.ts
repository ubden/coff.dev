import { colorLight, itemLights, limitOf } from '@coff/catalog';
import { Device, type Glow, type Kinds, type Port } from './device.ts';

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
    // The two dots in the middle hang on the point of the second digit.
    const [digit, bar] = name === 'colon' ? [1, 7] : [Number(name[0]), 'abcdefg'.indexOf(name[1]!)];
    return !!((this.memory[digit]! >> bar) & 1);
  }

  private changed(): void {
    this.version++;
    const most = (limitOf(this.site.item, 'supplyMilliampsPeak')?.value ?? 80) / 1000;
    const share = this.names.filter((n) => this.lit(n)).length / this.names.length;
    this.site.load(TM1637_AMPS + ((most - TM1637_AMPS) * share * this.pulse) / PULSE[7]!);
  }

  override light(name: string): Glow {
    return { level: this.lit(name) ? seen(this.pulse) : 0 };
  }
}

/** Bars of 0 to 9, -, E, H, L, P and blank: the font inside the MAX7219. Bit 6 is the bar on top. */
const CODE_B = [0x7e, 0x30, 0x6d, 0x79, 0x33, 0x5b, 0x5f, 0x70, 0x7f, 0x7b, 0x01, 0x4f, 0x37, 0x0e, 0x67, 0x00];

/** The chip MAX7219: eight rows with eight lights each. What does not fit into it goes on to the next one. */
export class Max7219 extends Device {
  readonly data = this.job('data')!;
  readonly clock = this.job('clock')!;
  readonly select = this.job('select')!;
  readonly next = this.job('next');
  /** The last 16 bits that came in. */
  private bits = 0;
  private readonly rows = new Uint8Array(8);
  private decode = 0;
  private strength = 0;
  private scanned = 1;
  private works = false;
  private test = false;

  override get ports(): Port[] {
    return [{ clock: this.clock, hears: this.data, select: this.select }];
  }

  override start(): void {
    this.rows.fill(0);
    Object.assign(this, { bits: 0, decode: 0, strength: 0, scanned: 1, works: false, test: false });
    this.changed();
  }

  /** The chip whose output leads to the input of this one and that moves on the same clock. */
  private get before(): Max7219 | undefined {
    return this.site.others(this.data).find((c): c is { device: Max7219; pin: string } => c.device instanceof Max7219 && c.device !== this && c.pin === c.device.next && c.device.follows(this) && awake(c.device))?.device;
  }
  private get after(): Max7219[] {
    if (this.next === undefined) return [];
    return this.site.others(this.next).flatMap(({ device, pin }) => (device instanceof Max7219 && device !== this && pin === device.data && this.follows(device) && awake(device) ? [device] : []));
  }
  private follows(other: Max7219): boolean {
    return this.site.others(this.clock).some((c) => c.device === other && c.pin === other.clock);
  }

  /** `count` bits come in, as many leave at the other end. */
  private shift(value: number, count: number): void {
    const out = this.bits >> (16 - count);
    this.bits = ((this.bits << count) | value) & 0xffff;
    for (const device of this.after) device.shift(out, count);
  }

  // The first chip of a row moves the bits of all the others.
  override swap(byte: number): undefined {
    if (!this.before) this.shift(byte, 8);
  }

  override edge(pin: string, high: boolean): void {
    if (pin === this.clock && high && !this.before) this.shift(this.high('data', false) ? 1 : 0, 1);
    if (pin === this.select && high) this.latch();
  }

  /** The select wire went up: the bits take effect. */
  private latch(): void {
    const [place, value] = [(this.bits >> 8) & 15, this.bits & 255];
    if (place >= 1 && place <= 8) this.rows[place - 1] = value;
    else if (place === 9) this.decode = value;
    else if (place === 10) this.strength = value & 15;
    else if (place === 11) this.scanned = (value & 7) + 1;
    else if (place === 12) this.works = !!(value & 1);
    else if (place === 15) this.test = !!(value & 1);
    else return;
    this.changed();
  }

  /** The lights of a row that are on. Bit 7 is the one on the left. */
  private row(y: number): number {
    if (this.test) return 255;
    if (!this.works || y >= this.scanned) return 0;
    const value = this.rows[y]!;
    return (this.decode >> y) & 1 ? (value & 0x80) | CODE_B[value & 15]! : value;
  }

  /** Share of the time that a light is on, measured against one of eight rows. */
  private get share(): number {
    return this.test ? 31 / 32 : (((2 * this.strength + 1) / 32) * 8) / this.scanned;
  }

  private changed(): void {
    this.version++;
    let lit = 0;
    for (let y = 0; y < 8; y++) for (let bits = this.row(y); bits; bits &= bits - 1) lit++;
    // 40 mA for a light while its row has its turn, 8 mA for the chip, 150 µA while it sleeps.
    this.site.load(this.works || this.test ? 0.008 + (lit * this.share * 0.04) / 8 : 0.00015);
  }

  override light(name: string): Glow {
    const [y, x] = name.split(',').map(Number) as [number, number];
    return { level: (this.row(y) << x) & 0x80 ? seen(this.share) : 0 };
  }
}

/** Current of one light, in amperes: dark, and all of it with all three colors at full. */
const DARK_AMPS = 0.001;
const FULL_AMPS = 0.06;

/** Lights in a row with a chip WS2812 in each. Each one keeps the first three bytes and hands on the rest. */
export class Ws2812 extends Device {
  readonly data = this.job('data')!;
  readonly next = this.job('next');
  readonly count = itemLights(this.site.item, this.site.props).length;
  /** Green, red, blue. A few want red first. */
  private readonly redFirst = colorLight(this.site.item)?.order === 'RGB';
  private readonly memory = new Uint8Array(this.count * 3);

  override start(): void {
    this.memory.fill(0);
    this.changed();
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
    this.site.load(this.count * DARK_AMPS + (sum / 765) * (FULL_AMPS - DARK_AMPS));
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

/** Digits, dots and colored lights: TM1637, MAX7219, WS2812. */
export const LIGHTS: Kinds = { tm1637: Tm1637, max7219: Max7219, ws2812: Ws2812 };

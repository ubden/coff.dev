import { itemLights, type Text } from '@coff/catalog';
import { Device, type Glow, type Port } from './device.ts';
import { awake, barOf, digitOf, digitsOf, fieldOf, seen } from './glow-lights.ts';

/** Bars of 0 to 9, -, E, H, L, P and blank: the font inside the chip. Bit 6 is the bar on top. */
const CODE_B = [0x7e, 0x30, 0x6d, 0x79, 0x33, 0x5b, 0x5f, 0x70, 0x7f, 0x7b, 0x01, 0x4f, 0x37, 0x0e, 0x67, 0x00];

/** One chip MAX7219: eight digits with eight lights each. */
class Chip {
  /** The last 16 bits that came in. */
  bits = 0;
  readonly rows = new Uint8Array(8);
  private decode = 0;
  private strength = 0;
  private scanned = 1;
  private works = false;
  private test = false;

  /** `count` bits come in, as many leave at the other end. */
  shift(value: number, count: number): number {
    const out = this.bits >> (16 - count);
    this.bits = ((this.bits << count) | value) & 0xffff;
    return out;
  }

  /** The select wire went up: the bits take effect. */
  latch(): void {
    const [place, value] = [(this.bits >> 8) & 15, this.bits & 255];
    if (place >= 1 && place <= 8) this.rows[place - 1] = value;
    else if (place === 9) this.decode = value;
    else if (place === 10) this.strength = value & 15;
    else if (place === 11) this.scanned = (value & 7) + 1;
    else if (place === 12) this.works = !!(value & 1);
    else if (place === 15) this.test = !!(value & 1);
  }

  /** The lights of a digit that are on. Bit 7 is the point, bit 6 the bar on top, bit 0 the one in the middle. */
  row(y: number): number {
    if (this.test) return 255;
    if (!this.works || y >= this.scanned) return 0;
    const value = this.rows[y]!;
    return (this.decode >> y) & 1 ? (value & 0x80) | CODE_B[value & 15]! : value;
  }

  /** The digits that take turns now. */
  get turns(): number {
    return this.test ? 8 : this.works ? this.scanned : 0;
  }

  /** Share of its turn in which a digit is on. */
  get on(): number {
    return this.test ? 31 / 32 : (2 * this.strength + 1) / 32;
  }

  /** Share of the time that a light is on, measured against one of eight digits. */
  get share(): number {
    return this.test ? this.on : (this.on * 8) / this.scanned;
  }

  /** Amperes: 40 mA for a light while its digit has its turn, 8 mA for the chip, 150 µA while it sleeps. */
  get amps(): number {
    if (!this.works && !this.test) return 0.00015;
    let lit = 0;
    for (let y = 0; y < 8; y++) for (let bits = this.row(y); bits; bits &= bits - 1) lit++;
    return 0.008 + (lit * this.share * 0.04) / 8;
  }
}

/** The most milliamperes for a light when only one, two or three digits take turns, and the resistor for it with lights of 2 V. */
const FEW: readonly (readonly [milliamps: number, kilohms: number])[] = [[10, 68], [20, 30], [30, 18]];
/** What is wrong with the resistor at ISET, in words. */
function adviceFor(milliamps: number, turns: number): Text | undefined {
  const few = FEW[turns - 1];
  const show = (n: number) => String(Math.round(n));
  if (milliamps < 0.5)
    return {
      tr: 'MAX7219 ışıklara akım vermiyor, çünkü ISET bacağında direnç yok. ISET ile V+ arasına bir direnç koy, 27 kΩ iyi bir başlangıçtır.',
      en: 'The MAX7219 gives the lights no current because its leg ISET has no resistor. Put a resistor between ISET and V+; 27 kΩ is a good start.',
    };
  if (few && milliamps > few[0] * 1.05)
    return {
      tr: `MAX7219 ısınır: yalnız ${turns} hane sırayla yanıyor ve her ışığa ${show(milliamps)} mA gidiyor. Üreticisi bu durumda en çok ${few[0]} mA'e izin verir. ISET direncini en az ${few[1]} kΩ yap.`,
      en: `The MAX7219 gets hot: only ${turns} ${turns > 1 ? 'digits take' : 'digit takes its'} turns and each light gets ${show(milliamps)} mA. Its maker allows ${few[0]} mA then. Use ${few[1]} kΩ or more at ISET.`,
    };
  if (milliamps > 43)
    return {
      tr: `MAX7219 her ışığa ${show(milliamps)} mA veriyor, ama 40 mA için yapılmış. ISET direncini en az 12 kΩ yap.`,
      en: `The MAX7219 sends ${show(milliamps)} mA through each light, but it is made for 40 mA. Use 12 kΩ or more at ISET.`,
    };
  return undefined;
}

/**
 * A module with one MAX7219 or with several in a row. What does not fit into a chip goes on to the next one, and
 * from the last one to the next module.
 */
export class Max7219 extends Device {
  readonly data = this.job('data')!;
  readonly clock = this.job('clock')!;
  readonly select = this.job('select')!;
  readonly next = this.job('next');
  /** The digits from left to right. Digit 0 of the chip is the one on the right, where the ones of a number stand. */
  private readonly digits = digitsOf(this);
  /** How many chips stand in a row: one for every eight columns of dots. The first one is the one at the input. */
  readonly count = this.digits.length ? 1 : Math.max(1, Math.round(fieldOf(this).cols / 8));
  private readonly chips = Array.from({ length: this.count }, () => new Chip());
  private readonly fromRight = this.entersRight();
  /** A chip without lights of its own. */
  private readonly loose = this.site.item.works!.pins?.digits !== undefined;

  override get ports(): Port[] {
    return [{ clock: this.clock, hears: this.data, select: this.select }];
  }

  /** Whether the data comes in at the right end of the dots. */
  private entersRight(): boolean {
    const { item, props } = this.site;
    const xs = itemLights(item, props).map((l) => l.at[0]);
    const at = item.pins.find((p) => p.id === this.data)?.at[0] ?? 0;
    return at > (Math.min(...xs) + Math.max(...xs)) / 2;
  }

  override start(): void {
    this.chips.forEach((_, i) => (this.chips[i] = new Chip()));
    this.changed();
  }

  /** The module whose output leads to the input of this one and that moves on the same clock. */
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

  /** Chips in this module and in those that hang behind it. */
  get row(): number {
    return this.count + (this.after[0]?.row ?? 0);
  }

  private shift(value: number, count: number): void {
    for (const chip of this.chips) value = chip.shift(value, count);
    for (const device of this.after) device.shift(value, count);
  }

  // The first module of a row moves the bits of all the others.
  override swap(byte: number): undefined {
    if (!this.before) this.shift(byte, 8);
  }

  override edge(pin: string, high: boolean): void {
    if (pin === this.clock && high && !this.before) this.shift(this.high('data', false) ? 1 : 0, 1);
    if (pin === this.select && high) {
      for (const chip of this.chips) chip.latch();
      this.changed();
    }
  }

  private changed(): void {
    this.version++;
    if (this.loose) return this.show();
    this.site.load(this.chips.reduce((sum, chip) => sum + chip.amps, 0));
  }

  /** The loose chip: the circuit works out the lights that hang on its legs, and what they take. */
  private show(): void {
    const [chip] = this.chips as [Chip];
    this.site.load(chip.turns ? 0.008 : 0.00015);
    const milliamps = this.site.scan?.({ rows: Array.from({ length: chip.turns }, (_, y) => chip.row(y)), on: chip.on });
    if (milliamps !== undefined && chip.turns) this.advice = adviceFor(milliamps, chip.turns);
  }

  override light(name: string): Glow {
    if (this.digits.length) {
      const [chip, place] = [this.chips[0]!, this.digits.indexOf(digitOf(name))];
      // The chip counts the bars the other way round: its bit 6 is the bar on top.
      const bar = barOf(name);
      const bit = bar === 7 ? 0x80 : 0x40 >> bar;
      return { level: place >= 0 && chip.row(this.digits.length - 1 - place) & bit ? seen(chip.share) : 0 };
    }
    const [y, x] = name.split(',').map(Number) as [number, number];
    const block = x >> 3;
    const chip = this.chips[this.fromRight ? this.count - 1 - block : block];
    return { level: chip && (chip.row(y) << (x & 7)) & 0x80 ? seen(chip.share) : 0 };
  }
}

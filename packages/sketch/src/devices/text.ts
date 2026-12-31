import { itemScreens, limitOf } from '@coff/catalog';
import type { Picture } from '@coff/project';
import { Canvas, Device, pinWith, type Kinds, type Site } from './device.ts';
import { Controller } from './text-controller.ts';

/** Colors of the blue glass: with light, without light, and a dot that lets the light through. */
const [LIT, DARK, WHITE, GREY] = [0x2456ea, 0x0c1a4c, 0xf1f6ff, 0x4d62a8];
/** Seconds that a blinking cursor shows and hides: 409.6 ms at 250 kHz, and the usual chip runs at 270 kHz. */
const BLINK = 0.379;
/** What the chip takes for itself, in amperes. The rest of what the catalogue names is the light. */
const CHIP_AMPS = 0.0017;

const between = (v: number): number => Math.max(0, Math.min(1, v));
const mix = (from: number, to: number, share: number): number => [16, 8, 0].reduce((sum, at) => sum | (Math.round(((from >> at) & 255) + (((to >> at) & 255) - ((from >> at) & 255)) * share) << at), 0);

/**
 * How clearly a dot can be seen, 0 to 1. The chip looks after its lines in turn, so every dot gets short
 * pulses, and also the dots that should stay empty get some. What the glass feels is their mean value.
 * With few lines the empty dots get more, which is why a display that nobody has set up yet shows one row
 * of boxes. `volts`: between the plus of the chip and its contrast pin.
 */
function seen(volts: number, on: boolean, lines: number): number {
  const mean = volts * Math.sqrt(((on ? 25 : 9) + lines - 1) / 25 / lines);
  // Usual glass for 4.5 V begins to show something at this value and is clear a quarter of a volt higher.
  return between((mean - 1.14) / 0.24);
}

/** A display for text: the controller, its glass and the light behind it. */
export abstract class TextDisplay extends Device {
  protected readonly chip = new Controller();
  readonly columns: number;
  readonly rows: number;
  private readonly canvas: Canvas;
  private stamp = '';

  constructor(site: Site) {
    super(site);
    const [wide, tall] = itemScreens(site.item)[0]?.pixels ?? [80, 16];
    [this.columns, this.rows] = [Math.floor(wide / 5), Math.floor(tall / 8)];
    // Between two characters there is room for one more dot.
    this.canvas = new Canvas(this.columns * 6 - 1, this.rows * 9 - 1);
  }

  /** Volts between the plus of the chip and its contrast pin. */
  abstract get contrast(): number;
  /** Brightness of the light behind the glass, 0 to 1. */
  protected abstract get glow(): number;

  override start(): void {
    this.chip.start();
    this.version++;
  }

  override feel(): void {
    this.burn();
  }

  /** The light takes most of the current. */
  protected burn(): void {
    const full = (limitOf(this.site.item, 'supplyMilliamps')?.value ?? 0) / 1000;
    this.site.load(CHIP_AMPS + this.glow * Math.max(0, full - CHIP_AMPS));
  }

  override written(): string[] {
    return Array.from({ length: this.rows }, (_, row) => Array.from({ length: this.columns }, (_, column) => this.chip.letter(column, row, this.columns)).join('').trimEnd());
  }

  override picture(): Picture | undefined {
    const { chip, canvas } = this;
    // The eye sees half of the light still as rather bright.
    const [light, volts] = [Math.round(Math.sqrt(this.glow) * 32) / 32, Math.round(this.contrast * 50) / 50];
    const covered = chip.blinks && Math.floor(this.site.now() / BLINK) % 2 === 1;
    const stamp = `${chip.version} ${light} ${volts} ${covered}`;
    if (stamp === this.stamp) return canvas;
    this.stamp = stamp;
    const ground = mix(DARK, LIT, light);
    const dot = mix(GREY, WHITE, light);
    // Without light the letters can hardly be made out.
    const lines = chip.two ? 16 : 8;
    const [lit, empty] = [true, false].map((on) => mix(ground, dot, seen(volts, on, lines) * (light ? 1 : 0.35))) as [number, number];
    for (let i = 0; i < canvas.width * canvas.height; i++) canvas.set(i % canvas.width, Math.floor(i / canvas.width), ground, 255);
    for (let row = 0; row < this.rows; row++)
      for (let column = 0; column < this.columns; column++)
        chip.cell(column, row, this.columns, covered)?.forEach((dots, y) => {
          for (let x = 0; x < 5; x++) canvas.set(column * 6 + x, row * 9 + y, (dots >> (4 - x)) & 1 ? lit : empty, 255);
        });
    canvas.version++;
    return canvas;
  }
}

/** The display with sixteen pins. The board moves each of them itself. */
export class Hd44780 extends TextDisplay {
  readonly select = this.job('select')!;
  readonly write = this.job('write');
  readonly enable = this.job('enable')!;
  /** From D0 to D7. */
  readonly data = this.jobs('data');
  readonly knob = this.job('contrast');
  private readonly plus = this.job('light');
  private readonly minus = pinWith(this.site.item, 'Backlight -')?.id;
  private readonly supply = this.site.item.pins.find((p) => p.kind === 'supply')?.id;
  /** The enable pin is 1. */
  private open = false;
  private speaks = false;
  /** Mean brightness, for a light that something else switches quickly. */
  private mean = { light: 0, at: -1 };

  override start(): void {
    super.start();
    Object.assign(this, { open: false, mean: { light: 0, at: -1 }, asked: { way: 'open', at: -1 } });
    this.hush();
  }

  /** What the pin RW said, and when. It nearly always hangs on GND, and measuring takes long. */
  private asked: { way: 'write' | 'read' | 'open'; at: number } = { way: 'open', at: -1 };

  /** What the program wants: to write, to read, or nobody knows because the pin has no wire. */
  get way(): 'write' | 'read' | 'open' {
    const now = this.site.now();
    if (this.asked.at < 0 || now - this.asked.at > 0.002) {
      const level = this.write === undefined ? 0 : this.site.level(this.write);
      this.asked = { way: level === undefined ? 'open' : level > 0.5 ? 'read' : 'write', at: now };
    }
    return this.asked.way;
  }

  override edge(pin: string, high: boolean): void {
    if (pin === this.plus || pin === this.minus) return this.burn();
    if (pin === this.write) this.asked.at = -1;
    // A pin that nobody holds keeps what it had.
    if (pin !== this.enable || high === this.open || this.site.level(pin) === undefined) return;
    this.open = high;
    const letter = this.high('select', true);
    if (this.way === 'write') {
      // With four wires nobody asks what D0 to D3 are.
      if (!high) this.chip.take(letter, this.data.reduce((sum, id, i) => ((i > 3 || this.chip.eight) && (this.site.level(id) ?? 1) > 0.5 ? sum | (1 << i) : sum), 0));
    } else if (!high) this.hush();
    else if (this.way === 'read') {
      // Now the display holds the data pins. With an open pin RW a real one does so too, but who knows when.
      const byte = this.chip.give(letter);
      this.speaks = true;
      this.data.forEach((id, i) => this.site.drive(id, (byte >> i) & 1 ? 'high' : 'low'));
    }
  }

  private hush(): void {
    if (this.speaks) for (const id of this.data) this.site.drive(id, undefined);
    this.speaks = false;
  }

  /** The person may have connected something else to the light. */
  override feel(): void {
    this.mean.at = this.asked.at = -1;
    super.feel();
  }

  /** Volts at the contrast pin. Undefined when nothing holds it. */
  get knobVolts(): number | undefined {
    return this.knob === undefined ? 0 : this.site.volts(this.knob);
  }

  get contrast(): number {
    const plus = this.supply === undefined ? 5 : (this.site.volts(this.supply) ?? 0);
    // An open contrast pin follows the plus of the chip, and nothing can be seen.
    return plus - (this.knobVolts ?? plus);
  }

  /** The text can be made out. */
  get clear(): boolean {
    return seen(this.contrast, true, 16) > 0.1;
  }

  /** The light behind the glass: a pin of it hangs in the air, or both lead somewhere. */
  get lamp(): 'open' | 'wired' {
    const ends = [this.plus, this.minus].map((pin) => (pin === undefined ? undefined : this.site.level(pin)));
    return ends.includes(undefined) ? 'open' : 'wired';
  }

  protected get glow(): number {
    const { site, plus, minus, mean } = this;
    if (plus === undefined || minus === undefined) return 0;
    const [up, down] = [site.level(plus), site.level(minus)];
    if (up === undefined || down === undefined) return 0;
    // A pin with PWM at one end.
    if (up > 0 && up < 1) return down > 0 ? 0 : up;
    if (down > 0 && down < 1) return up < 1 ? 0 : 1 - down;
    // The lights are white ones behind blue foil. They begin at 2.7 V.
    const volts = (site.volts(plus) ?? 0) - (site.volts(minus) ?? 0);
    const light = volts < 2.7 ? 0 : between(0.4 + ((volts - 2.7) / 1.7) * 0.6);
    const now = site.now();
    mean.light = mean.at < 0 ? light : mean.light + (light - mean.light) * (1 - Math.exp((mean.at - now) / 0.2));
    mean.at = now;
    return mean.light;
  }
}

/** Bits of the small board on the back, as nearly all of them are wired. D4 to D7 are the upper four. */
const [RS, RW, E, LIGHT] = [1, 2, 4, 8];

/** The same display behind a PCF8574, a chip that sets eight pins as the bytes say that come over I2C. */
export class Hd44780I2c extends TextDisplay {
  private pins = 255;
  private answer = 0;

  override start(): void {
    super.start();
    // After switching on all eight pins are 1, and the light is on.
    Object.assign(this, { pins: 255, answer: 0 });
  }

  override receive(bytes: readonly number[]): boolean {
    for (const byte of bytes) {
      const before = this.pins;
      this.pins = byte;
      if (before & E && !(byte & E)) {
        // What counts is what was there in the moment before.
        if (!(before & RW)) this.chip.take((before & RS) > 0, before | 0x0f);
      } else if (byte & E && !(before & E) && byte & RW) this.answer = this.chip.give((byte & RS) > 0);
      if ((before ^ byte) & LIGHT) this.burn();
    }
    return true;
  }

  override request(count: number): number[] {
    const { pins } = this;
    // The chip can only pull pins down that the board on the back leaves at 1.
    return new Array<number>(count).fill(pins & E && pins & RW ? pins & (this.answer | 0x0f) : pins);
  }

  /** The knob on the back is taken to be at the right place, where the text is clear and there are no boxes. */
  get contrast(): number {
    const plus = this.site.item.pins.find((p) => p.kind === 'supply');
    return 0.9 * ((plus && this.site.volts(plus.id)) ?? 0);
  }

  protected get glow(): number {
    return this.pins & LIGHT ? 1 : 0;
  }
}

/** Displays for text: HD44780 with and without its I2C board. */
export const TEXT: Kinds = { hd44780: Hd44780, 'hd44780-i2c': Hd44780I2c };

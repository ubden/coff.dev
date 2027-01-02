import type { PinHand } from '@coff/project';
import type { Contact } from './device.ts';
import { LeggedChip } from './store-chip.ts';

/** Registers of the MCP23017 as they lie one behind the other: each is there twice, for the pins A and B. */
const [DIRECTION, POLARITY, WATCHED, USUAL, COMPARE, SETTING, PULL_UP, FLAG, CAUGHT, PORT, LATCH] = [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20] as const;
const COUNT = 22;
/** Bits of the setting. */
const [APART, MIRROR, STAY, OPEN_DRAIN, ACTIVE_HIGH] = [0x80, 0x40, 0x20, 0x04, 0x02];
const BITS = [0, 1, 2, 3, 4, 5, 6, 7] as const;
const SIDES = [0, 1] as const;

/** The MCP23017: sixteen more pins over two wires. */
export class Mcp23017 extends LeggedChip {
  protected readonly share = 0.8;
  override readonly leads = true;
  private readonly registers = new Uint8Array(COUNT);
  private place = 0;
  /** The pins as they were at the last look, for messages about a change. */
  private readonly before = [0, 0];
  private readonly shown = new Map<string, string>();

  override start(): void {
    this.reset();
    this.shown.clear();
  }

  private reset(): void {
    this.registers.fill(0);
    // After switching on every pin only listens.
    this.registers[DIRECTION] = this.registers[DIRECTION + 1] = 255;
    this.place = 0;
  }

  /** While the leg RESET is at ground the chip is not there. */
  protected get busy(): boolean {
    const pin = this.job('reset');
    const held = pin !== undefined && this.bit(pin) === 0;
    this.advice = held ? { tr: 'MCP23017 cevap vermiyor, çünkü RESET bacağı GND\'ye bağlı. RESET\'i VDD\'ye bağla.', en: 'The MCP23017 does not answer because its leg RESET is at GND. Connect RESET to VDD.' } : undefined;
    return held;
  }

  override feel(): void {
    if (this.busy) this.reset();
    this.show();
  }
  override edge(pin: string, high: boolean): void {
    if (pin === this.job('reset') && !high) this.reset();
    this.show();
  }
  override act(): void {
    if (this.registers[WATCHED]! | this.registers[WATCHED + 1]!) this.show();
  }

  private get setting(): number {
    return this.registers[SETTING]!;
  }
  private readonly legs = this.jobs('out');
  private pin = (side: 0 | 1, i: number): string => this.legs[side * 8 + i]!;

  /** What the pins of one side are: an output as it was set, an input as the volts say. */
  private levels(side: 0 | 1): number {
    const { registers } = this;
    const outputs = ~registers[DIRECTION + side]!;
    let all = 0;
    for (const i of BITS) {
      const one = (outputs >> i) & 1 ? (registers[LATCH + side]! >> i) & 1 : (this.bit(this.pin(side, i)) ?? ((registers[PULL_UP + side]! >> i) & 1 ? 1 : (this.before[side]! >> i) & 1));
      all |= one << i;
    }
    return all;
  }

  /** The number of a register in the usual order. Undefined: there is none. */
  private register(place: number): number | undefined {
    if (!(this.setting & APART)) return place < COUNT ? place : undefined;
    // In the other order all registers of A come first, those of B from 16 on.
    const which = place & 15;
    return place < 32 && which < COUNT / 2 ? which * 2 + (place >> 4) : undefined;
  }
  private next(): void {
    const apart = (this.setting & APART) !== 0;
    // Without counting on, the chip only changes between A and B, which is handy for reading the pins again and again.
    if (this.setting & STAY) this.place = apart ? this.place : this.place ^ 1;
    else if (apart) this.place = (this.place & 15) === COUNT / 2 - 1 ? (this.place & 16) ^ 16 : this.place + 1;
    else this.place = (this.place + 1) % COUNT;
  }

  override receive(bytes: readonly number[]): boolean {
    this.place = bytes[0]!;
    for (const byte of bytes.slice(1)) {
      this.write(this.register(this.place), byte);
      this.next();
    }
    if (bytes.length > 1) this.show();
    return true;
  }

  private write(place: number | undefined, byte: number): void {
    const { registers } = this;
    if (place === undefined) return;
    const side = (place & 1) as 0 | 1;
    const kind = place - side;
    if (kind === FLAG || kind === CAUGHT) return;
    if (kind === SETTING) registers[SETTING] = registers[SETTING + 1] = byte & 0xfe;
    else if (kind === PORT) registers[LATCH + side] = byte;
    else registers[place] = byte;
    if (kind === WATCHED) this.before[side] = this.levels(side);
  }

  override request(count: number): number[] {
    const out = Array.from({ length: count }, () => {
      const byte = this.read(this.register(this.place));
      this.next();
      return byte;
    });
    this.show();
    return out;
  }

  private read(place: number | undefined): number {
    if (place === undefined) return 0;
    const side = (place & 1) as 0 | 1;
    const kind = place - side;
    this.look();
    const byte = kind === PORT ? this.levels(side) ^ this.registers[POLARITY + side]! : this.registers[place]!;
    // Whoever reads the pins has got the message.
    if (kind === PORT || kind === CAUGHT) this.registers[FLAG + side] = 0;
    return byte;
  }

  /** Looks for a change that the program wants to hear of. */
  private look(): void {
    const { registers } = this;
    for (const side of SIDES) {
      const watched = registers[WATCHED + side]!;
      const now = this.levels(side);
      const against = registers[COMPARE + side]!;
      const cause = watched & ((against & (now ^ registers[USUAL + side]!)) | (~against & (now ^ this.before[side]!)));
      this.before[side] = now;
      // The first change counts until the program has looked at it.
      if (!cause || registers[FLAG + side]) continue;
      registers[FLAG + side] = cause;
      registers[CAUGHT + side] = now ^ registers[POLARITY + side]!;
    }
  }

  private show(): void {
    const { registers, volts } = this;
    for (const side of SIDES)
      for (const i of BITS) {
        const listens = (registers[DIRECTION + side]! >> i) & 1;
        this.set(this.pin(side, i), listens ? ((registers[PULL_UP + side]! >> i) & 1 ? 'up' : undefined) : (registers[LATCH + side]! >> i) & 1 ? 'high' : 'low', volts);
      }
    this.look();
    const flags = SIDES.map((side) => registers[FLAG + side] !== 0);
    for (const side of SIDES) {
      const calls = this.setting & MIRROR ? flags.some(Boolean) : flags[side]!;
      const hand = this.setting & OPEN_DRAIN ? (calls ? 'low' : undefined) : calls === ((this.setting & ACTIVE_HIGH) !== 0) ? 'high' : 'low';
      this.set(`INT${'AB'[side]}`, hand, volts);
    }
  }

  private set(pin: string, hand: PinHand | undefined, volts: number): void {
    const now = `${hand as string | undefined} ${volts.toFixed(2)}`;
    if (this.shown.get(pin) === now) return;
    this.shown.set(pin, now);
    this.site.drive(pin, hand, volts);
  }
}

/** The PCF8574: eight more pins. They pull strongly to ground but only weakly to plus, so a 1 is also an input. */
export class Pcf8574 extends LeggedChip {
  protected readonly share = 0.7;
  protected readonly busy = false;
  override readonly leads = true;
  private readonly pins = this.jobs('out');
  /** Behind these there is a transistor, which pulls its pin to ground while the bit is 1. */
  private readonly turned = this.pins.map((pin) => !!this.site.item.works?.inverts?.includes(pin));
  private readonly calls = this.site.item.pins.some((p) => p.id === 'INT');
  private latch = 255;
  /** The pins as the program saw them last. */
  private seen = 255;
  private last = 255;
  private readonly shown = new Map<string, string>();

  override start(): void {
    this.latch = this.seen = this.last = 255;
    this.shown.clear();
  }
  override feel(): void {
    this.show();
  }
  override edge(): void {
    this.show();
  }
  override act(): void {
    if (this.calls) this.show();
  }

  /** What hangs on its pin number 0 to 7. */
  behind(pin: number): readonly Contact[] {
    return this.site.others(this.pins[pin]!);
  }

  private get levels(): number {
    let all = 0;
    for (const i of BITS) if ((this.latch >> i) & 1) all |= (this.turned[i] ? 1 : (this.bit(this.pins[i]!) ?? (this.site.volts(this.pins[i]!) === undefined ? 1 : (this.last >> i) & 1))) << i;
    return (this.last = all);
  }

  override receive(bytes: readonly number[]): boolean {
    // Every byte of a message shows, one after the other.
    for (const byte of bytes) {
      this.latch = byte;
      this.show();
    }
    if (this.calls) {
      this.seen = this.levels;
      this.show();
    }
    return true;
  }
  override request(count: number): number[] {
    this.seen = this.levels;
    this.show();
    return new Array<number>(count).fill(this.seen);
  }

  private show(): void {
    const { volts } = this;
    for (const i of BITS) {
      const one = (this.latch >> i) & 1;
      if (this.turned[i]) this.set(this.pins[i]!, one ? 'low' : undefined, volts);
      else this.set(this.pins[i]!, one ? 'up' : 'low', volts);
    }
    // The message ends when the pins are again as the program knows them, or when it looks.
    if (this.calls) this.set('INT', this.levels === this.seen ? undefined : 'low', volts);
  }
  private set(pin: string, hand: PinHand | undefined, volts: number): void {
    const now = `${hand as string | undefined} ${volts.toFixed(2)}`;
    if (this.shown.get(pin) === now) return;
    this.shown.set(pin, now);
    this.site.drive(pin, hand, volts);
  }
}

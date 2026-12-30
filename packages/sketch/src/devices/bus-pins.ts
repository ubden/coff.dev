import { BusChip } from './bus-chip.ts';
import type { Door, Port } from './device.ts';
import { Mcp23017 } from './store-pins.ts';

/** Registers of the MCP23008. */
const [DIRECTION, POLARITY, WATCHED, USUAL, COMPARE, SETTING, PULL_UP, FLAG, CAUGHT, PORT, LATCH] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
const COUNT = 11;
/** Bits of the setting. */
const [STAY, OPEN_DRAIN, ACTIVE_HIGH] = [0x20, 0x04, 0x02];

/** The MCP23008: eight more pins over two wires. */
export class Mcp23008 extends BusChip {
  private readonly registers = new Uint8Array(COUNT);
  private place = 0;
  /** The pins as they were at the last look, for messages about a change. */
  private before = 0;

  override start(): void {
    super.start();
    this.reset();
  }
  private reset(): void {
    this.registers.fill(0);
    // After switching on every pin only listens.
    this.registers[DIRECTION] = 255;
    this.place = 0;
    this.before = 0;
  }

  /** While the leg RESET is at ground the chip is not there. */
  protected override get busy(): boolean {
    const pin = this.job('reset');
    const held = pin !== undefined && this.bit(pin, 0.8) === 0;
    this.advice = held ? { tr: "MCP23008 cevap vermiyor, çünkü RESET bacağı GND'ye bağlı. RESET'i VDD'ye bağla.", en: 'The MCP23008 does not answer because its leg RESET is at GND. Connect RESET to VDD.' } : undefined;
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
    if (this.registers[WATCHED]) this.show();
  }

  /** What the pins are: an output as it was set, an input as the volts say. */
  private get levels(): number {
    const { registers } = this;
    let all = 0;
    this.jobs('out').forEach((pin, i) => {
      const listens = (registers[DIRECTION]! >> i) & 1;
      const usual = ((registers[PULL_UP]! | this.before) >> i) & 1;
      all |= (listens ? (this.bit(pin, 0.8) ?? usual) : (registers[LATCH]! >> i) & 1) << i;
    });
    return all;
  }

  private next(): void {
    if (!(this.registers[SETTING]! & STAY)) this.place = (this.place + 1) % COUNT;
  }
  override receive(bytes: readonly number[]): boolean {
    if (!bytes.length) return true;
    this.place = bytes[0]! % COUNT;
    for (const byte of bytes.slice(1)) {
      const { place, registers } = this;
      if (place === PORT) registers[LATCH] = byte;
      else if (place === SETTING) registers[place] = byte & 0x3e;
      else if (place !== FLAG && place !== CAUGHT) registers[place] = byte;
      if (place === WATCHED) this.before = this.levels;
      this.next();
    }
    if (bytes.length > 1) this.show();
    return true;
  }
  override request(count: number): number[] {
    const out = Array.from({ length: count }, () => {
      const { place, registers } = this;
      this.look();
      const byte = place === PORT ? this.levels ^ registers[POLARITY]! : registers[place]!;
      // Whoever reads the pins has got the message.
      if (place === PORT || place === CAUGHT) registers[FLAG] = 0;
      this.next();
      return byte;
    });
    this.show();
    return out;
  }

  /** Looks for a change that the program wants to hear of. */
  private look(): void {
    const { registers } = this;
    const now = this.levels;
    const against = registers[COMPARE]!;
    const cause = registers[WATCHED]! & ((against & (now ^ registers[USUAL]!)) | (~against & (now ^ this.before)));
    this.before = now;
    // The first change counts until the program has looked at it.
    if (!cause || registers[FLAG]) return;
    registers[FLAG] = cause;
    registers[CAUGHT] = now ^ registers[POLARITY]!;
  }

  private show(): void {
    const { registers } = this;
    this.jobs('out').forEach((pin, i) => {
      const listens = (registers[DIRECTION]! >> i) & 1;
      this.set(pin, listens ? ((registers[PULL_UP]! >> i) & 1 ? 'up' : undefined) : (registers[LATCH]! >> i) & 1 ? 'high' : 'low');
    });
    this.look();
    const pin = this.site.item.pins.find((p) => p.kind === 'output' && p.id.startsWith('INT'))?.id;
    if (pin === undefined) return;
    const calls = registers[FLAG] !== 0;
    const setting = registers[SETTING]!;
    this.set(pin, setting & OPEN_DRAIN ? (calls ? 'low' : undefined) : calls === ((setting & ACTIVE_HIGH) !== 0) ? 'high' : 'low');
  }
}

/** The leg numbers count in the address of the MCP23S17 only after this bit of its setting is set. */
const LEGS_COUNT = 0x08;
const FIRST_SETTING = 0x0a;

/** The MCP23S17: the MCP23017 with SPI in place of I2C. The first byte says whether it is meant, the second one which register. */
export class Mcp23s17 extends Mcp23017 {
  private head: number | undefined;
  private message: number[] = [];

  /** It has no I2C. */
  override get ownAddress(): number {
    return -1;
  }

  private get number(): number {
    // The register lies at two places. Reading it changes nothing.
    super.receive([FIRST_SETTING]);
    const [setting = 0] = super.request(1);
    return setting & LEGS_COUNT ? ['A0', 'A1', 'A2'].reduce((sum, leg, i) => sum + (this.bit(leg) ?? 0) * 2 ** i, 0) : 0;
  }

  override edge(pin: string, high: boolean): void {
    if (pin === this.ports[0]?.select) {
      // What came in goes to the pins at the end of the message.
      if (this.message.length > 1) super.receive(this.message);
      this.head = undefined;
      this.message = [];
    }
    super.edge(pin, high);
  }

  override swap(byte: number, _port: Port): number | undefined {
    if (this.busy) return undefined;
    if (this.head === undefined) {
      this.head = byte >> 1 === (0x20 | this.number) ? byte : -1;
      return undefined;
    }
    if (this.head < 0) return undefined;
    if (!this.message.length) {
      this.message = [byte];
      if (this.head & 1) super.receive(this.message);
      return undefined;
    }
    if (this.head & 1) return super.request(1)[0];
    this.message.push(byte);
    return undefined;
  }
}

/** The TCA9548A: a switch that joins the I2C wires with up to eight other pairs, so that equal sensors do not meet. */
export class Tca9548a extends BusChip {
  /** One bit for each pair. */
  private open = 0;

  override start(): void {
    this.open = 0;
  }
  protected override get busy(): boolean {
    const pin = this.job('reset');
    const held = pin !== undefined && this.bit(pin) === 0;
    this.advice = held ? { tr: "TCA9548A cevap vermiyor, çünkü RST ucu GND'ye bağlı. O ucu boş bırak ya da artıya bağla.", en: 'The TCA9548A does not answer because its pin RST is at GND. Leave it open or connect it to plus.' } : undefined;
    if (held) this.open = 0;
    return held;
  }
  override edge(pin: string, high: boolean): void {
    if (pin === this.job('reset') && !high) this.open = 0;
  }

  override get further(): readonly Door[] {
    const clocks = this.jobs('clock');
    return this.jobs('data').map((data, i) => ({ data, clock: clocks[i]!, open: ((this.open >> i) & 1) === 1 }));
  }
  override receive(bytes: readonly number[]): boolean {
    if (bytes.length) this.open = bytes.at(-1)!;
    return true;
  }
  override request(count: number): number[] {
    return new Array<number>(count).fill(this.open);
  }
}

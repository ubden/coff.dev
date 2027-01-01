/** What a chip does when somebody calls it. */
export interface Called {
  /** Whether it answers to this address. */
  meet(address: number, asks: boolean): boolean;
  byteIn(byte: number): boolean;
  byteOut(): number;
  ended(): void;
}
/** The two wires, as the chip sees them. */
export interface Wires {
  data(): boolean;
  clock(): boolean;
  /** Pulls SDA down, or lets it go. */
  pull(low: boolean): void;
}

/** I2C that a program makes itself, bit by bit, with pinMode and digitalWrite: https://www.nxp.com/docs/en/user-guide/UM10204.pdf, chapter 3.1. */
export class HandWire {
  private readonly chip: Called;
  private readonly wires: Wires;
  /** `in`: bits come. `out`: bits go back. `yes`, `no`: the ninth bit of a byte that came. `asked`: that of one that went. */
  private now: 'idle' | 'in' | 'yes' | 'no' | 'out' | 'asked' = 'idle';
  private bits = 0;
  private byte = 0;
  /** The next byte that comes is an address. */
  private first = true;
  private asks = false;
  /** Somebody called this chip, and the message is not over. */
  private open = false;

  constructor(chip: Called, wires: Wires) {
    this.chip = chip;
    this.wires = wires;
  }

  /** SDA moves only while SCL is low. When it moves at another time, a message begins or ends. */
  data(high: boolean): void {
    if (!this.wires.clock()) return;
    this.over();
    if (high) return;
    this.now = 'in';
    this.first = true;
    this.bits = this.byte = 0;
  }

  clock(high: boolean): void {
    if (high) {
      if (this.now === 'in') {
        this.byte = (this.byte << 1) | Number(this.wires.data());
        this.bits++;
      } else if (this.now === 'asked' && this.wires.data()) this.now = 'idle';
      return;
    }
    if (this.now === 'in' && this.bits === 8) this.take();
    else if (this.now === 'yes' || this.now === 'asked') this.next();
    else if (this.now === 'no') this.now = 'idle';
    else if (this.now === 'out') {
      if (this.bits === 8) {
        this.now = 'asked';
        this.wires.pull(false);
      } else this.give();
    }
  }

  private take(): void {
    const { byte, chip } = this;
    let yes: boolean;
    if (this.first) {
      this.first = false;
      this.asks = !!(byte & 1);
      yes = this.open = chip.meet(byte >> 1, this.asks);
    } else yes = chip.byteIn(byte);
    this.now = yes ? 'yes' : 'no';
    if (yes) this.wires.pull(true);
  }
  private next(): void {
    this.bits = this.byte = 0;
    this.now = this.asks ? 'out' : 'in';
    if (this.asks) {
      this.byte = this.chip.byteOut();
      this.give();
    } else this.wires.pull(false);
  }
  private give(): void {
    this.wires.pull(!((this.byte >> (7 - this.bits++)) & 1));
  }

  /** The message is over, or the power went away. */
  over(): void {
    this.now = 'idle';
    if (!this.open) return;
    this.open = false;
    this.wires.pull(false);
    this.chip.ended();
  }
}

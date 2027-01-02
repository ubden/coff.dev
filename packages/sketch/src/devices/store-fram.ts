import type { Text } from '@coff/catalog';
import { BusChip } from './bus-chip.ts';
import { HELD } from './bus-memory.ts';
import type { Port } from './device.ts';

const [WRITE_ON, WRITE_OFF, STATUS, SETTINGS, READ, WRITE, IDENTITY] = [0x06, 0x04, 0x05, 0x01, 0x03, 0x02, 0x9f];

const FORBIDDEN: Text = {
  tr: 'Bellek çipi yazmadı, çünkü izni yok. Her yazma emrinden önce tek başına 0x06 gönder: CS alçak, 0x06, CS yüksek. Kütüphanede bu writeEnable(true); ile olur.',
  en: 'The memory chip did not write because it had no permission. Send 0x06 alone before each order to write: CS low, 0x06, CS high. In the library writeEnable(true); does that.',
};
const GUARDED: Text = {
  tr: 'Bellek çipi yazmadı, çünkü bu yer korunuyor. Koruma bitleri 0x01 emriyle kalkar: önce 0x06, sonra 0x01 ve 0 gönder.',
  en: 'The memory chip did not write because this place is protected. The order 0x01 takes the protection bits away: send 0x06 first, then 0x01 and 0.',
};

/**
 * A ferroelectric memory that talks over SPI: MB85RS64V. It needs no pause after writing and does not forget. Each
 * message that writes needs the permission just before it, and that is used up when the select pin goes up.
 */
export class FramSpi extends BusChip {
  /** New ones hold zeros or anything else, the data sheet promises nothing. */
  readonly cells = new Uint8Array(this.site.item.works!.stores!.bytes);
  private settings = 0;
  private allowed = false;
  /** The order and its place, and how many bytes have come since the select pin went down. */
  private message: number[] = [];
  private count = 0;
  private place = 0;

  override start(): void {
    super.start();
    this.message = [];
    this.count = 0;
    this.allowed = false;
    this.advice = undefined;
  }
  override resume(before: FramSpi): void {
    this.settings = before.settings;
  }

  override edge(pin: string, high: boolean): void {
    if (pin !== this.ports[0]?.select) return;
    if (high) this.finish();
    this.message = [];
    this.count = 0;
  }
  private finish(): void {
    const [order = -1, value] = this.message;
    if (order === WRITE_ON) this.allowed = true;
    else if (order === WRITE_OFF) this.allowed = false;
    else if (order === SETTINGS && value !== undefined) {
      // A low WP pin locks the register once its top bit is set.
      if (this.allowed && !(this.settings & 0x80 && !this.high('protect', true))) this.settings = value & 0x8c;
      this.allowed = false;
    } else if (order === WRITE) this.allowed = false;
  }
  /** Two bits protect the upper quarter, the upper half or everything. */
  private guards(at: number): boolean {
    const share = [0, 1 / 4, 1 / 2, 1][(this.settings >> 2) & 3]!;
    return at >= this.cells.length * (1 - share);
  }

  override swap(byte: number, _port: Port): number | undefined {
    // A low hold pin stops the talk. Without a wire the resistors of a module keep it high.
    if (!this.high('hold', true)) {
      if (!this.count) this.advice = HELD;
      return undefined;
    }
    if (this.advice === HELD) this.advice = undefined;
    const at = this.count++;
    if (at < 3) this.message.push(byte);
    const order = this.message[0]!;
    if (!at) return undefined;
    if (order === STATUS) return this.settings | (this.allowed ? 2 : 0);
    // Fujitsu, its mark that more follows, and then density and product: 64 kbit.
    if (order === IDENTITY) return [0x04, 0x7f, 0x03, 0x02][at - 1];
    if (order !== READ && order !== WRITE) return undefined;
    if (at < 3) return undefined;
    if (at === 3) this.place = (this.message[1]! * 256 + this.message[2]!) % this.cells.length;
    const here = this.place;
    this.place = (this.place + 1) % this.cells.length;
    if (order === READ) return this.cells[here];
    if (!this.allowed) this.advice = FORBIDDEN;
    else if (this.guards(here)) this.advice = GUARDED;
    else {
      this.advice = undefined;
      this.cells[here] = byte;
      this.version++;
    }
    return undefined;
  }
}

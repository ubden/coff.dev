import type { Text } from '@coff/catalog';
import { BusChip } from './bus-chip.ts';
import { Device, type Port } from './device.ts';

const SECTOR = 4096;
const PAGE = 256;

/** Seconds that the chip is busy, as they usually are. */
const TIMES = { page: 0.4e-3, sector: 45e-3, small: 120e-3, block: 150e-3, chip: 20, settings: 10e-3 };

const WRITE_ON = 0x06;
const WRITE_OFF = 0x04;
const PROGRAM = 0x02;
const READ = 0x03;
const FAST = 0x0b;
const STATUS = 0x05;
const SLEEP = 0xb9;
const WAKE = 0xab;
const ERASE = new Map([
  [0x20, SECTOR],
  [0x52, 32768],
  [0xd8, 65536],
]);
const ERASE_ALL = [0xc7, 0x60];

const BUSY: Text = {
  tr: 'Bellek çipi daha önceki işini bitirmedi, bu yüzden yeni emri dinlemedi. Önce bekle: 0x05 emriyle okunan durum baytının en alt biti 0 olunca hazırdır.',
  en: 'The memory chip was still busy with the order before, so it did not listen to the new one. Wait first: it is ready when the lowest bit of the status byte, which order 0x05 reads, is 0.',
};
const FORBIDDEN: Text = {
  tr: 'Bellek çipi yazmadı ve silmedi, çünkü izni yok. Her yazma ya da silme emrinden önce tek başına 0x06 gönder: CS alçak, 0x06, CS yüksek.',
  en: 'The memory chip did not write or erase because it had no permission. Send 0x06 alone before each order to write or erase: CS low, 0x06, CS high.',
};
const FULL: Text = {
  tr: 'Bellekte yanlış sayılar kaldı, çünkü dolu bir yerin üstüne yazdın. Flash bellek yalnız silinmiş yere doğru yazılır. Önce 0x20 emriyle o yerin 4096 baytını sil.',
  en: 'Wrong numbers are in the memory now because you wrote over a place that was not empty. Flash memory is only written correctly where it was erased. Erase the 4096 bytes of that place with the order 0x20 first.',
};

const GUARDED: Text = {
  tr: 'Bellek çipi yazmadı ve silmedi, çünkü bu yer korunuyor. Koruma bitleri 0x01 emriyle kalkar: önce 0x06, sonra 0x01 ve 0 gönder.',
  en: 'The memory chip did not write or erase because this place is protected. The order 0x01 takes the protection bits away: send 0x06 first, then 0x01 and 0.',
};
/** A memory whose hold pin is low from the first byte of a message on hears none of it. */
export const HELD: Text = {
  tr: "Bellek çipi cevap vermiyor, çünkü HOLD bacağı GND'de. Bu bacak konuşmayı durdurur. Onu çipin artısına bağla.",
  en: 'The memory chip does not answer because its pin HOLD is at GND. That pin stops the talk. Connect it to the plus of the chip.',
};
const SEALED: Text = {
  tr: "Koruma bitleri değişmedi, çünkü kilitliler. Kilidi açmak için WP pinini 3,3 V'a bağla ya da çipin elektriğini kesip ver.",
  en: 'The protection bits did not change because they are locked. To open the lock connect the pin WP to 3.3 V, or switch the power of the chip off and on.',
};

/**
 * The memories W25Q32, W25Q64 and W25Q128 of Winbond. They keep their contents without power. A page can only turn ones
 * into zeros, so it has to be erased first, and each of these orders needs the permission to write just before.
 * Bits in its first two registers protect a part of it, and a low WP pin locks those bits.
 * Left out: reading over two or four wires, locks for single blocks, and the registers with secrets.
 */
export class W25q extends BusChip {
  /** The first sector, which people can look at. The others exist as soon as something is written there. */
  readonly cells = new Uint8Array(SECTOR).fill(255);
  /** Bytes from the first to the one behind the last that its protection bits lock. All others, when they are the other way round. */
  private guards(from: number, size: number): boolean {
    const [low = 0, high = 0] = this.settings;
    const bits = (low >> 2) & 7;
    const many = !bits ? 0 : bits === 7 ? this.size : low & 0x40 ? Math.min(32768, SECTOR << (bits - 1)) : Math.min(this.size, Math.max(65536, this.size / 64) << (bits - 1));
    const first = low & 0x20 ? 0 : this.size - many;
    const inside = many > 0 && from < first + many && from + size > first;
    const outside = from < first || from + size > first + many;
    return high & 0x40 ? outside : inside;
  }
  /** Nobody can change the protection bits. With four wires (bit QE) WP is no such pin any more. */
  private get sealed(): boolean {
    const [low = 0, high = 0] = this.settings;
    return !!(high & 1) || (!!(low & 0x80) && !(high & 2) && !this.high('protect', true));
  }

  private sectors = new Map<number, Uint8Array>([[0, this.cells]]);
  private message: number[] = [];
  private place = 0;
  private allowed = false;
  private asleep = false;
  private readonly settings = [0, 0, 0x60];
  private ready = 0;

  /** Megabits, from its name. */
  get megabits(): number {
    const { chip, name } = this.site.item;
    return Number(/W25Q(\d+)/.exec(`${[chip].flat().join()} ${name}`)?.[1] ?? 64);
  }
  get size(): number {
    return this.megabits * 131072;
  }
  /** What the size is in the identity of the chip: a power of two. */
  private get power(): number {
    return Math.log2(this.size);
  }

  /** Every piece that something was written into, by its number, and the way to put it back. */
  get pieces(): ReadonlyMap<number, Uint8Array> {
    return this.sectors;
  }
  putPiece(at: number, bytes: Uint8Array): void {
    if (at * SECTOR >= this.size) return;
    if (!this.sectors.has(at)) this.sectors.set(at, new Uint8Array(SECTOR).fill(255));
    this.sectors.get(at)!.set(bytes.subarray(0, SECTOR));
  }

  /** Empty, as it comes from the shop. */
  clear(): void {
    this.sectors = new Map([[0, this.cells.fill(255)]]);
  }

  override resume(before: Device): void {
    this.sectors = new Map((before as W25q).sectors);
    this.sectors.set(0, this.cells);
    this.settings.splice(0, 3, ...(before as W25q).settings);
  }
  override start(): void {
    super.start();
    this.message = [];
    this.allowed = this.asleep = false;
    this.ready = 0;
    this.advice = undefined;
    // This lock only holds until the power is gone.
    this.settings[1]! &= ~1;
  }

  private get working(): boolean {
    return this.site.now() < this.ready;
  }
  private work(seconds: number): void {
    this.ready = this.site.now() + seconds;
    this.allowed = false;
    this.version++;
  }
  private get status(): number {
    return (this.settings[0]! & 0xfc) | (this.allowed ? 2 : 0) | (this.working ? 1 : 0);
  }
  private get address(): number {
    return (this.message[1]! * 65536 + this.message[2]! * 256 + this.message[3]!) % this.size;
  }

  private read(): number {
    const byte = this.sectors.get(Math.floor(this.place / SECTOR))?.[this.place % SECTOR] ?? 255;
    this.place = (this.place + 1) % this.size;
    return byte;
  }

  /** Orders that change something count only when the select pin goes up behind them. */
  override edge(pin: string, high: boolean): void {
    if (pin !== this.ports[0]?.select) return;
    if (high) this.finish();
    this.message = [];
  }
  private finish(): void {
    const { message } = this;
    const [order = -1] = message;
    if (this.asleep) {
      if (order === WAKE) this.asleep = false;
      return;
    }
    const changes = order === PROGRAM || ERASE.has(order) || ERASE_ALL.includes(order);
    const register = [1, 0x31, 0x11].indexOf(order);
    if (this.working) {
      if (changes) this.advice = BUSY;
      return;
    }
    if (order === WRITE_ON) this.allowed = true;
    else if (order === 0x50 && !this.sealed) this.allowed = true;
    else if (order === WRITE_OFF) this.allowed = false;
    else if (order === SLEEP) this.asleep = true;
    else if (order === 0x99) this.start();
    else if (!this.allowed) {
      if (changes) this.advice = FORBIDDEN;
    } else if (changes && this.guards(...this.meant(order))) this.advice = GUARDED;
    else if (order === PROGRAM && message.length > 4) this.program(message.slice(4));
    else if (ERASE.has(order) && message.length >= 4) this.erase(ERASE.get(order)!);
    else if (ERASE_ALL.includes(order)) {
      this.clear();
      this.advice = undefined;
      this.work((TIMES.chip * this.megabits) / 64);
    } else if (register >= 0 && message.length > 1) {
      if (this.sealed) return void (this.advice = SEALED);
      message.slice(1, 3).forEach((value, i) => (this.settings[register + i] = value));
      this.work(TIMES.settings);
    }
  }
  /** The bytes that an order would change. */
  private meant(order: number): [from: number, size: number] {
    if (ERASE_ALL.includes(order)) return [0, this.size];
    const size = ERASE.get(order) ?? PAGE;
    return [Math.floor(this.address / size) * size, size];
  }
  private program(values: number[]): void {
    const { address } = this;
    const at = Math.floor(address / SECTOR);
    let sector = this.sectors.get(at);
    if (!sector) this.sectors.set(at, (sector = new Uint8Array(SECTOR).fill(255)));
    const page = (address % SECTOR) - (address % PAGE);
    const wrong = values.length <= PAGE && values.some((value, i) => (value & ~sector[page + ((address + i) % PAGE)]!) !== 0);
    this.advice = wrong ? FULL : undefined;
    // Behind the last byte of a page comes its first one again.
    values.forEach((value, i) => (sector[page + ((address + i) % PAGE)]! &= value));
    this.work(TIMES.page);
  }
  private erase(size: number): void {
    this.advice = undefined;
    const from = Math.floor(this.address / size) * (size / SECTOR);
    for (let at = from; at < from + size / SECTOR; at++) {
      if (at) this.sectors.delete(at);
      else this.cells.fill(255);
    }
    this.work(size === SECTOR ? TIMES.sector : size === 32768 ? TIMES.small : TIMES.block);
  }

  override swap(byte: number, _port: Port): number | undefined {
    // A low hold pin stops the talk. Without a wire the resistors of a module keep it high.
    if (!this.high('hold', true)) {
      if (!this.message.length) this.advice = HELD;
      return undefined;
    }
    if (this.advice === HELD) this.advice = undefined;
    const { message } = this;
    const at = message.length;
    // Longer than an address and a page nothing has to be kept.
    if (at < 4 + 8 * PAGE) message.push(byte);
    const order = message[0]!;
    if (!at) return undefined;
    if (this.asleep && order !== WAKE) return undefined;
    if (order === STATUS) return this.status;
    if (this.working) return undefined;
    switch (order) {
      case 0x35:
        return this.settings[1];
      case 0x15:
        return this.settings[2];
      case 0x9f:
        return at < 4 ? [0xef, 0x40, this.power][at - 1] : undefined;
      case WAKE:
        return at < 4 ? undefined : this.power - 1;
      case 0x90:
        return at < 4 ? undefined : [0xef, this.power - 1][at % 2];
      // Eight bytes that are different in every chip.
      case 0x4b:
        return at < 5 ? undefined : at < 13 ? (this.site.uid.charCodeAt((at - 5) % this.site.uid.length) * (at * 7 + 1)) & 255 : undefined;
      case READ:
      case FAST: {
        const from = order === READ ? 4 : 5;
        if (at === from) this.place = this.address;
        return at < from ? undefined : this.read();
      }
      default:
        return undefined;
    }
  }
}

/** The second address of the FRAM tells who made it. */
class Identity extends Device {
  override request(count: number): number[] {
    // Maker 00A and product 510 share three bytes.
    return Array.from({ length: count }, (_, i) => [0x00, 0xa5, 0x10][i % 3]!);
  }
}
const IDENTITY = 0x7c;

const LOCKED: Text = {
  tr: "Bellek yazılanı saklamıyor, çünkü WP pini yüksek. Yazmak için WP'yi boş bırak ya da GND'ye bağla.",
  en: 'The memory does not keep what is written, because its pin WP is high. Leave WP open or connect it to GND to write.',
};

/** The memory MB85RC256V and its smaller sisters: 32,768 bytes or less that need no pause after writing and do not forget. */
export class Fram extends BusChip {
  /** New ones hold zeros or anything else, the data sheet promises nothing. */
  readonly cells = new Uint8Array(this.site.item.works?.stores?.bytes ?? 32768);
  private place = 0;
  private readonly identity = new Identity(this.site);

  override beside(address: number): Device | undefined {
    return address === IDENTITY && this.cells.length === 32768 ? this.identity : undefined;
  }
  override start(): void {
    super.start();
    this.place = 0;
  }
  override receive(bytes: readonly number[]): boolean {
    if (bytes.length < 2) return true;
    this.place = ((bytes[0]! << 8) | bytes[1]!) % this.cells.length;
    const values = bytes.slice(2);
    if (!values.length) return true;
    const locked = this.high('protect', false);
    this.advice = locked ? LOCKED : undefined;
    for (const value of values) {
      if (!locked) this.cells[this.place] = value;
      this.place = (this.place + 1) % this.cells.length;
    }
    this.version++;
    return true;
  }
  override request(count: number): number[] {
    return Array.from({ length: count }, () => {
      const byte = this.cells[this.place]!;
      this.place = (this.place + 1) % this.cells.length;
      return byte;
    });
  }
}

import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { ESP_CHIPS, slip, unslip, type EspChip, type Signals } from '../src/index.ts';
import { PlayedBoard, type Faults } from './played.ts';

export interface PlayedEspWith extends Faults {
  chip?: string;
  /** Megabytes of flash. */
  megabytes?: number;
  /** BOOT has to be held by hand: the two wires of the port lead nowhere. */
  byHand?: boolean;
  /** The port belongs to the chip. */
  own?: boolean;
  /** The converter cannot talk fast. */
  slow?: boolean;
  /** Words of the fuses, by their address. */
  words?: Readonly<Record<number, number>>;
  /** So many blocks arrive with a wrong sum. */
  hurts?: number;
}

const le = (b: ArrayLike<number>, at: number) => ((b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16)) + b[at + 3]! * 2 ** 24) >>> 0;
const out32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24];

/** A chip of Espressif with the loader in its ROM, as the paper "Serial Protocol" describes it. */
export class PlayedEsp extends PlayedBoard {
  readonly chip: EspChip;
  readonly flash: Uint8Array;
  /** Sectors that were wiped. */
  readonly wiped = new Set<number>();
  /** The loader runs. */
  loading = false;
  starts = 0;
  attached = false;
  private readonly with: PlayedEspWith;
  private readonly words = new Map<number, number>();
  private got: number[] = [];
  private inside = false;
  private at = 0;
  private packed: number[] | undefined;
  private baud = 115200;
  private hurts: number;

  constructor(all: PlayedEspWith = {}) {
    super(all);
    this.with = all;
    this.hurts = all.hurts ?? 0;
    this.chip = ESP_CHIPS.find((c) => c.name === (all.chip ?? 'ESP32'))!;
    this.flash = new Uint8Array((all.megabytes ?? 4) * 2 ** 20).fill(0xff);
    this.words.set(0x40001000, this.chip.magic[0]!);
    this.words.set(this.chip.mac, 0x28abcdef);
    this.words.set(this.chip.mac + 4, 0x246f);
    for (const [at, n] of Object.entries(all.words ?? {})) this.words.set(Number(at), n);
  }

  protected override onSignals(before: Required<Signals>): void {
    if (this.with.byHand) return;
    // Two transistors: reset is low only while the other wire is off, and the other way round.
    const reset = (s: Required<Signals>) => s.rts && !s.dtr;
    if (!reset(before) || reset(this)) return;
    this.begin(this.dtr || (!!this.with.own && this.boot));
  }
  /** The chip with USB of its own remembers that "boot" was pulled. */
  private get boot(): boolean {
    return this.pulled;
  }
  private pulled = false;
  override async setSignals(signals: Signals): Promise<void> {
    if (this.with.own) {
      const before = { dtr: this.dtr, rts: this.rts };
      if (signals.dtr && !this.rts) this.pulled = true;
      await super.setSignals(signals);
      if (!before.dtr && !this.dtr && before.rts && !this.rts) this.pulled = false;
      return;
    }
    await super.setSignals(signals);
  }

  /** The chip starts: with its program, or with the loader when "boot" is low. */
  begin(boot: boolean): void {
    this.starts++;
    this.loading = boot;
    this.attached = false;
    this.baud = 115200;
    this.got = [];
    this.say(boot ? 'rst:0x1 (POWERON_RESET),boot:0x3 (DOWNLOAD_BOOT(UART0/UART1))\r\nwaiting for download\r\n' : 'rst:0x1 (POWERON_RESET),boot:0x13 (SPI_FAST_FLASH_BOOT)\r\nhello\r\n');
  }

  protected onByte(byte: number): void {
    if (!this.loading || (!this.with.own && this.speed !== this.baud) || (this.with.slow && this.speed > 115200)) return;
    if (byte !== 0xc0) return void (this.inside && this.got.push(byte));
    if (this.inside && this.got.length) {
      const words = unslip(Uint8Array.from(this.got));
      [this.got, this.inside] = [[], false];
      this.answer(words);
    } else [this.got, this.inside] = [[], true];
  }

  private reply(op: number, value: number, data: ArrayLike<number> = [], trouble = 0): void {
    const state = [trouble ? 1 : 0, trouble, ...(this.chip.name === 'ESP8266' ? [] : [0, 0])];
    const body = [...(trouble ? [] : Array.from(data)), ...state];
    this.say(slip([1, op, body.length & 255, body.length >> 8, ...out32(value), ...body]));
  }

  private answer(w: Uint8Array): void {
    const [dir, op] = w;
    const body = w.subarray(8);
    if (dir !== 0 || op === undefined || w.length < 8) return;
    if (body.length !== (w[2]! | (w[3]! << 8))) return this.reply(op, 0, [], 5);
    const old = this.chip.name === 'ESP8266';
    const n = (i: number) => le(body, i * 4);
    switch (op) {
      case 0x08:
        for (let i = 0; i < 8; i++) this.reply(op, 0x20120707);
        return;
      case 0x0a:
        return this.reply(op, this.words.get(n(0)) ?? 0);
      case 0x09:
        this.words.set(n(0), n(1));
        if (n(0) === this.chip.spi.base && n(1) === 1 << 18) this.flashSays();
        return this.reply(op, 0);
      case 0x0d:
        if (old) break;
        this.attached = true;
        return this.reply(op, 0);
      case 0x0b:
        if (old) break;
        return this.reply(op, 0);
      case 0x14:
        if (old || this.chip.name === 'ESP32') break;
        return this.reply(op, 0, [...out32(0), 0, 0, 0, 0, 0, 0, 0, 0, ...out32(this.chip.id!), ...out32(0)]);
      case 0x0f: {
        if (old) break;
        this.reply(op, 0);
        this.baud = n(0);
        return;
      }
      case 0x02:
      case 0x10: {
        if (op === 0x10 && old) break;
        // Newer chips want to know whether the program is encrypted.
        if (body.length !== (this.chip.fifth ? 20 : 16)) return this.reply(op, 0, [], 5);
        this.attached ||= old;
        if (!this.attached) return this.reply(op, 0, [], 6);
        this.at = n(3);
        this.packed = op === 0x10 ? [] : undefined;
        this.wipe(n(3), n(0), old);
        return this.reply(op, 0);
      }
      case 0x03:
      case 0x11: {
        const data = body.subarray(16);
        if (data.length !== n(0)) return this.reply(op, 0, [], 5);
        if (this.hurts && n(1) === 2) {
          this.hurts--;
          return this.reply(op, 0, [], 7);
        }
        if (data.reduce((s, b) => s ^ b, 0xef) !== le(w, 4)) return this.reply(op, 0, [], 7);
        if (this.packed) this.packed.push(...data);
        else {
          this.put(this.at, data);
          this.at += data.length;
        }
        return this.reply(op, 0);
      }
      case 0x04:
        this.reply(op, 0);
        if (n(0) === 0) this.begin(false);
        return;
      case 0x0e: {
        if (old) break;
        const data = new Uint8Array(64);
        data.set(this.flash.subarray(n(0), n(0) + n(1)));
        return this.reply(op, 0, data);
      }
      case 0x13: {
        if (old) break;
        if (this.packed?.length) this.put(this.at, inflateSync(Uint8Array.from(this.packed)));
        this.packed = undefined;
        const sum = createHash('md5').update(this.flash.subarray(n(0), n(0) + n(1))).digest('hex');
        return this.reply(op, 0, new TextEncoder().encode(sum));
      }
    }
    this.reply(op, 0, [], 5);
  }

  /** The flash tells its name, as long as the chip has its pins ready. */
  private flashSays(): void {
    const { spi } = this.chip;
    this.words.set(spi.base, 0);
    const power = Math.log2(this.flash.length);
    this.words.set(spi.base + spi.w0, this.words.get(spi.base + spi.usr2) === 0x7000009f ? (power << 16) | 0x40ef : 0);
  }

  private wipe(at: number, size: number, old: boolean): void {
    const first = at / 4096;
    const sectors = Math.ceil(size / 4096);
    // The old ROM forgets that it wiped the sectors before the next block already.
    const extra = old ? Math.min(sectors, 16 - (first % 16)) : 0;
    for (let i = first; i < first + sectors + extra; i++) {
      this.flash.fill(0xff, i * 4096, (i + 1) * 4096);
      this.wiped.add(i);
    }
  }

  /** Flash can only turn ones into zeros. Whoever did not wipe it first sees that here. */
  private put(at: number, data: Uint8Array): void {
    data.forEach((b, i) => (this.flash[at + i]! &= b));
  }
}

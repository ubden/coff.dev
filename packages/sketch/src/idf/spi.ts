import { mode as pinMode, takes, write } from '../core.ts';
import { bytesInto, bytesOf } from '../libraries/radio-bytes.ts';
import { outputs, restsAt, shift } from '../libraries/spi.ts';
import type { Functions, Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { memory } from '../memory.ts';
import { crew } from '../tasks.ts';
import type { SpiLines } from '../wiring.ts';
import { Beat, ERRORS, fields, givesOut, handle, held, isChip, log, patient, perChip, refuse, VOID_PTR, type Work } from './help.ts';

/**
 * driver/spi_common.h and driver/spi_master.h: a bus with its devices. Each device has a select pin, a speed and a queue.
 * A transaction goes out as a command, an address, empty bits and the data, and two functions of the program can run before and after it.
 */

const { ESP_OK: OK, ESP_ERR_NO_MEM: FULL, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_NOT_SUPPORTED: CANNOT, ESP_ERR_TIMEOUT: LATE } = ERRORS;
const EVER = 4294967295;
const [TAG, COMMON] = ['spi_master', 'spi'];

/** Bytes in one piece of the list that the DMA works through, and in the chip itself without DMA. */
const [PIECE, SMALL] = [4092, 64];
// Flags of a device, and those of a transaction
const [TX_LOW, RX_LOW, THREE, POSITIVE, HALF, , NO_DUMMY, , NO_RESULT] = [1, 2, 4, 8, 16, 32, 64, 128, 256];
const [DIO, QIO, RXDATA, TXDATA, , VAR_CMD, VAR_ADDR, VAR_DUMMY, KEEP, , OCT] = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024];

/** Pins that go to the SPI part directly, not through the matrix: spi_pins.h. Clock, MISO, MOSI, WP, HD. */
const DIRECT: Record<string, Record<number, readonly number[]>> = { esp32: { 1: [14, 12, 13, 2, 4], 2: [18, 19, 23, 22, 21] } };
/** Microseconds of a transaction with one byte: by itself with and without DMA, polling with and without DMA. From the page of the SPI master driver. */
const SPEND: Record<string, readonly [number, number, number, number]> = { 'esp32-s2': [23, 22, 9, 8], 'esp32-c3': [28, 27, 10, 9], 'esp32-s3': [26, 24, 11, 9], 'esp32-c6': [34, 32, 17, 15], 'esp32-h2': [58, 54, 28, 24] };

/** Until the next transaction of a queue goes out, which an interrupt starts. */
const NEXT = 5;

/** Which connections a chip has for programs. SPI1 belongs to its flash memory. */
const hostOk = (m: Machine, host: number): boolean => host === 1 || (host === 2 && isChip(m, 'esp32', 'esp32s2', 'esp32s3'));
const sourceOf = (m: Machine): number => (isChip(m, 'esp32h2') ? 48e6 : 80e6);

/** The speed that the chip can make which lies closest: the clock goes through two dividers (spi_ll_master_cal_clock). */
export function closest(source: number, hertz: number): number {
  if (hertz > (source / 4) * 3) return source;
  let [best, error] = [0, Infinity];
  for (let n = 2; n <= 64; n++) {
    const pre = Math.max(1, Math.min(8192, Math.floor((Math.floor(source / n) + Math.floor(hertz / 2)) / hertz)));
    const real = Math.floor(source / (pre * n));
    if (Math.abs(real - hertz) <= error) [best, error] = [real, Math.abs(real - hertz)];
  }
  return best;
}
/** Ticks of the clock that an answer comes too late on the first ESP32, whose matrix for pins is slow. */
const lag = (source: number, hertz: number, matrix: boolean, delay: number): number => Math.floor(Math.floor(((1 + delay + (matrix ? 25 : 0)) * (source / 1000)) / 1e6) / Math.floor(source / hertz));

interface Job {
  dev: SpiDevice;
  ref: Ref;
  polls: boolean;
  /** Undefined: it waits for its turn. Then the function before it runs, then the bits go over the wire, then the function after it runs. */
  state?: 'before' | 'ready' | 'sends' | 'after' | 'over';
  from: number;
}

export class SpiBus {
  readonly m: Machine;
  readonly host: number;
  readonly pins: { mosi: number; miso: number; clock: number };
  readonly dma: boolean;
  /** Bytes in one transaction at most. */
  readonly most: number;
  /** Its pins go through the matrix. */
  readonly matrix: boolean;
  readonly devices = new Set<SpiDevice>();
  readonly jobs: Job[] = [];
  now: Job | undefined;
  owner: SpiDevice | undefined;
  /** When the bits have gone, and what is done then. */
  due = 0;
  private arrive: (() => void) | undefined;
  private readonly beat: Beat;
  constructor(m: Machine, host: number, pins: SpiBus['pins'], dma: boolean, most: number, matrix: boolean) {
    [this.m, this.host, this.pins, this.dma, this.most, this.matrix] = [m, host, pins, dma, most, matrix];
    this.beat = new Beat(m, () => (this.step(), this.now !== undefined || this.jobs.length > 0));
  }

  add(job: Job): void {
    this.jobs.push(job);
    this.step();
    if (this.now || this.jobs.length) this.beat.go();
  }
  /** The moment at which something happens by itself. */
  get next(): number {
    return !this.now ? Infinity : this.now.state === 'sends' ? this.due : this.now.state === undefined ? this.now.from : this.m.time + 0.5;
  }

  /** Does everything that is due. */
  step(): void {
    const { m } = this;
    for (;;) {
      if (!this.now) {
        const i = this.jobs.findIndex((j) => !this.owner || j.dev === this.owner);
        if (i < 0) return;
        this.now = this.jobs.splice(i, 1)[0]!;
        this.now.from = Math.max(this.now.from, this.now.polls ? 0 : m.time + NEXT);
      }
      const job = this.now;
      const { dev } = job;
      if (job.state === undefined) {
        if (m.time < job.from) return;
        job.state = 'ready';
        if (typeof dev.before === 'function') dev.before(job.ref);
        else if (dev.before) {
          job.state = 'before';
          m.serve(dev.before, [job.ref], () => (job.state = 'ready'));
        }
      }
      if (job.state === 'ready') {
        job.state = 'sends';
        this.arrive = dev.exchange(job.ref);
      }
      if (job.state === 'sends') {
        if (m.time < this.due) return;
        this.arrive?.();
        job.state = 'over';
        if (typeof dev.after === 'function') dev.after(job.ref);
        else if (dev.after) {
          job.state = 'after';
          m.serve(dev.after, [job.ref], () => (job.state = 'over'));
        }
      }
      if (job.state !== 'over') return;
      // A task that polls fetches the end itself, and the bus is not free before that.
      if (job.polls) return;
      if (!(dev.flags & NO_RESULT)) dev.done.push(job.ref);
      this.now = undefined;
    }
  }
}

/** The bits of one exchange, in the order in which they go out. */
class Bits {
  readonly bytes: number[] = [];
  count = 0;
  /** A number with so many bits. */
  add(value: number, count: number, low: boolean): void {
    for (let i = 0; i < count; i++) this.bit(Math.floor(value / 2 ** (low ? i : count - 1 - i)) % 2);
  }
  private bit(one: number): void {
    const at = this.count++ >> 3;
    this.bytes[at] = (this.bytes[at] ?? 0) | (one << (7 - ((this.count - 1) & 7)));
  }
  put(list: readonly number[], count: number, low: boolean): void {
    if (!(this.count & 7) && !(count & 7) && !low) {
      for (let i = 0; i < count >> 3; i++) this.bytes.push(list[i] ?? 0);
      this.count += count;
    } else for (let i = 0; i < count; i++) this.bit(((list[i >> 3] ?? 0) >> (low ? i & 7 : 7 - (i & 7))) & 1);
  }
}
/** So many bits from the middle of a list, as bytes. */
function cut(list: readonly number[], from: number, count: number, low: boolean): number[] {
  if (!(from & 7) && !(count & 7) && !low) return list.slice(from >> 3, (from + count) >> 3);
  const out = new Array<number>(Math.ceil(count / 8)).fill(0);
  for (let i = 0; i < count; i++) if (((list[(from + i) >> 3] ?? 0) >> (7 - ((from + i) & 7))) & 1) out[i >> 3]! |= 1 << (low ? i & 7 : 7 - (i & 7));
  return out;
}

interface Settings {
  command: number;
  address: number;
  dummy: number;
  mode: number;
  hertz: number;
  delay: number;
  select: number;
  flags: number;
  room: number;
  before: FnRef | undefined;
  after: FnRef | undefined;
}
/** The fields of a transaction. The last two are unions: an address, or four bytes in place. */
type Trans = [flags: number, cmd: number, addr: number, length: number, rxlength: number, hertz: number, user: unknown, tx: [unknown, number[]], rx: [unknown, number[]]];

export class SpiDevice {
  readonly bus: SpiBus;
  readonly command: number;
  readonly address: number;
  readonly dummy: number;
  readonly mode: number;
  readonly delay: number;
  readonly select: number;
  readonly flags: number;
  readonly room: number;
  /** Functions of the program, or of another driver that stands on this one. */
  before: FnRef | ((trans: Ref) => void) | undefined;
  after: FnRef | ((trans: Ref) => void) | undefined;
  hertz: number;
  /** The one that was asked for. */
  wanted: number;
  readonly done: Ref[] = [];
  polling: Job | undefined;
  /** Its select pin has stayed where it is from the transaction before. */
  kept = false;
  gone = false;
  constructor(bus: SpiBus, s: Settings, real: number) {
    this.bus = bus;
    ({ command: this.command, address: this.address, dummy: this.dummy, mode: this.mode, delay: this.delay, select: this.select, flags: this.flags, room: this.room, before: this.before, after: this.after } = s);
    [this.hertz, this.wanted] = [real, s.hertz];
  }
  get half(): boolean {
    return !!(this.flags & HALF);
  }

  /** Sends the bits. What comes back lies in the memory of the program only when `arrive` is called. */
  exchange(ref: Ref): () => void {
    const { bus, flags } = this;
    const { m } = bus;
    const t = fields<Trans>(ref);
    const more = ref.at as unknown as number[];
    const [command, address, dummy] = [t[0] & VAR_CMD ? more[ref.i + 1]! : this.command, t[0] & VAR_ADDR ? more[ref.i + 2]! : this.address, t[0] & VAR_DUMMY ? more[ref.i + 3]! : this.dummy];
    if (t[5] && t[5] !== this.wanted) this.faster(t[5]);
    const bits = new Bits();
    bits.add(t[1], command, !!(flags & TX_LOW));
    bits.add(t[2], address, !!(flags & TX_LOW));
    bits.add(0, dummy, false);
    const sends = t[0] & TXDATA ? [...t[7][1]] : t[7][0] ? bytesOf(m, t[7][0], VOID_PTR, Math.ceil(t[3] / 8)) : undefined;
    const takesIn = !!(t[0] & RXDATA || t[8][0]);
    let head = bits.count;
    if (sends) bits.put(sends, t[3], !!(flags & TX_LOW));
    if (this.half) head = bits.count;
    const comes = takesIn ? t[4] : 0;
    if (this.half || !sends) bits.put([], Math.max(comes, sends || this.half ? 0 : t[3]), false);
    const { clock, mosi, miso } = bus.pins;
    const lines: SpiLines = { clock, out: mosi < 0 ? undefined : mosi, in: (flags & THREE ? mosi : miso) < 0 ? undefined : flags & THREE ? mosi : miso, mode: this.mode };
    restsAt(m, clock, this.mode);
    const from = m.time;
    const back = this.selected(!!(t[0] & KEEP), (held) => shift(m, held === undefined ? lines : { ...lines, select: held }, bits.bytes, this.hertz));
    // The program itself goes on meanwhile. Chips made of gates have taken the time already, bit by bit.
    bus.due = Math.max(from + (bits.count * 1e6) / this.hertz, m.world.bus.gates?.(clock) ? m.time : 0);
    if (!m.world.bus.gates?.(clock)) m.time = from;
    return () => {
      if (!comes) return;
      const got = cut(back, head, comes, !!(flags & RX_LOW));
      if (t[0] & RXDATA) got.forEach((b, i) => (t[8][1][i] = b));
      else bytesInto(m, t[8][0], VOID_PTR, got);
    };
  }
  /** Around an exchange the select pin goes down and up again, unless it is to stay or there is none. */
  private selected(keep: boolean, send: (pin?: number) => number[]): number[] {
    const { m } = this.bus;
    const [pin, on] = [this.select, this.flags & POSITIVE ? 1 : 0];
    if (pin < 0) return send();
    if (!keep && !this.kept && !on) return send(pin);
    if (!this.kept) write(m, pin, on);
    const back = send();
    if (!keep) write(m, pin, 1 - on);
    this.kept = keep;
    return back;
  }
  private faster(hertz: number): void {
    const { m, matrix } = this.bus;
    const real = closest(sourceOf(m), hertz);
    if (!this.half && isChip(m, 'esp32') && lag(sourceOf(m), real, matrix, this.delay)) return log(m, 2, TAG, `assigned clock speed ${hertz} not supported`);
    [this.hertz, this.wanted] = [real, hertz];
  }
}

const buses = perChip(() => new Map<number, SpiBus>());
export const spiBus = (m: Machine, host: number): SpiBus | undefined => buses(m).get(host);
const deviceOf = (m: Machine, h: unknown): SpiDevice => {
  const d = held(m, h, SpiDevice, 'spi_bus_add_device');
  return d.gone ? m.stop('Bu SPI cihazı spi_bus_remove_device(…) ile kaldırılmış.', 'This SPI device was taken away with spi_bus_remove_device(…).') : d;
};

function open(m: Machine, host: number, config: Ref, dma: number): number {
  const b = fields(config);
  const no = (at: number, text: string, code: number, tr: string, en: string) => refuse(m, COMMON, `spi_bus_initialize(${at})`, text, code, tr, en);
  takes(m, 50, 60);
  if (!hostOk(m, host)) return no(808, 'invalid host_id', WRONG, host ? 'Bu çipte SPI3_HOST yok. SPI2_HOST yaz.' : 'SPI1 çipin kendi flash belleğine bağlı. SPI2_HOST yaz.', host ? 'This chip has no SPI3_HOST. Write SPI2_HOST.' : 'SPI1 belongs to the flash memory of the chip. Write SPI2_HOST.');
  if (buses(m).has(host)) return no(809, 'SPI bus already initialized.', STATE, `SPI${host + 1} zaten açık. Bir hat bir kez kurulur, her parça spi_bus_add_device ile eklenir.`, `SPI${host + 1} is open already. A bus is set up once, and each part is added with spi_bus_add_device.`);
  if (dma < 0 || dma > 3 || (dma && dma !== 3 && !isChip(m, 'esp32') && !(isChip(m, 'esp32s2') && dma === host))) return no(815, `invalid dma channel${isChip(m, 'esp32', 'esp32s2') ? '' : ', chip only support spi dma channel auto-alloc'}`, WRONG, 'Bu çipte DMA kanalını sürücü seçer: SPI_DMA_CH_AUTO yaz.', 'On this chip the driver chooses the DMA channel: write SPI_DMA_CH_AUTO.');
  if (b[9] && isChip(m, 'esp32')) return no(822, 'no support changing io default level ', WRONG, 'İlk ESP32 data_io_default_level ayarını bilmez, 0 bırak.', 'The first ESP32 does not know data_io_default_level. Leave it at 0.');
  const [mosi, miso, clock] = [b[0]!, b[1]!, b[2]!];
  for (const [pin, name, out] of [[clock, 'sclk', true], [b[3]!, 'wp', true], [b[4]!, 'hd', true], [mosi, 'mosi', true], [miso, 'miso', false]] as const) {
    if (pin < 0 || (out ? givesOut(m, pin) : pin < 49)) continue;
    return refuse(m, COMMON, 'spicommon_bus_initialize_io(583)', `${name} not valid`, WRONG, `${pin} numaralı pin SPI için ${name} olamaz.`, `Pin ${pin} cannot be ${name} for SPI.`);
  }
  // Forgotten fields are 0, and pin 0 is a real one.
  const zero = [['mosi_io_num', mosi], ['miso_io_num', miso], ['sclk_io_num', clock], ['quadwp_io_num', b[3]!], ['quadhd_io_num', b[4]!]].filter(([, pin]) => pin === 0).map(([name]) => name);
  if (zero.length > 1) m.world.note('spi zero', `spi_bus_config_t içinde ${zero.join(' ve ')} 0 kalmış, yani hepsi GPIO0. Kullanmadığın her pine -1 yaz.`, `In spi_bus_config_t ${zero.join(' and ')} are 0, so all of them are GPIO0. Write -1 for each pin that you do not use.`);
  for (const pin of [clock, mosi]) if (pin >= 0) pinMode(m, pin, 'out');
  if (miso >= 0) pinMode(m, miso, 'in');
  const own = DIRECT[m.world.chip.model]?.[host];
  const matrix = !own || [clock, miso, mosi, b[3]!, b[4]!].some((pin, i) => pin >= 0 && pin !== own[i]);
  buses(m).set(host, new SpiBus(m, host, { mosi, miso, clock }, !!dma, dma ? Math.max(1, Math.ceil(b[10]! / PIECE)) * PIECE : SMALL, matrix));
  return OK;
}

function add(m: Machine, host: number, config: Ref, to: Ref): number {
  const [command, address, dummy, mode, , , pretrans, , hertz, delay, , select, flags, room, before, after] = fields<[number, number, number, number, number, number, number, number, number, number, number, number, number, number, unknown, unknown]>(config);
  const no = (at: number, text: string, code: number, tr: string, en: string) => refuse(m, TAG, `spi_bus_add_device(${at})`, text, code, tr, en);
  takes(m, 50, 30);
  if (!hostOk(m, host)) return no(407, 'invalid host', WRONG, 'Bu SPI hattı yok. SPI2_HOST yaz.', 'There is no such SPI bus. Write SPI2_HOST.');
  const bus = buses(m).get(host);
  if (!bus) return refuse(m, TAG, 'spi_master_init_driver(280)', 'host_id not initialized', STATE, `SPI${host + 1} daha açılmadı: önce spi_bus_initialize(…) yaz ve aynı SPI${host + 1}_HOST adını kullan.`, `SPI${host + 1} is not open yet: write spi_bus_initialize(…) first, with the same SPI${host + 1}_HOST.`);
  if (select >= 0 && !givesOut(m, select)) return no(418, 'spics pin invalid', WRONG, '', '');
  const source = sourceOf(m);
  if (hertz <= 0 || hertz > source) return no(445, 'invalid sclk speed', WRONG, `clock_speed_hz ${hertz} olamaz: 1 ile ${source} arasında bir sayı yaz, örneğin 10 * 1000 * 1000.`, `clock_speed_hz cannot be ${hertz}: write a number between 1 and ${source}, for example 10 * 1000 * 1000.`);
  if (isChip(m, 'esp32') && pretrans > 1 && (address || command) && !(flags & HALF)) return no(450, 'In full-duplex mode, only support cs pretrans delay = 1 and without address_bits and command_bits', WRONG, 'cs_ena_pretrans burada en çok 1 olabilir.', 'cs_ena_pretrans can be 1 at most here.');
  if (flags & NO_RESULT && !(after instanceof FnRef)) return no(456, "use feature flag 'SPI_DEVICE_NO_RETURN_RESULT' but no post callback function sets", WRONG, 'SPI_DEVICE_NO_RETURN_RESULT için post_cb fonksiyonu gerekir.', 'SPI_DEVICE_NO_RETURN_RESULT needs a function in post_cb.');
  const wires = host === 1 && !isChip(m, 'esp32') ? 6 : 3;
  if (select >= 0 && [...bus.devices].filter((d) => d.select >= 0).length >= wires) return m.world.note('spi many', `Bu SPI hattı en çok ${wires} parçanın seçme (CS) pinini tutar. Ötekiler için SPI hattını değiştir ya da spics_io_num alanına -1 yazıp pini kendin sür.`, `This SPI bus keeps the select pins (CS) of ${wires} parts at most. Use another bus for the others, or write -1 for spics_io_num and move the pin yourself.`), FULL;
  const real = closest(source, hertz);
  if (isChip(m, 'esp32') && !(flags & (HALF | NO_DUMMY)) && lag(source, real, bus.matrix, delay)) {
    const limit = Math.floor(source / (Math.floor(((1 + delay + (bus.matrix ? 25 : 0)) * 80) / 1000) + 1));
    refuse(m, 'spi_hal', '', `The clock_speed_hz should less than ${limit}`, 0);
    return no(491, 'assigned clock speed not supported', CANNOT, `Bu pinlerle ve çift yönde en çok ${limit} Hz olur. Hızı düşür, hızlı pinleri kullan (SPI3_HOST: 18, 19, 23) ya da yalnız yazıyorsan flags alanına SPI_DEVICE_NO_DUMMY ekle.`, `With these pins and in both directions ${limit} Hz is the most. Choose a lower speed, use the fast pins (SPI3_HOST: 18, 19, 23), or add SPI_DEVICE_NO_DUMMY to flags if you only write.`);
  }
  if (room <= 0) return m.stop('spi_device_interface_config_t içinde queue_size yok. Gerçek kart burada xQueueCreate ile durur: .queue_size = 1 yaz.', 'There is no queue_size in spi_device_interface_config_t. A real board stops here in xQueueCreate: write .queue_size = 1.');
  const fn = (f: unknown) => (f instanceof FnRef ? f : undefined);
  const dev = new SpiDevice(bus, { command, address, dummy, mode, hertz, delay, select, flags, room, before: fn(before), after: fn(after) }, real);
  bus.devices.add(dev);
  outputs(m, select);
  if (flags & POSITIVE && select >= 0) write(m, select, 0);
  restsAt(m, bus.pins.clock, mode);
  to.at[to.i] = handle(dev);
  return OK;
}

/** Is this a transaction that the chip can do? */
function valid(m: Machine, d: SpiDevice, ref: Ref): number {
  const t = fields<Trans>(ref);
  const no = (at: number, text: string, tr: string, en: string) => refuse(m, TAG, `check_trans_valid(${at})`, text, WRONG, tr, en);
  const [flags, , , length, rxlength] = t;
  const [sends, takesIn] = [!!(flags & TXDATA || t[7][0]), !!(flags & RXDATA || t[8][0])];
  const { bus, half } = d;
  if (flags & RXDATA && rxlength > 32) return no(1085, 'SPI_TRANS_USE_RXDATA only available for rxdata transfer <= 32 bits', 'rx_data içine en çok 32 bit sığar. Daha fazlası için rx_buffer kullan.', 'rx_data holds 32 bits at most. Use rx_buffer for more.');
  if (flags & TXDATA && length > 32) return no(1086, 'SPI_TRANS_USE_TXDATA only available for txdata transfer <= 32 bits', 'tx_data içine en çok 32 bit sığar. Daha fazlası için tx_buffer kullan.', 'tx_data holds 32 bits at most. Use tx_buffer for more.');
  const large = bus.dma ? `Bu hat bir seferde en çok ${bus.most} bayt taşır. spi_bus_config_t içinde max_transfer_sz değerini büyüt. length bittir: bayt sayısının 8 katı.` : 'DMA kapalıyken bir seferde en çok 64 bayt gider. spi_bus_initialize sonuna SPI_DMA_CH_AUTO yaz. length bittir: bayt sayısının 8 katı.';
  const largeEn = bus.dma ? `This bus carries ${bus.most} bytes at once at most. Make max_transfer_sz in spi_bus_config_t larger. length counts bits: 8 for each byte.` : 'Without DMA 64 bytes go at once at most. Write SPI_DMA_CH_AUTO at the end of spi_bus_initialize. length counts bits: 8 for each byte.';
  if (length > bus.most * 8) return no(1087, 'txdata transfer > host maximum', large, largeEn);
  if (rxlength > bus.most * 8) return no(1088, 'rxdata transfer > host maximum', large, largeEn);
  if (!half && rxlength > length) return no(1089, 'rx length > tx length in full duplex mode', 'Çift yönde gelen bitler gidenlerden çok olamaz: length, rxlength kadar olmalı.', 'In both directions no more bits can come than go: length has to be as large as rxlength.');
  if (flags & (DIO | QIO | OCT)) {
    if (d.flags & THREE) return no(1096, 'Incompatible when setting to both multi-line mode and 3-wire-mode', 'SPI_DEVICE_3WIRE iki ya da dört hatla birlikte olmaz.', 'SPI_DEVICE_3WIRE does not go together with two or four lines.');
    if (!half) return no(1097, 'Incompatible when setting to both multi-line mode and half duplex mode', 'İki ya da dört hat için flags alanına SPI_DEVICE_HALFDUPLEX yaz.', 'Two or four lines need SPI_DEVICE_HALFDUPLEX in flags.');
    return m.stop('SPI burada tek hatla çalışır. SPI_TRANS_MODE_DIO ve SPI_TRANS_MODE_QIO olmadan gönder.', 'SPI works with a single line here. Send without SPI_TRANS_MODE_DIO and SPI_TRANS_MODE_QIO.');
  }
  if (half && bus.dma && sends && takesIn && isChip(m, 'esp32')) return no(1099, 'SPI half duplex mode does not support using DMA with both MOSI and MISO phases.', 'İlk ESP32 yarım çift yönde DMA ile aynı işlemde hem gönderip hem alamaz. SPI_DMA_DISABLED yaz ya da SPI_DEVICE_HALFDUPLEX olmadan çalış.', 'In half duplex the first ESP32 cannot send and receive in one transaction with DMA. Write SPI_DMA_DISABLED, or work without SPI_DEVICE_HALFDUPLEX.');
  if (!length && sends) return no(1107, 'trans tx_buffer should be NULL and SPI_TRANS_USE_TXDATA should be cleared to skip MOSI phase.', 'length 0 kalmış: kaç bit gideceğini yaz (bayt sayısının 8 katı).', 'length is 0: write how many bits go out (8 for each byte).');
  if (half && !rxlength && takesIn) return no(1110, 'trans rx_buffer should be NULL and SPI_TRANS_USE_RXDATA should be cleared to skip MISO phase.', 'rxlength 0 kalmış: kaç bit geleceğini yaz.', 'rxlength is 0: write how many bits come in.');
  if (!rxlength && !half) t[4] = length;
  if (isChip(m, 'esp32') && bus.dma && takesIn && !(flags & RXDATA) && t[4] % 32 && t[4] > 32) m.world.note('spi rx dma', 'İlk ESP32, DMA ile dörtlü bayt grupları yazar. Alma listesinin uzunluğu 4, 8, 12 … bayt olsun.', 'With DMA the first ESP32 writes groups of four bytes. Let the list for receiving hold 4, 8, 12 … bytes.');
  return OK;
}

const spend = (m: Machine, dma: boolean, polls: boolean): number => (SPEND[m.world.chip.model] ?? [28, 25, 10, 8])[(polls ? 2 : 0) + (dma ? 0 : 1)]! - 1;
/** Puts a transaction into the queue of its device. Undefined: there is no room now. */
function queue(d: SpiDevice, ref: Ref): number | undefined {
  const { bus } = d;
  if (bus.jobs.filter((j) => j.dev === d && !j.polls).length >= d.room) return undefined;
  bus.add({ dev: d, ref, polls: false, from: bus.m.time + spend(bus.m, bus.dma, false) / 2 - NEXT / 2 });
  return OK;
}
function start(m: Machine, d: SpiDevice, ref: Ref, ticks: number): number {
  const wrong = valid(m, d, ref);
  if (wrong) return wrong;
  if (d.polling) return refuse(m, TAG, 'spi_device_queue_trans(1237)', 'Cannot queue new transaction while previous polling transaction is not terminated.', STATE, 'Önce spi_device_polling_end(…) ile süren işlemi bitir.', 'End the transaction that is still going on with spi_device_polling_end(…) first.');
  if (fields(ref)[0]! & KEEP && d.bus.owner !== d) return keepsAlone(m);
  return patient(m, ticks, () => queue(d, ref), LATE, () => d.bus.next);
}
const keepsAlone = (m: Machine): number => {
  m.world.note('spi keep', 'SPI_TRANS_CS_KEEP_ACTIVE yalnız hat bu parçaya ayrılmışken olur: önce spi_device_acquire_bus(…, portMAX_DELAY) yaz.', 'SPI_TRANS_CS_KEEP_ACTIVE only works while the bus belongs to this device: write spi_device_acquire_bus(…, portMAX_DELAY) first.');
  return WRONG;
};
/** Waits until a transaction is over and says which one. */
function result(m: Machine, d: SpiDevice, ticks: number, take: (ref: Ref) => number): number {
  const { bus } = d;
  const fetch = () => {
    bus.step();
    if (!d.done.length) return undefined;
    m.time += spend(m, bus.dma, false) / 2 - NEXT / 2;
    return take(d.done.shift()!);
  };
  return patient(m, ticks, fetch, LATE, () => bus.next);
}

// For drivers that stand on this one

/** A new device. `to` gets it, as the program would get its handle. */
export const spiDevice = (m: Machine, host: number, config: readonly unknown[], to: Ref): number => add(m, host, new Ref([config], 0), to);
/** A transaction that the program does not see. Without `tx` it listens. */
export const transaction = (flags: number, bits: number, tx: unknown, rx: unknown = 0): Ref => new Ref([[flags, 0, 0, tx ? bits : 0, rx ? bits : 0, 0, 0, [tx, [0, 0, 0, 0]], [rx, [0, 0, 0, 0]]]], 0);
/** One transaction while the task waits for it. */
export function* spiNow(d: SpiDevice, ref: Ref): Work {
  const { bus } = d;
  const job = (d.polling = { dev: d, ref, polls: true, from: bus.m.time + spend(bus.m, bus.dma, true) * 0.6 } as Job);
  bus.add(job);
  yield [() => (bus.step(), job.state === 'over'), () => bus.next];
  return ended(d)!;
}
/** One transaction into the queue. */
export function* spiLater(d: SpiDevice, ref: Ref): Work {
  yield [() => (d.bus.step(), queue(d, ref) === OK), () => d.bus.next];
  return OK;
}
/** The bus belongs to this device alone, after what is under way. */
export function* spiTake(d: SpiDevice): Work {
  const { bus } = d;
  yield [() => (bus.step(), !bus.owner && (!bus.now || bus.now.dev === d)), () => Math.min(bus.next, bus.m.time + 1000)];
  bus.owner = d;
  return OK;
}
/** Waits until nothing of this device is under way. */
export function* spiDone(d: SpiDevice): Work {
  const { bus } = d;
  yield [() => (bus.step(), bus.now?.dev !== d && !bus.jobs.some((j) => j.dev === d)), () => bus.next];
  d.done.length = 0;
  return OK;
}
export function spiGive(d: SpiDevice): void {
  d.bus.owner = undefined;
  d.bus.step();
}
export const spiRemove = (d: SpiDevice): void => {
  d.gone = true;
  d.bus.devices.delete(d);
};

/** Starts one that the task itself looks after. */
function poll(m: Machine, d: SpiDevice, ref: Ref, ticks: number, then: () => number | undefined): number {
  const { bus } = d;
  if (ticks < EVER) return refuse(m, TAG, 'spi_device_polling_start(1394)', 'currently timeout is not available for polling transactions', WRONG, 'Burada süre sınırı olmaz: portMAX_DELAY yaz.', 'There is no limit of time here: write portMAX_DELAY.');
  const wrong = valid(m, d, ref);
  if (wrong) return wrong;
  if (d.polling) return refuse(m, TAG, 'spi_device_polling_start(1399)', 'Cannot send polling transaction while the previous polling transaction is not terminated.', STATE, 'Önce spi_device_polling_end(…) ile süren işlemi bitir.', 'End the transaction that is still going on with spi_device_polling_end(…) first.');
  if (fields(ref)[0]! & KEEP && bus.owner !== d) return refuse(m, TAG, '', "polling can't get buslock", keepsAlone(m));
  const job: Job = { dev: d, ref, polls: true, from: m.time + spend(m, bus.dma, true) * 0.6 };
  d.polling = job;
  bus.add(job);
  return patient(m, EVER, () => (bus.step(), then()), 0, () => bus.next);
}
/** The task has seen the end. */
function ended(d: SpiDevice): number | undefined {
  const { bus, polling } = d;
  if (polling?.state !== 'over') return undefined;
  d.polling = bus.now = undefined;
  bus.m.time += spend(bus.m, bus.dma, true) * 0.4;
  bus.step();
  return OK;
}

const BUSES: Functions = {
  'esp_err_t spi_bus_initialize(int host, const spi_bus_config_t* config, int dma)': open,
  'esp_err_t spi_bus_free(int host)': (m: Machine, host: number) => {
    const bus = buses(m).get(host);
    if (!bus) return STATE;
    if (bus.devices.size) return refuse(m, TAG, 'spi_master_deinit_driver(355)', 'not all CSses freed', STATE, 'Önce her parçayı spi_bus_remove_device(…) ile kaldır.', 'Take away each device with spi_bus_remove_device(…) first.');
    buses(m).delete(host);
    return OK;
  },
  'void* spi_bus_dma_memory_alloc(int host, size_t size, uint32_t more)': (_m: Machine, _host: number, size: number) => memory(size),
  // The chip stores the lowest byte of a number first, and the wire wants the highest one first.
  'uint32_t SPI_SWAP_DATA_TX(uint32_t data, int bits)': (_m: Machine, data: number, bits: number) => turned((data * 2 ** (32 - bits)) % 2 ** 32),
  'uint32_t SPI_SWAP_DATA_RX(uint32_t data, int bits)': (_m: Machine, data: number, bits: number) => Math.floor(turned(data) / 2 ** (32 - bits)),
};
const turned = (v: number): number => (((v & 255) << 24) | ((v & 0xff00) << 8) | ((v >>> 8) & 0xff00) | (v >>> 24)) >>> 0;

const MASTER: Functions = {
  'esp_err_t spi_bus_add_device(int host, const spi_device_interface_config_t* config, spi_device_handle_t* to)': add,
  'esp_err_t spi_bus_remove_device(spi_device_handle_t device)': (m: Machine, h: unknown) => {
    const d = deviceOf(m, h);
    if (d.done.length || d.polling || d.bus.now?.dev === d || d.bus.jobs.some((j) => j.dev === d)) return refuse(m, TAG, 'spi_bus_remove_device(584)', 'Have unfinished transactions', STATE, 'Bu parçanın bitmemiş işlemleri var: hepsini spi_device_get_trans_result(…) ile al.', 'This device has transactions that are not over: fetch all of them with spi_device_get_trans_result(…).');
    spiRemove(d);
    return OK;
  },
  'esp_err_t spi_device_queue_trans(spi_device_handle_t device, spi_transaction_t* trans, TickType_t ticks)': (m: Machine, h: unknown, ref: Ref, ticks: number) => (takes(m, 10, 3), start(m, deviceOf(m, h), ref, ticks)),
  'esp_err_t spi_device_get_trans_result(spi_device_handle_t device, spi_transaction_t** trans, TickType_t ticks)': (m: Machine, h: unknown, to: Ref, ticks: number) => {
    const d = deviceOf(m, h);
    takes(m, 10, 2);
    if (d.flags & NO_RESULT) return refuse(m, TAG, 'spi_device_get_trans_result(1288)', 'API not Supported!', CANNOT, 'Bu parça SPI_DEVICE_NO_RETURN_RESULT ile kuruldu: sonu post_cb söyler.', 'This device was set up with SPI_DEVICE_NO_RETURN_RESULT: post_cb tells about the end.');
    if (ticks >= EVER && crew(m).all.length === 1 && !d.done.length && d.bus.now?.dev !== d && !d.bus.jobs.some((j) => j.dev === d)) m.world.note('spi no result', 'spi_device_get_trans_result sonsuza dek bekliyor: sırada hiç işlem yok. Her spi_device_queue_trans için bir kez çağır.', 'spi_device_get_trans_result waits forever: no transaction is in the queue. Call it once for each spi_device_queue_trans.');
    return result(m, d, ticks, (ref) => ((to.at[to.i] = ref), OK));
  },
  'esp_err_t spi_device_transmit(spi_device_handle_t device, spi_transaction_t* trans)': (m: Machine, h: unknown, ref: Ref) => {
    const d = deviceOf(m, h);
    const code = start(m, d, ref, 0);
    if (code) return code === LATE ? m.stop('Sıra dolu: önce bekleyen işlemleri spi_device_get_trans_result(…) ile al.', 'The queue is full: fetch the transactions that wait with spi_device_get_trans_result(…) first.') : code;
    return result(m, d, EVER, (first) => (first === ref || fields(first) === fields(ref) ? OK : m.stop('spi_device_transmit başka bir işlemin sonucunu aldı. Gerçek kart burada durur (assert): önce sıradaki işlemleri spi_device_get_trans_result(…) ile al.', 'spi_device_transmit got the result of another transaction. A real board stops here (assert): fetch those in the queue with spi_device_get_trans_result(…) first.')));
  },
  'esp_err_t spi_device_polling_start(spi_device_handle_t device, spi_transaction_t* trans, TickType_t ticks)': (m: Machine, h: unknown, ref: Ref, ticks: number) => {
    const d = deviceOf(m, h);
    return poll(m, d, ref, ticks, () => (d.polling?.state === 'sends' || d.polling?.state === 'over' ? OK : undefined));
  },
  'esp_err_t spi_device_polling_end(spi_device_handle_t device, TickType_t ticks)': (m: Machine, h: unknown, ticks: number) => {
    const d = deviceOf(m, h);
    if (!d.polling) return m.stop('Süren bir işlem yok. Gerçek kart burada durur (assert): önce spi_device_polling_start(…) yazılmalı.', 'No transaction is going on. A real board stops here (assert): spi_device_polling_start(…) has to come first.');
    return patient(m, ticks, () => (d.bus.step(), ended(d)), LATE, () => d.bus.next);
  },
  'esp_err_t spi_device_polling_transmit(spi_device_handle_t device, spi_transaction_t* trans)': (m: Machine, h: unknown, ref: Ref) => {
    const d = deviceOf(m, h);
    return poll(m, d, ref, EVER, () => ended(d));
  },
  'esp_err_t spi_device_acquire_bus(spi_device_handle_t device, TickType_t ticks)': (m: Machine, h: unknown, ticks: number) => {
    const d = deviceOf(m, h);
    const { bus } = d;
    if (ticks < EVER) return refuse(m, TAG, 'spi_device_acquire_bus(1330)', 'acquire finite time not supported now.', WRONG, 'Burada süre sınırı olmaz: portMAX_DELAY yaz.', 'There is no limit of time here: write portMAX_DELAY.');
    if (d.polling) return refuse(m, TAG, 'spi_device_acquire_bus(1331)', 'Cannot acquire bus when a polling transaction is in progress.', STATE, 'Önce spi_device_polling_end(…) yaz.', 'Write spi_device_polling_end(…) first.');
    return patient(m, ticks, () => (bus.step(), bus.owner || (bus.now && bus.now.dev !== d) ? undefined : ((bus.owner = d), OK)), LATE);
  },
  'void spi_device_release_bus(spi_device_handle_t device)': (m: Machine, h: unknown) => {
    const d = deviceOf(m, h);
    if (d.polling) m.stop('Bir işlem sürerken hat bırakılamaz. Gerçek kart burada durur: önce spi_device_polling_end(…) yaz.', 'The bus cannot be given back while a transaction is going on. A real board stops here: write spi_device_polling_end(…) first.');
    if (d.bus.owner === d) d.bus.owner = undefined;
    d.bus.step();
  },
  'esp_err_t spi_device_get_actual_freq(spi_device_handle_t device, int* khz)': (m: Machine, h: unknown, to: Ref) => ((to.at[to.i] = Math.floor(deviceOf(m, h).hertz / 1000)), OK),
  'int spi_get_actual_clock(int source, int hertz, int duty)': (_m: Machine, source: number, hertz: number) => closest(source, hertz),
  'int spi_get_freq_limit(bool matrix, int delay)': (m: Machine, matrix: number, delay: number) => (isChip(m, 'esp32') ? Math.floor(80e6 / (Math.floor(((1 + delay + (matrix ? 25 : 0)) * 80) / 1000) + 1)) : 0),
  'esp_err_t spi_bus_get_max_transaction_len(int host, size_t* bytes)': (m: Machine, host: number, to: Ref) => {
    const bus = buses(m).get(host);
    if (!bus) return WRONG;
    to.at[to.i] = Math.min(bus.most, bus.dma ? 2 ** 21 : SMALL);
    return OK;
  },
};

const flags = (prefix: string, names: string): Record<string, number> => Object.fromEntries(names.split(' ').map((name, i) => [prefix + name, 2 ** i]));
export const SPI_BUS: Library = {
  functions: BUSES,
  code: `struct spi_bus_config_t { int mosi_io_num; int miso_io_num; int sclk_io_num; int quadwp_io_num; int quadhd_io_num; int data4_io_num; int data5_io_num; int data6_io_num; int data7_io_num; bool data_io_default_level; int max_transfer_sz; uint32_t flags; int isr_cpu_id; int intr_flags; };
typedef int spi_host_device_t; typedef int spi_dma_chan_t; typedef int spi_common_dma_t; typedef int spi_clock_source_t; typedef int spi_sampling_point_t;`,
  aliases: { spi_bus_config_t: { data0_io_num: 'mosi_io_num', data1_io_num: 'miso_io_num', data2_io_num: 'quadwp_io_num', data3_io_num: 'quadhd_io_num' } },
  constants: {
    SPI1_HOST: 0, SPI2_HOST: 1, SPI3_HOST: 2, HSPI_HOST: 1, VSPI_HOST: 2, SPI_HOST_MAX: 3, SPI_DMA_DISABLED: 0, SPI_DMA_CH1: 1, SPI_DMA_CH2: 2, SPI_DMA_CH_AUTO: 3, SPI_MAX_DMA_LEN: 4092,
    SPICOMMON_BUSFLAG_SLAVE: 0, ...flags('SPICOMMON_BUSFLAG_', 'MASTER IOMUX_PINS GPIO_PINS SCLK MISO MOSI DUAL WPHD IO4_IO7 SLP_ALLOW_PD'), SPICOMMON_BUSFLAG_NATIVE_PINS: 2, SPICOMMON_BUSFLAG_QUAD: 192, SPICOMMON_BUSFLAG_OCTAL: 448,
    SPI_CLK_SRC_DEFAULT: 4, SPI_CLK_SRC_APB: 4, SPI_CLK_SRC_XTAL: 10, SPI_CLK_SRC_RC_FAST: 8, SPI_SAMPLING_POINT_PHASE_0: 0, SPI_SAMPLING_POINT_PHASE_1: 1,
  },
  needs: ['esp_err.h'],
};

export const SPI_MASTER: Library = {
  functions: MASTER,
  constants: {
    ...Object.fromEntries([8, 9, 10, 11, 13, 16, 20, 26, 40, 80].map((name, i) => [`SPI_MASTER_FREQ_${name}M`, Math.floor(80e6 / [10, 9, 8, 7, 6, 5, 4, 3, 2, 1][i]!)])),
    ...flags('SPI_DEVICE_', 'TXBIT_LSBFIRST RXBIT_LSBFIRST 3WIRE POSITIVE_CS HALFDUPLEX CLK_AS_CS NO_DUMMY DDRCLK NO_RETURN_RESULT'), SPI_DEVICE_BIT_LSBFIRST: 3,
    ...flags('SPI_TRANS_', 'MODE_DIO MODE_QIO USE_RXDATA USE_TXDATA MODE_DIOQIO_ADDR VARIABLE_CMD VARIABLE_ADDR VARIABLE_DUMMY CS_KEEP_ACTIVE MULTILINE_CMD MODE_OCT DMA_BUFFER_ALIGN_MANUAL'), SPI_TRANS_MULTILINE_ADDR: 16,
  },
  code: `struct spi_transaction_t { uint32_t flags; uint16_t cmd; uint64_t addr; size_t length; size_t rxlength; uint32_t override_freq_hz; void *user; union { const void *tx_buffer; uint8_t tx_data[4]; }; union { void *rx_buffer; uint8_t rx_data[4]; }; };
struct spi_transaction_ext_t { spi_transaction_t base; uint8_t command_bits; uint8_t address_bits; uint8_t dummy_bits; };
typedef void (*transaction_cb_t)(spi_transaction_t *trans);
struct spi_device_interface_config_t { uint8_t command_bits; uint8_t address_bits; uint8_t dummy_bits; uint8_t mode; spi_clock_source_t clock_source; uint16_t duty_cycle_pos; uint16_t cs_ena_pretrans; uint8_t cs_ena_posttrans; int clock_speed_hz; int input_delay_ns; spi_sampling_point_t sample_point; int spics_io_num; uint32_t flags; int queue_size; transaction_cb_t pre_cb; transaction_cb_t post_cb; };
struct spi_device_t { int id; }; typedef spi_device_t *spi_device_handle_t;`,
  needs: ['driver/spi_common.h', 'freertos/FreeRTOS.h'],
};

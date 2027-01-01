import { listed, mode, takes } from '../core.ts';
import type { Library } from '../library.ts';
import { Ref, type FnRef, type Machine } from '../machine.ts';
import { selected, type SpiPeer } from '../peers.ts';
import type { Type } from '../types.ts';
import { bytesInto, bytesOf } from './radio-bytes.ts';
import type { SpiSettings } from './spi.ts';

/** Libraries with which a board listens to the SPI clock of another board. */

// The Pico: SPISlave.h of the arduino-pico core

/** Which pins each of the two connections can use, from the table of functions in the data sheet of the RP2040. */
const PICO_PINS = [
  { rx: [0, 4, 16, 20], cs: [1, 5, 17, 21], sck: [2, 6, 18, 22], tx: [3, 7, 19, 23] },
  { rx: [8, 12, 24, 28], cs: [9, 13, 25, 29], sck: [10, 14, 26], tx: [11, 15, 27] },
] as const;
type PicoPin = 'rx' | 'cs' | 'sck' | 'tx';
/** Bytes that wait inside of the chip in each direction. */
const FIFO = 8;

class PicoSlave implements SpiPeer {
  pins: Record<PicoPin, number>;
  mode = 0;
  begun = false;
  onRecv: FnRef | undefined;
  onSent: FnRef | undefined;
  /** What the program wants to send, and the part of it that already lies in the chip. */
  private source: number[] = [];
  private out: number[] = [];
  private got: number[] = [];
  /** Bytes since the select pin went low. */
  private since = 0;
  private readonly m: Machine;
  readonly name: string;

  constructor(m: Machine, number: number) {
    this.m = m;
    this.name = number ? 'SPISlave1' : 'SPISlave';
    // The pins that the core gives to a plain Pico: 16 to 19 and 12 to 15.
    this.pins = number ? { rx: 12, cs: 13, sck: 14, tx: 15 } : { rx: 16, cs: 17, sck: 18, tx: 19 };
  }

  seat(on: boolean): void {
    const { rx, cs, sck, tx } = this.pins;
    if (on) for (const [n, how] of [[rx, 'in'], [cs, 'in'], [sck, 'in'], [tx, 'out']] as const) if (this.m.world.chip.pins.has(n)) mode(this.m, n, how);
    this.m.world.bus.follow?.({ clock: sck, hears: rx, speaks: tx, select: cs }, on ? this : undefined);
    this.begun = on;
  }

  give(bytes: number[]): void {
    this.source = bytes;
    this.load();
  }
  /** Fills the chip. As soon as the last byte is in there, the program may give the next ones. */
  private load(): void {
    if (!this.source.length) return;
    this.out.push(...this.source.splice(0, FIFO - this.out.length));
    if (!this.source.length && this.onSent) this.m.call(this.onSent);
  }
  private hand(): void {
    if (!this.got.length) return;
    const bytes = this.got.splice(0);
    if (this.onRecv) this.m.call(this.onRecv, new Ref(bytes, 0), bytes.length);
  }

  chosen(): boolean {
    return selected(this.m, this.pins.cs);
  }
  /** In the modes 0 and 2 this chip takes one byte each time its select pin goes low (SPH = 0 in the manual of the PL022 inside of it). */
  private get deaf(): boolean {
    return !(this.mode & 1) && this.since > 0;
  }
  begin(): number {
    if (this.deaf) return 255;
    const byte = this.out.shift() ?? 0;
    this.load();
    return byte;
  }
  end(byte: number): void {
    if (this.deaf) return this.m.world.note(`${this.name} mode`, `Diğer kart CS pinini 0'da tutup birkaç bayt yolladı. Bu çip SPI_MODE0 ve SPI_MODE2'de her baytta CS pininin 1 olup yeniden 0 olmasını ister, yoksa yalnız ilk baytı alır. İki kartta da SPI_MODE1 veya SPI_MODE3 kullan.`, `The other board held CS at 0 and sent several bytes. In SPI_MODE0 and SPI_MODE2 this chip wants CS to go to 1 and back to 0 for each byte, otherwise it only takes the first one. Use SPI_MODE1 or SPI_MODE3 on both boards.`);
    this.since++;
    this.got.push(byte);
    // It tells the program when its store is half full.
    if (this.got.length >= FIFO / 2) this.hand();
  }
  rest(): void {
    this.hand();
  }
  edge(high: boolean): void {
    this.since = 0;
    if (high) this.hand();
  }
}

const picos = new WeakMap<Machine, [PicoSlave, PicoSlave]>();
const pico = (m: Machine, number: number): PicoSlave => {
  if (!picos.has(m)) picos.set(m, [new PicoSlave(m, 0), new PicoSlave(m, 1)]);
  return picos.get(m)![number]!;
};
interface PicoObject {
  number: number;
}
const choose = (what: PicoPin) => (m: Machine, { number }: PicoObject, pin: number): number => {
  const s = pico(m, number);
  const fits: readonly number[] = PICO_PINS[number]![what];
  if (!fits.includes(pin)) return m.stop(`${s.name}: GP${pin} burada kullanılamaz. Uygun pinler: ${fits.map((n) => `GP${n}`).join(', ')}.`, `${s.name}: GP${pin} cannot be used here. These pins fit: ${fits.map((n) => `GP${n}`).join(', ')}.`);
  if (s.begun) return m.stop(`${s.name}: pinler begin() satırından önce seçilmeli.`, `${s.name}: the pins have to be chosen before begin().`);
  s.pins[what] = pin;
  return 1;
};

export const PICO_SPI_SLAVE: Library = {
  classes: {
    SPISlaveClass: {
      make: {},
      methods: {
        'bool setRX(int pin)': choose('rx'),
        'bool setCS(int pin)': choose('cs'),
        'bool setSCK(int pin)': choose('sck'),
        'bool setTX(int pin)': choose('tx'),
        'void begin(SPISettings settings)': (m: Machine, { number }: PicoObject, settings: SpiSettings) => {
          const s = pico(m, number);
          s.mode = settings.mode;
          takes(m, 10, 30);
          s.seat(true);
        },
        'void end()': (m: Machine, { number }: PicoObject) => pico(m, number).seat(false),
        'void setData(const uint8_t* data, size_t length)': (m: Machine, { number }: PicoObject, data: Ref, count: number) => pico(m, number).give(listed(data, count)),
        'void setData(const char* words)': (m: Machine, { number }: PicoObject, words: string) => pico(m, number).give(Array.from(words, (c) => c.charCodeAt(0) & 255)),
        'void onDataRecv(function take)': (m: Machine, { number }: PicoObject, fn: FnRef) => void (pico(m, number).onRecv = fn),
        'void onDataSent(function sent)': (m: Machine, { number }: PicoObject, fn: FnRef) => void (pico(m, number).onSent = fn),
      },
    },
  },
  objects: { SPISlave: ['SPISlaveClass', () => ({ number: 0 })], SPISlave1: ['SPISlaveClass', () => ({ number: 1 })] },
  needs: ['SPI.h'],
  instead: { avr: 'avr/interrupt.h', esp32: 'driver/spi_slave.h', other: '' },
};

// The ESP32: the driver that comes with its core

const [OK, INVALID_ARG, INVALID_STATE, TIMEOUT] = [0, 0x102, 0x103, 0x107];
/** Bytes in one exchange at most without DMA, and with it unless the program says more. From the page about the SPI slave driver. */
const [SMALL, LARGE] = [64, 4092];

const VOID_PTR: Type = { k: 'ptr', to: { k: 'void' } };
/** Places of the fields in the structs below. */
const [BUS_MOSI, BUS_MISO, BUS_SCLK, BUS_MOST] = [0, 1, 2, 9];
const [DEV_CS, , DEV_QUEUE, DEV_MODE, DEV_SETUP, DEV_DONE] = [0, 1, 2, 3, 4, 5];
const [T_LENGTH, T_GOT, T_TX, T_RX] = [1, 2, 3, 4];

/** One connection of an ESP32 that listens. Each exchange is prepared by the program and ends when the select pin goes high. */
class EspSlave implements SpiPeer {
  readonly queue: { ref: Ref; tx: number[] }[] = [];
  readonly done: Ref[] = [];
  private got: number[] = [];
  private bits = 0;
  private readonly m: Machine;
  readonly pins: { mosi: number; miso: number; sclk: number; cs: number };
  readonly room: number;
  readonly most: number;
  readonly dma: boolean;
  private readonly calls: { setup: unknown; done: unknown };

  readonly mode: number;

  constructor(m: Machine, pins: EspSlave['pins'], mode: number, room: number, most: number, dma: boolean, calls: EspSlave['calls']) {
    this.m = m;
    this.mode = mode;
    this.pins = pins;
    this.room = room;
    this.most = most;
    this.dma = dma;
    this.calls = calls;
  }

  seat(on: boolean): void {
    const { mosi, miso, sclk, cs } = this.pins;
    if (on) for (const [n, how] of [[mosi, 'in'], [cs, 'in'], [sclk, 'in'], [miso, 'out']] as const) if (this.m.world.chip.pins.has(n)) mode(this.m, n, how);
    this.m.world.bus.follow?.({ clock: sclk, hears: mosi, speaks: miso, select: cs }, on ? this : undefined);
  }
  private tell(fn: unknown, ref: Ref): void {
    if (fn) this.m.call(fn as FnRef, ref);
  }
  add(ref: Ref): void {
    const t = ref.at[ref.i] as unknown[];
    this.queue.push({ ref, tx: t[T_TX] ? bytesOf(this.m, t[T_TX], VOID_PTR, Math.ceil(Number(t[T_LENGTH]) / 8)) : [] });
    if (this.queue.length === 1) this.tell(this.calls.setup, ref);
  }

  chosen(): boolean {
    return selected(this.m, this.pins.cs);
  }
  begin(): number {
    return this.queue[0]?.tx[this.bits / 8] ?? 0;
  }
  end(byte: number): void {
    if (!this.queue.length) return this.m.world.note('spi slave wait', `Diğer kart SPI ile konuştu, ama bu kart hazır değildi: bayt gelmeden önce spi_slave_transmit() ya da spi_slave_queue_trans() çalışmış olmalı.`, `The other board talked over SPI, but this one was not ready: spi_slave_transmit() or spi_slave_queue_trans() has to run before the bytes come.`);
    this.got.push(byte);
    this.bits += 8;
  }
  edge(high: boolean): void {
    const { m, bits } = this;
    if (!high || !bits) return;
    const { ref } = this.queue.shift()!;
    const t = ref.at[ref.i] as unknown[];
    const room = Math.floor(Number(t[T_LENGTH]) / 8);
    // With DMA the first ESP32 only stores groups of four bytes.
    const kept = this.dma && m.world.chip.model === 'esp32' ? this.got.length & ~3 : this.got.length;
    if (kept < Math.min(room, this.got.length)) m.world.note('spi slave dma', `Bu ESP32 DMA açıkken yalnız dörtlü bayt gruplarını saklar: gelen ${this.got.length} bayttan son ${this.got.length - kept} tanesi kayboldu. Diğer kart 4, 8, 12 … bayt yollasın ya da spi_slave_initialize(…) sonuna SPI_DMA_DISABLED yaz.`, `With DMA this ESP32 only keeps groups of four bytes: ${this.got.length} bytes came, and ${this.got.length - kept} of them got lost at the end. Let the other board send 4, 8, 12 … bytes, or write SPI_DMA_DISABLED at the end of spi_slave_initialize(…).`);
    if (t[T_RX]) bytesInto(m, t[T_RX], VOID_PTR, this.got.slice(0, Math.min(room, kept)));
    t[T_GOT] = Math.min(bits, Number(t[T_LENGTH]));
    this.got = [];
    this.bits = 0;
    this.done.push(ref);
    this.tell(this.calls.done, ref);
    if (this.queue[0]) this.tell(this.calls.setup, this.queue[0].ref);
  }
}

const esps = new WeakMap<Machine, Map<number, EspSlave>>();
const espsOf = (m: Machine): Map<number, EspSlave> => esps.get(m) ?? esps.set(m, new Map()).get(m)!;
/** The moment until which a program waits. A tick is a millisecond in the Arduino core. */
const until = (m: Machine, ticks: number): number => (ticks >= 0xffffffff ? Infinity : m.time + ticks * 1000);

const setUp = (m: Machine, host: number, bus: Ref, device: Ref, dma: number): number => {
  takes(m, 50, 50);
  const b = bus.at[bus.i] as number[];
  const d = device.at[device.i] as unknown[];
  if (host < 1 || host > 2) return INVALID_ARG;
  if (espsOf(m).has(host)) return INVALID_STATE;
  const pins = { mosi: b[BUS_MOSI]!, miso: b[BUS_MISO]!, sclk: b[BUS_SCLK]!, cs: Number(d[DEV_CS]) };
  const slave = new EspSlave(m, pins, Number(d[DEV_MODE]), Number(d[DEV_QUEUE]), dma ? b[BUS_MOST] || LARGE : SMALL, !!dma, { setup: d[DEV_SETUP], done: d[DEV_DONE] });
  if (Number(d[DEV_MODE]) > 3) return INVALID_ARG;
  espsOf(m).set(host, slave);
  slave.seat(true);
  return OK;
};
const free = (m: Machine, host: number): number => {
  const s = espsOf(m).get(host);
  if (!s) return INVALID_ARG;
  s.seat(false);
  espsOf(m).delete(host);
  return OK;
};
/** Puts an exchange into the queue. Undefined: there is no room now. */
const queue = (m: Machine, host: number, ref: Ref): number | undefined => {
  const s = espsOf(m).get(host);
  const bits = Number((ref.at[ref.i] as unknown[])[T_LENGTH]);
  if (!s || bits > s.most * 8) return INVALID_ARG;
  if (s.dma && m.world.chip.model === 'esp32' && (ref.at[ref.i] as unknown[])[T_RX] && bits % 32) {
    m.world.note('spi slave length', `DMA açıkken alma listesi 4, 8, 12 … bayt olmalı. Programda length ${bits} bit, yani ${bits / 8} bayt.`, `With DMA the list for receiving has to hold 4, 8, 12 … bytes. The program says length ${bits} bits, that is ${bits / 8} bytes.`);
    return INVALID_ARG;
  }
  if (s.queue.length + s.done.length >= s.room) return undefined;
  s.add(ref);
  return OK;
};

export const ESP_SPI_COMMON: Library = {
  // Where the header has unions with second names for four lines, only the usual name is here.
  code: `struct spi_bus_config_t { int mosi_io_num; int miso_io_num; int sclk_io_num; int quadwp_io_num; int quadhd_io_num; int data4_io_num; int data5_io_num; int data6_io_num; int data7_io_num; int max_transfer_sz; uint32_t flags; int intr_flags; };
typedef int spi_host_device_t;
typedef int spi_dma_chan_t;`,
  constants: { SPI1_HOST: 0, SPI2_HOST: 1, SPI3_HOST: 2, HSPI_HOST: 1, VSPI_HOST: 2, SPI_DMA_DISABLED: 0, SPI_DMA_CH1: 1, SPI_DMA_CH2: 2, SPI_DMA_CH_AUTO: 3 },
  needs: ['esp_err.h'],
  instead: { avr: '', rp2040: '', other: '', esp8266: '' },
};

export const ESP_SPI_SLAVE: Library = {
  code: `struct spi_slave_transaction_t { uint32_t flags; size_t length; size_t trans_len; void *tx_buffer; void *rx_buffer; void *user; };
typedef void (*slave_transaction_cb_t)(spi_slave_transaction_t *trans);
struct spi_slave_interface_config_t { int spics_io_num; uint32_t flags; int queue_size; uint8_t mode; slave_transaction_cb_t post_setup_cb; slave_transaction_cb_t post_trans_cb; };`,
  functions: {
    'esp_err_t spi_slave_initialize(int host, const spi_bus_config_t* bus_config, const spi_slave_interface_config_t* slave_config, int dma_chan)': setUp,
    'esp_err_t spi_slave_free(int host)': free,
    'esp_err_t spi_slave_queue_trans(int host, spi_slave_transaction_t* trans_desc, uint32_t ticks_to_wait)': (m: Machine, host: number, ref: Ref, ticks: number) => {
      const now = queue(m, host, ref);
      if (now !== undefined) return now;
      if (!ticks) return TIMEOUT;
      m.wait = { until: until(m, ticks), each: 20, late: TIMEOUT, test: () => queue(m, host, ref) };
      return 0;
    },
    'esp_err_t spi_slave_get_trans_result(int host, spi_slave_transaction_t** trans_desc, uint32_t ticks_to_wait)': (m: Machine, host: number, to: Ref, ticks: number) => {
      const s = espsOf(m).get(host);
      if (!s) return INVALID_ARG;
      const test = () => (s.done.length ? ((to.at[to.i] = s.done.shift()), OK) : undefined);
      const now = test();
      if (now !== undefined) return now;
      if (!ticks) return TIMEOUT;
      m.wait = { until: until(m, ticks), each: 20, late: TIMEOUT, test };
      return 0;
    },
    'esp_err_t spi_slave_transmit(int host, spi_slave_transaction_t* trans_desc, uint32_t ticks_to_wait)': (m: Machine, host: number, ref: Ref, ticks: number) => {
      const now = queue(m, host, ref);
      if (now === undefined) return TIMEOUT;
      if (now !== OK) return now;
      const s = espsOf(m).get(host)!;
      m.wait = { until: until(m, ticks), each: 20, late: TIMEOUT, test: () => (s.done.includes(ref) ? (s.done.splice(s.done.indexOf(ref), 1), OK) : undefined) };
      return 0;
    },
  },
  needs: ['driver/spi_common.h'],
  instead: { avr: 'avr/interrupt.h', rp2040: 'SPISlave.h', other: '', esp8266: '' },
};

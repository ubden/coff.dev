import { CORE, digital, listed, memory, mode, printing, SERIAL_METHODS, takes, write } from '../core.ts';
import { agrees, BANDS, reaches, Sx1278, symbolOf, type LoraSettings } from '../devices/radio-lora.ts';
import type { Library } from '../library.ts';
import { FnRef, type Machine, type Ref } from '../machine.ts';
import { explainWires, hex, partAt, say, stages, until } from './radio-help.ts';
import { outputs, SPI_OBJECT, type Spi } from './spi.ts';

// Registers, modes and events as the data sheet names them
const [FIFO, OP_MODE, FRF, PA_CONFIG, OCP, LNA, FIFO_ADDR, TX_BASE, RX_BASE, RX_CURRENT, IRQ_FLAGS, RX_BYTES] = [0x00, 0x01, 0x06, 0x09, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10, 0x12, 0x13] as const;
const [PKT_SNR, PKT_RSSI, RSSI, CONFIG_1, CONFIG_2, PREAMBLE, LENGTH, CONFIG_3, RSSI_WIDE, DETECT, INVERT_IQ, THRESHOLD, SYNC_WORD, INVERT_IQ_2, DIO_MAPPING, VERSION, PA_DAC] = [0x19, 0x1a, 0x1b, 0x1d, 0x1e, 0x20, 0x22, 0x26, 0x2c, 0x31, 0x33, 0x37, 0x39, 0x3b, 0x40, 0x42, 0x4d] as const;
const LORA = 0x80;
const [SLEEP, STANDBY, SEND, LISTEN, LISTEN_ONCE, LOOK_FOR] = [0, 1, 3, 5, 6, 7];
const [RX_DONE, CRC_ERROR, TX_DONE, CAD_DONE, CAD_DETECTED] = [0x40, 0x20, 0x08, 0x04, 0x01];

/** Above this frequency the chips of this family use another input, which counts from -157 dBm instead of -164. */
const MIDDLE = 525e6;
/** The chip counts frequencies in steps of 32 MHz / 2^19. */
const STEP = 32e6 / 2 ** 19;
/** Packets in a row that nobody could read before a note explains why. The other board may still be starting. */
const FAILS = 2;
/** Microseconds after which the module is really asked again, because somebody may have moved a wire. */
const CALM = 20_000;

interface State {
  select: number;
  reset: number;
  dio: number;
  spi: Spi;
  hertz: number;
  begun: boolean;
  /** Number of bytes when there is no header, otherwise 0. */
  implicit: number;
  /** What came in and was not read yet. */
  box: number[];
  received: FnRef | undefined;
  sent: FnRef | undefined;
  looked: FnRef | undefined;
  fails: number;
  /** The last look for a packet found nothing: what it took, and until when that may be repeated without the module. */
  calm?: { size: number; took: number; until: number } | undefined;
}

/** The object that programs call LoRa. */
class LoRaRadio {
  timeout = 1000;
  private readonly states = new WeakMap<Machine, State>();

  of(m: Machine): State {
    let s = this.states.get(m);
    if (!s) this.states.set(m, (s = { select: 10, reset: 9, dio: 2, spi: SPI_OBJECT, hertz: 0, begun: false, implicit: 0, box: [], received: undefined, sent: undefined, looked: undefined, fails: 0 }));
    return s;
  }
  /** Bytes for the functions that every kind of line has, such as readString. */
  inbox = (m: Machine): number[] => this.of(m).box;

  private swap(m: Machine, bytes: number[]): number[] {
    const { spi, select, begun } = this.of(m);
    if (!begun) {
      m.world.note('lora begin', 'LoRa.begin(433E6); yazılmadığı ya da başarısız olduğu için telsiz çalışmıyor.', 'The radio does not work because LoRa.begin(433E6); is missing or has failed.');
      return bytes.map(() => 0);
    }
    spi.speed(m, 8e6);
    // Choosing the module and setting the speed takes a while each time, besides the bits themselves.
    takes(m, 12, 4);
    return spi.swap(m, bytes, select);
  }
  get = (m: Machine, register: number): number => this.swap(m, [register, 0])[1]!;
  set = (m: Machine, register: number, ...bytes: number[]): void => void this.swap(m, [0x80 | register, ...bytes]);
  change = (m: Machine, register: number, clear: number, bits: number): void => this.set(m, register, (this.get(m, register) & ~clear) | bits);
  turn = (m: Machine, to: number): void => this.set(m, OP_MODE, LORA | to);

  begin(m: Machine, hertz: number): number {
    const s = this.of(m);
    const { pins } = m.world.chip;
    if (!pins.has(s.select)) {
      m.world.note('lora pins', `Bu kartta ${s.select} numaralı pin yok. LoRa.begin'den önce pinleri yaz: LoRa.setPins(NSS, RST, DIO0);`, `This board has no pin ${s.select}. Write the pins before LoRa.begin: LoRa.setPins(NSS, RST, DIO0);`);
      return 0;
    }
    outputs(m, s.select);
    if (!s.spi.of(m).begun) s.spi.begin(m);
    Object.assign(s, { begun: true, implicit: 0, box: [], fails: 0 });
    const start = () => {
      if (this.get(m, VERSION) !== 0x12) {
        const part = partAt(m, s.select, Sx1278);
        if (part) explainWires(m, s.spi, part, 'lora', 'LoRa modülü', 'The LoRa module');
        s.begun = false;
        return 0;
      }
      this.turn(m, SLEEP);
      this.frequency(m, hertz);
      this.set(m, TX_BASE, 0);
      this.set(m, RX_BASE, 0);
      this.change(m, LNA, 0, 3);
      this.set(m, CONFIG_3, 4);
      this.power(m, 17);
      this.turn(m, STANDBY);
      return 1;
    };
    if (!pins.has(s.reset)) return stages(m, [100, start]);
    mode(m, s.reset, 'out');
    write(m, s.reset, 0);
    return stages(m, [10_000, () => write(m, s.reset, 1)], [10_000, start]);
  }
  end(m: Machine): void {
    this.turn(m, SLEEP);
    const s = this.of(m);
    s.begun = s.spi.of(m).begun = false;
  }

  // Settings

  frequency(m: Machine, hertz: number): void {
    this.of(m).hertz = hertz;
    const n = Math.floor(hertz / STEP);
    this.set(m, FRF, (n >> 16) & 255, (n >> 8) & 255, n & 255);
    if (!reaches(hertz)) m.world.note('lora frequency', `Bu modül ${hertz / 1e6} MHz ile çalışmaz: SX1278, 410 ile 525 MHz arası içindir. LoRa.begin(433E6); yaz.`, `This module does not work at ${hertz / 1e6} MHz: the SX1278 is made for 410 to 525 MHz. Write LoRa.begin(433E6);`);
  }
  power(m: Machine, level: number, boost = true): void {
    if (!boost) return this.set(m, PA_CONFIG, 0x70 | Math.max(0, Math.min(14, level)));
    const high = level > 17;
    // 18 to 20 dBm need a stronger setting of the output, and then the numbers mean 3 dB more.
    this.set(m, PA_DAC, high ? 0x87 : 0x84);
    this.limit(m, high ? 140 : 100);
    this.set(m, PA_CONFIG, 0x80 | ((high ? Math.min(20, level) - 3 : Math.max(2, level)) - 2));
  }
  /** Milliamperes at which the output protects itself. */
  limit = (m: Machine, ma: number): void => this.set(m, OCP, 0x20 | (ma <= 120 ? (ma - 45) / 5 : ma <= 240 ? (ma + 30) / 10 : 27));
  spread(m: Machine, factor: number): void {
    const sf = Math.max(6, Math.min(12, factor));
    this.set(m, DETECT, sf === 6 ? 0xc5 : 0xc3);
    this.set(m, THRESHOLD, sf === 6 ? 0x0c : 0x0a);
    this.change(m, CONFIG_2, 0xf0, sf << 4);
    this.slow(m);
  }
  band(m: Machine, hertz: number): void {
    const i = BANDS.findIndex((b) => hertz <= b);
    this.change(m, CONFIG_1, 0xf0, (i < 0 ? 9 : i) << 4);
    this.slow(m);
  }
  spreadOf = (m: Machine): number => this.get(m, CONFIG_2) >> 4;
  bandOf = (m: Machine): number => BANDS[this.get(m, CONFIG_1) >> 4] ?? -1;
  /** Symbols longer than 16 ms need a setting of their own. */
  private slow(m: Machine): void {
    this.change(m, CONFIG_3, 8, symbolOf({ spread: this.spreadOf(m), band: this.bandOf(m) }) > 0.016 ? 8 : 0);
  }
  private header(m: Machine, size: number): void {
    this.of(m).implicit = size;
    this.change(m, CONFIG_1, 1, size ? 1 : 0);
  }

  // Sending

  beginPacket(m: Machine, implicit: number): number {
    if ((this.get(m, OP_MODE) & 7) === SEND) return 0;
    this.turn(m, STANDBY);
    this.header(m, implicit ? 1 : 0);
    this.set(m, FIFO_ADDR, 0);
    this.set(m, LENGTH, 0);
    return 1;
  }
  write(m: Machine, bytes: number[]): number {
    const before = this.get(m, LENGTH);
    const some = bytes.slice(0, Math.max(0, 255 - before));
    if (some.length < bytes.length) m.world.note('lora long', 'Bir LoRa paketine en çok 255 bayt sığar. Fazlası gönderilmedi.', 'A LoRa packet holds 255 bytes at most. The rest was not sent.');
    if (some.length) this.set(m, FIFO, ...some);
    this.set(m, LENGTH, before + some.length);
    return some.length;
  }
  endPacket(m: Machine, later: number): number {
    const s = this.of(m);
    if (!s.begun) return this.get(m, OP_MODE);
    if (later && s.sent) this.set(m, DIO_MAPPING, 0x40);
    this.turn(m, SEND);
    this.compare(m);
    if (later) return 1;
    const pace = () => Math.max(50, Math.min(1000, (partAt(m, s.select, Sx1278)?.due ?? 0) * 1e6));
    return until(m, pace(), pace, () => {
      if (!(this.get(m, IRQ_FLAGS) & TX_DONE)) return undefined;
      this.set(m, IRQ_FLAGS, TX_DONE);
      return 1;
    });
  }

  // Receiving

  /** A packet has come in: takes it out of the chip. */
  private take(m: Machine): number {
    const s = this.of(m);
    const size = this.get(m, s.implicit ? LENGTH : RX_BYTES);
    this.set(m, FIFO_ADDR, this.get(m, RX_CURRENT));
    s.box = size ? this.swap(m, new Array<number>(size + 1).fill(0)).slice(1) : [];
    return size;
  }
  parse(m: Machine, size: number): number {
    const s = this.of(m);
    if (!s.begun) return this.get(m, IRQ_FLAGS);
    const part = partAt(m, s.select, Sx1278);
    // Programs ask again and again. As long as nothing has changed, the same questions get the same answers.
    if (s.calm && s.calm.size === size && m.time < s.calm.until && part?.idle) {
      m.time += s.calm.took;
      return 0;
    }
    const start = m.time;
    s.calm = undefined;
    const flags = this.get(m, IRQ_FLAGS);
    this.header(m, size);
    if (size) this.set(m, LENGTH, size);
    this.set(m, IRQ_FLAGS, flags);
    if (flags & RX_DONE && !(flags & CRC_ERROR)) {
      const count = this.take(m);
      this.turn(m, STANDBY);
      return count;
    }
    if (this.get(m, OP_MODE) !== (LORA | LISTEN_ONCE)) {
      this.set(m, FIFO_ADDR, 0);
      this.turn(m, LISTEN_ONCE);
    } else if (!flags) s.calm = { size, took: m.time - start, until: m.time + CALM };
    const stranger = part?.stranger();
    if (part && stranger) this.explain(m, difference(part.settings, stranger));
    return 0;
  }
  receive(m: Machine, size: number): void {
    this.set(m, DIO_MAPPING, 0);
    this.header(m, size);
    if (size) this.set(m, LENGTH, size);
    this.turn(m, LISTEN);
  }
  look(m: Machine): void {
    this.set(m, DIO_MAPPING, 0x80);
    this.turn(m, LOOK_FOR);
  }

  /** The program wants to be called when the module sets DIO0. */
  attach(m: Machine, job: 'received' | 'sent' | 'looked', run: FnRef): void {
    const s = this.of(m);
    s[job] = run;
    const { chip, bus } = m.world;
    const core = CORE.functions as Record<string, (m: Machine, ...values: unknown[]) => number>;
    // The board looks after this pin as after any other one. On a pin without interrupts it says so.
    const number = core['int digitalPinToInterrupt(uint8_t pin)']!(m, s.dio);
    core['void attachInterrupt(int number, function run, int mode)']!(m, number, new FnRef(-1), 0);
    if (number < 0 || !chip.pins.has(s.dio)) return;
    const part = partAt(m, s.select, Sx1278);
    if (part && !bus.at(s.dio).some((c) => c.device === part && c.pin === 'DIO0'))
      m.world.note('lora dio', `LoRa modülü programı çağıramıyor: DIO0 ucu kartın ${chip.pins.get(s.dio)!.id} pinine bağlı olmalı.`, `The LoRa module cannot call the program: its DIO0 belongs to pin ${chip.pins.get(s.dio)!.id} of the board.`);
    let before = digital(m, s.dio) as 0 | 1;
    const { rise } = this;
    memory(m).interrupts.set(s.dio, {
      fn: new FnRef(-1),
      mode: 0,
      get last() {
        return before;
      },
      set last(now) {
        before = now;
        if (now) rise(m);
      },
    });
  }
  private rise = (m: Machine): void => {
    const s = this.of(m);
    if (!s.begun) return;
    const flags = this.get(m, IRQ_FLAGS);
    this.set(m, IRQ_FLAGS, flags);
    if (flags & CAD_DONE && s.looked) m.call(s.looked, Number((flags & CAD_DETECTED) > 0));
    if (flags & CRC_ERROR) return;
    if (flags & RX_DONE) {
      const size = this.take(m);
      if (s.received) m.call(s.received, size);
    } else if (flags & TX_DONE && s.sent) m.call(s.sent);
  };

  // Help

  /** Does another module on the desk listen with other settings? */
  private compare(m: Machine): void {
    const s = this.of(m);
    const mine = partAt(m, s.select, Sx1278);
    if (!mine) return;
    const { settings } = mine;
    const others = mine.site.near(Sx1278).filter((o) => o !== mine && o.waits);
    const wrong = others.length > 0 && !others.some((o) => agrees(settings, o.settings));
    s.fails = wrong ? s.fails + 1 : 0;
    if (s.fails >= FAILS) this.explain(m, difference(settings, others[0]!.settings));
  }
  private explain(m: Machine, words: [tr: string, en: string] | undefined): void {
    if (words) m.world.note('lora differs', `İki LoRa modülü birbirini duymuyor: ${words[0]}`, `The two LoRa modules do not hear each other: ${words[1]}`);
  }

  rssi = (m: Machine, register: number): number => this.get(m, register) - (this.of(m).hertz < MIDDLE ? 164 : 157);
}

/** What is different, as a program would write it. */
function difference(a: LoraSettings, b: LoraSettings): [tr: string, en: string] | undefined {
  const both = (what: string, x: string, y: string): [string, string] => [`burada ${what} ${x}, ötekinde ${y}. İki programda da aynı olmalı.`, `${what} is ${x} here and ${y} in the other program. Both need the same.`];
  if (Math.abs(a.hertz - b.hertz) > Math.min(a.band, b.band) / 4) return both('LoRa.begin', `${Number((a.hertz / 1e6).toFixed(2))}E6`, `${Number((b.hertz / 1e6).toFixed(2))}E6`);
  if (a.spread !== b.spread) return both('setSpreadingFactor', String(a.spread), String(b.spread));
  if (a.band !== b.band) return both('setSignalBandwidth', `${a.band / 1e3}E3`, `${b.band / 1e3}E3`);
  if (a.sync !== b.sync) return both('setSyncWord', hex(a.sync), hex(b.sync));
  if (a.implicit !== b.implicit) return ['yalnız bir taraf başlıksız paket kullanıyor: beginPacket(true) yazıldıysa karşı tarafta parsePacket(boyut) olmalı.', 'only one side uses packets without a header: beginPacket(true) needs parsePacket(size) on the other side.'];
  return ['enableInvertIQ yalnız bir programda var.', 'only one of the programs has enableInvertIQ.'];
}

export const LORA_H: Library = {
  classes: {
    LoRaClass: {
      make: { '()': () => new LoRaRadio() },
      methods: {
        // readString, parseInt and the others that every line has.
        ...Object.fromEntries(Object.entries(SERIAL_METHODS).filter(([how]) => /\b(read[A-Z]\w*|parse(Int|Float)|find\w*|setTimeout)\(/.test(how))),
        ...printing<LoRaRadio>((m, r, bytes) => r.write(m, Array.from(bytes, (c) => c.charCodeAt(0) & 255))),
        'int begin(long frequency)': (m: Machine, r: LoRaRadio, hertz: number) => r.begin(m, hertz),
        'void end()': (m: Machine, r: LoRaRadio) => r.end(m),
        'void setPins(int select = 10, int reset = 9, int dio0 = 2)': (m: Machine, r: LoRaRadio, select: number, reset: number, dio: number) => void Object.assign(r.of(m), { select, reset, dio }),
        'void setSPI(SPIClass& spi)': (m: Machine, r: LoRaRadio, spi: Ref | Spi) => void (r.of(m).spi = 'at' in spi ? (spi.at[spi.i] as Spi) : spi),
        'void setSPIFrequency(uint32_t frequency)': () => 0,
        'int beginPacket(int implicitHeader = 0)': (m: Machine, r: LoRaRadio, implicit: number) => r.beginPacket(m, implicit),
        'int endPacket(bool async = false)': (m: Machine, r: LoRaRadio, later: number) => r.endPacket(m, later),
        'size_t write(const uint8_t* values, size_t count)': (m: Machine, r: LoRaRadio, values: Ref, count: number) => r.write(m, listed(values, count)),
        'int parsePacket(int size = 0)': (m: Machine, r: LoRaRadio, size: number) => r.parse(m, size),
        'int available()': (m: Machine, r: LoRaRadio) => (takes(m, 14, 1.5), r.inbox(m).length),
        'int read()': (m: Machine, r: LoRaRadio) => (takes(m, 28, 3), r.inbox(m).shift() ?? -1),
        'int peek()': (m: Machine, r: LoRaRadio) => r.inbox(m)[0] ?? -1,
        'void flush()': () => 0,
        'int packetRssi()': (m: Machine, r: LoRaRadio) => r.rssi(m, PKT_RSSI),
        'int rssi()': (m: Machine, r: LoRaRadio) => r.rssi(m, RSSI),
        'float packetSnr()': (m: Machine, r: LoRaRadio) => ((r.get(m, PKT_SNR) << 24) >> 24) / 4,
        // All modules here have the right frequency.
        'long packetFrequencyError()': (m: Machine, r: LoRaRadio) => (r.get(m, 0x28), 0),
        'void onReceive(function run)': (m: Machine, r: LoRaRadio, run: FnRef) => r.attach(m, 'received', run),
        'void onTxDone(function run)': (m: Machine, r: LoRaRadio, run: FnRef) => r.attach(m, 'sent', run),
        'void onCadDone(function run)': (m: Machine, r: LoRaRadio, run: FnRef) => r.attach(m, 'looked', run),
        'void receive(int size = 0)': (m: Machine, r: LoRaRadio, size: number) => r.receive(m, size),
        'void channelActivityDetection()': (m: Machine, r: LoRaRadio) => r.look(m),
        'void idle()': (m: Machine, r: LoRaRadio) => r.turn(m, STANDBY),
        'void sleep()': (m: Machine, r: LoRaRadio) => r.turn(m, SLEEP),
        'void setTxPower(int level, int outputPin = 1)': (m: Machine, r: LoRaRadio, level: number, output: number) => r.power(m, level, output > 0),
        'void setFrequency(long frequency)': (m: Machine, r: LoRaRadio, hertz: number) => r.frequency(m, hertz),
        'void setSpreadingFactor(int factor)': (m: Machine, r: LoRaRadio, factor: number) => r.spread(m, factor),
        'int getSpreadingFactor()': (m: Machine, r: LoRaRadio) => r.spreadOf(m),
        'void setSignalBandwidth(long hertz)': (m: Machine, r: LoRaRadio, hertz: number) => r.band(m, hertz),
        'long getSignalBandwidth()': (m: Machine, r: LoRaRadio) => r.bandOf(m),
        'void setCodingRate4(int denominator)': (m: Machine, r: LoRaRadio, rate: number) => r.change(m, CONFIG_1, 0x0e, (Math.max(5, Math.min(8, rate)) - 4) << 1),
        'void setPreambleLength(long length)': (m: Machine, r: LoRaRadio, length: number) => r.set(m, PREAMBLE, (length >> 8) & 255, length & 255),
        'void setSyncWord(int word)': (m: Machine, r: LoRaRadio, word: number) => r.set(m, SYNC_WORD, word & 255),
        'void enableCrc()': (m: Machine, r: LoRaRadio) => r.change(m, CONFIG_2, 0, 4),
        'void disableCrc()': (m: Machine, r: LoRaRadio) => r.change(m, CONFIG_2, 4, 0),
        'void crc()': (m: Machine, r: LoRaRadio) => r.change(m, CONFIG_2, 0, 4),
        'void noCrc()': (m: Machine, r: LoRaRadio) => r.change(m, CONFIG_2, 4, 0),
        'void enableInvertIQ()': (m: Machine, r: LoRaRadio) => (r.set(m, INVERT_IQ, 0x66), r.set(m, INVERT_IQ_2, 0x19)),
        'void disableInvertIQ()': (m: Machine, r: LoRaRadio) => (r.set(m, INVERT_IQ, 0x27), r.set(m, INVERT_IQ_2, 0x1d)),
        'void setOCP(uint8_t milliamperes)': (m: Machine, r: LoRaRadio, ma: number) => r.limit(m, ma),
        // 0 leaves the choice to the chip.
        'void setGain(uint8_t gain)': (m: Machine, r: LoRaRadio, gain: number) => (r.set(m, CONFIG_3, gain ? 0 : 4), gain ? r.set(m, LNA, 3 | (Math.min(6, gain) << 5)) : undefined),
        'uint8_t random()': (m: Machine, r: LoRaRadio) => r.get(m, RSSI_WIDE),
        'void dumpRegisters(any out)': (m: Machine, r: LoRaRadio) => say(m, Array.from({ length: 128 }, (_, i) => `0x${i.toString(16).toUpperCase()}: 0x${r.get(m, i).toString(16).toUpperCase()}\r\n`).join('')),
      },
    },
  },
  objects: { LoRa: ['LoRaClass', () => new LoRaRadio()] },
  constants: { PA_OUTPUT_RFO_PIN: 0, PA_OUTPUT_PA_BOOST_PIN: 1, LORA_DEFAULT_SS_PIN: 10, LORA_DEFAULT_RESET_PIN: 9, LORA_DEFAULT_DIO0_PIN: 2 },
  needs: ['SPI.h'],
};

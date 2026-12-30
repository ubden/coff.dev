import { listed, takes, write } from '../core.ts';
import { Nrf24, type Settings } from '../devices/radio-nrf24.ts';
import type { Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import type { Type } from '../types.ts';
import { bytesInto, bytesOf } from './radio-bytes.ts';
import { explainWires, hex, partAt, say, stages, until } from './radio-help.ts';
import { outputs, SPI_OBJECT, type Spi } from './spi.ts';

// Registers, commands and bits as the data sheet names them
const [CONFIG, EN_AA, EN_RXADDR, SETUP_AW, SETUP_RETR, RF_CH, RF_SETUP, STATUS, OBSERVE_TX, RPD, RX_ADDR, TX_ADDR, RX_PW, FIFO_STATUS, DYNPD, FEATURE] = [0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x10, 0x11, 0x17, 0x1c, 0x1d] as const;
const [READ_PAYLOAD, READ_WIDTH, WRITE_PAYLOAD, WRITE_ACK, WRITE_QUIET, FLUSH_TX, FLUSH_RX, REUSE, NOP] = [0x61, 0x60, 0xa0, 0xa8, 0xb0, 0xe1, 0xe2, 0xe3, 0xff] as const;
const [PRIM_RX, PWR_UP, CRCO, EN_CRC] = [1, 2, 4, 8];
const [RX_DR, TX_DS, MAX_RT] = [0x40, 0x20, 0x10];
const FLAGS = RX_DR | TX_DS | MAX_RT;
const TX_EMPTY = 0x10;

/** Data rates, power and checksum by the numbers that the library gives them. */
const RATES = [['1 MBPS', 0], ['2 MBPS', 0x08], ['250 KBPS', 0x20]] as const;
const POWERS = ['PA_MIN', 'PA_LOW', 'PA_HIGH', 'PA_MAX'];
const CHECKS = ['Disabled', '8 bits', '16 bits'];

/** Microseconds after which the library gives up when the radio says nothing: 95 ms. */
const PATIENCE = 95_000;
/** Attempts in a row that fail before a note explains why. The other board may still be starting. */
const FAILS = 3;

/** What the library remembers while a program runs. */
interface State {
  ce: number;
  csn: number;
  begun: boolean;
  /** The radio said back what was written to it. */
  works: boolean;
  spi: Spi;
  payload: number;
  dynamic: boolean;
  answers: boolean;
  /** Address of pipe 0 when the program listens there itself. Sending needs this pipe too. */
  home: number[] | undefined;
  fails: number;
  /** printf_begin was called. */
  prints?: boolean;
}

/** An nRF24L01 with the pins of a program. */
class Radio {
  private readonly pins: { ce: number; csn: number };
  private readonly hertz: number;
  private readonly states = new WeakMap<Machine, State>();

  constructor(ce: number, csn: number, hertz: number) {
    this.pins = { ce, csn };
    this.hertz = hertz;
  }

  of(m: Machine): State {
    let s = this.states.get(m);
    if (!s) this.states.set(m, (s = { ...this.pins, begun: false, works: false, spi: SPI_OBJECT, payload: 32, dynamic: false, answers: false, home: undefined, fails: 0 }));
    return s;
  }

  // The wires

  swap(m: Machine, ...bytes: number[]): number[] {
    const s = this.of(m);
    if (!s.begun) {
      m.world.note('rf24 begin', 'radio.begin(); yazılmadığı için telsiz çalışmıyor.', 'The radio does not work because radio.begin(); is missing.');
      return bytes.map(() => 0);
    }
    s.spi.speed(m, this.hertz);
    // Around each exchange the library sets CSN and waits 5 microseconds after it, which is more than the bytes take.
    takes(m, 20, 10.5);
    return s.spi.swap(m, bytes, s.csn);
  }
  get = (m: Machine, register: number): number => this.swap(m, register, NOP)[1]!;
  set = (m: Machine, register: number, ...bytes: number[]): void => void this.swap(m, 0x20 | register, ...bytes);
  change = (m: Machine, register: number, clear: number, bits: number): void => this.set(m, register, (this.get(m, register) & ~clear) | bits);
  address = (m: Machine, register: number, count = this.width(m)): number[] => this.swap(m, register, ...new Array<number>(count).fill(NOP)).slice(1);
  status = (m: Machine): number => this.swap(m, NOP)[0]!;
  width = (m: Machine): number => this.get(m, SETUP_AW) + 2;

  /** The pin CE: 1 while it listens or sends. */
  enable(m: Machine, on: boolean): void {
    const { ce, csn, begun } = this.of(m);
    if (!begun || !m.world.chip.pins.has(ce)) return;
    write(m, ce, on ? 1 : 0);
    const part = on ? partAt(m, csn, Nrf24) : undefined;
    if (part && !part.enabled)
      m.world.note('rf24 ce', `Telsizin CE ucu hiç HIGH olmuyor, bu yüzden telsiz ne gönderir ne de dinler. CE ucunu kartın ${ce} numaralı pinine bağla.`, `CE of the radio never becomes HIGH, so the radio neither sends nor listens. Connect its CE to pin ${ce} of the board.`);
  }

  // Start

  begin(m: Machine, ce?: number, csn?: number, spi?: Spi): number {
    const s = this.of(m);
    if (ce !== undefined && csn !== undefined) Object.assign(s, { ce, csn });
    if (spi) s.spi = spi;
    const { pins } = m.world.chip;
    for (const [name, n] of [['CE', s.ce], ['CSN', s.csn]] as const) {
      if (pins.has(n)) continue;
      m.world.note('rf24 pins', `RF24 için ${name} pini yazılmamış ya da bu kartta ${n} numaralı pin yok: RF24 radio(CE, CSN);`, `RF24 has no pin for ${name}, or this board has no pin ${n}: RF24 radio(CE, CSN);`);
      return 0;
    }
    outputs(m, s.csn, s.ce);
    write(m, s.ce, 0);
    if (!s.spi.of(m).begun) s.spi.begin(m);
    Object.assign(s, { begun: true, payload: 32, dynamic: false, answers: false, home: undefined, fails: 0 });
    return stages(m, [5000, () => this.prepare(m)], [5000, () => Number(this.get(m, CONFIG) === (EN_CRC | CRCO | PWR_UP))]);
  }
  private prepare(m: Machine): void {
    this.retries(m, 5, 15);
    this.rate(m, 0);
    for (const [register, value] of [[FEATURE, 0], [DYNPD, 0], [EN_AA, 0x3f], [EN_RXADDR, 3]] as const) this.set(m, register, value);
    this.size(m, 32);
    this.set(m, SETUP_AW, 3);
    this.set(m, RF_CH, 76);
    this.set(m, STATUS, FLAGS);
    this.swap(m, FLUSH_RX);
    this.swap(m, FLUSH_TX);
    this.set(m, CONFIG, EN_CRC | CRCO | PWR_UP);
    const s = this.of(m);
    s.works = this.get(m, SETUP_AW) === 3 && this.get(m, RF_CH) === 76;
    const part = s.works ? undefined : partAt(m, s.csn, Nrf24);
    if (part) explainWires(m, s.spi, part, 'rf24', 'Telsiz', 'The radio');
  }
  connected = (m: Machine): number => {
    const width = this.get(m, SETUP_AW);
    return Number(width >= 1 && width <= 3);
  };
  power(m: Machine, on: boolean): number {
    if (!on) this.enable(m, false);
    const config = this.get(m, CONFIG);
    if (on === (config & PWR_UP) > 0) return 0;
    this.set(m, CONFIG, on ? config | PWR_UP : config & ~PWR_UP);
    // The crystal needs a while.
    return on ? stages(m, [5000, () => 0]) : 0;
  }

  // Settings

  channel = (m: Machine, channel: number): void => this.set(m, RF_CH, Math.min(channel, 125));
  retries = (m: Machine, delay: number, count: number): void => this.set(m, SETUP_RETR, (Math.min(15, delay) << 4) | Math.min(15, count));
  rate(m: Machine, rate: number): number {
    this.change(m, RF_SETUP, 0x28, RATES[rate]?.[1] ?? 0);
    return Number((this.get(m, RF_SETUP) & 0x28) === (RATES[rate]?.[1] ?? 0));
  }
  rateOf(m: Machine): number {
    const setup = this.get(m, RF_SETUP);
    return setup & 0x20 ? 2 : setup & 8 ? 1 : 0;
  }
  checks(m: Machine): number {
    const config = this.get(m, CONFIG);
    // As long as one pipe confirms, the chip always adds a checksum.
    return config & EN_CRC || this.get(m, EN_AA) ? (config & CRCO ? 2 : 1) : 0;
  }
  size(m: Machine, bytes: number): void {
    const size = (this.of(m).payload = Math.max(1, Math.min(32, bytes)));
    for (let pipe = 0; pipe < 6; pipe++) this.set(m, RX_PW + pipe, size);
  }
  dynamic(m: Machine, on: boolean): void {
    const s = this.of(m);
    s.dynamic = on;
    if (!on) s.answers = false;
    if (on) this.change(m, FEATURE, 0, 4);
    else this.set(m, FEATURE, 0);
    this.set(m, DYNPD, on ? 0x3f : 0);
  }
  answers(m: Machine, on: boolean): void {
    const s = this.of(m);
    if (on === s.answers) return;
    s.answers = on;
    this.change(m, FEATURE, on ? 0 : 2, on ? 6 : 0);
    if (!on) return;
    s.dynamic = true;
    this.change(m, DYNPD, 0, 3);
  }
  confirm(m: Machine, on: boolean, pipe?: number): void {
    if (pipe === undefined) this.set(m, EN_AA, on ? 0x3f : 0);
    else if (pipe < 6) this.change(m, EN_AA, 1 << pipe, on ? 1 << pipe : 0);
  }

  target(m: Machine, address: number[]): void {
    this.set(m, RX_ADDR, ...address);
    this.set(m, TX_ADDR, ...address);
  }
  open(m: Machine, pipe: number, address: number[]): void {
    if (pipe > 5) return;
    if (!pipe) this.of(m).home = address;
    // Pipes 2 to 5 have only one byte of their own.
    this.set(m, RX_ADDR + pipe, ...(pipe < 2 ? address : address.slice(0, 1)));
    this.change(m, EN_RXADDR, 0, 1 << pipe);
    if (pipe > 1 && this.address(m, RX_ADDR + 1).slice(1).some((b, i) => b !== address[i + 1]))
      m.world.note('rf24 pipes', `${pipe} numaralı boru, ilk baytı dışında 1 numaralı borunun adresini kullanır. İkisinin yalnız ilk baytı farklı olabilir.`, `Pipe ${pipe} shares all but the first byte of its address with pipe 1. Only this first byte may be different.`);
  }
  close(m: Machine, pipe: number): void {
    if (pipe > 5) return;
    if (!pipe) this.of(m).home = undefined;
    this.change(m, EN_RXADDR, 1 << pipe, 0);
  }

  // Listening

  listen(m: Machine): number {
    const start = () => {
      const { home } = this.of(m);
      this.change(m, CONFIG, 0, PRIM_RX);
      this.set(m, STATUS, FLAGS);
      this.enable(m, true);
      if (home) this.set(m, RX_ADDR, ...home);
      else this.change(m, EN_RXADDR, 1, 0);
      return 0;
    };
    const config = this.get(m, CONFIG);
    if (config & PWR_UP) return start();
    this.set(m, CONFIG, config | PWR_UP);
    return stages(m, [5000, start]);
  }
  /** It stops listening. The first pipe is needed to hear the answers. */
  leave(m: Machine, address?: number[]): number {
    this.enable(m, false);
    return stages(m, [[280, 240, 505][this.rateOf(m)]!, () => {
      if (this.of(m).answers) this.swap(m, FLUSH_TX);
      this.change(m, CONFIG, PRIM_RX, 0);
      if (address) this.target(m, address);
      else this.set(m, RX_ADDR, ...this.address(m, TX_ADDR));
      this.change(m, EN_RXADDR, 0, 1);
      return 0;
    }]);
  }
  available = (m: Machine): number => 1 - (this.get(m, FIFO_STATUS) & 1);
  /** The pipe at which the next payload came in. */
  pipe = (m: Machine): number => (this.status(m) >> 1) & 7;
  arrived(m: Machine): number {
    const size = this.swap(m, READ_WIDTH, NOP)[1]!;
    if (size <= 32) return size;
    this.swap(m, FLUSH_RX);
    return 0;
  }
  read(m: Machine, to: unknown, t: Type, count: number): void {
    const { payload, dynamic } = this.of(m);
    const some = Math.min(count, dynamic ? 32 : payload);
    // The rest of a payload has to come out too.
    const bytes = this.swap(m, READ_PAYLOAD, ...new Array<number>(dynamic ? some : payload).fill(NOP)).slice(1, 1 + some);
    this.set(m, STATUS, RX_DR);
    bytesInto(m, to, t, bytes);
  }

  // Sending

  load(m: Machine, bytes: number[], quiet: boolean): void {
    const { dynamic, payload } = this.of(m);
    const some = bytes.slice(0, dynamic ? 32 : payload);
    if (!dynamic) while (some.length < payload) some.push(0);
    this.swap(m, quiet ? WRITE_QUIET : WRITE_PAYLOAD, ...some);
  }
  /** Microseconds until it is worth asking the radio again. The real library asks all the time, which finds nothing new. */
  private pace(m: Machine): number {
    const due = partAt(m, this.of(m).csn, Nrf24)?.due ?? 0;
    return Math.max(25, Math.min(1000, due * 1e6));
  }

  send(m: Machine, bytes: number[], quiet = false): number {
    this.set(m, STATUS, FLAGS);
    if (!this.of(m).begun) return 0;
    this.load(m, bytes, quiet);
    this.enable(m, true);
    const end = (sent: boolean): number => {
      this.enable(m, false);
      this.set(m, STATUS, FLAGS);
      if (!sent) this.swap(m, FLUSH_TX);
      this.count(m, sent);
      return Number(sent);
    };
    return until(m, this.pace(m), () => this.pace(m), () => {
      const flags = this.status(m);
      return flags & (TX_DS | MAX_RT) ? end((flags & TX_DS) > 0) : undefined;
    }, PATIENCE, () => end(false));
  }

  /** Puts a payload into the queue and goes on. Waits only while the queue is full. */
  sendFast(m: Machine, bytes: number[], quiet = false, patience = 0): number {
    const put = (): number => {
      this.load(m, bytes, quiet);
      this.enable(m, true);
      return 1;
    };
    const end = m.time + patience;
    const look = (): number | undefined => {
      const status = this.status(m);
      if (!(status & 1)) return put();
      if (!(status & MAX_RT)) return undefined;
      this.count(m, false);
      if (m.time >= end) return 0;
      this.again(m);
      return undefined;
    };
    if (!this.of(m).begun) return this.status(m);
    return look() ?? until(m, 25, () => this.pace(m), look, patience || PATIENCE);
  }
  private again(m: Machine): void {
    this.set(m, STATUS, MAX_RT);
    this.enable(m, false);
    this.enable(m, true);
  }

  /** Waits until everything in the queue is sent. */
  rest(m: Machine, patience = 0): number {
    const end = m.time + patience;
    const look = (): number | undefined => {
      const empty = this.get(m, FIFO_STATUS) & TX_EMPTY;
      const failed = this.status(m) & MAX_RT;
      if (failed) {
        this.count(m, false);
        if (m.time < end) {
          this.again(m);
          return undefined;
        }
        this.set(m, STATUS, MAX_RT);
        this.enable(m, false);
        this.swap(m, FLUSH_TX);
        return 0;
      }
      if (!empty) return undefined;
      this.count(m, true);
      this.enable(m, false);
      return 1;
    };
    if (!this.of(m).begun) return this.status(m);
    return look() ?? until(m, 25, () => this.pace(m), look, patience + PATIENCE);
  }

  answer(m: Machine, pipe: number, bytes: number[]): number {
    if (!this.of(m).answers) {
      m.world.note('rf24 answers', 'writeAckPayload, ancak radio.enableAckPayload(); yazılırsa çalışır.', 'writeAckPayload works only after radio.enableAckPayload();');
      return 0;
    }
    const full = this.status(m) & 1;
    this.swap(m, WRITE_ACK | (pipe & 7), ...bytes.slice(0, 32));
    return 1 - full;
  }

  /** What happened since the last time, which it forgets then. */
  events(m: Machine): number {
    const flags = this.status(m) & FLAGS;
    this.set(m, STATUS, flags);
    return flags;
  }

  // Help

  private count(m: Machine, sent: boolean): void {
    const s = this.of(m);
    s.fails = sent ? 0 : s.fails + 1;
    if (s.fails < FAILS || !s.works) return;
    const words = this.reason(m);
    if (words) m.world.note('rf24 lost', ...words);
  }

  /** Why nobody confirms. */
  private reason(m: Machine): [tr: string, en: string] | undefined {
    const mine = partAt(m, this.of(m).csn, Nrf24);
    if (!mine) return undefined;
    const others = mine.site.near(Nrf24).filter((o) => o !== mine);
    const start: [string, string] = ['radio.write karşı taraftan onay alamıyor: ', 'radio.write gets no confirmation: '];
    const tell = (tr: string, en: string): [string, string] => [start[0] + tr, start[1] + en];
    if (!others.length) return tell('masada elektriği olan başka bir nRF24L01 yok.', 'there is no other nRF24L01 with power on the desk.');
    const waiting = others.filter((o) => o.waits);
    if (!waiting.length) return tell('öteki telsiz dinlemiyor. Onun programında radio.startListening(); olmalı ve CE ucu bağlı olmalı.', 'the other radio does not listen. Its program needs radio.startListening(); and its CE has to be connected.');
    const problems = waiting.map((o) => difference(mine, o));
    // The one that fits best is most likely the one that is meant.
    const best = problems.reduce((a, b) => (b && (!a || b.rank > a.rank) ? b : a), problems[0]);
    return problems.includes(undefined) || !best ? undefined : tell(best.tr, best.en);
  }

  details(m: Machine): void {
    const bytes = (first: number, count: number) => Array.from({ length: count }, (_, i) => hex(this.get(m, first + i))).join(' ');
    const address = (register: number, count?: number) => long(this.address(m, register, count));
    const status = this.status(m);
    const bit = (mask: number) => Number((status & mask) > 0);
    this.print(m, [
      `SPI Frequency\t= ${this.hertz / 1e6} Mhz`,
      `STATUS\t\t= ${hex(status)} RX_DR=${bit(RX_DR)} TX_DS=${bit(TX_DS)} TX_DF=${bit(MAX_RT)} RX_PIPE=${(status >> 1) & 7} TX_FULL=${status & 1}`,
      `RX_ADDR_P0-1\t= ${address(RX_ADDR)} ${address(RX_ADDR + 1)}`,
      `RX_ADDR_P2-5\t= ${bytes(RX_ADDR + 2, 4)}`,
      `TX_ADDR\t\t= ${address(TX_ADDR)}`,
      `RX_PW_P0-6\t= ${bytes(RX_PW, 6)}`,
      `EN_AA\t\t= ${bytes(EN_AA, 1)}`,
      `EN_RXADDR\t= ${bytes(EN_RXADDR, 1)}`,
      `RF_CH\t\t= ${bytes(RF_CH, 1)}`,
      `RF_SETUP\t= ${bytes(RF_SETUP, 1)}`,
      `CONFIG\t\t= ${bytes(CONFIG, 1)}`,
      `DYNPD/FEATURE\t= ${bytes(DYNPD, 2)}`,
      `Data Rate\t= ${RATES[this.rateOf(m)]![0]}`,
      'Model\t\t= nRF24L01+',
      `CRC Length\t= ${CHECKS[this.checks(m)]}`,
      `PA Power\t= ${POWERS[(this.get(m, RF_SETUP) >> 1) & 3]}`,
      `ARC\t\t= ${this.get(m, OBSERVE_TX) & 15}`,
    ]);
  }
  pretty(m: Machine): void {
    const [setup, retries, lost, feature, open, confirms] = [RF_SETUP, SETUP_RETR, OBSERVE_TX, FEATURE, EN_RXADDR, EN_AA].map((r) => this.get(m, r)) as [number, number, number, number, number, number];
    const channel = this.get(m, RF_CH);
    const { payload, dynamic } = this.of(m);
    const on = (yes: number | boolean, name = 'Enabled') => (yes ? name : 'Disabled');
    this.print(m, [
      `SPI Frequency\t\t= ${this.hertz / 1e6} Mhz`,
      `Channel\t\t\t= ${channel} (~ ${2400 + channel} MHz)`,
      'Model\t\t\t= nRF24L01+',
      `RF Data Rate\t\t= ${RATES[this.rateOf(m)]![0]}`,
      `RF Power Amplifier\t= ${POWERS[(setup >> 1) & 3]}`,
      `RF Low Noise Amplifier\t= ${on(setup & 1)}`,
      `CRC Length\t\t= ${CHECKS[this.checks(m)]}`,
      `Address Length\t\t= ${this.width(m)} bytes`,
      ...(dynamic ? [] : [`Static Payload Length\t= ${payload} bytes`]),
      `Auto Retry Delay\t= ${((retries >> 4) + 1) * 250} microseconds`,
      `Auto Retry Attempts\t= ${retries & 15} maximum`,
      `Packets lost on\n    current channel\t= ${lost >> 4}`,
      `Retry attempts made for\n    last transmission\t= ${lost & 15}`,
      `Multicast\t\t= ${on(feature & 1, 'Allowed')}`,
      `Custom ACK Payload\t= ${on(feature & 2)}`,
      `Dynamic Payloads\t= ${on(dynamic)}`,
      `Auto Acknowledgment\t= ${confirms === 0x3f ? 'Enabled' : confirms ? `0b${confirms.toString(2).padStart(6, '0')}` : 'Disabled'}`,
      `Primary Mode\t\t= ${this.get(m, CONFIG) & PRIM_RX ? 'R' : 'T'}X`,
      `TX address\t\t= ${long(this.address(m, TX_ADDR))}`,
      ...Array.from({ length: 6 }, (_, pipe) => `pipe ${pipe} (${(open >> pipe) & 1 ? ' open ' : 'closed'}) bound\t= ${pipe < 2 ? long(this.address(m, RX_ADDR + pipe)) : hex(this.get(m, RX_ADDR + pipe))}`),
    ]);
  }
  private print(m: Machine, lines: string[]): void {
    // An AVR has no place for the text of printf until it is told one.
    if (m.world.chip.family === 'avr' && !printers.has(m)) return m.world.note('rf24 printf', 'printDetails bir şey yazmıyor: programın başına #include "printf.h", setup içine de printf_begin(); ekle.', 'printDetails writes nothing: add #include "printf.h" at the top and printf_begin(); in setup.');
    say(m, lines.map((line) => `${line.replace(/\n/g, '\r\n')}\r\n`).join(''));
  }
}

/** Programs that have called printf_begin. */
const printers = new WeakSet<Machine>();

/** An address as one number: the highest byte is written first. */
const long = (address: number[]): string => `0x${[...address].reverse().map((b) => b.toString(16).padStart(2, '0')).join('')}`;
/** An address as a program writes it. */
const named = (address: number[]): string => (address.every((b) => b > 32 && b < 127) ? `"${String.fromCharCode(...address)}"` : long(address).toUpperCase().replace('0X', '0x'));

/** What keeps a radio that listens from hearing another one. `rank`: how much fits. Undefined: everything fits. */
function difference(from: Nrf24, to: Nrf24): { rank: number; tr: string; en: string } | undefined {
  const [a, b]: [Settings, Settings] = [from.settings, to.settings];
  const speed = (rate: number) => (rate === 2e6 ? 'RF24_2MBPS' : rate === 1e6 ? 'RF24_1MBPS' : 'RF24_250KBPS');
  if (a.channel !== b.channel) return { rank: 0, tr: `bu telsiz ${a.channel}. kanalda gönderiyor, öteki ${b.channel}. kanalda dinliyor. İki programda da aynı radio.setChannel olmalı.`, en: `this radio sends on channel ${a.channel}, the other one listens on channel ${b.channel}. Both programs need the same radio.setChannel.` };
  if (a.rate !== b.rate) return { rank: 1, tr: `bu telsizin hızı ${speed(a.rate)}, ötekininki ${speed(b.rate)}. İki programda da aynı radio.setDataRate olmalı.`, en: `the speed of this radio is ${speed(a.rate)}, that of the other one ${speed(b.rate)}. Both programs need the same radio.setDataRate.` };
  if (a.width !== b.width) return { rank: 2, tr: `adreslerin uzunluğu farklı: burada ${a.width}, ötekinde ${b.width} bayt.`, en: `the addresses have different lengths: ${a.width} bytes here, ${b.width} bytes there.` };
  const { target } = from;
  const pipe = to.pipeOf(target);
  if (pipe < 0) {
    // After switching on, two pipes are open at addresses that nobody chose.
    const open = [0, 1, 2, 3, 4, 5].map((p) => to.addressOf(p)).filter((address) => to.pipeOf(address) >= 0 && !address.every((b) => b === 0xe7) && !address.every((b) => b === 0xc2)).map(named);
    return { rank: 3, tr: `bu telsiz ${named(target)} adresine gönderiyor, öteki ${open.length ? `${open.join(', ')} adresinde` : 'hiçbir adreste'} dinliyor. openWritingPipe ile openReadingPipe aynı adresi almalı.`, en: `this radio sends to the address ${named(target)}, the other one listens at ${open.length ? open.join(', ') : 'no address'}. openWritingPipe and openReadingPipe need the same address.` };
  }
  if (a.crc !== b.crc || a.enhanced !== b.enhanced) return { rank: 4, tr: 'iki programda setAutoAck ya da setCRCLength farklı.', en: 'setAutoAck or setCRCLength is different in the two programs.' };
  const [sent, expected] = [from.expects(0), to.expects(pipe)];
  if (sent === undefined ? expected !== undefined : expected === undefined) return { rank: 5, tr: 'yalnız bir programda enableDynamicPayloads ya da enableAckPayload var. İkisinde de olmalı.', en: 'only one of the programs has enableDynamicPayloads or enableAckPayload. Both need it.' };
  if (sent !== expected) return { rank: 5, tr: `bu telsiz ${sent} bayt gönderiyor, öteki ${expected} bayt bekliyor. İki programda da aynı radio.setPayloadSize olmalı.`, en: `this radio sends ${sent} bytes, the other one expects ${expected} bytes. Both programs need the same radio.setPayloadSize.` };
  if (!to.confirms(pipe)) return { rank: 6, tr: 'öteki programda setAutoAck(false) var, bu yüzden onay göndermiyor.', en: 'the other program has setAutoAck(false), so it confirms nothing.' };
  if (to.full) return { rank: 7, tr: 'öteki telsizde yer kalmadı: orada bekleyen 3 paket var. Onun programı radio.available() ile bakıp radio.read ile okumalı.', en: 'the other radio is full: 3 payloads wait there. Its program has to look with radio.available() and read them with radio.read.' };
  return undefined;
}

/** A number as an address: its lowest byte goes first. */
const bytesFrom = (address: number, width: number): number[] => Array.from({ length: width }, (_, i) => Math.floor(address / 256 ** i) % 256);
type Bus = { at: unknown[]; i: number };
const put = (r: Ref, v: number): void => void (r.at[r.i] = v);

const methods: NonNullable<Library['classes']>[string]['methods'] = {
  'bool begin()': (m: Machine, r: Radio) => r.begin(m),
  'bool begin(uint16_t cePin, uint16_t csnPin)': (m: Machine, r: Radio, ce: number, csn: number) => r.begin(m, ce, csn),
  'bool begin(SPIClass* bus)': (m: Machine, r: Radio, bus: Bus) => r.begin(m, undefined, undefined, bus.at[bus.i] as Spi),
  'bool begin(SPIClass* bus, uint16_t cePin, uint16_t csnPin)': (m: Machine, r: Radio, bus: Bus, ce: number, csn: number) => r.begin(m, ce, csn, bus.at[bus.i] as Spi),
  'bool isChipConnected()': (m: Machine, r: Radio) => r.connected(m),
  'void startListening()': (m: Machine, r: Radio) => r.listen(m),
  'void stopListening()': (m: Machine, r: Radio) => r.leave(m),
  'void stopListening(uint64_t address)': (m: Machine, r: Radio, address: number) => r.leave(m, bytesFrom(address, r.width(m))),
  'void stopListening(const uint8_t* address)': (m: Machine, r: Radio, address: Ref) => r.leave(m, listed(address, r.width(m))),
  'bool available()': (m: Machine, r: Radio) => r.available(m),
  'bool available(uint8_t* pipe)': (m: Machine, r: Radio, pipe: Ref) => {
    const some = r.available(m);
    if (some) put(pipe, r.pipe(m));
    return some;
  },
  'void read(any data, uint8_t length)': (m: Machine, r: Radio, data: unknown, t: Type, count: number) => r.read(m, data, t, count),
  'bool write(any data, uint8_t length)': (m: Machine, r: Radio, data: unknown, t: Type, count: number) => r.send(m, bytesOf(m, data, t, count)),
  'bool write(any data, uint8_t length, bool multicast)': (m: Machine, r: Radio, data: unknown, t: Type, count: number, quiet: number) => r.send(m, bytesOf(m, data, t, count), quiet > 0),
  'bool writeFast(any data, uint8_t length)': (m: Machine, r: Radio, data: unknown, t: Type, count: number) => r.sendFast(m, bytesOf(m, data, t, count)),
  'bool writeFast(any data, uint8_t length, bool multicast)': (m: Machine, r: Radio, data: unknown, t: Type, count: number, quiet: number) => r.sendFast(m, bytesOf(m, data, t, count), quiet > 0),
  'bool writeBlocking(any data, uint8_t length, uint32_t timeout)': (m: Machine, r: Radio, data: unknown, t: Type, count: number, ms: number) => r.sendFast(m, bytesOf(m, data, t, count), false, ms * 1000),
  'bool startFastWrite(any data, uint8_t length, bool multicast, bool startTx = true)': (m: Machine, r: Radio, data: unknown, t: Type, count: number, quiet: number, start: number) => {
    r.load(m, bytesOf(m, data, t, count), quiet > 0);
    if (start) r.enable(m, true);
    return 1 - (r.status(m) & 1);
  },
  'bool startWrite(any data, uint8_t length, bool multicast)': (m: Machine, r: Radio, data: unknown, t: Type, count: number, quiet: number) => {
    r.load(m, bytesOf(m, data, t, count), quiet > 0);
    r.enable(m, true);
    // CE has to stay 1 for 10 microseconds.
    return stages(m, [10, () => (r.enable(m, false), 1 - (r.status(m) & 1))]);
  },
  'bool txStandBy()': (m: Machine, r: Radio) => r.rest(m),
  'bool txStandBy(uint32_t timeout, bool startTx = false)': (m: Machine, r: Radio, ms: number, start: number) => {
    if (start) r.enable(m, true);
    return r.rest(m, ms * 1000);
  },
  'bool writeAckPayload(uint8_t pipe, any data, uint8_t length)': (m: Machine, r: Radio, pipe: number, data: unknown, t: Type, count: number) => r.answer(m, pipe, bytesOf(m, data, t, count)),
  // The old name of available().
  'bool isAckPayloadAvailable()': (m: Machine, r: Radio) => r.available(m),
  'void enableAckPayload()': (m: Machine, r: Radio) => r.answers(m, true),
  'void disableAckPayload()': (m: Machine, r: Radio) => r.answers(m, false),
  'void enableDynamicPayloads()': (m: Machine, r: Radio) => r.dynamic(m, true),
  'void disableDynamicPayloads()': (m: Machine, r: Radio) => r.dynamic(m, false),
  'void enableDynamicAck()': (m: Machine, r: Radio) => r.change(m, FEATURE, 0, 1),
  'uint8_t getDynamicPayloadSize()': (m: Machine, r: Radio) => r.arrived(m),
  'void openWritingPipe(uint64_t address)': (m: Machine, r: Radio, address: number) => r.target(m, bytesFrom(address, r.width(m))),
  'void openWritingPipe(const uint8_t* address)': (m: Machine, r: Radio, address: Ref) => r.target(m, listed(address, r.width(m))),
  'void openReadingPipe(uint8_t number, uint64_t address)': (m: Machine, r: Radio, pipe: number, address: number) => r.open(m, pipe, bytesFrom(address, r.width(m))),
  'void openReadingPipe(uint8_t number, const uint8_t* address)': (m: Machine, r: Radio, pipe: number, address: Ref) => r.open(m, pipe, listed(address, r.width(m))),
  'void closeReadingPipe(uint8_t number)': (m: Machine, r: Radio, pipe: number) => r.close(m, pipe),
  'void setAddressWidth(uint8_t width)': (m: Machine, r: Radio, width: number) => r.set(m, SETUP_AW, Math.max(1, Math.min(3, width - 2))),
  'void setRetries(uint8_t delay, uint8_t count)': (m: Machine, r: Radio, delay: number, count: number) => r.retries(m, delay, count),
  'void setChannel(uint8_t channel)': (m: Machine, r: Radio, channel: number) => r.channel(m, channel),
  'uint8_t getChannel()': (m: Machine, r: Radio) => r.get(m, RF_CH),
  'void setPayloadSize(uint8_t size)': (m: Machine, r: Radio, size: number) => r.size(m, size),
  'uint8_t getPayloadSize()': (m: Machine, r: Radio) => (takes(m, 0.2), r.of(m).payload),
  'void setAutoAck(bool enable)': (m: Machine, r: Radio, on: number) => r.confirm(m, on > 0),
  'void setAutoAck(uint8_t pipe, bool enable)': (m: Machine, r: Radio, pipe: number, on: number) => r.confirm(m, on > 0, pipe),
  'void setPALevel(uint8_t level, bool lnaEnable = true)': (m: Machine, r: Radio, level: number, lna: number) => r.change(m, RF_SETUP, 7, (Math.min(3, level) << 1) | Number(lna > 0)),
  'uint8_t getPALevel()': (m: Machine, r: Radio) => (r.get(m, RF_SETUP) >> 1) & 3,
  'uint8_t getARC()': (m: Machine, r: Radio) => r.get(m, OBSERVE_TX) & 15,
  'bool setDataRate(rf24_datarate_e speed)': (m: Machine, r: Radio, rate: number) => r.rate(m, rate),
  'rf24_datarate_e getDataRate()': (m: Machine, r: Radio) => r.rateOf(m),
  'void setCRCLength(rf24_crclength_e length)': (m: Machine, r: Radio, length: number) => r.change(m, CONFIG, EN_CRC | CRCO, [0, EN_CRC, EN_CRC | CRCO][length] ?? 0),
  'rf24_crclength_e getCRCLength()': (m: Machine, r: Radio) => r.checks(m),
  'void disableCRC()': (m: Machine, r: Radio) => r.change(m, CONFIG, EN_CRC, 0),
  // 1 in the register means that the event does not reach the pin.
  'void maskIRQ(bool txOk, bool txFail, bool rxReady)': (m: Machine, r: Radio, sent: number, failed: number, ready: number) => r.change(m, CONFIG, FLAGS, (ready ? RX_DR : 0) | (sent ? TX_DS : 0) | (failed ? MAX_RT : 0)),
  'void whatHappened(bool& txOk, bool& txFail, bool& rxReady)': (m: Machine, r: Radio, sent: Ref, failed: Ref, ready: Ref) => {
    const flags = r.events(m);
    for (const [to, bit] of [[sent, TX_DS], [failed, MAX_RT], [ready, RX_DR]] as const) put(to, Number((flags & bit) > 0));
  },
  'uint8_t clearStatusFlags(uint8_t flags = 112)': (m: Machine, r: Radio, flags: number) => (r.swap(m, 0x20 | STATUS, flags & FLAGS)[0]!),
  // The other way round than maskIRQ: these events reach the pin.
  'void setStatusFlags(uint8_t flags = 0)': (m: Machine, r: Radio, flags: number) => r.change(m, CONFIG, FLAGS, ~flags & FLAGS),
  'uint8_t getStatusFlags()': (m: Machine, r: Radio) => r.status(m),
  'uint8_t update()': (m: Machine, r: Radio) => r.status(m),
  'uint8_t flush_tx()': (m: Machine, r: Radio) => r.swap(m, FLUSH_TX)[0]!,
  'uint8_t flush_rx()': (m: Machine, r: Radio) => r.swap(m, FLUSH_RX)[0]!,
  'void reUseTX()': (m: Machine, r: Radio) => {
    r.set(m, STATUS, MAX_RT);
    r.swap(m, REUSE);
    r.enable(m, false);
    r.enable(m, true);
  },
  'bool rxFifoFull()': (m: Machine, r: Radio) => (r.get(m, FIFO_STATUS) >> 1) & 1,
  'rf24_fifo_state_e isFifo(bool about_tx)': (m: Machine, r: Radio, sends: number) => {
    const bits = (r.get(m, FIFO_STATUS) >> (sends ? 4 : 0)) & 3;
    return bits;
  },
  'bool isFifo(bool about_tx, bool check_empty)': (m: Machine, r: Radio, sends: number, empty: number) => (r.get(m, FIFO_STATUS) >> ((sends ? 4 : 0) + (empty ? 0 : 1))) & 1,
  'bool testCarrier()': (m: Machine, r: Radio) => r.get(m, RPD) & 1,
  'bool testRPD()': (m: Machine, r: Radio) => r.get(m, RPD) & 1,
  'void startConstCarrier(rf24_pa_dbm_e level, uint8_t channel)': (m: Machine, r: Radio, level: number, channel: number) => {
    r.change(m, CONFIG, PRIM_RX, PWR_UP);
    r.change(m, RF_SETUP, 6, 0x90 | (Math.min(3, level) << 1));
    r.channel(m, channel);
    r.enable(m, true);
  },
  'void stopConstCarrier()': (m: Machine, r: Radio) => {
    r.change(m, RF_SETUP, 0x90, 0);
    return r.power(m, false);
  },
  'void powerDown()': (m: Machine, r: Radio) => r.power(m, false),
  'void powerUp()': (m: Machine, r: Radio) => r.power(m, true),
  'bool isPVariant()': (m: Machine, r: Radio) => (takes(m, 0.2), Number(r.of(m).begun)),
  'bool isValid()': (m: Machine, r: Radio) => Number(m.world.chip.pins.has(r.of(m).ce) && m.world.chip.pins.has(r.of(m).csn)),
  'void printDetails()': (m: Machine, r: Radio) => r.details(m),
  'void printPrettyDetails()': (m: Machine, r: Radio) => r.pretty(m),
};

export const RF24: Library = {
  classes: {
    RF24: {
      make: {
        '(uint16_t cePin, uint16_t csnPin, uint32_t spiSpeed = 10000000)': (_m: Machine, ce: number, csn: number, hertz: number) => new Radio(ce, csn, hertz),
        '(uint32_t spiSpeed = 10000000)': (_m: Machine, hertz: number) => new Radio(-1, -1, hertz),
      },
      methods,
    },
  },
  code: `enum rf24_pa_dbm_e { RF24_PA_MIN = 0, RF24_PA_LOW = 1, RF24_PA_HIGH = 2, RF24_PA_MAX = 3, RF24_PA_ERROR = 4 };
enum rf24_datarate_e { RF24_1MBPS = 0, RF24_2MBPS = 1, RF24_250KBPS = 2 };
enum rf24_crclength_e { RF24_CRC_DISABLED = 0, RF24_CRC_8 = 1, RF24_CRC_16 = 2 };
enum rf24_fifo_state_e { RF24_FIFO_OCCUPIED = 0, RF24_FIFO_EMPTY = 1, RF24_FIFO_FULL = 2, RF24_FIFO_INVALID = 3 };
enum rf24_irq_flags_e { RF24_IRQ_NONE = 0, RF24_TX_DF = 16, RF24_TX_DS = 32, RF24_RX_DR = 64, RF24_IRQ_ALL = 112 };`,
  needs: ['SPI.h'],
};

/** Names from the data sheet, for programs that talk to the registers themselves. Bits are given by their place. */
export const NRF24L01: Library = {
  constants: {
    NRF_CONFIG: CONFIG, EN_AA, EN_RXADDR, SETUP_AW, SETUP_RETR, RF_CH, RF_SETUP, NRF_STATUS: STATUS, OBSERVE_TX, CD: RPD, RPD, TX_ADDR, FIFO_STATUS, DYNPD, FEATURE,
    ...Object.fromEntries([0, 1, 2, 3, 4, 5].flatMap((p) => [[`RX_ADDR_P${p}`, RX_ADDR + p], [`RX_PW_P${p}`, RX_PW + p], [`ENAA_P${p}`, p], [`ERX_P${p}`, p], [`DPL_P${p}`, p]])),
    MASK_RX_DR: 6, MASK_TX_DS: 5, MASK_MAX_RT: 4, EN_CRC: 3, CRCO: 2, PWR_UP: 1, PRIM_RX: 0, AW: 0, ARD: 4, ARC: 0, CONT_WAVE: 7, RF_DR_LOW: 5, PLL_LOCK: 4, RF_DR_HIGH: 3, RF_PWR_HIGH: 2, RF_PWR_LOW: 1, RF_PWR: 6, LNA_HCURR: 0,
    RX_DR: 6, TX_DS: 5, MAX_RT: 4, RX_P_NO: 1, TX_FULL: 0, PLOS_CNT: 4, ARC_CNT: 0, TX_REUSE: 6, FIFO_FULL: 5, TX_EMPTY: 4, RX_FULL: 1, RX_EMPTY: 0, EN_DPL: 2, EN_ACK_PAY: 1, EN_DYN_ACK: 0,
    R_REGISTER: 0, W_REGISTER: 0x20, REGISTER_MASK: 0x1f, ACTIVATE: 0x50, R_RX_PL_WID: READ_WIDTH, R_RX_PAYLOAD: READ_PAYLOAD, W_TX_PAYLOAD: WRITE_PAYLOAD, W_ACK_PAYLOAD: WRITE_ACK, W_TX_PAYLOAD_NO_ACK: WRITE_QUIET, FLUSH_TX, FLUSH_RX, REUSE_TX_PL: REUSE, RF24_NOP: NOP, NOP,
  },
};

export const PRINTF: Library = { functions: { 'void printf_begin()': (m: Machine) => void printers.add(m) } };

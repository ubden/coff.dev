import { Device, type Port } from './device.ts';
import { Exchange } from './radio-select.ts';

const CONFIG = 0x00;
const EN_AA = 0x01;
const EN_RXADDR = 0x02;
const SETUP_AW = 0x03;
const SETUP_RETR = 0x04;
const RF_CH = 0x05;
const RF_SETUP = 0x06;
const STATUS = 0x07;
const OBSERVE_TX = 0x08;
const RPD = 0x09;
const RX_ADDR_P0 = 0x0a;
const TX_ADDR = 0x10;
const RX_PW_P0 = 0x11;
const FIFO_STATUS = 0x17;
const DYNPD = 0x1c;
const FEATURE = 0x1d;

const PRIM_RX = 1;
const PWR_UP = 2;
const CRCO = 4;
const EN_CRC = 8;

const RX_DR = 0x40;
const TX_DS = 0x20;
const MAX_RT = 0x10;
const FLAGS = RX_DR | TX_DS | MAX_RT;

const EN_DPL = 4;
const EN_ACK_PAY = 2;
const EN_DYN_ACK = 1;

/** Registers with one byte as they are after switching on, by their address. */
const FRESH: Record<number, number> = { [CONFIG]: 0x08, [EN_AA]: 0x3f, [EN_RXADDR]: 0x03, [SETUP_AW]: 0x03, [SETUP_RETR]: 0x03, [RF_CH]: 0x02, [RF_SETUP]: 0x0e, 0x0c: 0xc3, 0x0d: 0xc4, 0x0e: 0xc5, 0x0f: 0xc6 };
/** Bits that stay 0 whatever a program writes. */
const KEPT: Record<number, number> = { [CONFIG]: 0x7f, [EN_AA]: 0x3f, [EN_RXADDR]: 0x3f, [SETUP_AW]: 0x03, [RF_CH]: 0x7f, [DYNPD]: 0x3f, [FEATURE]: 0x07 };

/** Seconds from a standby mode until it sends or listens: Tstby2a. */
const SETTLE = 130e-6;
/** Seconds that the crystal needs after the bit PWR_UP: Tpd2stby with a usual crystal (Ls below 30 mH). */
const WAKE = 1.5e-3;
/** CE has to be 1 for this long to start a transmission: Thce. */
const PULSE = 10e-6;
/** Seconds from the last bit to the interrupt: TIRQ, at 1 and at 2 Mbit/s. */
const TELL = { slow: 8.2e-6, fast: 6e-6 };
/** Payloads that fit into each of its two queues. */
const ROOM = 3;
/** A module gives 3.3 V at its outputs. */
const VOLTS = 3.3;

/** Amperes while it listens, by data rate, and while it sends, by the two bits for the power. */
const LISTENS: Record<number, number> = { 250e3: 0.0126, 1e6: 0.0131, 2e6: 0.0135 };
const SENDS = [0.007, 0.0075, 0.009, 0.0113];
const STANDBY = 26e-6;
const ASLEEP = 0.9e-6;

/** What waits to be sent. The object itself stands for the number that the chip gives each new packet. */
interface Load {
  bytes: number[];
  /** Nobody has to answer. */
  quiet: boolean;
  /** For answers: the pipe of the radio they are for. */
  pipe?: number;
}

/** A payload as it goes through the air. */
interface Packet {
  load: Load;
  from: number;
  to: number;
  settings: Settings;
  /** Its length goes with it. */
  dynamic: boolean;
}

/** One payload on its way, with all its repetitions. */
interface Flight {
  load: Load;
  /** Moment of the first bit of this attempt, and of the last one. */
  from: number;
  to: number;
  tries: number;
  /** Moment at which CE asked for it. */
  asked: number;
  /** Set as soon as it is clear how this attempt ends. */
  end?: { at: number; done: boolean; answer?: number[] | undefined } | undefined;
}

/** Settings in which two radios have to agree. */
export interface Settings {
  channel: number;
  /** Bits in a second. */
  rate: 250000 | 1000000 | 2000000;
  /** Bytes of an address. */
  width: number;
  /** Bytes of the checksum. */
  crc: number;
  /** The packets have the form that allows answers. */
  enhanced: boolean;
}

/** What a receiver says to a packet. */
interface Heard {
  /** It answers, so many seconds after the packet. */
  answers: boolean;
  answer?: number[] | undefined;
}

/** The nRF24L01+: sends up to 32 bytes to every radio with the same settings that listens at the address. */
export class Nrf24 extends Device {
  private readonly bytes = new Uint8Array(32);
  private readonly long = new Map<number, number[]>();
  private flags = 0;
  private ce = false;
  private tx: Load[] = [];
  private rx: { pipe: number; bytes: number[] }[] = [];
  /** Payloads that arrive a little later than the packet ended. */
  private coming = 0;
  private later: { at: number; run: () => void }[] = [];
  private reuse = false;
  private lastSent: Load | undefined;
  private flight: Flight | undefined;
  /** After the last failed attempt CE has to go up again. */
  private stuck = false;
  /** Moments: the crystal runs, CE went up, a payload came in, the last packet was over. */
  private awakeAt = Infinity;
  private raisedAt = 0;
  private filledAt = 0;
  private freeAt = 0;
  private lost = 0;
  private repeats = 0;
  /** When it listened, the newest last. */
  private spans: { from: number; to: number; channel: number }[] = [];
  /** When it was busy with a packet and its answer. */
  private taken: { from: number; to: number }[] = [];
  /** When it sent, the newest last. */
  private aired: { from: number; to: number; channel: number }[] = [];
  private lastHeard: Load | undefined;
  /** For each pipe the payload that went out with the last answer. */
  private held = new Map<number, Load>();
  private carrier = 0;
  /** The command that is being sent, and how many bytes came after it. */
  private command: number | undefined;
  private place = 0;
  private buffer: number[] = [];
  /** Time never goes back for the chip, though the program that talks may be a little ahead of the circuit. */
  private clock = 0;
  private irq: boolean | undefined;
  private lines: Port[] | undefined;
  private readonly exchange = new Exchange();

  /** Asked for with every byte, so it is looked up only once. */
  override get ports(): Port[] {
    return (this.lines ??= super.ports);
  }

  override start(): void {
    this.exchange.reset();
    this.bytes.fill(0);
    for (const [at, v] of Object.entries(FRESH)) this.bytes[Number(at)] = v;
    this.long.clear();
    this.long.set(RX_ADDR_P0, new Array<number>(5).fill(0xe7)).set(RX_ADDR_P0 + 1, new Array<number>(5).fill(0xc2)).set(TX_ADDR, new Array<number>(5).fill(0xe7));
    this.flags = this.coming = this.carrier = this.lost = this.repeats = this.place = 0;
    this.ce = this.reuse = this.stuck = false;
    this.flight = this.lastSent = this.lastHeard = this.command = this.irq = undefined;
    this.awakeAt = Infinity;
    [this.tx, this.rx, this.later, this.spans, this.taken, this.aired, this.buffer] = [[], [], [], [], [], [], []];
    this.held.clear();
  }

  /** CE may hang on a supply instead of a pin. */
  override feel(): void {
    this.enable(this.high('enable', false));
    this.tellPin();
  }

  override act(): void {
    this.settle();
    this.tellPin();
    const { rate } = this.settings;
    const powered = this.config & PWR_UP;
    this.site.load(!powered ? ASLEEP : this.listens ? LISTENS[rate]! : this.flight ? SENDS[(this.bytes[RF_SETUP]! >> 1) & 3]! : STANDBY);
  }

  override edge(pin: string, high: boolean): void {
    if (pin === this.job('enable')) this.enable(high);
    else if (pin === this.ports[0]?.select && this.exchange.turns(this.site, pin, high)) {
      this.settle();
      if (high) this.finish();
      else [this.command, this.place, this.buffer] = [undefined, 0, []];
    }
    this.tellPin();
  }

  override swap(byte: number): number {
    if (this.command === undefined) {
      this.settle();
      this.command = byte;
      this.place = 0;
      this.buffer = [];
      return this.status;
    }
    const at = this.place++;
    const register = this.command & 0x1f;
    if (this.command < 0x20) return this.read(register, at);
    if (this.command < 0x40) this.write(register, at, byte);
    else if (this.command === 0x61) return this.rx[0]?.bytes[at] ?? 0;
    else if (this.command === 0x60) return at ? 0 : (this.rx[0]?.bytes.length ?? 0);
    else if (this.buffer.length < 32) this.buffer.push(byte);
    return 0;
  }

  /** The end of an exchange: now it does what the command says. */
  private finish(): void {
    const { command, buffer, place } = this;
    this.command = undefined;
    if (command === undefined) return;
    if (command === 0x61) {
      if (place) this.rx.shift();
    } else if (command === 0xa0 || command === 0xb0 || (command & 0xf8) === 0xa8) {
      if (!buffer.length) return;
      this.reuse = false;
      if (this.tx.length >= ROOM) return;
      const quiet = command === 0xb0 && (this.bytes[FEATURE]! & EN_DYN_ACK) > 0;
      this.tx.push({ bytes: buffer, quiet, ...((command & 0xf8) === 0xa8 && { pipe: command & 7 }) });
      this.filledAt = this.clock;
    } else if (command === 0xe1) {
      this.tx = [];
      this.held.clear();
      this.reuse = this.stuck = false;
      this.flight = undefined;
    } else if (command === 0xe2) this.rx = [];
    else if (command === 0xe3 && (this.tx.length || this.lastSent)) {
      this.reuse = true;
      if (!this.tx.length) this.tx.push(this.lastSent!);
      this.filledAt = this.clock;
    }
    this.settle();
  }

  private get config(): number {
    return this.bytes[CONFIG]!;
  }
  private get status(): number {
    return this.flags | ((this.rx[0]?.pipe ?? 7) << 1) | Number(this.tx.length >= ROOM);
  }

  private read(register: number, at: number): number {
    const address = this.long.get(register);
    if (address) return address[at] ?? 0;
    if (register === STATUS) return this.status;
    if (register === OBSERVE_TX) return (this.lost << 4) | this.repeats;
    if (register === RPD) return this.carrier || Number(this.listens && this.senses(this.clock));
    if (register === FIFO_STATUS) return (this.reuse ? 0x40 : 0) | (this.tx.length >= ROOM ? 0x20 : 0) | (this.tx.length ? 0 : 0x10) | (this.rx.length >= ROOM ? 2 : 0) | (this.rx.length ? 0 : 1);
    return this.bytes[register]!;
  }

  private write(register: number, at: number, byte: number): void {
    const address = this.long.get(register);
    if (address) {
      if (at < 5) address[at] = byte;
      return;
    }
    if (at || register === OBSERVE_TX || register === RPD || register === FIFO_STATUS) return;
    if (register === STATUS) {
      this.flags &= ~(byte & FLAGS);
      return;
    }
    const before = this.bytes[register]!;
    this.bytes[register] = byte & (KEPT[register] ?? 0xff);
    if (register === RF_CH) this.lost = 0;
    if (register === CONFIG) {
      // Without the crystal nothing works, and it takes a while to start.
      if (byte & PWR_UP && !(before & PWR_UP)) this.awakeAt = this.clock + WAKE;
      if (!(byte & PWR_UP)) {
        this.awakeAt = Infinity;
        this.flight = undefined;
      }
      if ((byte ^ before) & PRIM_RX) {
        this.flight = undefined;
        this.raisedAt = this.clock;
      }
    }
    this.look(register === RF_CH && byte !== before);
  }

  // What the radio does by itself

  private get listens(): boolean {
    return this.spans.at(-1)?.to === Infinity;
  }

  /** It starts or stops to listen. `anew`: the channel is another one. */
  private look(anew = false): void {
    const wants = this.ce && (this.config & (PWR_UP | PRIM_RX)) === (PWR_UP | PRIM_RX);
    const now = this.clock;
    if (this.listens && (!wants || anew)) {
      const span = this.spans.at(-1)!;
      span.to = now;
      if (span.from < now && this.senses(now)) this.carrier = 1;
    }
    if (!wants || this.listens) return;
    this.carrier = 0;
    this.spans = [...this.spans.slice(-7), { from: Math.max(now, this.awakeAt) + SETTLE, to: Infinity, channel: this.bytes[RF_CH]! }];
  }

  private enable(high: boolean): void {
    this.settle();
    if (high === this.ce) return;
    this.ce = high;
    if (high) {
      this.raisedAt = this.clock;
      if (!(this.flags & MAX_RT)) this.stuck = false;
    } else if (this.flight && !this.flight.tries && this.flight.asked === this.raisedAt && this.clock - this.raisedAt < PULSE * 0.99) this.flight = undefined;
    this.look();
    this.settle();
  }

  /** Works through everything that has happened up to now. */
  private settle(): void {
    const now = (this.clock = Math.max(this.clock, this.site.now()));
    for (;;) {
      this.launch();
      const at = this.later.reduce((first, l) => Math.min(first, l.at), Infinity);
      const f = this.flight;
      const next = !f ? Infinity : f.end ? f.end.at : f.to;
      if (Math.min(at, next) > now) return;
      if (at <= next) {
        const event = this.later.find((l) => l.at === at)!;
        this.later = this.later.filter((l) => l !== event);
        event.run();
      } else if (!f!.end) f!.end = this.fly(f!);
      else this.land(f!, f!.end);
    }
  }

  /** Seconds until something happens by itself, Infinity when nothing is on its way. */
  get due(): number {
    this.settle();
    const f = this.flight;
    return Math.min(f ? (f.end?.at ?? f.to) : Infinity, ...this.later.map((l) => l.at)) - this.clock;
  }

  private get tells(): number {
    return this.settings.rate === 2e6 ? TELL.fast : TELL.slow;
  }

  /** Takes the next payload if it may send. */
  private launch(): void {
    if (this.flight || this.stuck || !this.ce || !this.tx.length || this.flags & MAX_RT || (this.config & (PWR_UP | PRIM_RX)) !== PWR_UP) return;
    const asked = Math.max(this.raisedAt, this.filledAt, this.freeAt, this.awakeAt);
    if (asked > this.clock) return;
    this.repeats = 0;
    const from = asked + SETTLE;
    const load = this.tx[0]!;
    this.flight = { load, from, to: from + this.airTime(load.bytes.length), tries: 0, asked: this.raisedAt };
  }

  /** The packet is over: who has heard it, and does an answer come back in time? */
  private fly(f: Flight): NonNullable<Flight['end']> {
    const { settings, bytes } = this;
    this.aired = [...this.aired.slice(-7), { from: f.from, to: f.to, channel: settings.channel }];
    const wants = !f.load.quiet && (bytes[EN_AA]! & 1) > 0;
    const packet: Packet = { load: f.load, from: f.from, to: f.to, settings, dynamic: this.dynamic(0) };
    const heard = this.site.near(Nrf24).flatMap((other) => (other === this ? [] : (other.gets(packet, this.long.get(TX_ADDR)!.slice(0, settings.width), wants) ?? [])));
    if (!wants) return { at: f.to + this.tells, done: true };
    const wait = 250e-6 * ((bytes[SETUP_RETR]! >> 4) + 1);
    const home = (bytes[EN_RXADDR]! & 1) > 0 && this.pipeOf(this.long.get(TX_ADDR)!) === 0;
    // An answer with a payload can only be read when its length may vary.
    const back = heard.find((h) => h.answers && (!h.answer || (this.dynamic(0) && (bytes[FEATURE]! & EN_ACK_PAY) > 0)));
    const took = SETTLE + this.airTime(back?.answer?.length ?? 0);
    if (!home || !back || took > wait + 1e-9) return { at: f.to + wait, done: false };
    return { at: f.to + took + this.tells, done: true, answer: back.answer };
  }

  private land(f: Flight, end: NonNullable<Flight['end']>): void {
    if (!end.done && f.tries < (this.bytes[SETUP_RETR]! & 15)) {
      this.repeats = ++f.tries;
      const from = end.at;
      Object.assign(f, { from, to: from + this.airTime(f.load.bytes.length), end: undefined });
      return;
    }
    this.flight = undefined;
    // Without an answer to wait for, the next packet follows at once.
    this.freeAt = f.load.quiet || !(this.bytes[EN_AA]! & 1) ? f.to - SETTLE : end.at;
    if (!end.done) {
      this.flags |= MAX_RT;
      this.lost = Math.min(15, this.lost + 1);
      this.stuck = true;
      return;
    }
    this.lastSent = f.load;
    if (!this.reuse) this.tx.shift();
    this.flags |= TX_DS;
    if (end.answer && this.rx.length < ROOM) {
      this.rx.push({ pipe: 0, bytes: [...end.answer] });
      this.flags |= RX_DR;
    }
  }

  /** Another radio has sent something. Undefined: this one did not hear it. */
  private gets(p: Packet, address: readonly number[], wants: boolean): Heard | undefined {
    const mine = this.settings;
    const { from, to } = p;
    if (!this.spans.some((s) => s.channel === p.settings.channel && s.from <= from + 1e-9 && s.to >= to)) return undefined;
    if (mine.rate !== p.settings.rate || mine.width !== p.settings.width || mine.crc !== p.settings.crc || mine.enhanced !== p.settings.enhanced) return undefined;
    const pipe = this.pipeOf(address);
    if (pipe < 0 || this.taken.some((t) => t.from < to && from < t.to)) return undefined;
    const dynamic = this.dynamic(pipe);
    if (dynamic ? !p.dynamic : p.load.bytes.length !== this.bytes[RX_PW_P0 + pipe]) return undefined;
    if (this.rx.length + this.coming >= ROOM) return undefined;
    const again = this.lastHeard === p.load;
    const known = this.held.get(pipe);
    if (!again) {
      this.held.delete(pipe);
      this.lastHeard = p.load;
      this.coming++;
      this.later.push({
        at: to + this.tells,
        run: () => {
          this.coming--;
          this.rx.push({ pipe, bytes: [...p.load.bytes] });
          this.flags |= RX_DR;
          this.carrier = 1;
          // A new packet shows that the last answer has arrived.
          if (!known) return;
          this.tx = this.tx.filter((l) => l !== known);
          this.flags |= TX_DS;
        },
      });
    }
    const answers = wants && (this.bytes[EN_AA]! & (1 << pipe)) > 0;
    let answer: Load | undefined;
    if (answers && this.bytes[FEATURE]! & EN_ACK_PAY && dynamic) {
      // The same packet once more gets the same answer once more.
      answer = again ? known : this.tx.find((l) => l.pipe === pipe && l !== known);
      if (answer) this.held.set(pipe, answer);
    }
    this.taken = [...this.taken.slice(-7), { from, to: answers ? to + 2 * SETTLE + this.airTime(answer?.bytes.length ?? 0) : to }];
    return { answers, answer: answer?.bytes };
  }

  /** Somebody sends on its channel. */
  private senses(at: number): boolean {
    const channel = this.bytes[RF_CH]!;
    return this.site.near(Nrf24).some((other) => other !== this && other.sends(at, channel));
  }
  private sends(at: number, channel: number): boolean {
    const { flight, ce } = this;
    // Bits for tests of the antenna: it sends without a break.
    if (ce && this.bytes[RF_SETUP]! & 0x80 && (this.config & (PWR_UP | PRIM_RX)) === PWR_UP) return this.bytes[RF_CH] === channel;
    return this.aired.some((a) => a.channel === channel && a.from <= at && at <= a.to) || (!!flight && this.bytes[RF_CH] === channel && flight.from <= at && at <= flight.to);
  }

  // Settings

  get settings(): Settings {
    const { bytes, config } = this;
    const setup = bytes[RF_SETUP]!;
    const enhanced = bytes[EN_AA] !== 0;
    return { channel: bytes[RF_CH]!, rate: setup & 0x20 ? 250e3 : setup & 8 ? 2e6 : 1e6, width: [5, 3, 4, 5][bytes[SETUP_AW]!]!, crc: enhanced || config & EN_CRC ? (config & CRCO ? 2 : 1) : 0, enhanced } as Settings;
  }

  /** Where it sends to. */
  get target(): number[] {
    return this.long.get(TX_ADDR)!.slice(0, this.settings.width);
  }

  /** It has CE at 1, the crystal runs, and it is set to listen. */
  get waits(): boolean {
    return this.listens;
  }

  /** The pin CE is 1. */
  get enabled(): boolean {
    return this.ce;
  }

  /** The number of the pipe that listens at an address, or -1. */
  pipeOf(address: readonly number[]): number {
    const { width } = this.settings;
    for (let pipe = 0; pipe < 6; pipe++) if ((this.bytes[EN_RXADDR]! >> pipe) & 1 && this.addressOf(pipe).every((b, i) => i >= width || b === address[i])) return pipe;
    return -1;
  }

  /** The address of a pipe, the lowest byte first. Pipes 2 to 5 share all but the first byte with pipe 1. */
  addressOf(pipe: number): number[] {
    const own = this.long.get(RX_ADDR_P0 + pipe) ?? [this.bytes[RX_ADDR_P0 + pipe]!, ...this.long.get(RX_ADDR_P0 + 1)!.slice(1)];
    return own.slice(0, this.settings.width);
  }

  /** The bytes that a pipe expects, or undefined when their number may vary. */
  expects(pipe: number): number | undefined {
    return this.dynamic(pipe) ? undefined : this.bytes[RX_PW_P0 + pipe];
  }
  /** It confirms what comes in at a pipe. */
  confirms(pipe: number): boolean {
    return ((this.bytes[EN_AA]! >> pipe) & 1) === 1;
  }
  /** There is no room for one more payload. */
  get full(): boolean {
    return this.rx.length >= ROOM;
  }
  dynamic(pipe: number): boolean {
    return (this.bytes[FEATURE]! & EN_DPL) > 0 && ((this.bytes[DYNPD]! & this.bytes[EN_AA]!) >> pipe) % 2 === 1;
  }

  /** Seconds that a packet is in the air. */
  private airTime(count: number): number {
    const { rate, width, crc, enhanced } = this.settings;
    return (8 * (1 + width + count + crc) + (enhanced ? 9 : 0)) / rate;
  }

  /** IRQ goes down as long as one of the events it may report is set. */
  private tellPin(): void {
    const pin = this.job('out');
    const low = (this.flags & ~this.config & FLAGS) > 0;
    if (pin === undefined || low === this.irq) return;
    this.irq = low;
    this.site.drive(pin, low ? 'low' : 'high', VOLTS);
  }
}

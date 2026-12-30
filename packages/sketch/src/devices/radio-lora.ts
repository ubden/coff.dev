import { Device, type Port } from './device.ts';
import { Exchange } from './radio-select.ts';

const FIFO = 0x00;
const OP_MODE = 0x01;
const FRF = 0x06;
const PA_CONFIG = 0x09;
const FIFO_ADDR = 0x0d;
const TX_BASE = 0x0e;
const RX_BASE = 0x0f;
const RX_CURRENT = 0x10;
const IRQ_MASK = 0x11;
const IRQ_FLAGS = 0x12;
const RX_BYTES = 0x13;
const HEADERS = 0x14;
const PACKETS = 0x16;
const MODEM_STAT = 0x18;
const PKT_SNR = 0x19;
const PKT_RSSI = 0x1a;
const RSSI = 0x1b;
const HOP_CHANNEL = 0x1c;
const CONFIG_1 = 0x1d;
const CONFIG_2 = 0x1e;
const SYMB_TIMEOUT = 0x1f;
const PREAMBLE = 0x20;
const LENGTH = 0x22;
const RX_BYTE_ADDR = 0x25;
const CONFIG_3 = 0x26;
const RSSI_WIDE = 0x2c;
const DETECT = 0x31;
const INVERT_IQ = 0x33;
const THRESHOLD = 0x37;
const SYNC_WORD = 0x39;
const DIO_MAPPING = 0x40;
const VERSION = 0x42;
const PA_DAC = 0x4d;

const RX_TIMEOUT = 0x80;
const RX_DONE = 0x40;
const CRC_ERROR = 0x20;
const VALID_HEADER = 0x10;
const TX_DONE = 0x08;
const CAD_DONE = 0x04;
const CAD_DETECTED = 0x01;

const LORA = 0x80;
const SHARED = 0x40;
const SLEEP = 0;
const STANDBY = 1;
const SEND = 3;
const LISTEN = 5;
const LISTEN_ONCE = 6;
const LOOK_FOR = 7;

/** Registers that are the same in both modes, as they are after a reset. */
const COMMON: Record<number, number> = { [OP_MODE]: 0x09, [FRF]: 0x6c, 0x07: 0x80, 0x08: 0, [PA_CONFIG]: 0x4f, 0x0a: 0x09, 0x0b: 0x2b, 0x0c: 0x20, [VERSION]: 0x12, 0x44: 0x2d, 0x4b: 0x09, [PA_DAC]: 0x84, 0x61: 0x13, 0x62: 0x0e, 0x63: 0x5b, 0x64: 0x0d, 0x70: 0xd0 };
const LORA_PAGE: Record<number, number> = { [TX_BASE]: 0x80, [CONFIG_1]: 0x72, [CONFIG_2]: 0x70, [SYMB_TIMEOUT]: 0x64, 0x21: 0x08, [LENGTH]: 0x01, 0x23: 0xff, [MODEM_STAT]: 0x10, [DETECT]: 0xc3, [INVERT_IQ]: 0x27, [THRESHOLD]: 0x0a, [SYNC_WORD]: 0x12, 0x3b: 0x1d };
/** The other page, for the older kind of radio messages. It can be read and written, but nothing is sent that way here. */
const FSK_PAGE: Record<number, number> = { 0x02: 0x1a, 0x03: 0x0b, 0x05: 0x52, 0x0d: 0x08, 0x0e: 0x02, 0x0f: 0x0a, 0x10: 0xff, 0x12: 0x15, 0x13: 0x0b, 0x14: 0x28, 0x15: 0x0c, 0x16: 0x12, 0x17: 0x47, 0x18: 0x32, 0x19: 0x3e, 0x1f: 0x40, 0x24: 0x05, 0x26: 0x03, 0x27: 0x93, 0x28: 0x55, 0x29: 0x55, 0x2a: 0x55, 0x2b: 0x55, 0x2c: 0x55, 0x2d: 0x55, 0x2e: 0x55, 0x2f: 0x55, 0x30: 0x90, 0x31: 0x40, 0x32: 0x40, 0x35: 0x0f, 0x39: 0xf5, 0x3a: 0x20, 0x3b: 0x82, 0x3d: 0x02, 0x3e: 0x80, 0x3f: 0x40 };
/** Registers that only the chip itself writes. */
const READ_ONLY = new Set([RX_CURRENT, RX_BYTES, HEADERS, HEADERS + 1, PACKETS, PACKETS + 1, MODEM_STAT, PKT_SNR, PKT_RSSI, RSSI, HOP_CHANNEL, RX_BYTE_ADDR, 0x28, 0x29, 0x2a, RSSI_WIDE, VERSION]);

/** Bandwidths in hertz, by the four bits in the register. */
export const BANDS = [7.8e3, 10.4e3, 15.6e3, 20.8e3, 31.25e3, 41.7e3, 62.5e3, 125e3, 250e3, 500e3];
/** Amperes while it listens, up to these bandwidths. */
const LISTENS: [hertz: number, amps: number][] = [[62.5e3, 0.011], [125e3, 0.0115], [250e3, 0.0124], [Infinity, 0.0138]];
/** Amperes while it sends, from this power on in dBm. */
const SENDS: [dbm: number, amps: number][] = [[18.5, 0.12], [15, 0.087], [10, 0.029], [-Infinity, 0.02]];
const STANDBY_AMPS = 0.0016;
const SLEEP_AMPS = 0.2e-6;

/** Seconds from standby until the radio is on its frequency: TS_FS. */
const TUNE = 60e-6;
/** Seconds after a reset until it answers. */
const BOOT = 5e-3;
/** Symbols of the preamble that a receiver needs to recognise a packet. */
const LOCK = 4;
/** Symbols that a look at the channel takes, from SF6 to SF12. */
const LOOKS = [2.26, 1.92, 1.79, 1.75, 1.77, 1.81, 1.86];
/** What gets lost between two antennas a hand apart, in dB. The sheet has no number for that, this one is a usual result. */
const LOSS = 50;
/** Signal above noise in dB. So near to each other the radios report hardly more than this. */
const SNR = 9.5;
const VOLTS = 3.3;

/** How a LoRa packet is made. Two radios have to agree on all of it. */
export interface LoraSettings {
  hertz: number;
  /** Spreading factor, 6 to 12. */
  spread: number;
  band: number;
  sync: number;
  /** Without a header both sides have to know the length. */
  implicit: boolean;
  crc: boolean;
  /** The 5 to 8 in 4/5 to 4/8. */
  rate: number;
  slow: boolean;
  /** The signal is turned round, as gateways do when they send. */
  turned: { sending: boolean; listening: boolean };
  preamble: number;
}

/** A packet in the air. */
interface Flight {
  from: number;
  to: number;
  bytes: number[];
  settings: LoraSettings;
  dbm: number;
  /** The sender was switched to something else in the middle of it. */
  cut?: boolean;
}

/** Seconds of one symbol. */
export const symbolOf = (s: Pick<LoraSettings, 'spread' | 'band'>): number => 2 ** s.spread / s.band;
/** Seconds that a packet is in the air: chapter 4.1.1.7 of the data sheet. */
export function airTime(s: LoraSettings, count: number): number {
  const payload = 8 + Math.max(0, Math.ceil((8 * count - 4 * s.spread + 28 + (s.crc ? 16 : 0) - (s.implicit ? 20 : 0)) / (4 * (s.spread - (s.slow ? 2 : 0)))) * s.rate);
  return (s.preamble + 4.25 + payload) * symbolOf(s);
}
/** The chip works between these frequencies only. */
export const reaches = (hertz: number): boolean => (hertz >= 137e6 && hertz <= 175e6) || (hertz >= 410e6 && hertz <= 525e6);

/** The SX1278 in its LoRa mode: short messages that go a long way, slowly. */
export class Sx1278 extends Device {
  private readonly page = new Uint8Array(128);
  private readonly fsk = new Uint8Array(128);
  private readonly fifo = new Uint8Array(256);
  private reset = false;
  private readyAt = 0;
  private address: number | undefined;
  /** What it does right now. */
  private sending: Flight | undefined;
  private listening: { from: number; once: boolean; place: number; on?: Flight; told?: boolean } | undefined;
  private looking: { from: number; to: number } | undefined;
  /** What it sent lately, the newest last. */
  private flights: Flight[] = [];
  /** Settings of a packet that was in the air while it listened and that it could not read. */
  private missed: LoraSettings | undefined;
  private clock = 0;
  private seed = 1;
  private dio: boolean | undefined;
  private lines: Port[] | undefined;
  private readonly exchange = new Exchange();
  private neighbours: Sx1278[] = [];
  private lookedAt = -1;

  /** Asked for with every byte, so it is looked up only once. */
  override get ports(): Port[] {
    return (this.lines ??= super.ports);
  }

  override start(): void {
    this.exchange.reset();
    for (const [page, values] of [[this.page, { ...COMMON, ...LORA_PAGE }], [this.fsk, FSK_PAGE]] as const) {
      page.fill(0);
      for (const [at, v] of Object.entries(values)) page[Number(at)] = v;
    }
    this.fifo.fill(0);
    this.address = this.listening = this.looking = this.missed = undefined;
    this.halt();
  }

  override feel(): void {
    this.press(!this.high('reset', true));
    this.tellPin();
  }

  override act(): void {
    this.settle();
    this.tellPin();
    const { band } = this.settings;
    this.site.load(
      this.sending ? SENDS.find(([dbm]) => this.power >= dbm)![1] : this.listening || this.looking ? LISTENS.find(([most]) => band <= most)![1] : this.mode === SLEEP ? SLEEP_AMPS : STANDBY_AMPS,
    );
  }

  override edge(pin: string, high: boolean): void {
    if (pin === this.job('reset')) this.press(!high);
    else if (pin === this.ports[0]?.select && this.exchange.turns(this.site, pin, high)) this.address = undefined;
    this.tellPin();
  }

  /** RST at 0 stops everything, and it starts from the beginning afterwards. */
  private press(down: boolean): void {
    if (down === this.reset) return;
    this.clock = Math.max(this.clock, this.site.now());
    this.reset = down;
    this.start();
    if (!down) this.readyAt = this.clock + BOOT;
  }

  override swap(byte: number): number | undefined {
    if (this.address === undefined) {
      this.settle();
      this.address = byte;
      return this.reset || this.clock < this.readyAt ? undefined : 0;
    }
    if (this.reset || this.clock < this.readyAt) return undefined;
    const at = this.address & 0x7f;
    let back = 0;
    if (this.address & 0x80) this.write(at, byte);
    else back = this.read(at);
    // The FIFO moves on by itself, everything else goes to the next register.
    if (at !== FIFO) this.address = (this.address & 0x80) | ((at + 1) & 0x7f);
    this.tellPin();
    return back;
  }

  private get mode(): number {
    return this.page[OP_MODE]! & 7;
  }
  private set mode(mode: number) {
    this.page[OP_MODE] = (this.page[OP_MODE]! & ~7) | mode;
  }

  /** The page on which a register lies. */
  private side(at: number): Uint8Array {
    const op = this.page[OP_MODE]!;
    return (at >= FIFO_ADDR && at < 0x40 && (!(op & LORA) || op & SHARED)) || (at > OP_MODE && at < FRF && !(op & LORA)) ? this.fsk : this.page;
  }

  private read(at: number): number {
    const { page } = this;
    if (at === FIFO) return this.mode === SLEEP ? 0 : this.fifo[page[FIFO_ADDR]!++]!;
    const side = this.side(at);
    if (side === page && at === RSSI) return this.strength();
    if (side === page && at === RSSI_WIDE) return (this.seed = (this.seed * 48271) % 2147483647) & 255;
    return side[at]!;
  }

  private write(at: number, byte: number): void {
    const { page } = this;
    if (at === FIFO) {
      if (this.mode !== SLEEP) this.fifo[page[FIFO_ADDR]!++] = byte;
      return;
    }
    if (at === OP_MODE) return this.turn(byte);
    const side = this.side(at);
    if (at === VERSION || (side === page && READ_ONLY.has(at))) return;
    if (side === page && at === IRQ_FLAGS) page[IRQ_FLAGS]! &= ~byte;
    else side[at] = byte;
  }

  /** A program chooses what the radio does. */
  private turn(byte: number): void {
    const { page, clock } = this;
    const [before, mode] = [page[OP_MODE]!, byte & 7];
    // The kind of radio can only be changed while it sleeps.
    const kind = (before & 7) === SLEEP || mode === SLEEP ? byte & LORA : before & LORA;
    page[OP_MODE] = kind | (byte & 0x4f);
    if (this.sending && mode === SEND) return;
    if (this.listening && (mode === LISTEN || mode === LISTEN_ONCE) && mode === (before & 7)) return;
    this.halt();
    this.listening = this.looking = undefined;
    if (mode === SLEEP) {
      this.fifo.fill(0);
      page.fill(0, HEADERS, PACKETS + 2);
    }
    if (!kind) return;
    const { settings } = this;
    if (mode === SEND) {
      const base = page[TX_BASE]!;
      const bytes = Array.from({ length: page[LENGTH]! }, (_, i) => this.fifo[(base + i) & 255]!);
      const from = clock + TUNE;
      this.sending = { from, to: from + airTime(settings, bytes.length), bytes, settings, dbm: this.power };
      this.flights = [...this.flights.slice(-3), this.sending];
    } else if (mode === LISTEN || mode === LISTEN_ONCE) this.listening = { from: clock + TUNE, once: mode === LISTEN_ONCE, place: page[RX_BASE]! };
    else if (mode === LOOK_FOR) this.looking = { from: clock, to: clock + (LOOKS[settings.spread - 6] ?? 2) * symbolOf(settings) };
  }

  /** What was being sent ends here. */
  private halt(): void {
    if (this.sending) Object.assign(this.sending, { to: this.clock, cut: true });
    this.sending = undefined;
  }

  private raise(flag: number): void {
    this.page[IRQ_FLAGS]! |= flag & ~this.page[IRQ_MASK]!;
  }

  /** Works through everything that has happened up to now. */
  private settle(): void {
    const now = (this.clock = Math.max(this.clock, this.site.now()));
    if (this.sending && this.sending.to <= now) {
      this.sending = undefined;
      this.mode = STANDBY;
      this.raise(TX_DONE);
    }
    if (this.looking && this.looking.to <= now) {
      const { from, to } = this.looking;
      this.looking = undefined;
      this.mode = STANDBY;
      const mine = this.settings;
      // Only the start of a packet can be found that way, not the rest of it.
      if (this.others().some((f) => fits(f.settings, mine) && f.from < to && f.from + (f.settings.preamble + 4.25) * symbolOf(mine) > from)) this.raise(CAD_DETECTED);
      this.raise(CAD_DONE);
    }
    this.listen(now);
  }

  /** Everything that other radios have in the air, or had a moment ago. */
  private others(): Flight[] {
    // Asked for with every exchange. A module that has just got its power is found soon enough.
    if (!(Math.abs(this.clock - this.lookedAt) < 0.001)) {
      this.lookedAt = this.clock;
      this.neighbours = this.site.near(Sx1278).filter((other) => other !== this);
    }
    return this.neighbours.flatMap((other) => other.flights);
  }

  private listen(now: number): void {
    for (let l = this.listening; l; l = this.listening) {
      const mine = this.settings;
      const symbol = symbolOf(mine);
      if (!l.on) {
        const others = this.others().filter((f) => f.from < now && f.to > l.from);
        const start = (f: Flight) => Math.max(l.from, f.from) + LOCK * symbol;
        const found = others.filter((f) => agrees(f.settings, mine) && this.tuned && start(f) <= Math.min(now, f.from + f.settings.preamble * symbol)).sort((a, b) => start(a) - start(b))[0];
        const late = l.once ? l.from + (((this.page[CONFIG_2]! & 3) << 8) | this.page[SYMB_TIMEOUT]!) * symbol : Infinity;
        if (found && start(found) <= late) l.on = found;
        else {
          this.missed = others.find((f) => f.to <= now && !f.cut && !agrees(f.settings, mine))?.settings ?? this.missed;
          if (late > now) return;
          this.raise(RX_TIMEOUT);
          this.mode = STANDBY;
          this.listening = undefined;
          return;
        }
      }
      const { on } = l;
      if (!l.told && !on.cut && on.from + (on.settings.preamble + 4.25 + 8) * symbol <= now) {
        l.told = true;
        this.raise(VALID_HEADER);
        this.count(HEADERS);
      }
      if (on.to > now) return;
      this.take(l, on);
    }
  }

  /** A packet is over. */
  private take(l: NonNullable<Sx1278['listening']>, f: Flight): void {
    const { page } = this;
    const mine = this.settings;
    const clash = this.others().some((o) => o !== f && fits(o.settings, mine) && o.from < f.to && o.to > f.from);
    if (l.once) {
      this.mode = STANDBY;
      this.listening = undefined;
    } else this.listening = { from: f.to, once: false, place: l.place };
    // It lost track of the packet.
    if (f.cut || clash) {
      if (l.once) this.raise(RX_TIMEOUT);
      return;
    }
    const bytes = mine.implicit ? Array.from({ length: page[LENGTH]! }, (_, i) => f.bytes[i] ?? 0) : f.bytes;
    bytes.forEach((b, i) => (this.fifo[(l.place + i) & 255] = b));
    page[RX_CURRENT] = l.place;
    page[RX_BYTES] = bytes.length;
    page[RX_BYTE_ADDR] = l.place + bytes.length;
    if (!l.once) this.listening!.place = page[RX_BYTE_ADDR]!;
    page[PKT_SNR] = Math.round(SNR * 4);
    page[PKT_RSSI] = 164 + Math.round(f.dbm - LOSS);
    page[MODEM_STAT] = 0x10 | ((f.settings.rate - 4) << 5);
    page[HOP_CHANNEL] = !mine.implicit && f.settings.crc ? 0x40 : 0;
    // Without a header only the receiver's own setting says whether there is a checksum.
    const wrong = mine.implicit && mine.crc && !f.settings.crc;
    this.raise(wrong ? RX_DONE | CRC_ERROR : RX_DONE);
    if (!wrong) this.count(PACKETS);
  }

  private count(at: number): void {
    if (++this.page[at + 1]! === 0) this.page[at]!++;
  }

  /** The register for how strong the signal is right now. Without one it is the noise of the receiver. */
  private strength(): number {
    const mine = this.settings;
    const strong = this.others().find((f) => f.from <= this.clock && this.clock < f.to && Math.abs(f.settings.hertz - mine.hertz) < (f.settings.band + mine.band) / 2);
    return Math.round(164 + (strong ? strong.dbm - LOSS : -174 + 10 * Math.log10(mine.band) + 6));
  }

  // Settings

  get settings(): LoraSettings {
    const { page } = this;
    const [one, two, iq] = [page[CONFIG_1]!, page[CONFIG_2]!, page[INVERT_IQ]!];
    return {
      hertz: ((page[FRF]! * 65536 + page[FRF + 1]! * 256 + page[FRF + 2]!) * 32e6) / 2 ** 19,
      spread: Math.max(6, Math.min(12, two >> 4)),
      band: BANDS[one >> 4] ?? 500e3,
      sync: page[SYNC_WORD]!,
      implicit: (one & 1) === 1,
      crc: (two & 4) > 0,
      rate: 4 + Math.max(1, Math.min(4, (one >> 1) & 7)),
      slow: (page[CONFIG_3]! & 8) > 0,
      turned: { sending: !(iq & 1), listening: (iq & 0x40) > 0 },
      preamble: page[PREAMBLE]! * 256 + page[PREAMBLE + 1]!,
    };
  }

  /** SF6 needs other values in two registers than the rest. */
  private get tuned(): boolean {
    const six = this.settings.spread === 6;
    return (this.page[DETECT]! & 7) === (six ? 5 : 3) && this.page[THRESHOLD] === (six ? 0x0c : 0x0a) && (!six || this.settings.implicit);
  }

  /** Sending power in dBm. */
  private get power(): number {
    const pa = this.page[PA_CONFIG]!;
    if (!(pa & 0x80)) return 10.8 + 0.6 * ((pa >> 4) & 7) - (15 - (pa & 15));
    return 2 + (pa & 15) + ((this.page[PA_DAC]! & 7) === 7 ? 3 : 0);
  }

  /** Settings of a packet that it could not read, since the last time somebody asked. */
  stranger(): LoraSettings | undefined {
    const { missed } = this;
    this.missed = undefined;
    return missed;
  }
  /** It is set to listen until somebody tells it something else. */
  get waits(): boolean {
    return !!this.listening;
  }
  /** It listens for one packet, and there is nothing to tell. */
  get idle(): boolean {
    this.settle();
    return this.mode === LISTEN_ONCE && !this.page[IRQ_FLAGS] && !this.reset;
  }
  /** Seconds until something ends by itself, Infinity when nothing is on its way. */
  get due(): number {
    this.settle();
    return Math.min(this.sending?.to ?? Infinity, this.looking?.to ?? Infinity) - this.clock;
  }

  /** DIO0 is 1 as long as the event that a program chose for it is set. */
  private tellPin(): void {
    const pin = this.job('out');
    const flag = [RX_DONE, TX_DONE, CAD_DONE, 0][this.page[DIO_MAPPING]! >> 6]!;
    const high = (this.page[OP_MODE]! & LORA) > 0 && (this.page[IRQ_FLAGS]! & flag) > 0;
    if (pin === undefined || high === this.dio) return;
    this.dio = high;
    this.site.drive(pin, high ? 'high' : 'low', VOLTS);
  }
}

/** The two signals look alike to a receiver, so that they can also disturb each other. */
const fits = (theirs: LoraSettings, mine: LoraSettings): boolean =>
  theirs.spread === mine.spread && theirs.band === mine.band && Math.abs(theirs.hertz - mine.hertz) <= mine.band / 4 && reaches(theirs.hertz) && theirs.turned.sending === mine.turned.listening;
/** A receiver with the settings `mine` can read it. */
export const agrees = (theirs: LoraSettings, mine: LoraSettings): boolean => fits(theirs, mine) && theirs.sync === mine.sync && theirs.implicit === mine.implicit && theirs.slow === mine.slow;

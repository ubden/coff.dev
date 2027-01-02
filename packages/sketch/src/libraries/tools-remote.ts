import { SerialLine, digital, mode, pulse, takes } from '../core.ts';
import { unheard } from '../devices/own.ts';
import { IrReceiver } from '../devices/tools-remote.ts';
import type { LibClass, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { isNum, type Type } from '../types.ts';
import { free, type Heard, LANGUAGES, nameOf, nec, NEC_AGAIN, OVERFLOW, PARITY, REPEATED, samsungHigh, sony, understand, write } from './more-remote.ts';
import { lgRaw, type Plan, rc5Raw, rc6Raw, TICK, TOGGLES } from './remote-languages.ts';
import { repeat } from './tools-help.ts';

/** Marks of a message: sent again by the remote control itself, another press of a button than before, a language without a name, first bit in the highest place. */
const [AUTOMATIC, TOGGLE, EXTRA, MSB] = [2, 8, 16, 128];

const hex = (n: number): string => `0x${n.toString(16).toUpperCase()}`;

/** The same bits written the other way round, which older programs know. */
function turned(code: number, bits: number): number {
  let out = 0;
  for (let i = 0; i < bits; i++) out = out * 2 + (Math.floor(code / 2 ** i) % 2);
  return out;
}

interface State {
  pin: number;
  begun: boolean;
  /** Messages that begin before this moment are over for the program, in seconds of the board. */
  after: number;
  /** The last one. The program can still look at it after `resume`. */
  last: Heard | undefined;
  /** It does not listen for another one before `resume`. */
  full: boolean;
  /** How often it was decoded without a `resume`. */
  again: number;
  /** End of the last message. */
  end: number;
}

/** A receiver as the library sees it. The part itself keeps a list of what the remote control sent. */
class Receiver {
  private readonly pin: number;
  private readonly states = new WeakMap<Machine, State>();
  /** The state of the program that runs now, for values that are read without a function. */
  private now: State | undefined;

  constructor(pin: number) {
    this.pin = pin;
  }

  private of(m: Machine): State {
    let s = this.states.get(m);
    if (!s) this.states.set(m, (s = { pin: this.pin, begun: false, after: 0, last: undefined, full: false, again: 0, end: -Infinity }));
    return (this.now = s);
  }

  begin(m: Machine, pin?: number): void {
    const s = this.of(m);
    if (pin !== undefined) s.pin = pin;
    takes(m, 20, 40);
    if (s.pin >= 0) mode(m, s.pin, 'in');
    s.begun = true;
  }
  stop = (m: Machine): void => void (this.of(m).begun = false);

  /** The part on the pin. Says what is wrong when there is none. */
  private part(m: Machine, pin: number): IrReceiver | undefined {
    const at = (n: number): IrReceiver | undefined => m.world.bus.at(n).find((c): c is { device: IrReceiver; pin: string } => c.device instanceof IrReceiver && c.pin === c.device.out)?.device;
    const part = at(pin);
    if (part) return part;
    const own = unheard(m.world.bus.at(pin), 'IRremote');
    if (own) return void m.world.note('ir pin', own.tr, own.en);
    const other = [...m.world.chip.pins.keys()].find((n) => at(n));
    m.world.note('ir pin', other === undefined ? `${pin} numaralı pinde elektriği olan bir kızılötesi alıcı yok. OUT bacağı bu pine, diğerleri GND ve + hattına bağlanır.` : `Kızılötesi alıcı ${other} numaralı pine bağlı, program ise ${pin} numaralı pini dinliyor.`, other === undefined ? `There is no infrared receiver with power at pin ${pin}. Its OUT belongs to this pin, the other legs to GND and plus.` : `The infrared receiver is connected to pin ${other}, but the program listens to pin ${pin}.`);
    return undefined;
  }

  /** Seconds that the part counts, for the moment at which the program is. */
  private seconds = (part: IrReceiver): number => part.site.now();

  decode(m: Machine): boolean {
    takes(m, 8, 0.5);
    const s = this.of(m);
    if (!s.begun) {
      m.world.note('ir begin', 'Alıcı başlatılmadı: setup() içine IrReceiver.begin(pin); ya da eski programlarda irrecv.enableIRIn(); yaz.', 'The receiver was never started: write IrReceiver.begin(pin); into setup(), or irrecv.enableIRIn(); in older programs.');
      return false;
    }
    if (s.full) {
      if (++s.again === 3) m.world.note('ir resume', 'Bir tuştan sonra resume(); yazılmazsa alıcı hep aynı tuşu verir ve yenisini dinlemez.', 'Without resume(); after a button the receiver keeps giving the same one and does not listen for a new one.');
      return true;
    }
    const part = this.part(m, s.pin);
    if (!part) return false;
    const now = this.seconds(part);
    // The library knows that a message is over when nothing has come for a while.
    const frame = part.heard(s.after, now - 8e-3);
    if (!frame) return this.light(m, part);
    s.last = understand(frame.times, s.last, Math.round((frame.from - s.end) * 1e6));
    s.full = true;
    s.end = frame.to;
    s.after = frame.to;
    s.again = 0;
    takes(m, 400, 8);
    return true;
  }

  /** Nothing came so far. Says why when light arrives that the part cannot use. */
  private light(m: Machine, { advice }: IrReceiver): false {
    if (advice) m.world.note(`ir light ${advice.en}`, advice.tr, advice.en);
    return false;
  }

  resume(m: Machine): void {
    const s = this.of(m);
    if (!s.full) return;
    s.full = false;
    const part = m.world.bus.at(s.pin).find((c) => c.device instanceof IrReceiver)?.device as IrReceiver | undefined;
    // What was sent meanwhile is lost.
    if (part) s.after = Math.max(s.after, this.seconds(part));
  }
  idle = (m: Machine): boolean => !this.of(m).full && digital(m, this.of(m).pin) === 1;

  /** The fields of an `IRData`. */
  get data(): unknown[] {
    const held = this.now?.last;
    if (!held) return [0, 0, 0, 0, 0, 0, 0, 0, 0];
    return [LANGUAGES.indexOf(held.language), held.address, held.command, held.extra ?? 0, held.code, held.bits, held.flags, held.times.length + 1, Math.min(65535, Math.round(held.gap / TICK))];
  }
  /** Puts the lengths into a list of the program, in steps of 50 microseconds. */
  keep(to: Ref): number {
    const held = this.now?.last;
    (held?.times ?? []).forEach((t, i) => to.i + i < to.at.length && (to.at[to.i + i] = Math.min(255, Math.round(t / TICK))));
    return 0;
  }

  /** The old way: everything in one number. */
  old(m: Machine, to: Ref): boolean {
    if (!this.decode(m)) return false;
    const held = this.of(m).last!;
    const again = held.times.length === 3;
    const value = again ? 0xffffffff : held.language === 'UNKNOWN' || held.flags & MSB ? held.code : turned(held.code, held.bits);
    to.at[to.i] = [LANGUAGES.indexOf(held.language), held.address, held.command, value, held.bits, held.times.length + 1, held.flags & OVERFLOW ? 1 : 0];
    return true;
  }

  /** `Protocol=NEC Address=0x0 Command=0xC …`, as the library writes it. */
  text(gap: boolean): string {
    const held = this.now?.last;
    if (!held) return 'Protocol=UNKNOWN 0 bits (incl. gap and start) received';
    if (held.flags & OVERFLOW) return 'Overflow detected';
    if (held.language === 'UNKNOWN') return `Protocol=UNKNOWN Hash=${hex(held.code)} ${held.bits} bits (incl. gap and start) received`;
    const has = (mark: number, text: string): string => (held.flags & mark ? text : '');
    const words = held.language.startsWith('PULSE') ? '' : `Address=${hex(held.address)} Command=${hex(held.command)} ${has(EXTRA, `Extra=${hex(held.extra ?? 0)} `)}${has(PARITY, 'Parity fail ')}${has(TOGGLE, 'Toggle=1 ')}`;
    const again = has(REPEATED | AUTOMATIC, `${has(AUTOMATIC, 'Auto-')}Repeat${gap ? ` gap=${held.gap}us` : ''}`);
    const raw = held.bits ? `Raw-Data=${hex(held.code)} ${held.bits} bits ${has(MSB, 'MSB') || 'LSB'} first` : '';
    return `Protocol=${nameOf(held.language)} ${words}${[again, raw].filter(Boolean).join(' ')}`;
  }
  /** How long the light was on (+) and off (-), in microseconds. */
  get timing(): string {
    const held = this.now?.last;
    if (!held) return '';
    const { times } = held;
    const wide = (t: number): string => String(t).padStart(4);
    const pairs = Array.from({ length: times.length >> 1 }, (_, i) => ` +${wide(times[2 * i]!)},-${wide(times[2 * i + 1]!)}`);
    const rows = Array.from({ length: Math.ceil((pairs.length - 1) / 8) }, (_, i) => `${pairs.slice(1 + i * 8, 9 + i * 8).join('')}\r\n`).join('');
    return `rawData[${times.length + 1}]: \r\n -${Math.min(3276750, held.gap)}\r\n${pairs.length ? `${pairs[0]}\r\n` : ''}${rows} +${wide(times.at(-1)!)}\r\n`;
  }
  get usage(): string {
    const held = this.now?.last;
    if (!held || held.flags & (REPEATED | AUTOMATIC)) return '';
    if (held.language === 'UNKNOWN') return 'Send with: IrSender.sendRaw(...);\r\n';
    if (held.language.startsWith('PULSE')) return 'Send with: IrSender.sendPulseDistanceWidth(...);\r\n';
    return `Send with: IrSender.send${nameOf(held.language)}(${hex(held.address)}, ${hex(held.command)}, <numberOfRepeats>${held.extra ? `, ${hex(held.extra)}` : ''});\r\n`;
  }
}

const print = (m: Machine, line: unknown, text: string): void => {
  if (line instanceof SerialLine) line.write(m, text);
};

const RECEIVER: LibClass = {
  make: { '()': () => new Receiver(-1), '(int pin)': (_m: Machine, pin: number) => new Receiver(pin), '(int pin, int light)': (_m: Machine, pin: number) => new Receiver(pin) },
  methods: {
    'void begin(int pin, bool light = false, int lightPin = 0)': (m: Machine, r: Receiver, pin: number) => r.begin(m, pin),
    'void setReceivePin(int pin)': (m: Machine, r: Receiver, pin: number) => r.begin(m, pin),
    'void enableIRIn()': (m: Machine, r: Receiver) => r.begin(m),
    'void start()': (m: Machine, r: Receiver) => r.begin(m),
    'void stop()': (m: Machine, r: Receiver) => r.stop(m),
    'void end()': (m: Machine, r: Receiver) => r.stop(m),
    'void disableIRIn()': (m: Machine, r: Receiver) => r.stop(m),
    'void blink13(int on)': () => 0,
    'bool available()': (m: Machine, r: Receiver) => Number(r.decode(m)),
    'bool decode()': (m: Machine, r: Receiver) => Number(r.decode(m)),
    'bool decode(decode_results* results)': (m: Machine, r: Receiver, to: Ref) => Number(r.old(m, to)),
    'void resume()': (m: Machine, r: Receiver) => r.resume(m),
    'bool isIdle()': (m: Machine, r: Receiver) => Number(r.idle(m)),
    'text getProtocolString()': (_m: Machine, r: Receiver) => nameOf(LANGUAGES[r.data[0] as number] ?? 'UNKNOWN'),
    'void printIRResultShort(HardwareSerial line, bool gap = true)': (m: Machine, r: Receiver, line: unknown, gap: number) => print(m, line, `${r.text(!!gap)}\r\n`),
    'void printIRResultMinimal(HardwareSerial line)': (m: Machine, r: Receiver, line: unknown) => {
      const [language, address, command, , code, , flags] = r.data as number[];
      print(m, line, `P=${language} A=${hex(address!)} C=${hex(command!)} Raw=${hex(code!)}${flags! & REPEATED ? ' R' : ''}`);
    },
    'void printIRResultRawFormatted(HardwareSerial line, bool us = true)': (m: Machine, r: Receiver, line: unknown) => print(m, line, r.timing),
    'void compensateAndStoreIRResultInArray(uint8_t* to)': (_m: Machine, r: Receiver, to: Ref) => r.keep(to),
    'void compensateAndStoreIRResultInArray(uint8_t* to, size_t count)': (_m: Machine, r: Receiver, to: Ref) => r.keep(to),
    'void printIRSendUsage(HardwareSerial line)': (m: Machine, r: Receiver, line: unknown) => print(m, line, r.usage),
  },
  fields: { 'IRData decodedIRData': (r: Receiver) => r.data },
};

/** The pin that the examples of the library send with. */
function usualPin(m: Machine): number {
  const { family, model } = m.world.chip;
  if (model === 'esp32-s3') return 16;
  if (model === 'esp32-c3') return 7;
  return ({ esp32: 4, esp8266: 12, rp2040: 16 } as Partial<Record<string, number>>)[family] ?? 3;
}

/** Sends light. The pin flickers as the real one does, and the receivers on the desk see what the LED at it makes of that. */
class Sender {
  private readonly pins = new WeakMap<Machine, number>();
  /** Whether the last press was an odd one, for languages that tell two presses from a button that is held. */
  private readonly odd = new WeakMap<Machine, boolean>();
  private readonly first: number | undefined;
  constructor(pin?: number) {
    this.first = pin;
  }
  /** Without a pin it is the one from the examples of the library. */
  begin(m: Machine, pin = usualPin(m)): void {
    this.pins.set(m, pin);
    mode(m, pin, 'out');
  }
  /** Sends a message, and then another one for each repetition. `period`: from one start to the next. */
  send(m: Machine, { first, again, period, kilohertz, pause }: Plan, repeats = 0): number {
    const pin = this.pins.get(m) ?? this.first;
    if (pin === undefined) {
      m.world.note('ir send', 'IrSender.begin(pin); yazılmadığı için hiçbir şey gönderilmiyor.', 'Nothing is sent because IrSender.begin(pin); is missing.');
      return 0;
    }
    const all = [...first];
    for (let i = 0; i < repeats; i++) {
      const before = i ? again : first;
      const rest = pause ?? Math.max(0, period - before.reduce((a, b) => a + b, 0));
      // A message ends with the light on, or with the pause after its last bit.
      if (before.length % 2) all.push(rest);
      else all[all.length - 1]! += rest;
      all.push(...again);
    }
    let [place, due] = [0, m.time];
    return repeat(m, () => {
      const lit = place < all.length && place % 2 === 0;
      pulse(m, pin, lit ? 0.33 : 0, kilohertz * 1000);
      if (place >= all.length) return undefined;
      due += all[place++]!;
      return due;
    });
  }
  /** Programs for the first versions name no pin, because the light always sat on pin 3 of the Uno. */
  old(m: Machine, message: readonly number[], kilohertz = 38): number {
    if (this.first === undefined && !this.pins.has(m) && m.world.chip.family === 'avr') this.begin(m);
    return this.send(m, { first: message, again: message, period: 0, kilohertz });
  }
  /** A message for an address and a command, in the language that the program names. */
  words(m: Machine, number: number, address: number, command: number, repeats: number, bits = 0, extra = 0): number {
    const language = LANGUAGES[number] ?? 'UNKNOWN';
    const odd = this.odd.get(m) ?? true;
    const plan = write(language, address, command, bits, !odd, extra);
    if (TOGGLES.includes(language)) this.odd.set(m, !odd);
    if (plan) return this.send(m, plan, repeats);
    m.world.note(`ir write ${language}`, `${nameOf(language)} dili burada gönderilemez. NEC, Onkyo, Apple, Samsung, Sony, LG, JVC, Denon, Sharp, Panasonic, Kaseikyo, RC5 ve RC6 gönderilir. Öteki mesajlar için sendRaw kullan.`, `The language ${nameOf(language)} cannot be sent here. NEC, Onkyo, Apple, Samsung, Sony, LG, JVC, Denon, Sharp, Panasonic, Kaseikyo, RC5 and RC6 can. Use sendRaw for other messages.`);
    return 0;
  }
  /** Lengths from a list of the program. Small numbers of one byte count in steps of 50 microseconds. */
  raw(m: Machine, times: Ref, t: Type, count: number, kilohertz: number, period = 0, repeats = 0): number {
    const one = t.k === 'ptr' ? t.to : t;
    const step = isNum(one) && one.size === 1 ? TICK : 1;
    const first = times.at.slice(times.i, times.i + count).map((n) => Number(n) * step);
    return repeats ? this.send(m, { first, again: first, period: period * 1000, kilohertz }, repeats) : this.old(m, first, kilohertz);
  }
}

export const IR_REMOTE: Library = {
  functions: {
    'void printActiveIRProtocols(HardwareSerial line)': (m: Machine, line: unknown) => print(m, line, 'NEC/NEC2/Onkyo/Apple, Panasonic/Kaseikyo, Denon/Sharp, Sony, RC5, RC6, LG, JVC, Samsung, Universal Pulse Distance Width, Hash '),
    // The small light on the board does not flicker along here.
    'void enableLEDFeedback()': () => undefined,
    'void disableLEDFeedback()': () => undefined,
  },
  classes: {
    IRrecv: RECEIVER,
    IRsend: {
      make: { '()': () => new Sender(), '(int pin)': (_m: Machine, pin: number) => new Sender(pin) },
      methods: {
        'void begin()': (m: Machine, s: Sender) => s.begin(m),
        'void begin(int pin, bool light = false, int lightPin = 0)': (m: Machine, s: Sender, pin: number) => s.begin(m, pin),
        'void sendNEC(uint16_t address, uint8_t command, int repeats)': (m: Machine, s: Sender, address: number, command: number, repeats: number) => s.words(m, LANGUAGES.indexOf('NEC'), address, command, repeats),
        'void sendNEC2(uint16_t address, uint8_t command, int repeats)': (m: Machine, s: Sender, address: number, command: number, repeats: number) => s.words(m, LANGUAGES.indexOf('NEC2'), address, command, repeats),
        'void sendOnkyo(uint16_t address, uint16_t command, int repeats)': (m: Machine, s: Sender, address: number, command: number, repeats: number) => s.words(m, LANGUAGES.indexOf('ONKYO'), address, command, repeats),
        'void sendNEC(unsigned long data, int bits)': (m: Machine, s: Sender, data: number, count: number) => s.old(m, data === 0xffffffff ? NEC_AGAIN : nec(data, true, count)),
        'void sendNECRaw(uint32_t data, int repeats = 0)': (m: Machine, s: Sender, data: number, repeats: number) => s.send(m, { first: nec(data), again: NEC_AGAIN, period: 110_000, kilohertz: 38 }, repeats),
        'void sendNECMSB(uint32_t data, uint8_t bits, bool repeat = false)': (m: Machine, s: Sender, data: number, count: number, again: number) => s.old(m, again ? NEC_AGAIN : nec(data, true, count)),
        'void sendSamsung(uint16_t address, uint16_t command, int repeats)': (m: Machine, s: Sender, address: number, command: number, repeats: number) => s.words(m, LANGUAGES.indexOf('SAMSUNG'), address, command, repeats),
        'void sendSony(uint16_t address, uint8_t command, int repeats, uint8_t bits = 12)': (m: Machine, s: Sender, address: number, command: number, repeats: number, count: number) => s.words(m, LANGUAGES.indexOf('SONY'), address, command, repeats, count),
        'void sendPanasonic(uint16_t address, uint8_t command, int repeats)': (m: Machine, s: Sender, address: number, command: number, repeats: number) => s.words(m, LANGUAGES.indexOf('PANASONIC'), address, command, repeats),
        'void sendKaseikyo_Denon(uint16_t address, uint8_t command, int repeats)': (m: Machine, s: Sender, address: number, command: number, repeats: number) => s.words(m, LANGUAGES.indexOf('KASEIKYO_DENON'), address, command, repeats),
        'void sendKaseikyo_Mitsubishi(uint16_t address, uint8_t command, int repeats)': (m: Machine, s: Sender, address: number, command: number, repeats: number) => s.words(m, LANGUAGES.indexOf('KASEIKYO_MITSUBISHI'), address, command, repeats),
        'void sendKaseikyo_Sharp(uint16_t address, uint8_t command, int repeats)': (m: Machine, s: Sender, address: number, command: number, repeats: number) => s.words(m, LANGUAGES.indexOf('KASEIKYO_SHARP'), address, command, repeats),
        'void sendKaseikyo_JVC(uint16_t address, uint8_t command, int repeats)': (m: Machine, s: Sender, address: number, command: number, repeats: number) => s.words(m, LANGUAGES.indexOf('KASEIKYO_JVC'), address, command, repeats),
        'void sendDenon(uint8_t address, uint8_t command, int repeats)': (m: Machine, s: Sender, address: number, command: number, repeats: number) => s.words(m, LANGUAGES.indexOf('DENON'), address, command, repeats),
        'void sendSharp(uint8_t address, uint8_t command, int repeats)': (m: Machine, s: Sender, address: number, command: number, repeats: number) => s.words(m, LANGUAGES.indexOf('SHARP'), address, command, repeats),
        'void sendJVC(uint8_t address, uint8_t command, int repeats)': (m: Machine, s: Sender, address: number, command: number, repeats: number) => s.words(m, LANGUAGES.indexOf('JVC'), address, command, repeats),
        'void sendLG(uint8_t address, uint16_t command, int repeats)': (m: Machine, s: Sender, address: number, command: number, repeats: number) => s.words(m, LANGUAGES.indexOf('LG'), address, command, repeats),
        'void sendApple(uint8_t address, uint8_t command, int repeats)': (m: Machine, s: Sender, address: number, command: number, repeats: number) => s.words(m, LANGUAGES.indexOf('APPLE'), address, command, repeats),
        'void sendRC5(uint8_t address, uint8_t command, int repeats)': (m: Machine, s: Sender, address: number, command: number, repeats: number) => s.words(m, LANGUAGES.indexOf('RC5'), address, command, repeats),
        'void sendRC6(uint8_t address, uint8_t command, int repeats)': (m: Machine, s: Sender, address: number, command: number, repeats: number) => s.words(m, LANGUAGES.indexOf('RC6'), address, command, repeats),
        'void sendKaseikyo(uint16_t address, uint8_t command, int repeats, uint16_t maker)': (m: Machine, s: Sender, address: number, command: number, repeats: number, maker: number) => s.words(m, LANGUAGES.indexOf('KASEIKYO'), address, command, repeats, 0, maker),
        // Older programs write a message of these languages as one number.
        'void sendRC5(unsigned long data, int bits)': (m: Machine, s: Sender, data: number, count: number) => s.old(m, rc5Raw(2 ** count + data, count + 1).first, 36),
        'void sendRC6(unsigned long data, int bits)': (m: Machine, s: Sender, data: number, count: number) => s.old(m, rc6Raw(data, count).first, 36),
        'void sendLG(unsigned long data, int bits)': (m: Machine, s: Sender, data: number, count: number) => s.old(m, lgRaw(data, count).first),
        'void sendSAMSUNG(unsigned long data, int bits)': (m: Machine, s: Sender, data: number, count: number) => s.old(m, samsungHigh(data, count)),
        // What a receiver has written down goes out as it came in.
        'size_t write(IRData* data, int repeats = 0)': (m: Machine, s: Sender, data: Ref, repeats: number) => {
          const [language, address, command, extra, , bits] = data.at[data.i] as number[];
          return s.words(m, language!, address!, command!, repeats, bits, extra);
        },
        'size_t write(int language, uint16_t address, uint16_t command, int repeats = 0)': (m: Machine, s: Sender, language: number, address: number, command: number, repeats: number) => s.words(m, language, address, command, repeats),
        'void sendPulseDistanceWidth(uint8_t kilohertz, uint16_t headOn, uint16_t headOff, uint16_t oneOn, uint16_t oneOff, uint16_t zeroOn, uint16_t zeroOff, uint32_t data, uint8_t bits, uint8_t flags, uint16_t period, int repeats)': (m: Machine, s: Sender, kilohertz: number, ...rest: number[]) =>
          s.send(m, free(kilohertz, rest.slice(0, 6), rest[6]!, rest[7]!, rest[8]!, rest[9]!), rest[10]),
        'void sendSony(unsigned long data, int bits)': (m: Machine, s: Sender, data: number, count: number) => s.old(m, sony(data, count, true), 40),
        'void sendRaw(any times, uint16_t count, uint8_t kilohertz)': (m: Machine, s: Sender, times: Ref, t: Type, count: number, kilohertz: number) => s.raw(m, times, t, count, kilohertz),
        'void sendRaw(any times, uint16_t count, uint8_t kilohertz, uint16_t period, int repeats)': (m: Machine, s: Sender, times: Ref, t: Type, count: number, kilohertz: number, period: number, repeats: number) => s.raw(m, times, t, count, kilohertz, period, repeats),
      },
    },
  },
  objects: { IrReceiver: ['IRrecv', () => new Receiver(-1)], IrSender: ['IRsend', () => new Sender()] },
  code: `const int RAW_BUFFER_LENGTH = 200;
enum decode_type_t { ${LANGUAGES.join(', ')} };
struct IRData { decode_type_t protocol; uint16_t address; uint16_t command; uint16_t extra; uint32_t decodedRawData; uint16_t numberOfBits; uint8_t flags; uint16_t rawlen; uint16_t initialGapTicks; };
struct decode_results { decode_type_t decode_type; uint16_t address; uint16_t command; uint32_t value; int bits; uint16_t rawlen; bool overflow; };`,
  constants: { ENABLE_LED_FEEDBACK: ['bool', 1], DISABLE_LED_FEEDBACK: ['bool', 0], USE_DEFAULT_FEEDBACK_LED_PIN: 0, IRDATA_FLAGS_EMPTY: 0, IRDATA_FLAGS_IS_REPEAT: 1, IRDATA_FLAGS_IS_AUTO_REPEAT: 2, IRDATA_FLAGS_PARITY_FAILED: 4, IRDATA_FLAGS_TOGGLE_BIT: 8, IRDATA_FLAGS_EXTRA_INFO: 16, IRDATA_FLAGS_IS_LSB_FIRST: 0, NO_REPEATS: 0, MICROS_PER_TICK: TICK, RECORD_GAP_MICROS: 8000, PROTOCOL_IS_LSB_FIRST: 0, PROTOCOL_IS_MSB_FIRST: 128, IRDATA_FLAGS_WAS_OVERFLOW: 64, IRDATA_FLAGS_IS_MSB_FIRST: 128, NEC_REPEAT_PERIOD: ['uint32_t', 110_000], REPEAT: ['uint32_t', 0xffffffff] },
};

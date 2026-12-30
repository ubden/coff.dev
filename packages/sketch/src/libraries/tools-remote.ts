import { SerialLine, digital, mode, pulse, takes } from '../core.ts';
import { IrReceiver } from '../devices/tools-remote.ts';
import type { LibClass, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';

/** Names of the languages that remote controls speak, by their numbers. */
const LANGUAGES = ['UNKNOWN', 'PULSE_WIDTH', 'PULSE_DISTANCE', 'APPLE', 'DENON', 'JVC', 'LG', 'NEC', 'NEC2', 'ONKYO', 'PANASONIC', 'KASEIKYO', 'KASEIKYO_DENON', 'KASEIKYO_SHARP', 'KASEIKYO_JVC', 'KASEIKYO_MITSUBISHI', 'RC5', 'RC6', 'RC6A', 'SAMSUNG', 'SAMSUNGLG', 'SAMSUNG48', 'SHARP', 'SONY', 'BANG_OLUFSEN', 'BOSEWAVE', 'LEGO_PF', 'MAGIQUEST', 'WHYNTER', 'MARANTZ', 'FAST', 'OPENLASIR', 'OTHER'];
const NEC = LANGUAGES.indexOf('NEC');
const REPEAT = 1;
const hex = (n: number): string => `0x${n.toString(16).toUpperCase()}`;

/** The four bytes of a message, the first one sent in the lowest place. */
const codeOf = (command: number): number => ((0xff00 | (command << 16) | ((~command & 255) << 24)) >>> 0);
/** The same bits written the other way round, which older programs know. */
function turned(code: number): number {
  let out = 0;
  for (let i = 0; i < 32; i++) out = out * 2 + ((code >>> i) & 1);
  return out;
}

interface State {
  pin: number;
  begun: boolean;
  /** Messages that begin before this moment are over for the program, in seconds of the board. */
  after: number;
  /** The last one. The program can still look at it after `resume`. */
  last: { command: number; repeat: boolean; gap: number } | undefined;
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
    if (!frame) return false;
    s.last = { command: frame.command, repeat: frame.repeat, gap: Math.round((frame.from - s.end) * 1e6) };
    s.full = true;
    s.end = frame.to;
    s.after = frame.to;
    s.again = 0;
    takes(m, 400, 8);
    return true;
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
    return [NEC, 0, held.command, 0, held.repeat ? 0 : codeOf(held.command), held.repeat ? 0 : 32, held.repeat ? REPEAT : 0, held.repeat ? 4 : 68, Math.min(65535, Math.round(held.gap / 50))];
  }

  /** The old way: everything in one number. */
  old(m: Machine, to: Ref): boolean {
    if (!this.decode(m)) return false;
    const held = this.of(m).last!;
    const value = held.repeat ? 0xffffffff : turned(codeOf(held.command));
    to.at[to.i] = [NEC, 0, held.command, value, held.repeat ? 0 : 32, held.repeat ? 4 : 68, 0];
    return true;
  }

  /** `Protocol=NEC Address=0x0 Command=0xC …`, as the library writes it. */
  text(gap: boolean): string {
    const held = this.now?.last;
    if (!held) return 'Protocol=UNKNOWN 0 bits (incl. gap and start) received';
    return `Protocol=NEC Address=0x0 Command=${hex(held.command)} ${held.repeat ? `Repeat${gap ? ` gap=${held.gap}us` : ''}` : `Raw-Data=${hex(codeOf(held.command))} 32 bits LSB first`}`;
  }
  /** How long the light was on (+) and off (-), in microseconds. */
  get timing(): string {
    const held = this.now?.last;
    if (!held) return '';
    const code = codeOf(held.command);
    const bits = held.repeat ? [] : Array.from({ length: 32 }, (_, i) => ` + 550,-${(code >>> i) & 1 ? '1700' : ' 550'}`);
    const rows = Array.from({ length: bits.length / 8 }, (_, i) => `${bits.slice(i * 8, i * 8 + 8).join('')}\r\n`).join('');
    return `rawData[${held.repeat ? 4 : 68}]: \r\n -${Math.min(3276750, held.gap)}\r\n +9000,-${held.repeat ? 2250 : 4500}\r\n${rows} + 550\r\n`;
  }
  get usage(): string {
    const held = this.now?.last;
    return !held || held.repeat ? '' : `Send with: IrSender.sendNEC(0x0, ${hex(held.command)}, <numberOfRepeats>);\r\n`;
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
    'text getProtocolString()': (_m: Machine, r: Receiver) => LANGUAGES[(r.data[0] as number) ?? 0],
    'void printIRResultShort(HardwareSerial line, bool gap = true)': (m: Machine, r: Receiver, line: unknown, gap: number) => print(m, line, `${r.text(!!gap)}\r\n`),
    'void printIRResultMinimal(HardwareSerial line)': (m: Machine, r: Receiver, line: unknown) => {
      const [language, , command, , code, , flags] = r.data as number[];
      print(m, line, `P=${language} A=0x0 C=${hex(command!)} Raw=${hex(code!)}${flags! & REPEAT ? ' R' : ''}`);
    },
    'void printIRResultRawFormatted(HardwareSerial line, bool us = true)': (m: Machine, r: Receiver, line: unknown) => print(m, line, r.timing),
    'void printIRSendUsage(HardwareSerial line)': (m: Machine, r: Receiver, line: unknown) => print(m, line, r.usage),
  },
  fields: { 'IRData decodedIRData': (r: Receiver) => r.data },
};

/** Sends light that nobody sees here. The pin flickers as long as the real one would. */
class Sender {
  private readonly pins = new WeakMap<Machine, number>();
  private readonly first: number | undefined;
  constructor(pin?: number) {
    this.first = pin;
  }
  begin(m: Machine, pin: number): void {
    this.pins.set(m, pin);
    mode(m, pin, 'out');
  }
  send(m: Machine, repeats: number): number {
    const pin = this.pins.get(m) ?? this.first;
    if (pin === undefined) {
      m.world.note('ir send', 'IrSender.begin(pin); yazılmadığı için hiçbir şey gönderilmiyor.', 'Nothing is sent because IrSender.begin(pin); is missing.');
      return 0;
    }
    // Light and dark for 67.5 ms, then the short form each 110 ms.
    const parts = Array.from({ length: Math.max(0, repeats) + 1 }, (_, i) => [i * 110_000, i ? 11_800 : 67_500] as const);
    const start = m.time;
    const end = start + parts.at(-1)![0] + parts.at(-1)![1];
    const lit = (): boolean => parts.some(([from, long]) => m.time - start >= from && m.time - start < from + long);
    let now = true;
    pulse(m, pin, 0.33, 38_000);
    m.wait = {
      until: Infinity,
      each: 500,
      test: () => {
        if (m.time >= end) {
          pulse(m, pin, 0);
          return 0;
        }
        const next = lit();
        if (next !== now) pulse(m, pin, next ? 0.33 : 0, 38_000);
        now = next;
        return undefined;
      },
    };
    return 0;
  }
}

export const IR_REMOTE: Library = {
  functions: { 'void printActiveIRProtocols(HardwareSerial line)': (m: Machine, line: unknown) => print(m, line, 'NEC/NEC2/Onkyo/Apple, ') },
  classes: {
    IRrecv: RECEIVER,
    IRsend: {
      make: { '()': () => new Sender(), '(int pin)': (_m: Machine, pin: number) => new Sender(pin) },
      methods: {
        'void begin(int pin, bool light = false, int lightPin = 0)': (m: Machine, s: Sender, pin: number) => s.begin(m, pin),
        'void sendNEC(uint16_t address, uint8_t command, int repeats)': (m: Machine, s: Sender, _address: number, _command: number, repeats: number) => s.send(m, repeats),
      },
    },
  },
  objects: { IrReceiver: ['IRrecv', () => new Receiver(-1)], IrSender: ['IRsend', () => new Sender()] },
  code: `enum decode_type_t { ${LANGUAGES.join(', ')} };
struct IRData { decode_type_t protocol; uint16_t address; uint16_t command; uint16_t extra; uint32_t decodedRawData; uint16_t numberOfBits; uint8_t flags; uint16_t rawlen; uint16_t initialGapTicks; };
struct decode_results { decode_type_t decode_type; uint16_t address; uint16_t command; uint32_t value; int bits; uint16_t rawlen; bool overflow; };`,
  constants: { ENABLE_LED_FEEDBACK: ['bool', 1], DISABLE_LED_FEEDBACK: ['bool', 0], USE_DEFAULT_FEEDBACK_LED_PIN: 0, IRDATA_FLAGS_EMPTY: 0, IRDATA_FLAGS_IS_REPEAT: 1, IRDATA_FLAGS_IS_AUTO_REPEAT: 2, IRDATA_FLAGS_PARITY_FAILED: 4, IRDATA_FLAGS_TOGGLE_BIT: 8, IRDATA_FLAGS_EXTRA_INFO: 16, IRDATA_FLAGS_WAS_OVERFLOW: 64, IRDATA_FLAGS_IS_MSB_FIRST: 128, NEC_REPEAT_PERIOD: ['uint32_t', 110_000], REPEAT: ['uint32_t', 0xffffffff] },
};

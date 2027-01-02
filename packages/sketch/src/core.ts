import { charsText } from './compile.ts';
import { decimals, evenly } from './decimals.ts';
import { C } from './core-c.ts';
import { Ws2812 } from './devices/lights.ts';
import { pulsesTo } from './devices/own.ts';
import { exactly, long } from './exact.ts';
import { copyBytes, fillBytes } from './libraries/radio-bytes.ts';
import type { Functions, Library } from './library.ts';
import { analogPin, FnRef, Ref, type Chip, type Machine, type SerialPins } from './machine.ts';
import { SORTS } from './sorting.ts';
import { isChars, isNum, type Type } from './types.ts';
import { formatOf, FORMATS, PLAIN, type Ear } from './uart.ts';

/** Lets the circuit go on for a while. The program goes on with what `then` gives. */
export function after(m: Machine, us: number, then: () => unknown): number {
  const until = m.time + us;
  m.wait = { until, test: () => (m.time >= until ? then() : undefined) };
  return 0;
}

/** An object that the program uses by its name, such as Serial. Undefined when it never does. */
export const byName = <T>(m: Machine, kind: abstract new (...values: never[]) => T, fits: (one: T) => boolean = () => true): T | undefined => m.code.consts.find((c): c is T => c instanceof kind && fits(c as T));

/** Microseconds for one call: on the small chips, on the fast ones. */
export const takes = (m: Machine, avr: number, fast = avr / 25): void => {
  m.time += m.world.chip.kind === 'avr' ? avr : fast;
};

/** The text of any value, as print shows it. */
export function show(m: Machine, v: unknown, t: Type, base?: number): string {
  if (t.k === 'string') return v as string;
  if (isChars(t)) return charsText(m, v);
  if (isNum(t)) {
    const n = v as number;
    if (t.float) return decimals(n, base ?? 2);
    if (t.name === 'char' && base === undefined) return String.fromCharCode(n & 255);
    if (base === undefined || base === 10) return String(n);
    if (base === 0) return String.fromCharCode(n & 255);
    return (n < 0 ? n + 2 ** (Math.max(4, t.size) * 8) : n).toString(Math.max(2, Math.min(36, base))).toUpperCase();
  }
  const o = v as { toText?: () => string } | undefined;
  if (o?.toText) return o.toText();
  return m.stop('Bu değer yazdırılamaz.', 'This value cannot be printed.');
}

/** Fills in a pattern such as "%02d:%02d". `values`: each one followed by its type. */
/** Lists of a program lie nowhere, but `%p` has to show something: each one gets a number like those of the real memory. */
const homes = new WeakMap<object, number>();
let fresh = 0x3ffb2000;
const placeOf = (m: Machine, v: unknown, t: Type): number => {
  if (typeof v === 'number') return v;
  if (v instanceof FnRef) return 0x400d6000 + v.fn * 32;
  if (!(v instanceof Ref)) return 0;
  const list = v.at as unknown as object;
  let place = homes.get(list);
  if (place === undefined) {
    homes.set(list, (place = fresh));
    fresh += 16 * Math.ceil((4 * Math.min((list as ArrayLike<unknown>).length || 1, 1024) + 8) / 16);
    if (fresh > 0x3fff0000) fresh = 0x3ffb2000;
  }
  const at = place + v.i * (t.k === 'ptr' && isNum(t.to) ? t.to.size : 4);
  return m.world.chip.kind === 'avr' ? 0x100 + ((at - 0x3ffb2000) % 0x700) : at;
};

export function format(m: Machine, pattern: string, values: unknown[]): string {
  let i = 0;
  const next = (): [unknown, Type] => {
    if (i >= values.length) return m.stop(`"${pattern}" içinde verilenden çok % işareti var.`, `"${pattern}" has more % signs than there are values.`);
    i += 2;
    return [values[i - 2], values[i - 1] as Type];
  };
  return pattern.replace(/%([-+ 0#]*)(\*|\d+)?(?:\.(\*|\d+))?(hh|h|ll|l|z|j|t|L)?([diuxXocsfFeEgGp%])|%/g, (all, flags: string | undefined, width: string | undefined, places: string | undefined, size: string | undefined, kind: string | undefined) => {
    if (kind === undefined) return all;
    if (kind === '%') return '%';
    const wide = width === '*' ? Number(next()[0]) : Number(width ?? 0);
    const digits = places === '*' ? Number(next()[0]) : places === undefined ? undefined : Number(places);
    const [v, t] = next();
    let out: string;
    let sign = '';
    if (kind === 's') {
      if (t.k !== 'string' && !isChars(t)) m.stop('"%s" bir metin ister. Sayılar için %d yaz.', '"%s" needs a text. Write %d for numbers.');
      if (t.k === 'string') m.world.note('%s', '"%s" ile String yazdırılmaz: sonuna .c_str() ekle. Burada çalışır, gerçek kartta bozuk harfler çıkar.', 'A String does not go with "%s": add .c_str() behind it. It works here but prints rubbish on a real board.');
      // `%.*s` takes so many letters and needs no zero behind them.
      const letters = digits === undefined || !(v instanceof Ref) ? undefined : (v.at.slice(v.i, v.i + digits) as number[]);
      if (letters && !letters.includes(0)) out = String.fromCharCode(...letters.map((c) => c & 255));
      else out = v === 0 && m.world.chip.kind !== 'avr' ? '(null)' : show(m, v, t);
      if (digits !== undefined) out = out.slice(0, digits);
    } else if (kind === 'p') out = `0x${placeOf(m, v, t).toString(16)}`;
    else if (typeof v !== 'number') return m.stop(`"%${kind}" bir sayı ister.`, `"%${kind}" needs a number.`);
    else if (kind === 'c') out = String.fromCharCode(v & 255);
    else if ('fFeEgG'.includes(kind)) {
      // The small boards leave this out to save room.
      if (m.world.chip.family === 'avr') {
        m.world.note('%f', `Uno gibi küçük kartlarda "%${kind}" yerine yalnız ? çıkar: yer kazanmak için ondalıklı sayılar bırakılmıştır. Önce dtostrf(sayı, 4, 1, metin); ile metne çevir, sonra %s yaz.`, `On small boards such as the Uno "%${kind}" only gives a ?: numbers with a decimal point are left out to save room. Make a text of it with dtostrf(number, 4, 1, text); first and write %s.`);
        return '?';
      }
      if (m.world.chip.set?.noFloats) {
        m.world.note('%f', `Bu kartın küçük C kütüphanesi "%${kind}" yerine hiçbir şey yazmaz. Kartın ayarlarında C kütüphanesi için "Newlib Nano + Float Printf" seç ya da sayıyı Serial.print ile yazdır.`, `The small C library of this board writes nothing in place of "%${kind}". Choose "Newlib Nano + Float Printf" as the C library in the options of the board, or print the number with Serial.print.`);
        return '';
      }
      if (v < 0) sign = '-';
      const a = Math.abs(v);
      out = 'fF'.includes(kind) ? evenly(a, digits ?? 6) : 'eE'.includes(kind) ? a.toExponential(digits ?? 6).replace(/e([+-])(\d)$/, 'e$10$2') : String(Number(a.toPrecision(digits || 6)));
      if (kind === 'E' || kind === 'G') out = out.toUpperCase();
    } else {
      // `hh` and `h` take one or two bytes of the number.
      const cut = size === 'hh' ? 24 : size === 'h' ? 16 : 0;
      const whole = isNum(t) && t.float ? 0 : !cut ? v : 'di'.includes(kind) ? (v << cut) >> cut : (v << cut) >>> cut;
      if (whole < 0 && 'di'.includes(kind)) sign = '-';
      const a = whole < 0 && !'di'.includes(kind) ? whole + 2 ** (Math.max(m.world.chip.kind === 'avr' ? 2 : 4, isNum(t) ? t.size : 4) * 8) : Math.abs(whole);
      const all = exactly(a) ?? a;
      out = kind === 'x' ? all.toString(16) : kind === 'X' ? all.toString(16).toUpperCase() : kind === 'o' ? all.toString(8) : String(all);
      if (digits !== undefined) out = out.padStart(digits, '0');
      if (flags!.includes('#') && a) out = (kind === 'x' ? '0x' : kind === 'X' ? '0X' : kind === 'o' ? '0' : '') + out;
    }
    if (!sign && 'difFeEgG'.includes(kind)) sign = flags!.includes('+') ? '+' : flags!.includes(' ') ? ' ' : '';
    if (flags!.includes('-')) return (sign + out).padEnd(wide);
    const zero = flags!.includes('0') && kind !== 's' && kind !== 'c' && !(digits !== undefined && 'dixXou'.includes(kind));
    return zero ? sign + out.padStart(wide - sign.length, '0') : (sign + out).padStart(wide);
  });
}

/** Bytes that a text may go beyond its list before the program stops. */
const SPILL = 8;
/** Writes a text with the zero at its end into a list. */
export function putChars(m: Machine, to: unknown, text: string, room = Infinity): void {
  if (!(to instanceof Ref)) return m.stop('Metnin yazılacağı yer yok (nullptr).', 'There is no place for the text (nullptr).');
  const cut = text.slice(0, Math.max(0, room - 1));
  if (room <= 0) return;
  const over = to.i + cut.length + 1 - to.at.length;
  // A few bytes too many land on what lies behind the list. On a real board that often goes unnoticed for a long time.
  if (over > 0 && over <= SPILL && to.at instanceof Array)
    m.world.note('text spills', `Metin sığmıyor: ${cut.length} harf ve sonundaki sıfır için ${cut.length + 1} yer gerekir, listede ${to.at.length - to.i} yer var. Gerçek kartta arkasındaki değişkenler bozulabilir, listeyi büyüt.`, `The text does not fit: ${cut.length} characters and the zero at the end need ${cut.length + 1} places, the list has ${to.at.length - to.i}. On a real board this can spoil the variables behind it, so make the list larger.`);
  else if (over > 0) m.stop(`Metin sığmıyor: ${cut.length} harf ve sonundaki sıfır için ${cut.length + 1} yer gerekir, listede ${to.at.length - to.i} yer var.`, `The text does not fit: ${cut.length} characters and the zero at the end need ${cut.length + 1} places, the list has ${to.at.length - to.i}.`);
  const signed = m.world.chip.kind === 'avr';
  for (let i = 0; i < cut.length; i++) to.at[to.i + i] = signed ? (cut.charCodeAt(i) << 24) >> 24 : cut.charCodeAt(i);
  to.at[to.i + cut.length] = 0;
}

const whole = (text: string): number => {
  const m = /^\s*([+-]?\d+)/.exec(text);
  return m ? Number(m[1]) : 0;
};
const real = (text: string): number => {
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(text);
  return m ? Number(m[1]) : 0;
};

/** What the program sends with Serial does not reach the computer, because of the options of the board. */
function away(m: Machine): void {
  if (m.world.chip.set!.monitor! < 0) m.world.note('monitor', 'Serial yazıları TX ve RX pinlerine gidiyor, USB kablosundan bir şey gelmiyor. Kartın ayarlarında "Açılışta USB seri hattı" kapalı: aç ya da o pinlere bir USB çeviricisi bağla.', 'The text of Serial goes to the pins TX and RX, and nothing comes out of the USB cable. "USB CDC on boot" is off in the options of the board: switch it on, or wire a USB adapter to those pins.');
  else m.world.note('monitor', 'Serial artık çipin kendi USB hattına gidiyor, ama bu kartın USB girişi başka bir çipe bağlı. Ekranda görmek için Serial0 yaz ya da kartın ayarlarında "Açılışta USB seri hattı" seçeneğini kapat.', 'Serial goes to the USB port of the chip now, but the USB socket of this board leads to another chip. Write Serial0 to see it here, or switch "USB CDC on boot" off in the options of the board.');
}

/** A serial line: to the computer, over two pins of the board, or both. */
export class SerialLine {
  baud = 0;
  timeout = 1000;
  /** Bits, check bit and stop bits of each byte. */
  format = PLAIN;
  /** Moment at which the last byte has left. */
  private done = 0;
  /** Number of the line on its chip. The first one goes to the computer. */
  protected readonly number: number;
  protected pins: SerialPins | undefined;
  protected ear: Ear | undefined;

  constructor(number = 0, pins?: SerialPins) {
    this.number = number;
    this.pins = pins;
  }

  /** As the program calls it. */
  protected get name(): string {
    return this.number ? `Serial${this.number}` : 'Serial';
  }

  /** `pins`: other ones than the usual pins of this line. */
  begin(m: Machine, baud: number, pins?: SerialPins): void {
    const { bus, chip } = m.world;
    this.baud = baud;
    this.done = m.time;
    this.pins = pins ?? this.pins ?? chip.uarts[this.number];
    if (this.number && !this.pins) m.world.note(`serial pins ${this.number}`, `${this.name} için pinleri de yaz: ${this.name}.begin(${baud}, SERIAL_8N1, RX, TX);`, `${this.name} needs its pins as well: ${this.name}.begin(${baud}, SERIAL_8N1, RX, TX);`);
    if (!this.pins) return;
    const { rx, tx } = this.pins;
    this.ear = bus.listen(rx, baud, this.room(m), this.format);
    bus.crossed?.(rx, tx);
    // The line rests at 1.
    if (bus.wired(tx)) m.world.drive(tx, 'high');
  }

  /** Byte times of silence after which the ESP32 says that a message is over (HardwareSerial.cpp). */
  quiet = 1;
  private place: number | undefined;
  /** Calls a function when something came, as the ESP32 can. `end`: only when the message is over. */
  tell(m: Machine, fn: FnRef | undefined, end = false): void {
    if (m.world.chip.family !== 'esp32') return m.stop(`${this.name}.onReceive() yalnız ESP32 kartlarında var. Burada loop() içinde if (${this.name}.available()) ile bak ya da ${this.number ? `serialEvent${this.number}` : 'serialEvent'}() fonksiyonu yaz.`, `Only boards with an ESP32 have ${this.name}.onReceive(). Here, look with if (${this.name}.available()) in loop(), or write a function ${this.number ? `serialEvent${this.number}` : 'serialEvent'}().`);
    forget(m, this.place);
    if (!fn) return void (this.place = undefined);
    let [had, fresh, since] = [0, 0, 0];
    this.place = background(m, () => {
      const n = this.inbox(m).length;
      if (n > had) [fresh, since] = [fresh + n - had, m.time];
      had = n;
      // The core lets the chip speak up after 1 byte at slow speeds and after 120 at fast ones.
      if (!fresh || (m.time - since < (this.quiet * this.format.bits * 1e6) / (this.baud || 1) && (end || fresh < (this.baud > 57600 ? 120 : 1)))) return;
      fresh = 0;
      m.call(fn);
    });
  }

  end(m: Machine): void {
    if (this.pins && this.ear) m.world.bus.leave(this.pins.rx);
    this.baud = 0;
    this.ear = undefined;
  }

  /** Its pins, or those that it usually has. */
  at(m: Machine): SerialPins {
    return this.pins ?? m.world.chip.uarts[this.number] ?? { rx: -1, tx: -1 };
  }
  /** The next `begin` uses these pins. */
  choose(pins: SerialPins): void {
    this.pins = pins;
  }

  /** Bytes that wait for the program at most, when it wants another number of them than usual. */
  most: number | undefined;
  protected room(m: Machine): number {
    return this.most ?? (m.world.chip.kind === 'avr' ? 64 : 256);
  }

  write(m: Machine, bytes: string): number {
    if (!this.baud) {
      if (this.number) m.world.note(`begin ${this.name}`, `${this.name}.begin(9600); yazılmadığı için hiçbir şey gönderilmiyor.`, `Nothing is sent because ${this.name}.begin(9600); is missing.`);
      else m.world.note('begin', 'Serial.begin(9600); yazılmadığı için hiçbir yazı bilgisayara gitmiyor.', 'Nothing reaches the computer because Serial.begin(9600); is missing.');
      return bytes.length;
    }
    takes(m, 2 + bytes.length * 1.5);
    // 64 bytes wait on their own. More than that, and the program has to wait too.
    const each = (this.format.bits * 1e6) / this.baud;
    const from = Math.max(this.done, m.time);
    if (this.pins) m.world.bus.say(this.pins.tx, bytes, this.baud, (from - m.time) / 1e6, this.format);
    this.done = from + bytes.length * each;
    m.time = Math.max(m.time, this.done - this.ahead(m) * each);
    const { set } = m.world.chip;
    if (this.number === (set?.monitor ?? 0)) m.world.print(bytes, this.pins && this.baud);
    else if (!this.number) away(m);
    return bytes.length;
  }

  /** Bytes that leave on their own while the program goes on. */
  protected ahead(_m: Machine): number {
    return 64;
  }

  /** Bytes that the program has not read yet. What it reads it takes out of the list. */
  inbox(m: Machine): number[] {
    const { world } = m;
    const { ear } = this;
    const typed = this.number === (world.chip.set?.monitor ?? 0);
    if (!ear) return typed ? world.inbox : [];
    const bytes = ear.bytes();
    if (ear.odd !== undefined) {
      const [mine, other] = [this.baud, ear.odd];
      world.note(`speed ${this.name}`, `Karşı taraf ${other} hızında konuşuyor, ${this.name} ise ${mine} hızında dinliyor: harfler bozuk gelir. İki hız aynı olmalı.`, `The other side talks at ${other} baud, but ${this.name} listens at ${mine}: the letters come out wrong. Both need the same speed.`);
    } else if (ear.strange) {
      const [mine, other] = [this.format.name, ear.strange.name];
      world.note(`format ${this.name}`, `Karşı taraf baytları ${other} biçiminde yolluyor, ${this.name} ise ${mine} bekliyor: harfler bozuk gelir ya da kaybolur. ${this.name}.begin(…) içindeki biçim iki tarafta aynı olmalı.`, `The other side sends its bytes as ${other}, but ${this.name} expects ${mine}: letters come out wrong or get lost. Both need the same format in ${this.name}.begin(…).`);
    }
    if (!typed) return bytes;
    world.inbox.push(...bytes.splice(0));
    return world.inbox;
  }

  /** Seconds until the next byte is there, as far as anybody is sending. */
  get soon(): number {
    return this.ear?.soon ?? Infinity;
  }

  flush(m: Machine): void {
    m.time = Math.max(m.time, this.done);
  }
}

/** When the last letter of such a chip has left. */
const sent = new WeakMap<Machine, number>();
/** Text for the computer from a chip that opens its first serial line on its own, as the ESP32 does with 115200. */
export function toConsole(m: Machine, text: string): number {
  const line = byName(m, SerialLine, (one) => one.baud > 0);
  if (line) return line.write(m, text);
  takes(m, 2 + text.length * 1.5);
  // 128 letters wait in the chip. For more than that the program stands still.
  const each = (PLAIN.bits * 1e6) / 115_200;
  const done = Math.max(sent.get(m) ?? 0, m.time) + text.length * each;
  sent.set(m, done);
  m.time = Math.max(m.time, done - 128 * each);
  m.world.print(text, 115_200);
  return text.length;
}

/** Something that bytes come out of, one after the other. */
interface Source {
  timeout: number;
  inbox(m: Machine): number[];
}
/**
 * Takes something out of what has come. `take` gives nothing while it needs more, and gets `late` as
 * true when no byte came for as long as the program wants to wait.
 */
function gather(m: Machine, s: Source, take: (box: number[], late: boolean) => unknown): unknown {
  let [count, since] = [-1, m.time];
  const test = () => {
    const box = s.inbox(m);
    if (box.length !== count) since = m.time;
    const found = take(box, m.time - since >= s.timeout * 1000);
    count = box.length;
    return found;
  };
  const now = test();
  if (now === undefined) m.wait = { until: Infinity, each: 1000, test };
  return now ?? 0;
}
const letters = (bytes: number[]) => String.fromCharCode(...bytes);


const LETTER: Record<string, RegExp> = { isAlpha: /[A-Za-z]/, isAlphaNumeric: /[A-Za-z0-9]/, isDigit: /[0-9]/, isHexadecimalDigit: /[0-9A-Fa-f]/, isLowerCase: /[a-z]/, isUpperCase: /[A-Z]/, isPunct: /[!-/:-@[-`{-~]/, isSpace: /[ \f\n\r\t\v]/, isWhitespace: /[ \t]/, isAscii: /[\x00-\x7f]/, isControl: /[\x00-\x1f\x7f]/, isGraph: /[!-~]/, isPrintable: /[ -~]/ };

/** The pin with this number. Tells when the board has none. */
function pin(m: Machine, n: number) {
  const p = m.world.chip.pins.get(n);
  if (!p) m.world.note(`pin ${n}`, `Bu kartta ${n} numaralı pin yok ya da dışarı çıkmıyor.`, `This board has no pin ${n}, or it does not lead outside.`);
  return p;
}

/** Pins that can only be inputs and have no resistor inside. */
export const onlyListens = (m: { world: { chip: Chip } }, n: number): boolean => (m.world.chip.model === 'esp32' && n >= 34) || (m.world.chip.model === 'esp32-s2' && n === 46);

/** `drain`: an output that only pulls down and lets go. */
export type PinWay = 'in' | 'up' | 'down' | 'out' | 'drain';

/** More modes than INPUT, OUTPUT and INPUT_PULLUP, by the kind of chip. An AVR has none. */
export const WAYS: Record<Chip['family'], Record<string, number>> = {
  avr: {},
  esp32: { INPUT_PULLDOWN: 9, OUTPUT_OPEN_DRAIN: 19 },
  esp8266: { INPUT_PULLDOWN_16: 9, OUTPUT_OPEN_DRAIN: 19 },
  rp2040: { INPUT_PULLDOWN: 9, OUTPUT_OPENDRAIN: 19 },
  linux: {},
  microbit: {},
  other: { INPUT_PULLDOWN: 9 },
};

/** What a number means that a program gives to pinMode. Some programs for the ESP32 write 1, 3, 5 and 9 as they stand in its registers. */
export function wayOf(m: Machine, n: number, v: number): PinWay {
  const way = v === 1 || v === 3 ? 'out' : v === 2 || v === 5 ? 'up' : v === 9 || v === 10 ? 'down' : v === 19 ? 'drain' : 'in';
  const { family, model } = m.world.chip;
  const say = (tr: string, en: string): PinWay => {
    m.world.note(`pull ${n}`, tr, en);
    return 'in';
  };
  if ((way === 'out' || way === 'drain') && onlyListens(m, n)) return say(`${n} numaralı pin yalnız giriş olabilir. Çıkış için başka bir pin seç.`, `Pin ${n} can only be an input. Choose another pin for an output.`);
  if (way !== 'up' && way !== 'down') return way;
  if (onlyListens(m, n)) return say(`${n} numaralı pinin içinde direnç yok, pinMode burada yalnız INPUT yapar. Dışarıdan bir direnç tak ya da başka bir pin seç.`, `Pin ${n} has no resistor inside, so pinMode only makes it an INPUT. Add a resistor outside, or choose another pin.`);
  if (way === 'down' && family === 'esp8266' && n !== 16) return say(`Bu çipte aşağı çeken direnç yalnız 16 numaralı pinde (D0) var. ${n} için pinle GND arasına 10 kΩ direnç koy.`, `On this chip only pin 16 (D0) has a resistor to ground. For pin ${n}, put one of 10 kΩ between the pin and GND.`);
  if (way === 'down' && model.startsWith('ra4m1')) return say(`Bu kartın çipinde aşağı çeken direnç yok, INPUT_PULLDOWN burada INPUT gibi davranır. Pinle GND arasına 10 kΩ direnç koy.`, `The chip of this board has no resistor to ground, so INPUT_PULLDOWN does the same as INPUT. Put a resistor of 10 kΩ between the pin and GND.`);
  return way;
}

/** What each pin was told: what a program can ask for, kept for each machine. */
interface PinMemory {
  mode: Map<number, PinWay>;
  high: Map<number, number>;
  readBits?: number;
  writeBits: number;
  /** The value for always on, and the waves in a second, where a program can choose them. */
  writeTop?: number;
  writeHertz?: number;
  /** `values`: what the function gets. `mode`: see `watch`. */
  interrupts: Map<number, { fn: FnRef; values?: unknown[]; mode: number; last: 0 | 1 }>;
  tones: Map<number, number>;
  seed: number | undefined;
  /** Pins whose PWM a library took away for its own use, with the name of the library. */
  taken: Map<number, string>;
  /** The software serial line that listens. */
  listening?: SerialLine | undefined;
  /** On the small chips: what analogWrite gave to each pin, until the program works with their timers itself. On the others its share of a 1. */
  waves: Map<number, number>;
  timers?: PinTimers;
  /** Volts that analogRead takes for the largest number. `pin`: those on AREF. */
  against?: number | 'pin' | undefined;
  /** Microseconds of one measurement, and whether the converter is on. */
  converter?: { us: number; on: boolean };
  /** How fast millis() counts, when the program changed the timer behind it. */
  clock?: { at: number; was: number; pace: number };
}
/** The timers of a small chip behind its PWM pins. */
export interface PinTimers {
  /** analogWrite: false when the pin has no timer. */
  give(n: number, value: number): boolean;
  /** digitalWrite takes the pin back. */
  free(n: number): void;
  /** The pin has become an output. */
  renew(n: number): void;
}
const memories = new WeakMap<Machine, PinMemory>();
export function memory(m: Machine): PinMemory {
  let k = memories.get(m);
  if (!k) memories.set(m, (k = { mode: new Map(), high: new Map(), writeBits: 8, interrupts: new Map(), tones: new Map(), seed: undefined, taken: new Map(), waves: new Map() }));
  return k;
}

/** Microseconds as millis() and micros() count them. */
export function counted(m: Machine): number {
  const { clock } = memory(m);
  return clock ? clock.was + (m.time - clock.at) * clock.pace : m.time;
}
/** From now on they count this much faster than the time really goes by. */
export function setPace(m: Machine, pace: number): void {
  const k = memory(m);
  if ((k.clock?.pace ?? 1) !== pace) k.clock = { was: counted(m), at: m.time, pace };
}

/** Sends one colour to the light on a pin. False when there is none with power. */
export function sendColor(m: Machine, n: number, r: number, g: number, b: number): boolean {
  takes(m, 60, 32);
  const lights = m.world.bus.at(n).flatMap(({ device, pin }) => (device instanceof Ws2812 && device.data === pin ? [device] : []));
  for (const light of new Set(lights)) light.receive(m.world.chip.rgb?.order === 'RGB' ? [r, g, b] : [g, r, b]);
  m.world.bus.shines?.(n, m.world.chip.rgb?.order === 'RGB' ? [r, g, b] : [g, r, b]);
  return pulsesTo(m.world.bus.at(n), [g, r, b]) || lights.length > 0;
}

export function mode(m: Machine, n: number, to: PinWay): void {
  takes(m, 3.5, 0.3);
  if (n === m.world.chip.rgb?.alias) return;
  if (!pin(m, n)) return;
  const k = memory(m);
  k.mode.set(n, to);
  if (to === 'out') {
    m.world.drive(n, k.high.get(n) ? 'high' : 'low');
    // Some set the pin to 1 first, so that it does not begin with a 0.
    m.world.unsay?.(`mode ${n}`);
    k.timers?.renew(n);
  }
  else if (to === 'drain') m.world.drive(n, k.high.get(n) ? undefined : 'low');
  else {
    m.world.drive(n, to === 'in' ? undefined : to);
    k.high.set(n, to === 'up' ? 1 : 0);
  }
}

export function write(m: Machine, n: number, v: number): void {
  takes(m, 3.6, 0.15);
  const { rgb } = m.world.chip;
  if (n === rgb?.alias) return colorWrite(m, n, v ? 64 : 0, v ? 64 : 0, v ? 64 : 0);
  if (!pin(m, n)) return;
  const k = memory(m);
  k.high.set(n, v ? 1 : 0);
  k.waves.delete(n);
  k.timers?.free(n);
  if (k.mode.get(n) === 'out') return m.world.drive(n, v ? 'high' : 'low');
  if (k.mode.get(n) === 'drain') return m.world.drive(n, v ? undefined : 'low');
  // Without pinMode a 1 only switches the weak resistor on. The light glows a little, and everybody wonders why.
  // A 0 on a pin that the program has made an input lets go of it on purpose, as lights that share their pins need it.
  if (v || k.mode.get(n) !== 'in') m.world.note(`mode ${n}`, `pinMode(${n}, OUTPUT); yazılmadığı için ${n} numaralı pin çıkış değil.`, `Pin ${n} is no output because pinMode(${n}, OUTPUT); is missing.`);
  if (m.world.chip.family === 'avr' && k.mode.get(n) !== 'up') m.world.drive(n, v ? 'up' : undefined);
}

/** Says so when the colour light on this pin of the board has no power yet. */
export function darkLight(m: Machine, n: number): boolean {
  const { light } = m.world.chip;
  if (light?.data !== n) return false;
  m.world.note(`light ${n}`, `Kartın üstündeki renkli ışığın elektriği ${light.feeds} numaralı pinden gelir. Önce o pini çıkış yap ve HIGH yaz.`, `The colour light on the board gets its power from pin ${light.feeds}. Make that pin an output and set it HIGH first.`);
  return true;
}

/** `rgbLedWrite` of the ESP32. */
export function colorWrite(m: Machine, n: number, r: number, g: number, b: number): void {
  const { rgb } = m.world.chip;
  const at = n === rgb?.alias ? rgb.pin : n;
  if (!pin(m, at) || sendColor(m, at, r, g, b) || darkLight(m, at)) return;
  const own = [...m.world.chip.pins.keys()].find((k) => m.world.bus.at(k).some((c) => c.device instanceof Ws2812 && c.device.data === c.pin));
  if (own === undefined) m.world.note(`rgb ${at}`, `${at} numaralı pinde renkli ışık yok.`, `There is no colour light on pin ${at}.`);
  else if (n === rgb?.alias) m.world.note(`rgb ${at}`, `RGB_BUILTIN ${at} numaralı pini kullanır, bu kartın ışığı ise ${own} numaralı pinde. rgbLedWrite(${own}, …) yaz.`, `RGB_BUILTIN uses pin ${at}, but the light of this board is on pin ${own}. Write rgbLedWrite(${own}, …).`);
  else m.world.note(`rgb ${at}`, `${at} numaralı pinde renkli ışık yok, ışık ${own} numaralı pinde.`, `There is no colour light on pin ${at}, the light is on pin ${own}.`);
}

export const digital = (m: Machine, n: number): number => {
  takes(m, 3.2, 0.12);
  return pin(m, n) ? m.world.level(n) : 0;
};

/** Pins of the plain ESP32 on its second converter. The radio for WiFi takes that one for itself. */
const SECOND = new Set([0, 2, 4, 12, 13, 14, 15, 25, 26, 27]);
export function radioHas(m: Machine, n: number): boolean {
  if (m.world.chip.model !== 'esp32' || !SECOND.has(n)) return false;
  const { link, own, wish } = m.world.net.host(m.world);
  return !!(link ?? own ?? wish);
}

export function analogRead(m: Machine, n: number): number {
  const { chip } = m.world;
  n = analogPin(chip, n);
  const k = memory(m);
  takes(m, 8 + (k.converter?.us ?? 104), 40);
  const p = pin(m, n);
  if (!p) return 0;
  if (!p.analog) {
    m.world.note(`analog ${n}`, `${p.id} pini gerilim ölçemez (analogRead). Pin sayfasında ADC yazan bir pin seç.`, `Pin ${p.id} cannot measure volts (analogRead). Choose a pin marked with ADC.`);
    return 0;
  }
  if (radioHas(m, n)) {
    m.world.note(`analog wifi ${n}`, `WiFi açıkken ${p.id} gerilim ölçemez, çünkü WiFi aynı ölçüm birimini (ADC2) kullanır. Kabloyu GPIO32 ile GPIO39 arasındaki bir pine tak.`, `${p.id} cannot measure volts while WiFi is on, because WiFi uses the same converter (ADC2). Move the wire to a pin from GPIO32 to GPIO39.`);
    return 0;
  }
  if (k.converter && !k.converter.on) {
    m.world.note('converter off', 'analogRead çalışmıyor: program ölçüm birimini kapattı (ADCSRA içinde ADEN 0). Açmak için ADCSRA |= _BV(ADEN); yaz.', 'analogRead does not work: the program switched the converter off (ADEN in ADCSRA is 0). Write ADCSRA |= _BV(ADEN); to switch it on.');
    return 0;
  }
  return measure(m, m.world.volts(n), k.against, 2 ** (k.readBits ?? chip.adcBits));
}

/** The number that the converter makes of these volts. */
export function measure(m: Machine, v: number | undefined, against: number | 'pin' | undefined, top = 1024): number {
  const { world } = m;
  // Nothing is connected: the pin picks up whatever is in the air.
  if (v === undefined) return Math.floor(top * (0.3 + 0.12 * Math.sin(m.time * 3.14159e-4) + 0.1 * world.chance()));
  let most = typeof against === 'number' ? against : world.chip.adcVolts;
  if (against === 'pin') {
    const own = world.reference?.();
    if (own === undefined) world.note('aref', 'analogReference(EXTERNAL) yazılmış ama AREF pinine bir gerilim bağlı değil: ölçülen sayılar anlamsız olur.', 'The program says analogReference(EXTERNAL), but no voltage is wired to the pin AREF: the numbers mean nothing.');
    most = own ?? most;
  }
  return Math.max(0, Math.min(top - 1, Math.floor((v / Math.max(0.01, most)) * top)));
}

/** Switches a pin with this share of a 1. */
export function pulse(m: Machine, n: number, duty: number, hertz?: number): void {
  const p = pin(m, n);
  if (!p) return;
  memory(m).mode.set(n, 'out');
  m.world.drive(n, duty <= 0 ? 'low' : duty >= 1 ? 'high' : { duty, hertz: hertz ?? p.hertz });
}

/** Chips whose interrupts have numbers of their own, with the pin of each. On the others the number is the pin. */
export const INTERRUPTS: Record<string, readonly number[]> = { atmega328p: [2, 3], atmega168: [2, 3], atmega2560: [2, 3, 21, 20, 19, 18], atmega32u4: [3, 2, 0, 1, 7], attiny85: [2] };

function attachInterrupt(m: Machine, number: number, fn: FnRef, how: number): void {
  takes(m, 4, 1);
  const own = INTERRUPTS[m.world.chip.model];
  if (own && !(number in own)) {
    const pins = [...own].sort((a, b) => a - b).join(', ');
    return m.world.note(
      `interrupt ${number}`,
      number < 0
        ? `attachInterrupt bu kartta yalnız şu pinlerle çalışır: ${pins}. Başka bir pin yazdığın için işlev hiç çağrılmaz.`
        : `attachInterrupt bu kartta pin numarası değil, kesme numarası ister. attachInterrupt(digitalPinToInterrupt(${number}), …) yaz${own.includes(number) ? '' : `, ama yalnız şu pinlerle çalışır: ${pins}`}.`,
      number < 0
        ? `On this board attachInterrupt only works with these pins: ${pins}. Your program names another one, so the function is never called.`
        : `On this board attachInterrupt wants the number of the interrupt, not of the pin. Write attachInterrupt(digitalPinToInterrupt(${number}), …)${own.includes(number) ? '' : `, which only works with these pins: ${pins}`}.`,
    );
  }
  const n = own ? own[number]! : number;
  if (!pin(m, n)) return;
  // LOW means: again and again, as long as the pin is low.
  memory(m).interrupts.set(n, { fn, mode: how === 0 && !m.world.chip.family.startsWith('esp') ? 4 : how, last: m.world.level(n) });
  m.world.watching = true;
}

function analogWrite(m: Machine, n: number, v: number): void {
  takes(m, 7, 0.5);
  const p = pin(m, n);
  if (!p) return;
  const k = memory(m);
  const top = k.writeTop ?? 2 ** k.writeBits - 1;
  if (p.dac) {
    k.mode.set(n, 'out');
    return m.world.drive(n, { volts: (Math.max(0, Math.min(v, top)) / top) * m.world.chip.volts });
  }
  if (!p.pwm) {
    m.world.note(`pwm ${n}`, `${p.id} pini PWM yapamaz: analogWrite yalnız açar ya da kapatır. Üzerinde ~ ya da PWM yazan bir pin seç.`, `Pin ${p.id} cannot do PWM: analogWrite only switches it on or off. Choose a pin marked with ~ or PWM.`);
    return pulse(m, n, v * 2 > top ? 1 : 0);
  }
  const taken = k.taken.get(n);
  if (taken) {
    m.world.note(`taken ${n}`, `${taken} kütüphanesi ${n} numaralı pinin PWM sayacını kullanıyor: analogWrite burada yalnız açar ya da kapatır.`, `The library ${taken} uses the timer behind the PWM of pin ${n}: analogWrite only switches it on or off here.`);
    return pulse(m, n, v * 2 > top ? 1 : 0);
  }
  // 0 and 255 are no waves: the pin just stays where it is.
  const still = v <= 0 || v >= top;
  if (m.world.chip.family === 'avr') {
    if (still) k.waves.delete(n);
    else k.waves.set(n, v);
    if (still) {
      k.high.set(n, v > 0 ? 1 : 0);
      k.timers?.free(n);
    } else if (k.timers?.give(n, v)) return;
  } else k.waves.set(n, v / top);
  pulse(m, n, v / top, k.writeHertz);
}
/** What the cores for the Pico and the ESP8266 let a program change about analogWrite. `most`: waves in a second, `least`: value for always on. */
export const waves = (most: number, least: number): Functions => {
  const between = (m: Machine, name: string, v: number, low: number, high: number): number => {
    if (v < low || v > high) m.world.note(name, `${name} ${low} ile ${high} arasında bir sayı ister, ${v} olmaz.`, `${name} takes a number from ${low} to ${high}, not ${v}.`);
    return Math.max(low, Math.min(high, v));
  };
  return {
    'void analogWriteFreq(uint32_t hertz)': (m: Machine, hertz: number) => void (memory(m).writeHertz = between(m, 'analogWriteFreq', hertz, 100, most)),
    'void analogWriteRange(uint32_t top)': (m: Machine, top: number) => void (memory(m).writeTop = between(m, 'analogWriteRange', top, least, 65_535)),
  };
};

function tone(m: Machine, n: number, hertz: number, ms: number): void {
  takes(m, 12, 1);
  if (!pin(m, n)) return;
  const k = memory(m);
  if (hertz <= 0) return noTone(m, n);
  k.tones.set(n, ms > 0 ? m.time + ms * 1000 : Infinity);
  pulse(m, n, 0.5, hertz);
  m.world.watching = true;
}
function noTone(m: Machine, n: number): void {
  takes(m, 4, 0.5);
  memory(m).tones.delete(n);
  if (m.world.chip.pins.has(n)) m.world.drive(n, 'low');
}

/** Called in small steps while somebody waits: tones that end and pins that call a function. */
export function watch(m: Machine): void {
  const k = memory(m);
  for (const [n, until] of k.tones) if (m.time >= until) noTone(m, n);
  for (const [n, i] of k.interrupts) {
    const now = m.world.level(n);
    if (((i.mode === 4 && !now) || (i.mode === 5 && now)) && !m.asks) m.call(i.fn, ...(i.values ?? []));
    if (now === i.last) continue;
    i.last = now;
    // 1: any change, 2: from 1 to 0, 3: from 0 to 1. 4 and 5 above: as long as it is 0, or 1.
    if (i.mode === 1 || (i.mode === 2 && !now) || (i.mode === 3 && now)) m.call(i.fn, ...(i.values ?? []));
  }
  m.world.watching = k.interrupts.size > 0 || [...k.tones.values()].some((t) => t < Infinity);
}

/**
 * Looks at something again and again while the program does something else. It takes a place among the pins
 * that can interrupt the program, with a number that no pin has. Gives this number, which `forget` takes.
 * Only for functions that give no value to the program.
 */
export function background(m: Machine, look: () => void): number {
  const { interrupts } = memory(m);
  let place = -1;
  while (interrupts.has(place)) place--;
  interrupts.set(place, {
    fn: new FnRef(-1),
    mode: 0,
    get last() {
      look();
      return 0 as const;
    },
    set last(_) {},
  });
  m.world.watching = true;
  // The program is in the middle of a longer step. A wait without length ends it, so that the looking begins at once.
  m.wait ??= { until: m.time };
  return place;
}
export const forget = (m: Machine, place: number | undefined): void => {
  if (place !== undefined && place < 0) memory(m).interrupts.delete(place);
};

function pulseIn(m: Machine, n: number, level: number, timeout: number): number {
  takes(m, 5, 0.5);
  if (!pin(m, n)) return 0;
  const want = level ? 1 : 0;
  /** 0: waits for the last pulse to end, 1: waits for the start, 2: measures. */
  let [stage, from] = [m.world.level(n) === want ? 0 : 1, 0];
  const until = m.time + timeout;
  m.wait = {
    until,
    each: m.world.chip.kind === 'avr' ? 4 : 2,
    late: 0,
    test: () => {
      const now = m.world.level(n);
      if (stage === 0 && now !== want) stage = 1;
      else if (stage === 1 && now === want) [stage, from] = [2, m.time];
      else if (stage === 2 && now !== want) return Math.round(m.time - from);
      if (m.time >= until) m.world.bus.silent?.(n);
      return undefined;
    },
  };
  return 0;
}

const random = (m: Machine): number => {
  const k = memory(m);
  // Like the real one: the same seed gives the same numbers, and without a seed they are always the same.
  let s = k.seed ?? (m.world.chip.family === 'avr' ? 1 : Math.floor(m.world.chance() * 2147483646) + 1);
  s = Number((BigInt(s) * 16807n) % 2147483647n);
  k.seed = s;
  return s;
};

export const wait = (m: Machine, us: number): number => {
  m.wait = { until: m.time + Math.max(0, us) };
  return 0;
};

/** delay() watches the same timer as millis(). */
const pause = (m: Machine, us: number): number => {
  const pace = memory(m).clock?.pace ?? 1;
  if (pace > 0) return wait(m, us / pace);
  if (m.bare) m.world.note('delay bare', 'delay() ve millis() burada çalışmıyor: main() fonksiyonunu kendin yazınca kartın saati başlamaz. main() içine ilk satır olarak init(); yaz ya da <util/delay.h> içindeki _delay_ms() ile bekle.', 'delay() and millis() do not work here: when you write main() yourself, nobody starts the clock of the board. Write init(); as the first line of main(), or wait with _delay_ms() from <util/delay.h>.');
  else m.world.note('delay stands', 'delay() ve millis() çalışmıyor: program Timer0 sayacını durdurdu, ikisi de onunla sayar. Bekleme burada hiç bitmez.', 'delay() and millis() stand still: the program stopped Timer0, and both count with it. This waiting never ends.');
  return wait(m, Infinity);
};

/** The functions of everything that takes text: `write` gets the bytes. */
export const printing = <T>(write: (m: Machine, self: T, bytes: string) => number): Functions => {
  const print = (m: Machine, s: T, v: unknown, t: Type, base?: number) => write(m, s, show(m, v, t, base));
  return {
    'size_t print(any value)': print,
    'size_t print(any value, int base)': print,
    'size_t println()': (m: Machine, s: T) => write(m, s, '\r\n'),
    'size_t println(any value)': (m: Machine, s: T, v: unknown, t: Type) => write(m, s, `${show(m, v, t)}\r\n`),
    'size_t println(any value, int base)': (m: Machine, s: T, v: unknown, t: Type, base: number) => write(m, s, `${show(m, v, t, base)}\r\n`),
    'size_t printf(text pattern, ...)': (m: Machine, s: T, pattern: string, ...values: unknown[]) => write(m, s, format(m, pattern, values)),
    'size_t write(uint8_t value)': (m: Machine, s: T, v: number) => write(m, s, String.fromCharCode(v)),
    'size_t write(text value)': write,
    'size_t write(const uint8_t* values, size_t count)': (m: Machine, s: T, r: Ref, n: number) => write(m, s, String.fromCharCode(...listed(r, n))),
  };
};

/** The first bytes of a list. */
export const listed = (r: Ref, n: number): number[] => (r.at.slice(r.i, r.i + n) as number[]).map((x) => x & 255);

/** What a program can do with a serial line of any kind. */
export const SERIAL_METHODS: Functions = {
  'bool truth()': () => 1,
  ...printing<SerialLine>((m, s, bytes) => s.write(m, bytes)),
  // On the fast boards every question goes through a lock, which takes longer than the asking itself.
  'int available()': (m: Machine, s: SerialLine) => (takes(m, 0.8, 1), s.inbox(m).length),
  'int availableForWrite()': () => 63,
  'int read()': (m: Machine, s: SerialLine) => (takes(m, 1, 1), s.inbox(m).shift() ?? -1),
  'int peek()': (m: Machine, s: SerialLine) => s.inbox(m)[0] ?? -1,
  'void flush()': (m: Machine, s: SerialLine) => s.flush(m),
  'void setTimeout(unsigned long ms)': (_m: Machine, s: SerialLine, ms: number) => void (s.timeout = ms),
  'unsigned long getTimeout()': (_m: Machine, s: SerialLine) => s.timeout,
  // Without an end sign the board waits for the whole time: that is why readString feels slow.
  'String readString()': (m: Machine, s: SerialLine) => gather(m, s, (box, late) => (late ? letters(box.splice(0)) : undefined)),
  'String readStringUntil(char end)': (m: Machine, s: SerialLine, end: number) => gather(m, s, (box, late) => upTo(box, end, Infinity, late, letters)),
  'size_t readBytes(char* to, size_t count)': (m: Machine, s: SerialLine, to: Ref, count: number) => gather(m, s, (box, late) => (box.length >= count || late ? fill(m, to, box.splice(0, count), true) : undefined)),
  'size_t readBytes(uint8_t* to, size_t count)': (m: Machine, s: SerialLine, to: Ref, count: number) => gather(m, s, (box, late) => (box.length >= count || late ? fill(m, to, box.splice(0, count)) : undefined)),
  'size_t readBytesUntil(char end, char* to, size_t count)': (m: Machine, s: SerialLine, end: number, to: Ref, count: number) => gather(m, s, (box, late) => upTo(box, end, count, late, (bytes) => fill(m, to, bytes, true))),
  'size_t readBytesUntil(char end, uint8_t* to, size_t count)': (m: Machine, s: SerialLine, end: number, to: Ref, count: number) => gather(m, s, (box, late) => upTo(box, end, count, late, (bytes) => fill(m, to, bytes))),
  'bool find(text words)': (m: Machine, s: SerialLine, words: string) => seek(m, s, words),
  'bool find(char sign)': (m: Machine, s: SerialLine, sign: number) => seek(m, s, String.fromCharCode(sign & 255)),
  'bool findUntil(text words, text end)': seek,
  'long parseInt()': (m: Machine, s: SerialLine) => parseNumber(m, s, false, 0, ''),
  'long parseInt(int skip)': (m: Machine, s: SerialLine, skip: number) => parseNumber(m, s, false, skip, ''),
  'long parseInt(int skip, char ignore)': (m: Machine, s: SerialLine, skip: number, ignore: number) => parseNumber(m, s, false, skip, String.fromCharCode(ignore & 255)),
  'float parseFloat()': (m: Machine, s: SerialLine) => parseNumber(m, s, true, 0, ''),
  'float parseFloat(int skip)': (m: Machine, s: SerialLine, skip: number) => parseNumber(m, s, true, skip, ''),
  'float parseFloat(int skip, char ignore)': (m: Machine, s: SerialLine, skip: number, ignore: number) => parseNumber(m, s, true, skip, String.fromCharCode(ignore & 255)),
};

export const CORE: Library = {
  homes: SORTS,
  functions: {
    ...C,
    'void pinMode(uint8_t pin, int mode)': (m: Machine, n: number, v: number) => mode(m, n, wayOf(m, n, v)),
    'void digitalWrite(uint8_t pin, uint8_t value)': (m: Machine, n: number, v: number) => {
      const { changes, chip } = m.world;
      write(m, n, v);
      if (changes !== undefined && changes === m.world.changes && n !== chip.rgb?.alias) m.same();
    },
    'int digitalRead(uint8_t pin)': (m: Machine, n: number) => {
      const v = digital(m, n);
      if (m.world.calm) m.same();
      return v;
    },
    'int analogRead(uint8_t pin)': analogRead,
    'void analogWrite(uint8_t pin, int value)': analogWrite,
    'void analogReference(uint8_t mode)': (m: Machine, mode: number) => {
      const { family, model, ranges } = m.world.chip;
      if (ranges) memory(m).against = ranges[mode];
      // The Mega has two voltages of its own, the others have one.
      if (family === 'avr') memory(m).against = mode === 0 ? 'pin' : mode === 1 ? undefined : mode === 2 || model !== 'atmega2560' ? (model === 'atmega32u4' ? 2.56 : 1.1) : 2.56;
    },
    'void analogReadResolution(int bits)': (m: Machine, n: number) => (memory(m).readBits = Math.max(1, Math.min(16, n))),
    'void analogWriteResolution(int bits)': (m: Machine, n: number) => void Object.assign(memory(m), { writeBits: Math.max(1, Math.min(16, n)), writeTop: undefined }),
    // Even `delay(0)` looks at the clock once.
    'void delay(unsigned long ms)': (m: Machine, ms: number) => (ms || takes(m, 4, 2), pause(m, ms * 1000)),
    'void delayMicroseconds(unsigned int us)': (m: Machine, us: number) => wait(m, us),
    'unsigned long millis()': (m: Machine) => {
      takes(m, 1.5, 0.3);
      const at = counted(m);
      const now = Math.floor(at / 1000);
      m.same(m.time + ((now + 1) * 1000 - at) / (memory(m).clock?.pace ?? 1));
      return now >>> 0;
    },
    'unsigned long micros()': (m: Machine) => {
      takes(m, 3.5, 0.2);
      if (m.world.chip.kind === 'avr') return (Math.floor(counted(m) / 4) * 4) >>> 0;
      const now = Math.floor(m.time);
      m.same(now + 1);
      return now >>> 0;
    },
    'void yield()': (m: Machine) => takes(m, 0.5, 0.5),
    'void tone(uint8_t pin, unsigned int hertz, unsigned long ms = 0)': tone,
    'void noTone(uint8_t pin)': noTone,
    'unsigned long pulseIn(uint8_t pin, uint8_t level, unsigned long timeout = 1000000)': pulseIn,
    'unsigned long pulseInLong(uint8_t pin, uint8_t level, unsigned long timeout = 1000000)': pulseIn,
    'void shiftOut(uint8_t dataPin, uint8_t clockPin, uint8_t order, uint8_t value)': (m: Machine, data: number, clock: number, order: number, v: number) => {
      for (let i = 0; i < 8; i++) {
        write(m, data, (v >> (order ? 7 - i : i)) & 1);
        write(m, clock, 1);
        write(m, clock, 0);
      }
    },
    'uint8_t shiftIn(uint8_t dataPin, uint8_t clockPin, uint8_t order)': (m: Machine, data: number, clock: number, order: number) => {
      let v = 0;
      for (let i = 0; i < 8; i++) {
        write(m, clock, 1);
        v |= digital(m, data) << (order ? 7 - i : i);
        write(m, clock, 0);
      }
      return v;
    },
    'int digitalPinToInterrupt(uint8_t pin)': (m: Machine, n: number) => INTERRUPTS[m.world.chip.model]?.indexOf(n) ?? (m.world.chip.pins.has(n) ? n : -1),
    'bool digitalPinHasPWM(uint8_t pin)': (m: Machine, n: number) => Number(!!m.world.chip.pins.get(n)?.pwm),
    'void attachInterrupt(int number, function run, int mode)': attachInterrupt,
    'void detachInterrupt(int number)': (m: Machine, n: number) => void memory(m).interrupts.delete(INTERRUPTS[m.world.chip.model]?.[n] ?? n),
    'void abort()': (m: Machine) => void (m.halted = true),
    'void interrupts()': (m: Machine) => void (m.masked = 0),
    'void sei()': (m: Machine) => void (m.masked = 0),
    'void noInterrupts()': (m: Machine) => void (m.masked = 1),
    'void cli()': (m: Machine) => void (m.masked = 1),
    'long random()': (m: Machine) => (takes(m, 45, 0.5), random(m)),
    'long random(long end)': (m: Machine, end: number) => (takes(m, 45, 0.5), end > 0 ? random(m) % end : 0),
    'long random(long start, long end)': (m: Machine, start: number, end: number) => (takes(m, 45, 0.5), end > start ? start + (random(m) % (end - start)) : start),
    'void randomSeed(unsigned long seed)': (m: Machine, s: number) => void (s && (memory(m).seed = s % 2147483647 || 1)),
    'long map(long value, long fromLow, long fromHigh, long toLow, long toHigh)': (m: Machine, v: number, a: number, b: number, c: number, d: number) => {
      takes(m, 45, 0.1);
      if (a === b) return m.world.chip.family === 'avr' ? -1 : 0;
      return (Math.trunc((Math.imul(v - a, d - c) | 0) / (b - a)) + c) | 0;
    },
    'any min(any a, any b)': (_m: Machine, a: number, b: number) => Math.min(a, b),
    'any max(any a, any b)': (_m: Machine, a: number, b: number) => Math.max(a, b),
    'any constrain(any value, any low, any high)': (_m: Machine, v: number, a: number, b: number) => (v < a ? a : v > b ? b : v),
    'any abs(any value)': (_m: Machine, v: number) => Math.abs(v),
    'any sq(any value)': (_m: Machine, v: number) => v * v,
    'double radians(double degrees)': (_m: Machine, v: number) => (v * Math.PI) / 180,
    'double degrees(double radians)': (_m: Machine, v: number) => (v * 180) / Math.PI,
    'bool isnan(double value)': (_m: Machine, v: number) => Number(Number.isNaN(v)),
    'bool isinf(double value)': (_m: Machine, v: number) => Number(v === Infinity || v === -Infinity),
    'uint8_t bitRead(unsigned long value, uint8_t bit)': (_m: Machine, v: number, n: number) => (n > 31 ? 0 : (v >>> n) & 1),
    'unsigned long bit(uint8_t n)': (_m: Machine, n: number) => (n > 31 ? 0 : (1 << n) >>> 0),
    'uint8_t lowByte(unsigned long value)': (_m: Machine, v: number) => v & 255,
    'uint8_t highByte(unsigned long value)': (_m: Machine, v: number) => (v >>> 8) & 255,
    'unsigned int makeWord(uint8_t high, uint8_t low)': (_m: Machine, h: number, l: number) => h * 256 + l,
    'text F(text value)': (_m: Machine, s: string) => s,
    'text FPSTR(text value)': (_m: Machine, s: string) => s,
    'text PSTR(text value)': (_m: Machine, s: string) => s,
    'unsigned int strlen(const char* text)': (m: Machine, r: unknown) => charsText(m, r).length,
    'int strcmp(const char* a, const char* b)': (m: Machine, a: unknown, b: unknown) => compare(charsText(m, a), charsText(m, b)),
    'int strncmp(const char* a, const char* b, size_t count)': (m: Machine, a: unknown, b: unknown, n: number) => compare(charsText(m, a).slice(0, n), charsText(m, b).slice(0, n)),
    'int strcasecmp(const char* a, const char* b)': (m: Machine, a: unknown, b: unknown) => compare(charsText(m, a).toLowerCase(), charsText(m, b).toLowerCase()),
    'char* strcpy(char* to, const char* from)': (m: Machine, to: unknown, from: unknown) => (putChars(m, to, charsText(m, from)), to),
    'char* strncpy(char* to, const char* from, size_t count)': (m: Machine, to: Ref, from: unknown, n: number) => {
      const text = charsText(m, from);
      for (let i = 0; i < n; i++) put(m, to, i, i >= text.length ? 0 : m.world.chip.kind === 'avr' ? (text.charCodeAt(i) << 24) >> 24 : text.charCodeAt(i));
      return to;
    },
    'char* strcat(char* to, const char* from)': (m: Machine, to: unknown, from: unknown) => (putChars(m, to, charsText(m, to) + charsText(m, from)), to),
    'char* strncat(char* to, const char* from, size_t count)': (m: Machine, to: unknown, from: unknown, n: number) => (putChars(m, to, charsText(m, to) + charsText(m, from).slice(0, n)), to),
    'char* strchr(const char* text, int character)': (m: Machine, r: Ref, c: number) => {
      const i = c ? charsText(m, r).indexOf(String.fromCharCode(c & 255)) : charsText(m, r).length;
      return i < 0 ? 0 : new Ref(r.at, r.i + i);
    },
    'char* strstr(const char* text, const char* part)': (m: Machine, r: Ref, part: unknown) => {
      const i = charsText(m, r).indexOf(charsText(m, part));
      return i < 0 ? 0 : new Ref(r.at, r.i + i);
    },
    'int atoi(const char* text)': (m: Machine, r: unknown) => whole(charsText(m, r)),
    'long atol(const char* text)': (m: Machine, r: unknown) => whole(charsText(m, r)),
    'double atof(const char* text)': (m: Machine, r: unknown) => real(charsText(m, r)),
    'char* itoa(int value, char* to, int base)': (m: Machine, v: number, to: unknown, base: number) => (putChars(m, to, (v < 0 && base !== 10 ? v + 65536 : v).toString(base)), to),
    'char* ltoa(long value, char* to, int base)': (m: Machine, v: number, to: unknown, base: number) => (putChars(m, to, (v < 0 && base !== 10 ? v + 4294967296 : v).toString(base)), to),
    'char* utoa(unsigned int value, char* to, int base)': (m: Machine, v: number, to: unknown, base: number) => (putChars(m, to, v.toString(base)), to),
    'char* ultoa(unsigned long value, char* to, int base)': (m: Machine, v: number, to: unknown, base: number) => (putChars(m, to, v.toString(base)), to),
    'char* dtostrf(double value, int width, uint8_t digits, char* to)': (m: Machine, v: number, width: number, digits: number, to: unknown) => (putChars(m, to, width < 0 ? decimals(v, digits).padEnd(-width) : decimals(v, digits).padStart(width)), to),
    'void* memset(any to, int value, size_t bytes)': (m: Machine, to: Ref, type: Type, v: number, n: number) => {
      fillBytes(m, to, type, v, n);
      takes(m, n * 0.4, n * 0.01);
      return to;
    },
    'void* memcpy(any to, any from, size_t bytes)': (m: Machine, to: Ref, toType: Type, from: unknown, fromType: Type, n: number) => {
      copyBytes(m, to, toType, from, fromType, n);
      takes(m, n * 0.5, n * 0.01);
      return to;
    },
    'uint8_t pgm_read_byte(const void* address)': (m: Machine, r: Ref) => ((r.at[r.i] as number) ?? m.stop('Listenin dışına çıkıldı.', 'Outside of the list.')) & 255,
    'uint16_t pgm_read_word(const void* address)': (m: Machine, r: Ref) => ((r.at[r.i] as number) ?? m.stop('Listenin dışına çıkıldı.', 'Outside of the list.')) & 65535,
    'uint32_t pgm_read_dword(const void* address)': (m: Machine, r: Ref) => ((r.at[r.i] as number) ?? m.stop('Listenin dışına çıkıldı.', 'Outside of the list.')) >>> 0,
    'float pgm_read_float(const void* address)': (_m: Machine, r: Ref) => r.at[r.i],
    'void* pgm_read_ptr(const void* address)': (_m: Machine, r: Ref) => r.at[r.i],
    'int toupper(int c)': (_m: Machine, c: number) => (c > 96 && c < 123 ? c - 32 : c),
    'int tolower(int c)': (_m: Machine, c: number) => (c > 64 && c < 91 ? c + 32 : c),
    ...Object.fromEntries(Object.entries(LETTER).map(([name, test]) => [`bool ${name}(int c)`, (_m: Machine, c: number) => Number(test.test(String.fromCharCode(c & 255)))])),
  },
  classes: {
    // What everything has in common that takes text, and everything that gives bytes.
    Print: { make: {}, methods: printing<{ write(m: Machine, bytes: string): number }>((m, to, bytes) => to.write(m, bytes)) },
    Stream: { make: {}, methods: SERIAL_METHODS },
    HardwareSerial: {
      make: { '(int number = 0)': (_m: Machine, number: number) => new SerialLine(number), '(int rx, int tx)': (_m: Machine, rx: number, tx: number) => new SerialLine(1, { rx, tx }) },
      methods: {
        ...SERIAL_METHODS,
        'int available()': (m: Machine, s: SerialLine) => {
          takes(m, 0.8, 1);
          m.same(m.time + s.soon * 1e6);
          return s.inbox(m).length;
        },
        // What stands behind the pins only the ESP32 has: lines the other way round, and how it hands on what came.
        'void begin(unsigned long baud, unsigned long config = 6, int rx = -1, int tx = -1, bool invert = false, unsigned long timeout = 20000, uint8_t full = 120)': (m: Machine, s: SerialLine, baud: number, config: number, rx: number, tx: number, invert: number) => {
          if (invert) m.world.note(`invert ${s.at(m).rx}`, 'Ters çevrilmiş seri hat (invert = true) burada henüz yok: baytlar düz gider ve gelir.', 'A serial line that is turned round (invert = true) is not here yet: the bytes go and come as usual.');
          s.format = formatOf(config);
          // With only one of them the line works in one direction.
          s.begin(m, baud, rx >= 0 || tx >= 0 ? { rx, tx } : undefined);
        },
        'uint32_t baudRate()': (_m: Machine, s: SerialLine) => s.baud,
        'void updateBaudRate(unsigned long baud)': (m: Machine, s: SerialLine, baud: number) => s.begin(m, baud),
        'void onReceive(function take, bool onlyOnTimeout = false)': (m: Machine, s: SerialLine, fn: FnRef | 0, end: number) => s.tell(m, fn || undefined, !!end),
        'bool setRxTimeout(uint8_t symbols)': (_m: Machine, s: SerialLine, symbols: number) => ((s.quiet = symbols), 1),
        'bool setRxFIFOFull(uint8_t bytes)': () => 1,
        // The core for the Pico has a function for each pin.
        'bool setRX(int pin)': (m: Machine, s: SerialLine, rx: number) => (s.choose({ ...s.at(m), rx }), 1),
        'bool setTX(int pin)': (m: Machine, s: SerialLine, tx: number) => (s.choose({ ...s.at(m), tx }), 1),
        'bool setPinout(int tx, int rx)': (_m: Machine, s: SerialLine, tx: number, rx: number) => (s.choose({ rx, tx }), 1),
        'void end()': (m: Machine, s: SerialLine) => s.end(m),
        // The large boards let a program choose the pins and the room first.
        'bool setPins(int rx, int tx, int cts = -1, int rts = -1)': (_m: Machine, s: SerialLine, rx: number, tx: number) => (s.choose({ rx, tx }), 1),
        // Takes what is there and waits for nothing more.
        'size_t read(uint8_t* to, size_t count)': (m: Machine, s: SerialLine, to: Ref, count: number) => fill(m, to, s.inbox(m).splice(0, count)),
        'size_t setRxBufferSize(size_t bytes)': (_m: Machine, s: SerialLine, bytes: number) => (s.most = Math.max(128, bytes)),
        'size_t setTxBufferSize(size_t bytes)': (_m: Machine, _s: SerialLine, bytes: number) => bytes,
        'void setDebugOutput(bool on)': () => 0,
      },
    },
    // A String is a plain text here. Its methods get the place where it lies.
    String: {
      make: {},
      methods: {
        'unsigned int length()': (_m: Machine, r: Ref) => (r.at[r.i] as string).length,
        'bool isEmpty()': (_m: Machine, r: Ref) => Number(!r.at[r.i]),
        'char charAt(unsigned int index)': (m: Machine, r: Ref, i: number) => {
          const c = (r.at[r.i] as string).charCodeAt(i) || 0;
          // Only the compiler of the small boards counts a char from -128.
          return m.world.chip.kind === 'avr' ? (c << 24) >> 24 : c;
        },
        'void setCharAt(unsigned int index, char value)': (_m: Machine, r: Ref, i: number, c: number) => {
          const s = r.at[r.i] as string;
          if (i < s.length) r.at[r.i] = s.slice(0, i) + String.fromCharCode(c & 255) + s.slice(i + 1);
        },
        'const char* c_str()': (m: Machine, r: Ref) => {
          const bytes = Array.from(r.at[r.i] as string, (c) => (m.world.chip.kind === 'avr' ? (c.charCodeAt(0) << 24) >> 24 : c.charCodeAt(0)));
          return new Ref([...bytes, 0], 0);
        },
        'bool concat(any value)': (m: Machine, r: Ref, v: unknown, t: Type) => ((r.at[r.i] = (r.at[r.i] as string) + show(m, v, t)), 1),
        'int indexOf(char value, int from = 0)': (_m: Machine, r: Ref, c: number, from: number) => (r.at[r.i] as string).indexOf(String.fromCharCode(c & 255), from),
        'int indexOf(text value, int from = 0)': (_m: Machine, r: Ref, s: string, from: number) => (r.at[r.i] as string).indexOf(s, from),
        'int lastIndexOf(char value)': (_m: Machine, r: Ref, c: number) => (r.at[r.i] as string).lastIndexOf(String.fromCharCode(c & 255)),
        'int lastIndexOf(char value, int from)': (_m: Machine, r: Ref, c: number, from: number) => (from < 0 ? -1 : (r.at[r.i] as string).lastIndexOf(String.fromCharCode(c & 255), from)),
        'int lastIndexOf(text value)': (_m: Machine, r: Ref, s: string) => (r.at[r.i] as string).lastIndexOf(s),
        'int lastIndexOf(text value, int from)': (_m: Machine, r: Ref, s: string, from: number) => (from < 0 ? -1 : (r.at[r.i] as string).lastIndexOf(s, from)),
        'void clear()': (_m: Machine, r: Ref) => void (r.at[r.i] = ''),
        'String substring(unsigned int from)': (_m: Machine, r: Ref, a: number) => (r.at[r.i] as string).slice(a),
        'String substring(unsigned int from, unsigned int to)': (_m: Machine, r: Ref, a: number, b: number) => (r.at[r.i] as string).substring(a, b),
        'bool startsWith(text start, unsigned int from = 0)': (_m: Machine, r: Ref, s: string, from: number) => Number((r.at[r.i] as string).startsWith(s, from)),
        'bool endsWith(text end)': (_m: Machine, r: Ref, s: string) => Number((r.at[r.i] as string).endsWith(s)),
        'bool equals(text other)': (_m: Machine, r: Ref, s: string) => Number(r.at[r.i] === s),
        'bool equalsIgnoreCase(text other)': (_m: Machine, r: Ref, s: string) => Number((r.at[r.i] as string).toLowerCase() === s.toLowerCase()),
        'int compareTo(text other)': (_m: Machine, r: Ref, s: string) => compare(r.at[r.i] as string, s),
        'long toInt()': (_m: Machine, r: Ref) => whole(r.at[r.i] as string) | 0,
        'float toFloat()': (_m: Machine, r: Ref) => Math.fround(real(r.at[r.i] as string)),
        'double toDouble()': (_m: Machine, r: Ref) => real(r.at[r.i] as string),
        'void trim()': (_m: Machine, r: Ref) => void (r.at[r.i] = (r.at[r.i] as string).replace(/^[ \f\n\r\t\v]+|[ \f\n\r\t\v]+$/g, '')),
        'void toUpperCase()': (_m: Machine, r: Ref) => void (r.at[r.i] = (r.at[r.i] as string).replace(/[a-z]+/g, (s) => s.toUpperCase())),
        'void toLowerCase()': (_m: Machine, r: Ref) => void (r.at[r.i] = (r.at[r.i] as string).replace(/[A-Z]+/g, (s) => s.toLowerCase())),
        'void replace(text what, text by)': (_m: Machine, r: Ref, a: string, b: string) => void (a && (r.at[r.i] = (r.at[r.i] as string).replaceAll(a, () => b))),
        'void replace(char what, char by)': (_m: Machine, r: Ref, a: number, b: number) => void (r.at[r.i] = (r.at[r.i] as string).replaceAll(String.fromCharCode(a & 255), () => String.fromCharCode(b & 255))),
        'void remove(unsigned int from)': (_m: Machine, r: Ref, a: number) => void (r.at[r.i] = (r.at[r.i] as string).slice(0, a)),
        'void remove(unsigned int from, unsigned int count)': (_m: Machine, r: Ref, a: number, n: number) => {
          const s = r.at[r.i] as string;
          r.at[r.i] = s.slice(0, a) + s.slice(a + n);
        },
        'bool reserve(unsigned int size)': () => 1,
        'void toCharArray(char* to, unsigned int room, unsigned int from = 0)': (m: Machine, r: Ref, to: unknown, room: number, from: number) => putChars(m, to, (r.at[r.i] as string).slice(from), room),
        'void getBytes(uint8_t* to, unsigned int room, unsigned int from = 0)': (m: Machine, r: Ref, to: Ref, room: number, from: number) => void (room > 0 && fill(m, to, [...Array.from((r.at[r.i] as string).slice(from, from + room - 1), (c) => c.charCodeAt(0)), 0])),
      },
    },
  },
  objects: { Serial: ['HardwareSerial', () => new SerialLine()] },
  constants: {
    LOW: 0,
    HIGH: 1,
    INPUT: 0,
    OUTPUT: 1,
    INPUT_PULLUP: 2,
    LSBFIRST: 0,
    MSBFIRST: 1,
    SKIP_ALL: 0,
    SKIP_NONE: 1,
    SKIP_WHITESPACE: 2,
    CHANGE: 1,
    FALLING: 2,
    RISING: 3,
    DEC: 10,
    HEX: 16,
    OCT: 8,
    BIN: 2,
    DEFAULT: 1,
    EXTERNAL: 0,
    INTERNAL: 3,
    PI: ['double', Math.PI],
    HALF_PI: ['double', Math.PI / 2],
    TWO_PI: ['double', Math.PI * 2],
    DEG_TO_RAD: ['double', Math.PI / 180],
    RAD_TO_DEG: ['double', 180 / Math.PI],
    EULER: ['double', Math.E],
    M_PI: ['double', Math.PI],
    NAN: ['float', Number.NaN],
    INFINITY: ['float', Infinity],
    ...FORMATS,
    NOT_A_PIN: 0,
    INT8_MIN: -128,
    INT8_MAX: 127,
    UINT8_MAX: 255,
    CHAR_BIT: 8,
    INT16_MIN: -32768,
    INT16_MAX: 32767,
    UINT16_MAX: ['unsigned int', 65535],
    INT32_MIN: ['long', -2147483648],
    INT32_MAX: ['long', 2147483647],
    UINT32_MAX: ['unsigned long', 4294967295],
    ULONG_MAX: ['unsigned long', 4294967295],
    LONG_MIN: ['long', -2147483648],
    LONG_MAX: ['long', 2147483647],
    INT64_MIN: ['int64_t', -(2 ** 63)],
    INT64_MAX: ['int64_t', long(2n ** 63n - 1n)],
    UINT64_MAX: ['uint64_t', 2 ** 64],
    LLONG_MIN: ['long long', -(2 ** 63)],
    LLONG_MAX: ['long long', 2 ** 63],
    ULLONG_MAX: ['unsigned long long', 2 ** 64],
    SCHAR_MIN: -128,
    SCHAR_MAX: 127,
    UCHAR_MAX: 255,
    SHRT_MIN: -32768,
    SHRT_MAX: 32767,
    USHRT_MAX: ['unsigned int', 65535],
    SIZE_MAX: ['size_t', 4294967295],
    FLT_MAX: ['float', 3.4028234663852886e38],
    FLT_MIN: ['float', 1.1754943508222875e-38],
    FLT_EPSILON: ['float', 1.1920928955078125e-7],
    DBL_MAX: ['double', Number.MAX_VALUE],
    DBL_MIN: ['double', 2.2250738585072014e-308],
    DBL_EPSILON: ['double', Number.EPSILON],
  },
};

/** What comes before an end sign, which goes away with it. Without the sign: everything there is, when it is late. */
function upTo<T>(box: number[], end: number, most: number, late: boolean, make: (bytes: number[]) => T): T | undefined {
  const i = box.indexOf(end & 255);
  if (i >= 0 && i <= most) return make(box.splice(0, i + 1).slice(0, i));
  return late || box.length >= most ? make(box.splice(0, most)) : undefined;
}

/** Puts bytes into a list of the program and gives their number. `chars`: a letter counts from -128 on small boards. */
function fill(m: Machine, to: Ref, bytes: number[], chars = false): number {
  if (!(to instanceof Ref)) return m.stop('Okunan baytların yazılacağı yer yok (nullptr).', 'There is no place for the bytes that were read (nullptr).');
  const signed = chars && m.world.chip.kind === 'avr';
  bytes.forEach((b, i) => put(m, to, i, signed ? (b << 24) >> 24 : b));
  return bytes.length;
}

/** Lets everything go by up to these words. Without them: until nothing comes any more, or until `end` came first. */
function seek(m: Machine, s: Source, words: string, end = ''): unknown {
  return gather(m, s, (box, late) => {
    const text = letters(box);
    const [i, other] = [text.indexOf(words), end ? text.indexOf(end) : -1];
    if (other >= 0 && (i < 0 || other < i)) return box.splice(0, other + end.length), 0;
    if (i >= 0) return box.splice(0, i + words.length), 1;
    // The start of the words may have come already. What lies in front of it only takes room.
    box.splice(0, late ? box.length : Math.max(0, box.length - Math.max(words.length, end.length) + 1));
    return late ? 0 : undefined;
  });
}

/** Reads a number that somebody typed. `skip`: jump over everything in front of it (0), over nothing (1) or over blanks (2). */
function parseNumber(m: Machine, s: Source, real: boolean, skip: number, ignore: string): unknown {
  const start = real ? /[-.\d]/ : /[-\d]/;
  const also = ignore.replace(/[\\\]^-]/g, '\\$&');
  const form = new RegExp(real ? `^-?[\\d${also}]*(\\.[\\d${also}]*)?` : `^-?[\\d${also}]*`);
  return gather(m, s, (box, late) => {
    while (box.length && !start.test(letters(box.slice(0, 1)))) {
      if (skip === 1 || (skip === 2 && !/\s/.test(letters(box.slice(0, 1))))) return 0;
      box.shift();
    }
    const found = form.exec(letters(box))![0];
    // Another digit may follow as long as nothing else has come.
    if (!late && found.length === box.length) return undefined;
    box.splice(0, found.length);
    const value = Number(ignore ? found.replaceAll(ignore, '') : found) || 0;
    return real ? Math.fround(value) : Number(BigInt.asIntN(32, BigInt(value)));
  });
}

const compare = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1);

function put(m: Machine, r: Ref, i: number, v: number): void {
  if (r.i + i >= r.at.length) m.stop(`Listenin dışına yazılıyor: ${r.at.length} öğesi var.`, `Writing outside of the list: it has ${r.at.length} items.`);
  r.at[r.i + i] = v;
}

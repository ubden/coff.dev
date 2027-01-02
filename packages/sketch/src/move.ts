import type { Item, Text } from '@coff/catalog';
import { buttonsOf, type PinUse } from '@coff/project';
import { boardOf, type Board } from './board.ts';
import { portOf } from './chip/pins.ts';
import type { Language } from './engine.ts';
import { isApp } from './idf/app.ts';
import { idfNumber, idfPin, idfPins, idfWord, type Kind } from './idf-pins.ts';
import { HEADERS } from './libraries/index.ts';
import { standIn, type Library } from './library.ts';
import { analogPin } from './machine.ts';

/** A line that a person has to look at after the board was changed. */
export interface Left {
  line: number;
  text: Text;
}

export interface Moved {
  code: string;
  /** How many places in the program were changed. */
  changes: number;
  left: Left[];
}

/** A pin as it stands in a program. */
export interface Written {
  at: number;
  length: number;
  /** Its number. The board does not have to have it. */
  pin: number;
  /** A name that this board does not know, such as D9. */
  name?: string;
  /** The head of a loop that counts through pins. */
  loop?: true;
}

/** A call that takes a pin, with every pin that can arrive there. */
export interface Ask {
  /** `analogWrite`, `Servo.attach`, `DHT`; in Python `Pin`, `ADC`, `PWM`. */
  by: string;
  /** What is made or called here: `arm`, `legs[i]`. In Python the name in front of the `=`, with [] when it is a row. */
  object?: string;
  /** What the library calls the value: `clock`, `data`. */
  value?: string;
  how: PinUse;
  /** `OUTPUT`, `INPUT_PULLUP` and so on where it is written there. */
  mode?: { at: number; length: number; text: string };
  at: number;
  pins: Written[];
  /** Something is calculated or comes from somewhere else, so there may be more. */
  open?: true;
  /** How a pin is written here when a plain number or name will not do: GPIO_NUM_4, ADC_CHANNEL_6. Undefined: it cannot stand here. */
  writes?: (pin: number) => string | undefined;
}

/** An address of the I2C bus that a program calls. */
export interface Called {
  by: string;
  object?: string;
  at: number;
  /** Where it is written. Missing: the library brings it along. */
  spot?: { at: number; length: number };
  address: number;
}

/** What a program says about pins, for people who are still writing it. */
export interface PinsRead {
  asks: Ask[];
  called: Called[];
  /** Constants at the top that hold a pin. */
  names: { name: string; pin: number; at: number }[];
  /** Other constants at the top whose number a pin of this board has too. Only their names tell whether they mean one. */
  maybe: { name: string; pin: number; at: number }[];
  /** Objects of libraries. `list`: more than one of them under this name. */
  objects: { name: string; of: string; list: boolean }[];
  /** First and last bracket of `setup`, `loop` and the others. Those of classes are called `Lamp::blink`, a second one of the same name `add#2`. */
  bodies: Map<string, [open: number, close: number]>;
  /** Every pin that the program reaches in some way. */
  used: Set<number>;
}

interface Token {
  t: string;
  k: 'name' | 'number' | 'op' | 'text';
  /** Where it stands in the program, -1 for signs that are not in it. */
  at: number;
}

interface Fn {
  name: string;
  /** Class it belongs to. */
  of?: string;
  params: string[];
  /** Tokens of the name, of the first bracket of the body and of the last one. */
  from: number;
  open: number;
  to: number;
  /** Fields that a constructor fills before its body: name, tokens of the value. */
  fills: { name: string; from: number; to: number }[];
}

/** A loop that counts through pins. */
interface Loop {
  /** Token of `for` and of the bracket that closes its head. In Python only `range(4, 9)`. */
  from: number;
  to: number;
  type: string;
  name: string;
  pins: number[];
}

interface Found {
  /** Places where a pin is written, and which one. */
  spots: Map<number, { at: number; length: number; pin: number; interrupt?: boolean; channel?: boolean; idf?: Kind }>;
  uses: Map<number, PinUse>;
  loops: Loop[];
  left: Left[];
  tokens: Token[];
  read: PinsRead;
}

const t = (tr: string, en: string): Text => ({ tr, en });
const REASONS = {
  counted: t('Pin burada hesapla bulunuyor. Yeni pine göre elle düzelt.', 'The pin is calculated here. Change it by hand for the new pins.'),
  register: t('Bu satır yalnız eski kartın çipinde çalışır.', 'This line only works on the chip of the old board.'),
  noPin: t('Bu pin için yeni kartta uygun yer yok.', 'The new board has no suitable place for this pin.'),
  bits: t('Eski kart 0 ile 4095 arası ölçüyordu, bu kart 0 ile 1023 arası ölçer. Sayıları dörde böl.', 'The old board measured from 0 to 4095, this one from 0 to 1023. Divide the numbers by four.'),
};

const OPS = ['<<=', '>>=', '->', '++', '--', '<<', '>>', '<=', '>=', '==', '!=', '&&', '||', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '::'];
const CLIKE = /\s+|\\\r?\n|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|(R"([^()\\ ]*)\([\s\S]*?\)\2"|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)|([A-Za-z_$][\w$]*)|(\d[\w.']*)|([\s\S])/gy;
const PYTHON = /[^\S\n]+|\\\r?\n|#[^\n]*|([rbuf]{0,2}"""[\s\S]*?(?:"""|$)|[rbuf]{0,2}'''[\s\S]*?(?:'''|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)|([A-Za-z_]\w*)|(\d[\w.]*)|([\s\S])/gy;

/** Words, numbers and signs with their places. A `#define` becomes `NAME = value ;` behind the rest. */
function read(code: string, python: boolean): Token[] {
  const out: Token[] = [];
  const defines: Token[] = [];
  const way = new RegExp(python ? PYTHON : CLIKE);
  const step = (list: Token[], until = code.length): void => {
    while (way.lastIndex < until) {
      const at = way.lastIndex;
      const m = way.exec(code);
      if (!m) break;
      const [text, name, number, sign] = python ? [m[1], m[2], m[3], m[4]] : [m[1], m[3], m[4], m[5]];
      if (text !== undefined) list.push({ t: m[0], k: 'text', at });
      else if (name !== undefined) list.push({ t: name, k: 'name', at });
      else if (number !== undefined) list.push({ t: number, k: 'number', at });
      else if (sign !== undefined) {
        if (!python && sign === '#') {
          directive(at);
          continue;
        }
        const long = OPS.find((o) => code.startsWith(o, at));
        if (long) way.lastIndex = at + long.length;
        list.push({ t: long ?? sign, k: 'op', at });
      }
    }
  };
  const directive = (at: number): void => {
    let end = at;
    do end = code.indexOf('\n', end + 1);
    while (end > 0 && /\\\r?$/.test(code.slice(at, end)));
    if (end < 0) end = code.length;
    const m = /^#\s*define\s+([A-Za-z_]\w*)[^\S\n]+/.exec(code.slice(at, end));
    if (m) {
      way.lastIndex = at + m[0].length;
      const body: Token[] = [];
      step(body, end);
      if (body.length) defines.push({ t: m[1]!, k: 'name', at: -1 }, { t: '=', k: 'op', at: -1 }, ...body, { t: ';', k: 'op', at: -1 });
    }
    way.lastIndex = end;
  };
  way.lastIndex = 0;
  step(out);
  if (python) {
    // Between brackets the end of a line means nothing.
    let deep = 0;
    return out.filter((x) => {
      if (x.k === 'op' && '([{'.includes(x.t)) deep++;
      else if (x.k === 'op' && ')]}'.includes(x.t)) deep = Math.max(0, deep - 1);
      return x.t !== '\n' || !deep;
    });
  }
  return [...out, { t: ';', k: 'op', at: -1 }, ...defines];
}

const INPUT: PinUse = {};
const OUTPUT: PinUse = { drives: true };
/** Functions of every board whose first value is a pin. */
const CORE: Record<string, PinUse> = {
  digitalWrite: OUTPUT, digitalRead: INPUT, analogRead: { reads: true }, analogReadMilliVolts: { reads: true }, analogWrite: { drives: true, pulses: true }, tone: OUTPUT, noTone: OUTPUT, pulseIn: INPUT, pulseInLong: INPUT, digitalPinToInterrupt: { wakes: true },
  touchRead: INPUT, dacWrite: OUTPUT, ledcAttach: { drives: true, pulses: true }, ledcAttachPin: { drives: true, pulses: true }, ledcWriteTone: OUTPUT, digitalToggle: OUTPUT,
};
/** Names that libraries give to their values when these are pins. */
const PIN = /pin\d?$|Pin$|^(?:sda|scl|sck|sclk|miso|mosi|ss|cs|dc|rst|reset|clock|data|strobe|din|dout|bclk|ws|mclk|dataIn|dataOut|nCS|nINT|sram|select|busy|irq|rs|rw|enable|d[0-7]|rx|tx|dio0|rowPins|columnPins|trigger|echo)$/;
/** Methods that take pins. The others may have values with the same names. */
const SETTERS = /^(?:begin|attach|setup|setPins|setPin|setReceivePin|setEnablePin)$/;
/** An address on the I2C bus among the values of a library. */
const ADDRESS = /^(?!.*[*&]).*addr/i;
/** Names of pins that many boards have. */
const LIKE_PIN = /^(?:A|D|GPIO|GP|IO)\d+$/;
/** `Pin("LED")`: the light on a Pico, whatever its number is. */
const BY_NAME = /^["']LED["']$/;
/** Chips with pins of their own: these numbers are not pins of the board. */
const OWN_PINS = /^(?:Adafruit_MCP23|PCF8574|Adafruit_PCF8574|Adafruit_PWMServoDriver|BluetoothSerial)/;
/** Classes of MicroPython that take plain numbers, with the names of these values in their order. */
const SNAKES: Record<string, [names: string[], how: PinUse]> = { HCSR04: [['trigger_pin', 'echo_pin'], OUTPUT], RotaryIRQ: [['pin_num_clk', 'pin_num_dt'], INPUT] };
/** Those of picozero have short names, so they only count where a program takes them out of it. */
const PICOZERO: typeof SNAKES = Object.fromEntries((
  [
    ['LED DigitalLED PWMLED Buzzer PWMBuzzer Speaker Servo DigitalOutputDevice PWMOutputDevice', ['pin'], OUTPUT],
    ['Button Switch TouchSensor MotionSensor DigitalInputDevice', ['pin'], INPUT],
    ['Potentiometer Pot TemperatureSensor TempSensor Thermistor AnalogInputDevice', ['pin'], { reads: true }],
    ['RGBLED', ['red', 'green', 'blue'], OUTPUT],
    ['Motor', ['forward', 'backward'], OUTPUT],
    ['Stepper', ['pins'], OUTPUT],
    ['DistanceSensor', ['echo', 'trigger'], OUTPUT],
  ] as [string, string[], PinUse][]
).flatMap(([words, names, how]) => words.split(' ').map((w) => [w, [names, how]])));
/** Those of gpiozero on a Raspberry Pi. A star: each value is a pin. */
const GPIOZERO: typeof SNAKES = Object.fromEntries((
  [
    ['LED PWMLED Buzzer TonalBuzzer Servo AngularServo OutputDevice DigitalOutputDevice PWMOutputDevice', ['pin'], OUTPUT],
    ['Button InputDevice DigitalInputDevice SmoothedInputDevice LineSensor MotionSensor LightSensor', ['pin'], INPUT],
    ['RGBLED', ['red', 'green', 'blue'], OUTPUT],
    ['TrafficLights', ['red', 'amber', 'green', 'yellow'], OUTPUT],
    ['Motor', ['forward', 'backward', 'enable'], OUTPUT],
    ['PhaseEnableMotor', ['phase', 'enable'], OUTPUT],
    ['Robot PhaseEnableRobot', ['left', 'right'], OUTPUT],
    ['DistanceSensor', ['echo', 'trigger'], OUTPUT],
    ['RotaryEncoder', ['a', 'b'], INPUT],
    ['LEDBoard LEDBarGraph LEDCharDisplay', ['*'], OUTPUT],
    ['ButtonBoard', ['*'], INPUT],
  ] as [string, string[], PinUse][]
).flatMap(([words, names, how]) => words.split(' ').map((w) => [w, [names, how]])));
/** What a pin of a micro:bit does, by the words that other programs have for it. */
const SCHOOL_PIN: Record<string, [by: string, how: PinUse]> = {
  write_digital: ['GPIO.output', OUTPUT],
  read_digital: ['GPIO.input', INPUT],
  write_analog: ['PWM', { drives: true, pulses: true }],
  read_analog: ['ADC', { reads: true }],
  is_touched: ['TouchPad', INPUT],
};
/** Values of those classes that are no pins. */
const OPTIONS = /^(?:pwm|font|pull_up|pin_factory|_order)$|^(?:active|initial|hold|bounce)_/;
/** Functions of RPi.GPIO whose first value is a pin, or a list of them. */
const RPI: Record<string, PinUse> = { setup: INPUT, output: OUTPUT, input: INPUT, PWM: { drives: true, pulses: true }, add_event_detect: INPUT, wait_for_edge: INPUT };
const REGISTER = /^(?:(?:PORT|DDR|PIN)[A-L]|TCCR\d\w|TCNT\d|OCR\d\w|ICR\d|TIMSK\d?|TIFR\d?|ADCSRA|ADCSRB|ADMUX|ADCH|ADCL|EICRA|EIMSK|PCICR|PCMSK\d|SPCR|SPSR|SPDR|TWBR|UBRR0?|UCSR0\w|ISR)$/;
const KEYWORDS = /^(?:if|else|while|for|switch|return|case|do|sizeof|new|delete|catch|and|or|not|in|print)$/;

const COINED = new WeakMap<Library, Map<string, Signatures>>();
interface Signatures {
  make: string[];
  methods: string[];
}
/** How the classes of a library are made and called, also of those that are written in C++. */
function classesOf(lib: Library): Map<string, Signatures> {
  let known = COINED.get(lib);
  if (known) return known;
  COINED.set(lib, (known = new Map()));
  for (const [c, { make, methods }] of Object.entries(lib.classes ?? {})) known.set(c, { make: Object.keys(make), methods: Object.keys(methods) });
  for (const m of (lib.code ?? '').matchAll(/\bclass\s+(\w+)[^;{]*\{/g)) {
    const makes = [...lib.code!.matchAll(new RegExp(`^\\s*${m[1]}(\\([^()]*\\))\\s*[:{]`, 'gm'))].map((x) => x[1]!);
    if (makes.length) known.set(m[1]!, { make: makes, methods: [] });
  }
  return known;
}

/** Where pins stand in a program, and what it does with them. */
function find(code: string, from: Item, python: boolean): Found {
  // ESP-IDF counts the pins as the chip does, and so does MicroPython.
  const board = boardOf(from, python || isApp(code) ? 'python' : undefined)!;
  const tokens = read(code, python);
  const n = tokens.length;
  const is = (i: number, text: string) => tokens[i]?.t === text && tokens[i]!.k !== 'text';
  const lineOf = (i: number): number => {
    let j = i;
    while (j > 0 && tokens[j]!.at < 0) j--;
    return code.slice(0, tokens[j]?.at ?? 0).split('\n').length;
  };

  // Partners of the brackets
  const partner = new Map<number, number>();
  const open: number[] = [];
  for (let i = 0; i < n; i++) {
    if (tokens[i]!.k !== 'op') continue;
    if ('([{'.includes(tokens[i]!.t)) open.push(i);
    else if (')]}'.includes(tokens[i]!.t)) {
      const o = open.pop();
      if (o === undefined) continue;
      partner.set(o, i);
      partner.set(i, o);
    }
  }
  const closes = (i: number): number => partner.get(i) ?? n;
  /** Parts between commas. */
  const split = (a: number, b: number): [number, number][] => {
    if (a >= b) return [];
    const out: [number, number][] = [];
    let start = a;
    for (let i = a; i < b; i++) {
      if (partner.has(i) && closes(i) > i) i = closes(i);
      else if (is(i, ',')) {
        out.push([start, i]);
        start = i + 1;
      }
    }
    if (start < b) out.push([start, b]);
    return out;
  };
  /** Where a value ends that starts here. */
  const endOf = (a: number): number => {
    for (let i = a; i < n; i++) {
      if (partner.has(i) && closes(i) > i) i = closes(i);
      else if (tokens[i]!.k === 'op' && (/^[;,)\]}]$/.test(tokens[i]!.t) || (python && tokens[i]!.t === '\n'))) return i;
    }
    return n;
  };

  /** Where each name stands. */
  const places = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    if (tokens[i]!.k !== 'name') continue;
    const list = places.get(tokens[i]!.t);
    if (list) list.push(i);
    else places.set(tokens[i]!.t, [i]);
  }
  const named = (name: string, a = 0, b = n): number[] => {
    const all = places.get(name) ?? [];
    return a > 0 || b < n ? all.filter((i) => i >= a && i < b) : all;
  };

  const spots: Found['spots'] = new Map();
  const uses: Found['uses'] = new Map();
  const loops: Loop[] = [];
  const left = new Map<number, Left>();
  const asks: Ask[] = [];
  const called: Called[] = [];
  /** The call whose pins are looked for just now. */
  let ask: Ask | undefined;
  /** It is about an address and not about a pin. */
  let calling = false;
  /** It counts the analog pins on their own: ADC(0) in Python. */
  let channels = false;
  /** What a number counts in a program for ESP-IDF. */
  let idf: Kind | undefined;
  const leave = (i: number, text: Text) => {
    if (ask) ask.open = true;
    if (calling) return;
    const line = lineOf(i);
    if (!left.has(line)) left.set(line, { line, text });
  };

  // Functions and classes
  const classes = new Map<string, { from: number; to: number; fields: string[] }>();
  if (!python)
    for (let i = 0; i < n; i++) {
      if (!is(i, 'struct') && !is(i, 'class')) continue;
      const name = tokens[i + 1];
      let b = i + 2;
      while (b < n && !is(b, '{') && !is(b, ';')) b++;
      if (name?.k !== 'name' || !is(b, '{')) continue;
      const fields: string[] = [];
      for (let j = b + 1; j < closes(b); j++) {
        if (partner.has(j) && closes(j) > j) {
          j = closes(j);
          continue;
        }
        const next = tokens[j + 1]?.t;
        if (tokens[j]!.k === 'name' && (next === ';' || next === ',' || next === '=' || next === '[')) {
          fields.push(tokens[j]!.t);
          if (next === '=') j = endOf(j + 2) - 1;
        }
      }
      classes.set(name.t, { from: b, to: closes(b), fields });
    }
  const classAt = (i: number) => [...classes].find(([, c]) => i > c.from && i < c.to)?.[0];
  const functions: Fn[] = [];
  for (let i = 0; i < n; i++) {
    if (tokens[i]!.k !== 'name' || !is(i + 1, '(') || KEYWORDS.test(tokens[i]!.t)) continue;
    const end = closes(i + 1);
    const params = split(i + 2, end).map(([a, b]) => {
      for (let j = a; j < b; j++) if (is(j, '=') || is(j, '[') || (python && is(j, ':'))) b = j;
      return tokens[b - 1]?.k === 'name' ? tokens[b - 1]!.t : '';
    });
    if (python) {
      if (!is(i - 1, 'def')) continue;
      // The body reaches to the next line that is not further in than `def`.
      const indent = /[^\S\n]*$/.exec(code.slice(0, tokens[i - 1]!.at))![0].length;
      let j = end;
      for (; j < n; j++) if (is(j, '\n') && tokens[j + 1] && !is(j + 1, '\n') && tokens[j + 1]!.at >= 0 && /[^\S\n]*$/.exec(code.slice(0, tokens[j + 1]!.at))![0].length <= indent) break;
      // The class that this function stands in: the next line above that is further out.
      let of: string | undefined;
      if (indent) {
        const head = code.slice(0, tokens[i - 1]!.at).split('\n').findLast((l) => l.trim() && /^\s*/.exec(l)![0].length < indent);
        of = /^\s*class\s+(\w+)/.exec(head ?? '')?.[1];
      }
      functions.push({ name: tokens[i]!.t, ...(of !== undefined && { of }), params: params.filter((p) => p !== 'self'), from: i, open: end + 1, to: j, fills: [] });
      continue;
    }
    let b = end + 1;
    while (tokens[b]?.k === 'name' && /^(?:const|override|noexcept|IRAM_ATTR)$/.test(tokens[b]!.t)) b++;
    const fills: Fn['fills'] = [];
    if (is(b, ':') && !is(i - 1, '?'))
      for (b++; tokens[b]?.k === 'name' && (is(b + 1, '(') || is(b + 1, '{')); ) {
        fills.push({ name: tokens[b]!.t, from: b + 2, to: closes(b + 1) });
        b = closes(b + 1) + 1;
        if (!is(b, ',')) break;
        b++;
      }
    if (!is(b, '{')) continue;
    const of = is(i - 1, '::') ? tokens[i - 2]!.t : classAt(i);
    functions.push({ name: tokens[i]!.t, ...(of && { of }), params, from: i, open: b, to: closes(b), fills });
  }
  const functionAt = (i: number): Fn | undefined => functions.find((f) => i > f.from && i < f.to);
  const defined = (i: number): boolean => functions.some((f) => f.from === i);

  // Libraries: what their classes are called, and which objects are of which class
  const known = new Map<string, Signatures>();
  const kinds = new Map<string, string>();
  const take = (name: string, deep = 0): void => {
    const lib = HEADERS[name];
    if (!lib || deep > 4) return;
    for (const [c, cls] of classesOf(lib)) known.set(c, cls);
    for (const [o, [c]] of Object.entries(lib.objects ?? {})) kinds.set(o, c);
    for (const more of lib.needs ?? []) take(more, deep + 1);
  };
  for (const m of code.matchAll(/^[^\S\n]*#\s*include\s*[<"]([^>"]+)[>"]/gm)) take(m[1]!);
  const isClass = (name: string) => known.has(name) || classes.has(name);
  for (let i = 0; i < n; i++) {
    if (tokens[i]!.k !== 'name' || !isClass(tokens[i]!.t)) continue;
    let j = i + 1;
    // `Servo left, right;` makes two of them.
    for (let more = true; more; ) {
      let last = -1;
      for (; j < n && (tokens[j]!.k === 'name' || /^[*&]$/.test(tokens[j]!.t)); j++) if (tokens[j]!.k === 'name' && !defined(j)) kinds.set(tokens[(last = j)]!.t, tokens[i]!.t);
      if (last >= 0 && j < n && /^[([{]$/.test(tokens[j]!.t)) j = closes(j) + 1;
      more = !python && last >= 0 && is(j, ',') && tokens[j + 1]?.k === 'name' && /^[,;([{=]$/.test(tokens[j + 2]?.t ?? '');
      j++;
    }
  }

  const use = (pin: number, how: PinUse): void => void uses.set(pin, { ...uses.get(pin), ...how });
  /** The pin behind a number. ADC(0) of the Pico is GP26, and its fifth channel measures how warm the chip is. */
  const meant = (n: number, how: PinUse): number | undefined => {
    const { chip } = board;
    if (!python) return how.reads ? analogPin(chip, n) : n;
    if (!channels) return n;
    return chip.family === 'rp2040' && n < 5 ? (n < 4 ? n + 26 : undefined) : chip.family === 'esp8266' && !n ? chip.a0 : n;
  };
  const place = (i: number, number: number, how: PinUse, interrupt = false): void => {
    const { at, t } = tokens[i]!;
    if (at < 0) return;
    const pin = idf ? idfPin(board.chip.model, idf, number) : meant(number, how);
    // The sensor inside of the chip.
    if (pin === undefined) return;
    ask?.pins.push({ at, length: t.length, pin });
    if (calling || !board.ids.has(pin)) return;
    spots.set(at, { at, length: t.length, pin, ...(interrupt && { interrupt }), ...(pin !== number && { channel: true }), ...(idf && { idf }) });
    use(pin, how);
  };

  /** The pins that a loop counts through. */
  const run = (counted: Loop, how: PinUse): void => {
    const loop = { ...counted, pins: counted.pins.flatMap((p) => meant(p, how) ?? []) };
    const [at, end] = [tokens[loop.from]!.at, tokens[loop.to]!.at + 1];
    for (const pin of loop.pins) ask?.pins.push({ at, length: end - at, pin, loop: true });
    if (calling) return;
    if (!loops.some((l) => l.from === loop.from)) loops.push(loop);
    for (const pin of loop.pins) use(pin, how);
  };

  /** Is there a comma that does not stand in brackets of its own? */
  const commas = (a: number, b: number): boolean => split(a, b).length > 1 || is(b - 1, ',');

  /** `for a, b in LIST` in Python: its names, the value that they come from, and how far they are valid. */
  interface Each {
    names: [number, number];
    from: number;
    to: number;
    scope: [number, number];
  }
  /** The bracket in which this place stands, or undefined. */
  const bracket = (i: number): number | undefined => {
    for (let j = i - 1; j >= 0; j--) {
      const other = partner.get(j);
      if (other === undefined) continue;
      if (other > j) return j;
      j = other;
    }
    return undefined;
  };
  const each = (i: number): Each | undefined => {
    let at = i + 1;
    while (at < n && !is(at, 'in') && !is(at, ':') && !is(at, '\n')) at++;
    if (!is(at, 'in')) return undefined;
    let to = at + 1;
    while (to < n && !/^(?:[:\])}\n]|if|for)$/.test(tokens[to]!.t)) to = (partner.get(to) ?? 0) > to ? closes(to) + 1 : to + 1;
    const open = bracket(i);
    if (open !== undefined) return { names: [i + 1, at], from: at + 1, to, scope: [open + 1, closes(open)] };
    // The block of the loop: up to the next line that is not further in than `for`.
    const indent = (k: number) => /[^\S\n]*$/.exec(code.slice(0, tokens[k]!.at))![0].length;
    const block = is(to + 1, '\n');
    let end = to + 1;
    while (end < n && !(is(end, '\n') && (!block || (tokens[end + 1] && !is(end + 1, '\n') && tokens[end + 1]!.at >= 0 && indent(end + 1) <= indent(i))))) end++;
    return { names: [i + 1, at], from: at + 1, to, scope: [to, end] };
  };
  /** The loop inside of brackets that gives this name its values: [Pin(n) for n in (4, 5)]. */
  const around = (at: number): Each | undefined => {
    for (let open = bracket(at); open !== undefined; open = bracket(open))
      for (let i = open + 1; i < closes(open); i++) {
        if ((partner.get(i) ?? 0) > i) i = closes(i);
        else if (is(i, 'for')) {
          const loop = each(i);
          if (loop && !(at >= loop.from && at < loop.to) && tokens.slice(...loop.names).some((x) => x.t === tokens[at]!.t)) return loop;
        }
      }
    return undefined;
  };
  /** Marks what a loop hands to one of its names: `for i, pin in enumerate(PINS)`, `for a, b in ((1, 2), (3, 4))`. */
  const given = (loop: Each, names: [number, number], from: number, to: number, name: string, how: PinUse): void => {
    let [a, b] = names;
    if (is(a, '(') && closes(a) === b - 1) (a++, b--);
    const parts = split(a, b);
    const args = tokens[from]?.k === 'name' && is(from + 1, '(') && closes(from + 1) === to - 1 ? split(from + 2, to - 1) : undefined;
    if (parts.length === 1) {
      if (!args || !is(from, 'range')) return mark(from, to, how);
      const steps = args.map(([x, y]) => (is(x, '-') ? -(fixed(x + 1, y) ?? NaN) : fixed(x, y) ?? NaN));
      const [first, last, by] = steps.length === 1 ? [0, steps[0]!, 1] : [steps[0]!, steps[1]!, steps[2] ?? 1];
      // The number also counts or picks something out of a list: then it has to stay as it is.
      let counting = !by || Number.isNaN(first + last + by);
      for (let j = loop.scope[0]; j < loop.scope[1]; j++) if (is(j, name) && (/^[-+*/%]$/.test(tokens[j + 1]?.t ?? '') || /^[-+*/%]$/.test(tokens[j - 1]?.t ?? '') || (is(j - 1, '[') && (tokens[j - 2]?.k === 'name' || is(j - 2, ']'))))) counting = true;
      if (counting) return leave(from, REASONS.counted);
      const pins: number[] = [];
      for (let v = first; pins.length < 80 && (by > 0 ? v < last : v > last); v += by) pins.push(v);
      return run({ from, to: to - 1, type: '', name, pins }, how);
    }
    const k = parts.findIndex(([x, y]) => tokens.slice(x, y).some((z) => z.t === name));
    const part = parts[k];
    if (!part) return;
    if (args && is(from, 'enumerate')) return k && args[0] ? given(loop, part, ...args[0], name, how) : undefined;
    if (args && is(from, 'zip')) return args[k] ? given(loop, part, ...args[k], name, how) : undefined;
    let [x, y] = [from, to];
    if (y - x === 1 && tokens[x]!.k === 'name') {
      const i = tokens.findIndex((z, j) => z.t === tokens[x]!.t && z.k === 'name' && is(j + 1, '='));
      if (i >= 0) [x, y] = [i + 2, endOf(i + 2)];
    }
    if (!(is(x, '(') || is(x, '[')) || closes(x) !== y - 1) return leave(from, REASONS.counted);
    for (const [r, end] of split(x + 1, y - 1)) {
      const cell = (is(r, '(') || is(r, '[')) && closes(r) === end - 1 ? split(r + 1, end - 1)[k] : undefined;
      if (cell && part[1] - part[0] === 1) mark(...cell, how);
      else leave(r, REASONS.counted);
    }
  };

  /** Nothing in the program says which pin this name is. */
  const lost = (from: Ask, { t, at }: Token): void => {
    const light = t === 'LED_BUILTIN' ? board.names[t] : undefined;
    if (light !== undefined) from.pins.push({ at, length: t.length, pin: light });
    else if (LIKE_PIN.test(t) && !named(t).some((i) => is(i + 1, '='))) from.pins.push({ at, length: t.length, pin: -1, name: t });
    else from.open = true;
  };

  /** Follows a value back to the numbers in it. */
  const mark = (a: number, b: number, how: PinUse): void => {
    // In Python a comma makes a tuple of the brackets.
    while (a < b && is(a, '(') && closes(a) === b - 1 && !(python && commas(a + 1, b - 1))) (a++, b--);
    // A type in front: (uint8_t)5, uint8_t(5)
    if (is(a, '(') && closes(a) < b - 1 && split(a + 1, closes(a)).length === 1 && tokens.slice(a + 1, closes(a)).every((x) => x.k === 'name') && !/^[-+*/%<>=?&|]/.test(tokens[closes(a) + 1]!.t)) return mark(closes(a) + 1, b, how);
    const first = tokens[a];
    if (!first || a >= b) return;
    if (b - a === 1) {
      if (first.k === 'number') {
        const v = Number(first.t.replace(/[uUlL']+$/g, ''));
        if (Number.isInteger(v)) place(a, v, how);
      } else if (first.k === 'name') {
        const v = first.t === 'LED_BUILTIN' ? undefined : board.names[first.t] ?? (board.chip.family === 'esp32' && !python ? idfNumber(first.t) : undefined);
        const own = python ? around(a) : undefined;
        if (v !== undefined) place(a, v, how);
        else if (own) given(own, own.names, own.from, own.to, first.t, how);
        else {
          const before = ask?.pins.length;
          if (follow(first.t, functionAt(a), how) && ask && ask.pins.length === before) lost(ask, first);
        }
      } else if (python && /^(?:rp2040|linux)$/.test(board.chip.family)) {
        // Pin("GP15") is the same as Pin(15), and LED("GPIO17") the same as LED(17).
        const v = /^["'](?:GP(?:IO)?|BCM)(\d+)["']$/.exec(first.t)?.[1] ?? (BY_NAME.test(first.t) ? board.names['LED_BUILTIN'] : undefined);
        if (v !== undefined) place(a, Number(v), how);
      }
      return;
    }
    if (is(a, '-') && tokens[a + 1]?.k === 'number') return;
    if (ask && first.k === 'text') ask.open = true;
    if (is(a, '{') || (python && (is(a, '[') || is(a, '(')) && closes(a) === b - 1)) return void split(a + 1, closes(a)).forEach(([x, y]) => mark(python && is(a, '{') && is(x + 1, ':') ? x + 2 : x, y, how));
    if (first.k === 'name' && is(a + 1, '[') && closes(a + 1) === b - 1) return python && around(a) ? leave(a, REASONS.counted) : void follow(first.t, functionAt(a), how);
    if (first.k === 'name' && is(a + 1, '(') && closes(a + 1) === b - 1) {
      if (first.t === 'digitalPinToInterrupt') return mark(a + 2, b - 1, { ...how, wakes: true });
      if (/^(?:u?int(?:8|16|32)_t|byte|int|gpio_num_t|tuple|list)$/.test(first.t)) return mark(a + 2, b - 1, how);
      // Slots of their own: Pin(5) in PWM(Pin(5)).
      if (python) return;
    }
    if (is(b - 2, '.') || is(b - 2, '->')) return field(tokens[b - 1]!.t, how);
    let depth = 0;
    for (let i = a; i < b; i++) {
      if (partner.has(i)) depth += closes(i) > i ? 1 : -1;
      if (depth || !is(i, '?')) continue;
      let c = i + 1;
      while (c < b && !is(c, ':')) c++;
      mark(i + 1, c, how);
      mark(c + 1, b, how);
      return;
    }
    // Calculated from names of pins: a person has to look at it.
    if (tokens.slice(a, b).some((x) => x.k === 'name' || x.k === 'number')) leave(a, REASONS.counted);
  };

  /** A value in a struct or an object. */
  const field = (name: string, how: PinUse): void => {
    follow(name, undefined, how);
    for (const [cls, { fields }] of classes) {
      const k = fields.indexOf(name);
      if (k < 0) continue;
      for (let i = 0; i < n; i++) {
        if (!is(i, cls) || tokens[i + 1]?.k !== 'name') continue;
        let b = i + 2;
        const list = is(b, '[');
        if (list) b = closes(b) + 1;
        if (is(b, '=')) b++;
        if (!is(b, '{')) continue;
        const rows = list ? split(b + 1, closes(b)).filter(([x]) => is(x, '{')).map(([x]) => x) : [b];
        for (const row of rows) {
          const cell = split(row + 1, closes(row))[k];
          if (cell) mark(cell[0], cell[1], how);
        }
      }
    }
  };

  /** What was asked about each name already. */
  const seen = new Map<string, PinUse>();
  /** False: this name was followed before, so its pins are known. */
  const follow = (name: string, fn: Fn | undefined, how: PinUse): boolean => {
    const local = fn && (fn.params.includes(name) || declared(name, fn.from, fn.to)) ? fn : undefined;
    const key = `${name}@${local?.from ?? ''}`;
    const before = seen.get(key);
    const all = { ...before, ...how };
    if (before && Object.keys(all).every((k) => k in before)) return false;
    seen.set(key, all);
    const [a, b] = local ? [local.from, local.to] : [0, n];
    const heads: [number, number][] = [];
    if (!python)
      for (const i of named('for', a, b)) {
        if (!is(i + 1, '(')) continue;
        const end = closes(i + 1);
        const loop = counts(i, end, name);
        if (loop === undefined) continue;
        heads.push([i, end]);
        if (loop === null) leave(i, REASONS.counted);
        else run(loop, all);
      }
    for (const i of named(name, a, b)) {
      if (heads.some(([x, y]) => i > x && i < y)) continue;
      if ((is(i - 1, '.') || is(i - 1, '->')) && !is(i - 2, 'this') && !is(i - 2, 'self')) continue;
      if (!local && !defined(i)) {
        // Somewhere else the same name may belong to another value.
        const inside = functionAt(i);
        if (inside && inside.params.includes(name) && !is(i - 1, '->') && !is(i - 1, '.')) continue;
      }
      if (is(i + 1, '=') && !functions.some((f) => i > f.from && i < closes(f.from + 1))) mark(i + 2, endOf(i + 2), all);
      else if (is(i + 1, '[')) {
        let c = closes(i + 1);
        while (is(c + 1, '[')) c = closes(c + 1);
        if (is(c + 1, '=')) mark(c + 2, endOf(c + 2), all);
        else if (is(c + 1, '{')) mark(c + 1, closes(c + 1) + 1, all);
      } else if (tokens[i - 1]?.k === 'name' && !KEYWORDS.test(tokens[i - 1]!.t) && (is(i + 1, '{') || is(i + 1, '(')) && !defined(i)) mark(i + 2, closes(i + 1), all);
      else if (/^(?:\+\+|--|\+=|-=)$/.test(tokens[i + 1]?.t ?? '') || is(i - 1, '++') || is(i - 1, '--')) leave(i, REASONS.counted);
      else if (python && looped(i)) {
        // A loop inside of brackets has names of its own.
        const loop = bracket(looped(i)!) === undefined ? each(looped(i)!) : undefined;
        if (loop) given(loop, loop.names, loop.from, loop.to, name, all);
      } else if (!python && is(i + 1, ':') && !is(i - 1, '?') && tokens[i - 1]?.k === 'name') {
        // for (int pin : PINS)
        const end = tokens.findIndex((x, j) => j > i && x.t === ')');
        mark(i + 2, end, all);
      }
    }
    for (const f of functions) for (const fill of local ? [] : f.fills) if (fill.name === name) mark(fill.from, fill.to, all);
    const index = local?.params.indexOf(name) ?? -1;
    if (local && index >= 0) calls(local, index, all);
    return true;
  };

  /** The `for` that this name of Python stands behind: `for a, b in ...`. */
  const looped = (i: number): number | undefined => {
    let j = i - 1;
    while (j > 0 && (/^[(),]$/.test(tokens[j]!.t) || (tokens[j]!.k === 'name' && !KEYWORDS.test(tokens[j]!.t)))) j--;
    return is(j, 'for') && each(j) && i < each(j)!.from ? j : undefined;
  };

  const declared = (name: string, a: number, b: number): boolean => {
    for (const i of named(name, a + 1, b)) {
      if (python ? is(i + 1, '=') || looped(i) !== undefined : tokens[i - 1]!.k === 'name' && !KEYWORDS.test(tokens[i - 1]!.t)) return true;
    }
    return false;
  };

  /** Reads `for (int pin = 2; pin <= 7; pin++)`. Null when it counts in another way, undefined when it is not about this name. */
  const counts = (i: number, end: number, name: string): Loop | null | undefined => {
    const parts: [number, number][] = [];
    let start = i + 2;
    for (let j = i + 2; j <= end; j++)
      if (is(j, ';') || j === end) {
        parts.push([start, j]);
        start = j + 1;
      }
    if (parts.length !== 3) return undefined;
    const [set, test, step] = parts as [[number, number], [number, number], [number, number]];
    const at = tokens.slice(set[0], set[1]).findIndex((x) => x.t === '=');
    if (at < 1 || !is(set[0] + at - 1, name)) return undefined;
    const a = fixed(set[0] + at + 1, set[1]);
    const b = fixed(test[0] + 2, test[1]);
    const op = tokens[test[0] + 1]?.t;
    const words = tokens.slice(step[0], step[1]).map((x) => x.t);
    const by = words.join('') === `${name}++` || words.join('') === `++${name}` ? 1 : words.join('') === `${name}--` || words.join('') === `--${name}` ? -1 : words[0] === name && words[1] === '+=' ? Number(words[2]) : words[0] === name && words[1] === '-=' ? -Number(words[2]) : NaN;
    if (a === undefined || b === undefined || !is(test[0], name) || !by || !/^[<>]=?$/.test(op ?? '')) return null;
    const pins: number[] = [];
    for (let v = a; pins.length < 80 && (op === '<' ? v < b : op === '<=' ? v <= b : op === '>' ? v > b : v >= b); v += by) pins.push(v);
    // The number also picks something out of a list: then the order matters.
    const body = is(end + 1, '{') ? closes(end + 1) : endOf(end + 1);
    for (let j = end + 1; j < body; j++) if (is(j, name) && (/^[-+*/%]$/.test(tokens[j + 1]?.t ?? '') || /^[-+*/%[]$/.test(tokens[j - 1]?.t ?? ''))) return null;
    const type = tokens.slice(set[0], set[0] + at - 1).map((x) => x.t).join(' ') || 'int';
    return { from: i, to: end, type, name, pins };
  };

  /** A number that is written there, or has a name. */
  const fixed = (a: number, b: number, deep = 0): number | undefined => {
    if (b - a !== 1 || deep > 5) return undefined;
    const x = tokens[a]!;
    if (x.k === 'number') return Number(x.t.replace(/[uUlL']+$/g, ''));
    if (x.k !== 'name') return undefined;
    if (board.names[x.t] !== undefined) return board.names[x.t];
    const i = tokens.findIndex((y, j) => y.t === x.t && y.k === 'name' && is(j + 1, '='));
    return i < 0 ? undefined : fixed(i + 2, endOf(i + 2), deep + 1);
  };

  /** Everything that is handed to this value of an own function. */
  const calls = (fn: Fn, index: number, how: PinUse): void => {
    const hand = (o: number) => {
      const args = split(o + 1, closes(o));
      const named = python ? args.find(([a]) => is(a, fn.params[index]!) && is(a + 1, '=')) : undefined;
      if (named) return mark(named[0] + 2, named[1], how);
      const arg = args[index];
      if (python && arg && is(arg[0] + 1, '=')) return;
      // In a declaration a type and a name stand there.
      if (arg && !(arg[1] - arg[0] > 1 && tokens.slice(arg[0], arg[1]).every((x) => x.k === 'name'))) mark(arg[0], arg[1], how);
    };
    if (python && fn.name === '__init__') {
      for (const i of fn.of === undefined ? [] : named(fn.of)) if (is(i + 1, '(') && !is(i - 1, 'class')) hand(i + 1);
      return;
    }
    const makes = fn.of === fn.name;
    for (const i of named(fn.name)) {
      if (defined(i)) continue;
      if (makes) {
        if (is(i + 1, '(')) hand(i + 1);
        else if (tokens[i + 1]?.k === 'name') {
          let j = i + 1;
          for (;;) {
            if (is(j + 1, '(') || is(j + 1, '{')) hand(j + 1);
            else if (is(j + 1, '[')) {
              let b = closes(j + 1) + 1;
              if (is(b, '=')) b++;
              if (is(b, '{')) for (const [x] of split(b + 1, closes(b))) if (is(x, '{')) hand(x);
            }
            const next = endOf(j + 1);
            if (!is(next, ',') || tokens[next + 1]?.k !== 'name') break;
            j = next + 1;
          }
        }
        continue;
      }
      if (!is(i + 1, '(')) continue;
      if (is(i - 1, '.') || is(i - 1, '->')) {
        const owner = is(i - 2, ']') ? partner.get(i - 2)! - 1 : i - 2;
        if (fn.of && kinds.get(tokens[owner]?.t ?? '') !== fn.of && !python) continue;
      } else if (is(i - 1, '::')) continue;
      hand(i + 1);
    }
  };

  /** Looks for the pins that a call takes. */
  const request = (i: number, by: string, [a, b]: [number, number], how: PinUse, more: Pick<Ask, 'object' | 'value' | 'mode' | 'writes'> = {}): Ask => {
    const from: Ask = { by, how, at: tokens[i]!.at, pins: [], ...more };
    ask = from;
    seen.clear();
    mark(a, b, how);
    ask = undefined;
    if (from.at >= 0 && !calling) asks.push(from);
    return from;
  };
  /** Looks for the address that a call takes. */
  const call = (i: number, by: string, object: string | undefined, arg: [number, number] | undefined, usual?: number): void => {
    calling = true;
    const from = arg && request(i, by, arg, {});
    calling = false;
    const base = { by, at: tokens[i]!.at, ...(object !== undefined && { object }) };
    if (!from) return void (usual !== undefined && called.push({ ...base, address: usual }));
    if (!from.open) for (const { at, length, pin, loop } of from.pins) if (!loop) called.push({ ...base, address: pin, spot: { at, length } });
  };
  /** The address among the values of a library function: which one it is, and what it is when nobody writes it. */
  const addressIn = (signatures: string[], count: number): { k: number; usual?: number } | undefined => {
    for (const s of signatures) {
      const params = /\((.*)\)$/.exec(s)![1]!.split(/,\s*/).filter(Boolean);
      if (count < params.filter((p) => !p.includes('=')).length || count > params.length) continue;
      const k = params.findIndex((p) => ADDRESS.test(p));
      if (k < 0) return undefined;
      const usual = Number(/=\s*(\w+)$/.exec(params[k]!)?.[1] ?? NaN);
      return { k, ...(usual && { usual }) };
    }
    return undefined;
  };

  /** Values of a library function that are pins, with the names it gives them. The same name can take more or fewer values. */
  const pinsOf = (signatures: string[], count: number, cls: string, method: string): [k: number, name: string][] => {
    for (const s of signatures) {
      const params = /\((.*)\)$/.exec(s)![1]!.split(/,\s*/).filter(Boolean);
      const least = params.filter((p) => !p.includes('=')).length;
      if (count < least || count > params.length) continue;
      const found = params.flatMap((p, k) => {
        const m = /^(.*?)\s*(\w+)(?:\s*=.*)?$/.exec(p)!;
        if (/bool|text|float|function/.test(m[1]!)) return [];
        const chip = (cls === 'FS' && method === 'begin' && (count === 1 ? k === 0 : k === 1 && !/bool|text/.test(m[1]!))) || (cls === 'Encoder' && !method);
        // Values that are not written there have no place in the program.
        return k < count && (PIN.test(m[2]!) || chip) ? [[k, m[2]!] as [number, string]] : [];
      });
      return found;
    }
    return [];
  };

  if (python && board.chip.family === 'microbit') {
    schoolPins();
    return { spots, uses, loops, left: [...left.values()], tokens, read: said() };
  }

  /** On a micro:bit each pin is an object: `pin0.write_digital(1)`, `music.play(tune, pin=pin1)`. */
  function schoolPins(): void {
    for (let i = 0; i < n; i++) {
      if (tokens[i]!.k !== 'name' || !is(i + 1, '(') || is(i - 1, 'def')) continue;
      const word = tokens[i]!.t;
      const does = Object.hasOwn(SCHOOL_PIN, word) && is(i - 1, '.') ? SCHOOL_PIN[word] : undefined;
      if (does) {
        const from = is(i - 2, ']') ? closes(i - 2) - 1 : i - 2;
        request(i, does[0], [from, i - 1], does[1]);
        continue;
      }
      const args = split(i + 2, closes(i + 1));
      const owner = is(i - 1, '.') ? tokens[i - 2]?.t : undefined;
      /** Where the pin stands in `microbit.pin0`. */
      const pin = ([a, b]: [number, number]): [number, number] => (is(a, 'microbit') && is(a + 1, '.') ? [a + 2, b] : [a, b]);
      if (word === 'NeoPixel' && args[0]) {
        const object = kept(owner ? i - 2 : i);
        request(i, word, pin(args[0]), { drives: true, pulses: true }, { ...(object !== undefined && { object }) });
      } else if (word === 'time_pulse_us' && args[0]) request(i, 'pulseIn', pin(args[0]), INPUT);
      else if (owner === 'i2c' && args[0] && /^(?:read|write)$/.test(word)) call(i, `i2c.${word}`, owner, args[0]);
      for (const [a, b] of args) {
        if (!is(a + 1, '=')) continue;
        const value = tokens[a]!.t;
        if (value === 'pin' || value === 'return_pin') request(i, 'tone', pin([a + 2, b]), { drives: true, pulses: true });
        else if (/^(?:sda|scl|sclk|mosi|miso|tx|rx)$/.test(value) && word === 'init') request(i, { sda: 'I2C', scl: 'I2C', tx: 'UART', rx: 'UART' }[value] ?? 'SPI', pin([a + 2, b]), value === 'miso' || value === 'rx' ? INPUT : OUTPUT, { value });
      }
    }
  }

  if (python) {
    const pi = board.chip.family === 'linux';
    const zero = named('picozero').length > 0;
    const pins = zero && !pi ? PICOZERO : pi && named('gpiozero').length ? GPIOZERO : {};
    // RPi.GPIO can count the pins of the header instead of those of the chip.
    const header = /\bsetmode\s*\([^)]*\bBOARD\b/.test(code);
    for (let i = 0; i < n; i++) {
      // `digitalio.DigitalInOut(board.D17)`
      const own17 = pi && is(i - 1, '.') && is(i - 2, 'board') ? /^D(\d+)$/.exec(tokens[i]!.t)?.[1] : undefined;
      if (own17) {
        const open = bracket(i);
        const [by, value, object] = [open === undefined ? undefined : tokens[open - 1]?.t, is(i - 3, '=') ? tokens[i - 4]?.t : undefined, kept(i - 2)];
        const from: Ask = { by: by ?? 'board', how: /^(?:PWMOut|NeoPixel)$/.test(by ?? '') ? OUTPUT : INPUT, at: tokens[i]!.at, pins: [], ...(open !== undefined && value !== undefined && { value }), ...(object !== undefined && { object }) };
        ask = from;
        place(i, Number(own17), from.how);
        ask = undefined;
        asks.push(from);
        continue;
      }
      if (tokens[i]!.k !== 'name' || !is(i + 1, '(') || is(i - 1, 'def')) continue;
      const word = tokens[i]!.t;
      const args = split(i + 2, closes(i + 1));
      const [first, ...rest] = args;
      if (is(i - 1, '.') && /^(?:readfrom|writeto|writevto)/.test(word)) call(i, word, tokens[i - 2]?.t, first);
      for (const [a, b] of args) if (/^addr(?:ess)?$/.test(tokens[a]?.t ?? '') && is(a + 1, '=')) call(i, word, undefined, [a + 2, b]);
      if (pi && is(i - 1, '.') && is(i - 2, 'GPIO') && Object.hasOwn(RPI, word)) {
        const way = rest[0] && tokens[rest[0][1] - 1];
        if (first && !header) request(i, `GPIO.${word}`, first, word === 'setup' && way?.t === 'OUT' ? OUTPUT : RPI[word]!, { ...(word === 'setup' && way && { mode: { at: way.at, length: way.t.length, text: way.t } }), ...(word === 'PWM' && { object: kept(i - 2) ?? '' }) });
        continue;
      }
      const own = (Object.hasOwn(pins, word) ? pins[word] : undefined) ?? (Object.hasOwn(SNAKES, word) ? SNAKES[word] : undefined);
      if (own) {
        const [names, how] = own;
        const object = kept(is(i - 1, '.') ? i - 2 : i);
        for (const [k, [a, b]] of args.entries()) {
          const named = is(a + 1, '=');
          const every = names[0] === '*';
          const value = named ? tokens[a]!.t : every ? 'pin' : names[k];
          if (value === undefined || (every ? OPTIONS.test(value) : !names.includes(value)) || is(b - 1, 'None')) continue;
          request(i, word, [named ? a + 2 : a, b], value.startsWith('echo') ? INPUT : how, { value, ...(object !== undefined && { object }) });
        }
        continue;
      }
      if (word === 'I2cLcd' && rest[0] && !is(rest[0][0] + 1, '=')) call(i, word, undefined, rest[0]);
      if (!/^(?:Pin|ADC|PWM|TouchPad|DAC)$/.test(word)) continue;
      if (!first || (is(first[0], 'Pin') && word !== 'Pin') || (is(first[0], 'machine') && word !== 'Pin')) continue;
      const out = rest.some(([a, b]) => tokens.slice(a, b).some((x) => x.t === 'OUT' || x.t === 'PULL_UP' || x.t === 'PULL_DOWN' || x.t === 'OPEN_DRAIN'));
      const outer = is(i - 1, '(') ? tokens[i - 2]?.t : is(i - 1, '.') && is(i - 3, '(') ? tokens[i - 4]?.t : undefined;
      const what = word === 'Pin' ? (outer ?? '') : word;
      // I2C(0, sda=Pin(4), scl=Pin(5))
      const start = is(i - 1, '.') ? i - 2 : i;
      const value = is(start - 1, '=') ? tokens[start - 2]?.t : undefined;
      const within = bracket(start);
      const asker = value !== undefined && within !== undefined && tokens[within - 1]?.k === 'name' && !is(within - 2, 'def') ? tokens[within - 1]!.t : /^(?:ADC|PWM|TouchPad|DAC)$/.test(what) || (what && outer && word === 'Pin' && !KEYWORDS.test(what)) ? what : word;
      const words = rest.flatMap(([a, b]) => tokens.slice(a, b).filter((x) => /^(?:IN|OUT|OPEN_DRAIN|PULL_UP|PULL_DOWN)$/.test(x.t)));
      const [lead, end] = [words[0], words.at(-1)];
      const mode = lead && end && { at: lead.at, length: end.at + end.t.length - lead.at, text: words.map((x) => x.t).join(' ') };
      const object = kept(start);
      channels = word === 'ADC';
      request(i, asker, first, what === 'ADC' ? { reads: true } : what === 'PWM' || what === 'NeoPixel' ? { drives: true, pulses: true } : out || word === 'DAC' ? OUTPUT : INPUT, { ...(object !== undefined && { object }), ...(asker === tokens[within === undefined ? 0 : within - 1]?.t && value !== undefined && { value }), ...(mode && { mode }) });
      channels = false;
    }
    return { spots, uses, loops, left: [...left.values()], tokens, read: said() };
  }

  /** The name in Python that keeps what is made here: `arm = PWM(Pin(5))`, `eyes = [Pin(n) for n in PINS]`. */
  function kept(i: number): string | undefined {
    let row = '';
    for (let open = bracket(i); open !== undefined; open = bracket(i)) {
      if (is(open, '[')) row = '[]';
      i = is(open, '(') && tokens[open - 1]?.k === 'name' ? open - 1 : open;
      while (is(i - 1, '.')) i -= 2;
    }
    return is(i - 1, '=') && tokens[i - 2]?.k === 'name' ? tokens[i - 2]!.t + row : undefined;
  }

  const interrupts = new Map<number, number>();
  for (const [pin, ids] of board.ids) for (const id of ids) for (const f of from.pins.find((p) => p.id === id)?.functions ?? []) if (/^INT\d+$/.test(f)) interrupts.set(Number(f.slice(3)), pin);

  for (let i = 0; i < n; i++) {
    const x = tokens[i]!;
    if (x.k !== 'name') continue;
    if (REGISTER.test(x.t) && board.chip.family === 'avr') {
      leave(i, REASONS.register);
      continue;
    }
    const member = is(i - 1, '.') || is(i - 1, '->');
    // FastLED.addLeds<WS2812B, 6, GRB>(leds, 60)
    if (member && x.t === 'addLeds' && is(i + 1, '<')) {
      const end = tokens.findIndex((y, j) => j > i && y.t === '>');
      const args = split(i + 2, end);
      args.slice(1, args.length > 3 ? 3 : 2).forEach((arg, k) => request(i, 'FastLED.addLeds', arg, { drives: true }, { value: k ? 'clock' : 'data' }));
      continue;
    }
    if (x.t === 'LED_BUILTIN' && board.names['LED_BUILTIN'] !== undefined) {
      place(i, board.names['LED_BUILTIN'], OUTPUT);
      continue;
    }
    if (!member && is(i + 1, '(') && !defined(i)) {
      const args = split(i + 2, closes(i + 1));
      const [first, second] = args;
      if (x.t === 'pinMode' && first) {
        const how = second ? tokens.slice(second[0], second[1]).map((y) => y.t).join('') : '';
        const last = second && tokens[second[1] - 1]!;
        request(i, x.t, first, /^(?:INPUT|0)$/.test(how) ? INPUT : OUTPUT, last && { mode: { at: tokens[second[0]]!.at, length: last.at + last.t.length - tokens[second[0]]!.at, text: how } });
      } else if (x.t === 'attachInterrupt' && first && first[1] - first[0] === 1 && tokens[first[0]]!.k === 'number') {
        const pin = interrupts.get(Number(tokens[first[0]]!.t));
        if (pin !== undefined && board.chip.family === 'avr') place(first[0], pin, { wakes: true }, true);
        else request(i, x.t, first, { wakes: true });
      } else if ((x.t === 'shiftOut' || x.t === 'shiftIn') && first && second) {
        request(i, x.t, first, x.t === 'shiftIn' ? INPUT : OUTPUT, { value: 'data' });
        request(i, x.t, second, OUTPUT, { value: 'clock' });
      } else if (x.t === 'ledcAttachPin' || x.t === 'ledcAttach' || (x.t in CORE && first)) {
        if (first) request(i, x.t, first, CORE[x.t]!);
      } else if (known.has(x.t)) library(x.t, i, args, is(i - 1, '=') ? tokens[i - 2]?.t : undefined);
      continue;
    }
    if (member && is(i + 1, '(')) {
      const owner = is(i - 2, ']') ? partner.get(i - 2)! - 1 : i - 2;
      const cls = kinds.get(tokens[owner]?.t ?? '');
      const made = cls ? known.get(cls) : undefined;
      if (!cls || !made) continue;
      const object = code.slice(tokens[owner]!.at, tokens[i - 1]!.at);
      const args = split(i + 2, closes(i + 1));
      if (cls === 'TwoWire' && /^(?:beginTransmission|requestFrom)$/.test(x.t)) call(i, `${cls}.${x.t}`, object, args[0]);
      if (!SETTERS.test(x.t)) continue;
      const signatures = made.methods.filter((s) => new RegExp(`(?:^|\\s)${x.t}\\(`).test(s));
      const address = cls === 'TwoWire' ? undefined : addressIn(signatures, args.length);
      if (address) call(i, `${cls}.${x.t}`, object, args[address.k], address.usual);
      if (OWN_PINS.test(cls)) continue;
      for (const [k, value] of pinsOf(signatures, args.length, cls, x.t)) request(i, `${cls}.${x.t}`, args[k]!, cls === 'IRrecv' ? INPUT : OUTPUT, { object, value });
      continue;
    }
    if (!known.has(x.t) || is(i - 1, 'class') || is(i - 1, 'struct')) continue;
    // An object: LiquidCrystal lcd(12, 11, 5, 4, 3, 2);
    let j = i + 1;
    while (tokens[j]?.k === 'name') {
      if ((is(j + 1, '(') || is(j + 1, '{')) && !defined(j)) library(x.t, j, split(j + 2, closes(j + 1)), tokens[j]!.t);
      else if (is(j + 1, '[')) {
        let b = closes(j + 1) + 1;
        if (is(b, '=')) b++;
        if (is(b, '{'))
          split(b + 1, closes(b)).forEach(([a, e], k) => {
            if (is(a, '{')) library(x.t, a, split(a + 1, closes(a)), `${tokens[j]!.t}[${k}]`);
            else if (e - a === 1) library(x.t, a, [[a, e]], `${tokens[j]!.t}[${k}]`);
          });
      } else if (!defined(j)) library(x.t, j, [], tokens[j]!.t);
      const next = endOf(j + 1);
      if (!is(next, ',')) break;
      j = next + 1;
    }
  }

  if (board.chip.family === 'esp32')
    for (const { i, by, value, arg, how, kind, mode, address } of idfPins({ code, tokens, is, closes, split, bracket, endOf })) {
      if (address) {
        call(i, by, undefined, arg);
        continue;
      }
      idf = kind;
      const way = mode === undefined ? undefined : tokens[mode];
      const from = request(i, by, arg, how, { ...(value !== undefined && { value }), ...(way && { mode: { at: way.at, length: way.t.length, text: way.t } }) });
      from.writes = (pin) => idfWord(board.chip.model, kind, pin, kind === 'gpio' ? '' : tokens[arg[0]]?.t);
      idf = undefined;
    }

  function library(cls: string, i: number, args: [number, number][], object?: string): void {
    const made = known.get(cls);
    if (!made) return;
    // Two ways to make an object can take as many values. A plain number is not a bus, which tells them apart.
    const plain = ([a, b]: [number, number]): boolean => b - a === 1 && (/^\d/.test(tokens[a]!.t) || new RegExp(`(?:#\\s*define|\\b(?:int|byte|uint8_t))\\s+${tokens[a]!.t}\\b`).test(code));
    const signatures = made.make.filter((s) => !s.split(',').some((p, k) => /\b(?:SPIClass|TwoWire)\b/.test(p) && args[k] && plain(args[k])));
    const address = addressIn(signatures, args.length);
    if (address) call(i, cls, object, args[address.k], address.usual);
    if (args.length) for (const [k, value] of pinsOf(signatures, args.length, cls, '')) request(i, cls, args[k]!, cls === 'IRrecv' || value === 'echo' || value === 'echoPin' ? INPUT : OUTPUT, { ...(object !== undefined && { object }), value });
  }

  // TFT_eSPI and others take their pins from names alone.
  for (let i = 0; i < n; i++) if (tokens[i]!.at < 0 && tokens[i]!.k === 'name' && is(i + 1, '=') && /^(?:TFT|TOUCH)_(?:CS|DC|RST|MOSI|MISO|SCLK|BL)$/.test(tokens[i]!.t)) {
    seen.clear();
    follow(tokens[i]!.t, undefined, OUTPUT);
  }

  return { spots, uses, loops, left: [...left.values()], tokens, read: said() };

  function said(): PinsRead {
    const names: PinsRead['names'] = [];
    const maybe: PinsRead['maybe'] = [];
    const got = new Set(asks.flatMap((x) => x.pins.map((p) => p.at)));
    for (let i = 2; i < n; i++) {
      const [x, name] = [tokens[i]!, tokens[i - 2]!];
      if (!is(i - 1, '=') || name.k !== 'name' || x.at < 0 || functionAt(i) || bracket(i) !== undefined || endOf(i) !== i + 1) continue;
      const spot = spots.get(x.at);
      if (spot?.idf && spot.idf !== 'gpio') continue;
      const pin = spot?.pin ?? (x.k === 'number' ? Number(x.t.replace(/[uUlL']+$/g, '')) : x.k === 'name' ? board.names[x.t] ?? (board.chip.family === 'esp32' && !python ? idfNumber(x.t.replace(/^(?:ADC|DAC|TOUCH)_.*/, '')) : undefined) : undefined);
      if (pin === undefined || !board.ids.has(pin)) continue;
      if (got.has(x.at) || /pin/i.test(name.t)) names.push({ name: name.t, pin, at: x.at });
      // What changes later is not the number of a pin.
      else if (!named(name.t).some((j) => j !== i - 2 && (/^(?:=|\+\+|--|\+=|-=)$/.test(tokens[j + 1]?.t ?? '') || is(j - 1, '++') || is(j - 1, '--')))) maybe.push({ name: name.t, pin, at: x.at });
    }
    const objects = [...kinds].filter(([name, of]) => known.has(of) && places.has(name)).map(([name, of]) => ({ name, of, list: named(name).some((i) => is(i - 1, of) && is(i + 1, '[')) }));
    const bodies: PinsRead['bodies'] = new Map();
    if (!python)
      for (const f of functions) {
        const name = f.of ? `${f.of}::${f.name}` : f.name;
        const more = [...bodies.keys()].filter((k) => k.replace(/#\d+$/, '') === name).length;
        bodies.set(more ? `${name}#${more + 1}` : name, [tokens[f.open]!.at, tokens[f.to]?.at ?? code.length]);
      }
    return { asks, called, names, maybe, objects, bodies, used: new Set(uses.keys()) };
  }
}

/** Lines of a bus that a program uses without naming the pins, by the headers that bring them. */
function buses(code: string): string[] {
  const has = (way: RegExp) => way.test(code);
  return [...(has(/\bWire\b/) ? ['I2C SDA', 'I2C SCL'] : []), ...(has(/\bSPI\b|<SPI\.h>|<SD\.h>|<MFRC522\.h>|<RF24\.h>|<LoRa\.h>/) ? ['SPI MOSI', 'SPI MISO', 'SPI SCK'] : [])];
}

/** In machine code pins are bits of registers, so nothing in the text names them. */
const forChip = (language: string | undefined): boolean => language === 'assembly' || language === 'compiled';

/** Which pins of its board a program uses, by their ids in the catalogue, and what for. */
export function pinsUsed(code: string, item: Item, language?: Language): Map<string, PinUse> {
  const board = boardOf(item, isApp(code) ? 'python' : language);
  const out = new Map<string, PinUse>();
  if (!board || !code.trim() || forChip(language)) return out;
  const { uses } = find(code, item, language === 'python');
  for (const [pin, how] of uses) for (const id of board.ids.get(pin) ?? []) if (item.pins.some((p) => p.id === id) || buttonsOf(item).some((b) => b.pin === id)) out.set(id, how);
  if (language !== 'python')
    for (const bus of buses(code)) for (const p of item.pins) if (p.functions?.includes(bus) && !out.has(p.id) && p.kind === 'io') out.set(p.id, { bus });
  return out;
}

/** What a program that may not be finished yet says about pins. */
export function readPins(code: string, item: Item, language?: Language): PinsRead | undefined {
  return forChip(language) ? undefined : boardOf(item) && find(code, item, language === 'python').read;
}

/** How a program writes a pin of this board. */
function nameOf(board: Board, item: Item, pin: number, python: boolean): string {
  // The light of a Pico goes by its name. On a Pico W it hangs on the radio chip, where no number leads to it.
  if (python && board.chip.family === 'microbit') return Object.keys(board.names).find((name) => board.names[name] === pin) ?? String(pin);
  if (python) return board.chip.family === 'rp2040' && pin === board.names['LED_BUILTIN'] && (pin === 25 || pin === board.numbers.get('WL_GPIO0')) ? '"LED"' : String(pin);
  const names = Object.entries(board.names).filter(([, v]) => v === pin).map(([k]) => k);
  const { family } = board.chip;
  if (family === 'esp32' && !/^(?:seeed|dfrobot|deneyap)/.test(item.id) && item.id !== 'arduino/nano-esp32') return String(pin);
  if (family === 'rp2040' && !/^seeed/.test(item.id)) return String(pin);
  if (item.id === 'arduino/nano-esp32' || !/^(?:seeed|dfrobot|deneyap|wemos|nodemcu|stmicroelectronics)/.test(item.id)) return names.find((x) => /^(?:A\d+|P[A-H]\d+)$/.test(x)) ?? board.ids.get(pin)?.find((id) => /^A\d+$/.test(id) && board.macros[id] === `${pin}`) ?? String(pin);
  return names.find((x) => /^D\d+$/.test(x)) ?? names.find((x) => /^(?:A\d+|P[A-H]\d+)$/.test(x)) ?? String(pin);
}

/**
 * Writes a program for another board: `pins` says which pin of the new board does the work of which old one.
 * What cannot be changed safely is not touched, but named in `left`.
 */
export function moveProgram(code: string, from: Item, to: Item, pins: readonly (readonly [string, string])[], lang: 'tr' | 'en', language?: Language): Moved {
  const [old, next] = [boardOf(from, language), boardOf(to, language)];
  if (!old || !next || !code.trim() || forChip(language)) return { code, changes: 0, left: [] };
  const python = language === 'python';
  const { spots, loops, left, tokens } = find(code, from, python);
  const lineOf = (at: number) => code.slice(0, at).split('\n').length;
  const map = new Map<number, number>();
  for (const [a, b] of pins) {
    const [x, y] = [old.numbers.get(a), next.numbers.get(b)];
    if (x !== undefined && y !== undefined) map.set(x, y);
  }
  const edits: { at: number; length: number; text: string }[] = [];
  const same = from.chip === to.chip;
  let notes = same ? left.filter((l) => l.text !== REASONS.register) : [...left];
  const leave = (at: number, text: Text) => void (notes.some((l) => l.line === lineOf(at)) || notes.push({ line: lineOf(at), text }));

  for (const { at, length, pin, interrupt, channel, idf } of spots.values()) {
    const is = code.slice(at, at + length);
    if (idf) {
      const [now, family] = [map.get(pin), next.chip.family];
      const text = now === undefined || family !== 'esp32' ? undefined : idfWord(next.chip.model, idf, now, is);
      if (text === undefined) leave(at, REASONS.noPin);
      else if (text !== is) edits.push({ at, length, text });
      continue;
    }
    const light = next.names['LED_BUILTIN'];
    // All headers with 40 pins are alike, and this program may write a pin in some other way.
    if (old.chip.family === 'linux' && map.get(pin) === pin) continue;
    // Only a Pico knows "LED".
    const named = is === 'LED_BUILTIN' || (next.chip.family === 'rp2040' && BY_NAME.test(is));
    const now = map.get(pin);
    if (now === undefined) {
      // On some boards the light hangs on a pin that a wire needs now.
      if (light === undefined || !(named || BY_NAME.test(is)) || [...map.values()].includes(light)) leave(at, REASONS.noPin);
      else if (!named) edits.push({ at, length, text: nameOf(next, to, light, true) });
      continue;
    }
    // The light on the board keeps its name as long as the pin next to it has no wire.
    const name = named && now === light ? is : /^D\d+$/.test(is) && old.chip.family === 'linux' ? `D${now}` : nameOf(next, to, now, python);
    const text = interrupt ? `digitalPinToInterrupt(${name})` : name;
    if (text !== is && !((interrupt || (channel && now === pin)) && same)) edits.push({ at, length, text });
  }

  for (const loop of loops) {
    const now = loop.pins.map((p) => map.get(p));
    const [head, tail] = [tokens[loop.from]!.at, tokens[loop.to]!.at + 1];
    if (now.some((p) => p === undefined)) {
      leave(head, REASONS.noPin);
      continue;
    }
    if (now.every((p, i) => p === loop.pins[i])) continue;
    if (python) {
      const list = now.map((p) => nameOf(next, to, p!, true)).join(', ');
      edits.push({ at: head, length: tail - head, text: `(${list}${now.length === 1 ? ',' : ''})` });
      continue;
    }
    let list = `${loop.name}s`;
    while (new RegExp(`\\b${list}\\b`).test(code)) list = `${list}Used`;
    const start = code.lastIndexOf('\n', head) + 1;
    const indent = /^[^\S\n]*/.exec(code.slice(start))![0];
    const type = loop.type.replace(/\bconst\b\s*/, '');
    const before = code.slice(start, head).trim() ? '' : `const ${type} ${list}[] = {${now.map((p) => nameOf(next, to, p!, python)).join(', ')}};\n${indent}`;
    if (!before) leave(head, REASONS.counted);
    else edits.push({ at: head, length: tail - head, text: `${before}for (${type} ${loop.name} : ${list})` });
  }

  if (!python) {
    const family = next.chip.family;
    for (const m of code.matchAll(/^([^\S\n]*#\s*include\s*[<"])([^>"]+)[>"]/gm)) {
      const lib = HEADERS[m[2]!];
      const at = m.index + m[1]!.length;
      const other = lib && standIn(m[2]!, lib, family, next.macros);
      if (/^(?:avr|util)\//.test(m[2]!) && family !== 'avr') leave(at, REASONS.register);
      if (other === undefined) continue;
      const [mine, theirs] = [Object.keys(lib!.classes ?? {}), Object.keys(HEADERS[other]?.classes ?? {})];
      if (other && mine.length && mine.some((c) => theirs.includes(c))) edits.push({ at, length: m[2]!.length, text: other });
      else if (other && m[2] === `${mine[0]}.h` && other === `${theirs[0]}.h`) {
        // The same library under another name: WebServer and ESP8266WebServer.
        edits.push({ at, length: m[2]!.length, text: other });
        for (const word of tokens) if (word.k === 'name' && word.t === mine[0] && word.at > at + m[2]!.length) edits.push({ at: word.at, length: word.t.length, text: theirs[0]! });
      }
      else leave(at, other ? t(`Bu kartta ${m[2]} yok, yerine ${other} var. Program ona göre değişmeli.`, `This board has no ${m[2]}, it uses ${other}. The program has to change for it.`) : t(`Bu kartta ${m[2]} çalışmaz.`, `${m[2]} does not work on this board.`));
    }
    for (const word of ['touchRead', 'dacWrite', 'ledcAttach', 'ledcWrite', 'ledcSetup', 'ledcAttachPin']) {
      const m = new RegExp(`\\b${word}\\s*\\(`).exec(code);
      const can = word === 'touchRead' ? [...next.chip.pins.values()].some((p) => p.touch) : word === 'dacWrite' ? to.pins.some((p) => p.functions?.some((f) => f.startsWith('DAC'))) : family === 'esp32';
      if (m && !can) leave(m.index, t(`Bu kartta ${word} yok.`, `This board has no ${word}.`));
    }
    // Other boards measure in finer steps. The numbers in the program stay as they are.
    if (/\banalogRead\s*\(/.test(code) && old.chip.adcBits !== next.chip.adcBits && !/\banalogReadResolution\s*\(/.test(code)) {
      const setup = /\bvoid\s+setup\s*\(\s*(?:void)?\s*\)\s*\{/.exec(code);
      // A comment must not swallow what stands behind the bracket.
      const tail = setup && /^[^\S\n]*\S/.test(code.slice(setup.index + setup[0].length)) ? '\n ' : '';
      if (next.chip.adcBits > old.chip.adcBits && setup) edits.push({ at: setup.index + setup[0].length, length: 0, text: `\n  analogReadResolution(${old.chip.adcBits});  // ${lang === 'tr' ? 'eski karttaki gibi 0 ile 1023 arası' : 'from 0 to 1023, as on the old board'}${tail}` });
      else if (next.chip.adcBits < old.chip.adcBits && setup && (family === 'rp2040' || family === 'other')) edits.push({ at: setup.index + setup[0].length, length: 0, text: `\n  analogReadResolution(${old.chip.adcBits});  // ${lang === 'tr' ? 'eski karttaki gibi 0 ile 4095 arası' : 'from 0 to 4095, as on the old board'}${tail}` });
      else if (next.chip.adcBits < old.chip.adcBits) leave(/\banalogRead\s*\(/.exec(code)!.index, REASONS.bits);
    }
  }

  notes = notes.sort((a, b) => a.line - b.line);
  let out = code;
  for (const e of edits.sort((a, b) => b.at - a.at)) out = out.slice(0, e.at) + e.text + out.slice(e.at + e.length);
  // Lines are named as they stand in the new program.
  const grown = (line: number) => line + edits.filter((e) => lineOf(e.at) <= line && e.length === 0 && lineOf(e.at) < line).length + edits.filter((e) => e.length > 0 && e.text.includes('\n') && lineOf(e.at) <= line).length;
  return { code: out, changes: edits.length, left: notes.map((l) => ({ ...l, line: grown(l.line) })) };
}

/** How a program writes this pin of a board: `9`, `A0`, `D4`. Undefined when no program can reach it. */
export function writtenPin(item: Item, id: string, language?: Language): string | undefined {
  const board = boardOf(item, language);
  const pin = board?.numbers.get(id);
  if (!board || pin === undefined) return undefined;
  // The rows of lights of a micro:bit have no name in its Python.
  if (board.chip.family === 'microbit' && !Object.values(board.names).includes(pin)) return undefined;
  return forChip(language) ? portOf(board, pin) : nameOf(board, item, pin, language === 'python');
}

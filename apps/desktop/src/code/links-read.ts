import { fold, type Item } from '@coff/catalog';
import { readPins, type Ask, type PinsRead, type Written } from '@coff/sketch';
import { deskOf, DRIVEN, type Desk, type Does, type Hang, type Spot } from './links-desk.ts';
import { idfWant } from './links-idf.ts';
import type { Change, Edit, Place } from './types.ts';
import { stepOf } from './weave.ts';

/** The program beside the desk: which pins stand where in it, and what each of these places expects on the wire. */

/** A pin that is written in the program, with every call that it arrives in. */
export interface Use {
  written: Written;
  asks: Ask[];
  /** Missing: the board has no such pin. */
  spot?: Spot;
}

export interface Read {
  source: string;
  python: boolean;
  desk: Desk;
  pins: PinsRead;
  uses: Use[];
}

/** What the name of a constant says about the part behind it, so that nobody is sent from a lamp to a motor. */
const NAMES: [RegExp, (h: Hang) => boolean][] = [
  [/^(?:leds?|lamps?|lights?|lamba|isik)\d*$/, (h) => /^(?:light|pixels|analog|sense)$/.test(h.does[0]!) || h.load?.item.category === 'led'],
  [/^(?:buzzer|speaker|sound|ses|hoparlor)\d*$/, (h) => /^(?:sound|analog|sense)$/.test(h.does[0]!) || h.load?.item.category === 'sound'],
  [/^(?:motor|fan|pump|pompa|relay|role|pervane)\d*$/, (h) => /^(?:motor|gate|drive)$/.test(h.does[0]!)],
  [/^(?:button|btn|dugme|key|tus)\d*$/, (h) => h.does[0] === 'button'],
  [/^(?:knob|pot|ayar)\d*$/, (h) => h.does[0] === 'analog' && h.item.category !== 'sensor'],
  [/^trig(?:ger)?\d*$/, (h) => h.does[0] === 'trigger'],
  [/^echo\d*$/, (h) => h.does[0] === 'echo'],
  [/^servo\d*$/, (h) => h.does[0] === 'servo'],
];
/** The words of a name: servo and pin in `servoPin` and in `SERVO_PIN`. */
export const wordsOf = (name = ''): string[] => fold(name.replace(/([a-z\d])([A-Z])/g, '$1_$2')).split('_').filter(Boolean);
/** Does this name speak of this part? Undefined: it says nothing about parts. */
export function tells(name: string | undefined, h: Hang): boolean | undefined {
  const words = wordsOf(name);
  const kinds = NAMES.filter(([re]) => words.some((w) => re.test(w)));
  return kinds.length ? kinds.some(([, is]) => is(h)) : undefined;
}

/** With the constants that nothing uses yet, where their name speaks of the part on the pin: `int servo = 9;` with a servo on pin 9. */
export function withNames(desk: Desk, pins: PinsRead): PinsRead {
  const more = pins.maybe.filter(({ name, pin }) => {
    const spot = desk.spots.get(pin);
    // `leds = 8` counts them.
    if (!spot || /s$/i.test(name)) return false;
    const label = (h: Hang) => [h.pin.label, h.pin.id].some((x) => x !== undefined && x.length > 1 && wordsOf(name).includes(fold(x)));
    return spot.hangs.length ? spot.hangs.some((h) => tells(name, h) || label(h)) : !!spot.light && wordsOf(name).some((w) => /^(?:led|light|isik)$/.test(w));
  });
  return more.length ? { ...pins, names: [...pins.names, ...more].sort((a, b) => a.at - b.at) } : pins;
}

let kept: Read[] = [];

/** What is known about a program and the desk around it. Asked again for the same letters, it is there already. */
export function readOf(source: string, place: Place): Read | undefined {
  const desk = deskOf(place);
  if (!desk) return undefined;
  const old = kept.find((r) => r.desk === desk && r.source === source);
  if (old) return old;
  const python = place.language === 'python';
  const found = readPins(source, place.item, python ? 'python' : undefined);
  if (!found) return undefined;
  const pins = withNames(desk, found);
  const uses = new Map<number, Use>();
  for (const ask of pins.asks)
    for (const written of ask.pins) {
      const at = written.loop ? -1 - written.at * 100 - written.pin : written.at;
      const there = uses.get(at);
      if (there) {
        if (!there.asks.includes(ask)) there.asks.push(ask);
        continue;
      }
      const spot = written.name === undefined ? desk.spots.get(written.pin) : undefined;
      uses.set(at, { written, asks: [ask], ...(spot && { spot }) });
    }
  const read = { source, python, desk, pins, uses: [...uses.values()].sort((a, b) => a.written.at - b.written.at) };
  kept = [read, ...kept].slice(0, 4);
  return read;
}

/** What a call expects on its pin. */
export interface Want {
  /** Parts that it can work with, by what they do or by their job in the catalogue. */
  does: readonly Does[];
  job?: RegExp;
  /** What the pin has to be able to do. */
  can: 'digital' | 'analog' | 'pwm' | 'touch' | 'interrupt' | 'dac' | 'out' | 'sda' | 'scl';
  /** It speaks to one kind of part and to nothing else. */
  sure: boolean;
  /** Only this one of several pins with the same job: D4 of a display. */
  pin?: string;
  /** Only parts that this class works with. */
  by?: string;
}

const OUT: readonly Does[] = ['light', 'sound', 'motor', 'gate', 'drive', 'trigger'];
const IN: readonly Does[] = ['button', 'sense', 'echo'];

const want = (can: Want['can'], does: readonly Does[], job?: RegExp, sure = true): Want => ({ can, does, sure, ...(job && { job }) });

/** What libraries call their pins, and the part that belongs there. */
const LIBRARY: [by: RegExp, value: RegExp, Want][] = [
  [/^(?:NewPing|Ultrasonic|UltraSonicDistanceSensor|HCSR04|DistanceSensor)$/, /^trig/, want('out', ['trigger'])],
  [/^(?:NewPing|Ultrasonic|UltraSonicDistanceSensor|HCSR04|DistanceSensor)$/, /^echo/, want('digital', ['echo'])],
  // Which of the two comes first only turns the direction round.
  [/^RotaryIRQ$/, /^/, want('digital', [], /^encoder\.[ab]$/)],
  [/^(?:Angular)?Servo\b/, /^/, want('out', ['servo'])],
  [/^DHT/, /^/, want('digital', ['dht'])],
  [/^OneWire/, /^/, want('digital', ['onewire'])],
  [/^(?:IRrecv|IrReceiver)/, /^pin$/, want('digital', ['ir'])],
  [/^(?:Adafruit_NeoPixel|NeoPixel|FastLED)/, /^(?:pin|data|)$/, want('out', ['pixels'], /^apa102\.data/)],
  [/^FastLED/, /^clock$/, want('out', [], /^apa102\.clock/)],
  [/^TM1637/, /^(?:clock|clk)$/, want('out', [], /^tm1637\.clock/)],
  [/^TM1637/, /^(?:data|dio)$/, want('out', [], /^tm1637\.data/)],
  [/^LedControl/, /^data$/, want('out', [], /^max7219\.data/)],
  [/^LedControl/, /^clock$/, want('out', [], /^max7219\.clock/)],
  [/^LedControl/, /^select$/, want('out', [], /^max7219\.select/)],
  // Digital sound: `dout` goes to an amplifier, `din` comes from a microphone, and `sd` is either.
  [/^I2S/, /^(?:bclk|sck)$/, want('out', [], /^i2s-[\w-]+\.clock$/)],
  [/^I2S/, /^ws$/, want('out', [], /^i2s-[\w-]+\.word$/)],
  [/^I2S/, /^dout$/, want('out', [], /^i2s-amp\.data$/)],
  [/^I2S/, /^din$/, want('digital', [], /^i2s-mic\.data$/)],
  [/^I2S/, /^(?:sd|data)$/, want('digital', [], /^i2s-[\w-]+\.data$/)],
  [/^HX711/, /^data$/, want('digital', [], /^hx711\.data/)],
  [/^HX711/, /^clock$/, want('out', [], /^hx711\.clock/)],
  [/^(?:TwoWire|I2C|SoftI2C)/, /^(?:sda|pin)$/, want('sda', ['sda'])],
  [/^(?:TwoWire|I2C|SoftI2C)/, /^scl$/, want('scl', ['scl'])],
  [/^SoftwareSerial/, /^receivePin$/, want('digital', ['tx'])],
  [/^SoftwareSerial/, /^sendPin$/, want('out', ['rx'])],
  [/^LiquidCrystal\b/, /^rs$/, want('out', [], /^hd44780\.select/)],
  [/^LiquidCrystal\b/, /^enable$/, want('out', [], /^hd44780\.enable/)],
  [/^LiquidCrystal\b/, /^d\d$/, want('out', [], /^hd44780\.data/)],
  [/^MFRC522/, /^select$/, want('out', [], /^mfrc522\.select/)],
  [/^MFRC522/, /^resetPin$/, want('out', [], /^mfrc522\.reset/)],
  [/^(?:Adafruit_(?:ST77|ILI9)|GxEPD2)/, /^cs$/, want('out', [], /^(?!sd-card).*\.select$/)],
  [/^(?:Adafruit_(?:ST77|ILI9)|GxEPD2)/, /^dc$/, want('out', [], /\.command$/)],
  [/^(?:Adafruit_(?:ST77|ILI9)|GxEPD2)/, /^rst$/, want('out', [], /\.reset$/)],
  [/^GxEPD2/, /^busy$/, want('digital', [], /\.busy$/)],
  [/^XPT2046/, /^cs$/, want('out', [], /\.touchSelect$/)],
  [/^XPT2046/, /^irq$/, want('digital', [], /\.touchIrq$/, false)],
  [/^Keypad/, /^/, want('digital', ['scan'])],
  [/^(?:Bounce|Button|ezButton|OneButton)\b/, /^/, want('digital', ['button'], undefined, false)],
  [/^(?:Stepper|AccelStepper)/, /^/, want('out', ['drive', 'motor'], undefined, false)],
  // Classes of picozero and gpiozero.
  [/^(?:(?:Digital|PWM)?LED|RGBLED)$/, /^/, want('out', ['light', 'gate', 'drive'], undefined, false)],
  [/^(?:(?:PWM|Tonal)?Buzzer|Speaker)$/, /^/, want('out', ['sound', 'gate', 'drive'], undefined, false)],
  [/^(?:PhaseEnable)?(?:Motor|Robot)$/, /^/, want('out', ['motor', 'gate', 'drive'], undefined, false)],
  [/^(?:Switch|TouchSensor|MotionSensor|LineSensor|DigitalInputDevice)$/, /^/, want('digital', IN, undefined, false)],
  [/^RotaryEncoder$/, /^/, want('digital', [], /^encoder\.[ab]$/)],
  [/^(?:LEDBoard|LEDBarGraph|TrafficLights)$/, /^/, want('out', ['light', 'gate', 'drive'], undefined, false)],
  // A program for the small state machines of a Pico drives any part.
  [/^StateMachine$/, /^(?:out|set|sideset)_base$/, want('out', [...OUT, 'servo', 'pixels'], undefined, false)],
  [/^StateMachine$/, /^(?:in_base|jmp_pin)$/, want('digital', [...IN, 'dht', 'ir', 'tx'], undefined, false)],
  [/^(?:Pot|Potentiometer|TemperatureSensor|TempSensor|Thermistor)$/, /^/, want('analog', ['analog'], undefined, false)],
];

/** Pins that go by the same names in every library, for the part of that library. */
const ANY: [value: RegExp, Want][] = [
  [/^(?:cs|ss|select|strobe|csn?pin)$/i, want('out', [], /\.select$/)],
  [/^dc$/, want('out', [], /\.command$/)],
  [/^(?:rst|reset|resetPin)$/, want('out', [], /\.reset$/, false)],
  [/^(?:clock|sclk|sck|clk)$/, want('out', ['sck'], /\.clock$/)],
  [/^(?:data|din|mosi|dio)$/, want('out', ['mosi'], /\.data$/)],
  [/^miso$/, want('digital', ['miso'], /\.(?:data|out)$/)],
];

const CORE: Record<string, Want> = {
  digitalWrite: want('out', [...OUT, 'servo'], undefined, false),
  digitalToggle: want('out', OUT, undefined, false),
  shiftOut: want('out', OUT, undefined, false),
  digitalRead: want('digital', IN, undefined, false),
  shiftIn: want('digital', IN, undefined, false),
  pulseIn: want('digital', ['echo'], undefined, false),
  pulseInLong: want('digital', ['echo'], undefined, false),
  digitalPinToInterrupt: want('interrupt', [...IN, 'ir'], undefined, false),
  attachInterrupt: want('interrupt', [...IN, 'ir'], undefined, false),
  analogRead: want('analog', ['analog'], undefined, false),
  analogReadMilliVolts: want('analog', ['analog'], undefined, false),
  analogWrite: want('pwm', OUT, undefined, false),
  ledcAttach: want('pwm', [...OUT, 'servo'], undefined, false),
  ledcAttachPin: want('pwm', [...OUT, 'servo'], undefined, false),
  ledcWriteTone: want('pwm', ['sound', 'gate', 'drive'], undefined, false),
  tone: want('out', ['sound', 'gate', 'drive'], undefined, false),
  noTone: want('out', ['sound', 'gate', 'drive'], undefined, false),
  touchRead: want('touch', [], undefined, false),
  dacWrite: want('dac', [], undefined, false),
  ADC: want('analog', ['analog'], undefined, false),
  PWM: want('pwm', [...OUT, 'servo'], undefined, false),
  TouchPad: want('touch', [], undefined, false),
  DAC: want('dac', [], undefined, false),
  'GPIO.output': want('out', [...OUT, 'servo'], undefined, false),
  'GPIO.input': want('digital', IN, undefined, false),
  'GPIO.PWM': want('out', [...OUT, 'servo'], undefined, false),
};

export function wantOf(ask: Pick<Ask, 'by' | 'value' | 'mode'>): Want | undefined {
  if (/^(?:pinMode|Pin|GPIO\.setup)$/.test(ask.by)) {
    const mode = ask.mode?.text;
    return mode === undefined ? undefined : /OUT/.test(mode) ? want('out', [...DRIVEN], undefined, false) : /^IN|PULL/.test(mode) ? want('digital', [...IN, 'analog', 'dht', 'ir', 'tx', 'scan'], undefined, false) : undefined;
  }
  const own = idfWant(ask);
  if (own) return own;
  const found = CORE[ask.by] ?? LIBRARY.find(([by, value]) => by.test(ask.by) && value.test(ask.value ?? ''))?.[2];
  if (!found) {
    const common = ANY.find(([value]) => value.test(ask.value ?? ''))?.[1];
    return common && { ...common, by: ask.by };
  }
  return /^LiquidCrystal\b/.test(ask.by) && /^d\d$/.test(ask.value ?? '') ? { ...found, pin: ask.value!.toUpperCase() } : found;
}

export const fits = (w: Want, h: Hang): boolean => h.does.some((d) => w.does.includes(d)) || ((w.job?.test(h.job) ?? false) && (w.pin === undefined || w.pin === h.pin.id) && (w.by === undefined || speaksTo(w.by, h.item)));

/** The name that the program has for a pin, where a constant at the top holds it. */
export const constantFor = (read: Read, n: number): string | undefined => read.pins.names.find((x) => x.pin === n)?.name;

/** Lines at the start of `setup()`, where everything is ready before it is used. */
export function intoSetup(read: Read, lines: string): Change | undefined {
  const body = read.pins.bodies.get('setup');
  if (!body || read.source[body[0]] !== '{') return undefined;
  const step = stepOf(read.source, false);
  // A comment behind the bracket stays there.
  const at = body[0] + 1 + (/^[^\S\n]*\/\/[^\n]*(?=\n)/.exec(read.source.slice(body[0] + 1))?.[0].length ?? 0);
  const rest = /^[^\n]*/.exec(read.source.slice(at))![0];
  return { from: at, to: at, insert: `\n${lines.split('\n').map((l) => step + l).join('\n')}${body[1] < at + rest.length && body[1] >= at ? '\n' : ''}` };
}

export const edit = (...changes: Change[]): Edit => ({ changes: changes.sort((a, b) => a.from - b.from) });

/** Parts whose library has another name than their chip. */
const DRIVERS: [RegExp, RegExp][] = [
  [/^(?:LiquidCrystal_I2C|I2cLcd)/, /^(?:hd44780-i2c|pcf8574)$/],
  [/^Adafruit_PWMServoDriver/, /^pca9685$/],
  [/^Adafruit_SHT31/, /^sht3x$/],
  [/^MD_(?:Parola|MAX72XX)/, /^max7219$/],
];
/** Does an object of this class work with this part? */
export const speaksTo = (by: string, item: Item): boolean => {
  const as = item.works?.as;
  if (!as) return false;
  const cls = by.split('.')[0]!;
  return DRIVERS.find(([c]) => c.test(cls))?.[1].test(as) ?? cls.toLowerCase().replace(/_/g, '').includes(as.replace(/[-_]/g, ''));
};

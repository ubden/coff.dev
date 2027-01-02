import { digital, measure, memory, mode, pulse } from '../../core.ts';
import { int, kind, type Table } from '../native.ts';
import type { Alarm, Runner } from '../runner.ts';
import { bare, Class, Float, hinted, Instance, raise, TYPE_ERROR, VALUE_ERROR, type Value } from '../value.ts';
import { core } from '../modules/board.ts';

/**
 * The pins of the micro:bit, its two buttons and what feels a finger. A pin works for one thing at a time here, and
 * the words for these things are those that `get_mode()` gives.
 */
export type Mode = 'unused' | 'write_analog' | 'read_digital' | 'write_digital' | 'display' | 'button' | 'music' | 'audio' | 'touch' | 'i2c' | 'spi';

/** Numbers that the board of Coff gives to what is no pin of the edge. */
export const LOGO = 26;
export const SPEAKER = 27;
export const RUN_MIC = 28;

/** What the pins do before a program changes it. Pins for the columns of the lights stand from left to right. */
export const COLUMNS = [4, 7, 3, 6, 10] as const;
const FIRST: Readonly<Record<number, Mode>> = { ...Object.fromEntries(COLUMNS.map((n) => [n, 'display'])), 5: 'button', 11: 'button', 19: 'i2c', 20: 'i2c' };

const PULL_UP = 0;
const PULL_DOWN = 1;
const NO_PULL = 2;
const CAPACITIVE = 1;
const RESISTIVE = 0;

export class SchoolPin extends Instance {
  readonly n: number;
  constructor(cls: Class, n: number) {
    super(cls);
    this.n = n;
  }
  /** The number in the messages of the board. */
  get told(): number {
    return this.n === LOGO ? 30 : this.n === SPEAKER ? 31 : this.n;
  }
  get name(): string {
    return this.n === LOGO ? 'pin_logo' : this.n === SPEAKER ? 'pin_speaker' : `pin${this.n}`;
  }
}

/** Something that is pressed or touched: how it is now, and what happened since somebody asked. */
class Key {
  down = false;
  presses = 0;
  was = false;
  /** Looks in a row that said the opposite of `down`. */
  private other = 0;
  look(now: boolean): void {
    this.other = now === this.down ? 0 : this.other + 1;
    if (this.other < SURE) return;
    this.other = 0;
    this.down = now;
    if (!now) return;
    this.presses++;
    this.was = true;
  }
}
/** The board looks at its buttons all the time and believes them after about 36 ms, because their contacts bounce. */
const LOOKS = 6000;
const SURE = 6;

interface Pins {
  modes: Map<number, Mode>;
  pulls: Map<number, number>;
  feels: Map<number, number>;
  keys: Map<number, Key>;
  next: Alarm | undefined;
  /** Microseconds of one turn of `write_analog`. All pins share the same clock. */
  period: number;
  /** Pins with a changing voltage, the oldest first. The chip has four places for them. */
  waves: { n: number; value: number }[];
  /** Whether a tone or a melody is playing, and the pin it also goes to. */
  playing: () => boolean;
  sound: number | undefined;
}
export const pinsOf = (m: Runner): Pins =>
  m.keep('microbit pins', () => ({ modes: new Map(), pulls: new Map(), feels: new Map(), keys: new Map(), next: undefined, period: 20_000, waves: [], playing: () => false, sound: undefined }));

export const modeOf = (m: Runner, n: number): Mode => pinsOf(m).modes.get(n) ?? FIRST[n] ?? 'unused';

const FREE = { tr: '0, 1, 2, 8, 12, 13, 14, 15 ve 16', en: '0, 1, 2, 8, 12, 13, 14, 15 and 16' };
/** Somebody else has the pin. */
function busy(m: Runner, p: SchoolPin): never {
  const now = modeOf(m, p.n);
  const [tr, en] = ({
    display: [`${p.name} ışık alanının bir sütununu da çalıştırır. Önce display.off() yaz, ya da boş bir pin seç: ${FREE.tr}.`, `${p.name} also works for a column of the lights. Write display.off() first, or choose a free pin: ${FREE.en}.`],
    button: [`${p.name}, ${p.n === 5 ? 'A' : 'B'} düğmesinin pinidir. Düğmeyi okumak için button_${p.n === 5 ? 'a' : 'b'}.is_pressed() yaz, başka iş için boş bir pin seç: ${FREE.tr}.`, `${p.name} belongs to button ${p.n === 5 ? 'A' : 'B'}. Write button_${p.n === 5 ? 'a' : 'b'}.is_pressed() to read it, and choose a free pin for other things: ${FREE.en}.`],
    i2c: [`${p.name} I2C hattında çalışır. Başka bir pin seç: ${FREE.tr}.`, `${p.name} works for the I2C line. Choose another pin: ${FREE.en}.`],
    spi: [`${p.name} SPI hattında çalışır. Başka bir pin seç: ${FREE.tr}.`, `${p.name} works for the SPI line. Choose another pin: ${FREE.en}.`],
  } as Partial<Record<Mode, [string, string]>>)[now] ?? [`${p.name} şu anda ses çalıyor. Önce music.stop() yaz, ya da sesi pin=None ile yalnız hoparlöre ver.`, `${p.name} is playing a sound right now. Write music.stop() first, or send the sound only to the speaker with pin=None.`];
  return hinted(VALUE_ERROR, tr, en, `Pin ${p.told} in ${now} mode`);
}

/** The pin works for something else from now on. False when it did so already. */
export function acquire(m: Runner, p: SchoolPin, to: Mode): boolean {
  const s = pinsOf(m);
  const now = modeOf(m, p.n);
  // A button is read like any other pin.
  if (now === to || (now === 'button' && to === 'read_digital')) return false;
  const sounding = now === 'music' || now === 'audio';
  if (now === 'display' || now === 'button' || now === 'i2c' || now === 'spi' || (sounding && s.playing())) busy(m, p);
  if (sounding) s.sound = undefined;
  s.waves = s.waves.filter((w) => w.n !== p.n);
  s.modes.set(p.n, to);
  return true;
}
/** Nobody uses the pin any more. */
export function release(m: Runner, n: number): void {
  pinsOf(m).modes.set(n, 'unused');
  mode(core(m), n, 'in');
}
/** Takes a pin for a line such as I2C and lets go the one that was there before. */
export function exchange(m: Runner, before: SchoolPin, now: SchoolPin, to: Mode): SchoolPin {
  acquire(m, now, to);
  if (before !== now && modeOf(m, before.n) === to) release(m, before.n);
  return now;
}

/** Where tones go besides the speaker. None: nowhere else. Nothing given: to pin0. */
export function routeSound(m: Runner, v: Value, to: 'music' | 'audio'): void {
  const s = pinsOf(m);
  const p = v === null ? undefined : typeof v === 'symbol' ? PINS['pin0']! : pinOf(v);
  if (p?.n === SPEAKER) hinted(VALUE_ERROR, 'Hoparlör zaten her sesi çalar, pin_speaker burada yazılmaz. Yalnız hoparlör çalsın istiyorsan pin=None yaz.', 'The speaker plays every sound anyway, so pin_speaker is not allowed here. Write pin=None when only the speaker should play.', 'pin_speaker not allowed');
  if (p?.n !== s.sound) {
    if (s.sound !== undefined) release(m, s.sound);
    s.sound = undefined;
    if (!p) return;
    acquire(m, p, to);
    s.sound = p.n;
  } else if (p) s.modes.set(p.n, to);
}

export const pinOf = (v: Value): SchoolPin => {
  const o = bare(v);
  return o instanceof SchoolPin ? o : hinted(TYPE_ERROR, 'Burada bir pin olmalı, örneğin pin0. Yalnız numarası yetmez.', 'A pin belongs here, for example pin0. Its number alone is not enough.', 'expecting a pin');
};

// ---- a finger, and the buttons

/** Whether a finger lies there, or the circuit brings the pin to ground, which the board cannot tell apart. */
const felt = (m: Runner, n: number): boolean => m.world.touched(n) || (pinsOf(m).feels.get(n) !== CAPACITIVE && n !== LOGO && m.world.level(n) === 0);

/** Looks at the buttons and the gold pads from now on, as the board does it by itself. */
export function watchKeys(m: Runner): void {
  const s = pinsOf(m);
  const look = (): void => {
    for (const [n, key] of s.keys) key.look(n === 5 || n === 11 ? m.world.level(n) === 0 : felt(m, n));
    s.next = m.at(m.time + LOOKS, look);
  };
  for (const n of [5, 11]) if (!s.keys.has(n)) s.keys.set(n, new Key());
  m.cancel(s.next);
  s.next = m.at(m.time, look);
}
export const keyAt = (m: Runner, n: number): Key => pinsOf(m).keys.get(n)!;

/** A pad begins to feel when a program asks it for the first time. */
function pad(m: Runner, p: SchoolPin): Key {
  const s = pinsOf(m);
  if (modeOf(m, p.n) !== 'touch') {
    acquire(m, p, 'touch');
    if (p.n !== LOGO) mode(core(m), p.n, 'in');
  }
  let key = s.keys.get(p.n);
  if (!key) {
    s.keys.set(p.n, (key = new Key()));
    key.down = felt(m, p.n);
    key.was = key.down;
    key.presses = Number(key.down);
  }
  m.took(4);
  return key;
}
/** Gives the number of presses and begins again at zero. */
export const taken = (key: Key): number => {
  const n = key.presses;
  key.presses = 0;
  return n;
};
/** Whether it was pressed since somebody asked the last time. */
export const since = (key: Key): boolean => {
  const { was } = key;
  key.was = false;
  return was;
};

// ---- the changing voltage of `write_analog`

const PLACES = 4;
function wave(m: Runner, p: SchoolPin, value: number): void {
  const s = pinsOf(m);
  const there = s.waves.find((w) => w.n === p.n);
  if (there) there.value = value;
  else {
    if (s.waves.length >= PLACES) {
      const first = s.waves.shift()!;
      m.world.note('microbit waves', `write_analog aynı anda en çok ${PLACES} pinde çalışır. ${PLACES + 1}. pin yazılınca pin${first.n} durdu. Onu kullanmaya devam etmek için başka bir pine write_analog(0) yaz.`, `write_analog works on at most ${PLACES} pins at a time. Pin${first.n} stopped when a pin number ${PLACES + 1} came. Write write_analog(0) for another pin to go on with it.`);
      mode(core(m), first.n, 'in');
    }
    s.waves.push({ n: p.n, value });
  }
  show(m, p.n, value);
}
const show = (m: Runner, n: number, value: number): void => pulse(core(m), n, value >= 1023 ? 1 : value / 1024, 1e6 / pinsOf(m).period);

function setPeriod(m: Runner, p: SchoolPin, us: number, least: number): void {
  const s = pinsOf(m);
  if (us < least) hinted(VALUE_ERROR, `Bir turun en kısa süresi ${least === 1000 ? '1 milisaniyedir' : `${least} mikrosaniyedir`}.`, `One turn takes at least ${least === 1000 ? '1 millisecond' : `${least} microseconds`}.`, 'invalid period');
  // A pin that does something else than a wave begins one here, with nothing on it.
  if (!s.waves.some((w) => w.n === p.n)) wave(m, p, 0);
  if (us !== s.period && s.waves.filter((w) => w.value).length > 1) m.world.note('microbit period', 'write_analog için bütün pinler aynı saati kullanır. Süreyi bir pinde değiştirmek öteki pinlerde de değiştirdi.', 'All pins share one clock for write_analog. Changing the period for one pin changed it for the others, too.');
  s.period = us;
  for (const w of s.waves) show(m, w.n, w.value);
}

// ---- reading and writing

const PULLS: Record<number, 'up' | 'down' | 'in'> = { [PULL_UP]: 'up', [PULL_DOWN]: 'down', [NO_PULL]: 'in' };
const listen = (m: Runner, p: SchoolPin): void => mode(core(m), p.n, PULLS[pinsOf(m).pulls.get(p.n) ?? PULL_DOWN]!);

function readDigital(m: Runner, p: SchoolPin): number {
  m.sync();
  if (acquire(m, p, 'read_digital')) listen(m, p);
  return digital(core(m), p.n);
}
function writeDigital(m: Runner, p: SchoolPin, v: Value): void {
  const value = int(v);
  if (value >> 1) hinted(VALUE_ERROR, `write_digital yalnız 0 ve 1 yazar, ${value} verildi. Ara değerler için write_analog(${Math.max(0, Math.min(1023, value))}) yaz.`, `write_digital only writes 0 and 1, but ${value} was given. Write write_analog(${Math.max(0, Math.min(1023, value))}) for what lies between.`, 'value must be 0 or 1');
  acquire(m, p, 'write_digital');
  memory(core(m)).high.set(p.n, value);
  mode(core(m), p.n, 'out');
}
function writeAnalog(m: Runner, p: SchoolPin, v: Value): void {
  const value = v instanceof Float ? Math.trunc(v.v + 0.5) : int(v);
  if (value < 0 || value > 1023) hinted(VALUE_ERROR, `write_analog 0 ile 1023 arasında bir sayı alır, ${value} verildi.`, `write_analog takes a number from 0 to 1023, but ${value} was given.`, 'value must be between 0 and 1023');
  acquire(m, p, 'write_analog');
  wave(m, p, value);
  if (!value) acquire(m, p, 'unused');
}
function readAnalog(m: Runner, p: SchoolPin): number {
  m.sync();
  if (acquire(m, p, 'unused') || memory(core(m)).mode.get(p.n) !== 'in') mode(core(m), p.n, 'in');
  m.took(30);
  return measure(core(m), m.world.volts(p.n), undefined);
}

const DIGITAL: Table = {
  PULL_UP,
  PULL_DOWN,
  NO_PULL,
  'read_digital()': (m: Runner, p: SchoolPin) => readDigital(m, p),
  'write_digital(value, /)': (m: Runner, p: SchoolPin, v: Value) => writeDigital(m, p, v),
  'write_analog(value, /)': (m: Runner, p: SchoolPin, v: Value) => writeAnalog(m, p, v),
  'set_analog_period(period, /)': (m: Runner, p: SchoolPin, v: Value) => setPeriod(m, p, int(v) * 1000, 1000),
  'set_analog_period_microseconds(period, /)': (m: Runner, p: SchoolPin, v: Value) => setPeriod(m, p, int(v), 256),
  // The board gives -1 as long as the pin has no changing voltage.
  'get_analog_period_microseconds()': (m: Runner, p: SchoolPin) => (pinsOf(m).waves.some((w) => w.n === p.n) ? pinsOf(m).period : -1),
  'set_pull(value, /)': (m: Runner, p: SchoolPin, v: Value) => {
    const pull = int(v);
    if (!(pull in PULLS)) hinted(VALUE_ERROR, `set_pull içine ${p.name}.PULL_UP, ${p.name}.PULL_DOWN ya da ${p.name}.NO_PULL yazılır.`, `Write ${p.name}.PULL_UP, ${p.name}.PULL_DOWN or ${p.name}.NO_PULL in set_pull.`, 'invalid pull');
    acquire(m, p, 'read_digital');
    pinsOf(m).pulls.set(p.n, pull);
    listen(m, p);
  },
  'get_pull()': (m: Runner, p: SchoolPin) => {
    const now = modeOf(m, p.n);
    if (now !== 'read_digital' && now !== 'button') hinted(VALUE_ERROR, `${p.name} şu anda okunan bir pin değil. Önce ${p.name}.read_digital() ya da ${p.name}.set_pull(...) yaz.`, `${p.name} is no pin that is read right now. Write ${p.name}.read_digital() or ${p.name}.set_pull(...) first.`, `Pin ${p.told} in ${now} mode`);
    return pinsOf(m).pulls.get(p.n) ?? (now === 'button' ? PULL_UP : PULL_DOWN);
  },
  'get_mode()': (m: Runner, p: SchoolPin) => modeOf(m, p.n),
};
const ANALOG: Table = { 'read_analog()': (m: Runner, p: SchoolPin) => readAnalog(m, p) };
const TOUCH: Table = {
  RESISTIVE,
  CAPACITIVE,
  'is_touched()': (m: Runner, p: SchoolPin) => pad(m, p).down,
  'was_touched()': (m: Runner, p: SchoolPin) => since(pad(m, p)),
  'get_touches()': (m: Runner, p: SchoolPin) => taken(pad(m, p)),
  'set_touch_mode(value, /)': (m: Runner, p: SchoolPin, v: Value) => {
    const way = int(v);
    if (way !== RESISTIVE && way !== CAPACITIVE) raise(VALUE_ERROR, 'invalid mode');
    pad(m, p);
    pinsOf(m).feels.set(p.n, way);
  },
  'touch_calibrate()': (m: Runner, p: SchoolPin) => void pad(m, p),
};
const KINDS = {
  digital: kind('MicroBitDigitalPin', undefined, DIGITAL),
  analog: kind('MicroBitAnalogDigitalPin', undefined, { ...DIGITAL, ...ANALOG }),
  touch: kind('MicroBitTouchPin', undefined, { ...DIGITAL, ...ANALOG, ...TOUCH }),
  logo: kind('MicroBitTouchOnlyPin', undefined, TOUCH),
};

/** All pins by their names in the program. There are no pins 17 and 18: they are 3V on the edge. */
export const PINS: Readonly<Record<string, SchoolPin>> = Object.fromEntries(
  [...Array.from({ length: 17 }, (_, n) => n), 19, 20, LOGO, SPEAKER].map((n) => {
    const p = new SchoolPin(n === LOGO ? KINDS.logo : n < 3 ? KINDS.touch : n === 3 || n === 4 || n === 10 ? KINDS.analog : KINDS.digital, n);
    return [p.name, p];
  }),
);

// ---- buttons

export class SchoolButton extends Instance {
  readonly n: number;
  constructor(cls: Class, n: number) {
    super(cls);
    this.n = n;
  }
}
const BUTTON = kind('MicroBitButton', undefined, {
  'is_pressed()': (m: Runner, b: SchoolButton) => keyAt(m, b.n).down,
  'was_pressed()': (m: Runner, b: SchoolButton) => since(keyAt(m, b.n)),
  'get_presses()': (m: Runner, b: SchoolButton) => taken(keyAt(m, b.n)),
});
export const BUTTONS = { button_a: new SchoolButton(BUTTON, 5), button_b: new SchoolButton(BUTTON, 11) };

import { pulse } from '../../core.ts';
import { int, kind, MISSING, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { Class, hinted, Instance, raise, RUNTIME_ERROR, VALUE_ERROR, type Value } from '../value.ts';
import { CLOCK, clockOf, core, each, familyOf, given, nameOf } from './board.ts';
import { onlyListens } from '../../core.ts';
import { pinAt, pinOf, type Pin } from './pins.ts';

/** machine.PWM: a pin that switches by itself, many times a second. Every port counts in its own way. */
export abstract class Pwm extends Instance {
  readonly pin: Pin;
  constructor(cls: Class, pin: Pin) {
    super(cls);
    this.pin = pin;
  }
  abstract set(m: Runner, freq: Value, duty: Value, u16: Value, ns: Value): void;
  abstract hertz(m: Runner): number;
  abstract setHertz(m: Runner, hertz: number): void;
  /** Share of the time that the pin is 1, in the units that the program asks for. */
  abstract u16(m: Runner): number;
  abstract setU16(m: Runner, v: number): void;
  abstract ns(m: Runner): number;
  abstract setNs(m: Runner, ns: number): void;
  duty(m: Runner): number {
    return Math.round((this.u16(m) * 1024) / 65536);
  }
  setDuty(m: Runner, v: number): void {
    this.setU16(m, Math.round((v * 65535) / 1023));
  }
  abstract end(m: Runner): void;
  abstract show(m: Runner): string;
}

// ---- the Pico: counters with two outputs each

interface Slice {
  /** Undefined until a program has set a frequency. */
  hertz: number | undefined;
  /** Sixteenths by which the clock is divided, and steps in one round. */
  div: number;
  steps: number;
  /** Steps with a 1, for both outputs. */
  high: [number | undefined, number | undefined];
  /** What the program asked for, because a new frequency keeps the share. */
  asked: [((s: Slice) => number) | undefined, ((s: Slice) => number) | undefined];
  pins: Set<Pin>;
}

/** Tells the circuit what the pins of a counter do now. */
function renew(m: Runner, s: Slice): void {
  for (const p of s.pins) {
    if (p.alt !== 'PWM') continue;
    const high = s.high[(p.n & 1) as 0 | 1];
    pulse(core(m), p.n, s.hertz === undefined || high === undefined ? 0 : high / s.steps, (CLOCK(m) * 16) / s.div / s.steps);
  }
}

/** Microseconds until a program that writes only small numbers hears about it. */
const PATIENCE = 500_000;

class PicoPwm extends Pwm {
  /** The largest number that the program wrote, and whether somebody looks at it later. */
  private most = 0;
  private asked = false;
  private slice(m: Runner): Slice {
    const all = m.keep('slices', () => {
      const slices = new Map<number, Slice>();
      clockOf(m).told.push(() => slices.forEach((s) => renew(m, s)));
      return slices;
    });
    const n = (this.pin.n >> 1) & 7;
    let s = all.get(n);
    if (!s) all.set(n, (s = { hertz: undefined, div: 16, steps: 65535, high: [undefined, undefined], asked: [undefined, undefined], pins: new Set() }));
    return s;
  }
  private get side(): 0 | 1 {
    return (this.pin.n & 1) as 0 | 1;
  }

  set(m: Runner, freq: Value, _: Value, u16: Value, ns: Value): void {
    const { pins } = this.slice(m);
    const n = this.pin.n;
    for (const p of pins) {
      if (p === this.pin || p.alt !== 'PWM') pins.delete(p);
      else if (((p.n ^ n) & 1) === 0) m.world.note(`pwm same ${n}`, `${nameOf(m, p.n)} ile ${nameOf(m, n)} aynı PWM çıkışını paylaşır: ikisi hep aynı şeyi yapar. Birini başka bir pine taşı.`, `${nameOf(m, p.n)} and ${nameOf(m, n)} share one PWM output, so both always do the same. Move one of them to another pin.`);
    }
    pins.add(this.pin);
    this.pin.lend('PWM');
    if (given(freq)) this.setHertz(m, int(freq));
    if (given(u16)) this.setU16(m, int(u16));
    if (given(ns)) this.setNs(m, int(ns));
    this.update(m);
  }
  hertz(m: Runner): number {
    const s = this.slice(m);
    return s.hertz === undefined ? 0 : Math.round((CLOCK(m) * 16) / s.div / s.steps);
  }
  setHertz(m: Runner, hertz: number): void {
    const s = this.slice(m);
    const clock = CLOCK(m) * 16;
    // The counter goes up to 65534 at most, so slow rounds need a slower clock.
    const div = Math.max(16, Math.ceil(clock / (Math.max(1, hertz) * 65535)));
    if (hertz < 1 || div >= 256 * 16) hinted(VALUE_ERROR, 'Bu frekans çok küçük. PWM bu kartta en az saniyede 8 kez açılıp kapanır. Daha yavaş yanıp sönmesi için time.sleep ya da Timer kullan.', 'This frequency is too small. PWM on this board switches at least 8 times a second. To blink more slowly use time.sleep or a Timer.', 'freq too small');
    const steps = Math.round(clock / div / hertz);
    if (steps < 2) raise(VALUE_ERROR, 'freq too large');
    const before = this.hertz(m);
    Object.assign(s, { hertz, div, steps });
    const other = [...s.pins].find((p) => p !== this.pin && p.alt === 'PWM' && ((p.n ^ this.pin.n) & 1));
    if (other && before && Math.abs(before - this.hertz(m)) > 1) m.world.note(`pwm pair ${this.pin.n >> 1}`, `${nameOf(m, this.pin.n)} ile ${nameOf(m, other.n)} aynı PWM sayacını kullanır: frekansları hep aynıdır. İki ayrı frekans için birini başka bir pine taşı.`, `${nameOf(m, this.pin.n)} and ${nameOf(m, other.n)} use the same PWM counter, so their frequency is always the same. Move one of them to another pin for two frequencies.`);
    for (const i of [0, 1] as const) s.high[i] = s.asked[i]?.(s);
    this.update(m);
  }
  private ask(m: Runner, how: (s: Slice) => number): void {
    const s = this.slice(m);
    s.asked[this.side] = how;
    s.high[this.side] = how(s);
    this.update(m);
    if (s.hertz === undefined) m.world.note(`pwm freq ${this.pin.n}`, 'PWM frekansı verilmediği için pin hiçbir şey yapmıyor. Önce şunu yaz: pwm.freq(1000)', 'The pin does nothing because the PWM has no frequency yet. Write pwm.freq(1000) first.');
  }
  u16(m: Runner): number {
    const s = this.slice(m);
    return s.hertz === undefined ? 0 : Math.min(65535, Math.round(((s.high[this.side] ?? 0) * 65535) / s.steps));
  }
  setU16(m: Runner, v: number): void {
    const share = Math.max(0, Math.min(65535, v));
    this.most = Math.max(this.most, v);
    // A light that gets brighter bit by bit begins this small too. Only a program that stays there means something else.
    if (v > 0 && v <= 255 && m.mine && !this.asked) {
      this.asked = true;
      m.at(m.time + PATIENCE, () => {
        if (this.most <= 255) m.world.note(`pwm small ${this.pin.n}`, `duty_u16 0 ile 65535 arasında bir sayı alır. ${v} neredeyse hiç demektir: yarısı için 32768 yaz.`, `duty_u16 takes a number from 0 to 65535. ${v} is next to nothing: write 32768 for half.`);
      });
    }
    this.ask(m, (s) => Math.round((share * s.steps) / 65535));
  }
  ns(m: Runner): number {
    const s = this.slice(m);
    return s.hertz === undefined ? 0 : Math.round(((s.high[this.side] ?? 0) * 1e9 * s.div) / (CLOCK(m) * 16));
  }
  setNs(m: Runner, ns: number): void {
    const clock = CLOCK(m) * 16;
    this.ask(m, (s) => Math.max(0, Math.min(s.steps, Math.round((ns * clock) / s.div / 1e9))));
  }
  private update(m: Runner): void {
    renew(m, this.slice(m));
  }
  end(m: Runner): void {
    const s = this.slice(m);
    s.hertz = undefined;
    this.update(m);
    s.pins.clear();
  }
  show(): string {
    return `<PWM slice=${(this.pin.n >> 1) & 7} channel=${this.side} invert=0>`;
  }
}

// ---- the ESP32: a channel for each pin

/** Pins that can have PWM at the same time. */
const CHANNELS: Record<string, number> = { esp32: 16, 'esp32-s2': 8, 'esp32-s3': 8, 'esp32-c3': 6, 'esp32-c6': 6, 'esp32-h2': 6 };

class EspPwm extends Pwm {
  freq = 0;
  /** Share of the time with a 1, 0 to 1, or its length in nanoseconds. */
  private share = 0.5;
  private length: number | undefined;
  private last: ['duty' | 'duty_u16' | 'duty_ns', number] = ['duty', 512];
  private channel = -1;

  private taken(m: Runner): Map<Pin, EspPwm> {
    return m.keep('channels', () => new Map<Pin, EspPwm>());
  }
  set(m: Runner, freq: Value, duty: Value, u16: Value, ns: Value): void {
    if ([duty, u16, ns].filter(given).length > 1) raise(VALUE_ERROR, "only one of parameters 'duty', 'duty_u16' or 'duty_ns' is allowed");
    const taken = this.taken(m);
    const before = taken.get(this.pin);
    if (before && before !== this) {
      // A second object for the same pin goes on with what the first one did.
      const { freq: f, share, length, last, channel } = before;
      Object.assign(this, { freq: f, share, length, last, channel });
    }
    if (this.channel < 0) {
      for (const p of taken.keys()) if (p.alt !== 'PWM') taken.delete(p);
      const count = CHANNELS[m.world.chip.model] ?? 8;
      if (taken.size >= count) hinted(RUNTIME_ERROR, `Bu çipte aynı anda en çok ${count} pin PWM yapabilir. Kullanmadığını deinit() ile bırak.`, `At most ${count} pins can have PWM on this chip at a time. Give back one that you do not need with deinit().`, `out of PWM channels:${count}`);
      const used = new Set([...taken.values()].map((p) => p.channel));
      this.channel = Array.from({ length: count }, (_, i) => i).find((i) => !used.has(i))!;
    }
    taken.set(this.pin, this);
    this.pin.lend('PWM');
    this.setHertz(m, given(freq) ? int(freq) : this.freq || 5000);
    if (given(duty)) this.setDuty(m, int(duty));
    if (given(u16)) this.setU16(m, int(u16));
    if (given(ns)) this.setNs(m, int(ns));
  }
  private alive(): void {
    if (this.channel < 0) hinted(RUNTIME_ERROR, 'deinit() çağrıldıktan sonra bu PWM artık çalışmaz. Yeniden PWM(...) yap ya da init(...) çağır.', 'This PWM does not work any more after deinit(). Make a new PWM(...), or call init(...).', 'PWM inactive');
  }
  private update(m: Runner): void {
    pulse(core(m), this.pin.n, this.length === undefined ? this.share : Math.min(1, (this.length * this.freq) / 1e9), this.freq);
  }
  hertz(): number {
    this.alive();
    return this.freq;
  }
  setHertz(m: Runner, hertz: number): void {
    this.alive();
    if (hertz < 1 || hertz > 40e6) hinted(VALUE_ERROR, 'Frekans 1 ile 40000000 arasında olmalı.', 'The frequency has to be between 1 and 40000000.', 'frequency must be from 1Hz to 40MHz');
    this.freq = hertz;
    this.update(m);
  }
  private put(m: Runner, name: 'duty' | 'duty_u16' | 'duty_ns', v: number, most: number, words: string): void {
    this.alive();
    if (v < 0 || v > most) hinted(VALUE_ERROR, `${name} 0 ile ${most} arasında bir sayı alır, ${v} verildi.${name === 'duty' && v <= 65535 && v > 0 ? ' 65535\'e kadar sayılar için duty_u16 var.' : ''}`, `${name} takes a number from 0 to ${most}, but ${v} was given.${name === 'duty' && v <= 65535 && v > 0 ? ' For numbers up to 65535 there is duty_u16.' : ''}`, words);
    this.last = [name, v];
    this.length = name === 'duty_ns' ? v : undefined;
    // 1023 and 65535 mean always on.
    if (name !== 'duty_ns') this.share = v >= most ? 1 : v / (most + 1);
    this.update(m);
  }
  override duty(): number {
    this.alive();
    return this.last[0] === 'duty' ? this.last[1] : Math.min(1023, Math.floor(this.now * 1024));
  }
  override setDuty(m: Runner, v: number): void {
    this.put(m, 'duty', v, 1023, 'duty must be from 0 to 1023');
  }
  private get now(): number {
    return this.length === undefined ? this.share : Math.min(1, (this.length * this.freq) / 1e9);
  }
  u16(): number {
    this.alive();
    return this.last[0] === 'duty_u16' ? this.last[1] : Math.min(65535, Math.round(this.now * 65536));
  }
  setU16(m: Runner, v: number): void {
    this.put(m, 'duty_u16', v, 65535, 'duty_u16 must be from 0 to 65535');
  }
  ns(): number {
    this.alive();
    return this.length ?? Math.round((this.share * 1e9) / this.freq);
  }
  setNs(m: Runner, ns: number): void {
    const most = Math.floor(1e9 / this.freq);
    this.put(m, 'duty_ns', ns, most, `duty_ns must be from 0 to ${most} ns`);
  }
  end(m: Runner): void {
    this.taken(m).delete(this.pin);
    this.channel = -1;
    this.freq = 0;
    this.share = 0.5;
    pulse(core(m), this.pin.n, 0);
  }
  show(m: Runner): string {
    if (this.channel < 0) return `PWM(Pin(${this.pin.n}))`;
    // The faster it switches, the fewer steps fit into one round of the clock of 80 MHz.
    const bits = Math.min(m.world.chip.model === 'esp32' ? 16 : 14, Math.max(1, Math.floor(Math.log2(80e6 / this.freq))));
    const [name, v] = this.last;
    return `PWM(Pin(${this.pin.n}), freq=${this.freq}, ${name}=${v}, resolution=${bits}, (duty=${(this.now * 100).toFixed(2)}%, resolution=${(100 / 2 ** bits).toFixed(3)}%), mode=0, channel=${this.channel & 7}, timer=0)`;
  }
}

// ---- the ESP8266: one frequency for all pins

class Esp8266Pwm extends Pwm {
  /** 0 to 1024. */
  private level = 0;
  private on = false;
  private all(m: Runner): { hertz: number; list: Set<Esp8266Pwm> } {
    return m.keep('soft pwm', () => ({ hertz: 500, list: new Set<Esp8266Pwm>() }));
  }
  set(m: Runner, freq: Value, duty: Value, u16: Value, ns: Value): void {
    const { list } = this.all(m);
    for (const p of list) {
      if (p.pin !== this.pin) continue;
      this.level = p.level;
      list.delete(p);
    }
    if (this.pin.n === 16) hinted(VALUE_ERROR, '16 numaralı pin PWM yapamaz. Başka bir pin seç.', 'Pin 16 cannot do PWM. Choose another pin.', 'PWM not supported on pin 16');
    list.add(this);
    this.on = true;
    this.pin.lend('PWM');
    if (given(freq)) this.setHertz(m, int(freq));
    if (given(duty)) this.setDuty(m, int(duty));
    if (given(u16)) this.setU16(m, int(u16));
    if (given(ns)) this.setNs(m, int(ns));
    this.update(m);
  }
  hertz(m: Runner): number {
    return this.all(m).hertz;
  }
  setHertz(m: Runner, hertz: number): void {
    const all = this.all(m);
    if (hertz > 1000) m.world.note('pwm fast', `ESP8266 PWM ile en çok 1000 Hz yapar, ${hertz} yerine 1000 kullanılıyor.`, `PWM of the ESP8266 goes up to 1000 Hz, so it uses 1000 instead of ${hertz}.`);
    all.hertz = Math.max(1, Math.min(1000, hertz));
    for (const p of all.list) p.update(m);
  }
  override duty(): number {
    return this.level;
  }
  override setDuty(m: Runner, v: number): void {
    if (v > 1023) m.world.note(`pwm duty ${this.pin.n}`, `duty bu kartta 0 ile 1023 arasında bir sayı alır, ${v} yerine en çoğu kullanılıyor.`, `duty takes a number from 0 to 1023 on this board, so ${v} means all of it.`);
    this.level = Math.max(0, Math.min(1023, v));
    this.update(m);
  }
  u16(): number {
    return Math.round((this.level * 65535) / 1024);
  }
  setU16(m: Runner, v: number): void {
    this.level = Math.round((Math.max(0, Math.min(65535, v)) * 1024) / 65535);
    this.update(m);
  }
  ns(m: Runner): number {
    return Math.round((this.level * 1e9) / 1024 / this.hertz(m));
  }
  setNs(m: Runner, ns: number): void {
    this.setU16(m, Math.round((ns * this.hertz(m) * 65535) / 1e9));
  }
  private update(m: Runner): void {
    if (this.on && this.pin.alt === 'PWM') pulse(core(m), this.pin.n, this.level >= 1023 ? 1 : this.level / 1024, this.hertz(m));
  }
  end(m: Runner): void {
    this.all(m).list.delete(this);
    this.on = false;
    pulse(core(m), this.pin.n, 0);
  }
  show(m: Runner): string {
    return this.on ? `PWM(${this.pin.n}, freq=${this.hertz(m)}, duty=${this.level})` : `PWM(${this.pin.n})`;
  }
}

const KINDS = { rp2040: PicoPwm, esp32: EspPwm, esp8266: Esp8266Pwm };
const PWM = each((family) => {
  const pico = family === 'rp2040';
  const ways = `freq=None, *, ${pico ? '' : 'duty=None, '}duty_u16=None, duty_ns=None${pico || family === 'esp32' ? ', invert=None' : ''}`;
  const order = (v: Value[]): [Value, Value, Value, Value] => (pico ? [v[0], null, v[1], v[2]] : [v[0], v[1], v[2], v[3]]);
  const table: Table = {
    [`init(${ways})`]: (m: Runner, self: Pwm, ...v: Value[]) => self.set(m, ...order(v)),
    'deinit()': (m: Runner, self: Pwm) => self.end(m),
    'freq(value=..., /)': (m: Runner, self: Pwm, v: Value) => (v === MISSING ? self.hertz(m) : self.setHertz(m, int(v))),
    'duty_u16(value=..., /)': (m: Runner, self: Pwm, v: Value) => (v === MISSING ? self.u16(m) : self.setU16(m, int(v))),
    'duty_ns(value=..., /)': (m: Runner, self: Pwm, v: Value) => (v === MISSING ? self.ns(m) : self.setNs(m, int(v))),
    ...(!pico && { 'duty(value=..., /)': (m: Runner, self: Pwm, v: Value) => (v === MISSING ? self.duty(m) : self.setDuty(m, int(v))) }),
    '__str__()': (m: Runner, self: Pwm) => self.show(m),
    '__repr__()': (m: Runner, self: Pwm) => self.show(m),
  };
  return kind(`PWM(pin, ${ways})`, (m: Runner, cls: Class, dest: Value, ...v: Value[]) => {
    const pin = pinOf(m, dest);
    const { chip } = m.world;
    if (pin.outside) hinted(VALUE_ERROR, 'Bu kartın kendi ışığı WiFi çipine bağlı, PWM ile kısılamaz. Başka bir pine bir LED tak.', 'The light of this board hangs on the WiFi chip and cannot be dimmed with PWM. Connect an LED to another pin.', 'expecting a regular GPIO Pin');
    if (family === 'esp32' && onlyListens(m, pin.n)) hinted(VALUE_ERROR, `${pin.n} numaralı pin yalnız giriş olabilir, PWM yapamaz. Başka bir pin seç.`, `Pin ${pin.n} can only be an input and has no PWM. Choose another pin.`, `PWM not supported on Pin(${pin.n})`);
    if (!chip.pins.has(pin.n)) pinAt(m, pin.n).show(m);
    const pwm = new KINDS[family](cls, pin);
    pwm.set(m, ...order(v));
    return pwm;
  }, table);
});
export const pwmClass = (m: Runner | undefined): Class => PWM[m ? familyOf(m) : 'esp32'];

/** PWM on a pin, for modules that need it. */
export function pwmAt(m: Runner, pin: Value, hertz: number): Pwm {
  const cls = pwmClass(m);
  return cls.make!(m, cls, [pinOf(m, pin)], new Map([['freq', Math.round(hertz)]])) as Pwm;
}

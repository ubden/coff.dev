import { memory, onlyListens, pulse } from './core.ts';
import type { Functions } from './library.ts';
import { FnRef, type Machine } from './machine.ts';

/** PWM of the ESP32: esp32-hal-ledc.h of the Arduino core 3.x, and the old names up to 2.x. */

/** A channel makes one wave, which can go to several pins. */
interface Channel {
  hertz: number;
  bits: number;
  duty: number;
}
interface Leg {
  channel: number;
  invert: boolean;
  /** Attached in the old way, where ledcWrite takes the channel. */
  old: boolean;
}
interface Ledc {
  readonly channels: Map<number, Channel>;
  readonly legs: Map<number, Leg>;
  /** Pins on their way to another brightness, which the chip does alone. */
  readonly fades: Map<number, { from: number; to: number; start: number; end: number; bend: number; done?: () => void }>;
  clock: number;
  gamma: number;
}
/** Channels, timers, and the bits a timer has. soc_caps.h of the ESP-IDF. */
const CAPS: Record<string, { channels: number; bits: number }> = { esp32: { channels: 16, bits: 20 }, 'esp32-s2': { channels: 8, bits: 14 }, 'esp32-s3': { channels: 8, bits: 14 }, 'esp32-c3': { channels: 6, bits: 14 }, 'esp32-c6': { channels: 6, bits: 20 }, 'esp32-h2': { channels: 6, bits: 20 } };
export const capsOf = (m: Machine) => CAPS[m.world.chip.model] ?? CAPS['esp32']!;
/** Eight channels share four timers. */
const TIMERS = 4;
/** The clocks that the timers can go by. */
const SOURCES = { LEDC_AUTO_CLK: 0, LEDC_USE_APB_CLK: 1, LEDC_USE_RC_FAST_CLK: 2, LEDC_USE_REF_TICK: 3, LEDC_USE_XTAL_CLK: 4 };
/** Slowest and fastest clock in hertz. The first chip takes what fits; the others go by their crystal unless the program says something else. */
const CLOCKS: Record<number, readonly [number, number]> = { 0: [1e6, 80e6], 1: [80e6, 80e6], 2: [8e6, 8e6], 3: [1e6, 1e6], 4: [40e6, 40e6] };
/** A clock is divided by 1 to 1023. */
const DIVIDER = 1024;
/** Microseconds between two steps of a fade. */
const FADE_STEP = 2000;
/** The exponent for the eye, as long as the program gives none. */
const GAMMA = 2.8;

const ledcs = new WeakMap<Machine, Ledc>();
export const ledc = (m: Machine): Ledc => {
  let k = ledcs.get(m);
  if (!k) ledcs.set(m, (k = { channels: new Map(), legs: new Map(), fades: new Map(), clock: m.world.chip.model === 'esp32' ? SOURCES.LEDC_AUTO_CLK : SOURCES.LEDC_USE_XTAL_CLK, gamma: GAMMA }));
  return k;
};
const channelAt = (m: Machine, pin: number): Channel | undefined => {
  const { legs, channels } = ledc(m);
  return channels.get(legs.get(pin)?.channel ?? -1);
};
/** Every pin of the channel gets its wave. */
export function show(m: Machine, channel: number): void {
  const { channels, legs } = ledc(m);
  const c = channels.get(channel)!;
  const share = c.duty / 2 ** c.bits;
  for (const [pin, leg] of legs) if (leg.channel === channel) pulse(m, pin, leg.invert ? 1 - share : share, c.hertz);
}
/** Up to version 2 of the core the first value of these functions was a channel. Gives a pin of it, when the program set it up in this way. */
const pinFor = (m: Machine, n: number): number => [...ledc(m).legs].find(([, l]) => l.old && l.channel === n)?.[0] ?? n;
const either = <A extends unknown[]>(f: (m: Machine, pin: number, ...values: A) => number) => (m: Machine, n: number, ...values: A): number => f(m, pinFor(m, n), ...values);
/** The channel of a pin, or a word about what is missing. */
function attached(m: Machine, pin: number): number | undefined {
  m.time += 1;
  const leg = ledc(m).legs.get(pin);
  if (!leg) m.world.note(`ledc ${pin}`, `ledcAttach(${pin}, …) yazılmadığı için ${pin} numaralı pinde PWM çalışmıyor.`, `There is no PWM on pin ${pin} because ledcAttach(${pin}, …) is missing.`);
  return leg?.channel;
}
function set(m: Machine, channel: number, duty: number): number {
  const { channels, legs, fades } = ledc(m);
  for (const [pin, leg] of legs) if (leg.channel === channel) fades.delete(pin);
  const c = channels.get(channel)!;
  // 2 to the power of the bits means always on, which is one more than the largest number.
  c.duty = Math.min(duty, 2 ** c.bits);
  show(m, channel);
  return 1;
}
function write(m: Machine, pin: number, duty: number): number {
  const channel = attached(m, pin);
  return channel === undefined ? 0 : set(m, channel, duty);
}

/** Can a timer of this chip do that? If not it says why. */
export function fits(m: Machine, hertz: number, bits: number): boolean {
  const most = capsOf(m).bits;
  const [slow, fast] = CLOCKS[ledc(m).clock]!;
  if (!hertz || !bits || bits > most) {
    m.world.note('ledc bits', `PWM kurulmadı: frekans 0 olamaz ve çözünürlük bu çipte 1 ile ${most} bit arasında olmalı.`, `The PWM was not set up: the frequency cannot be 0, and the resolution has to be 1 to ${most} bits on this chip.`);
    return false;
  }
  const steps = hertz * 2 ** bits;
  if (steps > fast) {
    const least = Math.floor(Math.log2(fast / hertz));
    m.world.note('ledc fast', `PWM kurulmadı: ${hertz} Hz ve ${bits} bit için saniyede ${steps / 1e6} milyon adım gerekir, ama bu çipin PWM saati ${fast / 1e6} MHz. Bu frekansta en çok ${least} bit seç.`, `The PWM was not set up: ${hertz} Hz with ${bits} bits needs ${steps / 1e6} million steps a second, but the clock of the PWM has ${fast / 1e6} MHz on this chip. Take ${least} bits at most for this frequency.`);
    return false;
  }
  if (steps < slow / DIVIDER) {
    const least = Math.ceil(Math.log2(slow / DIVIDER / hertz));
    m.world.note('ledc slow', `PWM kurulmadı: ${hertz} Hz, ${bits} bit ile bu çip için çok yavaş. En az ${least} bit seç.`, `The PWM was not set up: ${hertz} Hz is too slow for this chip with ${bits} bits. Take at least ${least} bits.`);
    return false;
  }
  return true;
}

function attach(m: Machine, pin: number, hertz: number, bits: number, channel: number): number {
  const { channels, legs } = ledc(m);
  const count = capsOf(m).channels;
  if (channel < 0 || channel >= count) {
    m.world.note('ledc full', `Bu çipte ${count} PWM kanalı var. Boş kanal kalmadığı için ${pin} numaralı pin PWM almadı.`, `This chip has ${count} channels for PWM. None is free any more, so pin ${pin} got no PWM.`);
    return 0;
  }
  if (legs.has(pin)) return 0;
  if (onlyListens(m, pin)) {
    m.world.note(`ledc out ${pin}`, `${pin} numaralı pin yalnız giriş olabilir, bu yüzden PWM almadı. Başka bir pin seç.`, `Pin ${pin} can only be an input, so it got no PWM. Choose another pin.`);
    return 0;
  }
  if (!channels.has(channel)) {
    if (!fits(m, hertz, bits)) return 0;
    const timers = new Set([...channels].filter(([n]) => n >> 3 === channel >> 3).map(([, c]) => `${c.hertz} ${c.bits}`));
    if (timers.size >= TIMERS && !timers.has(`${hertz} ${bits}`)) {
      const [tr, en] = count > 8 ? ['0 ile 7 arasındaki PWM kanalları 4 zamanlayıcıyı paylaşır, 8 ile 15 arasındakiler de kendi 4 zamanlayıcısını. Aynı anda en çok 8 farklı frekans olabilir.', 'The channels 0 to 7 share 4 timers, and 8 to 15 share 4 of their own. There can be 8 different frequencies at most.'] : [`PWM kanalları ${TIMERS} zamanlayıcıyı paylaşır, yani aynı anda en çok ${TIMERS} farklı frekans olabilir.`, `The channels share ${TIMERS} timers, so there can be ${TIMERS} different frequencies at most.`];
      m.world.note('ledc timers', `${tr} ${pin} numaralı pin PWM almadı.`, `${en} Pin ${pin} got no PWM.`);
      return 0;
    }
    channels.set(channel, { hertz, bits, duty: 0 });
  }
  legs.set(pin, { channel, invert: false, old: false });
  show(m, channel);
  return 1;
}
function detach(m: Machine, pin: number): number {
  const { channels, legs, fades } = ledc(m);
  const leg = legs.get(pin);
  if (!leg) return 0;
  legs.delete(pin);
  fades.delete(pin);
  if (!leg.old && ![...legs.values()].some((l) => l.channel === leg.channel)) channels.delete(leg.channel);
  m.world.drive(pin, undefined);
  return 1;
}

/** The brightness goes from one value to another while the program does something else. */
export function fade(m: Machine, pin: number, from: number, to: number, ms: number, done?: () => void, bend = 1): number {
  const { fades } = ledc(m);
  // The first ESP32 cannot stop a fade, so the core says no until it is over.
  if (m.world.chip.model === 'esp32' && fades.has(pin)) {
    m.world.note(`ledc fade ${pin}`, `${pin} numaralı pinde bir geçiş sürerken ikinci ledcFade başlamaz ve false verir. Bitmesini bekle: ledcFadeWithInterrupt geçiş bitince bir fonksiyon çağırır.`, `While a fade runs on pin ${pin}, a second ledcFade does not begin and gives false. Wait for its end: ledcFadeWithInterrupt calls a function then.`);
    return 0;
  }
  if (!write(m, pin, from)) return 0;
  fades.set(pin, { from, to, start: m.time, end: m.time + ms * 1000, bend, ...(done && { done }) });
  m.alarm = Math.min(m.alarm, m.time + FADE_STEP);
  m.bell = () => {
    proceed(m);
    if (fades.size) m.alarm = m.time + FADE_STEP;
  };
  return 1;
}
/** All fades as they stand now. */
export function proceed(m: Machine): void {
  const { fades, legs } = ledc(m);
  for (const [n, f] of fades) {
    const c = channelAt(m, n)!;
    const share = Math.min(1, (m.time - f.start) / Math.max(1, f.end - f.start));
    const all = 2 ** c.bits;
    const duty = Math.min(f.from + (f.to - f.from) * share, all);
    c.duty = Math.round(f.bend === 1 ? duty : (duty / all) ** f.bend * all);
    show(m, legs.get(n)!.channel);
    if (share < 1) continue;
    fades.delete(n);
    f.done?.();
  }
}
const then = (m: Machine, fn: unknown, ...values: unknown[]): (() => void) | undefined => (fn instanceof FnRef ? () => m.call(fn, ...values) : undefined);
/** Only the newer chips can bend the way of a fade for the eye. */
function bent(m: Machine, pin: number, from: number, to: number, ms: number, done?: () => void): number {
  if (capsOf(m).bits !== 20 || m.world.chip.model === 'esp32') return m.stop('ledcFadeGamma yalnızca ESP32-C6 ve ESP32-H2 kartlarında vardır. Bu kartta ledcFade kullan.', 'ledcFadeGamma is only there on boards with an ESP32-C6 or ESP32-H2. Use ledcFade on this board.');
  return fade(m, pin, from, to, ms, done, ledc(m).gamma);
}

/** Another speed for the channel of a pin. */
function change(m: Machine, pin: number, hertz: number, bits: number): number {
  const channel = attached(m, pin);
  if (channel === undefined || !fits(m, hertz, bits)) return 0;
  const { channels } = ledc(m);
  const c = channels.get(channel)!;
  // Channels that share the timer go with it.
  for (const [n, other] of channels) if (n >> 3 === channel >> 3 && other.hertz === c.hertz && other.bits === c.bits && other !== c) (Object.assign(other, { hertz, bits }), show(m, n));
  Object.assign(c, { hertz, bits, duty: Math.min(c.duty, 2 ** bits) });
  show(m, channel);
  return hertz;
}
/** Half of the time on. The core takes 10 bits for it. */
function tone(m: Machine, pin: number, hertz: number): number {
  if (!hertz) return write(m, pin, 0), 0;
  return change(m, pin, hertz, 10) && write(m, pin, 0x200) ? hertz : 0;
}
/** Hertz of the notes from C to B in the eighth octave. */
const NOTES = [4186, 4435, 4699, 4978, 5274, 5588, 5920, 6272, 6645, 7040, 7459, 7902];

export const LEDC: Functions = {
  'bool ledcAttach(uint8_t pin, uint32_t hertz, uint8_t bits)': (m: Machine, pin: number, hertz: number, bits: number) => {
    const { channels } = ledc(m);
    const free = Array.from({ length: capsOf(m).channels }, (_, n) => n).filter((n) => !channels.has(n));
    // The second half of the first ESP32 has timers of its own.
    const share = free.find((n) => [...channels].some(([k, c]) => k >> 3 === n >> 3 && c.hertz === hertz && c.bits === bits));
    const room = free.find((n) => new Set([...channels].filter(([k]) => k >> 3 === n >> 3).map(([, c]) => `${c.hertz} ${c.bits}`)).size < TIMERS);
    return attach(m, pin, hertz, bits, (channels.size < TIMERS ? free[0] : (share ?? room ?? free[0])) ?? -1);
  },
  'bool ledcAttachChannel(uint8_t pin, uint32_t hertz, uint8_t bits, uint8_t channel)': attach,
  'bool ledcWrite(uint8_t pin, uint32_t duty)': either(write),
  'bool ledcWriteChannel(uint8_t channel, uint32_t duty)': (m: Machine, channel: number, duty: number) => {
    if (ledc(m).channels.has(channel)) return set(m, channel, duty);
    m.world.note(`ledc channel ${channel}`, `${channel} numaralı kanalda pin yok. Önce ledcAttachChannel(pin, frekans, bit, ${channel}); yaz.`, `Channel ${channel} has no pin. Write ledcAttachChannel(pin, frequency, bits, ${channel}); first.`);
    return 0;
  },
  'uint32_t ledcRead(uint8_t pin)': either((m, pin) => (proceed(m), channelAt(m, pin)?.duty ?? 0)),
  // The core gives 0 for a pin that is off, even while its timer runs.
  'uint32_t ledcReadFreq(uint8_t pin)': either((m, pin) => (channelAt(m, pin)?.duty ? channelAt(m, pin)!.hertz : 0)),
  'uint32_t ledcWriteTone(uint8_t pin, uint32_t hertz)': either(tone),
  'uint32_t ledcWriteNote(uint8_t pin, int note, uint8_t octave)': either((m, pin, note: number, octave: number) => (octave > 8 || !NOTES[note] ? 0 : tone(m, pin, Math.floor(NOTES[note]! / 2 ** (8 - octave))))),
  'uint32_t ledcChangeFrequency(uint8_t pin, uint32_t hertz, uint8_t bits)': either(change),
  'bool ledcOutputInvert(uint8_t pin, bool invert)': (m: Machine, pin: number, invert: number) => {
    const channel = attached(m, pin);
    if (channel === undefined) return 0;
    ledc(m).legs.get(pin)!.invert = invert !== 0;
    show(m, channel);
    return 1;
  },
  'bool ledcDetach(uint8_t pin)': detach,
  'bool ledcFade(uint8_t pin, uint32_t from, uint32_t to, int ms)': (m: Machine, pin: number, from: number, to: number, ms: number) => fade(m, pin, from, to, ms),
  'bool ledcFadeWithInterrupt(uint8_t pin, uint32_t from, uint32_t to, int ms, function done)': (m: Machine, pin: number, from: number, to: number, ms: number, done: unknown) => fade(m, pin, from, to, ms, then(m, done)),
  'bool ledcFadeWithInterruptArg(uint8_t pin, uint32_t from, uint32_t to, int ms, function done, any value)': (m: Machine, pin: number, from: number, to: number, ms: number, done: unknown, value: unknown) => fade(m, pin, from, to, ms, then(m, done, value)),
  'bool ledcFadeGamma(uint8_t pin, uint32_t from, uint32_t to, int ms)': (m: Machine, pin: number, from: number, to: number, ms: number) => bent(m, pin, from, to, ms),
  'bool ledcFadeGammaWithInterrupt(uint8_t pin, uint32_t from, uint32_t to, int ms, function done)': (m: Machine, pin: number, from: number, to: number, ms: number, done: unknown) => bent(m, pin, from, to, ms, then(m, done)),
  'void ledcSetGammaFactor(float factor)': (m: Machine, factor: number) => void (ledc(m).gamma = factor),
  'int ledcGetClockSource()': (m: Machine) => ledc(m).clock,
  'bool ledcSetClockSource(int source)': (m: Machine, source: number) => {
    // It cannot change while a pin has PWM.
    if (ledc(m).channels.size || !CLOCKS[source]) return 0;
    ledc(m).clock = source;
    return 1;
  },

  // The settings of analogWrite: for this pin, and for every pin that begins later.
  'void analogWriteFrequency(uint8_t pin, uint32_t hertz)': (m: Machine, pin: number, hertz: number) => {
    const k = memory(m);
    const share = k.waves.get(pin);
    if (ledc(m).legs.has(pin) ? !change(m, pin, hertz, channelAt(m, pin)!.bits) : !fits(m, hertz, k.writeBits)) return;
    k.writeHertz = hertz;
    if (share !== undefined && !ledc(m).legs.has(pin)) pulse(m, pin, share, hertz);
  },
  'void analogWriteFrequency(uint32_t hertz)': (m: Machine, hertz: number) => void (fits(m, hertz, memory(m).writeBits) && (memory(m).writeHertz = hertz)),
  'void analogWriteResolution(uint8_t pin, uint8_t bits)': (m: Machine, _pin: number, bits: number) => void (fits(m, memory(m).writeHertz ?? 1000, bits) && (memory(m).writeBits = bits)),

  'uint32_t ledcSetup(uint8_t channel, uint32_t hertz, uint8_t bits)': (m: Machine, channel: number, hertz: number, bits: number) => {
    const { channels } = ledc(m);
    channels.set(channel, { duty: 0, ...channels.get(channel), hertz, bits });
    show(m, channel);
    return hertz;
  },
  'void ledcAttachPin(uint8_t pin, uint8_t channel)': (m: Machine, pin: number, channel: number) => {
    const { channels, legs } = ledc(m);
    if (!channels.has(channel)) channels.set(channel, { hertz: 5000, bits: 8, duty: 0 });
    legs.set(pin, { channel, invert: false, old: true });
    show(m, channel);
  },
  'void ledcDetachPin(uint8_t pin)': (m: Machine, pin: number) => void detach(m, pin),
};

export const LEDC_NAMES: Record<string, number> = {
  ...SOURCES,
  ...Object.fromEntries(['C', 'Cs', 'D', 'Eb', 'E', 'F', 'Fs', 'G', 'Gs', 'A', 'Bb', 'B', 'MAX'].map((name, n) => [`NOTE_${name}`, n])),
};

import { colorWrite, memory, pulse } from './core.ts';
import type { Library } from './library.ts';
import type { Machine } from './machine.ts';

/** Channels of the old way to make PWM, and the pins of the new one. */
interface Ledc {
  pins: Map<number, { hertz: number; bits: number; channel: number; duty: number }>;
  channels: Map<number, { hertz: number; bits: number }>;
}
const ledcs = new WeakMap<Machine, Ledc>();
const ledc = (m: Machine): Ledc => {
  let k = ledcs.get(m);
  if (!k) ledcs.set(m, (k = { pins: new Map(), channels: new Map() }));
  return k;
};
const show = (m: Machine, pin: number): void => {
  const p = ledc(m).pins.get(pin)!;
  pulse(m, pin, p.duty / 2 ** p.bits, p.hertz);
};
const write = (m: Machine, pin: number, duty: number): number => {
  m.time += 1;
  const p = ledc(m).pins.get(pin);
  if (!p) {
    m.world.note(`ledc ${pin}`, `ledcAttach(${pin}, …) yazılmadığı için ${pin} numaralı pinde PWM çalışmıyor.`, `There is no PWM on pin ${pin} because ledcAttach(${pin}, …) is missing.`);
    return 0;
  }
  p.duty = Math.min(duty, 2 ** p.bits);
  show(m, pin);
  return 1;
};

/** What the ESP32 can do on top of the common functions. */
export const ESP32: Library = {
  functions: {
    'uint32_t touchRead(uint8_t pin)': (m: Machine, pin: number) => {
      m.time += 500;
      const p = m.world.chip.pins.get(pin);
      if (!p?.touch) {
        m.world.note(`touch ${pin}`, `${p?.id ?? pin} pini dokunma algılayamaz. Pin sayfasında TOUCH yazan bir pin seç.`, `Pin ${p?.id ?? pin} cannot feel a touch. Choose a pin marked with TOUCH.`);
        return 0;
      }
      const touched = m.world.touched(pin);
      const jitter = m.world.chance() - 0.5;
      // The first ESP32 counts down when touched, the S2 and S3 count up.
      return m.world.chip.model === 'esp32' ? Math.round((touched ? 14 : 72) + 3 * jitter) : Math.round((touched ? 98_000 : 31_000) + 900 * jitter);
    },
    'uint32_t analogReadMilliVolts(uint8_t pin)': (m: Machine, pin: number) => {
      m.time += 40;
      return Math.round((m.world.volts(pin) ?? 0.14) * 1000);
    },
    'void analogSetAttenuation(int range)': () => 0,
    'void analogSetPinAttenuation(uint8_t pin, int range)': () => 0,
    'bool ledcAttach(uint8_t pin, uint32_t hertz, uint8_t bits)': (m: Machine, pin: number, hertz: number, bits: number) => {
      ledc(m).pins.set(pin, { hertz, bits, channel: -1, duty: 0 });
      show(m, pin);
      return 1;
    },
    'bool ledcWrite(uint8_t pin, uint32_t duty)': (m: Machine, pin: number, duty: number) => {
      // Up to version 2 of the core the first value was a channel.
      const old = [...ledc(m).pins].filter(([, p]) => p.channel === pin);
      if (old.length) {
        for (const [n] of old) write(m, n, duty);
        return 1;
      }
      return write(m, pin, duty);
    },
    'uint32_t ledcSetup(uint8_t channel, uint32_t hertz, uint8_t bits)': (m: Machine, channel: number, hertz: number, bits: number) => {
      ledc(m).channels.set(channel, { hertz, bits });
      for (const p of ledc(m).pins.values()) if (p.channel === channel) Object.assign(p, { hertz, bits });
      return hertz;
    },
    'void ledcAttachPin(uint8_t pin, uint8_t channel)': (m: Machine, pin: number, channel: number) => {
      ledc(m).pins.set(pin, { hertz: 5000, bits: 8, ...ledc(m).channels.get(channel), channel, duty: 0 });
      show(m, pin);
    },
    'void ledcDetach(uint8_t pin)': (m: Machine, pin: number) => {
      ledc(m).pins.delete(pin);
      m.world.drive(pin, undefined);
    },
    'uint32_t ledcWriteTone(uint8_t pin, uint32_t hertz)': (m: Machine, pin: number, hertz: number) => {
      const p = ledc(m).pins.get(pin);
      if (!p) return write(m, pin, 0);
      Object.assign(p, { hertz: hertz || p.hertz, duty: hertz ? 2 ** p.bits / 2 : 0 });
      show(m, pin);
      return hertz;
    },
    'void dacWrite(uint8_t pin, uint8_t value)': (m: Machine, pin: number, value: number) => {
      memory(m).mode.set(pin, 'out');
      m.world.note(`dac ${pin}`, 'dacWrite burada hızlı PWM ile gösteriliyor: ortalama gerilim aynı, sinyal düz değil.', 'dacWrite is shown as fast PWM here: the mean voltage is the same, but the signal is not flat.');
      pulse(m, pin, value / 255, 100_000);
    },
    'void rgbLedWrite(uint8_t pin, uint8_t red, uint8_t green, uint8_t blue)': colorWrite,
    'void neopixelWrite(uint8_t pin, uint8_t red, uint8_t green, uint8_t blue)': colorWrite,
    'uint32_t esp_random()': (m: Machine) => Math.floor(m.world.chance() * 4294967296),
  },
  classes: {
    EspClass: {
      make: { '()': () => ({}) },
      methods: {
        'uint32_t getFreeHeap()': () => 290_000,
        'uint32_t getCpuFreqMHz()': () => 240,
        'void restart()': (m: Machine) => m.world.restart(),
      },
    },
  },
  objects: { ESP: ['EspClass', () => ({})] },
  constants: { ADC_0db: 0, ADC_2_5db: 1, ADC_6db: 2, ADC_11db: 3 },
};

/** The ESP8266 has fewer of them. */
export const ESP8266: Library = { classes: ESP32.classes!, objects: ESP32.objects! };

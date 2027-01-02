import { sendColor } from '../../core.ts';
import { data, int, MISSING, register, type Table } from '../native.ts';
import { wait, type Steps } from '../later.ts';
import type { Runner } from '../runner.ts';
import { Bytes, hinted, NOT_IMPLEMENTED_ERROR, raise, VALUE_ERROR, type Value } from '../value.ts';
import { adcClass, DAC, padsOf, TOUCH } from './adc.ts';
import { SD_CARD } from './cards.ts';
import { clockOf, core, FAMILIES, familyOf, macOf } from './board.ts';
import { i2cClass, softI2cClass } from './i2c.ts';
import { i2cTargetClass } from './i2c-target.ts';
import { pinClass, pinOf, SIGNAL } from './pins.ts';
import { pwmClass } from './pwm.ts';
import { I2S } from './sound.ts';
import { softSpiClass, spiClass } from './spi.ts';
import { lastingOf, restart, rtcClass, timerClass, wakeOf, WDT } from './timer.ts';
import { uartClass } from './uart.ts';

/** The module machine: everything the chip itself can do. */

const ESP32_MHZ = [20, 40, 80, 160, 240];

function freq(m: Runner, v: Value): number | null {
  const clock = clockOf(m);
  if (v === MISSING) return clock.hertz;
  const hertz = int(v);
  const mhz = Math.floor(hertz / 1e6);
  const { family, model } = m.world.chip;
  if (family === 'esp32') {
    const small = /c3|c6/.test(model);
    if (!ESP32_MHZ.includes(mhz) || (small && mhz === 240)) raise(VALUE_ERROR, `frequency must be 20MHz, 40MHz, 80Mhz${small ? ' or 160MHz' : ', 160MHz or 240MHz'}`);
  } else if (family === 'esp8266') {
    if (mhz !== 80 && mhz !== 160) raise(VALUE_ERROR, 'frequency can only be either 80Mhz or 160MHz');
  } else if (mhz < 16 || mhz > 300) raise(VALUE_ERROR, 'cannot change frequency');
  if (hertz !== clock.hertz) m.world.note('freq', 'machine.freq(...) burada programı hızlandırmaz ya da yavaşlatmaz: Coff çipi hep baştaki hızında çalıştırır.', 'machine.freq(...) does not make the program faster or slower here: Coff runs the chip at its first speed all the time.');
  m.sync();
  clock.hertz = hertz;
  for (const f of clock.told) f();
  return null;
}

// ---- sleep

/** All pins let go, as they do when the chip is off. Those that can wake it up keep their resistors. */
const release = (m: Runner, awake: readonly number[]) => {
  for (const n of m.world.chip.pins.keys()) if (!awake.includes(n)) m.world.drive(n, undefined);
};
/** Pins that end the sleep, and a look at what ends it: 2 and 3 for pins, 5 for a touch. */
function waker(m: Runner): { pins: number[]; test: (() => number | undefined) | undefined } {
  if (m.world.chip.family !== 'esp32') return { pins: [], test: undefined };
  const w = wakeOf(m);
  const pins = [...(w.one === undefined ? [] : [w.one]), ...w.some];
  const pads = w.touch ? [...padsOf(m)] : [];
  if (!pins.length && !pads.length) return { pins, test: undefined };
  // The first ESP32 waits until all pins are low, the later ones until any of them is.
  const all = w.someLevel === 0 && m.world.chip.model === 'esp32';
  return {
    pins,
    test: () => {
      m.sync();
      if (w.one !== undefined && m.world.level(w.one) === w.oneLevel) return 2;
      const is = (n: number) => m.world.level(n) === w.someLevel;
      if (w.some.length && (all ? w.some.every(is) : w.some.some(is))) return 3;
      return pads.some((n) => m.world.touched(n)) ? 5 : undefined;
    },
  };
}
function* lightSleep(m: Runner, ms: Value): Steps {
  const { test } = waker(m);
  m.world.nap = 'light';
  if (ms !== null || test) {
    lastingOf(m).reason = Number((yield* wait(ms === null ? Infinity : m.time + Math.max(0, int(ms)) * 1000, test)) ?? 4);
    m.world.nap = undefined;
    return null;
  }
  m.world.note('sleep', 'Süre verilmediği için kart bir daha uyanmaz. Örnek: machine.lightsleep(1000)', 'The board never wakes up because no time was given. Example: machine.lightsleep(1000)');
  m.rest();
  return null;
}
function* deepSleep(m: Runner, ms: Value): Steps {
  const { pins, test } = waker(m);
  release(m, pins);
  const { family } = m.world.chip;
  let us = ms === null ? Infinity : Math.max(1, int(ms)) * 1000;
  // On a Pico it is the same sleep, only with a new start at the end.
  m.world.nap = family === 'rp2040' ? 'light' : 'deep';
  if (family === 'esp8266') {
    us = Math.min(us, m.keep('rtc alarm', () => ({ ms: Infinity })).ms * 1000);
    m.world.note('deepsleep', 'Gerçek kart bu uykudan ancak D0 (GPIO16) pini RST pinine bir kabloyla bağlıysa uyanır.', 'A real board wakes up from this sleep only if D0 (GPIO16) is wired to RST.');
  }
  if (us === Infinity && !test) {
    m.world.note('sleep', 'Süre verilmediği için kart bir daha uyanmaz. Örnek: machine.deepsleep(10000)', 'The board never wakes up because no time was given. Example: machine.deepsleep(10000)');
    m.rest();
    return null;
  }
  m.stopAll();
  lastingOf(m).reason = Number((yield* wait(m.time + us, test)) ?? 4);
  restart(m, family === 'rp2040' ? 'watchdog' : 'deep');
  return null;
}

// ---- pulses

/** Two microseconds pass between two looks at the pin. */
const EACH = 2;
/** How long a pin stays at `level`. -2: it never got there, -1: it never left. */
export function* pulseOf(m: Runner, n: number, level: number, timeout: number): Steps<number> {
  const is = (want: number) => () => (m.world.level(n) === want ? true : undefined);
  if ((yield* wait(m.time + timeout, is(level), EACH)) !== true) {
    m.world.bus.silent?.(n);
    return -2;
  }
  const from = m.time;
  if ((yield* wait(m.time + timeout, is(1 - level), EACH)) !== true) return -1;
  return Math.round(m.time - from);
}

const CAUSES = {
  rp2040: { PWRON_RESET: 1, WDT_RESET: 3 },
  esp32: { PWRON_RESET: 1, HARD_RESET: 2, WDT_RESET: 3, DEEPSLEEP_RESET: 4, SOFT_RESET: 5 },
  esp8266: { PWRON_RESET: 0, WDT_RESET: 1, SOFT_RESET: 4, DEEPSLEEP_RESET: 5, HARD_RESET: 6 },
};
function cause(m: Runner): number {
  const family = familyOf(m);
  const c = CAUSES[family];
  switch (lastingOf(m).cause) {
    case 'power': return c.PWRON_RESET;
    case 'button': return family === 'esp8266' ? CAUSES.esp8266.HARD_RESET : c.PWRON_RESET;
    case 'watchdog': return c.WDT_RESET;
    case 'deep': return CAUSES.esp32.DEEPSLEEP_RESET + (family === 'esp8266' ? 1 : 0);
    default: return family === 'rp2040' ? c.WDT_RESET : family === 'esp32' ? CAUSES.esp32.HARD_RESET : CAUSES.esp8266.SOFT_RESET;
  }
}

/** Things of the module that need more of the chip than there is here. */
export const nothing = (tr: string, en: string) => () => hinted(NOT_IMPLEMENTED_ERROR, `Coff'ta ${tr} yok. Gerçek kartta vardır.`, `Coff has no ${en}. A real board has it.`, 'not in Coff');

register(
  'machine umachine',
  (m) => {
    const family = m ? familyOf(m) : 'esp32';
    const table: Table = {
      Pin: pinClass(m),
      Signal: SIGNAL,
      PWM: pwmClass(m),
      ADC: adcClass(m),
      I2C: i2cClass(m),
      SoftI2C: softI2cClass,
      SPI: spiClass(m),
      SoftSPI: softSpiClass,
      UART: uartClass(m),
      Timer: timerClass(m),
      WDT,
      RTC: rtcClass(m),
      ...(family === 'esp32' && { TouchPad: TOUCH, DAC, PIN_WAKE: 2, EXT0_WAKE: 2, EXT1_WAKE: 3, TIMER_WAKE: 4, TOUCHPAD_WAKE: 5, ULP_WAKE: 6, 'wake_reason()': (r: Runner) => lastingOf(r).reason }),
      ...CAUSES[family],
      'freq(hz=..., /, *args)': freq,
      'reset()': (r: Runner) => restart(r, 'reset'),
      'soft_reset()': (r: Runner) => restart(r, 'reset'),
      'reset_cause()': cause,
      'unique_id()': (r: Runner) => {
        const mac = macOf(r);
        // The number of a Pico comes from its memory chip: E6 61 ... in most of them.
        return new Bytes(Uint8Array.from(familyOf(r) === 'rp2040' ? [0xe6, 0x61, ...mac.reverse()] : familyOf(r) === 'esp8266' ? mac.slice(3).reverse().concat(0) : mac));
      },
      'idle()': (r: Runner) => r.took(100),
      'lightsleep(time_ms=None, /)': lightSleep,
      ...(family === 'esp8266' && { 'sleep(time_ms=None, /)': lightSleep }),
      'deepsleep(time_ms=None, /)': deepSleep,
      'disable_irq()': (r: Runner) => {
        const before = r.masked;
        r.masked = true;
        return before ? 0 : 1;
      },
      'enable_irq(state=1, /)': (r: Runner, state: Value) => void (r.masked = !r.truth(state)),
      *'time_pulse_us(pin, pulse_level, timeout_us=1000000, /)'(r: Runner, pin: Value, level: Value, timeout: Value): Steps {
        return yield* pulseOf(r, pinOf(r, pin).n, int(level) ? 1 : 0, int(timeout));
      },
      'bitstream(pin, encoding, timing, data, /)': (r: Runner, pin: Value, _how: Value, _timing: Value, bytes: Value) => {
        const { n } = pinOf(r, pin);
        const d = data(bytes);
        for (let i = 0; i + 2 < d.length; i += 3) sendColor(core(r), n, d[i + 1]!, d[i]!, d[i + 2]!);
      },
      'bootloader(value=None, /)': nothing('bootloader()', 'bootloader()'),
      ...(family !== 'esp8266' && { I2S }),
      ...(family === 'esp32' && { SDCard: SD_CARD }),
      ...(m && family !== 'esp8266' && { I2CTarget: i2cTargetClass(m) }),
    };
    return table;
  },
  FAMILIES,
);

import { analogRead, colorWrite, format, memory, pulse, radioHas, takes } from './core.ts';
import { chars } from './libraries/net-base.ts';
import type { Functions, Library } from './library.ts';
import { FnRef, type Machine } from './machine.ts';
import { wake, wokenBy } from './sleep.ts';
import { TIMER_CLASSES, TIMERS } from './esp-timers.ts';

/** Channels of the old way to make PWM, and the pins of the new one. */
interface Ledc {
  pins: Map<number, { hertz: number; bits: number; channel: number; duty: number }>;
  channels: Map<number, { hertz: number; bits: number }>;
  /** Pins on their way to another brightness, which the chip does alone. */
  fades: Map<number, { from: number; to: number; start: number; end: number; done?: FnRef }>;
}
/** Microseconds between two steps of a fade. */
const FADE_STEP = 2000;
const ledcs = new WeakMap<Machine, Ledc>();
const ledc = (m: Machine): Ledc => {
  let k = ledcs.get(m);
  if (!k) ledcs.set(m, (k = { pins: new Map(), channels: new Map(), fades: new Map() }));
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
  ledc(m).fades.delete(pin);
  p.duty = Math.min(duty, 2 ** p.bits);
  show(m, pin);
  return 1;
};
/** The brightness goes from one value to another while the program does something else. */
const fade = (m: Machine, pin: number, from: number, to: number, ms: number, done?: FnRef): number => {
  if (!write(m, pin, from)) return 0;
  const { fades, pins } = ledc(m);
  fades.set(pin, { from, to, start: m.time, end: m.time + ms * 1000, ...(done && { done }) });
  m.alarm = Math.min(m.alarm, m.time + FADE_STEP);
  m.bell = () => {
    for (const [n, f] of fades) {
      const p = pins.get(n);
      if (!p) {
        fades.delete(n);
        continue;
      }
      const share = Math.min(1, (m.time - f.start) / Math.max(1, f.end - f.start));
      p.duty = Math.min(Math.round(f.from + (f.to - f.from) * share), 2 ** p.bits);
      show(m, n);
      if (share < 1) continue;
      fades.delete(n);
      if (f.done) m.call(f.done);
    }
    if (fades.size) m.alarm = m.time + FADE_STEP;
  };
  return 1;
};

/** What may wake a chip that sleeps. */
interface Alarm {
  microseconds?: number;
  /** One pin and the value it has to have, or many of which one has to be 1, or all 0. */
  pin?: { n: number; level: number };
  pins?: { list: number[]; any: boolean };
  finger?: number;
}
const alarms = new WeakMap<Machine, Alarm>();
/** Resistors of pins that stay on while the chip sleeps. */
const awake = new WeakMap<Machine, Set<number>>();
const alarm = (m: Machine): Alarm => {
  let a = alarms.get(m);
  if (!a) alarms.set(m, (a = {}));
  return a;
};
/** Numbers for what woke the chip up, as the core of the ESP32 has them. */
const CAUSES = { PIN: 2, PINS: 3, TIMER: 4, FINGER: 5 };

/** Microseconds from the end of the sleep to setup(): the program comes out of its memory again. Measured by others: hackaday.io/project/174898/log/183782 */
const START = 180_000;
/** Stops the program until something wakes the chip up. After a deep sleep it starts from the beginning. */
function sleep(m: Machine, a: Alarm, deep: boolean): number {
  const due = a.microseconds === undefined ? Infinity : m.time + a.microseconds;
  if (due === Infinity && !a.pin && !a.pins && a.finger === undefined) m.world.note('no alarm', 'Kartı uyandıracak bir şey ayarlanmadı: reset düğmesine basılana kadar uyur. Önce esp_sleep_enable_timer_wakeup(mikrosaniye); yaz.', 'Nothing will wake the board up: it sleeps until somebody presses the reset button. Write esp_sleep_enable_timer_wakeup(microseconds); first.');
  if (deep) {
    // The radio goes off, and nobody holds the pins any more.
    m.world.net.forget(m.world);
    for (const n of m.world.chip.pins.keys()) if (!awake.get(m)?.has(n)) m.world.drive(n, undefined);
    m.masked++;
  }
  const cause = (): number | undefined => {
    if (m.time >= due) return CAUSES.TIMER;
    if (a.pin && m.world.level(a.pin.n) === a.pin.level) return CAUSES.PIN;
    if (a.pins && (a.pins.any ? a.pins.list.some((n) => m.world.level(n)) : a.pins.list.every((n) => !m.world.level(n)))) return CAUSES.PINS;
    return a.finger !== undefined && m.world.touched(a.finger) ? CAUSES.FINGER : undefined;
  };
  let [why, ready]: (number | undefined)[] = [];
  m.wait = {
    until: Infinity,
    each: 1000,
    test: () => {
      why ??= cause();
      if (why === undefined) return undefined;
      if (!deep) return woken.set(m, why), 0;
      ready ??= m.time + START;
      if (m.time >= ready) wake(m, why);
      return undefined;
    },
  };
  return 0;
}
function stayOn(m: Machine, n: number, hand: 'up' | 'down'): number {
  const pins = awake.get(m) ?? new Set();
  awake.set(m, pins.add(n));
  m.world.drive(n, hand);
  return 0;
}
/** Why the last light sleep ended. */
const woken = new WeakMap<Machine, number>();

const SLEEP: Functions = {
  'int esp_sleep_enable_timer_wakeup(uint64_t microseconds)': (m: Machine, us: number) => ((alarm(m).microseconds = us), 0),
  'int esp_sleep_enable_ext0_wakeup(int pin, int level)': (m: Machine, n: number, level: number) => ((alarm(m).pin = { n, level: level ? 1 : 0 }), 0),
  'int esp_sleep_enable_ext1_wakeup(uint64_t pins, int how)': (m: Machine, mask: number, how: number) => {
    alarm(m).pins = { list: [...m.world.chip.pins.keys()].filter((n) => (BigInt(mask) >> BigInt(n)) & 1n), any: how !== 0 };
    return 0;
  },
  'int esp_sleep_enable_touchpad_wakeup()': () => 0,
  'void touchSleepWakeUpEnable(uint8_t pin, uint32_t limit)': (m: Machine, n: number) => void (alarm(m).finger = n),
  'int esp_sleep_disable_wakeup_source(int cause)': (m: Machine) => (alarms.delete(m), 0),
  'void esp_deep_sleep_start()': (m: Machine) => sleep(m, alarm(m), true),
  'void esp_deep_sleep(uint64_t microseconds)': (m: Machine, us: number) => sleep(m, { ...alarm(m), microseconds: us }, true),
  'int esp_light_sleep_start()': (m: Machine) => sleep(m, alarm(m), false),
  'int esp_sleep_get_wakeup_cause()': (m: Machine) => woken.get(m) ?? wokenBy(m),
  'int rtc_gpio_pullup_en(int pin)': (m: Machine, n: number) => stayOn(m, n, 'up'),
  'int rtc_gpio_pulldown_en(int pin)': (m: Machine, n: number) => stayOn(m, n, 'down'),
  ...Object.fromEntries(['pullup_dis', 'pulldown_dis', 'hold_en', 'hold_dis', 'deinit'].map((what) => [`int rtc_gpio_${what}(int pin)`, () => 0])),
};

/** Megahertz of the processor. */
const SPEED: Record<string, number> = { 'esp32-c3': 160, 'esp32-c6': 160, 'esp32-h2': 96 };
const speeds = new WeakMap<Machine, number>();
const speed = (m: Machine): number => speeds.get(m) ?? (m.world.chip.family === 'esp8266' ? 80 : (SPEED[m.world.chip.model] ?? 240));
/** The address of the radio as numbers, the first one in front. */
const address = (m: Machine): number[] => m.world.net.host(m.world).mac.split(':').map((x) => parseInt(x, 16));

/** What both of them tell about themselves. */
const CHIP: Functions = {
  'uint32_t getFreeHeap()': (m: Machine) => (m.world.chip.family === 'esp8266' ? 50_000 : 290_000),
  'uint32_t getCpuFreqMHz()': speed,
  'uint32_t getCycleCount()': (m: Machine) => Math.floor(m.time * speed(m)) % 4294967296,
  'uint32_t getFlashChipSize()': (m: Machine) => (m.world.chip.model === 'esp32-s3' ? 8 : 4) * 1_048_576,
  'void restart()': (m: Machine) => m.world.restart(),
};
const forEver = (m: Machine): number => {
  m.world.note('watchdog', 'Kartı gözleyen bekçi burada yok: gerçek kartta uzun süren döngüler kartı baştan başlatabilir. Uzun döngülerin içine delay(1); ya da yield(); yaz.', 'The watchdog of the chip is not here: on a real board a long loop can restart it. Write delay(1); or yield(); into long loops.');
  return 0;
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
      const { chip } = m.world;
      // It says why the pin does not work.
      if (!chip.pins.get(pin)?.analog || radioHas(m, pin)) return analogRead(m, pin);
      m.time += 40;
      return Math.round(Math.max(0, Math.min(chip.adcVolts, m.world.volts(pin) ?? 0.14)) * 1000);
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
    'bool ledcFade(uint8_t pin, uint32_t from, uint32_t to, int ms)': (m: Machine, pin: number, from: number, to: number, ms: number) => fade(m, pin, from, to, ms),
    'bool ledcFadeWithInterrupt(uint8_t pin, uint32_t from, uint32_t to, int ms, function done)': (m: Machine, pin: number, from: number, to: number, ms: number, done: unknown) => fade(m, pin, from, to, ms, done instanceof FnRef ? done : undefined),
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
      m.world.drive(pin, { volts: (value / 255) * m.world.chip.volts });
    },
    'void rgbLedWrite(uint8_t pin, uint8_t red, uint8_t green, uint8_t blue)': colorWrite,
    'void neopixelWrite(uint8_t pin, uint8_t red, uint8_t green, uint8_t blue)': colorWrite,
    'uint32_t esp_random()': (m: Machine) => Math.floor(m.world.chance() * 4294967296),
    'int64_t esp_timer_get_time()': (m: Machine) => Math.floor(m.time),
    'void esp_restart()': (m: Machine) => m.world.restart(),
    ...SLEEP,
    ...TIMERS,
    'bool setCpuFrequencyMhz(uint32_t megahertz)': (m: Machine, mhz: number) => (speeds.set(m, mhz), 1),
    'uint32_t getCpuFrequencyMhz()': speed,
    // Nothing of the large extra memory is on the boards here.
    'bool psramFound()': () => 0,
    'bool btStop()': () => 1,
    'int ets_printf(text pattern, ...)': (m: Machine, pattern: string, ...values: unknown[]) => {
      const text = format(m, pattern, values);
      m.world.print(text);
      return text.length;
    },
    // These only write something when it is switched on in the menu of the Arduino program.
    ...Object.fromEntries(['e', 'w', 'i', 'd', 'v'].map((level) => [`void log_${level}(text pattern, ...)`, () => 0])),
  },
  classes: {
    ...TIMER_CLASSES,
    EspClass: {
      make: { '()': () => ({}) },
      methods: {
        ...CHIP,
        'const char* getChipModel()': (m: Machine) => chars(m.world.chip.model === 'esp32' ? 'ESP32-D0WD-V3' : m.world.chip.model.toUpperCase()),
        'uint8_t getChipCores()': (m: Machine) => (['esp32', 'esp32-s3'].includes(m.world.chip.model) ? 2 : 1),
        'uint16_t getChipRevision()': (m: Machine) => (m.world.chip.model === 'esp32' ? 300 : 0),
        // The first number of the address stands at the end, as the chip keeps it.
        'uint64_t getEfuseMac()': (m: Machine) => address(m).reduceRight((sum, x) => sum * 256 + x, 0),
        'uint32_t getHeapSize()': () => 330_000,
        'uint32_t getMinFreeHeap()': () => 285_000,
        'uint32_t getMaxAllocHeap()': () => 110_000,
        'uint32_t getPsramSize()': () => 0,
        'uint32_t getFreePsram()': () => 0,
        'uint32_t getFlashChipSpeed()': () => 80_000_000,
      },
    },
  },
  objects: { ESP: ['EspClass', () => ({})] },
  constants: {
    ADC_0db: 0,
    ADC_2_5db: 1,
    ADC_6db: 2,
    ADC_11db: 3,
    ...Object.fromEntries(Array.from({ length: 49 }, (_, n) => [`GPIO_NUM_${n}`, n])),
    portTICK_PERIOD_MS: ['unsigned long', 1],
    portTICK_RATE_MS: ['unsigned long', 1],
    portMAX_DELAY: ['unsigned long', 4294967295],
    ESP_SLEEP_WAKEUP_UNDEFINED: 0,
    ESP_SLEEP_WAKEUP_ALL: 1,
    ESP_SLEEP_WAKEUP_EXT0: CAUSES.PIN,
    ESP_SLEEP_WAKEUP_EXT1: CAUSES.PINS,
    ESP_SLEEP_WAKEUP_TIMER: CAUSES.TIMER,
    ESP_SLEEP_WAKEUP_TOUCHPAD: CAUSES.FINGER,
    ESP_EXT1_WAKEUP_ALL_LOW: 0,
    ESP_EXT1_WAKEUP_ANY_LOW: 0,
    ESP_EXT1_WAKEUP_ANY_HIGH: 1,
    portMUX_INITIALIZER_UNLOCKED: 0,
  },
  code: 'typedef int esp_sleep_wakeup_cause_t; typedef int esp_sleep_source_t; typedef int gpio_num_t; typedef unsigned long TickType_t; typedef int portMUX_TYPE;',
};

/** Seconds of sleep on the ESP8266. Its timer wakes it over a wire from D0 to RST. */
function nap(m: Machine, us: number): void {
  if (m.world.bus.wired(16)) sleep(m, { microseconds: us || Infinity }, true);
  else {
    m.world.note('no wire to RST', 'ESP8266 kendini uyandıramaz: D0 (GPIO16) ile RST pinini bir kabloyla bağla. Kabloyu programı yükledikten sonra tak.', 'The ESP8266 cannot wake up alone: connect D0 (GPIO16) and RST with a wire. Put it in after uploading the program.');
    sleep(m, { microseconds: Infinity }, true);
  }
}
/** The ESP8266 has fewer of them. */
export const ESP8266: Library = {
  functions: { 'void optimistic_yield(uint32_t microseconds)': (m: Machine) => takes(m, 1, 1), 'uint32_t os_random()': (m: Machine) => Math.floor(m.world.chance() * 4294967296) },
  classes: {
    EspClass: {
      make: { '()': () => ({}) },
      methods: {
        ...CHIP,
        // The last three numbers of its address.
        'uint32_t getChipId()': (m: Machine) => address(m).slice(3).reduce((sum, x) => sum * 256 + x, 0),
        'uint32_t getFlashChipRealSize()': () => 4 * 1_048_576,
        'uint8_t getHeapFragmentation()': () => 2,
        'uint32_t getMaxFreeBlockSize()': () => 48_000,
        'String getResetReason()': (m: Machine) => (wokenBy(m) ? 'Deep-Sleep Wake' : 'External System'),
        'void reset()': (m: Machine) => m.world.restart(),
        'void wdtFeed()': () => 0,
        'void wdtEnable(uint32_t ms)': () => 0,
        'void wdtDisable()': forEver,
        'void deepSleep(uint64_t microseconds, int mode = 0)': (m: Machine, _esp: unknown, us: number) => nap(m, us),
      },
    },
  },
  objects: { ESP: ['EspClass', () => ({})] },
  constants: { WAKE_RF_DEFAULT: 0, RF_DEFAULT: 0, WAKE_RFCAL: 1, WAKE_NO_RFCAL: 2, WAKE_RF_DISABLED: 4 },
};

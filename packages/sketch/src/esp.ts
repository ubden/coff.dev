import { analogRead, colorWrite, format, memory, radioHas, takes, toConsole, waves } from './core.ts';
import { behind } from './core-c.ts';
import { CONSOLE, STDIO } from './idf/console.ts';
import { log } from './idf/kit.ts';
import { LEDC, LEDC_NAMES } from './esp-ledc.ts';
import { RMT } from './esp-rmt.ts';
import { chars } from './libraries/net-base.ts';
import type { Functions, Library } from './library.ts';
import type { Chip, Machine, World } from './machine.ts';
import { EXTRA_MEMORY, extraFree, extraSize } from './psram.ts';
import { startAgain, wake, wokenBy } from './sleep.ts';
import { HEAP, HEAP_NAMES } from './esp-heap.ts';
import { TIMER_CLASSES, TIMERS } from './esp-timers.ts';

/** What may wake a chip that sleeps. */
export interface Alarm {
  microseconds?: number;
  /** One pin and the value it has to have, or many of which one has to be 1, or all 0. */
  pin?: { n: number; level: number };
  pins?: { list: number[]; any: boolean; cause?: number };
  /** Pins that feel a finger, and from which sleep they wake the chip. */
  fingers?: Set<number>;
  touch?: 'light' | 'deep';
  /** Level of each pin that ends a light sleep, and whether they may. */
  levels?: Map<number, number>;
  gpio?: boolean;
  /** Newer chips know the level for each pin on its own. */
  each?: Map<number, number>;
  /** The serial line to the computer wakes it from a light sleep. */
  talk?: boolean;
}
const alarms = new WeakMap<Machine, Alarm>();
/** Pins that stay as they are while the chip sleeps. */
const awake = new WeakMap<Machine, Set<number>>();
const alarm = (m: Machine): Alarm => {
  let a = alarms.get(m);
  if (!a) alarms.set(m, (a = {}));
  return a;
};
/** Numbers for what woke the chip up, as the core of the ESP32 has them. */
const CAUSES = { PIN: 2, PINS: 3, TIMER: 4, FINGER: 5, GPIO: 7, UART: 8 };

/** Microseconds from the end of the sleep to setup(): the program comes out of its memory again. Measured by others: hackaday.io/project/174898/log/183782 */
const START = 180_000;
/** Stops the program until something wakes the chip up. After a deep sleep it starts from the beginning. */
export function sleep(m: Machine, a: Alarm, deep: boolean): number {
  const due = a.microseconds === undefined ? Infinity : m.time + a.microseconds;
  if (due === Infinity && !a.pin && !a.pins && !a.each?.size && !a.gpio && !a.touch && !(a.talk && !deep)) m.world.note('no alarm', 'Kartı uyandıracak bir şey ayarlanmadı: reset düğmesine basılana kadar uyur. Önce esp_sleep_enable_timer_wakeup(mikrosaniye); yaz.', 'Nothing will wake the board up: it sleeps until somebody presses the reset button. Write esp_sleep_enable_timer_wakeup(microseconds); first.');
  if (deep) {
    // The radio goes off, and nobody holds the pins any more.
    m.world.net.forget(m.world);
    for (const n of m.world.chip.pins.keys()) if (!awake.get(m)?.has(n)) m.world.drive(n, undefined);
    // These pins get a resistor by themselves, against the level that they wait for.
    if (a.pins?.cause === CAUSES.GPIO) for (const n of a.pins.list) m.world.drive(n, a.pins.any ? 'down' : 'up');
    m.masked++;
  }
  m.world.nap = deep ? 'deep' : 'light';
  const { inbox } = m.world;
  const heard = inbox.length;
  const cause = (): number | undefined => {
    if (m.time >= due) return CAUSES.TIMER;
    if (a.pin && m.world.level(a.pin.n) === a.pin.level) return CAUSES.PIN;
    // Only the first ESP32 waits until all of them are low.
    if (a.pins && (a.pins.any ? a.pins.list.some((n) => m.world.level(n)) : a.pins.list[m.world.chip.model === 'esp32' ? 'every' : 'some']((n) => !m.world.level(n)))) {
      pressed.set(m.world, a.pins.list.filter((n) => m.world.level(n) === Number(a.pins!.any)));
      return a.pins.cause ?? CAUSES.PINS;
    }
    const calls = [...(a.each ?? [])].filter(([n, level]) => m.world.level(n) === level);
    if (calls.length) return pressed.set(m.world, calls.map(([n]) => n)), CAUSES.PINS;
    // The letters that wake it up are lost.
    if (a.talk && !deep && inbox.length > heard) return inbox.splice(heard), CAUSES.UART;
    if (a.gpio && !deep && [...(a.levels ?? [])].some(([n, level]) => m.world.level(n) === level)) return CAUSES.GPIO;
    if (!a.touch || (deep && a.touch === 'light')) return undefined;
    const pin = [...(a.fingers ?? [])].find((n) => m.world.touched(n));
    if (pin === undefined) return undefined;
    fingers.set(m.world, padOf(m, pin));
    return CAUSES.FINGER;
  };
  let [why, ready]: (number | undefined)[] = [];
  m.wait = {
    until: Infinity,
    each: 1000,
    test: () => {
      why ??= cause();
      if (why === undefined) return undefined;
      m.world.nap = undefined;
      if (!deep) return woken.set(m, why), 0;
      ready ??= m.time + START;
      if (m.time >= ready) wake(m, why);
      return undefined;
    },
  };
  return 0;
}
/** Whether a pin goes on as it is while the chip sleeps deeply. */
export function hold(m: Machine, n: number, on: boolean): void {
  const pins = awake.get(m) ?? new Set();
  awake.set(m, pins);
  if (on) pins.add(n);
  else pins.delete(n);
}
/** The pins of the touch channels of the first ESP32. On the S2 and the S3 a channel has the number of its pin. */
export const PADS = [4, 0, 2, 15, 13, 12, 14, 27, 33, 32];
const padOf = (m: Machine, pin: number): number => (m.world.chip.model === 'esp32' ? PADS.indexOf(pin) : pin);
/** The pins that woke the chip up last, as a number with one bit for each. */
const pressed = new WeakMap<World, number[]>();
const mask = (m: Machine, cause: number): number => ((woken.get(m) ?? wokenBy(m)) === cause ? (pressed.get(m.world) ?? []).reduce((sum, n) => sum + 2 ** n, 0) : 0);
/** The channel that woke the chip up last. */
const fingers = new WeakMap<World, number>();
export const lastFinger = (m: Machine): number => fingers.get(m.world) ?? -1;
/** A touch of this pin wakes the chip, as soon as touching may do that at all. */
export function feels(m: Machine, pin: number, on: boolean): void {
  const pins = (alarm(m).fingers ??= new Set());
  if (on) pins.add(pin);
  else pins.delete(pin);
}
export const touchWakes = (m: Machine, from: 'light' | 'deep' | undefined): void => {
  const a = alarm(m);
  if (from) a.touch = from;
  else delete a.touch;
};
/** A pin that ends a light sleep as soon as it has this level. */
export function wakesAt(m: Machine, n: number, level: number | undefined): void {
  const levels = (alarm(m).levels ??= new Map());
  if (level === undefined) levels.delete(n);
  else levels.set(n, level);
}
/** Why the last light sleep ended. */
const woken = new WeakMap<Machine, number>();

/** Pins that can wake a chip from a deep sleep, by docs.espressif.com. `each`: ESP_EXT1_WAKEUP_… belongs to one pin there. */
const WAKERS: Record<string, { one?: true; each?: true; many?: true; pins: readonly number[] }> = {
  esp32: { one: true, many: true, pins: [0, 2, 4, 12, 13, 14, 15, 25, 26, 27, 32, 33, 34, 35, 36, 37, 38, 39] },
  'esp32-s2': { one: true, many: true, pins: Array.from({ length: 22 }, (_, n) => n) },
  'esp32-s3': { one: true, many: true, pins: Array.from({ length: 22 }, (_, n) => n) },
  'esp32-c6': { many: true, each: true, pins: [0, 1, 2, 3, 4, 5, 6, 7] },
  'esp32-h2': { many: true, each: true, pins: [7, 8, 9, 10, 11, 12, 13, 14] },
  'esp32-c3': { pins: [0, 1, 2, 3, 4, 5] },
  'esp32-c2': { pins: [0, 1, 2, 3, 4, 5] },
};
/** ESP_ERR_INVALID_ARG */
const WRONG = 0x102;
/** Whether these pins can wake the chip this way. If not, it says so. */
function wakers(m: Machine, name: string, list: readonly number[], way: 'one' | 'many' | 'gpio'): boolean {
  const chip = WAKERS[m.world.chip.model];
  if (!chip) return true;
  const kind = m.world.chip.model.toUpperCase();
  if (way === 'gpio' ? chip.many && !chip.each : !chip[way]) {
    const other = way === 'gpio' || chip.many ? 'esp_sleep_enable_ext1_wakeup(1ULL << GPIO_NUM_4, ESP_EXT1_WAKEUP_ANY_HIGH);' : 'esp_deep_sleep_enable_gpio_wakeup(1ULL << GPIO_NUM_4, ESP_GPIO_WAKEUP_GPIO_LOW);';
    m.world.note(`wake ${name}`, `${kind} çipinde ${name}(…) yok. Bunun yerine şunu yaz: ${other}`, `The ${kind} has no ${name}(…). Write this instead: ${other}`);
    return false;
  }
  const bad = list.find((n) => !chip.pins.includes(n));
  if (bad === undefined && list.length) return true;
  m.world.note(`wake ${name}`, `${name}: ${kind} çipini GPIO ${bad ?? '?'} uykudan uyandıramaz. Şu pinlerden birini kullan: ${chip.pins.join(', ')}.`, `${name}: GPIO ${bad ?? '?'} cannot wake the ${kind} up. Use one of these pins: ${chip.pins.join(', ')}.`);
  return false;
}
/** Every bit of the number is a pin, also one that the board does not have. */
const bitsOf = (mask: number): number[] => Array.from({ length: 64 }, (_, n) => n).filter((n) => (BigInt(Math.trunc(mask)) >> BigInt(n)) & 1n);

const some = (m: Machine, mask: number): number[] => [...m.world.chip.pins.keys()].filter((n) => (BigInt(mask) >> BigInt(n)) & 1n);
/** Parts of the chip that may lose their power in deep sleep. */
const AREAS = ['RTC_PERIPH', 'RTC_SLOW_MEM', 'RTC_FAST_MEM', 'XTAL', 'XTAL32K', 'RC32K', 'RC_FAST', 'CPU', 'VDDSDIO', 'MODEM', 'TOP'];
const SLEEP: Functions = {
  'int esp_sleep_enable_timer_wakeup(uint64_t microseconds)': (m: Machine, us: number) => ((alarm(m).microseconds = us), 0),
  'int esp_sleep_enable_ext0_wakeup(int pin, int level)': (m: Machine, n: number, level: number) => {
    if (!wakers(m, 'esp_sleep_enable_ext0_wakeup', [n], 'one')) return WRONG;
    alarm(m).pin = { n, level: level ? 1 : 0 };
    return 0;
  },
  'int esp_sleep_enable_ext1_wakeup(uint64_t pins, int how)': (m: Machine, mask: number, how: number) => {
    if (!wakers(m, 'esp_sleep_enable_ext1_wakeup', bitsOf(mask), 'many')) return WRONG;
    delete alarm(m).each;
    alarm(m).pins = { list: some(m, mask), any: how !== 0 };
    return 0;
  },
  // These pins come to those that are there already.
  'int esp_sleep_enable_ext1_wakeup_io(uint64_t pins, int how)': (m: Machine, mask: number, how: number) => {
    if (!wakers(m, 'esp_sleep_enable_ext1_wakeup_io', bitsOf(mask), 'many')) return WRONG;
    const a = alarm(m);
    if (WAKERS[m.world.chip.model]?.each) for (const n of some(m, mask)) (a.each ??= new Map()).set(n, how ? 1 : 0);
    // All of them have the same level on the other chips.
    else if (a.pins && a.pins.any !== (how !== 0)) return 0x10d;
    else a.pins = { list: [...new Set([...(a.pins?.list ?? []), ...some(m, mask)])], any: how !== 0 };
    return 0;
  },
  'int esp_sleep_disable_ext1_wakeup_io(uint64_t pins)': (m: Machine, mask: number) => {
    const a = alarm(m);
    const gone = mask ? bitsOf(mask) : [...Array(64).keys()];
    for (const n of gone) a.each?.delete(n);
    const list = a.pins?.list.filter((n) => !gone.includes(n)) ?? [];
    if (a.pins && list.length) a.pins = { ...a.pins, list };
    else delete a.pins;
    return 0;
  },
  'uint64_t esp_sleep_get_ext1_wakeup_status()': (m: Machine) => mask(m, CAUSES.PINS),
  'uint64_t esp_sleep_get_gpio_wakeup_status()': (m: Machine) => mask(m, CAUSES.GPIO),
  'bool esp_sleep_is_valid_wakeup_gpio(int pin)': (m: Machine, n: number) => Number(WAKERS[m.world.chip.model]?.pins.includes(n) ?? false),
  'int esp_sleep_enable_uart_wakeup(int port)': (m: Machine, n: number) => {
    if (n !== (m.world.chip.set?.monitor ?? 0)) return m.world.note('uart wakes', `Kartı burada yalnız bilgisayara giden seri hat uyandırır, UART ${n} uyandırmaz. Bir pin ya da süre kullan.`, `Only the serial line to the computer wakes the board up here, UART ${n} does not. Use a pin or a time.`), WRONG;
    alarm(m).talk = true;
    return 0;
  },
  'int esp_sleep_enable_gpio_wakeup()': (m: Machine) => ((alarm(m).gpio = true), 0),
  'int esp_deep_sleep_enable_gpio_wakeup(uint64_t pins, int how)': (m: Machine, mask: number, how: number) => {
    if (!wakers(m, 'esp_deep_sleep_enable_gpio_wakeup', bitsOf(mask), 'gpio')) return WRONG;
    alarm(m).pins = { list: some(m, mask), any: how !== 0, cause: CAUSES.GPIO };
    return 0;
  },
  'int esp_sleep_enable_touchpad_wakeup()': (m: Machine) => (touchWakes(m, 'deep'), 0),
  'int esp_sleep_get_touchpad_wakeup_status()': lastFinger,
  'void touchSleepWakeUpEnable(uint8_t pin, uint32_t limit)': (m: Machine, n: number) => (feels(m, n, true), touchWakes(m, 'deep')),
  'int esp_sleep_disable_wakeup_source(int cause)': (m: Machine, cause: number) => {
    const a = alarm(m);
    const all = cause === 1;
    const is: Record<number, unknown> = { [CAUSES.TIMER]: a.microseconds !== undefined, [CAUSES.PIN]: a.pin, [CAUSES.PINS]: a.each || (a.pins && (a.pins.cause ?? CAUSES.PINS) === CAUSES.PINS), [CAUSES.GPIO]: a.gpio || a.pins?.cause === CAUSES.GPIO, [CAUSES.FINGER]: a.touch, [CAUSES.UART]: a.talk };
    if (!all && !is[cause]) return log(m, 1, 'sleep', `Incorrect wakeup source (${cause}) to disable.`), 0x103;
    if (all || cause === CAUSES.TIMER) delete a.microseconds;
    if (all || cause === CAUSES.PIN) delete a.pin;
    if (all || cause === CAUSES.PINS) delete a.each;
    if (all || (a.pins && cause === (a.pins.cause ?? CAUSES.PINS))) delete a.pins;
    if (all || cause === CAUSES.GPIO) a.gpio = false;
    if (all || cause === CAUSES.FINGER) delete a.touch;
    if (all || cause === CAUSES.UART) a.talk = false;
    return 0;
  },
  'void esp_deep_sleep_start()': (m: Machine) => sleep(m, alarm(m), true),
  'int esp_deep_sleep_try_to_start()': (m: Machine) => sleep(m, alarm(m), true),
  // Which parts keep their power only changes how much current flows. What a source needs to wake the chip stays on by itself.
  'int esp_sleep_pd_config(int part, int how)': (_m: Machine, part: number, how: number) => (part < 0 || part >= AREAS.length || how < 0 || how > 2 ? WRONG : 0),
  'void esp_deep_sleep(uint64_t microseconds)': (m: Machine, us: number) => sleep(m, { ...alarm(m), microseconds: us }, true),
  'int esp_light_sleep_start()': (m: Machine) => sleep(m, alarm(m), false),
  'int esp_sleep_get_wakeup_cause()': (m: Machine) => woken.get(m) ?? wokenBy(m),
};

/** Megahertz of the processor. */
const SPEED: Record<string, number> = { 'esp32-c3': 160, 'esp32-c6': 160, 'esp32-h2': 96, imxrt1062: 600 };
export const usualSpeed = ({ family, model }: Chip): number => (family === 'esp8266' ? 80 : family === 'rp2040' ? (model.startsWith('rp2350') ? 150 : 200) : (SPEED[model] ?? 240));
/** What the core offers. The last three come straight from the crystal. */
export const SPEEDS: Record<string, readonly number[]> = {
  esp32: [240, 160, 80, 40, 20, 10],
  'esp32-s2': [240, 160, 80, 40, 20, 10],
  'esp32-s3': [240, 160, 80, 40, 20, 10],
  'esp32-c3': [160, 80, 40, 20, 10],
  'esp32-c6': [160, 120, 80, 40, 20, 10],
};
const speeds = new WeakMap<Machine, number>();
/** Megahertz at which a program runs now. */
export const speed = (m: Machine): number => speeds.get(m) ?? m.world.chip.set?.mhz ?? usualSpeed(m.world.chip);
/** The program goes on at another speed, and calculates faster or slower from here on. */
export function runAt(m: Machine, mhz: number): void {
  speeds.set(m, mhz);
  m.pace = mhz / usualSpeed(m.world.chip);
}
function setSpeed(m: Machine, mhz: number): number {
  const all = SPEEDS[m.world.chip.model];
  if (all && !all.includes(mhz)) {
    m.world.note(`speed ${mhz}`, `Bu çip ${mhz} MHz ile çalışamaz, hızı değişmedi. Şunlardan birini seç: ${all.join(', ')}.`, `This chip cannot run at ${mhz} MHz, so its speed stays as it was. Choose one of these: ${all.join(', ')}.`);
    return 0;
  }
  runAt(m, mhz);
  return 1;
}
/** The address of the radio as numbers, the first one in front. */
const address = (m: Machine): number[] => m.world.net.host(m.world).mac.split(':').map((x) => parseInt(x, 16));

/** What both of them tell about themselves. */
const CHIP: Functions = {
  'uint32_t getFreeHeap()': (m: Machine) => (m.world.chip.family === 'esp8266' ? 50_000 : 290_000),
  'uint32_t getCpuFreqMHz()': speed,
  'uint32_t getCycleCount()': (m: Machine) => Math.floor(m.time * speed(m)) % 4294967296,
  'uint32_t getFlashChipSize()': (m: Machine) => m.world.chip.set?.flash ?? (m.world.chip.model === 'esp32-s3' ? 8 : 4) * 1_048_576,
  'void restart()': (m: Machine) => startAgain(m),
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
    // The sensor inside of the chip. It feels the chip, not the room.
    'float temperatureRead()': (m: Machine) => {
      m.world.note('chip celsius', "temperatureRead() çipin içindeki sıcaklığı verir, odanınkini değil. Coff'ta hep yaklaşık 45 °C gösterir.", 'temperatureRead() gives the temperature inside the chip, not in the room. In Coff it always shows about 45 °C.');
      m.time += 100;
      return Math.fround(45 + 2 * (m.world.chance() - 0.5));
    },
    // It goes to the first serial line, which the chip itself has opened with 115200 at the start.
    'int printf(text pattern, ...)': (m: Machine, pattern: string, ...values: unknown[]) => toConsole(m, format(m, pattern, values)),
    'int vprintf(text pattern, void* list)': (m: Machine, pattern: string, list: unknown) => toConsole(m, format(m, pattern, behind(m, list))),
    ...CONSOLE,
    'void analogSetAttenuation(int range)': () => 0,
    'void analogSetPinAttenuation(uint8_t pin, int range)': () => 0,
    ...LEDC,
    ...RMT.functions,
    'void dacWrite(uint8_t pin, uint8_t value)': (m: Machine, pin: number, value: number) => {
      memory(m).mode.set(pin, 'out');
      m.world.drive(pin, { volts: (value / 255) * m.world.chip.volts });
    },
    'void rgbLedWrite(uint8_t pin, uint8_t red, uint8_t green, uint8_t blue)': colorWrite,
    'void neopixelWrite(uint8_t pin, uint8_t red, uint8_t green, uint8_t blue)': colorWrite,
    'uint32_t esp_random()': (m: Machine) => Math.floor(m.world.chance() * 4294967296),
    'int64_t esp_timer_get_time()': (m: Machine) => {
      const now = Math.floor(m.time);
      m.same(now + 1);
      return now;
    },
    'void esp_restart()': (m: Machine) => startAgain(m),
    ...SLEEP,
    ...TIMERS,
    ...HEAP,
    'bool setCpuFrequencyMhz(uint32_t megahertz)': setSpeed,
    'uint32_t getCpuFrequencyMhz()': speed,
    ...EXTRA_MEMORY,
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
        'uint32_t getPsramSize()': extraSize,
        'uint32_t getFreePsram()': extraFree,
        'uint32_t getMinFreePsram()': extraFree,
        'uint32_t getMaxAllocPsram()': extraFree,
        // The room for a program that comes over the air: the one of the two places that is not in use.
        'uint32_t getFreeSketchSpace()': (m: Machine) => m.world.chip.set?.table?.find((p) => p.sub === 'ota_1')?.size ?? 0,
        'uint32_t getFlashChipSpeed()': () => 80_000_000,
      },
    },
  },
  objects: { ESP: ['EspClass', () => ({})], ...STDIO.objects },
  constants: {
    ...STDIO.constants,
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
    ESP_SLEEP_WAKEUP_GPIO: CAUSES.GPIO,
    ESP_SLEEP_WAKEUP_ULP: 6,
    ESP_SLEEP_WAKEUP_UART: CAUSES.UART,
    ESP_SLEEP_WAKEUP_WIFI: 9,
    ESP_SLEEP_WAKEUP_COCPU: 10,
    ESP_SLEEP_WAKEUP_BT: 12,
    ESP_GPIO_WAKEUP_GPIO_LOW: 0,
    ESP_GPIO_WAKEUP_GPIO_HIGH: 1,
    ESP_EXT1_WAKEUP_ALL_LOW: 0,
    ESP_EXT1_WAKEUP_ANY_LOW: 0,
    ESP_EXT1_WAKEUP_ANY_HIGH: 1,
    ...Object.fromEntries([...AREAS.map((name, i) => [`ESP_PD_DOMAIN_${name}`, i]), ...['OFF', 'ON', 'AUTO'].map((name, i) => [`ESP_PD_OPTION_${name}`, i])]),
    portMUX_INITIALIZER_UNLOCKED: 0,
    ...LEDC_NAMES,
    ...HEAP_NAMES,
    ...RMT.constants,
  },
  code: RMT.code + STDIO.code + 'typedef int esp_sleep_wakeup_cause_t; typedef int esp_sleep_source_t; typedef int gpio_num_t; typedef unsigned long TickType_t; typedef int portMUX_TYPE;',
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
  // 100 to 40000 waves in a second and 15 to 65535: what its documentation says.
  functions: { ...waves(40_000, 15), 'void optimistic_yield(uint32_t microseconds)': (m: Machine) => takes(m, 1, 1), 'uint32_t os_random()': (m: Machine) => Math.floor(m.world.chance() * 4294967296) },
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
        'uint32_t random()': (m: Machine) => Math.floor(m.world.chance() * 4294967296),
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

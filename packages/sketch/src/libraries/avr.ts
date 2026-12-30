import { inside } from '../avr.ts';
import { takes } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import type { Machine } from '../machine.ts';

/** The headers that only the small chips have. */

/** Does something with the chip. On a board with another one there is no such header, and nothing happens. */
const chip = (act: (inner: NonNullable<ReturnType<typeof inside>>, value: number) => void) => (m: Machine, value: number): void => {
  const inner = inside(m);
  if (inner) act(inner, value);
  else m.world.note('avr only', 'avr/... ile başlayan kütüphaneler yalnız Uno, Nano ve Mega gibi kartlarda vardır: burada bir şey yapmaz.', 'Libraries that begin with avr/ only exist on boards such as the Uno, Nano and Mega: nothing happens here.');
};

/** The watchdog. It starts the board again when nobody has looked after it for a while. */
export const AVR_WDT: Library = {
  functions: {
    'void wdt_enable(uint8_t speed)': chip((c, speed) => c.guard(speed)),
    'void wdt_disable()': chip((c) => c.guard(undefined)),
    'void wdt_reset()': chip((c) => c.pat()),
  },
  constants: Object.fromEntries(['15MS', '30MS', '60MS', '120MS', '250MS', '500MS', '1S', '2S', '4S', '8S'].map((name, i) => [`WDTO_${name}`, i])),
};

export const AVR_SLEEP: Library = {
  functions: {
    'void set_sleep_mode(uint8_t mode)': chip((c, mode) => c.bed(mode)),
    'void sleep_enable()': chip((c) => c.bed(undefined, true)),
    'void sleep_disable()': chip((c) => c.bed(undefined, false)),
    'void sleep_cpu()': chip((c) => c.nap()),
    'void sleep_mode()': chip((c) => {
      c.bed(undefined, true);
      c.nap();
      c.bed(undefined, false);
    }),
    'void sleep_bod_disable()': () => 0,
  },
  constants: { SLEEP_MODE_IDLE: 0, SLEEP_MODE_ADC: 1, SLEEP_MODE_PWR_DOWN: 2, SLEEP_MODE_PWR_SAVE: 3, SLEEP_MODE_STANDBY: 6, SLEEP_MODE_EXT_STANDBY: 7 },
};

/** Parts of the chip that a program can switch off, with their bits in PRR. Only the timers show it here. */
const PARTS: Record<string, number> = { adc: 0, usart0: 1, spi: 2, timer1: 3, timer0: 5, timer2: 6, twi: 7 };
const powers: Functions = {};
for (const [part, bit] of [...Object.entries(PARTS).map(([k, v]) => [k, 1 << v] as const), ['all', 239] as const])
  for (const on of [true, false]) powers[`void power_${part}_${on ? 'enable' : 'disable'}()`] = chip((c) => c.write('PRR', on ? c.read('PRR') & ~bit : c.read('PRR') | bit));
export const AVR_POWER: Library = {
  functions: { ...powers, 'void clock_prescale_set(uint8_t divider)': chip((c, divider) => c.write('CLKPR', divider)) },
  constants: Object.fromEntries([1, 2, 4, 8, 16, 32, 64, 128, 256].map((n, i) => [`clock_div_${n}`, i])),
};

/** Waiting that has nothing to do with the timers. */
export const UTIL_DELAY: Library = {
  functions: {
    'void _delay_ms(double ms)': (m: Machine, ms: number) => void (m.wait = { until: m.time + Math.max(0, ms) * 1000 }),
    'void _delay_us(double us)': (m: Machine, us: number) => void (m.wait = { until: m.time + Math.max(0, us) }),
  },
};
/** Its words are part of the language here. */
export const UTIL_ATOMIC: Library = {};

/** How long the library sleeps, in milliseconds. The last one is for ever. */
const NAPS = [15, 30, 60, 120, 250, 500, 1000, 2000, 4000, 8000, Infinity];
const nap = (deep: boolean) => (m: Machine, _: object, period: number): void => {
  takes(m, 20);
  chip((c) => c.sleep(deep, (NAPS[period] ?? Infinity) * 1000))(m, period);
};
const deep = nap(true);
/** LowPower by Rocket Scream: the board sleeps, and its watchdog wakes it up. */
export const LOW_POWER: Library = {
  classes: {
    LowPowerClass: {
      make: { '()': () => ({}) },
      methods: {
        'void powerDown(int period, int adc, int bod)': deep,
        'void powerSave(int period, int adc, int bod, int timer2)': deep,
        'void powerStandby(int period, int adc, int bod)': deep,
        'void powerExtStandby(int period, int adc, int bod, int timer2)': deep,
        'void idle(int period, int adc, int timer2, int timer1, int timer0, int spi, int usart0, int twi)': nap(false),
      },
    },
  },
  objects: { LowPower: ['LowPowerClass', () => ({})] },
  constants: {
    ...Object.fromEntries(['15MS', '30MS', '60MS', '120MS', '250MS', '500MS', '1S', '2S', '4S', '8S', 'FOREVER'].map((name, i) => [`SLEEP_${name}`, i])),
    ...Object.fromEntries(['ADC', 'BOD', 'TIMER2', 'TIMER1', 'TIMER0', 'SPI', 'USART0', 'TWI'].flatMap((name) => [[`${name}_OFF`, 0], [`${name}_ON`, 1]])),
  },
};

import type { Text } from '@coff/catalog';
import { waves } from '../core.ts';
import type { Library } from '../library.ts';
import { chipDegrees, HARDWARE_ADC } from './adc.ts';
import { IRQS, only } from './chip.ts';
import { BOOTSEL, PICO_MULTICORE, PICO_QUEUE, PICO_RAND, PICO_STDIO, PICO_SYNC, RP2040_SUPPORT, SERIAL_PIO } from './cores.ts';
import { HARDWARE_GPIO, HARDWARE_IRQ } from './gpio.ts';
import { HARDWARE_PIO } from './pio.ts';
import { HARDWARE_PWM } from './pwm.ts';
import { HARDWARE_CLOCKS, HARDWARE_SYNC, HARDWARE_TIMER, HARDWARE_WATCHDOG, PICO_TIME } from './time.ts';

/** The Pico SDK as Arduino programs for the Pico use it: its headers, and what `Arduino.h` of these boards brings along. */

/** A header that only brings others. */
const brings = (name: string, ...needs: string[]): Library => ({ ...only(name), needs });
const missing = (name: string, tr: string, en: string): Library => {
  const { lacks, instead } = only(name);
  return { instead, lacks: (macros) => lacks(macros) ?? { tr: `"${name}" burada henüz yok. ${tr}`, en: `"${name}" is not here yet. ${en}` } };
};

export const PICO_HEADERS: Record<string, Library> = {
  'hardware/pio.h': HARDWARE_PIO,
  'hardware/pio_instructions.h': brings('hardware/pio_instructions.h', 'hardware/pio.h'),
  'hardware/gpio.h': HARDWARE_GPIO,
  'hardware/irq.h': HARDWARE_IRQ,
  'hardware/pwm.h': HARDWARE_PWM,
  'hardware/adc.h': HARDWARE_ADC,
  'hardware/timer.h': HARDWARE_TIMER,
  'hardware/clocks.h': HARDWARE_CLOCKS,
  'hardware/watchdog.h': HARDWARE_WATCHDOG,
  'hardware/sync.h': HARDWARE_SYNC,
  'pico/time.h': PICO_TIME,
  'pico/multicore.h': PICO_MULTICORE,
  'pico/sync.h': PICO_SYNC,
  'pico/mutex.h': brings('pico/mutex.h', 'pico/sync.h'),
  'pico/sem.h': brings('pico/sem.h', 'pico/sync.h'),
  'pico/critical_section.h': brings('pico/critical_section.h', 'pico/sync.h'),
  'pico/util/queue.h': PICO_QUEUE,
  'pico/rand.h': PICO_RAND,
  'pico/stdlib.h': brings('pico/stdlib.h', 'pico/stdio.h', 'pico/time.h', 'hardware/gpio.h', 'hardware/clocks.h', 'hardware/sync.h'),
  'pico.h': brings('pico.h', 'hardware/sync.h'),
  'pico/types.h': brings('pico/types.h', 'pico/time.h'),
  'pico/stdio.h': PICO_STDIO,
  'hardware/structs/pio.h': brings('hardware/structs/pio.h', 'hardware/pio.h'),
  'hardware/regs/intctrl.h': brings('hardware/regs/intctrl.h'),
  'RP2040Support.h': RP2040_SUPPORT,
  'Bootsel.h': BOOTSEL,
  'SerialPIO.h': SERIAL_PIO,
  'hardware/dma.h': missing('hardware/dma.h', 'Baytları pio_sm_put_blocking ile tek tek ver ya da programı MicroPython ile yaz: orada rp2.DMA var.', 'Give the bytes one by one with pio_sm_put_blocking, or write the program in MicroPython, which has rp2.DMA.'),
  'hardware/i2c.h': missing('hardware/i2c.h', 'I2C için #include <Wire.h> yaz.', 'Write #include <Wire.h> for I2C.'),
  'hardware/spi.h': missing('hardware/spi.h', 'SPI için #include <SPI.h> yaz.', 'Write #include <SPI.h> for SPI.'),
  'hardware/uart.h': missing('hardware/uart.h', 'Seri hat için Serial1 kullan.', 'Use Serial1 for a serial line.'),
  'hardware/flash.h': missing('hardware/flash.h', 'Kalıcı veriler için #include <EEPROM.h> ya da #include <LittleFS.h> yaz.', 'Write #include <EEPROM.h> or #include <LittleFS.h> for data that stays.'),
  'hardware/rtc.h': missing('hardware/rtc.h', 'Geçen süre için millis() kullan. Saati bilmek için DS3231 gibi bir saat modülü bağla.', 'Use millis() for the time that goes by. Connect a clock module such as the DS3231 to know the time of day.'),
  'hardware/structs/sio.h': missing('hardware/structs/sio.h', 'Pinler için gpio_put, gpio_set_mask ve gpio_get_all kullan.', 'Use gpio_put, gpio_set_mask and gpio_get_all for the pins.'),
  'hardware/interp.h': missing('hardware/interp.h', 'Hesabı programın kendisi yapsın.', 'Let the program itself do the calculation.'),
};

/** What `Arduino.h` of the core for these boards includes, so that a program does not have to. hardware/pwm.h and hardware/adc.h are not among them. */
const OWN = ['hardware/pio.h', 'hardware/gpio.h', 'hardware/irq.h', 'hardware/timer.h', 'hardware/clocks.h', 'hardware/watchdog.h', 'hardware/sync.h', 'pico/time.h', 'pico/multicore.h', 'pico/sync.h', 'pico/util/queue.h', 'pico/rand.h', 'pico/stdio.h', 'RP2040Support.h', 'Bootsel.h', 'SerialPIO.h'];

/** The functions, objects and types of a library. */
const namesOf = (lib: Library): string[] => [
  ...Object.keys(lib.functions ?? {}).map((text) => /(\w+)\s*\(/.exec(text)![1]!),
  ...Object.keys(lib.objects ?? {}),
  ...Object.keys(lib.classes ?? {}),
  ...Object.keys(lib.constants ?? {}),
  ...[...(lib.code ?? '').matchAll(/\btypedef [^;(]*?(\w+);|\(\*(\w+)\)|^(?:struct|class) (\w+)|^\w+ (\w+);$/gm)].map((m) => (m[1] ?? m[2] ?? m[3] ?? m[4])!),
];

/** The core for the Pico, on every board that has such a chip. */
export const PICO: Library = {
  homes: Object.fromEntries(OWN.flatMap((header) => namesOf(PICO_HEADERS[header]!).map((name) => [name, header]))),
  functions: { ...waves(1_000_000, 16), 'float analogReadTemp(float volts = 3.3)': chipDegrees },
  code: 'typedef unsigned int uint;',
};

/** Macros of the SDK that stand for something else. */
const SHORT: Record<string, string> = {
  '__not_in_flash_func(f)': 'f',
  '__no_inline_not_in_flash_func(f)': 'f',
  '__time_critical_func(f)': 'f',
  __unused: '',
  __isr: '',
  __force_inline: 'inline',
  'count_of(a)': '(sizeof(a) / sizeof((a)[0]))',
  KHZ: '1000',
  MHZ: '1000000',
  NUM_BANK0_GPIOS: '30',
  'clockCyclesPerMicrosecond()': '(F_CPU / 1000000L)',
  PIN_LED: 'LED_BUILTIN',
  PIN_WIRE0_SDA: 'SDA',
  PIN_WIRE0_SCL: 'SCL',
  PIN_SPI0_MOSI: 'MOSI',
  PIN_SPI0_MISO: 'MISO',
  PIN_SPI0_SCK: 'SCK',
  PIN_SPI0_SS: 'SS',
  'auto_init_mutex(name)': 'mutex_t name',
  'PWM_GPIO_SLICE_NUM(gpio)': 'pwm_gpio_to_slice_num(gpio)',
  'PIO_NUM(pio)': 'pio_get_index(pio)',
  'PIO_FUNCSEL_NUM(pio, gpio)': 'pio_get_funcsel(pio)',
  'PIO_IRQ_NUM(pio, irqn)': 'pio_get_irq_num(pio, irqn)',
};
/** What `#if` can ask for: the kind of chip, and its interrupts by their names. */
export function picoMacros(chip: string): Record<string, string> {
  const v = chip.startsWith('RP2350') ? 1 : 0;
  const { PIO, PWM, IO, TIMER } = IRQS[v];
  const numbers: Record<string, number> = {
    NUM_PIOS: v ? 3 : 2,
    NUM_PWM_SLICES: v ? 12 : 8,
    NUM_CORES: 2,
    PICO_PIO_VERSION: v,
    F_CPU: v ? 150_000_000 : 200_000_000,
    IO_IRQ_BANK0: IO,
    PWM_IRQ_WRAP: PWM,
    PWM_IRQ_WRAP_0: PWM,
    ...(v ? { PWM_IRQ_WRAP_1: PWM + 1, SIO_IRQ_FIFO: 25, ADC_IRQ_FIFO: 35, PICO_RP2350: 1 } : { SIO_IRQ_PROC0: 15, SIO_IRQ_PROC1: 16, ADC_IRQ_FIFO: 22, PICO_RP2040: 1 }),
  };
  for (let n = 0; n < (v ? 3 : 2); n++) for (const i of [0, 1]) numbers[`PIO${n}_IRQ_${i}`] = PIO + 2 * n + i;
  for (let n = 0; n < 4; n++) numbers[v ? `TIMER0_IRQ_${n}` : `TIMER_IRQ_${n}`] = TIMER + n;
  return { ...Object.fromEntries(Object.entries(numbers).map(([name, n]) => [name, String(n)])), ...Object.fromEntries([0, 1, 2].flatMap((n) => [[`pio${n}`, `pio_get_instance(${n})`], [`pio${n}_hw`, `pio${n}`]])), ...SHORT };
}

const registers = (tr: string, en: string): Text => ({ tr: `Bu yazmaçlar burada yok. ${tr}`, en: `These registers are not here. ${en}` });
/** The core stops the compiler at these with a message of its own. */
const STDIO: Text = { tr: 'Arduino programında buna gerek yok. Yerine Serial.begin(115200); yaz, yazıları da Serial.printf ile gönder.', en: 'A program for Arduino does not need this. Write Serial.begin(115200); in its place, and send texts with Serial.printf.' };
export const PICO_HINTS: Record<string, Text> = {
  stdio_init_all: STDIO,
  stdio_usb_init: STDIO,
  stdio_uart_init: STDIO,
  sio_hw: registers('Pinler için gpio_put, gpio_set_mask, gpio_clr_mask ve gpio_get_all kullan.', 'Use gpio_put, gpio_set_mask, gpio_clr_mask and gpio_get_all for the pins.'),
  pwm_hw: registers('pwm_set_gpio_level, pwm_set_wrap ve pwm_get_counter kullan.', 'Use pwm_set_gpio_level, pwm_set_wrap and pwm_get_counter.'),
  adc_hw: registers('adc_read ya da adc_fifo_get kullan.', 'Use adc_read or adc_fifo_get.'),
  timer_hw: registers('time_us_32, add_alarm_in_us ya da add_repeating_timer_us kullan.', 'Use time_us_32, add_alarm_in_us or add_repeating_timer_us.'),
  dma_hw: registers('Baytları pio_sm_put_blocking ile tek tek ver.', 'Give the bytes one by one with pio_sm_put_blocking.'),
};

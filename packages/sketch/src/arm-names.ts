/** STM32 boards whose name in the core of stm32duino is not in their chip. */
const STM: Record<string, string> = {
  'generic/blue-pill-f103c8': 'BLUEPILL_F103C8', 'generic/maple-mini': 'MAPLEMINI_F103CB', 'generic/black-f407ve': 'BLACK_F407VE', 'generic/devebox-f407vg': 'GENERIC_F407VGTX', 'weact/black-pill-f401cc': 'BLACKPILL_F401CC', 'weact/black-pill-f411ce': 'BLACKPILL_F411CE',
  'weact/stm32g431cb-long': 'GENERIC_G431CBUX', 'stmicroelectronics/stm32f3discovery': 'DISCO_F303VC', 'stmicroelectronics/stm32f4-discovery': 'DISCO_F407VG',
};

/**
 * Names that the Arduino cores for chips of other makers define, so that a program can ask what it is built for:
 * `platform.txt` and `boards.txt` of the cores for SAMD, Renesas, mbed, megaAVR, nRF52 of Adafruit, STM32 of stm32duino, and of Teensy.
 */
export function namesOfCore(id: string, chip: string): string[] {
  if (chip === 'ATmega4809') return ['ARDUINO_ARCH_MEGAAVR', '__AVR_ATmega4809__', 'AVR_NANO_4809_328MODE', 'ARDUINO_AVR_NANO_EVERY'];
  if (/^RP2\d/.test(chip)) return ['__arm__'];
  const names = of(id, chip);
  return names.length ? [...names, '__arm__'] : names;
}

function of(id: string, chip: string): string[] {
  const maker = id.replace(/\/.*/, '');
  if (/^SAMD21/.test(chip)) return ['ARDUINO_ARCH_SAMD', `__${chip.replace(/^SAMD21G18$/, 'SAMD21G18A')}__`, '_SAMD21_', 'USBCON', ...(/^arduino\/mkr/.test(id) ? ['USE_ARDUINO_MKR_PIN_LAYOUT'] : []), ...(/adafruit|seeed/.test(maker) ? ['ARM_MATH_CM0PLUS'] : [])];
  if (/RA4M1/.test(chip)) return ['ARDUINO_ARCH_RENESAS', 'ARDUINO_ARCH_RENESAS_UNO', 'ARDUINO_FSP', ...(id === 'arduino/nano-r4' ? ['ARDUINO_UNOR4_MINIMA'] : []), ...(id === 'arduino/uno-r4-wifi' ? ['NO_USB'] : [])];
  if (chip === 'nRF52840') return maker === 'arduino' ? ['ARDUINO_ARCH_MBED', 'ARDUINO_ARCH_NRF52840', 'NRF52840_XXAA', '__MBED__', 'ARDUINO_ARDUINO_NANO33BLE'] : ['ARDUINO_ARCH_NRF52', 'NRF52_SERIES', 'NRF52840_XXAA', 'ARDUINO_NRF52_ADAFRUIT', 'USE_TINYUSB', 'USBCON'];
  if (/^IMXRT/.test(chip)) return ['TEENSYDUINO', '__IMXRT1062__', 'CORE_TEENSY', 'ARDUINO_TEENSY41'];
  // STM32F411RE: the series STM32F4xx, and the line with the letter of its memory, STM32F411xE. Most lines have no such letter.
  const st = /^STM32((\w\d)\w\w)(\w)(\w)/.exec(chip);
  if (!st) return [];
  const line = /^(F[013]|L1|F4[01]1)/.test(st[1]!) ? (st[1] === 'F103' && st[4] === '8' ? 'B' : st[4]) : 'x';
  return ['ARDUINO_ARCH_STM32', 'HAL_UART_MODULE_ENABLED', `STM32${st[2]}xx`, `STM32${st[1]}x${line}`, `ARDUINO_${STM[id] ?? `NUCLEO_${chip.slice(5)}`}`];
}

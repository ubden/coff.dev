import { colorLight, limitOf, type Item, type Pin } from '@coff/catalog';
import { buttonsOf } from '@coff/project';
import { SerialLine } from './core.ts';
import { ESP32, ESP8266 } from './esp.ts';
import type { Library } from './library.ts';
import type { Chip, ChipPin } from './machine.ts';
import { MACROS } from './macros.ts';
import { AVR, WIDE, type Sizes } from './types.ts';

/** What a program finds on a board. */
export interface Board {
  chip: Chip;
  sizes: Sizes;
  /** Names of pins: A0, LED_BUILTIN, SDA. */
  names: Record<string, number>;
  macros: Record<string, string>;
  /** What the core of this board knows on top of the common functions. */
  always: Library[];
  /** Pins of the catalogue behind each number. Some boards bring one pin out twice. */
  ids: ReadonlyMap<number, readonly string[]>;
  /** The other way round. */
  numbers: ReadonlyMap<string, number>;
  /** Volts that surely read as 1 and as 0. */
  high: number;
  low: number;
  ground: string | undefined;
  /** Pins that a resistor on the board pulls up, next to a button. */
  pulled: ReadonlySet<string>;
}

/** Numbers that the Arduino core gives to lights without a pin of their own. */
const INSIDE: Record<string, Record<string, number>> = {
  'arduino/leonardo': { LED_BUILTIN_RX: 17, LED_BUILTIN_TX: 30 },
  'arduino/micro': { LED_BUILTIN_TX: 30 },
  'sparkfun/pro-micro-5v': { LED_BUILTIN_RX: 17, LED_BUILTIN_TX: 30 },
  'arduino/nano-33-ble': { LEDR: 22, LEDG: 23, LEDB: 24, LED_PWR: 25 },
  'arduino/nano-esp32': { GPIO45: 16 },
  'raspberry-pi/pico-w': { WL_GPIO0: 64 },
  'raspberry-pi/pico-2-w': { WL_GPIO0: 64 },
  'seeed/xiao-nrf52840': { 'P0.26': 11, 'P0.30': 13, 'P0.06': 12 },
  'seeed/xiao-samd21': { PA17: 13, PA18: 12, PA19: 11 },
};

/** The light of LED_BUILTIN where the catalogue does not say it. */
const LIGHT: Record<string, number> = {
  'adafruit/feather-esp32-s3': 13,
  'dfrobot/firebeetle-2-esp32-e': 2,
  'digistump/digispark': 1,
  'nodemcu/devkit-v1': 2,
  'raspberry-pi/pico': 25,
  'raspberry-pi/pico-2': 25,
  'raspberry-pi/pico-w': 64,
  'raspberry-pi/pico-2-w': 64,
  'seeed/xiao-esp32c6': 15,
  'seeed/xiao-esp32s3': 21,
  'seeed/xiao-nrf52840': 11,
  'seeed/xiao-rp2040': 17,
  'seeed/xiao-rp2350': 25,
  'seeed/xiao-samd21': 13,
  'sparkfun/pro-micro-5v': 17,
};

/** Boards whose `Serial` goes over a USB chip that hangs on two pins of the board. */
const SHARED = /^(arduino\/(uno-r3|nano|mega-2560-rev3)|espressif|doit|ai-thinker|deneyap|dfrobot|nodemcu|wemos\/d1-mini|stmicroelectronics|weact|generic\/blue-pill)/;
/** Pins of more serial lines, as receive and send. */
const MORE: Record<string, readonly (readonly [rx: number, tx: number])[]> = {
  'arduino/mega-2560-rev3': [[19, 18], [17, 16], [15, 14]],
  'espressif/esp32-devkitc-v4': [[9, 10], [16, 17]],
  'doit/esp32-devkit-v1': [[9, 10], [16, 17]],
  'dfrobot/firebeetle-2-esp32-e': [[9, 10], [16, 17]],
  'espressif/esp32-s3-devkitc-1': [[18, 17]],
};

/** Pin of the colour light as the Arduino core has it, and the number of pins of the chip. RGB_BUILTIN is the sum. */
const RGB: Record<string, readonly [pin: number, count: number]> = {
  'adafruit/feather-esp32-s3': [33, 49],
  'deneyap/deneyap-kart-1a': [13, 40],
  'espressif/esp32-c3-devkitm-1': [8, 22],
  'espressif/esp32-c6-devkitc-1': [8, 31],
  'espressif/esp32-s2-saola-1': [18, 47],
  // The core still has the pin of the first version of this board, on the newer one the light is on 38.
  'espressif/esp32-s3-devkitc-1': [48, 49],
  'wemos/s3-mini': [47, 49],
};

/** Names of the same thing in the cores of other boards. */
const NEOPIXEL: Record<string, Record<string, string>> = {
  'dfrobot/firebeetle-2-esp32-e': { D8: '5' },
  'adafruit/feather-esp32-s3': { PIN_NEOPIXEL: '33', NEOPIXEL_POWER: '21', NEOPIXEL_NUM: '1' },
  'seeed/xiao-rp2040': { PIN_NEOPIXEL: '12', NEOPIXEL_POWER: '11' },
  'seeed/xiao-rp2350': { PIN_NEOPIXEL: '22', NEOPIXEL_POWER: '23' },
};

/** Boards whose Arduino core knows the names D0, D1 and so on. */
const NAMED = /^(seeed|wemos\/d1-mini|nodemcu|deneyap|dfrobot|stmicroelectronics|arduino\/nano-esp32)/;

/** The boards of Arduino by the names that programs ask for: `#if defined(ARDUINO_AVR_UNO)`. */
const BOARDS: Record<string, string> = {
  'arduino/uno-r3': 'ARDUINO_AVR_UNO',
  'arduino/nano': 'ARDUINO_AVR_NANO',
  'arduino/mega-2560-rev3': 'ARDUINO_AVR_MEGA2560',
  'arduino/leonardo': 'ARDUINO_AVR_LEONARDO',
  'arduino/micro': 'ARDUINO_AVR_MICRO',
};

const familyOf = (chip: string): Chip['family'] | undefined => {
  if (/^AT(mega|tiny)/.test(chip)) return 'avr';
  if (/ESP8266/.test(chip)) return 'esp8266';
  if (/RA4M1/.test(chip)) return 'other';
  if (/^ESP/.test(chip)) return 'esp32';
  if (/^RP2\d{3}/.test(chip)) return 'rp2040';
  // The Raspberry Pi with Linux runs no sketches.
  if (/^(BCM|RP3A0)/.test(chip)) return undefined;
  return /^(nRF|SAMD|STM32)/.test(chip) ? 'other' : undefined;
};

/** ESP32-S3-WROOM-1 is an esp32-s3, ESP-WROOM-32 and ESP32-S are plain ones. */
const modelOf = (chip: string): string => /^ESP32-(?:S[23]|C[356]|H2|P4)/.exec(chip)?.[0].toLowerCase() ?? (/^ESP(32|-WROOM-32)/.test(chip) ? 'esp32' : chip.toLowerCase());

/** Whether a board is programmed with Arduino sketches. A Raspberry Pi with Linux is not. */
export const runsSketches = (item: Item): boolean => item.kind === 'board' && !!boardOf(item);

/** Serial1, Serial2 and Serial3 where the chip has them. */
const serials = (uarts: Chip['uarts']): Library => ({ objects: Object.fromEntries(uarts.flatMap((_, i) => (i ? [[`Serial${i}`, ['HardwareSerial', () => new SerialLine(i)]]] : []))) });

const boards = new WeakMap<Item, { board: Board | undefined }>();

/** The board as its programs see it. Undefined when it does not run sketches. */
export function boardOf(item: Item): Board | undefined {
  let known = boards.get(item);
  if (!known) boards.set(item, (known = { board: read(item) }));
  return known.board;
}

function read(item: Item): Board | undefined {
  const family = item.kind === 'board' && item.chip ? familyOf(item.chip) : undefined;
  if (!family) return undefined;
  const ids = new Map<number, string[]>();
  const numbers = new Map<string, number>();
  const pins = new Map<number, ChipPin>();
  const names: Record<string, number> = {};
  const volts = limitOf(item, 'logicVolts')?.value ?? 5;

  const place = (n: number, id: string, pin?: Pin): void => {
    numbers.set(id, n);
    const list = ids.get(n);
    if (list) return void list.push(id);
    ids.set(n, [id]);
    const does = pin?.functions ?? [];
    pins.set(n, {
      id,
      analog: does.some((f) => /^(ADC|AIN|A\d+$)/.test(f)) || /^A\d+$/.test(id),
      pwm: !pin || does.includes('PWM'),
      dac: family === 'other' && does.some((f) => f.startsWith('DAC')),
      touch: does.some((f) => /^(TOUCH\d*|T\d)$/.test(f)),
      hertz: limitOf(item, 'pwmHertz', pin ? { pin } : {})?.value ?? 1000,
    });
  };

  const io = item.pins.filter((p) => p.kind === 'io' || (p.kind === 'input' && p.functions?.length));
  const words = (p: Pin) => [p.id, ...(p.functions ?? [])];
  const numbered = (p: Pin, way: RegExp): number | undefined => {
    for (const w of words(p)) {
      const m = way.exec(w);
      if (m) return Number(m[1]);
    }
    return undefined;
  };
  const byGpio = (family === 'esp32' || family === 'esp8266' || family === 'rp2040') && item.id !== 'arduino/nano-esp32';
  const late: Pin[] = [];
  for (const p of io) {
    const n = byGpio ? numbered(p, /^(?:GPIO|IO|GP)(\d+)(?:_\d)?$/) : numbered(p, /^[DP](\d+)$/);
    if (n === undefined) late.push(p);
    else place(n, p.id, p);
  }
  // A0 comes after the last digital pin.
  const top = item.id === 'arduino/mega-2560-rev3' ? 54 : /32U4/.test(item.chip!) ? 18 : family === 'esp8266' || item.id === 'arduino/nano-esp32' ? 17 : 14;
  for (const p of late) {
    const a = numbered(p, /^A(\d+)$/);
    const st = /^P([A-H])(\d+)$/.exec(words(p).find((w) => /^P[A-H]\d+$/.test(w)) ?? '');
    if (st && !/^A\d+$/.test(p.id)) place(100 + (st[1]!.charCodeAt(0) - 65) * 16 + Number(st[2]), p.id, p);
    else if (a !== undefined && /^A\d+$/.test(p.id)) place(top + a, p.id, p);
  }
  // The Uno brings A4 out a second time, next to AREF.
  for (const group of item.joined ?? []) {
    const n = group.map((id) => numbers.get(id)).find((x) => x !== undefined);
    if (n !== undefined) for (const id of group) if (!numbers.has(id) && io.some((p) => p.id === id)) place(n, id);
  }
  for (const [id, n] of Object.entries(INSIDE[item.id] ?? {})) place(n, id);
  for (const id of item.internal ?? []) {
    const m = /^(?:GPIO|GP)(\d+)$/.exec(id);
    if (m && !numbers.has(id)) place(Number(m[1]), id);
  }

  const name = (word: string, n: number | undefined) => {
    if (n !== undefined && !(word in names)) names[word] = n;
  };
  const role: Record<string, string> = { 'I2C SDA': 'SDA', 'I2C SCL': 'SCL', 'SPI SCK': 'SCK', 'SPI MOSI': 'MOSI', 'SPI MISO': 'MISO', 'SPI CS': 'SS', 'UART TX': 'TX', 'UART RX': 'RX' };
  for (const p of io) {
    const n = numbers.get(p.id);
    if (n === undefined) continue;
    for (const w of words(p)) {
      if (/^A\d+$/.test(w) || /^P[A-H]\d+$/.test(w) || w === 'LED_BUILTIN' || (NAMED.test(item.id) && /^D\d+$/.test(w)) || (item.id === 'bbc/microbit-v2' && /^P\d+$/.test(w))) name(w, n);
      if (role[w]) name(role[w]!, n);
      const channel = /^ADC(\d+)$/.exec(w);
      if (family === 'avr' && channel) name(`A${channel[1]}`, n);
    }
    // On the small boards of Seeed A0 and D0 are the same pin.
    if (/^seeed\//.test(item.id) && pins.get(n)!.analog && /^D\d+$/.test(p.id)) name(p.id.replace('D', 'A'), n);
  }
  for (const id of Object.keys(INSIDE[item.id] ?? {})) if (/^LED/.test(id)) name(id, numbers.get(id));
  const [rgbPin, count] = RGB[item.id] ?? [];
  const rgb = rgbPin === undefined ? undefined : { alias: rgbPin + count!, pin: rgbPin, order: colorLight(item)?.order };
  if (rgb) names['RGB_BUILTIN'] = rgb.alias;
  if (rgb && item.id === 'deneyap/deneyap-kart-1a') names['LED_BUILTIN'] = names['RGBLED'] = rgb.alias;
  const light = LIGHT[item.id] ?? names['LED_BUILTIN'] ?? (/^arduino\//.test(item.id) ? numbers.get('D13') : undefined);
  if (light !== undefined && pins.has(light)) names['LED_BUILTIN'] = light;
  else if (rgb) names['LED_BUILTIN'] = rgb.alias;

  const main = names['RX'] !== undefined && names['TX'] !== undefined ? { rx: names['RX'], tx: names['TX'] } : undefined;
  const more = (MORE[item.id] ?? (family === 'rp2040' && pins.has(9) && pins.has(8) ? [[9, 8]] : [])).map(([rx, tx]) => ({ rx, tx }));
  const uarts = SHARED.test(item.id) ? [main, ...more] : [undefined, ...(main ? [main] : []), ...more];

  const lines: Chip['lines'] = {};
  for (const word of ['SDA', 'SCL', 'MOSI', 'MISO', 'SCK', 'SS'] as const) if (names[word] !== undefined) lines[word.toLowerCase() as keyof Chip['lines']] = names[word];

  const adc = family === 'avr' || family === 'esp8266' ? (limitOf(item, 'adcVoltsMax')?.value ?? volts) : volts;
  const now = new Date();
  const [date, year, time] = [now.toLocaleDateString('en-US', { month: 'short' }), now.getFullYear(), now.toTimeString().slice(0, 8)];
  // As every compiler writes them: a day below 10 has a space in front.
  const macros: Record<string, string> = { ...MACROS, __DATE__: `"${date} ${String(now.getDate()).padStart(2)} ${year}"`, __TIME__: `"${time}"`, __FILE__: '"sketch.ino"' };
  // The macro of the small boards gives a whole number, the function of the others does not.
  if (family === 'avr') Object.assign(macros, { ARDUINO_ARCH_AVR: '1', __AVR__: '1', 'round(x)': 'lround(x)' });
  if (BOARDS[item.id]) macros[BOARDS[item.id]!] = '1';
  if (family === 'esp32') Object.assign(macros, { ESP32: '1', ARDUINO_ARCH_ESP32: '1' });
  // Only the first ESP32 has the Bluetooth of phones and headsets. Programs ask for it before they start.
  if (modelOf(item.chip!) === 'esp32') Object.assign(macros, { CONFIG_BT_ENABLED: '1', CONFIG_BLUEDROID_ENABLED: '1', CONFIG_BT_SPP_ENABLED: '1', CONFIG_IDF_TARGET_ESP32: '1' });
  if (rgb) Object.assign(macros, { RGB_BUILTIN: String(rgb.alias), RGB_BRIGHTNESS: '64' });
  // Programs for many boards ask `#ifndef LED_BUILTIN` before they take a pin of their own. The name stands for itself, so messages keep it.
  if (names['LED_BUILTIN'] !== undefined) macros['LED_BUILTIN'] = 'LED_BUILTIN';
  // The older name on boards with an ESP8266 or ESP32. Many programs still use it.
  if (names['LED_BUILTIN'] !== undefined && /^esp/.test(family)) macros['BUILTIN_LED'] = 'LED_BUILTIN';
  Object.assign(macros, NEOPIXEL[item.id]);
  if (family === 'esp8266') Object.assign(macros, { ESP8266: '1', ARDUINO_ARCH_ESP8266: '1' });
  if (family === 'rp2040') Object.assign(macros, { ARDUINO_ARCH_RP2040: '1' });
  const chipMacro: Record<string, string> = { ATmega328P: '__AVR_ATmega328P__', ATmega2560: '__AVR_ATmega2560__', ATmega32U4: '__AVR_ATmega32U4__', ATtiny85: '__AVR_ATtiny85__' };
  if (chipMacro[item.chip!]) macros[chipMacro[item.chip!]!] = '1';

  return {
    chip: { kind: family === 'avr' ? 'avr' : 'fast', family, model: modelOf(item.chip!), pins, volts, adcBits: family === 'esp32' ? 12 : 10, adcVolts: adc, lines, uarts, rgb },
    sizes: family === 'avr' ? AVR : WIDE,
    names,
    macros,
    always: [serials(uarts), ...(family === 'esp32' ? [ESP32] : family === 'esp8266' ? [ESP8266] : [])],
    ids,
    numbers,
    high: limitOf(item, 'inputHighVoltsMin')?.value ?? 0.6 * volts,
    low: 0.3 * volts,
    ground: item.pins.find((p) => p.kind === 'ground')?.id,
    pulled: new Set(buttonsOf(item).flatMap((b) => (b.pulled ? [b.pin] : []))),
  };
}

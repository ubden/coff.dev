import { colorLight, limitOf, type Item, type Pin, type Text } from '@coff/catalog';
import { buttonsOf, padsOf, runsLinux } from '@coff/project';
import { coreOf, ELSEWHERE, macrosOf, strangers } from './avr.ts';
import { cardLanes } from './card-lanes.ts';
import { SerialLine, WAYS } from './core.ts';
import type { Language } from './engine.ts';
import { ESP32, ESP8266 } from './esp.ts';
import { RMT_HINTS, rmtMacros } from './esp-rmt.ts';
import { idfMacros } from './idf/mode.ts';
import { TASKS } from './tasks.ts';
import { CLASSIC } from './libraries/store-fs.ts';
import type { Library } from './library.ts';
import type { Chip, ChipPin, SerialPins } from './machine.ts';
import { MACROS } from './macros.ts';
import { namesOfCore } from './arm-names.ts';
import { PICO, PICO_HINTS, picoMacros } from './pico/index.ts';
import { pinNames } from './python/pin-names.ts';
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
  /** Buttons on the board. */
  buttons: ReturnType<typeof buttonsOf>;
  /** Gold pads that feel a finger. */
  pads: ReturnType<typeof padsOf>;
  /** What to say when a program uses a name that this board does not have. */
  hints: Record<string, Text>;
}

/** Numbers that the Arduino core gives to lights without a pin of their own. */
const INSIDE: Record<string, Record<string, number>> = {
  'adafruit/feather-m0-express': { D8: 8 },
  'adafruit/feather-nrf52840-express': { D3: 3, D4: 4, D7: 7, D8: 8, A6: 20, D34: 34 },
  'arduino/leonardo': { LED_BUILTIN_RX: 17, LED_BUILTIN_TX: 30 },
  'arduino/micro': { LED_BUILTIN_TX: 30 },
  'sparkfun/pro-micro-5v': { LED_BUILTIN_RX: 17, LED_BUILTIN_TX: 30 },
  'arduino/nano-33-ble': { LEDR: 22, LEDG: 23, LEDB: 24, LED_PWR: 25 },
  'arduino/nano-33-ble-sense-rev2': { LEDR: 22, LEDG: 23, LEDB: 24, LED_PWR: 25, 'P0.26': 28, 'P0.25': 29 },
  'arduino/nano-r4': { LED_BUILTIN: 22, LEDR: 23, LEDG: 24, LEDB: 25, QWIIC_SDA: 27, J4: 27, QWIIC_SCL: 26, J3: 26 },
  'arduino/nano-esp32': { GPIO45: 16 },
  // variant.cpp of the core for the Uno R4.
  'arduino/uno-r4-wifi': { QWIIC_SDA: 27, QWIIC_SCL: 26, P003: 28, P004: 29, P011: 30, P012: 31, P013: 32, P015: 33, P204: 34, P205: 35, P206: 36, P212: 37, P213: 38 },
  'raspberry-pi/pico-w': { WL_GPIO0: 64 },
  'raspberry-pi/pico-2-w': { WL_GPIO0: 64 },
  'seeed/xiao-nrf52840': { 'P0.26': 11, 'P0.30': 13, 'P0.06': 12 },
  'seeed/xiao-nrf52840-sense': { 'P0.26': 11, 'P0.30': 13, 'P0.06': 12, 'P1.08': 15, 'P0.27': 16, 'P0.07': 17, 'P0.11': 18, 'P1.10': 19, 'P1.00': 20, 'P0.16': 21 },
  'seeed/xiao-ra4m1': { P011: 19, P112: 20, P500: 21, P201: 26 },
  'seeed/xiao-samd21': { PA17: 13, PA18: 12, PA19: 11 },
  'generic/maple-mini': { PB1: 33 },
  'stmicroelectronics/nucleo-f767zi': { PB7: 73, PB14: 74, PC13: 75 },
  'sparkfun/redboard-turbo': { D44: 44 },
  'nice-keyboards/nice-nano-v2': { 'P0.13': 21, 'P0.15': 22 },
  // variant.h and variant.cpp of Adafruit's cores: A8 is the light sensor, A9 the one for the heat, 11 switches the speaker on.
  'adafruit/circuit-playground-express': { D4: 4, D5: 5, D7: 7, D8: 8, D11: 11, D13: 13, A8: 22, A9: 23, D27: 27, D28: 28, D29: 29, D34: 34, D35: 35 },
  'adafruit/circuit-playground-bluefruit': { D4: 4, D5: 5, D7: 7, D8: 8, D11: 11, D13: 13, A8: 22, A9: 23, D24: 24, D25: 25, D26: 26, D27: 27, D28: 28 },
  'adafruit/trinket-m0': { D7: 7, D8: 8, D13: 13 },
  'adafruit/qt-py-m0': { D11: 11, D12: 12 },
  'adafruit/gemma-m0': { D3: 3, D4: 4, D13: 13 },
  'adafruit/metro-m0-express': { D40: 40 },
  'adafruit/itsybitsy-m0-express': { D40: 40, D41: 41 },
  'arduino/mkr-zero': { D26: 26, D27: 27, D28: 28, D29: 29, D32: 32 },
  'pjrc/teensy-4-1': { D42: 42, D43: 43, D44: 44, D45: 45, D46: 46, D47: 47 },
  'stmicroelectronics/nucleo-f429zi': { PB7: 73, PB14: 74, PC13: 75 },
  // variant.cpp of the core for the nRF5 chips, and the names of the schematic.
  'bbc/microbit-v2': { ROW1: 21, ROW2: 22, ROW3: 23, ROW4: 24, ROW5: 25, LOGO: 26, SPEAKER: 27, RUN_MIC: 28, MIC_IN: 29, INT_SDA: 30, INT_SCL: 31 },
};

/** The light of LED_BUILTIN where the catalogue does not say it. */
const LIGHT: Record<string, number> = {
  'adafruit/feather-esp32-c6': 15,
  'adafruit/feather-esp32-s2': 13,
  'adafruit/feather-esp32-s3': 13,
  'adafruit/feather-esp32-v2': 13,
  'adafruit/feather-m0-express': 13,
  'adafruit/feather-nrf52840-express': 3,
  // variant.h of its core. Nothing shines there, see hintsFor.
  'bbc/microbit-v2': 13,
  'adafruit/feather-rp2040': 13,
  'adafruit/huzzah32-feather': 13,
  'adafruit/itsybitsy-rp2040': 11,
  'adafruit/metro-rp2040': 13,
  'dfrobot/beetle-esp32-c3': 10,
  'dfrobot/beetle-esp32-c6': 15,
  'dfrobot/beetle-rp2040': 13,
  'dfrobot/beetle-rp2350': 25,
  'dfrobot/bluno-beetle': 13,
  'dfrobot/dfrduino-mega2560': 13,
  'dfrobot/dfrduino-uno-r3': 13,
  'dfrobot/firebeetle-2-esp32-c5': 15,
  'dfrobot/firebeetle-2-esp32-c6': 15,
  'dfrobot/firebeetle-2-esp32-e': 2,
  'dfrobot/romeo-ble': 13,
  'digistump/digispark': 1,
  'generic/maple-mini': 33,
  'generic/yd-rp2040': 25,
  'nodemcu/devkit-v1': 2,
  'pimoroni/pico-lipo': 25,
  'pimoroni/pico-plus-2': 25,
  'pimoroni/tiny-2040': 19,
  'raspberry-pi/pico': 25,
  'raspberry-pi/pico-2': 25,
  'raspberry-pi/pico-w': 64,
  'raspberry-pi/pico-2-w': 64,
  'seeed/xiao-esp32c5': 27,
  'seeed/xiao-esp32c6': 15,
  'seeed/xiao-esp32s3': 21,
  'seeed/xiao-esp32s3-sense': 21,
  'seeed/xiao-nrf52840': 11,
  'seeed/xiao-nrf52840-sense': 11,
  'seeed/xiao-ra4m1': 19,
  'seeed/xiao-rp2040': 17,
  'seeed/xiao-rp2350': 25,
  'seeed/xiao-samd21': 13,
  'sparkfun/pro-micro-5v': 17,
  'sparkfun/pro-micro-rp2040': 25,
  'sparkfun/thing-plus-esp32-s3': 46,
  'unexpected-maker/feathers3': 13,
  'waveshare/rp2040-plus': 25,
  'waveshare/rp2350-plus': 25,
  'sparkfun/redboard': 13,
  'sparkfun/redboard-plus': 13,
  'sparkfun/redboard-turbo': 13,
  'sparkfun/esp32-thing': 5,
  'sparkfun/thing-plus-rp2040': 25,
  'sparkfun/pro-micro-rp2350': 25,
  'sparkfun/pro-mini-5v': 13,
  'sparkfun/pro-mini-3v3': 13,
  'wiznet/w5500-evb-pico': 25,
  'nice-keyboards/nice-nano-v2': 22,
  'cytron/maker-pi-rp2040': 3,
  'cytron/motion-2350-pro': 2,
  'pimoroni/tiny-2350': 19,
  'pimoroni/plasma-2350': 16,
  'adafruit/fruit-jam': 29,
  'adafruit/metro-rp2350': 23,
  'adafruit/macropad-rp2040': 13,
  'adafruit/feather-rp2350': 7,
  'adafruit/feather-rp2040-adalogger': 13,
  'adafruit/circuit-playground-express': 13,
  'adafruit/circuit-playground-bluefruit': 13,
  'adafruit/trinket-m0': 13,
  'adafruit/gemma-m0': 13,
  'adafruit/metro-m0-express': 13,
  'adafruit/itsybitsy-m0-express': 13,
  'adafruit/itsybitsy-esp32': 13,
  'adafruit/feather-esp32-s3-tft': 13,
  'adafruit/feather-esp32-s3-reverse-tft': 13,
  'adafruit/metro-mini-328-v2': 13,
  'adafruit/itsybitsy-32u4-5v': 13,
  'adafruit/feather-32u4-basic-proto': 13,
  'arduino/mkr-zero': 32,
  'wemos/s2-pico': 10,
};

/** Boards whose `Serial` is a line on two pins of the board, mostly with a USB chip behind it. On the others it is the USB port of the chip itself. */
const SHARED =
  /^(arduino\/(uno-r3|uno-mini-le|nano|mega-2560-rev3)|adafruit\/(feather-esp32-c6|metro-mini-328-v2)|espressif\/(?!esp32-p4).*|doit\/.*|ai-thinker\/.*|deneyap\/deneyap-kart-1a|dfrobot\/(?!beetle-rp).*|nodemcu\/.*|sparkfun\/(thing-plus-esp32-s3|redboard|redboard-plus|esp32-thing|pro-mini-.*)|olimex\/.*|heltec\/.*|stmicroelectronics\/stm32f(3discovery|4-discovery)|wemos\/(d1-mini|d1-r32|d32|d32-pro|s3)|weact\/.*|m5stack\/(atom-lite|core-basic|stickc-plus2)|freenove\/esp32-s3-wroom-cam|generic\/(black-f407ve|devebox-f407vg|blue-pill.*|maple-mini|nodemcu-32s|yd-esp32-s3|esp32-2432s028r))$/;
/** Pins of more serial lines, as receive and send. */
type Lines = readonly (readonly [rx: number, tx: number])[];
/** Where the Arduino core puts Serial1 and Serial2 when the program names no pins (HardwareSerial.h, version 3). */
const USUAL: Record<string, Lines> = {
  esp32: [[26, 27], [4, 25]],
  'esp32-s2': [[4, 5]],
  'esp32-s3': [[15, 16], [19, 20]],
  'esp32-c3': [[18, 19]],
  'esp32-c5': [[4, 5]],
  'esp32-c6': [[4, 5]],
  'esp32-h2': [[0, 1]],
  'esp32-p4': [[11, 10]],
};
/** The core for the chips of Raspberry Pi has Serial2 on every board, but on some without pins. */
const NOWHERE: Lines = [[31, 31]];
/** Boards that differ from that. */
const MORE: Record<string, Lines> = {
  'arduino/mega-2560-rev3': [[19, 18], [17, 16], [15, 14]],
  'dfrobot/dfrduino-mega2560': [[19, 18], [17, 16], [15, 14]],
  // Its pins count from D0, and the usual ones of the chip are not on the board.
  'arduino/nano-esp32': [[-1, -1], [-1, -1]],
  'adafruit/metro-esp32-s3': [[41, 40]],
  'adafruit/feather-rp2040': NOWHERE,
  'adafruit/itsybitsy-rp2040': NOWHERE,
  'adafruit/kb2040': NOWHERE,
  'adafruit/metro-rp2040': NOWHERE,
  'cytron/maker-nano-rp2040': NOWHERE,
  'cytron/maker-uno-rp2040': NOWHERE,
  'dfrobot/beetle-rp2040': [[5, 4]],
  'pimoroni/tiny-2040': [[5, 4]],
  'deneyap/deneyap-kart-1a-v2': [[44, 43]],
  'deneyap/deneyap-mini-v2': [[44, 43]],
  'deneyap/deneyap-kart-g': [[20, 21]],
  'seeed/xiao-rp2040': NOWHERE,
  'seeed/xiao-rp2350': [[21, 20]],
  'pjrc/teensy-4-1': [[7, 8], [15, 14], [16, 17], [21, 20], [25, 24], [28, 29], [34, 35]],
  'sparkfun/thing-plus-rp2040': NOWHERE,
  'olimex/esp32-evb': [[36, 4], [16, 17]],
  'olimex/esp32-poe': [[36, 4], [35, 33]],
  'cytron/maker-pi-rp2040': [[5, 4]],
  'cytron/motion-2350-pro': NOWHERE,
  'pimoroni/tiny-2350': [[5, 4]],
  'pimoroni/plasma-2350': NOWHERE,
  'adafruit/macropad-rp2040': NOWHERE,
  'adafruit/feather-rp2350': NOWHERE,
  'adafruit/feather-rp2040-adalogger': NOWHERE,
  // These two have a pin 31. Their core puts lines without pins on 99.
  'adafruit/metro-rp2350': [[99, 99]],
  'adafruit/fruit-jam': [[99, 99]],
};

/** The second SPI of boards with a chip of Raspberry Pi where it is not on the pins of a Pico (pins_arduino.h): SCK, MOSI, MISO and SS, or nothing when a program has to name them. */
const SPI1: Record<string, readonly [sck: number, mosi: number, miso: number, ss: number] | undefined> = {
  'adafruit/feather-rp2040': undefined,
  'adafruit/feather-rp2040-adalogger': [18, 19, 20, 23],
  'adafruit/feather-rp2350': undefined,
  'adafruit/fruit-jam': [30, 31, 28, 46],
  'adafruit/itsybitsy-rp2040': undefined,
  'adafruit/kb2040': undefined,
  'adafruit/macropad-rp2040': [26, 27, 28, 31],
  'adafruit/metro-rp2040': undefined,
  'adafruit/metro-rp2350': [34, 35, 36, 39],
  'adafruit/qt-py-rp2040': undefined,
  'arduino/nano-rp2040-connect': [14, 11, 8, 5],
  'cytron/maker-nano-rp2040': undefined,
  'cytron/maker-pi-rp2040': [10, 12, 11, 15],
  'cytron/maker-uno-rp2040': undefined,
  'cytron/motion-2350-pro': undefined,
  'dfrobot/beetle-rp2040': undefined,
  'pimoroni/plasma-2350': undefined,
  'pimoroni/tiny-2040': undefined,
  'pimoroni/tiny-2350': [26, 27, 28, 29],
  'seeed/xiao-rp2040': undefined,
  'seeed/xiao-rp2350': [10, 11, 12, 9],
  'sparkfun/pro-micro-rp2040': undefined,
  'sparkfun/pro-micro-rp2350': undefined,
  'sparkfun/thing-plus-rp2040': [14, 15, 12, 9],
};

/** Serial1 and so on of boards whose contacts RX and TX do not belong to the line that they usually do. An empty place is a line without contacts. */
const LINES: Record<string, readonly (Lines[number] | undefined)[]> = {
  'adafruit/feather-esp32-s2': [[38, 39], undefined],
  'adafruit/feather-esp32-s3': [[38, 39], [19, 20], undefined],
  'adafruit/feather-esp32-v2': [[7, 8], [4, 25]],
  'adafruit/huzzah32-feather': [[16, 17], [4, 25]],
  'adafruit/qt-py-esp32-s3': [[16, 5], [19, 20], undefined],
  'adafruit/qt-py-rp2040': [[29, 28], [5, 20]],
  'adafruit/itsybitsy-esp32': [[8, 20], [4, 25]],
  'adafruit/qt-py-esp32-pico': [[7, 32], [4, 25]],
  'adafruit/feather-esp32-s3-tft': [[2, 1], [19, 20], undefined],
  'adafruit/feather-esp32-s3-reverse-tft': [[38, 39], [19, 20], undefined],
};
/** Pins of Wire1, as data and clock. The boards with a chip of Raspberry Pi have it on 26 and 27 when nothing else stands here. */
const SECOND: Record<string, readonly [sda: number, scl: number]> = {
  'bbc/microbit-v2': [30, 31],
  'adafruit/circuit-playground-express': [28, 29],
  'adafruit/circuit-playground-bluefruit': [28, 26],
  'adafruit/feather-rp2040': [24, 25],
  'adafruit/itsybitsy-rp2040': [2, 3],
  'adafruit/kb2040': [2, 3],
  'adafruit/metro-rp2040': [2, 3],
  'adafruit/qt-py-esp32-s3': [41, 40],
  'adafruit/qt-py-rp2040': [22, 23],
  'arduino/nano-r4': [27, 26],
  'arduino/uno-r4-wifi': [27, 26],
  'dfrobot/beetle-rp2040': [2, 3],
  'pimoroni/pico-plus-2': [6, 7],
  'pimoroni/tiny-2040': [6, 7],
  'pjrc/teensy-4-1': [17, 16],
  'seeed/xiao-nrf52840-sense': [17, 16],
  'seeed/xiao-rp2350': [6, 7],
  'waveshare/rp2040-plus': [6, 7],
  'waveshare/rp2350-plus': [6, 7],
  'sparkfun/thing-plus-rp2040': [6, 7],
  'nice-keyboards/nice-nano-v2': [13, 14],
  'cytron/maker-pi-rp2040': [2, 3],
  'cytron/motion-2350-pro': [26, 27],
  'pimoroni/tiny-2350': [6, 7],
  'adafruit/qt-py-esp32-pico': [22, 19],
  'waveshare/rp2040-lcd-0-96': [6, 7],
};
/** Boards whose core gives Wire1 no pins. */
const ONE_WIRE = /^(arduino\/nano-rp2040-connect|seeed\/xiao-rp2040|sparkfun\/pro-micro-rp2(040|350)|pimoroni\/plasma-2350|adafruit\/(metro-rp2350|fruit-jam|macropad-rp2040|feather-rp2350|feather-rp2040-adalogger))$/;

/** The legs of a chip of ST in the order in which the core counts them. On boards that only show the names of the chip, a plain 13 is the fourteenth of these. */
const PILLS = 'A0-15 B0-10 B12-15 C13-15';
const ORDER: Record<string, string> = {
  'weact/black-pill-f401cc': PILLS,
  'weact/black-pill-f411ce': PILLS,
  'generic/blue-pill-f103c8': 'B9-3 A15 A12-8 B15-12 C13-15 A0-7 B0-1 B10-11 B2 A13-14',
  'generic/black-f407ve': 'E1-0 B9-5 B3 D7-0 C12-10 A15 A12-8 C9-6 D15-8 B15 E2-6 C13 C0-3 A0-7 C4-5 B0-1 A6-7 E7-15 B10-14 B4',
  'stmicroelectronics/stm32f4-discovery':
    'C0 C2 A0 A2 A4 A6 C4 B0 B2 E8 E10 E12 E14 B10 B12 B14 D8 D10 D12 D14 H0 C14 E6 E4 E2 E0 B8 B6 B4 D7 D5 D3 D1 C12 C10 A10 A8 C8 C6 C1 C3 A1 A3 A5 A7 C5 B1 E7 E9 E11 E13 E15 B11 B13 B15 D9 D11 D13 D15 H1 C15 C13 E5 E3 E1 B9 B7 B5 B3 D6 D4 D2 D0 C11 A15 A13 A9 C9 C7',
  'stmicroelectronics/stm32f3discovery':
    'C0 C2 F2 A0 A2 A4 A6 C4 B0 B2 E8 E10 E12 E14 B10 B12 B14 D8 D10 D12 D14 C7 F9 F0 C14 E6 E4 E2 E0 B8 B6 B4 D7 D5 D3 D1 C12 C10 A14 F6 A12 A10 A8 C8 C1 C3 A1 A3 F4 A5 A7 C5 B1 E7 E9 E11 E13 E15 B11 B13 B15 D9 D11 D13 D15 C6 F10 F1 C15 C13 E5 E3 E1 B9 B7 B5 B3 D6 D4 D2 D0 C11 A15 A13 A11 A9 C9',
  'weact/stm32g431cb-long': 'A0-15 B0-15 C4 C6 C10-11 C13-15 F0-1 G10',
  'generic/devebox-f407vg': 'A0-15 B0-15 C0-15 D0-15 E0-15 H0-1',
};
const inOrder = (list: string): string[] =>
  list.split(' ').flatMap((run) => {
    const [, port, from, to = from] = /^([A-H])(\d+)(?:-(\d+))?$/.exec(run)!;
    const [a, b] = [Number(from), Number(to)];
    return Array.from({ length: Math.abs(b - a) + 1 }, (_, i) => `P${port}${a + Math.sign(b - a) * i}`);
  });

/** Boards that the Arduino core knows with other pins than the ones that are wired to something. `Wire.begin()` without numbers takes these. */
const ROLES: Record<string, Record<string, number>> = {
  'pimoroni/pico-plus-2': { A0: 40, A1: 41, A2: 42, D26: 40, D27: 41, D28: 42, MISO: 32, MOSI: 35, SCK: 34, SS: 33 },
  'generic/esp32-c3-oled-042': { SDA: 8, SCL: 9, SS: 7, MOSI: 6, MISO: 5, SCK: 4 },
};

/** Contacts whose voltage is measured by a pin with another number. The big chip has its analog inputs on 40 to 47, and they reach these contacts through resistors. */
const APART: Record<string, Record<string, number>> = {
  'pimoroni/pico-plus-2': { GP26: 40, GP27: 41, GP28: 42 },
};

/** Contacts that two pins of the chip share. Programs measure with the second one. */
const TWICE: Record<string, Record<string, number>> = {
  'm5stack/stickc-plus2': { GPIO25: 36 },
};

/** Contacts that the core counts twice, for programs of a sister of the board. */
const AGAIN: Record<string, Record<string, number>> = {
  'adafruit/circuit-playground-bluefruit': { D12: 14 },
};

/** Pin of the colour light as the Arduino core has it, and the number of pins of the chip. RGB_BUILTIN is the sum. */
const RGB: Record<string, readonly [pin: number, count: number]> = {
  'adafruit/feather-esp32-c6': [9, 31],
  'adafruit/feather-esp32-s2': [33, 47],
  'adafruit/feather-esp32-v2': [0, 40],
  'adafruit/qt-py-esp32-c3': [2, 22],
  'adafruit/qt-py-esp32-s3': [39, 49],
  // The core has the pin of its own board there. The light of this one is on 2.
  'generic/esp32-c3-oled-042': [8, 22],
  'adafruit/feather-esp32-s3': [33, 49],
  'adafruit/metro-esp32-s3': [46, 49],
  'deneyap/deneyap-kart-1a': [13, 40],
  'deneyap/deneyap-kart-1a-v2': [48, 49],
  'deneyap/deneyap-kart-g': [10, 22],
  'deneyap/deneyap-mini-v2': [33, 47],
  'espressif/esp32-c3-devkitm-1': [8, 22],
  'espressif/esp32-c5-devkitc-1': [27, 29],
  'espressif/esp32-c6-devkitc-1': [8, 31],
  'espressif/esp32-s2-saola-1': [18, 47],
  // The core still has the pin of the first version of this board, on the newer one the light is on 38.
  'espressif/esp32-s3-devkitc-1': [48, 49],
  'freenove/esp32-s3-wroom-cam': [48, 49],
  'generic/esp32-c6-supermini': [8, 31],
  'generic/esp32-s3-supermini': [48, 49],
  'generic/yd-esp32-s3': [48, 49],
  'unexpected-maker/feathers3': [40, 49],
  'waveshare/esp32-s3-zero': [21, 49],
  'wemos/c3-mini': [7, 22],
  'wemos/s3-mini': [47, 49],
  'sparkfun/thing-plus-esp32-c6': [23, 31],
  'unexpected-maker/tinys3': [18, 49],
  'unexpected-maker/pros3': [18, 49],
  'adafruit/itsybitsy-esp32': [0, 40],
  'adafruit/qt-py-esp32-pico': [5, 40],
  'adafruit/feather-esp32-s3-tft': [33, 49],
  'adafruit/feather-esp32-s3-reverse-tft': [33, 49],
  'espressif/esp32-c3-devkitc-02': [8, 22],
  'espressif/esp32-s2-devkitm-1': [18, 47],
  'espressif/esp32-s3-devkitm-1': [48, 49],
  'espressif/esp32-h2-devkitm-1': [8, 28],
  'wemos/c3-pico': [7, 22],
  'wemos/s3': [38, 49],
  'wemos/s3-pro': [38, 49],
  'waveshare/esp32-c3-zero': [10, 22],
  'waveshare/esp32-c6-zero': [8, 31],
  'waveshare/esp32-c6-lcd-147': [8, 31],
  'waveshare/esp32-s3-lcd-147': [38, 49],
  'm5stack/atoms3-lite': [35, 49],
};

/** The names G0, G1 and so on, or D0, D1 and so on for a row of pins. */
const row = (letter: string, pins: readonly number[], from?: number): Record<string, string> => Object.fromEntries(pins.map((n, i) => [`${letter}${from === undefined ? n : from + i}`, String(n)]));

/** A0 and so on where the board only shows the names of the chip. */
const analog = (...pins: string[]): Record<string, string> => Object.fromEntries(pins.map((p, i) => [`A${i}`, p]));
const PILL = analog('PA0', 'PA1', 'PA2', 'PA3', 'PA4', 'PA5', 'PA6', 'PA7', 'PB0', 'PB1');
const NUCLEO = { LED_GREEN: 'LED_BUILTIN', USER_BTN: 'PC13' };
const HELTEC = { Vext: '36', LED: '35', RST_OLED: '21', SCL_OLED: '18', SDA_OLED: '17', RST_LoRa: '12', BUSY_LoRa: '13', DIO0: '14' };
const ATOMS3 = { ...row('G', [0, 1, 2, 3, 4, 5, 6, 7, 8, 36, 37, 38, 39, 40, 42]), TXD2: '1', RXD2: '2', ADC1: '7', ADC2: '8', TX: '43', RX: '44', SS: '15', MOSI: '21', SCK: '17' };
const SEEED_NRF = { LED_RED: '11', LED_GREEN: '13', LED_BLUE: '12' };

/** More names of pins and lights that the Arduino cores of these boards give to a program. */
const NAMES: Record<string, Record<string, string>> = {
  'generic/esp32-2432s028r': {
    ...{ SS: '5', MOSI: '23', MISO: '19', SCK: '18', CYD_SD_SS: '5', CYD_SD_MOSI: '23', CYD_SD_MISO: '19', CYD_SD_SCK: '18' },
    ...{ CYD_TFT_DC: '2', CYD_TFT_RS: '2', CYD_TFT_MISO: '12', CYD_TFT_MOSI: '13', CYD_TFT_SCK: '14', CYD_TFT_CS: '15', CYD_TFT_BL: '21', CYD_TFT_WIDTH: '320', CYD_TFT_HEIGHT: '240', CYD_SCREEN_WIDTH: '320', CYD_SCREEN_HEIGHT: '240' },
    ...{ CYD_TP_IRQ: '36', CYD_TP_MOSI: '32', CYD_TP_MISO: '39', CYD_TP_CLK: '25', CYD_TP_CS: '33', CYD_LED_RED: '4', CYD_LED_GREEN: '16', CYD_LED_BLUE: '17', CYD_AUDIO_OUT: '26', CYD_USER_BUTTON: '0', CYD_LDR: '34' },
  },
  'pjrc/teensy-4-1': { BUILTIN_SDCARD: '254' },
  'bbc/microbit-v2': { A0: '0', A1: '1', A2: '2', A3: '3', A4: '4', A5: '10', A6: '29', PIN_BUTTON_A: '5', PIN_BUTTON_B: '11' },
  'adafruit/feather-esp32-c6': { PIN_NEOPIXEL: '9', NEOPIXEL_I2C_POWER: '20', PIN_NEOPIXEL_I2C_POWER: '20', A6: '0' },
  'adafruit/feather-esp32-s2': { PIN_NEOPIXEL: '33', NEOPIXEL_NUM: '1', NEOPIXEL_POWER: '21', NEOPIXEL_POWER_ON: 'HIGH', I2C_POWER: '7', PIN_I2C_POWER: '7', SS: '42' },
  'adafruit/feather-esp32-v2': { PIN_NEOPIXEL: '0', NEOPIXEL_I2C_POWER: '2', BUTTON: '38', BATT_MONITOR: '35', BAT_VOLT_PIN: '35', A13: '35' },
  'adafruit/feather-m0-express': { PIN_NEOPIXEL: '8', NEOPIXEL_BUILTIN: '8', PIN_LED: '13', SS: '16' },
  'adafruit/feather-nrf52840-express': { PIN_NEOPIXEL: '8', NEOPIXEL_NUM: '1', PIN_NEOPIXEL_POWER: '34', LED_RED: '3', LED_BLUE: '4', LED_CONN: '4', PIN_BUTTON1: '7', PIN_VBAT: '20', A6: '20' },
  'adafruit/feather-rp2040': { PIN_NEOPIXEL: '16', D4: '6', D5: '7', D6: '8' },
  'adafruit/huzzah32-feather': { BATT_MONITOR: '35', BAT_VOLT_PIN: '35', A13: '35' },
  'adafruit/itsybitsy-rp2040': { PIN_NEOPIXEL: '17', NEOPIXEL_POWER: '16', D2: '12', D3: '5', D4: '4', D5: '14', D7: '6', D9: '7', D10: '8', D11: '9', D12: '10', D13: '11' },
  'adafruit/kb2040': { PIN_NEOPIXEL: '17', SDA: '12', SCL: '13' },
  'adafruit/metro-rp2040': { PIN_NEOPIXEL: '14', PIN_SD_CLK: '18', PIN_SD_CMD_MOSI: '19', PIN_SD_DAT0_MISO: '20', PIN_SD_DAT1: '21', PIN_SD_DAT2: '22', PIN_SD_DAT3_CS: '23', PIN_SD_DETECT: '15', SS: '23' },
  'adafruit/qt-py-esp32-c3': { BUTTON: '9', PIN_NEOPIXEL: '2', SS: '6', A4: '5' },
  'adafruit/qt-py-esp32-s3': { PIN_NEOPIXEL: '39', NEOPIXEL_NUM: '1', NEOPIXEL_POWER: '38', NEOPIXEL_POWER_ON: 'HIGH', SDA1: '41', SCL1: '40', SS: '42', A4: '7', A5: '6', A6: '5', A7: '16' },
  'adafruit/qt-py-rp2040': { PIN_NEOPIXEL: '12', NEOPIXEL_POWER: '11' },
  // A macro of TextAnimation.h, which only this board can use.
  'arduino/uno-r4-wifi': { 'TEXT_ANIMATION_DEFINE(NAME, MAX)': 'TextAnimation NAME(MAX);' },
  'dfrobot/firebeetle-2-esp32-e': { D8: '5' },
  'dfrobot/romeo-esp32-s3': { M1_EN: '12', M1_PH: '13', M2_EN: '14', M2_PH: '21', M3_EN: '9', M3_PH: '10', M4_EN: '47', M4_PH: '11' },
  'adafruit/feather-esp32-s3': { PIN_NEOPIXEL: '33', NEOPIXEL_POWER: '21', NEOPIXEL_NUM: '1' },
  'adafruit/metro-esp32-s3': { PIN_NEOPIXEL: '46', NEOPIXEL_NUM: '1', PIN_BUTTON1: '0', SS: '45' },
  'cytron/maker-nano-rp2040': { PIN_NEOPIXEL: '11', NUM_NEOPIXEL: '2', PIN_RGB: '11', PIN_BUZZER: '22', PIN_BUTTON: '20' },
  'cytron/maker-uno-rp2040': { PIN_NEOPIXEL: '25', NUM_NEOPIXEL: '2', PIN_RGB: '25', PIN_BUZZER: '8', PIN_BUTTON: '2' },
  'deneyap/deneyap-kart-1a': { GPKEY: '0', KEY_BUILTIN: '0', BUILTIN_KEY: '0', PWM0: '23', PWM1: '22', CAMSD: '33', CAMSC: '25', CAMPC: '5', CAMXC: '32', CAMH: '39', CAMV: '36', ...row('CAMD', [19, 22, 23, 21, 18, 26, 35, 34], 2), SDMI: '2', SDMO: '14', SDCS: '12', SDCK: '27' },
  'deneyap/deneyap-kart-1a-v2': { GPKEY: '0', KEY_BUILTIN: '0', BUILTIN_KEY: '0', A8: '9', BAT: '9', BAT_VOLT_PIN: '9', SDMI: '14', SDMO: '12', SDCS: '11', SDCK: '13', ...row('D', [0, 13, 12, 11, 14], 15), ...row('PWM', [15, 16, 17, 18, 38], 0) },
  'deneyap/deneyap-kart-g': { GPKEY: '9', KEY_BUILTIN: '9', BUILTIN_KEY: '9', BT: '9', ...row('PWM', [0, 1, 3], 0) },
  'deneyap/deneyap-mini-v2': { GPKEY: '0', KEY_BUILTIN: '0', BUILTIN_KEY: '0', D13: '0', D14: '33', PWM0: '42', PWM1: '41', DAC0: '17', DAC1: '18' },
  'generic/esp32-c6-supermini': { PIN_RGB_LED: '8', SDA1: '6', SCL1: '7', ...row('D', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 14, 18, 19, 15, 20, 12, 16, 17, 13, 21, 22, 23], 0) },
  'generic/black-f407ve': { ...analog('PC0', 'PC1', 'PC2', 'PC3', 'PA0', 'PA1', 'PA2', 'PA3', 'PA4', 'PA5', 'PC4', 'PC5', 'PB0', 'PB1', 'PA6', 'PA7'), LED_D2: 'PA6', LED_D3: 'PA7', LED_GREEN: 'PA6', BTN_K_UP: 'PA0', BTN_K0: 'PE4', BTN_K1: 'PE3', USER_BTN: 'PE4' },
  'generic/blue-pill-f103c8': PILL,
  'generic/maple-mini': { ...row('A', [3, 4, 5, 6, 7, 8, 9, 10, 11], 0), LED_GREEN: '33' },
  'generic/nodemcu-32s': { KEY_BUILTIN: '0' },
  'generic/yd-rp2040': { PIN_NEOPIXEL: '23', PIN_USRKEY: '24' },
  'm5stack/atom-lite': { DAC1: '25', DAC2: '26', ...row('G', [0, 9, 10, 12, 19, 21, 22, 23, 25, 26, 27, 32, 33, 36, 37, 39]) },
  'm5stack/core-basic': { DAC1: '25', DAC2: '26', TXD2: '17', RXD2: '16', ADC1: '35', ADC2: '36', ...row('G', [0, 1, 2, 3, 5, 12, 13, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 34, 35, 36]) },
  'm5stack/stamp-s3': { TXD2: '1', RXD2: '2', ...row('G', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 39, 40, 41, 42, 43, 44, 46]) },
  'unexpected-maker/feathers3': { RGB_DATA: '40', RGB_PWR: '39', LDO2: '39', LED: '13', SDO: '35', SDI: '37' },
  'waveshare/esp32-s3-zero': { WS_RGB: '21', ...row('D', [7, 6, 5, 4, 3, 2, 1, 44, 43, 40, 39, 38], 0) },
  'waveshare/rp2040-zero': { PIN_NEOPIXEL: '16' },
  'seeed/xiao-rp2040': { PIN_NEOPIXEL: '12', NEOPIXEL_POWER: '11' },
  'seeed/xiao-rp2350': { PIN_NEOPIXEL: '22', NEOPIXEL_POWER: '23' },
  // A1 to A4 are contacts on the back of this board.
  'seeed/xiao-esp32c5': { ...row('A', [2, 3, 4, 5], 1), BAT_VOLT_PIN: '6', BAT_VOLT_PIN_EN: '26' },
  'seeed/xiao-nrf52840': SEEED_NRF,
  'seeed/xiao-nrf52840-sense': { ...SEEED_NRF, VBAT_ENABLE: '14', PIN_VBAT: '32', PIN_WIRE1_SDA: '17', PIN_WIRE1_SCL: '16', PIN_LSM6DS3TR_C_POWER: '15', PIN_LSM6DS3TR_C_INT1: '18', PIN_PDM_PWR: '19', PIN_PDM_CLK: '20', PIN_PDM_DIN: '21', PIN_CHARGING_CURRENT: '22', PIN_NFC1: '30', PIN_NFC2: '31' },
  'seeed/xiao-ra4m1': { RGB_BUILTIN: '20', PIN_RGB_EN: '21', DAC: 'A0', BAT_DET_PIN: '22', BAT_READ_EN: '23' },
  'sparkfun/pro-micro-rp2040': { PIN_NEOPIXEL: '25', NUM_NEOPIXEL: '1', SDA: '16', SCL: '17' },
  // This core numbers the words GPIO0 to GPIO6 in an order of its own.
  'sparkfun/thing-plus-esp32-s3': { LED_PIN: '46', LED: '46', STAT_LED: '0', BTN: '0', Q_EN: '45', FREEBIE: '42', SDIO_DET: '48', SDIO0: '39', SDIO1: '40', SDIO2: '47', SDIO3: '33', SDIO_CLK: '38', SDIO_CMD: '34', ...row('GPIO', [21, 7, 6, 5, 4, 2, 1], 0) },
  'stmicroelectronics/nucleo-c031c6': NUCLEO,
  'stmicroelectronics/nucleo-f103rb': NUCLEO,
  'stmicroelectronics/nucleo-f401re': NUCLEO,
  'stmicroelectronics/nucleo-f411re': NUCLEO,
  'stmicroelectronics/nucleo-f446re': NUCLEO,
  'stmicroelectronics/nucleo-f767zi': { ...NUCLEO, LED_BLUE: 'PB7', LED_RED: 'PB14', A15: '61', A16: '62', A17: '63' },
  'stmicroelectronics/nucleo-g431rb': NUCLEO,
  'stmicroelectronics/nucleo-g474re': NUCLEO,
  'stmicroelectronics/nucleo-l432kc': { LED_GREEN: 'LED_BUILTIN' },
  'stmicroelectronics/nucleo-l476rg': NUCLEO,
  'stmicroelectronics/stm32f4-discovery': { ...analog('PC2', 'PC4', 'PB0', 'PC1', 'PC3', 'PA1', 'PC5', 'PB1', 'PA2', 'PA3', 'PA4', 'PA5', 'PA6', 'PA7', 'PC0', 'PA0'), LED_GREEN: 'PD12', LED_BLUE: 'PD15', LED_RED: 'PD14', LED_ORANGE: 'PD13', USER_BTN: 'PA0' },
  'waveshare/rp2350-zero': { PIN_NEOPIXEL: '16' },
  'weact/black-pill-f401cc': { ...PILL, LED_GREEN: 'PC13', USER_BTN: 'PA0' },
  'weact/black-pill-f411ce': { ...PILL, LED_GREEN: 'PC13', USER_BTN: 'PA0' },
  'sparkfun/redboard-turbo': { PIN_LED_13: '13', PIN_LED_RXL: '25', PIN_LED_TXL: '26', RGB_LED: '44', DAC0: 'A0', SS: '16' },
  'sparkfun/esp32-thing': { KEY_BUILTIN: '0', DAC1: '25', DAC2: '26', SS: '2', ...row('A', [4, 0, 2, 15, 13, 12, 14, 27, 25, 26], 10) },
  'sparkfun/thing-plus-rp2040': { PIN_NEOPIXEL: '8', NUM_NEOPIXEL: '1' },
  'sparkfun/thing-plus-esp32-c6': { PIN_RGB_LED: '23' },
  'sparkfun/pro-micro-rp2350': { PIN_NEOPIXEL: '25', NUM_NEOPIXEL: '1', SDA: '16', SCL: '17' },
  'unexpected-maker/tinys3': { RGB_DATA: '18', RGB_PWR: '17', VBAT_SENSE: '10', BAT_VOLT_PIN: '10', VBUS_SENSE: '33', SDO: '35', SDI: '37' },
  'unexpected-maker/pros3': { RGB_DATA: '18', RGB_PWR: '17', LDO2: '17', VBAT_SENSE: '10', BAT_VOLT_PIN: '10', VBUS_SENSE: '33', SDO: '35', SDI: '37' },
  'olimex/esp32-evb': { KEY_BUILTIN: '34', TX1: '4', RX1: '36', TX2: '17', RX2: '16' },
  'olimex/esp32-poe': { KEY_BUILTIN: '34', TX1: '4', RX1: '36', TX2: '33', RX2: '35' },
  'nice-keyboards/nice-nano-v2': { EXT_VCC: '21', PIN_EXT_VCC: '21', LED_BLUE: '22', PIN_NFC1: '10', PIN_NFC2: '11', SS: '5' },
  'cytron/maker-pi-rp2040': { PIN_NEOPIXEL: '18', NUM_NEOPIXEL: '2', PIN_RGB: '18', PIN_BUZZER: '22', PIN_M1A: '8', PIN_M1B: '9', PIN_M2A: '10', PIN_M2B: '11', PIN_VBATT: '29', PIN_VOLTAGE_MONITOR: '29' },
  'cytron/motion-2350-pro': { PIN_NEOPIXEL: '23', NUM_NEOPIXEL: '2', PIN_RGB: '23', PIN_USB_HOST_DP: '24', PIN_USB_HOST_DM: '25', PIN_BUZZER: '22', PIN_M1A: '8', PIN_M1B: '9', PIN_M2A: '10', PIN_M2B: '11', PIN_M3A: '12', PIN_M3B: '13', PIN_M4A: '14', PIN_M4B: '15', PIN_VOLTAGE_MONITOR: '29' },
  'pimoroni/plasma-2350': { PIN_LED_R: '16', PIN_LED_G: '17', PIN_LED_B: '18', PIN_NEOPIXEL: '15', I2C_SDA: '20', I2C_SCL: '21' },
  'adafruit/fruit-jam': { PIN_NEOPIXEL: '32', NUM_NEOPIXEL: '5', PIN_BUTTON1: '0', PIN_BUTTON2: '4', PIN_BUTTON3: '5', PIN_5V_EN: '11', PIN_SD_DETECT: '33', PIN_SD_DAT3_CS: '39', MISO: '36', MOSI: '35', SCK: '34', SS: '39' },
  'adafruit/metro-rp2350': { PIN_NEOPIXEL: '25', NUM_NEOPIXEL: '1', PIN_BUTTON: '24', PIN_USB_HOST_DP: '32', PIN_USB_HOST_DM: '33', PIN_5V_EN: '29', PIN_SD_CLK: '34', PIN_SD_CMD_MOSI: '35', PIN_SD_DAT0_MISO: '36', PIN_SD_DAT3_CS: '39', PIN_SD_DETECT: '40' },
  'adafruit/macropad-rp2040': { OLED_CS: '22', OLED_RST: '23', OLED_DC: '24', PIN_SWITCH: '0', PIN_SPEAKER_ENABLE: '14', PIN_SPEAKER: '16', PIN_ROTB: '17', PIN_ROTA: '18', PIN_NEOPIXEL: '19', NUM_NEOPIXEL: '12' },
  'adafruit/feather-rp2350': { PIN_NEOPIXEL: '21', NUM_NEOPIXEL: '1', SS: '21' },
  'adafruit/feather-rp2040-adalogger': { PIN_NEOPIXEL: '17', PIN_BUTTON: '7', PIN_SD_CLK: '18', PIN_SD_CMD_MOSI: '19', PIN_SD_DAT0_MISO: '20', PIN_SD_DAT3_CS: '23', PIN_CARD_DETECT: '16', SS: '13' },
  'adafruit/circuit-playground-express': { CPLAY_BUZZER: '12', PIN_NEOPIXEL: '8', NEOPIXEL_NUM: '10', PIN_BUTTON1: '4', PIN_BUTTON2: '5', D4: '4', D5: '5', D7: '7', D8: '8', D11: '25', D12: '26', D13: '13', A8: '22', A9: '23', DAC0: 'A0' },
  'adafruit/circuit-playground-bluefruit': { CPLAY_BUZZER: '14', PIN_NEOPIXEL: '8', NEOPIXEL_NUM: '10', LED_RED: '13', LED_BLUE: '13', PIN_BUTTON1: '4', PIN_BUTTON2: '5', A0: '14', A8: '22', A9: '23', PIN_PDM_DIN: '24', PIN_PDM_CLK: '25' },
  'adafruit/trinket-m0': { PIN_DOTSTAR_DATA: '7', PIN_DOTSTAR_CLK: '8', SS: '5' },
  'adafruit/qt-py-m0': { PIN_NEOPIXEL: '11', SS: '0', ...row('A', [6, 7, 8, 9, 10]) },
  'adafruit/gemma-m0': { PIN_DOTSTAR_DATA: '3', PIN_DOTSTAR_CLK: '4' },
  'adafruit/metro-m0-express': { PIN_NEOPIXEL: '40', NEOPIXEL_BUILTIN: '40', SS: '16' },
  'adafruit/itsybitsy-m0-express': { PIN_DOTSTAR_DATA: '41', PIN_DOTSTAR_CLK: '40', SS: '16' },
  'arduino/mkr-zero': { ADC_BATTERY: '33', SDCARD_SS_PIN: '28', SS: '4' },
  'arduino/zero': { ATN: '38', PIN_LED_RXL: '25', PIN_LED_TXL: '26', SS: '16' },
  'adafruit/itsybitsy-esp32': { PIN_NEOPIXEL: '0', NEOPIXEL_POWER: '2', BUTTON: '35', SS: '32' },
  'adafruit/qt-py-esp32-pico': { PIN_NEOPIXEL: '5', NEOPIXEL_POWER: '8', BUTTON: '0', SDA1: '22', SCL1: '19', SS: '27', ...row('A', [4, 33, 32, 7, 14, 12, 13], 4) },
  'adafruit/feather-esp32-s3-tft': { PIN_NEOPIXEL: '33', NEOPIXEL_NUM: '1', NEOPIXEL_POWER: '34', NEOPIXEL_POWER_ON: 'HIGH', TFT_I2C_POWER: '21', TFT_CS: '7', TFT_RST: '40', TFT_DC: '39', TFT_BACKLITE: '45', SS: '7' },
  'adafruit/feather-esp32-s3-reverse-tft': { PIN_NEOPIXEL: '33', NEOPIXEL_NUM: '1', NEOPIXEL_POWER: '21', NEOPIXEL_POWER_ON: 'HIGH', TFT_I2C_POWER: '7', TFT_CS: '42', TFT_RST: '41', TFT_DC: '40', TFT_BACKLITE: '45', SS: '42' },
  'wemos/d32': { _VBAT: '35', BAT_VOLT_PIN: '35' },
  'wemos/d32-pro': { _VBAT: '35', BAT_VOLT_PIN: '35', TF_CS: '4', TS_CS: '12', TFT_CS: '14', TFT_LED: '32', TFT_RST: '33', TFT_DC: '27' },
  'wemos/c3-pico': { VBAT: '3', BAT_VOLT_PIN: '3' },
  'wemos/s2-pico': { SDA: '8', SCL: '9', S2_PICO_OLED_RESET: '18', ...row('A', [8, 9, 10], 7), ...row('A', [18, 19, 20], 17) },
  'wemos/s3-pro': { SS: '0', TF_CS: '46', TS_CS: '45', TFT_CS: '48', TFT_DC: '47', TFT_RST: '21', TFT_LED: '14', A13: '14' },
  'waveshare/esp32-c3-zero': { ...row('D', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 20, 21], 0) },
  'waveshare/esp32-c6-zero': { A6: '6', SDA1: '6', SCL1: '7', ...row('D', [0, 1, 2, 3, 4, 5, 22, 21, 20, 19, 18, 15, 14, 8, 6, 7, 16, 17, 9, 23, 12, 13], 0) },
  'waveshare/esp32-c6-lcd-147': { SCL: '22', SCK: '21', SDA1: '6', SCL1: '7', A6: '6' },
  'waveshare/esp32-s3-lcd-147': row('A', [14, 15, 16, 17, 18], 13),
  'heltec/wifi-lora-32-v3': { ...HELTEC, SS: '8', MOSI: '10', MISO: '11', SCK: '9', A16: '17', A17: '18', DISPLAY_WIDTH: '128', DISPLAY_HEIGHT: '64', ...row('A', [8, 9, 10, 11, 12, 13, 14], 7) },
  'heltec/wireless-stick-lite-v3': { ...HELTEC, ...row('T', [1, 2, 3, 4, 5, 6, 7], 0) },
  'm5stack/atoms3': { ...ATOMS3, PIN_RGB_LED: '35' },
  'm5stack/atoms3-lite': ATOMS3,
  'm5stack/stickc-plus2': { ...row('G', [0, 9, 10, 26, 32, 33, 36, 37, 39]), DAC1: '25', DAC2: '26', ADC1: '35', ADC2: '36', TX: '1', RX: '3', SS: '5', MOSI: '15', MISO: '36', SCK: '13' },
  'stmicroelectronics/nucleo-f030r8': NUCLEO,
  'stmicroelectronics/nucleo-f072rb': NUCLEO,
  'stmicroelectronics/nucleo-f091rc': NUCLEO,
  'stmicroelectronics/nucleo-f303re': NUCLEO,
  'stmicroelectronics/nucleo-f334r8': NUCLEO,
  'stmicroelectronics/nucleo-l073rz': NUCLEO,
  'stmicroelectronics/nucleo-l152re': NUCLEO,
  'stmicroelectronics/nucleo-g071rb': NUCLEO,
  'stmicroelectronics/nucleo-g0b1re': NUCLEO,
  'stmicroelectronics/nucleo-f303k8': { LED_GREEN: 'LED_BUILTIN' },
  'stmicroelectronics/nucleo-l031k6': { LED_GREEN: 'LED_BUILTIN' },
  'stmicroelectronics/nucleo-f429zi': { ...NUCLEO, LED_BLUE: 'PB7', LED_RED: 'PB14', A15: '61', A16: '62', A17: '63' },
  'stmicroelectronics/stm32f3discovery': { ...analog('PC0', 'PC2', 'PF2', 'PC4', 'PB0', 'PB2', 'PB12', 'PB14', 'PD8', 'PD10', 'PD12', 'PD14', 'PC1', 'PC3', 'PF4', 'PC5', 'PB1', 'PE7', 'PB13', 'PB15', 'PD9', 'PD11', 'PD13', 'PA0', 'PA1', 'PA2', 'PA3', 'PA4', 'PA5', 'PA6', 'PA7', 'PE8', 'PE9', 'PE10', 'PE11', 'PE12', 'PE13', 'PE14', 'PE15'), LED_BLUE: 'PE8', LED_RED: 'PE9', LED_ORANGE: 'PE10', LED_GREEN: 'PE11', LED_BLUE2: 'PE12', LED_RED2: 'PE13', LED_ORANGE2: 'PE14', LED_GREEN2: 'PE15', USER_BTN: 'PA0' },
  'weact/stm32g431cb-long': analog('PA0', 'PA1', 'PA2', 'PA3', 'PA4', 'PA5', 'PA6', 'PA7', 'PB0', 'PB1', 'PB2', 'PB11', 'PB12', 'PB14', 'PB15', 'PC4'),
  'generic/devebox-f407vg': analog('PA0', 'PA1', 'PA2', 'PA3', 'PA4', 'PA5', 'PA6', 'PA7', 'PB0', 'PB1', 'PC0', 'PC1', 'PC2', 'PC3', 'PC4', 'PC5'),
  'waveshare/rp2040-one': { PIN_NEOPIXEL: '16' },
  'waveshare/rp2350-one': { PIN_NEOPIXEL: '16' },
  'waveshare/rp2040-lcd-0-96': { PIN_LCD_DC: '8', PIN_LCD_CS: '9', PIN_LCD_SCLK: '10', PIN_LCD_MOSI: '11', PIN_LCD_RST: '12', PIN_LCD_BL: '25' },
};

/** Boards whose Arduino core knows the names D0, D1 and so on. */
const NAMED = /^(seeed|generic\/maple-mini|wemos\/d1-(mini|r32)|generic\/esp32-2432s028r|nodemcu|deneyap|dfrobot\/(?!dfrduino|romeo-ble|bluno|beetle-rp)|stmicroelectronics|arduino\/nano-esp32|nice-keyboards)/;

/** The boards by the names that programs ask for, one or more: `#if defined(ARDUINO_AVR_UNO)`. */
const BOARDS: Record<string, string> = {
  'arduino/uno-r3': 'ARDUINO_AVR_UNO',
  'arduino/nano': 'ARDUINO_AVR_NANO',
  'arduino/mega-2560-rev3': 'ARDUINO_AVR_MEGA2560',
  'arduino/leonardo': 'ARDUINO_AVR_LEONARDO',
  'arduino/micro': 'ARDUINO_AVR_MICRO',
  'arduino/nano-r4': 'ARDUINO_NANO_R4',
  'arduino/uno-r4-wifi': 'ARDUINO_UNOR4_WIFI',
  'arduino/uno-r4-minima': 'ARDUINO_UNOR4_MINIMA',
  'arduino/nano-33-iot': 'ARDUINO_SAMD_NANO_33_IOT',
  'arduino/nano-rp2040-connect': 'ARDUINO_NANO_RP2040_CONNECT',
  'arduino/nano-33-ble-sense-rev2': 'ARDUINO_ARDUINO_NANO33BLE',
  'arduino/mkr-wifi-1010': 'ARDUINO_SAMD_MKRWIFI1010',
  'waveshare/rp2040-zero': 'ARDUINO_WAVESHARE_RP2040_ZERO',
  'cytron/maker-nano-rp2040': 'ARDUINO_CYTRON_MAKER_NANO_RP2040',
  'cytron/maker-uno-rp2040': 'ARDUINO_CYTRON_MAKER_UNO_RP2040',
  'waveshare/rp2040-plus': 'ARDUINO_WAVESHARE_RP2040_PLUS',
  'waveshare/rp2350-plus': 'ARDUINO_WAVESHARE_RP2350_PLUS',
  'waveshare/rp2350-zero': 'ARDUINO_WAVESHARE_RP2350_ZERO',
  'pimoroni/tiny-2040': 'ARDUINO_PIMORONI_TINY2040',
  'pimoroni/pico-plus-2': 'ARDUINO_PIMORONI_PICO_PLUS_2',
  // Without a board of its own in the core. It is programmed as this one.
  'pimoroni/pico-lipo': 'ARDUINO_RASPBERRY_PI_PICO',
  'generic/yd-rp2040': 'ARDUINO_YD_RP2040',
  'generic/esp32-c3-oled-042': 'ARDUINO_ESP32C3_DEV',
  'm5stack/core-basic': 'ARDUINO_M5STACK_CORE',
  'dfrobot/romeo-ble': 'ARDUINO_AVR_UNO',
  'dfrobot/bluno-beetle': 'ARDUINO_AVR_UNO',
  'dfrobot/dfrduino-uno-r3': 'ARDUINO_AVR_UNO',
  'dfrobot/dfrduino-mega2560': 'ARDUINO_AVR_MEGA2560',
  'seeed/xiao-ra4m1': 'ARDUINO_XIAO_RA4M1',
  'adafruit/feather-esp32-v2': 'ARDUINO_ADAFRUIT_FEATHER_ESP32_V2',
  'adafruit/huzzah32-feather': 'ARDUINO_FEATHER_ESP32',
  'adafruit/feather-esp32-s2': 'ARDUINO_ADAFRUIT_FEATHER_ESP32S2',
  'adafruit/feather-esp32-c6': 'ARDUINO_ADAFRUIT_FEATHER_ESP32C6',
  'adafruit/qt-py-esp32-c3': 'ARDUINO_ADAFRUIT_QTPY_ESP32C3',
  'adafruit/qt-py-esp32-s3': 'ARDUINO_ADAFRUIT_QTPY_ESP32S3_NOPSRAM',
  'adafruit/feather-rp2040': 'ARDUINO_ADAFRUIT_FEATHER_RP2040',
  'adafruit/qt-py-rp2040': 'ARDUINO_ADAFRUIT_QTPY_RP2040',
  'adafruit/itsybitsy-rp2040': 'ARDUINO_ADAFRUIT_ITSYBITSY_RP2040',
  'adafruit/kb2040': 'ARDUINO_ADAFRUIT_KB2040_RP2040',
  'adafruit/metro-rp2040': 'ARDUINO_ADAFRUIT_METRO_RP2040',
  'adafruit/feather-m0-express': 'ARDUINO_SAMD_FEATHER_M0_EXPRESS',
  'adafruit/feather-nrf52840-express': 'ARDUINO_NRF52840_FEATHER',
  'sparkfun/thing-plus-esp32-s3': 'ARDUINO_SPARKFUN_ESP32S3_THING_PLUS',
  'sparkfun/pro-micro-rp2040': 'ARDUINO_SPARKFUN_PROMICRO_RP2040',
  'sparkfun/redboard': 'ARDUINO_AVR_UNO',
  'sparkfun/redboard-plus': 'ARDUINO_AVR_UNO',
  'sparkfun/redboard-turbo': 'ARDUINO_SAMD_ZERO',
  'sparkfun/esp32-thing': 'ARDUINO_ESP32_THING',
  'sparkfun/thing-plus-rp2040': 'ARDUINO_SPARKFUN_THINGPLUS_RP2040',
  'sparkfun/thing-plus-esp32-c6': 'ARDUINO_ESP32C6_THING_PLUS',
  'sparkfun/pro-micro-rp2350': 'ARDUINO_SPARKFUN_PROMICRO_RP2350',
  'sparkfun/pro-mini-5v': 'ARDUINO_AVR_PRO',
  'sparkfun/pro-mini-3v3': 'ARDUINO_AVR_PRO',
  'unexpected-maker/tinys3': 'ARDUINO_TINYS3',
  'unexpected-maker/pros3': 'ARDUINO_PROS3',
  'olimex/esp32-evb': 'ARDUINO_ESP32_EVB',
  'olimex/esp32-poe': 'ARDUINO_ESP32_POE',
  'wiznet/w5500-evb-pico': 'ARDUINO_WIZNET_5500_EVB_PICO',
  'nice-keyboards/nice-nano-v2': 'ARDUINO_nice_nano_v2',
  'cytron/maker-pi-rp2040': 'ARDUINO_CYTRON_MAKER_PI_RP2040',
  'cytron/motion-2350-pro': 'ARDUINO_CYTRON_MOTION_2350_PRO',
  'pimoroni/tiny-2350': 'ARDUINO_PIMORONI_TINY2350',
  'pimoroni/plasma-2350': 'ARDUINO_PIMORONI_PLASMA2350',
  'adafruit/fruit-jam': 'ARDUINO_ADAFRUIT_FRUITJAM_RP2350',
  'adafruit/metro-rp2350': 'ARDUINO_ADAFRUIT_METRO_RP2350',
  'adafruit/macropad-rp2040': 'ARDUINO_ADAFRUIT_MACROPAD_RP2040',
  'adafruit/feather-rp2350': 'ARDUINO_ADAFRUIT_FEATHER_RP2350_HSTX',
  'adafruit/feather-rp2040-adalogger': 'ARDUINO_ADAFRUIT_FEATHER_RP2040_ADALOGGER',
  'adafruit/circuit-playground-bluefruit': 'ARDUINO_NRF52840_CIRCUITPLAY',
  'adafruit/qt-py-m0': 'ARDUINO_QTPY_M0',
  'adafruit/gemma-m0': 'ARDUINO_GEMMA_M0',
  'adafruit/itsybitsy-m0-express': 'ARDUINO_ITSYBITSY_M0',
  'arduino/mkr-zero': 'ARDUINO_SAMD_MKRZERO',
  'arduino/zero': 'ARDUINO_SAMD_ZERO',
  'arduino/uno-mini-le': 'ARDUINO_AVR_UNO',
  'adafruit/metro-mini-328-v2': 'ARDUINO_AVR_UNO',
  'adafruit/itsybitsy-32u4-5v': 'ARDUINO_AVR_ITSYBITSY32U4_5V',
  'adafruit/feather-32u4-basic-proto': 'ARDUINO_AVR_FEATHER32U4',
  'adafruit/itsybitsy-esp32': 'ARDUINO_ADAFRUIT_ITSYBITSY_ESP32',
  'adafruit/qt-py-esp32-pico': 'ARDUINO_ADAFRUIT_QTPY_ESP32_PICO',
  'adafruit/feather-esp32-s3-tft': 'ARDUINO_ADAFRUIT_FEATHER_ESP32S3_TFT',
  'adafruit/feather-esp32-s3-reverse-tft': 'ARDUINO_ADAFRUIT_FEATHER_ESP32S3_REVTFT',
  'bbc/microbit-v2': 'ARDUINO_BBC_MICROBIT_V2 ARDUINO_ARCH_NRF5 NRF52833_XXAA',
  'wemos/d32': 'ARDUINO_LOLIN_D32',
  'wemos/d32-pro': 'ARDUINO_LOLIN_D32_PRO',
  'wemos/c3-pico': 'ARDUINO_LOLIN_C3_PICO',
  'wemos/s2-pico': 'ARDUINO_LOLIN_S2_PICO',
  'wemos/s3': 'ARDUINO_LOLIN_S3',
  'wemos/s3-pro': 'ARDUINO_LOLIN_S3_PRO',
  'waveshare/esp32-c3-zero': 'ARDUINO_WAVESHARE_ESP32_C3_ZERO',
  'waveshare/esp32-c6-zero': 'ARDUINO_WAVESHARE_ESP32_C6_ZERO',
  'waveshare/esp32-s3-lcd-147': 'ARDUINO_WAVESHARE_ESP32_S3_LCD_147',
  'waveshare/esp32-c6-lcd-147': 'ARDUINO_ESP32C6_DEV',
  'm5stack/atoms3': 'ARDUINO_M5STACK_ATOMS3',
  'm5stack/atoms3-lite': 'ARDUINO_M5STACK_ATOMS3',
  'm5stack/stickc-plus2': 'ARDUINO_M5STACK_STICKC_PLUS2',
  'waveshare/rp2040-one': 'ARDUINO_WAVESHARE_RP2040_ONE',
  'waveshare/rp2350-one': 'ARDUINO_WAVESHARE_RP2350_ZERO',
  'waveshare/rp2040-lcd-0-96': 'ARDUINO_WAVESHARE_RP2040_LCD_0_96',
  'adafruit/circuit-playground-express': 'ARDUINO_SAMD_CIRCUITPLAYGROUND_EXPRESS ADAFRUIT_CIRCUITPLAYGROUND_M0 ARDUINO_SAMD_ZERO',
  'adafruit/trinket-m0': 'ARDUINO_TRINKET_M0 ADAFRUIT_TRINKET_M0',
  'adafruit/metro-m0-express': 'ARDUINO_SAMD_ZERO ADAFRUIT_METRO_M0_EXPRESS',
  'heltec/wifi-lora-32-v3': 'ARDUINO_HELTEC_WIFI_LORA_32_V3 WIFI_LORA_32_V3',
  'heltec/wireless-stick-lite-v3': 'ARDUINO_HELTEC_WIRELESS_STICK_LITE_V3 WIRELESS_STICK_LITE_V3',
};

const familyOf = (chip: string): Chip['family'] | undefined => {
  if (/^AT(mega|tiny)/.test(chip)) return 'avr';
  if (/ESP8266/.test(chip)) return 'esp8266';
  if (/RA4M1/.test(chip)) return 'other';
  if (/^ESP/.test(chip)) return 'esp32';
  if (/^RP2\d{3}/.test(chip)) return 'rp2040';
  // The Raspberry Pi with Linux runs no sketches, only programs in Python.
  if (runsLinux({ kind: 'board', chip })) return 'linux';
  return /^(nRF|(AT)?SAMD|STM32|IMXRT)/.test(chip) ? 'other' : undefined;
};

/** ESP32-S3-WROOM-1 is an esp32-s3, ESP-WROOM-32 and ESP32-S are plain ones. */
const modelOf = (chip: string): string => /^ESP32-(?:S[23]|C[356]|H2|P4)/.exec(chip)?.[0].toLowerCase() ?? (/^ESP(32|-WROOM-32)/.test(chip) ? 'esp32' : chip.toLowerCase());

/** What to say about names that this board does not have, although many others do. */
function hintsFor(family: Chip['family'], alone: SerialPins | undefined, item: Item, ids: ReadonlyMap<number, readonly string[]>): Record<string, Text> {
  const hints: Record<string, Text> = coreOf(modelOf(item.chip!)).length ? { ...ELSEWHERE } : strangers();
  if (family === 'rp2040') Object.assign(hints, PICO_HINTS);
  if (family === 'esp32') Object.assign(hints, RMT_HINTS);
  if (item.id === SCHOOL) hints['LED_BUILTIN'] = { tr: 'Bu kartta LED_BUILTIN 13 numaralı pindir ve orada ışık yoktur. Ekranın ilk ışığı için 21 numaralı pini HIGH, 4 numaralı pini LOW yap.', en: 'On this board LED_BUILTIN is pin 13, and there is no light on it. For the first light of the display set pin 21 to HIGH and pin 4 to LOW.' };
  if (!('INPUT_PULLDOWN' in WAYS[family])) hints['INPUT_PULLDOWN'] = { tr: 'Bu kartın çipinde aşağı çeken direnç yok. Düğmeyi GND\'ye bağla ve INPUT_PULLUP yaz; ya da INPUT yaz ve pinle GND arasına 10 kΩ direnç koy.', en: 'The chip of this board has no resistor to ground. Wire the button to GND and write INPUT_PULLUP, or write INPUT and put a resistor of 10 kΩ between the pin and GND.' };
  if (alone) {
    const [rx, tx] = [alone.rx, alone.tx].map((n) => item.pins.find((p) => p.id === ids.get(n)?.[0])?.id);
    const line = `HardwareSerial Serial1(${rx}, ${tx});`;
    hints['Serial1'] = { tr: `Bu kartta Serial1 hazır gelmez. Programın en üstüne ${line} yaz.`, en: `This board does not come with Serial1. Write ${line} at the top of the program.` };
  }
  return hints;
}

/** Whether programs run on a board. */
export const runsSketches = (item: Pick<Item, 'kind' | 'chip'>): boolean => item.kind === 'board' && !!item.chip && !!familyOf(item.chip);
export { languageOf, runsLinux } from '@coff/project';

/** Serial1, Serial2 and so on where the chip has them. `zero`: the line that a program reaches as Serial0. */
export const serials = (uarts: Chip['uarts'], zero: number): Library => ({ objects: Object.fromEntries(uarts.flatMap((_, i) => (i ? [[`Serial${i === zero ? 0 : i}`, ['HardwareSerial', () => new SerialLine(i)]]] : []))) });

/** The number of A0 where it is not the usual one. The boards of ST start again at 192. */
const TOP: Record<string, number> = { 'arduino/mega-2560-rev3': 54, 'dfrobot/dfrduino-mega2560': 54, 'arduino/mkr-wifi-1010': 15, 'arduino/mkr-zero': 15, 'arduino/nano-esp32': 17 };

const boards = new WeakMap<Item, { board: Board | undefined }>();
/** The same for boards on which MicroPython counts in another way. */
const chips = new WeakMap<Item, { board: Board | undefined }>();

/** The names that the ESP32 has for the pins that feel a finger and for those with a real voltage. */
const TOUCH: Record<string, readonly (readonly [string, number])[]> = {
  esp32: [...[4, 0, 2, 15, 13, 12, 14, 27, 33, 32].map((n, i) => [`T${i}`, n] as const), ['DAC1', 25], ['DAC2', 26]],
  'esp32-s2': [...Array.from({ length: 14 }, (_, i) => [`T${i + 1}`, i + 1] as const), ['DAC1', 17], ['DAC2', 18]],
  'esp32-s3': Array.from({ length: 14 }, (_, i) => [`T${i + 1}`, i + 1] as const),
};

/** Boards whose core switches the power of the colour light, and of the display, on before setup. In MicroPython the program does it. */
const WAKES: Record<string, readonly number[]> = {
  'adafruit/feather-esp32-s3-reverse-tft': [21, 7],
  'adafruit/feather-esp32-s3-tft': [34, 21],
  'adafruit/itsybitsy-esp32': [2],
  'adafruit/qt-py-esp32-pico': [8],
  'adafruit/qt-py-m0': [12],
};

/** Boards whose Arduino core counts the pins by what is printed next to them. MicroPython counts every pin by the number of the chip. */
const PRINTED = /^arduino\/nano-(esp32|rp2040-connect)$/;

/** The board with a MicroPython of its own, which has other modules than the one for all chips. */
const SCHOOL = 'bbc/microbit-v2';
/** Its programs do not count pins, they name them. */
const SCHOOL_PINS: Record<string, number> = { ...Object.fromEntries([...Array.from({ length: 17 }, (_, n) => n), 19, 20].map((n) => [`pin${n}`, n])), pin_logo: 26, pin_speaker: 27 };

/** Day and hour of building as a compiler writes them, on the clock of this place or of another one. */
export function stampOf(at: Date, timeZone?: string): { __DATE__: string; __TIME__: string } {
  const part = (options: Intl.DateTimeFormatOptions) => at.toLocaleString('en-US', { ...options, ...(timeZone && { timeZone }) });
  return { __DATE__: `"${part({ month: 'short' })} ${part({ day: 'numeric' }).padStart(2)} ${part({ year: 'numeric' })}"`, __TIME__: `"${part({ hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })}"` };
}

/** Boards whose core knows the pins of SD_MMC: clock, command and one or four lines for data (pins_arduino.h). */
const SLOTS: Record<string, readonly number[]> = {
  'espressif/esp32-p4-function-ev-board': [43, 44, 39, 40, 41, 42],
  'olimex/esp32-evb': CLASSIC.slice(0, 3),
  'olimex/esp32-poe': CLASSIC.slice(0, 3),
};
/** Boards whose card slot has wires of its own, which the SD library knows. */
const CARD_LINES: Record<string, NonNullable<Chip['slot']>> = {
  'arduino/mkr-zero': { sck: 27, mosi: 26, miso: 29, ss: 28 },
  'pjrc/teensy-4-1': { sck: 44, mosi: 45, miso: 43, ss: 46, as: 254 },
};

/** What belongs to the board and not to its chip: a camera and the pins of SD_MMC that its core knows. */
function outside(item: Item, numbers: ReadonlyMap<string, number>, names: Record<string, number>): Pick<Chip, 'camera' | 'sdio' | 'sdmmc' | 'slot' | 'mic'> {
  const ear = item.aboard?.find((c) => c.works.as === 'i2s-mic');
  const [clock, line] = ['clock', 'data'].map((job) => numbers.get(ear?.legs[ear.works.pins?.[job] as string] ?? ''));
  const power = numbers.get(ear?.switched?.by ?? '');
  const sdmmc = SLOTS[item.id] ?? (item.chip && modelOf(item.chip) === 'esp32' ? CLASSIC : undefined);
  const sdio = cardLanes(item.chip ?? '', (name) => numbers.get(name) ?? names[name], (n) => [...numbers].find(([, other]) => other === n)?.[0]);
  const { sensor, pins, lamp, socket } = item.camera ?? {};
  return { ...(clock !== undefined && line !== undefined && { mic: { clock, in: line, power } }), ...(sdmmc && { sdmmc }), ...(sdio && { sdio }), ...(CARD_LINES[item.id] && { slot: CARD_LINES[item.id]! }), ...(sensor && pins && { camera: { sensor, pins, lamp: lamp === undefined ? undefined : numbers.get(lamp), ...(socket && { socket }) } }) };
}

/** The board as its programs see it. Undefined when it does not run sketches. `language`: the pins have other numbers in MicroPython on a few boards. */
export function boardOf(item: Item, language?: Language): Board | undefined {
  const python = language === 'python' && (PRINTED.test(item.id) || item.id === SCHOOL);
  const all = python ? chips : boards;
  let known = all.get(item);
  if (!known) all.set(item, (known = { board: read(item, python) }));
  return known.board;
}

function read(item: Item, python: boolean): Board | undefined {
  const school = python && item.id === SCHOOL;
  const family = school ? 'microbit' : item.kind === 'board' && item.chip ? familyOf(item.chip) : undefined;
  if (!family) return undefined;
  const ids = new Map<number, string[]>();
  const numbers = new Map<string, number>();
  const pins = new Map<number, ChipPin>();
  const names: Record<string, number> = {};
  const volts = limitOf(item, 'logicVolts')?.value ?? 5;
  // An inner pin with a sensor on it that only makes a voltage is one that can measure.
  const sensed = new Set(item.aboard?.flatMap((c) => (c.works.as === 'pin-sensor' ? Object.values(c.legs) : [])));

  const place = (n: number, id: string, pin?: Pin): void => {
    numbers.set(id, n);
    const list = ids.get(n);
    if (list) return void list.push(id);
    ids.set(n, [id]);
    const does = pin?.functions ?? [];
    pins.set(n, {
      id,
      analog: does.some((f) => /^(ADC|AIN|A\d+$)/.test(f)) || /^(A\d+|MIC_IN)$/.test(id) || sensed.has(id),
      pwm: !pin || does.includes('PWM'),
      dac: family === 'other' && does.some((f) => f.startsWith('DAC')),
      touch: does.some((f) => /^(TOUCH\d*|T\d)$/.test(f)) || (school && id === 'LOGO'),
      hertz: limitOf(item, 'pwmHertz', pin ? { pin } : {})?.value ?? 1000,
    });
  };

  const words = (p: Pin) => [p.id, ...(p.functions ?? [])];
  // A level shifter sits behind some pins, so they are outputs, but a program knows them.
  const io = item.pins.filter((p) => p.kind === 'io' || (p.kind === 'input' && p.functions?.length) || (p.kind === 'output' && words(p).some((w) => /^(GP(IO)?\d+|P[A-H]\d+)$/.test(w))));
  const numbered = (p: Pin, way: RegExp): number | undefined => {
    for (const w of words(p)) {
      const m = way.exec(w);
      if (m) return Number(m[1]);
    }
    return undefined;
  };
  const byGpio = (family === 'esp32' || family === 'esp8266' || family === 'rp2040' || family === 'linux') && (python || !PRINTED.test(item.id));
  const late: Pin[] = [];
  for (const p of io) {
    const n = byGpio ? numbered(p, /^(?:GPIO|IO|GP)(\d+)(?:_\d)?$/) : numbered(p, /^[DP](\d+)$/);
    if (n === undefined) late.push(p);
    else place(n, p.id, p);
  }
  // A0 comes after the last digital pin.
  const top = TOP[item.id] ?? (/^stmicroelectronics\/nucleo/.test(item.id) ? 192 : /32U4/.test(item.chip!) ? 18 : family === 'esp8266' ? 17 : 14);
  for (const p of python ? [] : late) {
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
  if (!python || school) for (const [id, n] of Object.entries(INSIDE[item.id] ?? {})) place(n, id);
  // Only the library of the lights uses these. A program that does is told that they lead nowhere.
  for (const { works, legs } of item.aboard ?? []) if (works?.as === 'board-matrix') for (const id of Object.values(legs)) pins.delete(numbers.get(id)!);
  for (const id of item.internal ?? []) {
    const m = /^(?:GPIO|GP)(\d+)$/.exec(id);
    if (m && !numbers.has(id)) place(Number(m[1]), id);
  }

  for (const [id, n] of Object.entries(APART[item.id] ?? {})) {
    const pin = pins.get(numbers.get(id)!)!;
    ids.set(n, [id]);
    pins.set(n, { ...pin });
    pin.analog = false;
  }
  for (const [id, n] of Object.entries(TWICE[item.id] ?? {})) {
    ids.set(n, [id]);
    pins.set(n, { ...pins.get(numbers.get(id)!)!, analog: true, dac: false, touch: false });
  }
  for (const [id, n] of Object.entries(AGAIN[item.id] ?? {})) {
    ids.set(n, [id]);
    pins.set(n, pins.get(numbers.get(id)!)!);
  }
  const list = ORDER[item.id];
  if (list)
    for (const [i, leg] of inOrder(list).entries()) {
      const n = numbers.get(leg);
      if (n === undefined || pins.has(i)) continue;
      ids.set(i, ids.get(n)!);
      pins.set(i, pins.get(n)!);
      // Its number in the real core: many libraries keep a pin in 8 bits, where 129 turns into -127.
      numbers.set(leg, i);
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
      // The second line of an ESP32 has pins of its own, but the names RX and TX belong to the first one.
      if (role[w] && !(w.startsWith('UART') && words(p).some((x) => /^U[1-9][RT]XD$/.test(x)))) name(role[w]!, n);
      const channel = /^ADC(\d+)$/.exec(w);
      // The core of this board writes the pin P0.06 of the chip as P0_06.
      if (/^P[01]\.\d\d$/.test(w)) name(w.replace('.', '_'), n);
      if (family === 'avr' && channel) name(`A${channel[1]}`, n);
    }
    // On the small boards of Seeed A0 and D0 are the same pin.
    if (/^seeed\//.test(item.id) && pins.get(n)!.analog && /^D\d+$/.test(p.id)) name(p.id.replace('D', 'A'), n);
  }
  for (const id of Object.keys(INSIDE[item.id] ?? {})) if (/^(LED|P[A-H]\d|P[01]\.\d)/.test(id)) name(id.replace('.', '_'), numbers.get(id));
  if (list) for (const [i, leg] of inOrder(list).entries()) name(`D${i}`, numbers.get(leg));
  for (const [word, n] of TOUCH[modelOf(item.chip!)] ?? []) if (pins.has(n)) name(word, n);
  Object.assign(names, ROLES[item.id]);
  for (const word of Object.values(role)) if (NAMES[item.id]?.[word]) names[word] = Number(NAMES[item.id]![word]);
  // The core for the chips of Raspberry Pi has D0, D1 and so on for every board, by the number of the chip.
  if (family === 'rp2040' && byGpio && !NAMED.test(item.id)) for (const n of pins.keys()) if (n < 30 && !NAMES[item.id]?.[`D${n}`]) name(`D${n}`, n);
  const lamp = colorLight(item);
  // A0 is the first pin that can measure: 26, and 40 on the larger RP2350B. The core names all of them, also those that end inside of the board.
  if (family === 'rp2040' && byGpio) for (let i = 0; i < (pins.has(40) ? 8 : 4); i++) name(`A${i}`, (pins.has(40) ? 40 : 26) + i);
  const [rgbPin, count] = RGB[item.id] ?? [];
  const rgb = rgbPin === undefined ? undefined : { alias: rgbPin + count!, pin: rgbPin, order: lamp?.order };
  if (rgb) names['RGB_BUILTIN'] = rgb.alias;
  if (rgb && /^deneyap\//.test(item.id)) names['LED_BUILTIN'] = names['RGBLED'] = rgb.alias;
  const [data, feeds] = [lamp?.data, lamp?.feeds].map((id) => (id === undefined ? undefined : numbers.get(id)));
  const light = LIGHT[item.id] ?? names['LED_BUILTIN'] ?? (/^arduino\//.test(item.id) ? numbers.get('D13') : undefined);
  if (light !== undefined && pins.has(light)) names['LED_BUILTIN'] = light;
  else if (rgb) names['LED_BUILTIN'] = rgb.alias;

  const main = names['RX'] !== undefined && names['TX'] !== undefined ? { rx: names['RX'], tx: names['TX'] } : undefined;
  const usual = family === 'esp32' ? (USUAL[modelOf(item.chip!)] ?? []) : family === 'rp2040' && byGpio && pins.has(9) && pins.has(8) ? ([[9, 8]] as const) : [];
  // A line whose pins are not on the board stays, but the program has to name other pins.
  const more = ((python ? undefined : MORE[item.id]) ?? usual).map(([rx, tx]) => (pins.has(rx) || pins.has(tx) ? { rx, tx } : undefined));
  // The first line of an ESP32 has the name Serial0 when Serial is the USB port.
  const zero = LINES[item.id] ? LINES[item.id]!.indexOf(undefined) + 1 || -1 : family === 'esp32' && main && !SHARED.test(item.id) ? more.length + 1 : -1;
  const own = LINES[item.id];
  // The boards of ST with a second USB chip only have Serial. A program has to make every other line itself.
  const alone = /^STM32/.test(item.chip!) && !SHARED.test(item.id);
  // What a Raspberry Pi prints comes to its screen. Its pins 14 and 15 are a line of their own.
  const uarts = alone ? [undefined] : family === 'linux' ? [undefined, main] : own ? [undefined, ...own.map((l) => l && { rx: l[0], tx: l[1] })] : SHARED.test(item.id) ? [main, ...more] : zero > 0 ? [undefined, ...more, main] : [undefined, ...(main ? [main] : []), ...more];

  const lines: Chip['lines'] = {};
  const second = SECOND[item.id] ?? (family === 'rp2040' && !ONE_WIRE.test(item.id) ? ([26, 27] as const) : undefined);
  if (second) [lines.sda1, lines.scl1] = second;
  const spi1 = item.id in SPI1 ? SPI1[item.id] : ([14, 15, 12, 13] as const);
  if (family === 'rp2040' && spi1) lines.spi1 = spi1;
  for (const word of ['SDA', 'SCL', 'MOSI', 'MISO', 'SCK', 'SS'] as const) if (names[word] !== undefined) lines[word.toLowerCase() as Lowercase<typeof word>] = names[word];

  // Adafruit's core for the nRF52 measures against 0.6 V inside the chip, six times made smaller. Seeed's core is a copy of it, and the one of Arduino measures against the supply.
  const ranges = item.chip === 'nRF52840' && !item.id.startsWith('arduino/') ? ([3.6, 3.6, 3, 2.4, 1.8, 1.2, volts] as const) : undefined;
  const adc = family === 'avr' || family === 'esp8266' ? (limitOf(item, 'adcVoltsMax')?.value ?? volts) : (ranges?.[0] ?? volts);
  // The Digispark counts its analog pins in another order.
  const a0 = (family === 'avr' && !/^ATtiny/.test(item.chip!)) || family === 'esp8266' || /SAMD21/.test(item.chip!) ? names['A0'] : undefined;
  const macros: Record<string, string> = {
    ...MACROS,
    // As every compiler writes them, each time it runs: a day below 10 has a space in front.
    get __DATE__() {
      return stampOf(new Date()).__DATE__;
    },
    get __TIME__() {
      return stampOf(new Date()).__TIME__;
    },
    __FILE__: '"sketch.ino"',
  };
  // The macro of the small boards gives a whole number, the function of the others does not.
  if (family === 'avr') Object.assign(macros, { ARDUINO_ARCH_AVR: '1', __AVR__: '1', 'round(x)': 'lround(x)' }, macrosOf(modelOf(item.chip!)));
  for (const word of BOARDS[item.id]?.split(' ') ?? []) macros[word] = '1';
  if (family === 'esp32') Object.assign(macros, { ESP32: '1', ARDUINO_ARCH_ESP32: '1' }, rmtMacros(modelOf(item.chip!)), idfMacros(modelOf(item.chip!)));
  if (/^esp32(-s3|-p4)?$/.test(modelOf(item.chip!))) macros['SOC_SDMMC_HOST_SUPPORTED'] = '1';
  // Only the first ESP32 has the Bluetooth of phones and headsets. Programs ask for it before they start.
  if (modelOf(item.chip!) === 'esp32') Object.assign(macros, { CONFIG_BT_ENABLED: '1', CONFIG_BLUEDROID_ENABLED: '1', CONFIG_BT_SPP_ENABLED: '1' });
  // Bluetooth LE. The newer chips of Espressif bring NimBLE for it. The name of the board is read as words of C++, where 32s is none, so a number gets a _ in front.
  if (item.features?.some((f) => f.what === 'bluetooth-le')) Object.assign(macros, { COFF_HAS_BLE: item.id.replace(/\b(?=\d)/g, '_') }, family === 'esp32' && modelOf(item.chip!) !== 'esp32' && { CONFIG_BT_ENABLED: '1', CONFIG_BT_NIMBLE_ENABLED: '1', CONFIG_NIMBLE_ENABLED: '1' });
  if (cardLanes(item.chip!, (name) => numbers.get(name) ?? names[name], () => undefined)) macros['COFF_HAS_SDIO'] = '1';
  if (rgb) Object.assign(macros, { RGB_BUILTIN: String(rgb.alias), RGB_BRIGHTNESS: '64', ...(/^(espressif|generic|waveshare|wemos)\//.test(item.id) && { PIN_RGB_LED: String(rgb.pin) }) });
  // Programs for many boards ask `#ifndef LED_BUILTIN` before they take a pin of their own. The name stands for itself, so messages keep it.
  if (names['LED_BUILTIN'] !== undefined) macros['LED_BUILTIN'] = 'LED_BUILTIN';
  // The older name on boards with an ESP8266 or ESP32. Many programs still use it.
  if (names['LED_BUILTIN'] !== undefined && /^esp/.test(family)) macros['BUILTIN_LED'] = 'LED_BUILTIN';
  Object.assign(macros, NAMES[item.id]);
  if (family === 'esp8266') Object.assign(macros, { ESP8266: '1', ARDUINO_ARCH_ESP8266: '1' });
  if (family === 'rp2040') Object.assign(macros, { ARDUINO_ARCH_RP2040: '1' }, picoMacros(item.chip!));
  const chipMacro: Record<string, string> = { ATmega328P: '__AVR_ATmega328P__', ATmega2560: '__AVR_ATmega2560__', ATmega32U4: '__AVR_ATmega32U4__', ATtiny85: '__AVR_ATtiny85__' };
  if (chipMacro[item.chip!]) macros[chipMacro[item.chip!]!] = '1';
  for (const word of namesOfCore(item.id, item.chip!)) macros[word] = '1';
  if (ranges) ['DEFAULT', 'INTERNAL', 'INTERNAL_3_0', 'INTERNAL_2_4', 'INTERNAL_1_8', 'INTERNAL_1_2', 'VDD4'].forEach((word, i) => (macros[`AR_${word}`] = `${i}`));
  // The Nano Every has a core of its own.
  if (macros['ARDUINO_ARCH_MEGAAVR']) delete macros['ARDUINO_ARCH_AVR'];

  // The chips of the row PICO-V3 leave two of them free.
  const flash = modelOf(item.chip!) === 'esp32' ? [6, 7, 8, 9, 10, 11].filter((n) => !/PICO-V3/.test(item.chip!) || (n !== 7 && n !== 8)) : undefined;

  return {
    chip: { ...outside(item, numbers, names), kind: family === 'avr' ? 'avr' : 'fast', family, model: family === 'linux' ? item.id.replace(/.*\//, '') : modelOf(item.chip!), pins, named: pinNames(item.id), volts, adcBits: family === 'esp32' ? 12 : 10, adcVolts: adc, ...(ranges && { ranges }), ...(a0 && { a0 }), lines, uarts, rgb, flash, ...(data !== undefined && feeds !== undefined && { light: { data, feeds } }), ...(WAKES[item.id] && { wakes: WAKES[item.id]!.filter((n) => pins.has(n)) }) },
    sizes: family === 'avr' ? AVR : WIDE,
    names: school ? SCHOOL_PINS : names,
    macros,
    always: [serials(uarts, zero), { constants: WAYS[family] }, ...coreOf(modelOf(item.chip!)), ...(family === 'esp32' ? [ESP32, TASKS] : family === 'esp8266' ? [ESP8266] : family === 'rp2040' ? [PICO] : [])],
    ids,
    numbers,
    high: limitOf(item, 'inputHighVoltsMin')?.value ?? 0.6 * volts,
    low: 0.3 * volts,
    ground: item.pins.find((p) => p.kind === 'ground')?.id,
    buttons: buttonsOf(item),
    pads: padsOf(item),
    hints: hintsFor(family, alone ? main : undefined, item, ids),
  };
}

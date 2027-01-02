import type { Text } from '@coff/catalog';
import { ARDUINO as ARDUINO_3, missingHere, placeOf } from './linux/known.ts';
import { ARDUINO as ARDUINO_SCHOOL, ITS_OWN, missingAtSchool, placeAtSchool } from './microbit/known.ts';
import { libraries, LIBRARY } from './native.ts';
import { era } from './value.ts';

/** What people expect from Python or from Arduino, and what they find on a board instead. */

/**
 * Modules that a real board has and that are not here yet. As soon as somebody registers one, its line here has no effect
 * any more.
 */
const LATER = new Set('machine neopixel dht onewire ds18x20 ssd1306 framebuf network rp2 esp esp32 socket usocket requests urequests umqtt ntptime bluetooth ubluetooth aioble espnow lwip ssl ussl tls websocket webrepl hashlib uhashlib cryptolib ucryptolib deflate uctypes _thread mip upip apa106 vfs btree logging pathlib datetime itertools functools contextlib unittest copy operator string textwrap traceback types base64 inspect'.split(' '));
/** Only the ones that work with parts of the board. */
const HARDWARE = new Set('machine neopixel dht onewire ds18x20 ssd1306 framebuf network rp2 esp esp32 socket usocket bluetooth ubluetooth aioble espnow apa106'.split(' '));
/** Those of them that do not come with MicroPython. */
const PUT = new Set('ssd1306 aioble'.split(' '));
/** Files with a driver that tutorials ask people to put on the board, each for one part. */
const DRIVERS = new Set('mfrc522 st7735 ST7735 st7789 st7789py ili9341 ili934x gc9a01 sh1107 ssd1309 xglcd_font writer vl53l0x vl53l1x ina219 hx711 pca9685 nrf24l01 bh1750 tcs34725 tcs3472 ads1x15 ads1115 max30102 max6675 max31855 dfplayer dfplayermini micropyGPS ahtx0 aht10 aht20 si7021 mlx90614 apds9960 ir_rx ir_tx lora sx127x adxl345 hmc5883l qmc5883l tm1638 pcf8563 pcf8574 mcp23017 veml7700 tsl2561 sgp30 ccs811 scd4x pms5003 keypad stepper microdot phew wifimgr BlynkLib'.split(' '));
/** Modules of UIFlow, the MicroPython that M5Stack makes for its own boards. */
const UIFLOW = new Set('M5 m5ui m5stack m5stack_ui uiflow'.split(' '));
/** Modules of the Python on a computer that no board has. */
const COMPUTER = new Set('RPi gpiozero numpy pandas matplotlib tkinter turtle pygame threading multiprocessing subprocess typing dataclasses enum statistics decimal fractions csv sqlite3 smbus smbus2 serial pyserial Adafruit_DHT cv2 PIL queue signal tempfile shutil glob email http urllib xml abc secrets'.split(' '));

/** Why there is no module of this name. */
export function missing(name: string, family: string): Text | undefined {
  if (family === 'linux') return libraries(family).has(name) ? undefined : missingHere(name);
  if (family === 'microbit') return libraries(family).has(name) ? undefined : missingAtSchool(name, (n) => LIBRARY.has(n) || HARDWARE.has(n) || LATER.has(n)) ?? fromElsewhere(name);
  if (ITS_OWN.has(name)) return { tr: `${name} modülü yalnız BBC micro:bit kartında vardır. Programı orada çalıştır ya da bu kartın kendi modüllerini kullan: from machine import Pin`, en: `Only the BBC micro:bit has the module ${name}. Run the program there, or use the modules of this board: from machine import Pin` };
  const lib = LIBRARY.get(name);
  if (lib) {
    // It is known, but the board is of another kind.
    const boards = (lib.families ?? []).map((f) => ({ esp32: 'ESP32', esp8266: 'ESP8266', rp2040: 'Raspberry Pi Pico' })[f] ?? f).join(', ');
    return family && lib.families && !lib.families.includes(family) ? { tr: `${name} modülü bu kartta yok. Yalnız şunlarda var: ${boards}.`, en: `This board has no module ${name}. Only these have it: ${boards}.` } : undefined;
  }
  // `import umqtt`, when only `umqtt.simple` is a module.
  const inside = [...LIBRARY.keys()].filter((k) => k.startsWith(`${name}.`));
  if (inside.length) return { tr: `${name} modüllerin durduğu bir klasör. Birini seç: import ${inside.join(' ya da import ')}`, en: `${name} is a folder with modules in it. Choose one of them: import ${inside.join(' or import ')}` };
  if (PUT.has(name) || DRIVERS.has(name)) return { tr: `${name} modülü Coff'ta hazır gelmiyor. Gerçek karta da ayrıca yüklenir. Dosyan varsa kütüphanelere ekle.`, en: `The module ${name} does not come with Coff. On a real board it has to be put there first as well. If you have its file, add it to the libraries.` };
  if (HARDWARE.has(name)) return { tr: `${name} modülü Coff'ta henüz çalışmıyor. Gerçek kartta var.`, en: `The module ${name} does not work in Coff yet. A real board has it.` };
  if (LATER.has(name)) return { tr: `${name} modülü Coff'ta yok. Gerçek kartta vardır ya da karta ayrıca yüklenebilir.`, en: `Coff has no module ${name}. A real board has it, or it can be put on the board.` };
  return fromElsewhere(name);
}
const fromElsewhere = (name: string): Text | undefined => {
  if (UIFLOW.has(name)) return { tr: `${name} modülü UIFlow ile gelir, o da M5Stack'in kendi MicroPython'udur. Burada sade MicroPython çalışır. Arduino'yu seçip M5Unified.h kütüphanesiyle yazarsan kartın ekranı ve düğmeleri çalışır.`, en: `The module ${name} comes with UIFlow, the MicroPython that M5Stack makes for its boards. Plain MicroPython runs here. Choose Arduino and write with the library M5Unified.h, then the display and the keys of the board work.` };
  if (COMPUTER.has(name)) return { tr: `${name} bilgisayardaki Python'un modülüdür. Kartlarda çalışan MicroPython'da yoktur.`, en: `${name} is a module for Python on a computer. MicroPython, which runs on boards, does not have it.` };
  return undefined;
}

/** Methods of Python on a computer that MicroPython leaves out, with another way to do the same. */
const LEFT_OUT: Record<string, [tr: string, en: string] | null> = {
  zfill: ['"{:03d}".format(sayı) aynı işi görür.', '"{:03d}".format(number) does the same.'],
  ljust: ['"{:<10}".format(metin) aynı işi görür.', '"{:<10}".format(text) does the same.'],
  rjust: ['"{:>10}".format(metin) aynı işi görür.', '"{:>10}".format(text) does the same.'],
  capitalize: ['s[0].upper() + s[1:] aynı işi görür.', 's[0].upper() + s[1:] does the same.'],
  shuffle: ['Karıştırmak için random.randrange ile iki öğenin yeri değiştirilebilir.', 'To shuffle a list, swap items that random.randrange picks.'],
  sample: ['Tek öğe için random.choice var.', 'There is random.choice for one item.'],
  choices: ['Tek öğe için random.choice var.', 'There is random.choice for one item.'],
  perf_counter: ['time.ticks_us() ile zaman ölçülür.', 'time.ticks_us() measures time.'],
  monotonic: ['time.ticks_ms() ile zaman ölçülür.', 'time.ticks_ms() measures time.'],
  strftime: ['time.localtime() ile saat ve gün alınır, sonra format ile yazılır.', 'time.localtime() gives the time and the day, format writes them.'],
  title: null, swapcase: null, casefold: null, expandtabs: null, removeprefix: null, removesuffix: null, isalnum: null, isidentifier: null, isnumeric: null, isdecimal: null, istitle: null, isprintable: null, format_map: null, translate: null, maketrans: null, bit_length: null, is_integer: null, gauss: null, normalvariate: null, asctime: null, ctime: null, cbrt: null, dist: null, hypot: null, prod: null, gcd: null, rotate: null, total_ordering: null,
};
export function leftOut(name: string): Text | undefined {
  if (era.three || !(name in LEFT_OUT)) return undefined;
  // The micro:bit has no clock that knows the day.
  const more = era.school && name === 'strftime' ? null : LEFT_OUT[name];
  return {
    tr: `${name} bilgisayardaki Python'da vardır, kartlarda çalışan MicroPython'da yoktur.${more ? ` ${more[0]}` : ''}`,
    en: `Python on a computer has ${name}, but MicroPython, which runs on boards, does not.${more ? ` ${more[1]}` : ''}`,
  };
}

/** Names from Arduino programs or with something missing in front, and how Python writes them. */
const ARDUINO: Record<string, string> = {
  true: 'True', TRUE: 'True', false: 'False', FALSE: 'False', null: 'None', none: 'None', NULL: 'None', nullptr: 'None', digitalWrite: 'pin.value(1)', digitalRead: 'pin.value()', pinMode: 'Pin(15, Pin.OUT)', analogRead: 'ADC(26).read_u16()', analogWrite: 'PWM(pin).duty_u16(32768)', delay: 'time.sleep_ms(500)', delayMicroseconds: 'time.sleep_us(10)', millis: 'time.ticks_ms()', micros: 'time.ticks_us()', Serial: 'print("...")', HIGH: '1', LOW: '0', OUT: 'Pin.OUT', IN: 'Pin.IN', PULL_UP: 'Pin.PULL_UP', PULL_DOWN: 'Pin.PULL_DOWN', IRQ_FALLING: 'Pin.IRQ_FALLING', IRQ_RISING: 'Pin.IRQ_RISING', OUTPUT: 'Pin.OUT', INPUT: 'Pin.IN', INPUT_PULLUP: 'Pin.PULL_UP', LED_BUILTIN: 'Pin("LED")', printf: 'print("...")', println: 'print("...")',
};
export const arduino = (name: string): Text | undefined => {
  const list = era.three ? ARDUINO_3 : era.school ? ARDUINO_SCHOOL : ARDUINO;
  return Object.hasOwn(list, name) ? { tr: `${name} adı bilinmiyor. Python'da şöyle yazılır: ${list[name]}`, en: `The name ${name} is not known. Python writes it like this: ${list[name]}` } : undefined;
};

/** Names that people use without importing them, and where they are. */
const PLACES: Record<string, string> = {
  Pin: 'machine', PWM: 'machine', ADC: 'machine', I2C: 'machine', SoftI2C: 'machine', SPI: 'machine', UART: 'machine', Timer: 'machine', SoftSPI: 'machine', RTC: 'machine', WDT: 'machine', TouchPad: 'machine', DAC: 'machine', time_pulse_us: 'machine', SH1106_I2C: 'sh1106', DS18X20: 'ds18x20', OneWire: 'onewire', I2cLcd: 'pico_i2c_lcd', HCSR04: 'hcsr04', Servo: 'servo', FrameBuffer: 'framebuf', WLAN: 'network', STA_IF: 'network', MQTTClient: 'umqtt.simple', NeoPixel: 'neopixel', pico_led: 'picozero', pico_temp_sensor: 'picozero', RGBLED: 'picozero', DistanceSensor: 'picozero', MotionSensor: 'picozero', DHT11: 'dht', DHT22: 'dht', SSD1306_I2C: 'ssd1306', sleep: 'time', sleep_ms: 'time', sleep_us: 'time', ticks_ms: 'time', ticks_us: 'time', ticks_diff: 'time', randint: 'random', choice: 'random', randrange: 'random', sqrt: 'math', sin: 'math', cos: 'math', pi: 'math', floor: 'math', ceil: 'math', namedtuple: 'collections', deque: 'collections', const: 'micropython',
};
/** The line that is missing at the top of the program: `import time`. */
export function forgotten(name: string): string | undefined {
  if (era.three) return libraries('linux').has(name) && !/^[A-Z]/.test(name) ? `import ${name}` : placeOf(name);
  if (era.school) return libraries('microbit').has(name) ? `import ${name}` : placeAtSchool(name);
  if (LIBRARY.has(name) || HARDWARE.has(name)) return `import ${name}`;
  return Object.hasOwn(PLACES, name) ? `from ${PLACES[name]} import ${name}` : undefined;
}

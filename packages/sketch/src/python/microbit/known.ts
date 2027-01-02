import type { Text } from '@coff/catalog';
import { PICTURES } from './pictures.ts';

/** What people expect on a micro:bit from other boards, from blocks or from Arduino, and what they find there instead. */

const only = (tr: string, en: string): Text => ({ tr, en });
const same = (tr: string, en = tr): Text => ({ tr: `micro:bit'te şöyle yazılır: ${tr}`, en: `On a micro:bit it is written like this: ${en}` });

const NO_FILES_LIKE = (name: string): Text => only(`micro:bit'in MicroPython'unda ${name} modülü yok. Bir listeyi yazıya çevirmek için ",".join(...), geri almak için split(",") kullanılır.`, `The MicroPython of the micro:bit has no module ${name}. Turn a list into a text with ",".join(...) and back with split(",").`);
const RADIO = only("micro:bit'in MicroPython'unda Wi-Fi ve Bluetooth yok. İki micro:bit radio modülüyle konuşur: import radio", 'The MicroPython of the micro:bit has no Wi-Fi and no Bluetooth. Two micro:bits talk with the module radio: import radio');
const DRIVER = (name: string): Text => only(`micro:bit'te ${name} modülü hazır gelmez. Parçayla i2c, spi ya da pinler üzerinden konuşulur. Hazır bir dosyan varsa kütüphanelere ekle.`, `The module ${name} does not come with the micro:bit. Talk to the part with i2c, spi or the pins. If you have a file for it, add it to the libraries.`);

/** Modules of other boards, each with the way that the micro:bit has. */
const MODULES: Record<string, Text> = {
  json: NO_FILES_LIKE('json'), ujson: NO_FILES_LIKE('ujson'), re: NO_FILES_LIKE('re'), ure: NO_FILES_LIKE('ure'),
  io: only("micro:bit'te io modülü yok. Dosya açmak için open(...) import olmadan yazılır.", 'The micro:bit has no module io. open(...) opens a file without any import.'),
  asyncio: only("micro:bit'te asyncio yok. Bir işi belli aralıklarla yapmak için run_every var: run_every(olc, s=5)", 'The micro:bit has no asyncio. run_every does something again and again: run_every(measure, s=5)'),
  _thread: only("micro:bit'te _thread yok. Bir işi belli aralıklarla yapmak için run_every var: run_every(olc, s=5)", 'The micro:bit has no _thread. run_every does something again and again: run_every(measure, s=5)'),
  network: RADIO, bluetooth: RADIO, ubluetooth: RADIO, aioble: RADIO, socket: RADIO, usocket: RADIO, requests: RADIO, urequests: RADIO, umqtt: RADIO, ble: RADIO,
  dht: DRIVER('dht'), onewire: DRIVER('onewire'), ds18x20: DRIVER('ds18x20'), ssd1306: DRIVER('ssd1306'), servo: only("micro:bit'te servo modülü yok. Servo bir pinle döner: pin0.set_analog_period(20), sonra ortası için pin0.write_analog(77)", 'The micro:bit has no module servo. A pin turns it: pin0.set_analog_period(20), then pin0.write_analog(77) for the middle'),
  picozero: only("picozero yalnız Raspberry Pi Pico içindir. micro:bit'te her şey microbit modülündedir: from microbit import *", 'picozero is only for the Raspberry Pi Pico. On a micro:bit everything is in the module microbit: from microbit import *'),
  rp2: only("rp2 yalnız Raspberry Pi Pico'da vardır.", 'Only the Raspberry Pi Pico has rp2.'),
  esp32: only("esp32 modülü yalnız ESP32 kartlarında vardır.", 'Only boards with an ESP32 have the module esp32.'),
  Microbit: same('from microbit import *'), MicroBit: same('from microbit import *'), micro_bit: same('from microbit import *'), mbit: same('from microbit import *'),
};
/** Modules that only the micro:bit has, for those who write them on another board. */
export const ITS_OWN = new Set(['microbit', 'music', 'radio', 'speech', 'audio', 'log', 'power']);

/** The modules of other boards, when nothing better is known: `others` says whether one of them has it. */
export const missingAtSchool = (name: string, others: (name: string) => boolean): Text | undefined =>
  Object.hasOwn(MODULES, name) ? MODULES[name] : others(name) ? only(`micro:bit'in MicroPython'unda ${name} modülü yok, başka kartlarda var.`, `The MicroPython of the micro:bit has no module ${name}. Other boards have it.`) : undefined;

const MACHINE = only("micro:bit'te pinler machine modülünde değil, microbit modülündedir: from microbit import *, sonra pin0.write_digital(1)", 'On a micro:bit the pins are not in the module machine but in microbit: from microbit import *, then pin0.write_digital(1)');
const WRITE = same('pin0.write_digital(1)');
const READ = same('pin0.read_digital()');
const PINS: Record<string, Text> = {
  value: only('Yazmak için pin0.write_digital(1), okumak için pin0.read_digital() var.', 'pin0.write_digital(1) writes and pin0.read_digital() reads.'),
  on: WRITE, off: same('pin0.write_digital(0)'), high: WRITE, low: same('pin0.write_digital(0)'), write: WRITE, read: READ, toggle: same('pin0.write_digital(1 - pin0.read_digital())'),
  read_u16: only('pin0.read_analog() 0 ile 1023 arasında bir sayı verir.', 'pin0.read_analog() gives a number from 0 to 1023.'),
  duty: only('pin0.write_analog(512) 0 ile 1023 arasında bir sayı alır.', 'pin0.write_analog(512) takes a number from 0 to 1023.'),
  duty_u16: only('pin0.write_analog(512) 0 ile 1023 arasında bir sayı alır.', 'pin0.write_analog(512) takes a number from 0 to 1023.'),
  freq: only('pin0.set_analog_period(20) bir dalganın kaç milisaniye sürdüğünü ayarlar.', 'pin0.set_analog_period(20) sets how many milliseconds a wave takes.'),
  irq: only('Pinlerin irq fonksiyonu yok. Döngünün içinde pin0.read_digital() ile bakılır, düğmeler için button_a.was_pressed() var.', 'Pins have no irq. Look at pin0.read_digital() inside the loop, and for the buttons there is button_a.was_pressed().'),
  read_analog: only('Bu pin gerilim ölçemez. Ölçebilenler: pin0, pin1, pin2, pin3, pin4 ve pin10.', 'This pin cannot measure a voltage. These can: pin0, pin1, pin2, pin3, pin4 and pin10.'),
  is_touched: only('Bu pin dokunmayı duymaz. Duyanlar: pin0, pin1, pin2 ve pin_logo.', 'This pin does not feel a touch. These do: pin0, pin1, pin2 and pin_logo.'),
};
const SHOW = same('display.show("A")');
const SCROLL = same('display.scroll("Merhaba")', 'display.scroll("Hello")');
/** Names that are asked of the things on the board, by the class or the module. */
const PARTS: Record<string, Record<string, Text>> = {
  MicroBitDisplay: {
    print: SCROLL, text: SCROLL, write: SCROLL, showString: SCROLL, show_string: SCROLL, showNumber: same('display.scroll(42)'), show_number: same('display.scroll(42)'), showIcon: same('display.show(Image.HEART)'), show_icon: same('display.show(Image.HEART)'), showLeds: SHOW,
    plot: same('display.set_pixel(2, 2, 9)'), pixel: same('display.set_pixel(2, 2, 9)'), unplot: same('display.set_pixel(2, 2, 0)'), fill: same('display.show(Image("99999:99999:99999:99999:99999"))'),
    set_brightness: only('Parlaklık her ışık için 0 ile 9 arasında bir sayıdır: display.set_pixel(2, 2, 5)', 'The brightness is a number from 0 to 9 for each light: display.set_pixel(2, 2, 5)'),
  },
  MicroBitButton: {
    value: same('button_a.is_pressed()'), pressed: same('button_a.is_pressed()'), isPressed: same('button_a.is_pressed()'), is_down: same('button_a.is_pressed()'), presses: same('button_a.get_presses()'), get_press: same('button_a.get_presses()'),
  },
  MicroBitAccelerometer: {
    x: same('accelerometer.get_x()'), y: same('accelerometer.get_y()'), z: same('accelerometer.get_z()'), acceleration: same('accelerometer.get_values()'), get_gesture: same('accelerometer.current_gesture()'), is_shaken: same('accelerometer.was_gesture("shake")'),
  },
  MicroBitCompass: { get_heading: same('compass.heading()'), read: same('compass.heading()') },
  MicroBitMicrophone: { get_level: same('microphone.sound_level()'), read: same('microphone.sound_level()'), level: same('microphone.sound_level()') },
  MicroBitUART: { readall: only("readall yalnız ilk micro:bit'te vardı. Burada uart.read() aynı işi görür.", 'Only the first micro:bit had readall. Here uart.read() does the same.'), print: same('uart.write("...")') },
  MicroBitI2C: {
    readfrom: same('i2c.read(0x68, 1)'), writeto: same('i2c.write(0x68, bytes([0]))'),
    readfrom_mem: only('Önce yerin numarası yazılır, sonra okunur: i2c.write(0x68, bytes([0])), sonra i2c.read(0x68, 1)', 'First write the number of the place, then read: i2c.write(0x68, bytes([0])), then i2c.read(0x68, 1)'),
    writeto_mem: same('i2c.write(0x68, bytes([0, 1]))'),
  },
  microbit: {
    Pin: MACHINE, delay: same('sleep(500)'), pause: same('sleep(500)'), millis: same('running_time()'), set_brightness: same('display.set_pixel(2, 2, 5)'),
    Servo: same('pin0.set_analog_period(20), pin0.write_analog(77)'), forever: same('while True:'), on_button_pressed: same('if button_a.was_pressed():'), radio: same('import radio'), music: same('import music'),
  },
  machine: {
    ...Object.fromEntries(['Pin', 'PWM', 'ADC', 'Signal', 'TouchPad', 'DAC'].map((n) => [n, MACHINE])),
    I2C: same('i2c.read(0x68, 1)'), SoftI2C: same('i2c.init(sda=pin20, scl=pin19)'), SPI: same('spi.init(baudrate=1000000)'), SoftSPI: same('spi.init(sclk=pin13, mosi=pin15, miso=pin14)'), UART: same('uart.init(baudrate=9600, tx=pin0, rx=pin1)'),
    Timer: same('run_every(olc, ms=500)', 'run_every(measure, ms=500)'), RTC: only("micro:bit'te saati ve günü bilen bir saat yok. running_time() başladığından beri geçen milisaniyeyi verir.", 'The micro:bit has no clock that knows the hour and the day. running_time() gives the milliseconds since its start.'),
    deepsleep: same('power.deep_sleep(5000)'), lightsleep: same('power.deep_sleep(5000)'), sleep: same('sleep(500)'), soft_reset: same('reset()'),
  },
  time: {
    time: only("micro:bit'te saati ve günü bilen bir saat yok. running_time() başladığından beri geçen milisaniyeyi verir.", 'The micro:bit has no clock that knows the hour and the day. running_time() gives the milliseconds since its start.'),
    delay: same('sleep(500)'), millis: same('running_time()'),
  },
  radio: {
    RATE_250KBIT: only("RATE_250KBIT yalnız ilk micro:bit'te vardı. Yeni kartta radio.RATE_1MBIT ve radio.RATE_2MBIT var.", 'Only the first micro:bit had RATE_250KBIT. The new board has radio.RATE_1MBIT and radio.RATE_2MBIT.'),
    set_group: same('radio.config(group=23)'), setGroup: same('radio.config(group=23)'), send_string: same('radio.send("...")'), sendString: same('radio.send("...")'), send_number: same('radio.send(str(5))'), sendNumber: same('radio.send(str(5))'),
  },
  music: { play_tone: same('music.pitch(440, 500)'), tone: same('music.pitch(440, 500)'), beep: same('music.pitch(440, 200)'), set_volume: same('set_volume(128)'), play_melody: same('music.play(music.BIRTHDAY)') },
  os: { mkdir: only("micro:bit'te klasör yok, bütün dosyalar yan yana durur.", 'The micro:bit has no folders. All files lie side by side.'), rename: only("micro:bit'te dosyanın adı değişmez. Dosyayı oku, yeni adla yaz, eskisini os.remove ile sil.", 'A file on the micro:bit keeps its name. Read it, write it with the new name, and take the old one away with os.remove.') },
};
PARTS['utime'] = PARTS['time']!;
/** What the Python of other boards has and this smaller one leaves out. */
const SMALLER = (name: string, tr: string, en = tr): Text => only(`micro:bit'in MicroPython'unda ${name} yok. Şöyle yaz: ${tr}`, `The MicroPython of the micro:bit has no ${name}. Write it like this: ${en}`);
Object.assign(PARTS, {
  math: {
    log10: SMALLER('math.log10', 'math.log(x, 10)'), log2: SMALLER('math.log2', 'math.log(x, 2)'), tau: SMALLER('math.tau', '2 * math.pi'), inf: SMALLER('math.inf', 'float("inf")'), nan: SMALLER('math.nan', 'float("nan")'),
    isclose: SMALLER('math.isclose', 'abs(a - b) < 0.001'), factorial: only("micro:bit'in MicroPython'unda math.factorial yok. Sayıları bir döngüde çarp: for i in range(2, n + 1): sonuc *= i", 'The MicroPython of the micro:bit has no math.factorial. Multiply the numbers in a loop: for i in range(2, n + 1): result *= i'),
  },
  str: {
    center: SMALLER('center', '"{:^10}".format(metin)', '"{:^10}".format(text)'), splitlines: SMALLER('splitlines', 'metin.split("\\n")', 'text.split("\\n")'),
    partition: SMALLER('partition', 'metin.split(":", 1)', 'text.split(":", 1)'), rpartition: SMALLER('rpartition', 'metin.rsplit(":", 1)', 'text.rsplit(":", 1)'),
  },
  bytes: { hex: SMALLER('hex()', '"".join("{:02x}".format(b) for b in veri)', '"".join("{:02x}".format(b) for b in data)'), fromhex: SMALLER('fromhex', 'bytes([0x01, 0xff])') },
  collections: { deque: only("micro:bit'in MicroPython'unda deque yok. Bir liste aynı işi görür: liste.append(x) sona ekler, liste.pop(0) baştakini alır.", 'The MicroPython of the micro:bit has no deque. A list does the same: list.append(x) adds at the end, list.pop(0) takes the first one.') },
});

/** `of`: the name of the class or the module. */
export function elsewhereAtSchool(of: string, name: string): Text | undefined {
  const list = /^MicroBit\w*Pin$/.test(of) ? PINS : Object.hasOwn(PARTS, of) ? PARTS[of]! : undefined;
  return list && Object.hasOwn(list, name) ? list[name] : undefined;
}

/** Names from Arduino or from blocks, and how the micro:bit writes them. */
export const ARDUINO: Record<string, string> = {
  true: 'True', TRUE: 'True', false: 'False', FALSE: 'False', null: 'None', none: 'None', NULL: 'None', nullptr: 'None', digitalWrite: 'pin0.write_digital(1)', digitalRead: 'pin0.read_digital()', analogRead: 'pin0.read_analog()', analogWrite: 'pin0.write_analog(512)', pinMode: 'pin0.set_pull(pin0.PULL_UP)', delay: 'sleep(500)', delayMicroseconds: 'time.sleep_us(10)', millis: 'running_time()', micros: 'time.ticks_us()', Serial: 'print("...")', HIGH: '1', LOW: '0', tone: 'music.pitch(440, 500)', noTone: 'music.stop()', printf: 'print("...")', println: 'print("...")', basic: 'display.scroll("...")', forever: 'while True:',
};

/** The pins that the board has. */
const PIN = /^pin(?:\d|1[0-6]|19|20)$/;
/** Names that look like those of the board and are none. */
export const nameAtSchool = (name: string): Text | undefined =>
  /^pin\d+$/.test(name) && !PIN.test(name)
    ? only(`micro:bit'te ${name} yok. Pinler pin0'dan pin16'ya kadar gider, pin19 ve pin20 de vardır.`, `The micro:bit has no ${name}. Its pins go from pin0 to pin16, and there are pin19 and pin20.`)
    : Object.hasOwn(PICTURES, name) ? only(`${name} bir resmin adı, başına Image yazılır: Image.${name}`, `${name} is the name of a picture, with Image in front of it: Image.${name}`) : undefined;

export const noPicture = (name: string): Text => only(`Image içinde ${name} adında bir resim yok. Bütün adları print(dir(Image)) yazar, kendi resmini Image("09090:99999:99999:09990:00900") ile çizersin.`, `Image has no picture called ${name}. print(dir(Image)) lists all names, and Image("09090:99999:99999:09990:00900") draws one of your own.`);

const BOARD = 'from microbit import *';
/** Names that people use without importing them, and the line that is missing. */
const PLACES: Record<string, string> = Object.fromEntries('display Image button_a button_b accelerometer compass microphone speaker Sound SoundEvent running_time temperature set_volume run_every scale i2c spi uart pin_logo pin_speaker panic reset sleep'.split(' ').map((n) => [n, BOARD]));
const MORE: Record<string, string> = {
  randint: 'from random import randint', choice: 'from random import choice', sqrt: 'from math import sqrt', pi: 'from math import pi', NeoPixel: 'from neopixel import NeoPixel', deep_sleep: 'import power', SoundEffect: 'import audio', AudioFrame: 'import audio',
  sleep_ms: 'from time import sleep_ms', sleep_us: 'from time import sleep_us', ticks_ms: 'from time import ticks_ms', ticks_us: 'from time import ticks_us', ticks_diff: 'from time import ticks_diff', time_pulse_us: 'from machine import time_pulse_us',
};
export const placeAtSchool = (name: string): string | undefined => (PIN.test(name) ? BOARD : Object.hasOwn(PLACES, name) ? PLACES[name] : Object.hasOwn(MORE, name) ? MORE[name] : undefined);

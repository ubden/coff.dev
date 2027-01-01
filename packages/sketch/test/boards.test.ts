import { describe, expect, it, vi } from 'vitest';
import { boardOf, build } from '../src/index.ts';
import { load as itemOf } from '../../project/test/desk.ts';

const names = (id: string) => boardOf(itemOf(id))!.names;
const lines = (id: string) => boardOf(itemOf(id))!.chip.uarts.map((u) => (u ? `${u.rx}/${u.tx}` : '-')).join(' ');
const problem = (id: string, code: string) => build(code, itemOf(id)).problem?.text.en;

it('tells each program when it was built, not when the first one was', () => {
  vi.useFakeTimers();
  const at = (time: Date) => {
    vi.setSystemTime(time);
    const { __DATE__, __TIME__ } = { ...boardOf(itemOf('arduino/uno-r3'))!.macros };
    return `${__DATE__} ${__TIME__}`;
  };
  expect([at(new Date(2027, 0, 5, 8, 0, 1)), at(new Date(2027, 11, 24, 18, 30))]).toEqual(['"Jan  5 2027" "08:00:01"', '"Dec 24 2027" "18:30:00"']);
  vi.useRealTimers();
});

describe('the numbers and names of a board', () => {
  // As the pins_arduino.h of each Arduino core has them.
  it.each([
    ['arduino/nano-rp2040-connect', { LED_BUILTIN: 13, A0: 14, SDA: 18, SCL: 19, MOSI: 11, SS: 10 }],
    ['arduino/nano-r4', { LED_BUILTIN: 22, LEDR: 23, A0: 14, SDA: 18 }],
    ['arduino/mkr-wifi-1010', { LED_BUILTIN: 6, A0: 15, A6: 21, SDA: 11, SCL: 12, MOSI: 8 }],
    ['pjrc/teensy-4-1', { LED_BUILTIN: 13, A0: 14, A10: 24, A14: 38, A17: 41, SDA: 18 }],
    ['stmicroelectronics/nucleo-f446re', { LED_BUILTIN: 13, A0: 192, D14: 14, SDA: 14, SCL: 15 }],
    ['wemos/d1-r32', { D2: 26, D13: 18, LED_BUILTIN: 2, SDA: 21 }],
    ['wemos/c3-mini', { LED_BUILTIN: 29, RGB_BUILTIN: 29, SDA: 8, SCL: 10 }],
    ['deneyap/deneyap-kart-1a-v2', { LED_BUILTIN: 97, RGBLED: 97, A0: 4, SDA: 47, SCL: 21 }],
    ['unexpected-maker/feathers3', { LED_BUILTIN: 13, RGB_BUILTIN: 89, SDA: 8, SCL: 9 }],
    ['cytron/maker-nano-rp2040', { LED_BUILTIN: 2, SDA: 0, SCL: 1 }],
    ['stmicroelectronics/nucleo-f767zi', { LED_BUILTIN: 33, A0: 192, PB7: 73, PC13: 75, SDA: 14 }],
    ['stmicroelectronics/nucleo-l432kc', { LED_BUILTIN: 13, A0: 192, A7: 199, SDA: 4, SCL: 5 }],
    ['generic/maple-mini', { LED_BUILTIN: 33, SDA: 15, SCL: 16, MOSI: 4 }],
    ['dfrobot/dfrduino-mega2560', { LED_BUILTIN: 13, A0: 54, A15: 69, SDA: 20 }],
    ['adafruit/feather-m0-express', { LED_BUILTIN: 13, A0: 14, SDA: 26, SCL: 27, SS: 16 }],
    ['adafruit/feather-nrf52840-express', { LED_BUILTIN: 3, A0: 14, SDA: 22, SCL: 23 }],
    ['adafruit/itsybitsy-rp2040', { LED_BUILTIN: 11, A0: 26, SDA: 24, SCL: 25 }],
    ['adafruit/kb2040', { D4: 4, SDA: 12, SCL: 13, MOSI: 19 }],
    ['adafruit/qt-py-esp32-s3', { RGB_BUILTIN: 88, A0: 18, SDA: 7, SCL: 6, SS: 42 }],
    ['seeed/xiao-ra4m1', { LED_BUILTIN: 19, A0: 0, SDA: 4 }],
    ['sparkfun/pro-micro-rp2040', { LED_BUILTIN: 25, SDA: 16, SCL: 17, SCK: 22 }],
    // The display on it is on 5 and 6, but the core does not know that.
    ['generic/esp32-c3-oled-042', { SDA: 8, SCL: 9 }],
    ['arduino/mkr-zero', { LED_BUILTIN: 32, A0: 15, SDA: 11, SCL: 12, SS: 4 }],
    ['arduino/zero', { LED_BUILTIN: 13, A0: 14, SDA: 20, SCL: 21, SS: 16 }],
    ['adafruit/trinket-m0', { LED_BUILTIN: 13, A0: 1, SDA: 0, SCL: 2 }],
    ['adafruit/fruit-jam', { LED_BUILTIN: 29, A0: 40, SDA: 20, RX: 9 }],
    ['nice-keyboards/nice-nano-v2', { LED_BUILTIN: 22, P0_06: 0, P1_07: 20, P0_13: 21, P0_15: 22, SDA: 6 }],
    ['sparkfun/esp32-thing', { LED_BUILTIN: 5, SS: 2, T0: 4, T9: 32, DAC1: 25 }],
    ['espressif/esp32-s2-devkitm-1', { LED_BUILTIN: 65, T1: 1, T14: 14, DAC2: 18 }],
    ['heltec/wifi-lora-32-v3', { LED_BUILTIN: 35, SDA: 41, SCL: 42, T7: 7 }],
    ['wemos/s3', { RGB_BUILTIN: 87, SDA: 42, SCL: 41 }],
    ['stmicroelectronics/nucleo-l031k6', { LED_BUILTIN: 13, A0: 192, SDA: 4, SCL: 5 }],
    ['cytron/motion-2350-pro', { LED_BUILTIN: 2, A0: 26, SDA: 16, MOSI: 7 }],
    ['wiznet/w5500-evb-pico', { LED_BUILTIN: 25, SDA: 4, SS: 17 }],
    ['pimoroni/pico-plus-2', { LED_BUILTIN: 25, A0: 40, A2: 42, SDA: 4, MOSI: 35 }],
  ])('%s', (id, wanted) => expect(names(id)).toMatchObject(wanted));

  it('knows the names that only one board has', () => {
    const uses = (id: string, name: string) => problem(id, `void setup() { pinMode(${name}, OUTPUT); }\nvoid loop() {}`);
    for (const [id, name] of [['m5stack/atom-lite', 'G26'], ['dfrobot/romeo-esp32-s3', 'M1_EN'], ['waveshare/esp32-s3-zero', 'D3'], ['cytron/maker-nano-rp2040', 'PIN_BUZZER'], ['generic/esp32-c6-supermini', 'D10'], ['sparkfun/thing-plus-esp32-s3', 'STAT_LED'], ['stmicroelectronics/stm32f4-discovery', 'LED_ORANGE'], ['weact/black-pill-f411ce', 'USER_BTN'], ['adafruit/feather-rp2040', 'D5'], ['m5stack/core-basic', 'G21']] as const) expect(uses(id, name), `${id} ${name}`).toBeUndefined();
    // The light of this board hangs on no name. The Blink example of Arduino fails on the real one, too.
    expect(uses('waveshare/rp2040-zero', 'LED_BUILTIN')).toContain('LED_BUILTIN');
  });
});

describe('numbers and lines beside the usual ones', () => {
  it('counts the legs of a chip of ST as its core does', () => {
    const pins = (id: string, ...n: number[]) => n.map((x) => boardOf(itemOf(id))!.ids.get(x)?.[0]).join(' ');
    // variant_BLACKPILL_F411CE.cpp, variant_PILL_F103Cx.cpp and variant_DISCO_F407VG.cpp.
    expect(pins('weact/black-pill-f411ce', 0, 13, 16, 31)).toBe('PA0 PA13 PB0 PC13');
    expect(pins('generic/blue-pill-f103c8', 0, 7, 17, 20, 30)).toBe('PB9 PA15 PC13 PA0 PB10');
    expect(pins('stmicroelectronics/stm32f4-discovery', 0, 13, 19)).toBe('PC0 PB10 PD14');
    expect(names('weact/black-pill-f411ce')).toMatchObject({ D31: boardOf(itemOf('weact/black-pill-f411ce'))!.names['PC13'] });
  });

  it('knows where Wire1 is', () => {
    const second = (id: string) => Object.entries(boardOf(itemOf(id))!.chip.lines).flatMap(([k, n]) => (/^(sda|scl)1$/.test(k) ? [n] : [])).join('/');
    expect(second('raspberry-pi/pico')).toBe('26/27');
    expect(second('adafruit/qt-py-rp2040')).toBe('22/23');
    expect(second('seeed/xiao-rp2040')).toBe('');
    // The Qwiic ports.
    expect([second('arduino/uno-r4-wifi'), second('arduino/nano-r4')]).toEqual(['27/26', '27/26']);
    expect([26, 27].map((n) => boardOf(itemOf('arduino/uno-r4-wifi'))!.ids.get(n)?.[0])).toEqual(['QWIIC_SCL', 'QWIIC_SDA']);
    expect(second('espressif/esp32-devkitc-v4')).toBe('');
    expect(second('cytron/maker-pi-rp2040')).toBe('2/3');
  });

  it('knows the second number of a pin that hangs on two legs of the chip', () => {
    // On this board GPIO25 and GPIO36 end at the same hole.
    const { ids, chip } = boardOf(itemOf('m5stack/stickc-plus2'))!;
    expect([ids.get(36), chip.pins.get(36)!.analog, chip.pins.get(36)!.dac]).toEqual([ids.get(25), true, false]);
  });

  it('measures on the Pico Plus 2 only with the names of the analog pins', () => {
    const { ids, chip } = boardOf(itemOf('pimoroni/pico-plus-2'))!;
    expect([ids.get(40), chip.pins.get(40)!.analog, chip.pins.get(26)!.analog]).toEqual([['GP26'], true, false]);
  });
});

describe('the serial lines of a board', () => {
  it.each([
    // Serial goes over a USB chip on the first two pins.
    ['espressif/esp32-devkitc-v4', '3/1 26/27 4/25'],
    ['espressif/esp32-s3-devkitc-1', '44/43 15/16 19/20'],
    ['generic/nodemcu-32s', '3/1 26/27 4/25'],
    ['arduino/nano', '0/1'],
    // Serial is the USB port of the chip, the pins are a line of their own.
    ['arduino/nano-33-iot', '- 0/1'],
    ['arduino/nano-r4', '- 0/1'],
    ['wemos/s2-mini', '- 4/5 37/39'],
    ['adafruit/metro-esp32-s3', '- 41/40 41/40'],
    ['adafruit/feather-esp32-s3', '- 38/39 19/20 -'],
    ['adafruit/huzzah32-feather', '- 16/17 4/25'],
    ['dfrobot/beetle-rp2040', '- 29/28 5/4'],
    ['dfrobot/dfrduino-mega2560', '0/1 19/18 17/16 15/14'],
    ['generic/maple-mini', '25/26'],
    // RX and TX of this board belong to its second line.
    ['adafruit/qt-py-rp2040', '- 29/28 5/20'],
    ['pjrc/teensy-4-1', '- 0/1 7/8 15/14 16/17 21/20 25/24 28/29 34/35'],
    // The usual pins of Serial1 are not on this board.
    ['seeed/xiao-esp32s3', '- - - 44/43'],
  ])('%s', (id, wanted) => expect(lines(id)).toBe(wanted));

  it('leaves the other lines of a Nucleo to the program', () => {
    const uses = (id: string, first: string) => problem(id, `${first}\nvoid setup() { Serial1.begin(9600); }\nvoid loop() {}`);
    expect(uses('stmicroelectronics/nucleo-g431rb', '')).toContain('HardwareSerial Serial1(D0, D1);');
    expect(uses('stmicroelectronics/nucleo-f411re', '')).toContain('HardwareSerial Serial1(D2, D8);');
    expect(uses('stmicroelectronics/nucleo-g431rb', 'HardwareSerial Serial1(D0, D1);')).toBeUndefined();
  });

  it('has Serial0 only where Serial is the USB port of an ESP32', () => {
    const zero = 'void setup() { Serial0.begin(9600); }\nvoid loop() {}';
    expect(problem('seeed/xiao-esp32s3', zero)).toBeUndefined();
    expect(problem('espressif/esp32-devkitc-v4', zero)).toContain('Serial0');
    expect(problem('arduino/nano-r4', zero)).toContain('Serial0');
  });
});

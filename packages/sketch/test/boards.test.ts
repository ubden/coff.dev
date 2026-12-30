import { describe, expect, it } from 'vitest';
import { boardOf, build } from '../src/index.ts';
import { load as itemOf } from '../../project/test/desk.ts';

const names = (id: string) => boardOf(itemOf(id))!.names;
const lines = (id: string) => boardOf(itemOf(id))!.chip.uarts.map((u) => (u ? `${u.rx}/${u.tx}` : '-')).join(' ');
const problem = (id: string, code: string) => build(code, itemOf(id)).problem?.text.en;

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
  ])('%s', (id, wanted) => expect(names(id)).toMatchObject(wanted));

  it('knows the names that only one board has', () => {
    const uses = (id: string, name: string) => problem(id, `void setup() { pinMode(${name}, OUTPUT); }\nvoid loop() {}`);
    for (const [id, name] of [['m5stack/atom-lite', 'G26'], ['dfrobot/romeo-esp32-s3', 'M1_EN'], ['waveshare/esp32-s3-zero', 'D3'], ['cytron/maker-nano-rp2040', 'PIN_BUZZER'], ['generic/esp32-c6-supermini', 'D10']] as const) expect(uses(id, name), `${id} ${name}`).toBeUndefined();
    // The light of this board hangs on no name. The Blink example of Arduino fails on the real one, too.
    expect(uses('waveshare/rp2040-zero', 'LED_BUILTIN')).toContain('LED_BUILTIN');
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
    ['pjrc/teensy-4-1', '- 0/1 7/8 15/14 16/17 21/20 25/24 28/29 34/35'],
    // The usual pins of Serial1 are not on this board.
    ['seeed/xiao-esp32s3', '- - - 44/43'],
  ])('%s', (id, wanted) => expect(lines(id)).toBe(wanted));

  it('has Serial0 only where Serial is the USB port of an ESP32', () => {
    const zero = 'void setup() { Serial0.begin(9600); }\nvoid loop() {}';
    expect(problem('seeed/xiao-esp32s3', zero)).toBeUndefined();
    expect(problem('espressif/esp32-devkitc-v4', zero)).toContain('Serial0');
    expect(problem('arduino/nano-r4', zero)).toContain('Serial0');
  });
});

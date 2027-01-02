import { describe, expect, it, test } from 'vitest';
import { keyFor, UsbHost } from '../src/usb-host.ts';
import { load } from '../../project/test/desk.ts';
import { build } from '../src/index.ts';
import { Trial } from './show.ts';

/** Runs a program on a board and gives the computer it is plugged into. */
function plugged(board: string, source: string, seconds = 2) {
  const t = new Trial({ u: board }, [], source);
  t.run(seconds);
  return { t, notes: t.notes, host: t.rig.controllers[0]!.computer! };
}
const sketch = (head: string, setup: string, loop = '') => `${head}\nvoid setup() {\n${setup}\n}\nvoid loop() {\n${loop}\n}`;
const LEONARDO = 'arduino/leonardo';
const S3 = 'espressif/esp32-s3-devkitc-1';
const ESP = 'espressif/esp32-devkitc-v4';

/** Presses signs one after the other. */
function typing(host: UsbHost, words: string, at = 1): void {
  for (const sign of words) {
    const [key, shift] = keyFor(sign)!;
    host.report(shift ? 2 : 0, [key], at);
    host.report(0, [], at);
  }
}

describe('the computer', () => {
  it('writes what comes, and moves in the text', () => {
    const h = new UsbHost();
    typing(h, 'Hi, you!\nA_b');
    expect(h.text).toBe('Hi, you!\nA_b');
    for (const key of [0x52, 0x4a]) (h.report(0, [key], 2), h.report(0, [], 2));
    typing(h, '>');
    for (const key of [0x4d, 0x2a]) (h.report(0, [key], 2), h.report(0, [], 2));
    expect(h.text).toBe('>Hi, you\nA_b');
    for (const key of [0x51, 0x4a, 0x4c]) (h.report(0, [key], 2), h.report(0, [], 2));
    expect(h.text).toBe('>Hi, you\n_b');
  });
  it('has a Turkish keyboard on which the same keys write other letters', () => {
    const h = new UsbHost();
    h.layout = 'tr';
    typing(h, "I;'[]i/");
    expect(h.text).toBe('Işiğüı.');
  });
  it('knows Ctrl+A, C, X and V', () => {
    const h = new UsbHost();
    typing(h, 'ab');
    for (const key of [4, 6, 0x19, 0x19]) (h.report(1, [key], 2), h.report(0, [], 2));
    expect(h.text).toBe('abab');
    expect(h.strokes.map((s) => [s.en, s.times])).toEqual([['Ctrl+A', 1], ['Ctrl+C', 1], ['Ctrl+V', 2]]);
  });
  it('repeats a key that stays down, and turns letters with Caps Lock', () => {
    const h = new UsbHost();
    h.report(0, [4], 1);
    h.tend(1.49);
    expect(h.text).toBe('a');
    h.tend(1.51 + 3 / 30);
    expect(h.text).toBe('aaaaa');
    h.report(0, [], 1.62);
    h.tend(5);
    (h.report(0, [0x39], 6), h.report(0, [], 6));
    typing(h, 'a1', 6);
    expect(h.text).toBe('aaaaaA1');
  });
  it('opens the start menu with the Windows key alone', () => {
    const h = new UsbHost();
    (h.report(8, [], 1), h.report(8, [0x15], 1), h.report(0, [], 1), h.report(8, [], 1), h.report(0, [], 1));
    expect(h.strokes.map((s) => s.en)).toEqual(['Windows+R', 'Windows']);
  });
  it('draws while the left button is down, and keeps the pointer on the screen', () => {
    const h = new UsbHost();
    (h.slide(1, 10, 5), h.slide(1, 10, 5), h.slide(0, 0, 0), h.slide(0, -3000, 0), h.slide(2, 0, 0), h.slide(0, 0, 0, -2));
    expect(h.lines).toEqual([[[640, 360], [650, 365], [660, 370]]]);
    expect([h.pointer, h.clicks, h.wheel]).toEqual([[0, 370], { left: 1, right: 1, middle: 0 }, -2]);
  });
});

describe('Keyboard.h and Mouse.h', () => {
  it('write, press shortcuts and move on a Leonardo', () => {
    const { host, notes } = plugged(LEONARDO, sketch('#include <Keyboard.h>\n#include <Mouse.h>', `Keyboard.begin(); Mouse.begin(); delay(1000);
      Keyboard.println("Hello, World!"); Keyboard.print(42); Keyboard.write(65);
      Keyboard.press(KEY_LEFT_CTRL); Keyboard.press('s'); Keyboard.releaseAll();
      Keyboard.press(KEY_F5); Keyboard.release(KEY_F5);
      Mouse.move(40, -20); Mouse.move(0, 0, 1); Mouse.click(); Mouse.press(MOUSE_RIGHT); if (Mouse.isPressed(MOUSE_RIGHT)) Mouse.release(MOUSE_RIGHT);`));
    expect(host.text).toBe('Hello, World!\n42A');
    expect(host.strokes.map((s) => s.en)).toEqual(['Ctrl+S', 'F5']);
    expect([host.pointer, host.clicks, host.wheel]).toEqual([[680, 340], { left: 1, right: 1, middle: 0 }, 1]);
    expect(notes).toEqual([]);
  });
  test.each(['raspberry-pi/pico', 'arduino/mkr-zero', 'arduino/uno-r4-minima', 'arduino/uno-r4-wifi', 'sparkfun/pro-micro-5v', 'adafruit/macropad-rp2040', 'seeed/xiao-samd21', 'seeed/xiao-ra4m1'])('work on %s', (board) => {
    const { host, notes } = plugged(board, sketch('#include "Keyboard.h"', 'Keyboard.begin(KeyboardLayout_en_US); delay(1000); Keyboard.print(F("ok"));'));
    expect([host.text, notes]).toEqual(['ok', []]);
  });
  it('lose what comes before the computer knows the board', () => {
    const { host, notes } = plugged(LEONARDO, sketch('#include <Keyboard.h>', 'Keyboard.begin(); Keyboard.print("gone"); delay(1000); Keyboard.print("here");'));
    expect(host.text).toBe('here');
    expect(notes.join()).toMatch(/hid early|delay\(1000\)/);
  });
  it('have only room for six keys, and repeat one that stays down', () => {
    const { host, t } = plugged(LEONARDO, sketch('#include <Keyboard.h>', `Keyboard.begin(); Serial.begin(9600); delay(1000);
      int n = 0; for (char c = 'a'; c <= 'h'; c++) n += Keyboard.press(c);
      Keyboard.releaseAll(); Keyboard.print("|"); Keyboard.press('x'); delay(600); Keyboard.releaseAll(); Serial.println(n);`), 3);
    expect(host.text).toMatch(/^abcdef\|xx+$/);
    expect(t.text.trim()).toBe('6');
  });
  it('say that letters beyond English need something else', () => {
    const { notes } = plugged(LEONARDO, sketch('#include <Keyboard.h>', 'Keyboard.begin(); delay(1000); Keyboard.print("çay");'));
    expect(notes.join()).toMatch(/English keyboard|İngilizce klavye/);
  });
  it('name the boards that can, on a board that cannot', () => {
    const says = (board: string, head: string) => build(sketch(head, ''), load(board)).problem!.text!;
    expect(says('arduino/uno-r3', '#include <Keyboard.h>').en).toContain('Leonardo');
    expect(says(ESP, '#include <Mouse.h>').en).toContain('BleMouse.h');
    expect(says(S3, '#include <Keyboard.h>').en).toContain('USBHIDKeyboard');
    expect(says(ESP, '#include <USBHIDKeyboard.h>').en).toContain('BleKeyboard.h');
    expect(says('espressif/esp32-s2-devkitm-1', '#include <BleKeyboard.h>').en).toContain('USBHIDKeyboard.h');
    expect(says('raspberry-pi/pico', '#include <HID-Project.h>').en).toContain('ATmega32U4');
  });
});

describe('boards that are no keyboard here', () => {
  const begin = sketch('#include <Keyboard.h>', 'Keyboard.begin();');
  it.each([
    ['arduino/uno-r3', /This board cannot be a keyboard/],
    ['arduino/nano-33-ble', /The real board can be a keyboard/],
    ['arduino/nano-33-iot', undefined],
  ])('%s', (board, words) => {
    const go = () => new Trial({ u: board }, [], begin);
    if (words) expect(go).toThrow(words);
    else expect(go).not.toThrow();
  });
  it('names the layout that is there', () => {
    expect(() => new Trial({ u: LEONARDO }, [], sketch('#include <Keyboard.h>', 'Keyboard.begin(KeyboardLayout_de_DE);'))).toThrow(/only knows the American keyboard/);
  });
});

describe('the other libraries', () => {
  it('an ESP32-S3 is a keyboard, a mouse and has keys for sound', () => {
    const { host, notes } = plugged(S3, sketch('#include "USB.h"\n#include "USBHIDKeyboard.h"\n#include "USBHIDMouse.h"\n#include "USBHIDConsumerControl.h"\nUSBHIDKeyboard Keyboard; USBHIDMouse Mouse; USBHIDConsumerControl Media;', `Keyboard.begin(); Mouse.begin(); Media.begin(); USB.begin(); delay(1000);
      Keyboard.println("S3"); Mouse.move(5, 5); Mouse.click(MOUSE_LEFT); Media.press(CONSUMER_CONTROL_VOLUME_INCREMENT); Media.release(); Media.press(CONSUMER_CONTROL_PLAY_PAUSE); Media.release();`));
    expect([host.text, host.pointer, host.clicks.left, host.volume, host.playing]).toEqual(['S3\n', [645, 365], 1, 52, true]);
    expect(notes.join()).toMatch(/USB-OTG/);
  });
  it('and nothing at all without USB.begin()', () => {
    const { host, notes } = plugged(S3, sketch('#include "USB.h"\n#include "USBHIDKeyboard.h"\nUSBHIDKeyboard Keyboard;', 'Keyboard.begin(); delay(1000); Keyboard.print("no");'));
    expect(host.text).toBe('');
    expect(notes.join()).toMatch(/USB\.begin/);
  });
  it('an ESP32 is a keyboard over Bluetooth once it is connected', () => {
    const { host, t } = plugged(ESP, sketch('#include <BleKeyboard.h>\nBleKeyboard bleKeyboard("Coff", "Coff", 90);', 'Serial.begin(115200); bleKeyboard.begin(); Serial.println(bleKeyboard.isConnected());', `if (!bleKeyboard.isConnected()) return;
      static bool done; if (done) return; done = true; Serial.println("on");
      bleKeyboard.print("air"); bleKeyboard.write(KEY_RETURN); bleKeyboard.write(KEY_MEDIA_VOLUME_DOWN); bleKeyboard.write(KEY_MEDIA_MUTE);
      bleKeyboard.press(KEY_LEFT_GUI); bleKeyboard.press('l'); bleKeyboard.releaseAll();`), 3);
    expect(t.text.split(/\s+/).slice(-2)).toEqual(['0', 'on']);
    expect([host.text, host.volume, host.muted]).toEqual(['air\n', 48, true]);
    expect(host.strokes.map((s) => s.en)).toEqual(['Volume down', 'Mute', 'Windows+L']);
  });
  it('a mouse over Bluetooth', () => {
    const { host } = plugged(ESP, sketch('#include <BleMouse.h>\nBleMouse mouse;', 'mouse.begin();', 'if (mouse.isConnected()) { mouse.move(0, 1); delay(20); }'), 2.5);
    expect(host.pointer[1]).toBeGreaterThan(395);
  });
  it('HID-Project on a Pro Micro counts its keys in another way', () => {
    const { host, notes } = plugged('sparkfun/pro-micro-5v', sketch('#include <HID-Project.h>', `Consumer.begin(); Keyboard.begin(); delay(1000);
      Consumer.write(MEDIA_VOLUME_UP); Consumer.write(MEDIA_NEXT); Keyboard.print("x"); Keyboard.write(KEY_Z); Keyboard.press(KEY_LEFT_ALT); Keyboard.press(KEY_TAB); Keyboard.releaseAll();`));
    expect([host.text, host.volume]).toEqual(['xz', 52]);
    expect(host.strokes.map((s) => s.en)).toEqual(['Volume up', 'Next track', 'Alt+Tab']);
    expect(notes).toEqual([]);
  });
});

test('the page outlives a reset, and a key that was down does not', () => {
  const t = new Trial({ u: LEONARDO }, [], sketch('#include <Keyboard.h>', 'Keyboard.begin(); delay(1000); Keyboard.press(\'a\');'));
  t.run(1.2);
  const [c] = t.rig.controllers;
  c!.reset();
  t.run(0.9);
  expect(c!.computer!.text).toBe('a');
});

describe('what a program can ask for', () => {
  const asks = (board: string, name: string) => {
    const t = new Trial({ u: board }, [], sketch('', `Serial.begin(115200);\n#if defined(${name})\nSerial.println("yes");\n#else\nSerial.println("no");\n#endif`));
    t.run(0.2);
    return t.text.trim();
  };
  test.each([
    ['arduino/mkr-zero', '__SAMD21G18A__'], ['arduino/mkr-zero', 'USE_ARDUINO_MKR_PIN_LAYOUT'], ['adafruit/trinket-m0', '__SAMD21E18A__'], ['arduino/uno-r4-wifi', 'ARDUINO_ARCH_RENESAS'], ['arduino/nano-33-ble', 'ARDUINO_ARCH_MBED'],
    ['adafruit/feather-nrf52840-express', 'ARDUINO_ARCH_NRF52'], ['pjrc/teensy-4-1', '__IMXRT1062__'], ['generic/blue-pill-f103c8', 'STM32F103xB'], ['generic/blue-pill-f103c8', 'ARDUINO_BLUEPILL_F103C8'], ['stmicroelectronics/nucleo-f411re', 'STM32F411xE'],
    ['stmicroelectronics/nucleo-g0b1re', 'STM32G0B1xx'], ['stmicroelectronics/nucleo-f767zi', 'ARDUINO_NUCLEO_F767ZI'], ['stmicroelectronics/nucleo-l432kc', 'STM32L4xx'], ['arduino/nano-every', 'ARDUINO_ARCH_MEGAAVR'], ['raspberry-pi/pico', '__arm__'],
  ])('%s is %s', (board, name) => expect(asks(board, name)).toBe('yes'));
  it('the Nano Every is not of the other kind', () => expect(asks('arduino/nano-every', 'ARDUINO_ARCH_AVR')).toBe('no'));
});

describe('usb.device of MicroPython', () => {
  const played = (board: string, source: string, seconds = 3) => {
    const t = new Trial({ u: board }, [], source, 'python');
    t.run(seconds);
    return { text: t.text, notes: t.notes, host: t.board.computer };
  };
  const HEAD = 'import time\nimport usb.device\nfrom usb.device.keyboard import KeyboardInterface, KeyCode, LEDCode\n';
  test.each(['raspberry-pi/pico', S3])('writes on the computer: %s', (board) => {
    const { host, notes, text } = played(board, `${HEAD}k = KeyboardInterface()
usb.device.get().init(k, builtin_driver=True)
while not k.is_open():
    time.sleep_ms(100)
def press(*keys):
    print(k.send_keys(keys))
    k.send_keys(())
press(KeyCode.LEFT_SHIFT, KeyCode.H)
press(KeyCode.I)
press(KeyCode.LEFT_CTRL, KeyCode.C)
press(*range(4, 12))`);
    expect([host!.text, text.split('\n').slice(0, 4)]).toEqual(['Hi', ['True', 'True', 'True', 'True']]);
    expect(host!.strokes.map((s) => s.en)).toEqual(['Ctrl+C']);
    expect(notes).toEqual([]);
  });
  it('moves the pointer', () => {
    const { host } = played('raspberry-pi/pico', `import time, usb.device
from usb.device.mouse import MouseInterface
m = MouseInterface()
usb.device.get().init(m, builtin_driver=True)
time.sleep(1)
m.click_left(True)
m.move_by(100, -20)
m.click_left(False)
try:
    m.move_by(200, 0)
except ValueError as e:
    print(e)`);
    expect([host!.pointer, host!.clicks.left, host!.lines.length]).toEqual([[740, 340], 1, 1]);
  });
  it('says what is missing', () => {
    expect(played('raspberry-pi/pico', `${HEAD}k = KeyboardInterface()\ntime.sleep(1)\nprint(k.send_keys([KeyCode.A]))`).notes.join()).toMatch(/init\(/);
    expect(played('raspberry-pi/pico', `${HEAD}k = KeyboardInterface()\nusb.device.get().init(k)\nprint(k.send_keys([KeyCode.A]))`).notes.join()).toMatch(/builtin_driver=True.*is_open/);
    expect(() => played(ESP, `${HEAD}usb.device.get().init(KeyboardInterface())`)).toThrow(/ESP32-S2/);
  });
});

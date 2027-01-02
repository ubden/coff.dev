import { printing, takes } from '../core.ts';
import type { Functions, LibClass, Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { keyFor, type UsbHost } from '../usb-host.ts';

/**
 * A board that is a keyboard or a mouse for the computer it is plugged into: Keyboard.h, Mouse.h and HID-Project.h over the USB port of the chip,
 * USBHIDKeyboard.h and its neighbours on the ESP32-S2 and S3, BleKeyboard.h and BleMouse.h over Bluetooth.
 */

/** A computer needs a moment before it knows what was plugged in. What is sent before that is lost. In microseconds. */
const KNOWN = 500_000;
/** The computer asks for news once in a millisecond, and the library waits until it has taken them. */
const TURN = 1000;
/** A report has room for so many keys besides Ctrl, Shift, Alt and the Windows key. */
const ROOM = 6;

/** Who goes with the computer: what the program holds down, and since when it is known there. */
interface Line {
  /** Microsecond at which the computer knows it. Undefined: the program has not begun yet. */
  from: number | undefined;
  modifiers: number;
  keys: number[];
  buttons: number;
}

/** What all of them share: whether the computer is listening. */
abstract class Hid {
  private readonly lines = new WeakMap<Machine, Line>();
  /** Works without `begin`, as the one in the core of an AVR does. */
  protected readonly early: boolean;
  constructor(early: boolean) {
    this.early = early;
  }
  protected of(m: Machine): Line {
    let line = this.lines.get(m);
    if (!line) this.lines.set(m, (line = { from: this.early ? KNOWN : undefined, modifiers: 0, keys: [], buttons: 0 }));
    return line;
  }
  begin(m: Machine): void {
    takes(m, 20, 200);
    const line = this.of(m);
    line.from ??= Math.max(KNOWN, this.meets(m));
    const host = m.world.host!();
    if (this instanceof Mouse) host.mouse = true;
    else host.keyboard = true;
  }
  /** When the computer has found it. */
  protected meets(m: Machine): number {
    return Math.min(m.time, KNOWN);
  }
  end(m: Machine): void {
    this.of(m).from = undefined;
  }
  connected(m: Machine): boolean {
    const { from } = this.of(m);
    return from !== undefined && m.time >= from;
  }
  /** The computer, if it takes what comes now. */
  protected host(m: Machine): UsbHost | undefined {
    takes(m, TURN, TURN);
    if (this.connected(m)) return m.world.host!();
    this.lost(m);
    return undefined;
  }
  protected lost(m: Machine): void {
    if (this.of(m).from === undefined) m.world.note('hid begin', 'begin() yazılmadığı için bilgisayar bu kartı klavye ya da fare olarak tanımıyor.', 'The computer does not know this board as a keyboard or mouse, because begin() is missing.');
    else m.world.note('hid early', 'Bilgisayar yeni takılan kartı tanımadan önce gönderilen tuşlar kaybolur. setup() içinde önce delay(1000) ile bekle.', 'Keys that are sent before the computer knows the new board are lost. Wait in setup() first, with delay(1000).');
  }
}

/** Keyboard, whichever library it comes from. */
export class Keys extends Hid {
  /** Ctrl has the number 0x80 in the library of Arduino, other keys their number in the USB table and 0x88. */
  private find(code: number): { bits: number; key: number } | undefined {
    if (code >= 0x88) return { bits: 0, key: code - 0x88 };
    if (code >= 0x80) return { bits: 1 << (code - 0x80), key: 0 };
    const sign = code === 8 ? '' : String.fromCharCode(code);
    const found = code === 8 ? ([0x2a, false] as const) : keyFor(sign);
    return found && { bits: found[1] ? 2 : 0, key: found[0] };
  }
  private send(m: Machine): void {
    const line = this.of(m);
    this.host(m)?.report(line.modifiers, line.keys, m.time / 1e6);
  }
  /** Gives 1, or 0 when nothing could be pressed. */
  down(m: Machine, bits: number, key: number): number {
    const line = this.of(m);
    line.modifiers |= bits;
    if (key && !line.keys.includes(key)) {
      if (line.keys.length >= ROOM) return 0;
      line.keys.push(key);
    }
    this.send(m);
    return 1;
  }
  up(m: Machine, bits: number, key: number): number {
    const line = this.of(m);
    line.modifiers &= ~bits;
    line.keys = line.keys.filter((k) => k !== key);
    this.send(m);
    return 1;
  }
  press(m: Machine, code: number): number {
    const at = this.find(code & 255);
    return at ? this.down(m, at.bits, at.key) : 0;
  }
  release(m: Machine, code: number): number {
    const at = this.find(code & 255);
    return at ? this.up(m, at.bits, at.key) : 0;
  }
  releaseAll(m: Machine): void {
    const line = this.of(m);
    [line.modifiers, line.keys] = [0, []];
    this.send(m);
  }
  /** Each byte goes down and up again. */
  type(m: Machine, bytes: string): number {
    if (/[\x80-\xff]{2}/.test(bytes)) m.world.note('hid letters', 'Keyboard yalnız İngilizce klavyedeki harfleri yazar. ç, ğ, ı, ö, ş, ü gibi harflerin yerine bilgisayara başka tuşlar gider.', 'Keyboard only writes the letters of an English keyboard. For letters such as ç, ş or ü other keys go to the computer.');
    let sent = 0;
    for (const c of bytes) {
      const code = c.charCodeAt(0);
      // The sign that goes back to the start of a line has no key.
      if (code === 13) continue;
      sent += this.press(m, code);
      this.release(m, code);
    }
    return sent;
  }
  media(m: Machine, usage: number): void {
    this.host(m)?.media(usage);
  }
  /** A key for sound is pressed and let go. */
  tap(m: Machine, usage: number): void {
    this.media(m, usage);
    takes(m, TURN, TURN);
  }
}

export class Mouse extends Hid {
  move(m: Machine, x: number, y: number, wheel = 0): void {
    const fits = (v: number): number => Math.max(-127, Math.min(127, v));
    this.host(m)?.slide(this.of(m).buttons, fits(x), fits(y), fits(wheel));
  }
  press(m: Machine, bits: number): void {
    const line = this.of(m);
    if ((line.buttons | bits) !== line.buttons) this.set(m, line.buttons | bits);
  }
  release(m: Machine, bits: number): void {
    const line = this.of(m);
    if (line.buttons & bits) this.set(m, line.buttons & ~bits);
  }
  private set(m: Machine, buttons: number): void {
    this.of(m).buttons = buttons;
    this.host(m)?.slide(buttons, 0, 0);
  }
  click(m: Machine, bits: number): void {
    this.press(m, bits);
    this.release(m, bits);
  }
  holds(m: Machine, bits: number): number {
    return this.of(m).buttons & bits ? 1 : 0;
  }
}

/** Over Bluetooth the computer has to find it first. It has been paired before and comes by itself. */
class AirKeys extends Keys {
  protected override meets(m: Machine): number {
    return m.time + 1_500_000;
  }
  protected override lost(m: Machine): void {
    if (this.of(m).from === undefined) super.lost(m);
    else m.world.note('hid early', 'Bluetooth bağlantısı kurulmadan gönderilen tuşlar kaybolur. Göndermeden önce isConnected() ile bak.', 'Keys that are sent before Bluetooth is connected are lost. Ask isConnected() before you send.');
  }
}
class AirMouse extends Mouse {
  protected override readonly meets = AirKeys.prototype['meets'];
  protected override readonly lost = AirKeys.prototype['lost'];
}

const KEYBOARD: Functions = {
  ...printing<Keys>((m, k, bytes) => k.type(m, bytes)),
  'void begin()': (m: Machine, k: Keys) => k.begin(m),
  'void begin(const uint8_t* layout)': (m: Machine, k: Keys) => k.begin(m),
  'void end()': (m: Machine, k: Keys) => k.end(m),
  'size_t press(uint8_t key)': (m: Machine, k: Keys, code: number) => k.press(m, code),
  'size_t release(uint8_t key)': (m: Machine, k: Keys, code: number) => k.release(m, code),
  'void releaseAll()': (m: Machine, k: Keys) => k.releaseAll(m),
};
const MOUSE: Functions = {
  'void begin()': (m: Machine, x: Mouse) => x.begin(m),
  'void end()': (m: Machine, x: Mouse) => x.end(m),
  'void move(int x, int y, int8_t wheel = 0)': (m: Machine, s: Mouse, x: number, y: number, wheel: number) => s.move(m, x, y, wheel),
  'void click(uint8_t button = 1)': (m: Machine, s: Mouse, bits: number) => s.click(m, bits),
  'void press(uint8_t button = 1)': (m: Machine, s: Mouse, bits: number) => s.press(m, bits),
  'void release(uint8_t button = 1)': (m: Machine, s: Mouse, bits: number) => s.release(m, bits),
  'bool isPressed(uint8_t button = 1)': (m: Machine, s: Mouse, bits: number) => s.holds(m, bits),
};
/** Numbers of the keys in the library of Arduino, which the others took over. */
const row = (names: string, first: number): Record<string, number> => Object.fromEntries(names.split(' ').map((n, i) => [n, first + i]));
const NUMBERS: Record<string, number> = {
  ...row('KEY_LEFT_CTRL KEY_LEFT_SHIFT KEY_LEFT_ALT KEY_LEFT_GUI KEY_RIGHT_CTRL KEY_RIGHT_SHIFT KEY_RIGHT_ALT KEY_RIGHT_GUI', 0x80),
  ...row('KEY_RETURN KEY_ESC KEY_BACKSPACE KEY_TAB', 0xb0),
  ...row('KEY_CAPS_LOCK KEY_F1 KEY_F2 KEY_F3 KEY_F4 KEY_F5 KEY_F6 KEY_F7 KEY_F8 KEY_F9 KEY_F10 KEY_F11 KEY_F12', 0xc1),
  ...row('KEY_INSERT KEY_HOME KEY_PAGE_UP KEY_DELETE KEY_END KEY_PAGE_DOWN KEY_RIGHT_ARROW KEY_LEFT_ARROW KEY_DOWN_ARROW KEY_UP_ARROW', 0xd1),
  ...row('KEY_F13 KEY_F14 KEY_F15 KEY_F16 KEY_F17 KEY_F18 KEY_F19 KEY_F20 KEY_F21 KEY_F22 KEY_F23 KEY_F24', 0xf0),
};
const MORE: Record<string, number> = {
  ...row('KEY_PRINT_SCREEN KEY_SCROLL_LOCK KEY_PAUSE', 0xce),
  ...row('KEY_NUM_LOCK KEY_KP_SLASH KEY_KP_ASTERISK KEY_KP_MINUS KEY_KP_PLUS KEY_KP_ENTER KEY_KP_1 KEY_KP_2 KEY_KP_3 KEY_KP_4 KEY_KP_5 KEY_KP_6 KEY_KP_7 KEY_KP_8 KEY_KP_9 KEY_KP_0 KEY_KP_DOT', 0xdb),
  KEY_MENU: 0xed,
};
const BUTTONS = { MOUSE_LEFT: 1, MOUSE_RIGHT: 2, MOUSE_MIDDLE: 4 };

/** Which boards can be a keyboard over their cable. */
const own = (m: Record<string, string>): boolean => ['__AVR_ATmega32U4__', 'ARDUINO_ARCH_RP2040', 'ARDUINO_ARCH_SAMD', 'ARDUINO_ARCH_SAM', 'ARDUINO_ARCH_RENESAS'].some((k) => k in m);
const otg = (m: Record<string, string>): boolean => 'CONFIG_IDF_TARGET_ESP32S2' in m || 'CONFIG_IDF_TARGET_ESP32S3' in m;
/** Cores whose boards can do it in reality, with libraries that are not here. */
const LATER = ['ARDUINO_ARCH_MBED', 'ARDUINO_ARCH_NRF52', 'TEENSYDUINO', 'ARDUINO_ARCH_STM32'];
/** Why not, and what does the same there. */
function lacking(what: 'Keyboard' | 'Mouse'): NonNullable<Library['lacks']> {
  return (m) => {
    if (own(m)) return undefined;
    if (otg(m)) return { tr: `Bu kartta "${what}.h" yerine "USB.h" ile "USBHID${what}.h" var: USBHID${what} ${what}; yaz, setup() içinde ${what}.begin(); ve USB.begin(); çağır.`, en: `On this board "USB.h" and "USBHID${what}.h" take the place of "${what}.h": write USBHID${what} ${what}; and call ${what}.begin(); and USB.begin(); in setup().` };
    if (m['ESP32']) return { tr: `Bu çipin USB'si klavye ya da fare olamaz. Bluetooth ile olur: "Ble${what}.h". Kabloyla istersen ESP32-S2 ya da S3 taşıyan bir kart seç.`, en: `The USB port of this chip cannot be a keyboard or mouse. Bluetooth can: "Ble${what}.h". For a cable take a board with an ESP32-S2 or S3.` };
    if (LATER.some((k) => k in m)) return { tr: `Gerçeği klavye ya da fare olabilir ama Coff bu kartta henüz yapamaz. Denemek için Leonardo, Micro, Pro Micro, Pico, MKR ya da UNO R4 seç.`, en: `The real board can be a keyboard or mouse, but Coff cannot do it on this board yet. To try it take a Leonardo, Micro, Pro Micro, Pico, MKR or UNO R4.` };
    return { tr: `Bu kart bilgisayara klavye ya da fare olarak bağlanamaz. Leonardo, Micro, Pro Micro, Pico, MKR ve UNO R4 bağlanır.`, en: `This board cannot be a keyboard or mouse for the computer. A Leonardo, Micro, Pro Micro, Pico, MKR or UNO R4 can.` };
  };
}
const onlyOtg: NonNullable<Library['lacks']> = (m) =>
  otg(m) ? undefined : m['ESP32'] ? { tr: "Bu çipin USB'si klavye ya da fare olamaz, yalnız ESP32-S2 ve S3'ünki olur. Bluetooth ile olur: BleKeyboard.h, BleMouse.h.", en: 'The USB port of this chip cannot be a keyboard or mouse, only that of the ESP32-S2 and S3 can. Bluetooth can: BleKeyboard.h, BleMouse.h.' } : { tr: 'Bu kütüphane ESP32-S2 ve ESP32-S3 içindir. Bu kartta "Keyboard.h" ve "Mouse.h" kullan.', en: 'This library is for the ESP32-S2 and ESP32-S3. Use "Keyboard.h" and "Mouse.h" on this board.' };

/** The cable of an ESP32 speaks as a keyboard only after `USB.begin()`. */
const started = new WeakSet<Machine>();
class CableKeys extends Keys {
  override connected(m: Machine): boolean {
    return started.has(m) && super.connected(m);
  }
  protected override lost(m: Machine): void {
    if (started.has(m)) super.lost(m);
    else m.world.note('usb begin', 'USB.begin(); yazılmadığı için bilgisayar bu kartı klavye ya da fare olarak görmüyor.', 'The computer does not see this board as a keyboard or mouse, because USB.begin(); is missing.');
  }
}
class CableMouse extends Mouse {
  override readonly connected = CableKeys.prototype.connected;
  protected override readonly lost = CableKeys.prototype['lost'];
}
/** An S3 has two USB parts inside. The usual setting of the tools takes the one that only knows the serial monitor. */
function startUsb(m: Machine): number {
  takes(m, 200, 200);
  started.add(m);
  if (m.world.chip.model === 'esp32-s3') m.world.note('usb mode', "Gerçek kartta Arduino IDE'de Araçlar > USB Mode > USB-OTG (TinyUSB) seç. Yoksa bilgisayar yalnız seri hattı görür.", 'For the real board choose Tools > USB Mode > USB-OTG (TinyUSB) in the Arduino IDE. Otherwise the computer only sees a serial line.');
  return 1;
}

/** Keys for sound and films. They go down alone. */
class Consumer extends Keys {}
const CONSUMER: Functions = { 'void begin()': (m: Machine, c: Consumer) => c.begin(m), 'void end()': (m: Machine, c: Consumer) => c.end(m) };
const USAGES = { CONSUMER_CONTROL_SCAN_NEXT: 0xb5, CONSUMER_CONTROL_SCAN_PREVIOUS: 0xb6, CONSUMER_CONTROL_STOP: 0xb7, CONSUMER_CONTROL_PLAY_PAUSE: 0xcd, CONSUMER_CONTROL_MUTE: 0xe2, CONSUMER_CONTROL_VOLUME_INCREMENT: 0xe9, CONSUMER_CONTROL_VOLUME_DECREMENT: 0xea, CONSUMER_CONTROL_BRIGHTNESS_INCREMENT: 0x6f, CONSUMER_CONTROL_BRIGHTNESS_DECREMENT: 0x70, CONSUMER_CONTROL_CALCULATOR: 0x192, CONSUMER_CONTROL_LOCAL_BROWSER: 0x194, CONSUMER_CONTROL_EMAIL_READER: 0x18a, CONSUMER_CONTROL_SEARCH: 0x221, CONSUMER_CONTROL_HOME: 0x223, CONSUMER_CONTROL_BACK: 0x224 };

/** The bits that the library for Bluetooth gives these keys, one after the other. */
const AIR_MEDIA: [name: string, usage: number][] = [['NEXT_TRACK', 0xb5], ['PREVIOUS_TRACK', 0xb6], ['STOP', 0xb7], ['PLAY_PAUSE', 0xcd], ['MUTE', 0xe2], ['VOLUME_UP', 0xe9], ['VOLUME_DOWN', 0xea], ['WWW_HOME', 0x223], ['LOCAL_MACHINE_BROWSER', 0x194], ['CALCULATOR', 0x192], ['WWW_BOOKMARKS', 0x22a], ['WWW_SEARCH', 0x221], ['WWW_STOP', 0x226], ['WWW_BACK', 0x224], ['CONSUMER_CONTROL_CONFIGURATION', 0x183], ['EMAIL_READER', 0x18a]];
const airUsage = (value: number): number => AIR_MEDIA[Math.log2(value)]?.[1] ?? 0;
const ping: Functions = { 'bool isConnected()': (m: Machine, k: Keys | Mouse) => (k.connected(m) ? 1 : 0), 'void setBatteryLevel(uint8_t percent)': () => undefined, 'void setName(String name)': () => undefined };
const noAir: NonNullable<Library['lacks']> = (m) =>
  m['ESP32'] ? (m['COFF_HAS_BLE'] ? undefined : { tr: 'Bu karttaki çipte Bluetooth yok. Kabloyla klavye olabilir: "USBHIDKeyboard.h".', en: 'The chip on this board has no Bluetooth. It can be a keyboard over its cable: "USBHIDKeyboard.h".' }) : { tr: 'Bu kütüphane yalnız ESP32 içindir.', en: 'This library is for the ESP32 only.' };
const named = (make: () => unknown): Functions => ({ '()': make, '(String name)': make, '(String name, String maker)': make, '(String name, String maker, uint8_t battery)': make });

/** HID-Project counts keys as the USB table does, and has a kind of its own for them. */
const TABLE: Record<string, number> = {
  ...row([...'ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890'].map((c) => `KEY_${c}`).join(' '), 4),
  ...row('KEY_ENTER KEY_ESC KEY_BACKSPACE KEY_TAB KEY_SPACE KEY_MINUS KEY_EQUAL KEY_LEFT_BRACE KEY_RIGHT_BRACE KEY_BACKSLASH', 0x28), KEY_RETURN: 0x28,
  ...row('KEY_SEMICOLON KEY_QUOTE KEY_TILDE KEY_COMMA KEY_PERIOD KEY_SLASH KEY_CAPS_LOCK KEY_F1 KEY_F2 KEY_F3 KEY_F4 KEY_F5 KEY_F6 KEY_F7 KEY_F8 KEY_F9 KEY_F10 KEY_F11 KEY_F12 KEY_PRINT KEY_SCROLL_LOCK KEY_PAUSE KEY_INSERT KEY_HOME KEY_PAGE_UP KEY_DELETE KEY_END KEY_PAGE_DOWN KEY_RIGHT_ARROW KEY_LEFT_ARROW KEY_DOWN_ARROW KEY_UP_ARROW KEY_NUM_LOCK', 0x33),
  KEY_PRINTSCREEN: 0x46, ...row('KEY_RIGHT KEY_LEFT KEY_DOWN KEY_UP', 0x4f), KEY_MENU: 0x65, ...row('KEY_F13 KEY_F14 KEY_F15 KEY_F16 KEY_F17 KEY_F18 KEY_F19 KEY_F20 KEY_F21 KEY_F22 KEY_F23 KEY_F24', 0x68),
  ...row('KEY_LEFT_CTRL KEY_LEFT_SHIFT KEY_LEFT_ALT KEY_LEFT_GUI KEY_RIGHT_CTRL KEY_RIGHT_SHIFT KEY_RIGHT_ALT KEY_RIGHT_GUI', 0xe0), KEY_LEFT_WINDOWS: 0xe3, KEY_RIGHT_WINDOWS: 0xe7,
};
const split = (key: number): [bits: number, key: number] => (key >= 0xe0 ? [1 << (key - 0xe0), 0] : [0, key]);
const PROJECT_MEDIA = { MEDIA_FAST_FORWARD: 0xb3, MEDIA_REWIND: 0xb4, MEDIA_NEXT: 0xb5, MEDIA_PREVIOUS: 0xb6, MEDIA_PREV: 0xb6, MEDIA_STOP: 0xb7, MEDIA_PLAY_PAUSE: 0xcd, MEDIA_VOLUME_MUTE: 0xe2, MEDIA_VOL_MUTE: 0xe2, MEDIA_VOLUME_UP: 0xe9, MEDIA_VOL_UP: 0xe9, MEDIA_VOLUME_DOWN: 0xea, MEDIA_VOL_DOWN: 0xea, CONSUMER_BRIGHTNESS_UP: 0x6f, CONSUMER_BRIGHTNESS_DOWN: 0x70, CONSUMER_EMAIL_READER: 0x18a, CONSUMER_CALCULATOR: 0x192, CONSUMER_EXPLORER: 0x194, CONSUMER_BROWSER_HOME: 0x223, CONSUMER_BROWSER_BACK: 0x224 };
const list = (names: Record<string, number>): string => Object.entries(names).map(([n, v]) => `${n} = ${v}`).join(', ');
const medias = (kind: string, usage: (v: number) => number = (v) => v): Functions => ({
  [`size_t write(${kind} key)`]: (m: Machine, k: Keys, v: number) => (k.tap(m, usage(v)), 1),
  [`size_t press(${kind} key)`]: (m: Machine, k: Keys, v: number) => (k.media(m, usage(v)), 1),
  [`size_t release(${kind} key)`]: (m: Machine) => (takes(m, TURN, TURN), 1),
});
const PROJECT = (m: Record<string, string>): ReturnType<NonNullable<Library['lacks']>> => ('__AVR_ATmega32U4__' in m ? undefined : { tr: 'HID-Project yalnız Leonardo, Micro ve Pro Micro gibi ATmega32U4 taşıyan kartlar içindir.', en: 'HID-Project is for boards with an ATmega32U4 only, such as Leonardo, Micro and Pro Micro.' });

const cls = (make: Functions, methods: Functions): LibClass => ({ make, methods });

export const USB_KEYS: Record<string, Library> = {
  'Keyboard.h': { classes: { Keyboard_: cls({}, KEYBOARD) }, objects: { Keyboard: ['Keyboard_', () => new Keys(true)] }, constants: { ...NUMBERS, ...MORE }, code: 'const uint8_t KeyboardLayout_en_US[128] = {};', lacks: lacking('Keyboard') },
  'Mouse.h': { classes: { Mouse_: cls({}, MOUSE) }, objects: { Mouse: ['Mouse_', () => new Mouse(true)] }, constants: { ...BUTTONS, MOUSE_ALL: 7 }, lacks: lacking('Mouse') },
  'USB.h': {
    classes: { ESPUSB: cls({}, { 'bool begin()': startUsb, 'bool productName(String name)': () => 1, 'bool manufacturerName(String name)': () => 1, 'bool serialNumber(String name)': () => 1 }) },
    objects: { USB: ['ESPUSB', () => ({})] },
    lacks: onlyOtg,
  },
  'USBHIDKeyboard.h': { classes: { USBHIDKeyboard: cls({ '()': () => new CableKeys(false) }, KEYBOARD) }, constants: { ...NUMBERS, ...MORE, KEY_SPACE: 0x20 }, lacks: onlyOtg },
  'USBHIDMouse.h': { classes: { USBHIDMouse: cls({ '()': () => new CableMouse(false) }, MOUSE) }, constants: { ...BUTTONS, MOUSE_BACKWARD: 8, MOUSE_FORWARD: 16, MOUSE_ALL: 31 }, lacks: onlyOtg },
  'USBHIDConsumerControl.h': {
    classes: { USBHIDConsumerControl: cls({ '()': () => new CableKeys(false) }, { ...CONSUMER, 'size_t press(uint16_t key)': (m: Machine, k: Keys, usage: number) => (k.media(m, usage), 1), 'size_t release()': (m: Machine) => (takes(m, TURN, TURN), 1) }) },
    constants: USAGES,
    lacks: onlyOtg,
  },
  'BleKeyboard.h': {
    classes: { BleKeyboard: cls(named(() => new AirKeys(false)), { ...KEYBOARD, ...ping, ...medias('MediaKeyReport', airUsage) }) },
    code: `enum MediaKeyReport { ${AIR_MEDIA.map(([n], i) => `KEY_MEDIA_${n} = ${1 << i}`).join(', ')} };`,
    constants: { ...NUMBERS, KEY_PRTSC: 0xce, ...row('KEY_NUM_SLASH KEY_NUM_ASTERISK KEY_NUM_MINUS KEY_NUM_PLUS KEY_NUM_ENTER KEY_NUM_1 KEY_NUM_2 KEY_NUM_3 KEY_NUM_4 KEY_NUM_5 KEY_NUM_6 KEY_NUM_7 KEY_NUM_8 KEY_NUM_9 KEY_NUM_0 KEY_NUM_PERIOD', 0xdc) },
    lacks: noAir,
  },
  'BleMouse.h': { classes: { BleMouse: cls(named(() => new AirMouse(false)), { ...MOUSE, ...ping }) }, constants: { ...BUTTONS, MOUSE_BACK: 8, MOUSE_FORWARD: 16, MOUSE_ALL: 7 }, lacks: noAir },
  'HID-Project.h': {
    classes: {
      Keyboard_: cls({}, {
        ...KEYBOARD,
        'size_t write(KeyboardKeycode key)': (m: Machine, k: Keys, key: number) => (k.down(m, ...split(key)), k.up(m, ...split(key))),
        'size_t press(KeyboardKeycode key)': (m: Machine, k: Keys, key: number) => k.down(m, ...split(key)),
        'size_t release(KeyboardKeycode key)': (m: Machine, k: Keys, key: number) => k.up(m, ...split(key)),
      }),
      Mouse_: cls({}, MOUSE),
      Consumer_: cls({}, { ...CONSUMER, ...medias('ConsumerKeycode'), 'void releaseAll()': (m: Machine) => takes(m, TURN, TURN) }),
    },
    objects: { Keyboard: ['Keyboard_', () => new Keys(true)], BootKeyboard: ['Keyboard_', () => new Keys(true)], Mouse: ['Mouse_', () => new Mouse(true)], BootMouse: ['Mouse_', () => new Mouse(true)], Consumer: ['Consumer_', () => new Consumer(true)] },
    code: `enum KeyboardKeycode { ${list(TABLE)} };\nenum ConsumerKeycode { ${list(PROJECT_MEDIA)} };`,
    constants: { ...BUTTONS, MOUSE_ALL: 7 },
    lacks: PROJECT,
  },
};

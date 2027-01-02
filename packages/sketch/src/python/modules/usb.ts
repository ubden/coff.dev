import type { Runner } from '../runner.ts';
import { int, script, type Table } from '../native.ts';
import { hinted, NOT_IMPLEMENTED_ERROR, type Value } from '../value.ts';

/**
 * usb.device of MicroPython: a board that is a keyboard or a mouse for the computer it is plugged into. Names, numbers and order of calls are those of
 * usb-device, usb-device-keyboard and usb-device-mouse in https://github.com/micropython/micropython-lib.
 */

/** So long the computer needs to know a board that comes back as something else. In microseconds. */
const KNOWN = 500_000;
/** Microsecond at which the computer knows the board of this program. */
const met = new WeakMap<Runner, number>();
const open = (m: Runner): boolean => m.time >= (met.get(m) ?? Infinity);

function start(m: Runner, builtin: boolean): void {
  if (m.world.chip.family === 'esp32' && !/s[23]$/.test(m.world.chip.model)) hinted(NOT_IMPLEMENTED_ERROR, "Bu çipin USB'si klavye ya da fare olamaz. ESP32-S2, ESP32-S3 ya da Pico seç.", 'The USB port of this chip cannot be a keyboard or mouse. Take an ESP32-S2, an ESP32-S3 or a Pico.', 'no USB device');
  m.took(3000);
  met.set(m, m.time + KNOWN);
  if (!builtin) m.world.note('usb driver', 'Bu programdan sonra gerçek kart Thonny ile konuşamaz. Seri hattın da kalması için init() içine builtin_driver=True yaz.', 'After this program the real board no longer talks to Thonny. Write builtin_driver=True into init() to keep the serial line as well.');
}
/** Nothing goes out before the computer knows the board: the real one waits, and gives False. */
function sent(m: Runner): boolean {
  m.took(1000);
  if (open(m)) return true;
  if (met.has(m)) m.world.note('hid early', 'Bilgisayar kartı tanımadan önce gönderilen tuşlar kaybolur. Önce is_open() True olana kadar bekle.', 'Keys that are sent before the computer knows the board are lost. Wait first until is_open() gives True.');
  else m.world.note('hid begin', 'usb.device.get().init(...) yazılmadığı için bilgisayar bu kartı klavye ya da fare olarak tanımıyor.', 'The computer does not know this board as a keyboard or mouse, because usb.device.get().init(...) is missing.');
  return false;
}
/** Keys that go together in one message. */
const MOST = 6;
const TABLE: Table = {
  '_start(builtin)': (m: Runner, builtin: Value) => start(m, builtin === true),
  '_open()': (m: Runner) => open(m),
  '_keys(down)': (m: Runner, down: Value) => {
    let bits = 0;
    let keys: number[] = [];
    for (const k of (down as Value[]).map(int)) if (k < 0) bits |= -k;
    else if (k) keys.push(k);
    // With more keys than fit, the message only says that there are too many.
    if (keys.length > MOST) [bits, keys] = [0, []];
    if (!sent(m)) return false;
    const host = m.world.host!();
    host.keyboard = true;
    host.report(bits, keys, m.time / 1e6);
    return true;
  },
  '_slide(buttons, x, y)': (m: Runner, buttons: Value, x: Value, y: Value) => {
    if (!sent(m)) return false;
    const host = m.world.host!();
    host.mouse = true;
    host.slide(int(buttons), int(x), int(y));
    return true;
  },
};
const BOARDS = ['rp2040', 'esp32'];

script('usb', '', BOARDS);
script(
  'usb.device',
  `
class _Device:
    def __init__(self):
        self._itfs = []
        self._on = False
        self._driver = False

    def init(self, *itfs, **kwargs):
        self.active(False)
        self.config(*itfs, **kwargs)
        self.active(True)

    def config(self, *itfs, builtin_driver=False, **kwargs):
        if self._on:
            raise OSError(22)
        self._itfs = itfs
        self._driver = builtin_driver

    def active(self, optional_value=None):
        if optional_value is not None:
            if optional_value and not self._on:
                _start(bool(self._driver))
            self._on = bool(optional_value)
        return self._on


_inst = None


def get():
    global _inst
    if _inst is None:
        _inst = _Device()
    return _inst
`,
  BOARDS,
  TABLE,
);
const KEYS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((k, i) => [k, 4 + i] as const);
const NUMBERED = [...'1234567890'].map((k, i) => [`N${k}`, 30 + i] as const);
const PAD = [...'1234567890'].map((k, i) => [`KP_${k}`, 89 + i] as const);
const from = (first: number, names: string) => names.split(' ').map((k, i) => [k, first + i] as const);
const CODES = [
  ...KEYS, ...NUMBERED, ...from(40, 'ENTER ESCAPE BACKSPACE TAB SPACE MINUS EQUAL OPEN_BRACKET CLOSE_BRACKET BACKSLASH HASH SEMICOLON QUOTE GRAVE COMMA DOT SLASH CAPS_LOCK F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 F11 F12 PRINTSCREEN SCROLL_LOCK PAUSE INSERT HOME PAGEUP DELETE END PAGEDOWN RIGHT LEFT DOWN UP KP_NUM_LOCK KP_DIVIDE KP_MULTIPLY KP_MINUS KP_PLUS KP_ENTER'),
  ['KP_AT', 85] as const, ...PAD, ...'LEFT_CTRL LEFT_SHIFT LEFT_ALT LEFT_UI RIGHT_CTRL RIGHT_SHIFT RIGHT_ALT RIGHT_UI'.split(' ').map((k, i) => [k, -(1 << i)] as const),
];
script(
  'usb.device.keyboard',
  `
class KeyboardInterface:
    def __init__(self):
        self.numlock = False

    def on_led_update(self, led_mask):
        pass

    def is_open(self):
        return _open()

    def busy(self):
        return False

    def send_keys(self, down_keys, timeout_ms=100):
        return _keys(list(down_keys))


class KeyCode:
${CODES.map(([k, n]) => `    ${k} = ${n}`).join('\n')}


class LEDCode:
    NUM_LOCK = 1
    CAPS_LOCK = 2
    SCROLL_LOCK = 4
    COMPOSE = 8
    KANA = 16
`,
  BOARDS,
  TABLE,
);
script(
  'usb.device.mouse',
  `
class MouseInterface:
    def __init__(self, interface_str="MicroPython Mouse"):
        self._l = self._m = self._r = False

    def is_open(self):
        return _open()

    def busy(self):
        return False

    def send_report(self, dx=0, dy=0, timeout_ms=100):
        return _slide(self._l * 1 + self._r * 2 + self._m * 4, dx, dy)

    def click_left(self, down=True):
        self._l = bool(down)
        return self.send_report()

    def click_middle(self, down=True):
        self._m = bool(down)
        return self.send_report()

    def click_right(self, down=True):
        self._r = bool(down)
        return self.send_report()

    def move_by(self, dx, dy):
        if not -127 <= dx <= 127:
            raise ValueError("dx")
        if not -127 <= dy <= 127:
            raise ValueError("dy")
        return self.send_report(dx, dy)
`,
  BOARDS,
  TABLE,
);

# Boards that are a keyboard or a mouse

Some boards can tell the computer at the end of their cable that they are a keyboard or a mouse. A button then writes a text or presses Ctrl+C, a joystick moves the pointer, and a knob turns the sound up. No program has to be installed on the computer.

In Coff.dev the board does not touch your own computer. It types on a small one: once the program begins with the keyboard, the tab **Computer** appears next to the serial monitor. It shows the page with the text, the shortcuts and special keys, a screen with the pointer, and how loud the sound is. A mouse button that is held while the pointer moves draws a line, so that you can see where it went.

## Which board, which library

| Board | Arduino C++ | MicroPython |
|---|---|---|
| Leonardo, Micro, Pro Micro (ATmega32U4) | `Keyboard.h`, `Mouse.h`, `HID-Project.h` | |
| Pico and other boards with an RP2040 or RP2350 | `Keyboard.h`, `Mouse.h` | `usb.device` |
| MKR, Zero, Nano 33 IoT, XIAO SAMD21, UNO R4, XIAO RA4M1 | `Keyboard.h`, `Mouse.h` | |
| ESP32-S2, ESP32-S3 | `USB.h` with `USBHIDKeyboard.h`, `USBHIDMouse.h`, `USBHIDConsumerControl.h` | `usb.device` |
| ESP32, ESP32-C3, ESP32-S3 | `BleKeyboard.h`, `BleMouse.h`, over Bluetooth | |

An Uno, a Nano and a Mega cannot do it: another chip speaks with the computer there. Real Teensy, STM32 and nRF52 boards and the Nano 33 BLE can, but not in Coff.dev yet. CircuitPython with its `adafruit_hid` does not run here.

```cpp
#include <Keyboard.h>

void setup() {
  pinMode(2, INPUT_PULLUP);
  Keyboard.begin();
}

void loop() {
  if (digitalRead(2) == LOW) {
    Keyboard.press(KEY_LEFT_CTRL);
    Keyboard.press('c');
    Keyboard.releaseAll();
    delay(300);
  }
}
```

```python
import time
import usb.device
from usb.device.keyboard import KeyboardInterface, KeyCode

keyboard = KeyboardInterface()
usb.device.get().init(keyboard, builtin_driver=True)
while not keyboard.is_open():
    time.sleep_ms(50)
keyboard.send_keys([KeyCode.LEFT_CTRL, KeyCode.C])
keyboard.send_keys([])
```

On a real Pico the two modules are installed once: `mpremote mip install usb-device-keyboard usb-device-mouse`.

## What goes wrong on a real computer goes wrong here

- **A computer needs a moment.** Keys that are sent in the first half second after the cable went in are lost, over Bluetooth in the first second and a half. The program gets a hint.
- **Boards send keys, not letters.** `Keyboard.print("yz?")` presses the keys where these letters are on an American keyboard. A computer that is set to Turkish Q writes something else for `?`, `;` or `i`. Choose the layout in the tab and see what comes out. On the real boards `Keyboard.begin(KeyboardLayout_de_DE)` and its relatives are made for that; here they stop with a sentence, because only the American layout is built in.
- **Letters such as ç, ş or ü** are not on that keyboard. The board then presses other keys, and the program gets a hint.
- **A key that is not released stays down.** After `press()` comes `release()` or `releaseAll()`. A letter that is held is repeated like on a desk, after half a second and then about thirty times a second.
- **The pointer stops at the edge.** The screen is 1280 x 720 dots, and the pointer starts in the middle. One step of `Mouse.move()` is at most 127 dots.
- **Six keys and the modifiers** fit into one report. A seventh key is not sent.

A program that types in `setup()` or all the time is hard to get rid of on a real board: it also writes into the window in which you want to repair it. Let it wait for a button.

## Trying it in a terminal and in examples

[`coff check`](command-line.md) and the checks of [examples](lesson-format.md) know `typed` and `pointer`:

```json
{ "hold": { "copy": { "closed": [0] } }, "run": 0.2, "typed": ["Ctrl+A", "Ctrl+C"] }
```

A text counts as long as it stands on the page. A key such as `"Ctrl+C"`, `"Enter"` or `"Volume up"` counts when it was pressed since the last step.

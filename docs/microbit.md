# The micro:bit and its Python

The BBC micro:bit V2 runs two kinds of programs here: Arduino C++, as with the nRF5 boards in the Arduino IDE, and the MicroPython that schools use, with `from microbit import *`. A new micro:bit on the desk starts with MicroPython; the choice stands at the top of the program window.

This MicroPython is not the one of an ESP32 or a Pico. The pins are called `pin0` to `pin20`, `machine` has no `Pin`, and there is no `network`, `asyncio` or `json`. Who writes one of them gets a sentence that says how the micro:bit does it.

| Board | Languages |
|---|---|
| ESP32, ESP8266, Raspberry Pi Pico and its relatives | Arduino C++, MicroPython |
| BBC micro:bit V2 | Arduino C++, MicroPython of the micro:bit |
| Large boards of Raspberry Pi, and the Zero family | Python 3 |
| All others that run programs | Arduino C++ |

## What is there

| Module | What it does here |
|---|---|
| `microbit` | `display` with 10 steps of brightness, `Image` with all pictures, `button_a` and `button_b`, `pin0` to `pin20`, `pin_logo` and `pin_speaker`, `accelerometer` with its gestures, `compass`, `microphone`, `speaker`, `i2c`, `spi`, `uart`, `sleep`, `running_time`, `temperature`, `run_every`, `scale`, `panic`, `reset`, `set_volume` |
| `music` | Notes such as `"c4:4"`, `pitch`, tempo and the names of all melodies |
| `audio` | The sounds of `Sound`, `SoundEffect` and `AudioFrame` |
| `radio` | Messages between all micro:bits on the desk that share `group`, `channel`, `address` and `data_rate` |
| `speech` | `say`, `pronounce` and `sing`, with simple tones instead of a voice |
| `log` | Rows with labels and the time. They show in the serial window after `log.set_mirroring(True)` |
| `power` | `deep_sleep` with a time, buttons, pins or `run_every`, and `off` |
| `neopixel` | Light strips at any pin |
| `machine`, `math`, `random`, `time`, `os`, `struct`, `array`, `collections`, `errno`, `gc`, `sys`, `micropython` | The part of them that the micro:bit has |

The files of a program lie side by side on the board, and `open` reads and writes them. Folders, `os.rename` and a `boot.py` that runs by itself do not exist on a micro:bit.

Programs for the micro:bit can be written [with blocks](block-coding.md) as well. The blocks stand on the shelf under the part of the board that they belong to: display, buttons, logo, motion, compass, microphone, speaker, radio. A picture for the display is drawn there by clicking its 25 lights.

## What is missing on the real board too

The chip has little room, so its MicroPython is smaller than that of other boards. The simulator stops at the same places and names the way around.

| Not there | Instead |
|---|---|
| f-strings: `f"{t} C"` | `"{} C".format(t)` or `str(t) + " C"` |
| `math.log10`, `log2`, `inf`, `tau`, `factorial`, `isclose` and a few more | `math.log(x, 10)`, `float("inf")`, `2 * math.pi` |
| `collections.deque` | A list with `append(x)` and `pop(0)` |
| `center`, `partition` and `splitlines` of texts, `hex` and `fromhex` of bytes | `"{:^10}".format(text)`, `split(":", 1)`, `split("\n")` |
| `round(5, 1)` with a whole number, `pow(a, b, c)` | `5`, `(a ** b) % c` |
| `__mul__`, `__neg__`, `__radd__` and others in own classes. `+`, `-` and comparing work | A function with a name |
| Letters such as ğ, ş, é or ñ on the lights. Each one shows as two question marks | The nearest letter of English |

The box of the radio has room for `queue` messages of the full `length`. Short ones take less, so more of them fit. `speech.say` takes 80 letters at once, `pronounce` and `sing` take 255.

## What a person can do

Click the buttons A and B, the gold logo and the rings 0, 1 and 2 in the drawing. The panel of the board holds them down, also both buttons at once, and has the tilt, the direction to the north, shaking, falling, noise, light and warmth. In a `check` of an [example](lesson-format.md) it is the same:

```json
{ "hold": { "board": { "pressed": ["P5", "P11"] } }, "run": 0.2 },
{ "hold": { "board": { "touched": ["LOGO", "P0"] } }, "run": 0.2 },
{ "hold": { "board": { "sense": { "roll": -60, "loudness": 80, "celsius": 30 } } }, "run": 1 },
{ "run": 0.1, "lit": { "board.0,1": true }, "shows": { "board": ["Hello"] }, "sounds": { "board": [435, 445] } }
```

Button A hangs on `P5`, button B on `P11`. `"board.0,1"` is the second light of the top row: row first, counted from 0. `shows` finds a text while it scrolls, and `sounds` hears the speaker.

| Gesture | What to hold |
|---|---|
| `left`, `right` | `roll` -60, 60 |
| `up`, `down` | `pitch` -80, 80 |
| `face down` | `roll` 180 |
| `shake`, `freefall` | `"shaking": 1` for more than half a second, `"falling": 1` |

## What differs from the real board

- The documentation names the melodies and the sounds of `Sound`, but does not write down their notes. Apart from the opening of Beethoven's Fifth (`DADADADUM`) they are short tunes and sounds of our own with the same names.
- The simulator does not know a clap by its sound. `SoundEvent.CLAP` never comes; use `SoundEvent.LOUD`.
- To set the compass, you tilt the real board until all lights are on. Here they fill up by themselves.
- `speech` does not speak. A note says what the real board would say.
- The table of `log` cannot be opened as the file `MY_DATA` yet.
- While the board sleeps with `power.deep_sleep`, only the current of the main chip is counted. The other chips on the board take more.
- There is no sad face with a text that scrolls when a program stops. The program window names the line and says what is wrong.

## Programs for the first micro:bit

The older V1 has no speaker, no microphone, no touch logo and another chip. These lines behave differently on a V2:

- `pin0` is no longer the only way to hear music: it comes out of the speaker as well. `music.play(tune, pin=None)` leaves `pin0` free.
- `return_pin` of `speech` and `audio` is ignored.
- `radio.RATE_250KBIT` is gone, `uart.readall()` is `uart.read()`.

## Arduino programs

`Adafruit_Microbit` lights the 25 LEDs, with or without `Adafruit_GFX`. The buttons are the pins 5 and 11, low while pressed. `tone(27, 440)` plays on the speaker, pin 28 switches the microphone on and `analogRead(29)` hears it. The LSM303AGR for motion and compass answers on `Wire1` at the addresses 0x19 and 0x1E. Bluetooth is not there yet.

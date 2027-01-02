# Ready blocks

A block is a small piece of program that somebody adds to the own one with one click: an LED that blinks, a distance that is measured, a web page with a switch. Each is one file, `content/blocks/<id>.json`. The app reads the files as they are; there is no build step.

A block does not hold a whole program. It holds pieces, and the app puts each piece where it belongs in the program that is open, with the pins of the circuit on the desk.

## Fields

| Field | Meaning |
|---|---|
| `id` | Same as the file name, lower case with dashes |
| `topic` | `start`, `light`, `sound`, `display`, `sense`, `move`, `time`, `logic`, `radio`, `store` or `power` |
| `order` | Place within the topic |
| `title`, `summary` | Turkish and English: `{ "tr": "...", "en": "..." }`. The summary is one or two sentences. If the program has to wait somewhere, it says so |
| `parts` | What the block speaks to. Left out when it needs no part |
| `slots` | The pins it needs |
| `chips` | Families of chips it works on: `avr`, `esp32`, `esp8266`, `rp2040`. `microbit` is the own Python of a micro:bit. Left out when it works on all of them |
| `own` | Constants that a person fills in, such as the name of a network. When the program has them already, they stay as they are |
| `first` | `true` when its lines belong to the start of `loop()` and not to the end |
| `arduino`, `python` | The pieces, each with Turkish and with English comments. One of the two may be missing |

### Parts

`parts` names items of the catalogue by `ids`, or by what they are: `category`, or `works` for what they do in the simulation. `props` adds settings that the part must have. With `works` a block fits every part that does the same job; one typical id beside it gives the block a name to search for.

```json
"parts": { "works": "ranger", "ids": ["generic/hc-sr04"] }
```

### Slots

| Field | Meaning |
|---|---|
| `name` | The name of the constant in the program: `TRIG_PIN` |
| `title` | What a person reads beside the choice |
| `can` | What the pin must be able to do: `digital`, `analog`, `pwm`, `touch`, `interrupt`, `wake` (wakes an ESP32 from deep sleep), `sda`, `scl` |
| `part` | The pin of the part that hangs on it. The app follows its wires to the board, also through a breadboard, a resistor, a transistor or a level converter |
| `on` | The part itself, when the block speaks to more than one kind |

`part` is the name of a pin (`Trig`), a job from `works.pins` of the part (`trigger`, or `in:2` for the third pin of a list), or a function (`ANALOG OUT`). Several of them stand with a line between, for parts that name the same pin differently: `"SIG | 1 | 2"`.

Two slots with the same `part` mean two parts: the lights of a running light come one after the other.

An analog slot without `part` takes any pin that has something to measure.

### Pieces

| Piece | Arduino | MicroPython |
|---|---|---|
| `include` | Headers, without brackets: `"Servo.h"` | Modules: `"time"`, or `"machine.Pin"` for `from machine import Pin` |
| `top` | Constants, objects and variables above `setup()` | The same, above the endless loop |
| `setup` | Lines for `setup()` | Lines that run once |
| `loop` | Lines for `loop()` | Lines for `while True:` |
| `below` | Functions, under the rest | Functions, above the lines that call them |

Lines begin at the left edge. The app adds the indentation of the program.

These words are filled in when the block is added:

| Word | Becomes |
|---|---|
| `{{TRIG_PIN}}` | The pin of that slot, written as the board writes it: `9`, `A0`, `D5` |
| `{{ANALOG_MAX}}`, `{{VOLTS}}` | The largest measurement of the board, and the voltage that belongs to it |
| `{{MEASURES:2.5}}` | What the board measures at 2.5 V, about: 510 on an Uno, 3100 on an ESP32 |
| `{{ANALOG_PIN}}` | A free pin that can measure |
| `{{BAUD}}` | The speed of the serial line: 115200 on an ESP, 9600 elsewhere |
| `{{ADDRESS:0x3C}}` | The I2C address of the part on the desk that the program does not use yet. The one behind the colon counts when there is none |
| `{{LIGHTS:8}}`, `{{WIDTH:128}}`, `{{HEIGHT:64}}`, `{{COLUMNS:16}}`, `{{ROWS:2}}` | The size of the part on the desk |
| `{{DHT:DHT22}}`, `{{TAB:INITR_BLACKTAB}}`, `{{RELAY_ON:HIGH}}` | The kind of the sensor, the glass of the display, the level that switches the relay on |
| `{{I2C}}`, `{{SPI}}`, `{{SCK}}`, `{{MOSI}}`, `{{MISO}}` | Numbers and pins of the two buses, for MicroPython |
| `{{PATH}}` | An address on the web page that is still free: `/`, then `/2/` |
| `{{ISR}}`, `{{FILE_APPEND}}`, `{{FULL_RANGE}}`, `{{LOCKED}}` | Words that only some chips need, empty or different on the others |

## What the app does with it

- A header, `Wire.begin()` and `Serial.begin()` are written once, whatever the number of blocks.
- A constant that exists for the same pin is used. A second one is not made.
- Two blocks for the same display or the same sensor share its object.
- A name that is taken gets a number, in all pieces of the block: `arm`, then `arm2`.
- `loop` goes to the end of `loop()`, but in front of a `return` that ends it early. Behind a loop that never ends nothing is added; the panel says where that loop is and shows the lines.
- The result is built before anybody sees it. A block that would break a program that was fine is not added; the panel says why.

## How to write one

- One idea per block. Two things are two blocks.
- No `delay()` in `loop`. Compare `millis()` instead, so that several blocks run side by side. A short wait of a few milliseconds is fine.
- Pins are constants at the top, named after what they do: `const int BUZZER_PIN = {{BUZZER_PIN}};`.
- A value that people like to change is a constant too, with its unit in the comment.
- Comments say why, not what. They exist in the language of the reader, the program lines are the same in both.
- Texts for a small display use letters that its font has. Most libraries have no `ı`, `ş` or `ğ`.
- The summary belongs to both programming languages. Do not name a function or a variable that only one of them has.
- Say in the summary what the person sees, and what the part needs: a transistor, a voltage divider, power of its own.

## What the tests check

`apps/desktop/test/blocks.test.ts` takes every block on an Uno and an ESP32, those for MicroPython on a Pico and an ESP32, wires its part as the connection guide of the part says, and adds the block to an empty program and to that of a lesson. It fails if

- a wire does not lead back to the pin it was drawn to;
- the program does not build, or builds with a warning;
- something stops or complains while the program runs;
- the lines differ between Turkish and English, apart from comments and printed words.

`blocks-microbit.test.ts` does the same for the own Python of a micro:bit, which has no `Pin` in `machine` and no modules for parts: its blocks have names that begin with `microbit-`, and of the others only those without a part work there.

`blocks-weave.test.ts` checks where the pieces go. `blocks-work.test.ts` checks what a block promises: the servo turns, the light blinks, the text is on the display. A new block needs a line there when it moves, shows or measures something.

One block alone: `ONLY=distance npx vitest run apps/desktop/test/blocks.test.ts`.

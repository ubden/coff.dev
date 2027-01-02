# Chips of your own

A part that is not in the catalogue can be written: a sensor, a memory, a gate, a small display. It is wired, checked and run like every other part, and it travels inside of the project.

A chip is two texts and, if you like, a picture:

| File | What it says |
|---|---|
| `chip.json` | The description: name, pins, sliders, look, limits |
| `chip.c` | The program: what the chip does |
| a picture | PNG, JPEG or SVG, in place of the drawn look |

In the app: **Add a part**, then **Make your own chip**. Choose a template, change it, and look at the picture beside it. The circuit may go on running while you write. Four examples show finished ones: [own-logic-chip](../content/lessons/own-logic-chip.json), [own-water-sensor](../content/lessons/own-water-sensor.json), [own-dice-chip](../content/lessons/own-dice-chip.json) and [own-gauge-display](../content/lessons/own-gauge-display.json).

A diode, a transistor or a MOSFET needs no program: its maker publishes a model that can be [opened as it is](spice-models.md).

The program uses the [chips interface that Wokwi documents](https://docs.wokwi.com/chips-api/getting-started). A chip that was written for it, `name.chip.json` with `name.chip.c`, can be opened here as it is.

## A first chip

`chip.json`:

```json
{
  "name": "Inverter",
  "pins": ["IN", "GND", "OUT", "VCC"]
}
```

`chip.c`:

```c
#include "wokwi-api.h"
#include <stdlib.h>

typedef struct {
  pin_t in;
  pin_t out;
} Chip;

// Runs each time IN changes.
static void on_change(void *user_data, pin_t pin, uint32_t value) {
  Chip *chip = user_data;
  pin_write(chip->out, !value);
}

// Runs once, when the chip gets power.
void chip_init(void) {
  Chip *chip = malloc(sizeof(Chip));
  chip->in = pin_init("IN", INPUT);
  chip->out = pin_init("OUT", OUTPUT);
  pin_write(chip->out, !pin_read(chip->in));

  const pin_watch_config_t watch = {
    .edge = BOTH,
    .pin_change = on_change,
    .user_data = chip,
  };
  pin_watch(chip->in, &watch);
}
```

`chip_init` runs when the chip gets power, and again after it lost it. There is no loop. The chip says what it wants to hear about, and its functions are called when that happens: a pin changed, a timer ran out, a byte came.

## The description

Only `name` and `pins` have to be there.

| Field | Meaning |
|---|---|
| `name` | A text, or one for each language: `{ "tr": "Su sensörü", "en": "Water sensor" }` |
| `author` | Who made it |
| `pins` | See below |
| `controls` | Sliders, switches and lists, see below |
| `display` | `{ "width": 128, "height": 64 }`, in dots. The program draws on it |
| `look` | How the chip looks |
| `electric` | Its limits |

### `pins`

A list is counted like the legs of a chip: down the left side, then up the right one. Or name the sides:

```json
"pins": { "left": ["VCC", "GND"], "right": ["OUT"], "top": [], "bottom": [] }
```

An empty text `""` leaves a place free. A chip has up to 64 pins with names of up to 16 letters.

A pin called `GND` or `VSS` is ground, and every chip needs one, because the current goes back through it. `VCC`, `VDD`, `VIN`, `5V` and `3V3` are supply pins. **Without power on both the chip does nothing**, as a real one. A chip without a supply pin runs all the time, and its 1 is 5 V. When there are several pins with the same job, write `GND.1` and `GND.2`.

### `controls`

A control stands beside the chip on the desk. The program reads it by its `id` with `attr_init` and `attr_read`.

```json
"controls": [
  { "id": "water", "label": "Water level", "type": "range", "min": 0, "max": 100, "step": 1, "start": 60, "unit": "%" },
  { "id": "test", "label": "Test button", "type": "switch" },
  { "id": "mode", "label": "Mode", "type": "choice", "options": ["slow", "fast"] }
]
```

`start` is where the control stands at first. Without it the second value of `attr_init` holds, as it does for a setting without a control. `step` is 1 when you leave it out, or a hundredth of the way when the control goes over less than 2.

A switch is 0 or 1. A choice is the number of its option from 0 on, or the number you give it: `{ "value": 9600, "label": "9600 baud" }`. A chip has up to 16 controls, a choice up to 24 options.

### `look`

| Field | Meaning |
|---|---|
| `kind` | `board`, a small circuit board; `dip`, a black package with legs that fits into a breadboard; `picture`, a picture of your own |
| `color` | Of a board: `blue`, `green`, `red`, `black`, `white`, `purple` or `teal` |
| `text` | What is printed on it, a text or one for each language. Left out it is the name, and `""` prints nothing |
| `width` | Width of a board or a picture in millimetres, 5 to 200. A display on the board grows with it |
| `places` | Pins on a picture, in millimetres from the top left corner: `{ "OUT": [2.54, 5.08] }` |
| `screen` | The display on a picture: from the left, from the top, and its width |

A picture is at most 300 KB. An SVG is written anew: only shapes, colours and words stay in it, and nothing in it can run or load something.

### `electric`

The wiring check and the circuit use these numbers. When you leave them out, the usual ones hold:

| Field | Usual | Meaning |
|---|---|---|
| `supplyVolts` | `[1.8, 5.5]` | Below the first number the chip does not start, above the second one the wiring check warns |
| `supplyMilliamps` | `1` | Current that it takes for itself |
| `inputVoltsMax` | `5.5`, or the highest supply if that is more | What a pin bears |
| `outputOhms` | `40` | Resistance of an output, so its voltage sinks when it gives current |
| `outputMilliampsMax` | `20` | What a pin may give |
| `pullOhms` | `45000` | The resistors of `INPUT_PULLUP` and `INPUT_PULLDOWN` |

An input takes no current. It is 1 from half of the supply on, and 0 again just below that (48 %). `pin_dac_write` gives a voltage between 0 V and the supply, through `outputOhms` as well.

## The program

C with structs, pointers, function pointers, `malloc`, arrays and bit operations. `int` and pointers have 4 bytes, `double` has 8. `<stdio.h>`, `<stdlib.h>`, `<string.h>`, `<math.h>`, `<stdint.h>` and `<stdbool.h>` are there.

| Functions | What they do |
|---|---|
| `pin_init(name, mode)`, `pin_mode` | Opens a pin: `INPUT`, `INPUT_PULLUP`, `INPUT_PULLDOWN`, `OUTPUT`, `OUTPUT_LOW`, `OUTPUT_HIGH` or `ANALOG` |
| `pin_read`, `pin_write` | 0 or 1 |
| `pin_watch`, `pin_watch_stop` | Calls a function when the pin changes: `RISING`, `FALLING` or `BOTH` |
| `pin_adc_read`, `pin_dac_write` | A voltage in volts |
| `attr_init`, `attr_init_float`, `attr_read`, `attr_read_float` | A control. The second word is what holds without one |
| `attr_string_init`, `string_get_length`, `string_read` | A text among the settings |
| `timer_init`, `timer_start` (microseconds), `timer_start_ns`, `timer_start_ns_d`, `timer_stop` | Calls a function later, once or again and again |
| `get_sim_nanos`, `get_sim_nanos_d` | The time since the circuit was switched on |
| `i2c_init` | A chip on I2C that a board calls by its address. `address` 0 hears every address, and `connect` decides |
| `spi_init`, `spi_start`, `spi_stop` | A chip on SPI. It takes and gives bytes while its select pin is low. When its `mode` does not fit the program of the board, a note says so |
| `uart_init`, `uart_write` | A serial line |
| `framebuffer_init`, `buffer_write`, `buffer_read` | The display: 4 bytes for a dot, red, green, blue and how solid it is |

An open drain output, one that only pulls down, is a pin that changes between `pin_mode(pin, OUTPUT_LOW)` and `pin_mode(pin, INPUT)`.

`printf` writes into the log of the chip. It stands below the editor, and in what `coff run` shows.

No time goes by while a function of the chip works. To wait, start a timer and go on in its function. `delay` is not there, as `digitalWrite` and `Serial` are not: they belong to a board, and the editor names what to write instead.

### When something is wrong

- A mistake in a file stands at its line. As long as there is one, the chip on the desk stays as it was.
- A function that works too long, about five million steps, hangs in a loop. The chip is stopped with a message that names the line, its pins let go, and the rest of the circuit goes on.
- The wiring check knows the chip: no power, too much voltage at its supply or at a pin, an I2C address that is there twice. With power on, the app also says when a pin gives more current than it may.
- When the two ends of a serial line have different speeds, the letters come out wrong, and a note says so.

## Limits

- A chip has up to 64 timers, 64 attributes and 8 buses of each kind. A project holds up to 50 chips.
- The description has up to 100,000 letters, the program 400,000. The log keeps the last 500 lines.
- A display has up to 800 dots along a side and 384,000 in all. A chip can ask for 4 MB of memory.
- A timer comes after 50 ns at the earliest. One that repeats with a time of 0 comes once in a microsecond, and a note says so.
- The bytes of a WS2812 strip come to a chip as pulses with their real times, so it can read them. A chip that sends such pulses to a strip, or that makes the bits of a serial line for a board by hand, is not understood on the other side yet. Use `uart_write` for the serial line.
- A chip hears I2C and SPI from every library of a board, from its registers, and from programs that move the pins themselves. A few libraries talk to their part directly and not over the pins: those for the DHT sensors, OneWire, TM1637, TM1638, HX711 and infrared receivers. A chip that takes the place of such a part hears nothing from them, and a note says so. A program that makes these signals itself reaches it.
- Numbers of 64 bits are exact up to 2^53.
- The functions that look into the memory of the board (`_mcu_read_memory` and the like) are not there. The program says so. Get the data over a pin, I2C, SPI or a serial line.
- Only C runs here. Chips written in Rust, Zig, AssemblyScript or Verilog, or given as a `.wasm` file, do not.

## Files

- In a project the chips stand under `chips`: `{ "counter": { "description": "…", "program": "…", "picture": "data:…" } }`. A part on the desk names its chip as `own/counter`. The name has small letters, digits and `-`, 40 at most.
- In the folder of a project each chip has a folder: `chips/counter/chip.json` and `chips/counter/chip.c`. A folder that you put there yourself is read too. See [project-format.md](project-format.md).
- **Save as a file** in the editor writes one file, `counter.coffchip`. **Save as .zip** writes `counter.chip.json` and `counter.chip.c`, the form of the documented interface. The app opens both again, with **Make your own chip** and on the start page.
- The documented form has names in one language, one list of pins, and sliders as the only controls. In the `.zip` these fields are written that way, and what they were stands beside them under `coff`, so nothing is lost on the way back.
- **My chips** keeps chips on this computer, for other projects. They are not sent anywhere.
- A circuit whose file does not bring its chips says which are missing. Open their files with **Make your own chip**, and they take their places with their wires.

## Without a window

`coff check`, `run` and `test` run circuits with own chips, and `hold` moves their controls: `{ "hold": { "tank": { "water": 12 } } }`. The server for assistants has the tool `write_chip`, and so has the [assistant](assistant.md) beside the desk when it builds. See [command-line.md](command-line.md).

In a lesson the program of a chip stands twice: in the `project` with English comments, and under `chips` with Turkish ones. See [lesson-format.md](lesson-format.md).

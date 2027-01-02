# Projects

A project is one circuit with the programs of its boards. The app keeps it as one file, `<name>.coff`, or as a folder in which every program is a file of its own.

## The file

`.coff` is JSON:

| Field | Meaning |
|---|---|
| `format` | `1` |
| `name` | Name of the project |
| `items` | Boards and parts: `uid`, `item` (its id in the catalogue), `at` in millimetres, `rot`, and what somebody changed on it |
| `wires` | `id`, `from` and `to` as `["uno", "D8"]`, `color`, and for a wire in straight lines `way` and `bends`, see [below](#wires-in-straight-lines) |
| `way` | `square` when all wires of the desk run in straight lines. Left out, they hang in curves |
| `drive` | The floor of a robot, what makes it real, a robot or a world of one's own, see [below](#a-robot-that-is-real) |
| `scene` | The everyday place that the circuit works in, see [below](#an-everyday-place). A project has a `drive` or a `scene`, not both |
| `chips` | [Chips of one's own](custom-chips.md), by their name: `description`, `program` and `picture`. A part on the desk names its chip as `own/counter`. The `program` of a [maker's model](spice-models.md) is the text of the model |
| `scope` | How the oscilloscope and the logic analyzer are set: `leads` and `black` (pins, or `null`), `span` in seconds, `channels` with `div`, `shift`, `ac` and `turned`, `math`, `trigger`, `cursors`, `glow`, `table` and `logic`. What is missing is as usual |
| `libraries` | Libraries that are not built in: `name`, `files`, and `"language": "python"` for modules of MicroPython |

A board has these fields for its program:

| Field | Meaning |
|---|---|
| `code` | The program itself: the sketch, `main.py`, `program.S`, or a compiled program |
| `language` | Left out for an Arduino sketch, `python` for MicroPython, `assembly` or `compiled` for [machine code](machine-code.md) |
| `files` | Further files, as `{ "name": "src/Lamp.h", "text": "..." }`. Left out when there are none |
| `options` | What is chosen in the options of the board, by their names, such as `{ "cpu": "80", "partitions": "huge_app" }`. Left out where everything is as usual, see [below](#options-of-a-board) |

A memory card can begin with files:

| Field | Meaning |
|---|---|
| `stored` | The files on the card, as `{ "name": "logs/day1.csv", "text": "..." }`, or with `data` in Base64 for a file that is no text. Up to 100 files with 400,000 bytes together |

What a program writes changes only the card on the desk. The project keeps it when somebody asks for that, with one press or for good:

| Field | Meaning |
|---|---|
| `keeps` | `true` at a board, a memory card, a memory chip or a clock: what the program saves there goes into the project by itself |
| `kept` | What a board, a memory chip or a clock has saved so far, as files like those of a card and with the same limits. A card has its files under `stored` |

The names in `kept` say where something lay: `eeprom/...` for the EEPROM, `values.json` for Preferences and NVS, `littlefs/log.csv`, `fat/LOG.CSV`, `python/log.csv`, `memory/000000` for the bytes of a memory chip from this address on, and `clock.json` for the time of a clock and when it was read. Files that are too much for a project stay on the desk only, and the app says how many.

### Wires in straight lines

`way` at a wire is `square` or `curve` and comes before the `way` of the whole desk. A wire in straight lines looks for its own way around the parts. Somebody who pulls a line or a corner sets the way by hand, and then the wire has `bends`: the direction in which it leaves `from`, `h` for sideways or `v` for up and down, and after it how far each line goes, in millimetres of the desk. `["h", 40, 12.5]` goes sideways to x = 40, from there up or down to y = 12.5, and from there on to the other end. Up to 64 numbers.

### Options of a board

They are the ones that people choose under "Tools" in the Arduino program, as far as they change something here. Names and values:

| Boards | Options |
|---|---|
| ESP32 family | `cpu` in MHz, `flash` in MB, `partitions` (`default`, `minimal`, `no_ota`, `noota_3g`, `huge_app`, `min_spiffs`, `no_fs`, `default_8MB`, `default_16MB`, and for the boards that come with them `tinyuf2_noota`, `tinyuf2_8MB`, `tinyuf2_16MB`, `fatflash`, `app3M_fat9M_16MB`, `app3M_fat9M_fact512k_16MB`), `psram` (`off`, `on`; `off`, `qspi`, `opi` for the S3), `cdc` (`on`, `off`), `core` (`1`, `0`) |
| ESP8266 with 4 MB | `cpu` in MHz, `files` for LittleFS in KB |
| Pico family | `cpu` in MHz, `files` for LittleFS in KB |
| Teensy 4 | `cpu` in MHz |
| STM32 | `usb` (`none`, `cdc`), `rtlib` (`nano`, `nanofp`) |

A file `partitions.csv` next to the program of an ESP32 is its partition table and comes before `partitions`. It is checked before the program starts: names, types, sizes, places that overlap, and whether all of it fits into the flash. The cores of the other boards offer nothing that would make a difference in the simulator.

What is left out is as the core sets it for this board. A board that stands in the list of the Arduino program under its own name often has more than the usual 4 MB, its extra memory switched on, or a table of its own. The Nano ESP32, the LOLIN S3 and some boards of Adafruit come with an area for FAT and none for LittleFS, so `LittleFS.begin()` fails there until another table is chosen, as on the real board.

### Files next to a program

An Arduino sketch follows the rules of the Arduino IDE. Its `.ino` files are joined in the order of their names, behind the program itself. Every `.cpp` and `.c` file beside it and below `src` is read on its own, with the headers that it includes. Files of one's own are included with quotes, `#include "Lamp.h"`.

A program in assembly takes its further files in with `.include "settings.inc"`. A compiled program is one file, `program.hex`: Intel HEX as every tool reads it. Lines in front that begin with `;` keep what an `.elf` file knew besides, such as the names of the functions.

In MicroPython all files lie on the board. `boot.py` runs before the program (not on a [micro:bit](microbit.md)), `import` finds modules and packages, and `open()` reads the others.

A name has up to 8 parts with `/` between them, each of up to 63 letters, digits, points, dashes and underscores, and begins with a letter, a digit or an underscore. A program has up to 120 further files of 1.5 million letters each, 6 million together.

### A robot that is real

`drive` says where a robot moves, `{ "place": "line" }`, and what lies on the floor there as `things`; [lesson-format.md](lesson-format.md) tells more about both. Without the fields below a robot is as good as it can be. All of them may be left out:

| Field | Meaning |
|---|---|
| `motion.load` | Something heavy on a robot with wheels: `{ "grams": 800, "high": 120, "ahead": -20 }`. `high`: millimetres from its plate to the middle of the load, `ahead`: in front of its middle. Heavy and high falls over in a fast curve and on a ramp |
| `motion.cells` | The batteries get empty: `{ "left": 40, "faster": 60 }`. Percent that is in them at the start, and how many times as fast as real ones |
| `motion.noise` | `1`: sensors are as inexact as their data sheets say, `2`: twice as much, up to `10` |
| `motion.unlike` | Percent of its strength that the gears of the first motor lose, up to `50`. The robot pulls to one side |
| `things.free` | Things that roll or slide when something runs into them: `{ "kind": "ball", "at": [400, 300], "size": 60, "tall": 60, "grams": 30, "look": "red" }`, or a `box` or `can`. Up to 60 |
| `own` | The body of a robot that was opened from a URDF: `links`, `joints` and `meshes`. `by` of a joint is the part of the circuit that moves it. The app writes this; a file has up to 120 links and 1.5 million letters |
| `world` | `{ "code": "..." }`, a [world of one's own](worlds.md) in place of a robot |

The same start gives the same run on every computer, noise included. The weight of a robot is worked out from its plates, its motors and what lies on the desk: batteries weigh what their makers say, a circuit board about half a gram for each square centimetre. A robot weighs at least 600 g, as the kits of this size do.

### The floor of a robot

`things` in the `drive` is what lies on the floor. The app writes it when somebody presses **Edit the floor** beside a robot. All numbers are millimetres, `turned` is in degrees to the left. Besides the walls, lines and lamps of the ready places there are:

| Field | Meaning |
|---|---|
| `areas` | Pieces with another ground: `{ "kind": "sand", "points": [[0, 0], [300, 0], [300, 200]] }`, `carpet`, `grass`, `sand`, `ice` or `water`. What comes later lies on top. Up to 60 with 400 corners each |
| `ramps` | Up, flat and down again: `{ "at": [400, 300], "size": [500, 200], "tall": 60, "turned": 90 }`. Up to 30 |
| `finds` | Things that only some sensors notice: `{ "kind": "heater", "at": [200, 100] }`, or `gas`, `speaker`, `card` or `magnet`. Up to 60 |

How well wheels hold and how hard they roll on an area counts for robots with wheels or tracks and for loose things. A robot with legs walks over all of them alike. Water does no harm to a robot here, but a water sensor below it feels it.

A floor of one's own can be kept in the app and saved as a `.coffplace` file, so that others can open it: `{ "format": 1, "floor": { "name": "...", "place": "room", "start": [300, 200, 90], "things": { } } }`, up to 2 MB.

### An everyday place

`scene` says where a circuit works that is no robot:

```json
"scene": { "place": "room", "jobs": { "curtain": { "uid": "servo1", "flipped": true }, "fan": null }, "set": { "hour": 8 }, "weather": "rain", "day": 240, "alone": true }
```

| Field | Meaning |
|---|---|
| `place` | Name of a place. The places are in [packages/robot/src/scenes](../packages/robot/src/scenes) |
| `jobs` | Which part does what: the job and the `uid` of the part, `no` for one of several relays or lamps of it, `flipped` when it is put in the other way round. `null`: nobody does it. Jobs that are not named go to the parts by their kind |
| `set` | What somebody set by hand: the `hour`, how `warm` it is outside, the `wind` of the windmill, how far the `tap` of the tank is open. What is left out is as the place has it at first |
| `weather` | `clear`, `cloudy` or `rain` |
| `day` | Seconds in which a day goes by, 10 to 86,400. Without it the time of day stands still |
| `alone` | `true`: things happen by themselves, people and cars come and go |

The places are models of a size that stands on a table, and they follow simple physics: a heater warms the air and the walls, and walls lose heat; a pump fills by litres per minute; a door takes its time. The same start gives the same run. `coff run` and `coff test` leave the place out; there you give the sensors their values with `hold`, see [command-line.md](command-line.md).

### Libraries

A library has the form of the Arduino libraries: a `library.properties` with the code in `src`, or headers and `.cpp` files in the folder itself and in `utility`. Its `examples` can be opened in the app. When a header is built into Coff.dev too, the built-in one is taken.

A class can be built on `Print` or `Stream`, as many libraries for displays do. Not every library can be read: assembler and classes built on other classes of a built-in library do not work. The Libraries window names the file, the line and the reason.

A library for MicroPython is a module such as `mfrc522.py` or a package, a folder with an `__init__.py`. On the board it lies in `lib`.

The Libraries window also finds libraries by name. It asks nothing of the internet before you press **Fetch the list**. Then it reads the public list of Arduino (about 6 MB, `downloads.arduino.cc`) or that of MicroPython (`micropython.org`) and keeps it on the computer, so that looking for a name sends nothing. A library is fetched from the same address together with the ones it needs, and is only opened when its SHA-256 is the one on the list. In the project it is a library like those you add yourself: it is saved with the project and then works without the internet.

## The folder

```
circuit.coff              the circuit; a board has "folder": "uno" in place of its program
uno/uno.ino               the program of a board, a folder that the Arduino IDE opens as it is
uno/Lamp.h, uno/Lamp.cpp
pico/main.py              the same in MicroPython
lamp/main/main.c          the same for ESP-IDF, with CMakeLists.txt and main/idf_component.yml: a folder for idf.py
digispark/program.S       the same in assembly, or program.hex for a compiled program
libraries/Knob/...        libraries, one folder each
chips/counter/chip.json   chips of one's own, with chip.c, or model.lib for the model of a maker
```

So a change in a program is a change in one file, and `git diff` shows it. The app writes and reads such a folder; in a browser it is a `.zip` file with the same contents. `coff run <folder>` runs it, see [command-line.md](command-line.md).

Folders are called after the name of the board on the desk, or after its model, with a number when a further file of the program has that name already. In [VS Code](vscode.md) a folder and a main file keep the names that you give them; the name of the folder stands in `circuit.coff` too. Files that somebody adds to them belong to the program when the folder is opened again.

### Working in a folder

"Work in a folder" ties the desk to such a folder, as VS Code does. What you change on the desk goes into the files within a second, and what another program writes there comes onto the desk as one step that can be undone. So you can write a program with the editor that you like, take the folder into git, or let somebody in a terminal work on it. The button stands on the first page, where it opens the circuit of a folder, and with the picture and the lists of a circuit (`Ctrl+P`), where the circuit goes into a folder that is empty or gets one of its own. The installed program has it, and browsers that let a page write into a folder: Chrome and Edge.

- When both sides changed different things, both stay. When they changed the same thing, the desk asks which one should be kept, and the other one is one undo step away.
- While a program is missing or half written nothing goes into the files, and the desk says which one it is.
- A file that is no longer part of the circuit is not lost: in a browser it goes into the folder `.coff-removed` next to the circuit, and the installed program keeps it in the folder `removed` of its own data.

The installed program also opens a `.coff` file with a double click, and ties the desk to it: a `circuit.coff` with the folders around it, every other one alone. Where the [assistant is locked](assistant.md) a circuit is only opened, and nothing goes on by itself.

`circuit.coff` also has `saved`, the list of the files that were written with it. When the project is saved into the same folder again, those of them that it no longer has are deleted. Nothing else in the folder is touched.

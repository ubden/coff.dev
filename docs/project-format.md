# Projects

A project is one circuit with the programs of its boards. The app keeps it as one file, `<name>.coff`, or as a folder in which every program is a file of its own.

## The file

`.coff` is JSON:

| Field | Meaning |
|---|---|
| `format` | `1` |
| `name` | Name of the project |
| `items` | Boards and parts: `uid`, `item` (its id in the catalogue), `at` in millimetres, `rot`, and what somebody changed on it |
| `wires` | `id`, `from` and `to` as `["uno", "D8"]`, `color` |
| `drive` | The floor of a robot, see [lesson-format.md](lesson-format.md) |
| `chips` | [Chips of one's own](custom-chips.md), by their name: `description`, `program` and `picture`. A part on the desk names its chip as `own/counter` |
| `libraries` | Libraries that are not built in: `name`, `files`, and `"language": "python"` for modules of MicroPython |

A board has these fields for its program:

| Field | Meaning |
|---|---|
| `code` | The program itself: the sketch, `main.py`, `program.S`, or a compiled program |
| `language` | Left out for an Arduino sketch, `python` for MicroPython, `assembly` or `compiled` for [machine code](machine-code.md) |
| `files` | Further files, as `{ "name": "src/Lamp.h", "text": "..." }`. Left out when there are none |

A memory card can begin with files:

| Field | Meaning |
|---|---|
| `stored` | The files on the card, as `{ "name": "logs/day1.csv", "text": "..." }`, or with `data` in Base64 for a file that is no text. Up to 100 files with 400,000 bytes together |

What a program writes changes only the card on the desk. The project keeps it when somebody asks for that.

### Files next to a program

An Arduino sketch follows the rules of the Arduino IDE. Its `.ino` files are joined in the order of their names, behind the program itself. Every `.cpp` and `.c` file beside it and below `src` is read on its own, with the headers that it includes. Files of one's own are included with quotes, `#include "Lamp.h"`.

A program in assembly takes its further files in with `.include "settings.inc"`. A compiled program is one file, `program.hex`: Intel HEX as every tool reads it. Lines in front that begin with `;` keep what an `.elf` file knew besides, such as the names of the functions.

In MicroPython all files lie on the board. `boot.py` runs before the program (not on a [micro:bit](microbit.md)), `import` finds modules and packages, and `open()` reads the others.

A name has up to 8 parts with `/` between them, each of up to 63 letters, digits, points, dashes and underscores, and begins with a letter, a digit or an underscore. A program has up to 120 further files of 1.5 million letters each, 6 million together.

### Libraries

A library has the form of the Arduino libraries: a `library.properties` with the code in `src`, or headers and `.cpp` files in the folder itself and in `utility`. Its `examples` can be opened in the app. When a header is built into Coff.dev too, the built-in one is taken.

A class can be built on `Print` or `Stream`, as many libraries for displays do. Not every library can be read: assembler and classes built on other classes of a built-in library do not work. The Libraries window names the file, the line and the reason.

A library for MicroPython is a module such as `mfrc522.py` or a package, a folder with an `__init__.py`. On the board it lies in `lib`.

## The folder

```
circuit.coff              the circuit; a board has "folder": "uno" in place of its program
uno/uno.ino               the program of a board, a folder that the Arduino IDE opens as it is
uno/Lamp.h, uno/Lamp.cpp
pico/main.py              the same in MicroPython
digispark/program.S       the same in assembly, or program.hex for a compiled program
libraries/Knob/...        libraries, one folder each
chips/counter/chip.json   chips of one's own, with chip.c
```

So a change in a program is a change in one file, and `git diff` shows it. The app writes and reads such a folder; in a browser it is a `.zip` file with the same contents. `coff run <folder>` runs it, see [command-line.md](command-line.md).

Folders are called after the name of the board on the desk, or after its model, with a number when a further file of the program has that name already. Files that somebody adds to them belong to the program when the folder is opened again.

`circuit.coff` also has `saved`, the list of the files that were written with it. When the project is saved into the same folder again, those of them that it no longer has are deleted. Nothing else in the folder is touched.

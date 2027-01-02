# Programs onto a real board

The window "Load onto the real board" writes a program to the board that is plugged into your computer, and it shows what is on that board now. It opens with "Plug in my board" on the first page, or with "Load" in the head of the desk.

**This part has not been tried with a real board yet.** It was written after the official papers of the makers and is tested with pretended boards that answer byte by byte as those papers say. If you try it, [tell us](https://github.com/ubden/coff.dev/issues) which board you have and what the window said. Make a copy first if the board holds something important.

Nothing is written to a board before you press a button that says so. Looking at a board starts it again, so be ready for that if it drives a motor or a relay.

The button "Watch its pins live on the desk" leads to another window: there the desk shows what the lights, buttons and voltages of the plugged board really do. An Arduino program needs [a small library](../firmware/coff-link/README.md) for it. [A board with MicroPython](../firmware/coff-link-micropython/README.md) needs nothing: its program stays as it is.

## What works with which board

| Board | What goes onto it | Look at it | A copy of what was there | In a browser |
|---|---|---|---|---|
| With MicroPython: ESP32, ESP8266, Pico | `main.py` and the other files of your project | Version, free room, all files | Yes, the files | Yes |
| Uno, Nano, Mega 2560, Pro Mini, Leonardo, Micro and boards built like them | `.hex` | Chip, size of the program, texts in it | Yes, as `.hex` | Yes |
| ESP32, S2, S3, C2, C3, C6, H2, P4 | One `.merged.bin`, several `.bin` with their addresses, or the folder `build` of ESP-IDF | Chip, version, address in the network, size of the flash, the program and the day it was built | Yes, as `.bin` | Yes |
| ESP8266 | `.bin` | Chip, address in the network, size of the flash | No, this chip does not give back what is in it | Yes |
| Pico, Pico W, Pico 2, Pico 2 W and others with an RP2040 or RP2350 | `.uf2` | Chip and loader, while the drive of the board is there | No | You copy the file yourself, the window tells how |
| micro:bit | `.hex` | Version | No | You copy the file yourself |

Other boards are not supported yet, for example Uno R4, Nano Every, Nano 33, Zero, Due, Teensy, STM32, nRF52 and Digispark. The window says so, and names the program of the maker. A Raspberry Pi 1 to 5 or Zero is a computer of its own: nothing is loaded onto it from here.

A browser has to offer Web Serial. Chrome, Edge and Opera on a computer do, Firefox and Safari do not. The installed program works without one and also sees the ports and drives by itself.

## MicroPython

Choose your board, plug it in, then press "Connect to the board". The program on the board stops, and the window compares its files with those of your project.

- **Save on the board and run** writes the program as `main.py`, next to its other files and libraries. It lists the files it is going to replace, keeps a copy of them if you leave the tick there, reads back what it wrote and starts the board again.
- **Run once** stores nothing. If the program needs other files of your project, they are written, and the window says so before. "Stop" ends the program. One that catches even the stop key goes on: press "Stop" once more to let go of the board, then unplug the cable.
- **Files on the board** opens, compares, saves and deletes single files.
- **Terminal** talks Python with the board. The up and down arrows bring back old lines, and Tab completes a word. Several lines that you paste go to the board in one piece, in the paste mode of MicroPython, and run right away.

If a program imports something that is neither on the board nor in your project, the window names it before anything is written. A library such as `umqtt` is installed by the board itself, with `mip` in the terminal.

A board without MicroPython needs it first. Download the file for your board from [micropython.org](https://micropython.org/download/), and load it with "Built file".

## Arduino C++

**Coff.dev cannot turn an Arduino program into the file that a board understands.** That takes the compiler of the board, and the Arduino IDE has it:

1. Open your program in the Arduino IDE and choose your board in the menu Tools > Board.
2. Choose Sketch > Export Compiled Binary.
3. Choose Sketch > Show Sketch Folder. The file is in the folder `build` there.

| Board | The file to take |
|---|---|
| Uno, Nano, Mega, Leonardo and others with an AVR chip | `name.ino.hex`, not `name.ino.with_bootloader.hex` |
| ESP32 | `name.ino.merged.bin` |
| ESP8266 | `name.ino.bin` |
| Pico | `name.ino.uf2` |

A program in assembly on your desk, and a `.hex` that you opened there, are in the language of the chip already. For a board with an AVR chip the window offers to take them from the desk.

## ESP-IDF

A program that begins with `app_main()` is written for [ESP-IDF](esp-idf.md). The Arduino IDE cannot build it, and neither can Coff.dev. ESP-IDF does:

1. Save the project as a folder. The window has a button for that. The folder of the program holds all that ESP-IDF needs: `CMakeLists.txt`, `main/main.c`, and the list of the components in `main/idf_component.yml`.
2. Go into that folder in the terminal of ESP-IDF and type `idf.py set-target esp32s3`, with the name of your chip, then `idf.py build`.
3. Press "Choose the folder build" in the window. It reads `flasher_args.json` there, the list of ESP-IDF with the files and their places in the memory, and takes those files and nothing else.

`idf.py merge-bin` makes one file out of them, `merged-binary.bin`. The window takes that one with "Choose a .bin file". A project that encrypts its memory needs `idf.py flash`.

## What is checked before something is written

- The file: it is whole, it fits, and it is for this chip, as far as the file says that. A file that holds the loader of the board too is refused, and the window names the right one.
- The board: an AVR tells its signature and an ESP its number. A wrong chip stops the work before the first byte is written. A converter such as CH340 or CP210x says nothing about the board behind it, and the window does not pretend to know more.
- Afterwards the program is read back, or its sum is compared. Only the ESP8266 cannot do that, and the window tells you.

If the cable comes out halfway, the board has no program that runs, but it is not broken. The loader is in a place of its own. Write again.

"What is on this board?" shows what the board says about itself and nothing else. The texts in a program are there too, because messages and names often tell what it is. A program cannot be turned back into Arduino code.

## Copies

What is on a board can be kept before it is written over: as `.hex`, `.bin` or as files. The copies stand under "Copies" with the day and the name of the board. They are on your computer only, the last 30 of them and 120 MB at most; the oldest go first. One that you want to keep for long belongs into a file: there is a button for that. The file of an ESP says in its name where it came from, as in `flash-0x1000.bin`. Leave the name as it is, and the window puts it back there. A copy goes back only onto a board of the same kind, and it is checked like every other file.

Two things are not in a copy: the EEPROM of an Arduino, and on an ESP the flash behind the stretch that is written over.

## When something goes wrong

Each message says what happened and what to do about it, and below it stands the answer of the board in its own words.

| What you see | What to try |
|---|---|
| No board in the list | Another cable first: some only charge. Then the driver of the converter, from the page of the maker of the CH340 or CP210x |
| Another program uses the port | Close the serial monitor of the Arduino IDE, Thonny and others. Only one program can hold a port |
| The board does not answer | Choose the right board. Nothing may be connected to pins 0 and 1 of an Uno |
| An ESP32 does not open its loader | Hold BOOT, press EN or RST once, let go of BOOT, and try again. An ESP32-CAM needs a wire from IO0 to GND instead |
| The loader of a Leonardo does not show up | Press reset twice, quickly, and try again at once |
| A very old Mega stops at the same place each time | Its loader, from before the end of 2010, stumbles over three exclamation marks in a row in a text of the program. Take them out |
| No drive of a Pico | Hold BOOTSEL while you plug it in. A cable that only charges shows no drive either |
| No rights on Linux | Your user has to be in the group `dialout`, on some systems `uucp`. Then sign in again |

## The real board beside the simulation

With the board connected and its pins live on the desk, the panel under the drawing has the button "Compare with the simulation". Coff.dev watches the board for five seconds, then the program on the desk runs in the simulation for as long. A table shows pin by pin what both did, with the differences first. Click a pin to see it in the drawing.

- The program on the board has to be the one on the desk. Coff.dev cannot tell if it is another one.
- An input differs when the real button, knob or sensor does not stand like the drawn one.
- A pin gets a question mark where nobody can tell: a data line that is quicker than the board reports, pulses that change all the time, a voltage halfway.
- A pin that the drawing ties to ground or to a supply, and that reads something else on the board, means a wire that is missing, loose or in another place. Coff.dev names it.

The [assistant](assistant.md) can do the same when you ask it why the real circuit behaves differently. It only looks.

## For whoever works on it

`packages/board-link/` speaks with the boards. It knows nothing of the window, of a browser or of a port: it gets a `Cable`.

```ts
interface Cable {
  open(heard: (bytes: Uint8Array) => void, gone: () => void, speed: number): Promise<void>;
  /** Fails with the word `stuck` when the board is there but takes no more. */
  write(bytes: Uint8Array): Promise<void>;
  setSignals(signals: { dtr?: boolean; rts?: boolean }): Promise<void>;
  setSpeed(speed: number): Promise<void>;
  close(): Promise<void>;
}
```

There are three: Web Serial in a browser (`apps/desktop/src/link.ts`), the serial port of the installed program (`apps/desktop/src/board/places.ts` and `src-tauri/src/serial.rs`), and the pretended boards of the tests.

| File | Protocol | Written after |
|---|---|---|
| `python.ts` | Raw REPL and raw paste | [MicroPython: the interactive interpreter](https://docs.micropython.org/en/latest/reference/repl.html) |
| `avr-loaders.ts` | STK500 version 1 and 2, AVR109 | The application notes AVR061, AVR068 and AVR109 of Atmel |
| `esp.ts`, `esp-image.ts` | The loader in the ROM of the chips of Espressif, and the head of their programs | [Serial Protocol](https://docs.espressif.com/projects/esptool/en/latest/esp32/advanced-topics/serial-protocol.html), [Firmware Image Format](https://docs.espressif.com/projects/esptool/en/latest/esp32/advanced-topics/firmware-image-format.html) |
| `uf2.ts`, `drive.ts` | UF2, and boards that show themselves as a drive | [USB Flashing Format](https://github.com/microsoft/uf2) |

The list of an ESP-IDF build is read in `apps/desktop/src/board/idf-build.ts`.

`packages/board-link/test/played-*.ts` are the pretended boards. They keep to those papers, time limits included, and can lose bytes, send noise, have the wrong chip, stay silent, never stop talking, take no more bytes or have their cable pulled. **No test opens a real port.** A new way to load gets a pretended board first.

A board of the catalogue is connected to its way in `known.ts`; for an AVR board that is one line in `avr-chips.ts` with the numbers from the `boards.txt` of its maker.

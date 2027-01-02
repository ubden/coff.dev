<div align="center">

<img src="docs/images/logo.png" width="96" alt="">

# Coff.dev

**An electronics lab on your computer.** Place real boards and parts, wire them, write the program, and watch it run.

Windows, macOS, Linux · works offline · free and open source

**[Try it in your browser](https://ubden.github.io/coff.dev/demo/?lang=en)** · [Download](#download) · [What it can do](#what-it-can-do) · [Compare](#how-it-compares) · [Türkçe](README.tr.md)

<img src="docs/images/tour.gif" width="960" alt="A ball game on a colour display, the same circuit in 3D, an ESP32-S3 in the place of an Arduino, and a robot that walks on six legs">

</div>

> **This is a preview.** Lights, displays, motors, sensors and robots work today. Nothing has been tried with a real board on a desk yet, and the installers are not signed. If something is wrong, [tell us](https://github.com/ubden/coff.dev/issues).

## Download

| System | Package |
|---|---|
| Windows 10 and 11 | `Coff.dev_…_x64-setup.exe` |
| macOS 13.3 and newer | `Coff.dev_…_aarch64.dmg` for Apple chips, `Coff.dev_…_x64.dmg` for Intel |
| Linux, x86-64, Ubuntu 22.04 or a system as new | `.AppImage`, `.deb` or `.rpm` |

All of them are on the [releases page](https://github.com/ubden/coff.dev/releases). If it is still empty, the first preview is being built; until then, [try it in your browser](https://ubden.github.io/coff.dev/demo/?lang=en) or [run it from the source](#run-it-from-the-source). winget and the Microsoft Store follow after the first preview.

- **Windows** may show a blue window that says the publisher is unknown. Choose "More info", then "Run anyway".
- **macOS** wants your permission once. Open Coff.dev and close the warning, then choose "Open Anyway" in System Settings, Privacy & Security.

Coff.dev looks for new versions by itself, shows what is new and installs them when you say so. Your open project comes back afterwards. You can switch this off on the page "About".

## A look inside

<table>
<tr>
<td width="50%"><img src="docs/images/touch.webp" alt="A touch display with eight coloured bars, wired to an ESP32"><br><b>Displays you can touch</b><br>Text, colour, touch and e-paper. What the program sends is what you see.</td>
<td width="50%"><img src="docs/images/3d.webp" alt="A weather station in 3D with the values on its small display"><br><b>The same circuit in 3D</b><br>Turn it round and compare it with the one on your desk. Without a graphics card, the processor draws it.</td>
</tr>
<tr>
<td width="50%"><img src="docs/images/blocks.webp" alt="A program for an Arduino Uno as blocks with whole sentences"><br><b>Blocks or text, as you like</b><br>Whole sentences with the names of your parts. It is the same program, so you go back and forth.</td>
<td width="50%"><img src="docs/images/greenhouse.webp" alt="A small greenhouse in 3D with plants, a pump and a window in the roof"><br><b>Places from everyday life</b><br>A greenhouse, a garage, a lift or an aquarium: your circuit looks after it.</td>
</tr>
<tr>
<td width="50%"><img src="docs/images/turret.webp" alt="A turret turns towards a moving target"><br><b>A turret that follows its target</b><br>Distance sensors see the target, two servos turn the head.</td>
<td width="50%"><img src="docs/images/conveyor.webp" alt="A conveyor belt sorts coloured cubes into boxes"><br><b>A conveyor that sorts by colour</b><br>A colour sensor looks at each cube, servos push it into its box.</td>
</tr>
<tr>
<td width="50%"><img src="docs/images/kits.webp" alt="Kits with their parts"><br><b>Kits and examples</b><br>910 examples in 17 kits, from the first light to a robot that walks.</td>
<td width="50%"><img src="docs/images/parts.webp" alt="Boards of the catalogue"><br><b>Boards and parts</b><br>Each with its limits, and where the values come from.</td>
</tr>
</table>

## How it compares

<picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/images/compare.en.dark.svg">
<img src="docs/images/compare.en.light.svg" alt="What simulators in the browser, drawing programs, SPICE programs and Coff.dev can do. The same table as text is below.">
</picture>

<details>
<summary>The table as text</summary>

| | Simulators in the browser | Drawing programs | SPICE programs | Coff.dev |
|---|---|---|---|---|
| Works without the internet and an account | Rarely | Yes | Yes | Yes |
| Your program runs inside of the drawing | Yes | Rarely | Rarely | Yes |
| Real voltages and currents | Some do | Some do | Yes | Yes |
| Finds wiring mistakes and says why | Some do | Rarely | Rarely | Yes |
| Pins show their limits and the source | Rarely | Rarely | Rarely | Yes |
| Displays, sensors and motors answer | Yes | Rarely | Rarely | Yes |
| Blocks and text are the same program | Some do | Rarely | No | Yes |
| Runs the .hex file of an Arduino Uno | Some do | Rarely | Rarely | Yes |
| WiFi, MQTT and Bluetooth as at home | Some do | Rarely | No | Yes |
| Robots drive, walk and carry in 3D | Rarely | No | No | Yes |
| Another board: wires and code follow | Rarely | Rarely | Rarely | Yes |
| Loads the program onto your real board | Some do | Some do | Rarely | Written, untried |
| Pins of your real board light up | Rarely | Rarely | Rarely | Written, untried |
| Frequency and noise analysis | Rarely | Rarely | Yes | Yes |
| Printed circuit boards | Rarely | Some do | Some do | No |

</details>

## What it can do

**Build**
- **213 boards and 1720 parts** of real products: Arduino, ESP32, Raspberry Pi, Pico, STM32, Teensy, micro:bit, Deneyap Kart, XIAO and others. Every pin and chip can be clicked and explains itself. Limits come with their source; what nobody confirmed says "unknown".
- **Another board in one step.** Put an ESP32 in the place of an Arduino: wires move to pins that can do the same work, the program follows, and a 5 V signal gets two resistors where the new board needs them.
- **Tidy wires.** Let them hang, or lay them in straight lines that find their way around the parts and lie next to each other. Pull a line or a corner where you want it.
- **Mistakes are found while you wire:** short circuits, 5 V on a 3.3 V pin, a forgotten resistor or GND, too much current.

**Run**
- **Arduino and MicroPython** programs run in the circuit, with suggestions while you write, line by line if you like, and mistakes explained in plain words. MicroPython has its prompt (`>>>`) too: stop the program with Ctrl+C and ask the board what is in its variables.
- **Programs of several files.** Sketches with tabs, headers and `.cpp` files, MicroPython with modules of your own. A library that is not built in is found by its name on the public lists of Arduino and MicroPython and comes with what it needs, or you add it as a `.zip` or a folder.
- **Blocks, text, or both side by side.** Every Arduino and Python program can be opened as blocks: whole sentences with the names of the parts on your desk. [Blocks and text are the same program](docs/block-coding.md), so you go back and forth as you like.
- **Python 3 on a Raspberry Pi,** from the Pi 1 to the Pi 5 and the Zero family: `gpiozero`, `RPi.GPIO`, I2C, SPI and serial lines, sensors and displays with the libraries of Adafruit, files, threads, asyncio and small web pages with Flask.
- **ESP-IDF.** Programs for an ESP32 that begin with `app_main()` run as they are, with the [headers of the chip maker](docs/esp-idf.md) for pins, PWM, analog inputs, I2C, SPI, serial lines, displays, lights, motors, pulse counters, timers, touch, the memory that stays, WiFi, HTTP, MQTT, and files on a memory card or in the flash. Saved as a folder, such a program is a project that `idf.py build` takes.
- **Machine code.** On an Uno, Nano, Mega, Leonardo or Digispark, compiled programs (`.hex`, `.elf`) and programs in [assembly](docs/machine-code.md) run instruction by instruction, exact to the cycle. Look into the registers, the memory and the stack while they do.
- **Real numbers.** Voltages and currents of the whole circuit are worked out, and [compared with the formulas](docs/accuracy.md). Slow the time down a thousand times and watch a capacitor fill.
- **One board by itself.** With several boards on the desk, stop, pause or restart one of them or pull its USB plug, while the others go on.
- **Options of the board** as in the Arduino program: clock, flash, partition table, extra memory, USB and more for the ESP32 family, the ESP8266, the Pico, the STM32 and the Teensy. What a program saves in the EEPROM, in Preferences, in files or on a card can stay with the project.
- **Displays, sensors and motors answer** to their usual libraries. Warm a sensor up with a slider, press on the display, point the remote.
- **Boards with a display, keys or sensors of their own,** such as those of M5Stack and LILYGO. Their displays light up, you press the keys on the case, tilt the whole board and shake it. M5Unified, LovyanGFX, TFT_eSPI, Arduino_GFX and the libraries of Adafruit draw on them.
- **Lights in rows and columns.** Digits, dot matrices and LEDs with two colours are lit by your own program, through a 74HC595 or by a bare MAX7219. Scan quickly and the picture stands still, scan slowly and it flickers, as your eye sees it.
- **Boards with two chips, fuses and cards.** Both chips of a sensor board or a clock module answer, each with its own library. A fuse melts when too much flows, and you put in a new one. You lay cards and key rings on an RFID reader, and they keep what a program writes on them.
- **Parts with their habits.** A gas sensor needs minutes to warm up, and you can skip the wait. An infrared LED on one board reaches the receiver of another one. You hold several fields of a touch pad at once, wave a hand over a gesture sensor, and a bare clock chip stands still until it gets its crystal.
- **Chips of your own.** Write a sensor or a chip that is not in the catalogue: its pins, its sliders and a small program in C. It is wired and checked like every other part and travels with the project. [Custom chips](docs/custom-chips.md) written for Wokwi open too.
- **Robots** on wheels, tracks, two, four, six and eight legs, a car that is steered, one that goes sideways, an arm, a hand, a conveyor belt, turrets, a drawing machine and a drone, in rooms with walls, lines, lamps, dust and hills.
- **Floors of your own.** Draw walls, ramps, hills, lamps and lines with the mouse or the keyboard, lay carpet, sand, ice and water, take a track from a picture, and save your floor as a file for others.
- **Everyday places** for circuits that are no robots: a garage, a car park, a crossing, a street at night, a clever room, a small house with a thermostat, a door with a lock, a doorbell, a hallway with an alarm, a kitchen, a lift, a greenhouse, a water tank, an aquarium, a plant shelf and a windmill. The app finds out which part does what, you can change it, and the same program runs on a real model.
- **Robots with weight.** A high load tips over in a quick curve, batteries get empty and the robot gets slower, sensors are as inexact as their data sheets say, and balls, boxes and cans roll and slide when they are hit. The same start gives the same run on every computer.
- **Your own robot and your own world.** Open a robot as a URDF with its STL, OBJ or GLB files and join its joints to servos and motors of your circuit, or write a [small world](docs/worlds.md) in JavaScript that reads pins and feeds sensors.
- **WiFi inside of the lab.** Put routers on the desk, walk away from one and watch the signal fade. Open the page of your board on a phone on the screen, read every packet and save them for Wireshark. Your programs reach the real internet only if you [open the way](docs/network.md), and it is shut again with the next project.
- **Boards that type.** A Leonardo, a Pico or an ESP32-S3 is a [keyboard, a mouse or a volume knob](docs/keyboard.md) for a small computer next to the program. An ESP32 does it over Bluetooth.
- **Boards talk to each other** over I2C, SPI and serial lines, with Arduino, MicroPython or registers. The list of messages shows who said what to whom, and different speeds give broken letters and a hint that names both.
- **Bluetooth Low Energy.** The same phone finds your board, reads and writes its values, and is a terminal for the Nordic UART service. Two boards find each other too.
- **The sound itself.** A program that plays digital sound (I2S) is heard on the speakers of your computer, and microphones work too, those on boards of Arduino among them. The screen tells you about a wrong pin or a sound with gaps.
- **Cameras and memory cards.** The camera of a board sees a drawn scene, a picture or video of yours, or what the camera of your computer sees. You look at its photos on the phone or among the files of the memory card.
- **PIO and RMT.** The small machines inside a Pico run programs of their own next to yours, written with `@asm_pio` or made by pioasm. The RMT of an ESP32 sends and measures pulses in the same way. Light strips, servos and dials work with them, exact to the step.
- **Serial monitor, plotter, meter and oscilloscope,** and on the desk a signal generator and a supply with a current limit. The meter reads volts, RMS, ohms and the current in a wire and says which way a diode sits; the oscilloscope has four channels, cursors and measured values, waits for an edge or a pulse, shows the spectrum and the distortion of a wave and saves recordings as CSV or VCD.
- **Fast lines with real edges.** Put a lead on an I2C, SPI, serial, one-wire, DHT, NeoPixel or I2S line and read the bits off the screen, with the bytes above them. The edges climb as slowly as your resistors let them. The logic analyzer shows many pins under each other, finds a byte or an address and opens `.vcd` recordings of other programs.
- **Models that makers publish.** Open the SPICE model of a diode, a transistor or a MOSFET. It becomes a part with legs and is worked out with the rest of your circuit. A line that is [not understood](docs/spice-models.md) is named, and nothing is guessed.
- **How long the battery lasts,** worked out from the circuit that runs, with the sleep of the board and the falling voltage. Let a day pass in a second and see when the board gives up.
- **As on a real desk.** Press buttons with the mouse or with a key of your keyboard. Drop a wire on another wire and they are joined. An LED without a resistor burns out, and you put in a new one.
- **Frequency and noise.** Put one lead on the input and one on the output: the meter draws how much of every frequency arrives, how far it shifts, and which part hisses the most.
- **Real parts are never exact.** A resistor marked 1 kΩ may have 950 Ω. The meter shows how far your result can move and which part moves it the most, with the numbers of the makers.

**Your own board**
- **Programs go onto it over USB:** MicroPython with all its files, or the file that the Arduino IDE builds, for Arduino boards with an AVR chip, the ESP32 family, the ESP8266, the Pico and the micro:bit. What is on the board now is shown first and can be [kept as a copy](docs/real-board.md).
- **A terminal** that finds the speed of the line by itself.
- **Live pins.** Add two lines to an Arduino program, and the pins of your board light up on the drawing and move the robot, an everyday place or a world of your own in 3D. The library is in [firmware/coff-link](firmware/coff-link). The installed program also reads boards over WiFi, a Raspberry Pi, and devices with WLED, Tasmota or ESPHome, by the [address that you type](docs/network.md#devices-that-you-have-at-home).

**Learn and share**
- **Examples and kits** in English and Turkish, each explained step by step. Filter them by what they are about, by board and by how hard they are. Seven need no board and no program.
- **Fault dictionary.** Paste the message you got and read what to do.
- **Bench tools:** LED resistor, resistor colours, voltage divider, Ohm's law, battery life, capacitor codes, pictures for displays.
- **An assistant, if you want one.** Say what you would like and it builds the circuit on your desk, finds a fault and proposes the repair, or gives you exercises. It needs your own key for Claude or OpenAI, or a model on your computer. What an answer did can be taken back with one press. If you like, it also writes on in your program in grey, and Tab takes that. It is off until you switch it on, and a school can [lock it](docs/assistant.md).
- **Record the running circuit** for up to 30 seconds. Play it back, stop anywhere and read the voltages of that moment.
- **Take it with you** as PNG, SVG, PDF or a page that opens in every browser, with the programs, a parts list and a wiring table. With a recording in it, the lights, displays and motors move in the page too.
- **To and from other places.** Projects of Wokwi open with their programs, libraries and tests, and yours can be saved as one. A project on GitHub opens by its address. The files of a memory card stay with the project, or come and go as a card image (`.img`).
- **A folder for git.** Save a project as [plain files](docs/project-format.md): the circuit, each program and each library for itself. Or work in the folder: the desk follows the files while you write them in another editor.
- **In VS Code.** The [extension](docs/vscode.md) opens a circuit next to your program and lists the mistakes with the others.
- **In a school.** [Install it without questions](docs/schools.md), put circuits for the class on the first page, and lock the assistant.
- **Without a window.** [Run and test circuits in a terminal or on GitHub](docs/command-line.md), or let Claude Code or Codex build and run them for you.

<img src="docs/images/boards.webp" alt="40 of the boards in the catalogue">

<details>
<summary><b>What does not work yet</b></summary>

- Programs are run by an interpreter. What it runs gives the results of a real board (samples are compared with the output of g++), and the time commands take is about right. `std::vector`, `map`, `set`, `queue`, `string`, `unique_ptr`, `sort` and their relatives work on all boards but the small ones with an AVR chip, whose own compiler has none of them either. Exceptions (`try`), `std::thread`, `std::bind` and streams (`std::cout`) do not work yet; the program tells you the line.
- Registers such as `PORTB`, `TCCR1A` and `ISR(...)` work on boards with an ATmega328P, ATmega2560, ATmega32U4 or ATtiny85. Those for I2C, SPI and the serial line work on the ATmega328P, ATmega2560 and ATmega32U4. The registers of all other chips do not yet. A program with a `main()` of its own instead of `setup()` and `loop()` works on these boards too.
- Machine code runs on boards with an ATmega328P, ATmega2560, ATmega32U4 or ATtiny85. The USB of the ATmega32U4 is missing, so `Serial` of a compiled Leonardo program stays silent and `Serial1` works. Assembly runs on its own, not within an Arduino program. [What the chip does and what not](docs/machine-code.md#what-does-not-work).
- Tasks, queues, semaphores and timers of FreeRTOS run on the ESP32 (on both cores) and on the Uno. Nobody counts the bytes on the stack of a task, so a stack that is a little too small goes unnoticed.
- A board can be the one that answers on I2C on every chip, on SPI only on boards with an AVR, an ESP32 or a chip of the Pico. CAN and RS-485 are not there yet.
- MicroPython behaves like version 1.25, with `machine.I2CTarget` from 1.26, and runs on boards with an ESP32, an ESP8266 or a chip of the Pico. The BBC micro:bit V2 runs its own, with `from microbit import *`: [what works and what differs](docs/microbit.md).
- On the Pico, DMA works in MicroPython but not in Arduino C++ yet. On the ESP32 the functions of the core (`rmtWrite`, `ledcAttach`) work, and of the [drivers of ESP-IDF](docs/esp-idf.md) those for pins, PWM, motors, analog inputs and outputs, I2C, SPI, serial lines, pulses, touch, displays, sound, WiFi and files. LVGL, CAN and the small processor for deep sleep (ULP) are not there.
- The large boards of Raspberry Pi (1 to 5 and the Zero family) run a Python 3 of our own with the usual libraries for pins. There is no Linux behind it: no `pip`, no `subprocess`, no camera, no NumPy, pandas or OpenCV. Long calculations take about 10 to 100 times longer than on the real board.
- 1176 of the 1720 parts have a chip, sensor or motor that does its work, with 173 different behaviours. 1499 parts carry the name of their maker, the others are sold without one. The screen names the parts that do not yet.
- On 25 of the 213 boards something that sits on them does not work here yet: Ethernet, Zigbee, a motion sensor or a speaker. The page of the board says what.
- The libraries are written by us after the public functions of the originals. A function that is rarely used can be missing. Libraries that you add yourself are read as they are; those with assembler, or with classes built on a class of a built-in library other than `Print` and `Stream`, do not work yet, and the program names the file and the line.
- Bluetooth Low Energy works between boards and with a phone, but without pairing (PIN, encryption). nRF52 boards of other makers and the micro:bit do not have it yet.
- With digital sound (I2S) the circuit takes each moment as one single tone; only the speakers of your computer play the samples themselves. A microphone hears a tone of 500 Hz, as loud as you set it with the slider.
- Everyday places are ready-made models: you choose the time of day, the weather and who does what, but walls and furniture stay where they are. They run in the app, not in the terminal.
- Free things in a room roll and slide but do not fall over or lie on each other, and only robots with wheels or tracks have weight. A robot from a URDF has no pictures on its surfaces, and `.dae` meshes cannot be read. When a real board drives the 3D view, a servo moves only after the program has named it once with `CoffLink.servo`. A world of your own runs only in the app, not in the terminal.
- Frequency analysis takes transistors as endlessly fast. In noise it counts resistors, diodes, transistors and op amps, but not other chips or the extra noise at very low frequencies.
- The assistant was tried with a server of our own that answers in the way of Claude, OpenAI and Ollama, not with the services themselves yet.
- The ways to the internet and to devices at home were tried with servers and devices that we play ourselves, not with real ones yet. A browser keeps back the answers of sites that do not agree (CORS), the installed program does not have this limit. [What passes and what does not](docs/network.md).
- Loading onto a real board was tried with pretended boards that answer as the makers describe it, not with real ones yet. Coff.dev does not compile Arduino C++ for a board: the Arduino IDE builds the file, and Coff.dev writes it. Uno R4, Nano Every, SAMD, nRF52, STM32 and Teensy cannot be written yet. [What works with which board](docs/real-board.md).

</details>

## Run it from the source

With [Node.js](https://nodejs.org) 24 or newer:

```sh
npm ci
npm run dev
```

Then open the address it shows. For the program in its own window see [docs/releasing.md](docs/releasing.md#the-window-on-your-own-computer).

## Repository

| Path | Contents |
|---|---|
| `apps/desktop/` | The interface, and in `src-tauri/` the window around it |
| `apps/vscode/` | The [extension for VS Code](docs/vscode.md) |
| `packages/catalog/` | Item format, drawing, checks for items, fault search |
| `packages/project/` | Circuits: nets, wiring rules, power budget, examples, kits |
| `packages/sketch/` | Arduino, MicroPython and Python 3 programs: reads them, runs them in the circuit |
| `packages/tiles/` | Arduino and Python programs [as blocks](docs/block-coding.md): reads them and writes each step back into the text |
| `packages/avr/` | The [AVR chips](docs/machine-code.md) of Arduino boards, instruction by instruction, with an assembler |
| `packages/robot/` | Robots and everyday places: how they move and what sensors notice there |
| `packages/assistant/` | The [assistant](docs/assistant.md): talks to a model and gives it tools for the circuit |
| `packages/board-link/` | Speaks with [real boards](docs/real-board.md): reads what is on them and writes programs |
| `packages/cli/` | The [command line](docs/command-line.md) and the server for assistants |
| `packages/canvas/`, `packages/world3d/` | The desk as a drawing and in 3D, the floor of the robot, everyday places |
| `firmware/` | What shows the pins of a real board: an Arduino library, and a Python file each for [MicroPython](firmware/coff-link-micropython/README.md) and the Raspberry Pi |
| `boards/`, `parts/` | One folder per product: values, sources, drawing |
| `content/` | Examples, ready blocks, kits, fault dictionary |
| `docs/` | How [items](docs/item-format.md), [examples](docs/lesson-format.md) and [ready blocks](docs/block-format.md) are written, how a [chip of your own](docs/custom-chips.md) is made and the [model of a maker](docs/spice-models.md) is opened, [how exact](docs/accuracy.md) the circuit is, how [machine code](docs/machine-code.md), programs for [ESP-IDF](docs/esp-idf.md) and the Python of the [micro:bit](docs/microbit.md) run, how the [assistant](docs/assistant.md) is set up or locked, how a program gets onto a [real board](docs/real-board.md), what the [network](docs/network.md) can do, how a [version](docs/releasing.md) is released |
| `data/` | Candidate boards and parts, not yet verified |
| `site/` | The [page of the project](https://ubden.github.io/coff.dev/), written by `npm run site` |
| `tools/` | Checks and helper scripts |

The interface uses React and TypeScript, PixiJS for the drawing and three.js for 3D. The window uses Tauri, written in Rust. `npm test`, `npm run typecheck` and `npm run items` are the checks to run before you send something.

## Contributing

A new board or part is one file and needs no programming: see [docs/item-format.md](docs/item-format.md). Everything else is in [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems as described in [SECURITY.md](SECURITY.md).

## License

| What | License |
|---|---|
| Code | [MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE), your choice |
| Drawings and examples | [CC BY-SA 4.0](LICENSES/CC-BY-SA-4.0.txt) |
| Pin and part data | [CC0 1.0](LICENSES/CC0-1.0.txt) |

Board and part names belong to their owners. They are used only to say which product a drawing or a value describes. Coff.dev is not affiliated with or endorsed by those companies.

Made by Ubden®. Contact: support@ubden.com

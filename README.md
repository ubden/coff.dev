# Coff.dev

An open source electronics lab for Windows, macOS and Linux. Place real boards and parts, wire them, write code, run the circuit, and connect the real board on your desk.

[Türkçe](README.tr.md)

> **Status: early development.** There is nothing to download yet. "What works today" is honest; everything under "What we are building" is still ahead.

## What works today

Run it from the source and open it in a browser:

```sh
npm ci
npm run dev
```

- **Desk.** Place boards and parts, plug legs into a breadboard, pull wires, undo, save to a file. The same circuit as a drawing or in 3D, on a dark or a light page.
- **Wiring check.** Short circuits, 5 V on a 3.3 V pin, a forgotten resistor or GND, too much current: found from the values in the datasheets, while you wire.
- **Programs run.** Write an Arduino sketch next to the drawing, with colours, suggestions and a line of help for each command, and run it in the circuit: pins drive real voltages, `analogRead` reads them, the serial monitor talks to you. Go through it line by line, stop it at a line and watch its variables. Mistakes are explained in plain words.
- **MicroPython runs as well.** On boards with an ESP32, an ESP8266 or an RP2040: pins, PWM, I2C, timers, threads, `asyncio`, files, and the usual modules for displays, sensors and servos, `picozero` among them. The error message of the board comes with a sentence in plain words.
- **WiFi inside of the lab.** A board joins a network that exists only in Coff.dev. Open its page on a phone on the screen, or let two boards send each other messages. The program does not reach the internet.
- **A terminal for your own board.** Plug it in and read what it writes, whatever is on it. Coff.dev finds the speed of the line by itself.
- **Your own board, live.** Add two lines to an Arduino program and plug the board in: its pins light up on the drawing. The library is in [firmware/coff-link](firmware/coff-link). We have not tried it with a real board yet; if you do, please tell us.
- **Displays, sensors and motors work with their usual libraries.** Text and colour displays, touch, electronic paper, colour lights, number displays, climate, motion, distance, light, weight and current sensors, clocks, keypads, card readers, infrared remotes, servos, steppers and small motors. Move a slider to warm a sensor up, point the remote, press on the display, and the program notices.
- **Power on.** Voltages and currents of the whole circuit are worked out. Without a program you set the pins of the board yourself. Press the buttons, turn the knobs, and watch LEDs shine and the current move through the wires. An LED without a resistor or a short circuit shows up in numbers.
- **Time passes.** Capacitors fill, a pin can switch as with `analogWrite`, a 555 blinks, a 4017 counts, motor drivers turn the motor both ways. Slow the time down a thousand times or stop it.
- **Another board in one step.** Pick a board and put an ESP32, a Pico or any other in its place. The wires move to pins that can do the same work, the pin numbers and the servo library in the program change with them, sensors get the voltage of the new board, and a signal of 5 V gets two resistors. What the program cannot settle is listed line by line. Every lesson opens with another board as well.
- **Robots.** A circuit with two gear motors gets wheels or tracks and drives through a room with walls, a line to follow, a lamp, a hill. Four servos make an arm that picks up cubes, twelve make a robot that walks on four legs and falls over when it loses its balance. One gear motor moves a conveyor belt, where sensors look at the cubes that go by and servos sort them into boxes. Two or three servos with a distance sensor make a turret that follows a cardboard target with its laser or knocks it over with a foam ball. The motors turn as fast as their voltage says, and distance, line, light and flame sensors notice what is around them. Pick the robot up, take it apart with a slider, move the boxes, draw your own track.
- **Meter and oscilloscope.** Put up to three leads on pins of the drawing and see the voltage, its shape, the frequency and the duty cycle.
- **Parts that explain themselves.** Every pin and chip of a drawing can be clicked. Limits come with their source; what nobody confirmed says "unknown".
- **Compatibility and power budget** for each part and board, and boards side by side in one table.
- **Take it with you.** A circuit as PNG, SVG, PDF or a page that opens in every browser, with a parts list and a wiring table for spreadsheets.
- **Open Wokwi circuits** from a `diagram.json` or the downloaded archive.
- **Tools for the bench:** LED resistor, resistor colours, voltage divider, Ohm's law, battery life, capacitor codes, and a converter that turns a picture into code for a display.
- **53 lessons in ten kits.** Seven need no board and no program and run right on the lesson page: a light that fades, a stairs light, a running light, a motor that turns both ways. Five build a robot car, the last one driven from a phone, three a tank, an arm and a robot on legs, one a conveyor line that sorts by colour, and two a turret that finds its target. Five more, all with an ESP32, find the way out of a maze, balance on two wheels, walk on two and on six legs, and play rock, paper, scissors with a hand. Four are about displays: a car park barrier with an LCD, a xylophone on a touch screen, a ball game in colour and a door sign of e-paper that needs no power. The others are for Arduino Uno, ESP32 and Raspberry Pi Pico, with circuits that pass the wiring check and programs for the Arduino IDE or MicroPython. All of them run on their page.
- **Ask somebody.** Copy a circuit as text with its limits and warnings and paste it into a chat with a friend or an assistant.
- **Fault dictionary.** Paste the message you got and read what to do.

Sketches are run by an interpreter: results are those of a real board (samples are compared with the output of g++), the time commands take is about right. MicroPython behaves like version 1.25. Bluetooth Low Energy is not there yet. Of the 144 parts in the catalogue 78 have a chip, sensor or motor that does its work; the screen names the parts that do not yet. The libraries are written by us after the public functions of the originals, so rarely used functions can be missing.

## What we are building

- **Real boards and parts.** Drawings of actual products. Every pin and chip can be clicked and explains itself, with its limits and the source of each value.
- **A real circuit.** Pins are voltage sources with resistance, so current, short circuits and 5 V / 3.3 V mistakes show up.
- **Works offline.** Compiling and simulating happen on your computer, without an account.
- **2D and 3D.** The same project as a bench drawing or as a moving robot.
- **Fault finding.** Rules that point at the wiring or code mistake, with an optional AI explanation.
- **Turkish and English** from the first day.

## How it is built

The interface uses React and TypeScript, PixiJS for the drawing and three.js for 3D. The simulation engine will be written in Rust and the window will use Tauri. Several open source microcontroller engines will sit behind one interface, so each board family can use the one that fits it best.

## Repository

| Path | Contents |
|---|---|
| `apps/desktop/` | The interface |
| `packages/catalog/` | Item format, drawing, checks for items, fault search |
| `packages/project/` | Circuits: nets, wiring rules, power budget, lessons, kits |
| `packages/sketch/` | Arduino and MicroPython programs: reads them, runs them in the circuit |
| `packages/robot/` | Robots on wheels, tracks and legs, an arm, a conveyor and a turret: how they move and what their sensors notice |
| `packages/canvas/`, `packages/world3d/` | The desk as a drawing and in 3D, the floor of the robot |
| `firmware/` | The Arduino library that shows the pins of a real board |
| `boards/`, `parts/` | One folder per product: values, sources, drawing |
| `content/` | Lessons, kits, fault dictionary |
| `docs/` | [How an item file is written](docs/item-format.md) |
| `data/` | Candidate boards and parts, not yet verified |
| `tools/` | Repository rules and helper scripts |

`npm test`, `npm run typecheck` and `npm run items` are the checks CI runs.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md), and for the files of the catalogue and the lessons [docs/item-format.md](docs/item-format.md) and [docs/lesson-format.md](docs/lesson-format.md). Report security problems as described in [SECURITY.md](SECURITY.md).

## License

| What | License |
|---|---|
| Code | [MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE), your choice |
| Drawings and lessons | [CC BY-SA 4.0](LICENSES/CC-BY-SA-4.0.txt) |
| Pin and part data | [CC0 1.0](LICENSES/CC0-1.0.txt) |

Board and part names belong to their owners. They are used only to say which product a drawing or a value describes. Coff.dev is not affiliated with or endorsed by those companies.

Made by Ubden®. Contact: support@ubden.com

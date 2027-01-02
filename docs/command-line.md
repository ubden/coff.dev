# Circuits without a window

`packages/cli` checks circuits and runs their programs in a terminal, on GitHub, or for an assistant such as Claude Code or Codex. It works out the same things as the app: volts, currents, lights, displays, motors and text on the serial port.

It needs [Node.js](https://nodejs.org) 24 or newer and a copy of this repository. Nothing has to be installed or built:

```sh
git clone --depth 1 https://github.com/ubden/coff.dev
node coff.dev/packages/cli/coff.mjs help
```

The examples below write `coff` for `node coff.dev/packages/cli/coff.mjs`.

## Commands

| Command | What it does |
|---|---|
| `coff check <circuit...>` | Looks for mistakes in the wiring |
| `coff run <circuit>` | Switches the power on and tells what happens |
| `coff test [file or folder...]` | Runs tests |
| `coff tell <circuit>` | The circuit in words |
| `coff draw <circuit> <file>` | A drawing as `.svg`, or as an `.html` page that shows where each pin goes |
| `coff find <words>`, `coff part <id>` | Searches the catalogue, tells the pins and limits of a part |
| `coff boards`, `coff libraries [words]`, `coff examples` | What there is. `coff libraries stepper` finds the built-in libraries for stepper motors |
| `coff init <folder>` | A folder for git: a circuit, its program, a test and a workflow |
| `coff export <circuit> <folder or .zip>` | The circuit as a project of Wokwi, and a note of what does not exist there |
| `coff mcp [folder]` | A server for assistants, see below |

A circuit is a `.coff` file, the folder of a project (see [project-format.md](project-format.md)), a page saved by Coff.dev, a `diagram.json` of Wokwi with its program next to it, or `example:<name>`.

`coff run` takes these options: `--for <seconds>`, `--program [board=]<file.ino, file.py, file.S, file.hex or folder>`, `--library <zip or folder>`, `--send <text>`, `--expect <text>`, `--reject <text>`, `--measure <part.pin>` and `--vcd <file>` for a recording that PulseView and GTKWave open. The recording has every bit of I2C, SPI, serial, one-wire and NeoPixel lines, for the first 50,000 messages.

A program of several files is a folder, as the Arduino IDE has it: `coff run circuit.coff --program Lamp` takes `Lamp/Lamp.ino` with its other `.ino`, `.h` and `.cpp` files. A folder with a `main.py` is a program in MicroPython, or in Python 3 for a Raspberry Pi, with its modules and the files it opens. For boards with an AVR chip `--program` also takes assembly (`.S`, `.asm`) and compiled programs (`.hex`, `.elf`, `.bin`), see [machine-code.md](machine-code.md). `--library` adds a library that does not come with Coff.dev, from the `.zip` file or the folder that the Arduino IDE would take, or from a `.py` file. It can have up to 400 files. When a header is built in as well, the built-in library is used and the command says so. It works for `coff test` too.

Everywhere: `--lang en` or `--lang tr`, `--json` for other programs, and `--limit <seconds>`, after which a run is stopped (60 without it). What was left out while a circuit was opened stands under `notes` in the JSON; without `--json` it goes to the error output. What a person should know about a run although nothing is wrong stands under `facts`, or behind "Note:": that the time comes from this computer, for example. It does not change the exit code.

| Exit code | Meaning |
|---|---|
| 0 | All right |
| 1 | Something is wrong with the circuit, its program or a promise of the test |
| 2 | Wrong use, or a file that cannot be read |
| 3 | It took too long |

## Tests

A test is a file that ends in `.check.json`:

```json
{
  "circuit": "lamp.coff",
  "program": "lamp.ino",
  "check": [
    { "name": "at rest", "run": 0.3, "said": "off", "lit": { "led": false } },
    { "name": "pressed", "hold": { "button": true }, "run": 0.3, "lit": { "led": true }, "volts": { "uno.D8": [4.5, 5] } },
    { "name": "let go", "hold": { "button": false }, "run": 0.3, "lit": { "led": false } }
  ]
}
```

A [world of one's own](worlds.md) is written in JavaScript and runs only in the app. The commands say so and go on without it; `hold` gives the sensors their values instead. It is the same with the [everyday place](project-format.md#an-everyday-place) of a circuit.

`program` is not needed if the circuit holds its program. With several boards it names one file for each: `{ "uno": "a.ino", "esp": "b.py" }`. A Raspberry Pi with Linux (1 to 5 and Zero) takes only Python 3, so its file ends in `.py`. Each of them may be a folder with a program of several files; for Python it has a `main.py`. `"libraries": ["Knob.zip"]` adds libraries that do not come with Coff.dev. Paths start at the folder of the test.

The steps follow each other, and the circuit goes on running between them:

| Field | Meaning |
|---|---|
| `name` | What the step is called in the report |
| `hold` | What hands do from now on: `true` presses a button, `false` lets it go, `0` to `1` turns a knob, `{ "celsius": 30 }` changes what is around a sensor or moves the slider of a chip of your own, `{ "pressed": ["RESET"] }` holds a button of a board, `{ "touched": ["GPIO4"] }` puts a finger on a pin, `{ "fingers": [1, 3] }` holds two pads of a touch module, `{ "warm": true }` skips the time that a gas or motion sensor needs to warm up, `{ "stopped": true }`, `{ "paused": true }` and `{ "unplugged": true }` do that to one board while the others go on |
| `clock` | The time that the internet and satellites tell, `"2026-10-25T06:59:50Z"`, in the first step |
| `send` | Typed into the serial window |
| `run` | Seconds that go by, 60 at most in a step |
| `until` | `["Ready"]`: the step ends as soon as the program has printed these texts in this order. `run` is then the longest time to wait |
| `said`, `unsaid` | Texts the program printed, or did not print, since the last step |
| `typed`, `pointer` | What a board that is a [keyboard or a mouse](keyboard.md) did to the computer: `"Hello"` stands on its page, `"Ctrl+C"` or `"Volume up"` was pressed since the last step; `{ "x": [700, 760], "y": [350, 370], "left": [1, 1], "wheel": [0, 0] }` on a screen of 1280 x 720 dots |
| `lit` | `{ "led": true, "strip.0": "#ff0000" }` |
| `volts`, `milliamps`, `hertz` | `{ "uno.D9": [least, most] }` |
| `reads` | `{ "uno.A4": "START 0x27 W ACK" }`: what can be read off the edges of an I2C, SPI, serial, one-wire, DHT, NeoPixel or I2S line |
| `climbs` | `{ "uno.A4": [least, most] }`: microseconds in which a line with a pull-up resistor climbs from 30 to 70 percent |
| `lasts` | `{ "battery": [least, most] }`: hours that a battery lasts with the mean current so far |
| `degrees`, `rpm`, `sounds` | `{ "motor": [least, most] }`. `sounds` is in hertz; `false` stands for silence |
| `pulled` | `{ "relay": true }`: the coil of a relay or a solenoid pulls |
| `shows`, `hides` | Text on a display for letters; text that must not stand there |
| `shown` | `{ "clock": "12:34", "matrix": ["..##..", ".#..#."] }`: digits made of bars, or the rows of a field of lights from the top, `#` for lit and `.` for dark |
| `drawn`, `changed` | `{ "oled": [5, 40] }`: percent of the dots that are not the ground; displays with another picture than before |
| `visit`, `page` | `{ "address": "http://192.168.1.100/" }`: a phone opens this address, and `page` stands in the answer. It is in the WiFi at home, or in the network of the first router on the desk, unless `network` and `password` name one that a board opened; `method` and `body` send a form |
| `packets` | `"DNS"`, `"HTTP Asks for /led"`: packets that went over the WiFi since the last step, by their kind or by words as the [Network window](network.md) shows them |
| `bluetooth` | `{ "connect": "Lamp", "hear": "2a19", "write": { "2a56": 1 } }`: a phone connects over Bluetooth LE to the device that calls out under this name, listens to changes of values and writes values. It stays connected in the next steps until one says `"leave": true`. `"away": 3` puts the phone three metres away (beyond about 60 the two lose each other), `"beacon": true` lets it call out itself as `Phone` |
| `values` | `{ "2a19": [80, 90] }`: what stands in a Bluetooth value of that device, by its UUID: a text, or a number as `[least, most]` |
| `noted` | Words of a warning or a note that belongs to this step, for example `gets no power` after a switch was opened. All others make the test fail |
| `looks` | `{ "oled": "oled.png" }`: the picture on a display is the one in the file. `coff test --update` writes the files anew |

A test also fails without any promise when the wiring check warns, a part carries too much, the supply is shorted or the program has a mistake.

Parts are called by their name in the circuit file, by their name on the desk, or by their model as long as there is only one of it. A name that does not exist is answered with the names that do.

## Projects of Wokwi

`coff check`, `run`, `test` and `draw` take a `diagram.json` or its folder. What lies next to it comes along: `sketch.ino` with its tabs, `main.py` with its modules, `libraries.txt`, `wokwi.toml`, chips of your own (`*.chip.json` with `*.chip.c`) and the files for a memory card. With several boards each one gets its own program: from the folder or the file with the name of the board, or from the `[[mcu]]` entries of `wokwi.toml`. Parts that are missing here are named, with what one could take instead, and so are libraries that are not built in.

A scenario such as `blink.test.yaml` next to the diagram runs as a test: `coff test blink.test.yaml`, or `coff test` for all of them. The steps `delay`, `set-control`, `wait-serial`, `write-serial`, `expect-pin` and `touch` have a match here. Pictures of the screen are left out, and the report says so. What fails is told with the numbers of the steps in the file.

`coff export circuit.coff lamp.zip` goes the other way and names what does not exist there. Programs of boards that Wokwi does not have are in the folder `other-boards`. Corners that somebody set at the wires of a diagram are kept in both directions.

## On GitHub

```yaml
name: circuit
on: [push, pull_request]
permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: ubden/coff.dev@main
        with:
          path: |
            lamp.check.json
            robots
```

Without `path` it runs every test of the repository. Mistakes are marked in the list of changes. Until the first version is out, `@main` changes without notice; a commit id in its place keeps it as it is.

Elsewhere the lines at the top of this page do the same in every system that has Node.js.

## For an assistant

`coff mcp` lets an assistant look up parts, build circuits, run them and see what the displays show, with the [Model Context Protocol](https://modelcontextprotocol.io). The assistant runs on your own subscription; Coff.dev sends nothing anywhere. The app has the same commands ready to copy under Tools, "AI assistant", and can show a circuit while the assistant changes its file: see [The assistant](assistant.md).

Claude Code, in the folder of your project:

```sh
claude mcp add coff -- node /path/to/coff.dev/packages/cli/coff.mjs mcp
```

Codex, in `~/.codex/config.toml`:

```toml
[mcp_servers.coff]
command = "node"
args = ["/path/to/coff.dev/packages/cli/coff.mjs", "mcp", "/path/to/your/project"]
default_tools_approval_mode = "approve"
```

The last line lets Codex write circuit files into that folder without asking each time. Leave it out if you want to be asked; `codex exec`, which nobody can answer, then only reads.

Then ask for something like: "Build a night light with an Arduino Uno and an LDR in `night.coff`, and run it to see whether it works." The file opens in Coff.dev.

| Tool | What it does |
|---|---|
| `find_parts`, `describe_part` | Search the catalogue; pins, limits and wiring of a part |
| `find_examples`, `list_libraries` | Finished circuits; the libraries that are built in |
| `write_circuit` | Builds or changes a circuit. A wish with a mistake in it changes nothing |
| `write_chip` | Makes or changes a [chip of your own](custom-chips.md) in a circuit: its description and its program in C |
| `read_circuit`, `check_circuit` | The circuit in words; mistakes in the wiring |
| `run_circuit` | Runs it, presses buttons, warms sensors up, measures, and gives displays as pictures |
| `draw_circuit` | A drawing for people |
| `explain_error` | Looks a message up in the fault dictionary |

It reads and writes only inside the folder it was started in, and writes only `.coff`, `.svg` and `.html` files. It opens no connection to the internet.

The first search keeps a copy of the catalogue in the cache folder of your user (`Coff.dev/cache` in `%LOCALAPPDATA%`, `~/Library/Caches/Coff.dev` or `~/.cache/coff.dev`), so that the next one starts sooner. You can delete it at any time.

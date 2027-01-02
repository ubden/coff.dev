# Lessons and kits

A lesson is one file, `content/lessons/<id>.json`. A kit is a list of lessons for the parts of one box, `content/kits/<id>.json`. Both are read by the app as they are; there is no build step.

## Lesson

| Field | Meaning |
|---|---|
| `id` | Same as the file name, lower case with dashes |
| `order` | Position in the list, a number no other lesson has |
| `title`, `summary` | Turkish and English, like every text here: `{ "tr": "...", "en": "..." }` |
| `minutes` | Time a beginner needs, building included |
| `topic` | Left out, unless the app would sort it in wrongly: `light`, `sound`, `displays`, `sensors`, `motors`, `robots`, `wireless` or `power` |
| `level` | The same for `first`, `middle` and `advanced` |
| `added` | The day it was added, `2027-01-15`. "Newest first" goes by it. Lessons without it count as from the first day |
| `view` | `blocks`: the program is shown as blocks when the lesson is put on the desk. Left out, the app shows it as the person had it last. See [block-coding.md](block-coding.md) |
| `project` | The finished circuit, the same format the app saves |
| `steps` | `title`, `text` and, if the step talks about pins, `pins` as `[["uno", "D8"], ["led", "A"]]`. The drawing points at them |
| `code` | The program, once with Turkish and once with English comments. Left out for a circuit without a board |
| `files` | Further files of the program, once in Turkish and once in English like `code`: `{ "tr": [{ "name": "Lamp.h", "text": "..." }], "en": [...] }`. Libraries of its own stand in the `project`, under `libraries` |
| `chips` | The programs of its own chips with Turkish comments, by the name of the chip: `{ "dice": "..." }`. The chips themselves stand in the `project` with English ones, see [custom-chips.md](custom-chips.md) |
| `others` | The programs of further boards with Turkish comments and texts, by the name of the board in `items`: `{ "boat": "..." }`. The boards themselves have the English ones in their `code` in the `project`. Left out when such a program has nothing to translate |
| `language` | Left out for an Arduino sketch, `python` for MicroPython and for the Python 3 of a Raspberry Pi, `assembly` for the [machine code](machine-code.md) of an AVR chip |
| `questions` | `ask` and `answer`: something to think about, not a test |
| `check` | What the finished circuit does. The tests run it and look, see below. Every new lesson has one |

The list of the app is called "Examples". It works out by itself what a lesson is about and how hard it is: the subjects come from the parts and the libraries, the level from the minutes, the wires, the lines of the program and the number of different parts. The rules are in [find-lessons.ts](../apps/desktop/src/find-lessons.ts). A `topic` in the file comes first and the subjects that were worked out come after it; a `level` in the file takes the place of the other one.

The easiest way to get `project`: build the circuit in the app, save it, and copy the content of the file.

Every circuit needs something that gives power. A battery or supply on the desk does, and a board gets it over its USB cable. `"feed"` on a board in `items` says what is at the other end of that cable: `computer` (500 mA), `charger` or `bank` (2 A), or `none` for no cable. Leave it out where the app is right by itself: no cable when a battery is wired to an input of the board, a power bank for a robot, a charger for a Raspberry Pi with Linux and for a board that takes 500 mA or more, and a computer for all others.

A circuit whose motors can move something can also have a `drive`, the floor its robot moves on: `{ "place": "line" }`. The places are in [places.ts](../packages/robot/src/places.ts). The motors and sensors say which robot it is:

| Parts | Robot |
|---|---|
| Two or four gear motors | Wheels or tracks |
| One gear motor with a sensor or servos | A conveyor belt, or a car that is steered |
| Two step motors, a servo for the pen | A drawing machine |
| Four, five, eight and more servos | An arm, a hand, legs |
| One to three servos with a distance sensor, a laser or light sensors | A radar, a turret, a panel that follows the sun |
| Four quick motors with propellers and a gyroscope | A drone |

Where the same parts are enough for several robots, `"build"` says which one: `wheels`, `tracks`, `balance` or, with step motors, `plotter` for two motors, `mecanum` for four, `belt` or `car` for one motor and a servo, `arm` or `biped` for four servos, `arm` or `hand` for five, `four`, `six` or `eight` legs for more. Without it the first of these is taken, and six legs from 18 servos on. On a robot with wheels a servo turns the first distance sensor; without one it holds a pen, which draws from 100 degrees on. A quick motor on it is a fan that blows ahead. `things` in the `drive` puts walls, lines, lamps, cubes, squares, hills, boards, ramps, areas with another ground and things that only some sensors notice on the floor in place of those that belong to it, see [project-format.md](project-format.md#the-floor-of-a-robot). Weight, batteries that get empty, noise, balls that roll and a world of one's own stand beside them, see [project-format.md](project-format.md#a-robot-that-is-real).

The motors of four wheels are read from left to right: front and back left, then front and back right. The two motors that lie further up on the desk are the front of a drone. The servos are read in the order they lie on the desk, row by row from left to right: base, shoulder, elbow and claw of an arm; hip, thigh and knee of each leg, front left, front right, back left, back right; both hips and then both feet of a robot on two legs; the fingers of a hand from the thumb on. The first two servos beside a belt turn an arm across it: 90 degrees is out of the way, 45 sends a cube aside. Its sensors hang above the belt, the one that lies furthest to the left on the desk comes first. The servos of a turret turn its head, lift it, and draw the pusher that throws a ball: back below 60 degrees, gone at 120. The lesson page then shows the robot next to the drawing.

A circuit that is no robot can work in an everyday place instead: `"scene": { "place": "garage" }` beside `items` and `wires`. The places are in [packages/robot/src/scenes](../packages/robot/src/scenes): `garage`, `carpark`, `crossing`, `street`, `room`, `house`, `door`, `doorbell`, `hallway`, `kitchen`, `lift`, `greenhouse`, `tank`, `aquarium`, `shelf` and `wind`. Each has things that the circuit moves and things that it feels, and finds the parts for them by their kind. The program knows nothing about it, so the same program runs on a real model. [project-format.md](project-format.md#an-everyday-place) tells what else stands in a `scene`. The checks below run without the place. Whether the door really opened is looked at in [scene-lessons.test.ts](../apps/desktop/test/scene-lessons.test.ts), so add your lesson there.

### `check`: what the lesson promises

A list of moments, one after the other, without switching off in between. Each one says what a person does, how many seconds go by, and what there is to see then:

```json
"check": [
  { "run": 0.3, "lit": { "led": false } },
  { "hold": { "button": { "closed": [0] } }, "run": 0.2, "lit": { "led": true }, "said": "pressed" }
]
```

| Field | Meaning |
|---|---|
| `hold` | Hands on parts: `closed` contacts of a button or switch, a knob or the light on a light sensor as `turned` from 0 to 1, what there is around a sensor as `sense` (`{ "card": 2 }` lays the second card on a reader, `0` takes it away), a `finger` on a display, `pressed` buttons of a board by their pin, or `RESET`, `touched` pins of a board that feel a finger, `fingers` for all pads of a touch module that are held at once (`[1, 3]`, counted from 1), and `warm` (`true`) for a sensor that somebody does not want to wait for. A board by itself can be `stopped`, `paused` or `unplugged` (`true`) while all others go on. `{}` lets go |
| `clock` | The time that the internet and satellites tell, `"2026-10-25T06:59:50Z"`, in the first check. Without it every check starts on 14 March 2027 at 9:30 in Greenwich. `__DATE__` and `__TIME__` of the programs are that moment too |
| `send` | A line for the serial window. Enter is pressed at the end by itself; `\n` inside of it makes two lines |
| `run` | Seconds until the look, 60 at most |
| `until` | Texts that end the wait as soon as the program has printed them in this order. `run` is then the longest time to wait |
| `said`, `unsaid` | The program printed these texts since the last look, in this order; it printed none of those. Texts are the English ones |
| `typed`, `pointer` | What a board that is a [keyboard or a mouse](keyboard.md) did to the computer: a text stands on its page, or a key such as `"Ctrl+C"` or `"Volume up"` was pressed since the last look; `{ "x": [700, 760], "left": [1, 1] }` with `x`, `y`, `left`, `right`, `middle` and `wheel`, on a screen of 1280 x 720 dots |
| `lit` | `true`, `false` or a color such as `"#ff0000"`. An LED goes by its part, `led`; one of several by its name too, `rgb.R`, `strip.0`, `digits.0a` or `matrix.3,5`. A light on a module or a board that follows a pin goes by that pin: `relay.IN1`, `uno.D13`. The lights of a [micro:bit](microbit.md) go by row and column: `board.0,4` |
| `volts`, `milliamps` | At a pin, as `[from, to]`. The mean of the last 20 ms |
| `hertz` | How often the voltage at a pin goes up and down |
| `reads` | What can be read off the edges at a pin of a fast line, as with an oscilloscope: `{ "uno.A4": "START 0x27 W ACK" }`, or several texts in this order. I2C and SPI at the data line, serial lines at TX, one-wire, DHT and NeoPixel lines at the pin of the board, digital sound (I2S) at its data line: `"L 1200 R -350"`. Only the last messages are kept |
| `climbs` | Microseconds in which an I2C or one-wire line climbs from 30 to 70 percent of its height, as `[from, to]` |
| `lasts` | Hours that a battery lasts with the mean current so far, until it is empty or the board gives up, as `[from, to]` |
| `degrees`, `rpm` | How a servo or step motor stands, how fast a motor turns |
| `pulled` | `true` while the coil of a relay or a solenoid pulls, `false` after it has let go |
| `sounds` | The tone of a buzzer or speaker in Hz as `[from, to]`, or `false` |
| `shows`, `hides` | Texts on a display for letters; texts that do not stand there any more, or not yet |
| `shown` | Digits made of bars, `{ "clock": "12:34" }` with a space for a dark digit, a point where one is lit and a colon when both of its dots are, or the picture on a field of lights, its rows from the top: `{ "matrix": ["..##..", ".#..#."] }`. `#` is lit, `.` is dark, and where a light can have several colors `R`, `G`, `Y` and so on ask for one. It is what an eye sees: the mean of the last 20 ms |
| `drawn`, `changed` | Percent of the dots of any other display that are not the ground; displays with another picture than at the last look |
| `visit`, `page` | The phone opens an address, `{ "address": "http://192.168.4.1/", "network": "Lamp", "password": "12345678" }`, and `page` stands in the answer. Without `network` it is in the WiFi at home, or in the network of the first router on the desk. `method` and `body` send a form. With a `network` and no `address` the phone only joins it |
| `packets` | What went over the WiFi since the last look: a kind such as `"DNS"`, or words as the [Network window](network.md) shows them, `"HTTP Asks for /led"` |
| `bluetooth` | The phone uses Bluetooth LE: `{ "connect": "Lamp", "hear": "2a19", "write": { "2a56": 1 } }`. It connects to the device that calls out under this name, listens to changes and writes values, all by their UUID. It stays connected in the next checks until one says `"leave": true`. `"away": 3` puts it three metres away (beyond about 60 the two lose each other), `"beacon": true` lets it call out itself as `Phone` |
| `values` | What stands in Bluetooth values of that device, `{ "2a19": [80, 90] }`: a text, or a number as `[from, to]`. With `hear` it is the last one that came, without it the phone reads it |
| `noted` | Words of a hint or a warning that belongs to this moment: a wire that was pulled off on purpose, a part that has to burn out. All others are mistakes |

A check also fails when anything else goes wrong on the way: a short circuit, a part that carries too much, a program that stops, a hint from the simulator.

### What the tests check

`npm test` builds every lesson. It fails if

- a text is missing in one language;
- a step points at a pin that does not exist;
- a part is not connected. Boards alone need no wires: two of them can talk by radio, and the second one has its own `code` in the `project`;
- the wiring check has a warning about the circuit;
- the two programs differ in more than comments and texts on a screen;
- `topic`, `level`, `added` or `view` has a value the app does not know;
- there is a board but no program;
- an Arduino program has no `setup()` or no `loop()`, a Python program no `while True:`. On a Raspberry Pi `pause()`, `app.run()` or `serve_forever()` will do as well.

### How to write one

- One new idea per lesson. Everything else should be known from a lesson before it.
- Say which column or pin a leg goes to, then say why.
- Short sentences, words a 12 year old knows. A technical word is fine if the same sentence explains it.
- Give the current when a part is driven by a pin, and keep it below `ioMilliampsSafe` of the board.
- Wires: red for plus, black for GND, other colours for signals. Allowed are red, black, yellow, green, blue, orange, purple and white.
- Name the library and its author, and say what the person sees when it works.
- Texts that appear on a small display use letters its font has. Most libraries have no `ı`, `ş` or `ğ`.
- Try the program on a real board if you own one, and say so in the pull request. If you could not, say that too.

## Kit

| Field | Meaning |
|---|---|
| `id`, `order`, `title`, `summary` | As in a lesson |
| `lessons` | Lesson ids in the order to do them |

A kit uses one board, or none. The app adds up the parts of its lessons, so there is no part list to write.

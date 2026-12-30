# Lessons and kits

A lesson is one file, `content/lessons/<id>.json`. A kit is a list of lessons for the parts of one box, `content/kits/<id>.json`. Both are read by the app as they are; there is no build step.

## Lesson

| Field | Meaning |
|---|---|
| `id` | Same as the file name, lower case with dashes |
| `order` | Position in the list, a number no other lesson has |
| `title`, `summary` | Turkish and English, like every text here: `{ "tr": "...", "en": "..." }` |
| `minutes` | Time a beginner needs, building included |
| `project` | The finished circuit, the same format the app saves |
| `steps` | `title`, `text` and, if the step talks about pins, `pins` as `[["uno", "D8"], ["led", "A"]]`. The drawing points at them |
| `code` | The program, once with Turkish and once with English comments. Left out for a circuit without a board |
| `language` | Left out for an Arduino sketch, `python` for MicroPython |
| `questions` | `ask` and `answer`: something to think about, not a test |

The easiest way to get `project`: build the circuit in the app, save it, and copy the content of the file.

A circuit with two gear motors, four servos (an arm), five servos (a hand), eight and more servos (legs), one gear motor with a sensor or a servo (a conveyor belt), or two and three servos with a distance sensor or a laser (a turret) can also have a `drive`, the floor its robot moves on: `{ "place": "line" }`. Where the same parts are enough for several robots, `"build"` says which one: `wheels`, `tracks` or `balance` for two motors, `arm` or `biped` for four servos, `arm` or `hand` for five, `four`, `six` or `eight` legs for more. Without it the first of these is taken, and six legs from 18 servos on. The places are in [places.ts](../packages/robot/src/places.ts). The servos are read in the order they lie on the desk, row by row from left to right: base, shoulder, elbow and claw of an arm; hip, thigh and knee of each leg, front left, front right, back left, back right; both hips and then both feet of a robot on two legs; the fingers of a hand from the thumb on. The first two servos beside a belt turn an arm across it: 90 degrees is out of the way, 45 sends a cube aside. Its sensors hang above the belt, the one that lies furthest to the left on the desk comes first. The servos of a turret turn its head, lift it, and draw the pusher that throws a ball: back below 60 degrees, gone at 120. The lesson page then shows the robot next to the drawing.

### What the tests check

`npm test` builds every lesson. It fails if

- a text is missing in one language;
- a step points at a pin that does not exist;
- a part is not connected;
- the wiring check has a warning about the circuit;
- the two programs differ in more than comments and texts on a screen;
- there is a board but no program;
- an Arduino program has no `setup()` or no `loop()`, a MicroPython program no `while True:`.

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

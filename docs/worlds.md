# A world of your own

A circuit does something in a world: a lamp lights up a room, a pump fills a tank, a fan lifts a ball. You can write such a world yourself. It is a small program in JavaScript that draws shapes, reads the pins of the board and tells the sensors what there is around them.

In the app, press **Scene** above the drawing, then **Write your own world** in the panel. It begins with one of three ready worlds, and you can pick another one there: a lamp and the sun, a water tank, a flying ball. The program stands in the panel beside or below the scene. The example **Ball on the wind** is a whole circuit with such a world. While you write, the world is built anew; the power may stay on.

## A first world

```js
let lamp;

function setup(world) {
  world.size(800, 500, 'grass');
  world.can({ x: 400, y: 250, size: 24, height: 180, color: 'metal' });
  lamp = world.ball({ x: 400, y: 250, z: 180, size: 90, color: 'yellow' });
}

function step(world, time, seconds) {
  lamp.glow = world.pin('13') / 5;
}
```

`setup` builds a lamp post. `step` runs 50 times a second and lets the ball glow as brightly as pin 13 says. With the usual Blink program the lamp goes on and off.

## The three functions you write

| Function | When it runs |
|---|---|
| `setup(world)` | Once, before the power comes on |
| `step(world, time, seconds)` | Every 20 milliseconds of the circuit. `time`: seconds since the start. `seconds`: how long this step is, always `0.02` |
| `click(world, thing)` | When somebody clicks a shape, just before the next `step`. `thing` is that shape |

One of `setup` and `step` is enough. Variables outside of the functions keep their values from step to step.

`time` is the time of the circuit. When the circuit runs slowly or stands still, the world does too. None of the three can wait: `setTimeout`, `async` and `await` do not work here. Look at `time` instead, and do something when it has gone far enough.

## Shapes

All sizes are in millimetres. `x` goes to the right, `y` goes away from you, `z` goes up. `x: 0, y: 0` is the corner at the front left.

| Call | Shape | Its own values |
|---|---|---|
| `world.size(width, depth, color)` | The floor | |
| `world.box({ ... })` | A box | `width`, `depth`, `height` |
| `world.ball({ ... })` | A ball | `size` |
| `world.can({ ... })` | A cylinder that stands | `size`, `height` |
| `world.label({ ... })` | Words that always look at you | `text`, `size` |

Every shape has these values too, and all of them may be left out:

| Value | Meaning | Without it |
|---|---|---|
| `x`, `y` | The middle of the shape on the floor | `0` |
| `z` | How high its lowest point is | `0` |
| `turned` | Degrees to the left, seen from above | `0` |
| `tilted` | Degrees to the side | `0` |
| `color` | A name (`white`, `black`, `grey`, `red`, `orange`, `yellow`, `green`, `blue`, `purple`, `pink`, `brown`, `wood`, `sand`, `water`, `sky`, `grass`, `metal`, `gold`) or a code such as `'#ff8800'` | `'grey'` |
| `glow` | 0: an ordinary thing. 1: it shines | `0` |
| `seen` | `false` hides it | `true` |

A call gives the shape back. Keep it in a variable and change its values later:

```js
let door;

function setup(world) {
  door = world.box({ x: 300, y: 200, width: 120, depth: 10, height: 200, color: 'wood' });
}

function step(world, time) {
  door.turned = 45 + 45 * Math.sin(time);
}
```

`world.remove(door)` takes a shape away for good.

## What the circuit does

| Call | What you get |
|---|---|
| `world.pin('13')` | Volts at a pin of the board. Of a pin with PWM you get the mean: half on is 2.5 at 5 V. A pin that is an input gives what comes in |
| `world.pin('4', 'ESP32')` | The same on a certain board, when there are several |
| `world.turn('SG90')` | Degrees of a servo, or how far a motor has turned |
| `world.speed('Motor')` | Turns of a motor in a minute |
| `world.light('LED')` | How bright a light is, from 0 to 1 |
| `world.parts` | All parts, each with `name`, `pins` and `senses` |

`'13'` and `'D13'` are the same pin, and so are `'4'`, `'IO4'` and `'GPIO4'`. A part goes by its name in the catalogue, in English or in Turkish, and a piece of the name is enough: `'HC-SR04'` finds the "Distance sensor (HC-SR04)". When several names fit, the first one counts. The second one of a kind has a `2` behind it: `'HC-SR04 2'`. A part that you gave a name on the desk goes by that name. The panel beside the picture lists the names of your circuit.

## What the sensors feel

```js
world.sense('HC-SR04', 25);              // the only thing it measures, in centimetres
world.sense('DHT22', 'humidity', 60);    // one of several
world.sense('Button', 'closed', true);   // somebody presses it
world.sense('LDR', 'turned', 0.8);       // a light sensor, from 0, dark, to 1, bright
```

The panel says what each part can be given. The units are those of the slider that the sensor has on the desk. A value that is too large or too small becomes the nearest one that the sensor knows. The sensor keeps it until you give another one.

A person can still press a button or turn a knob. For a sensor, the world wins over the slider.

## A tank that is measured

```js
const HIGH = 300;
let water;
let level = 60;

function setup(world) {
  world.size(700, 500, 'sand');
  water = world.box({ x: 350, y: 250, width: 290, depth: 280, height: level, color: 'water' });
}

function step(world, time, seconds) {
  if (world.pin('8') > 2.5) level += 40 * seconds; // the pump
  level = Math.max(1, Math.min(HIGH, level - 10 * seconds)); // somebody drinks
  water.height = level;
  world.sense('HC-SR04', (HIGH - level) / 10 + 2); // it hangs above the tank
}
```

Use `seconds` for everything that moves. So you see at once what a number means: 40 millimetres a second.

## Words and chance

`world.say('level', level)` writes a line below the picture, and `console.log` does the same. The last 50 lines are kept.

`world.random()` and `Math.random()` give a number from 0 to 1. They give the same numbers after every start, so a world does the same each time, on every computer. `Date` counts from the start of the circuit.

## Limits

- A world can have 300 shapes, a label 80 letters, and the program 200,000 letters. A floor can be 20 metres wide, a shape can be 100 metres away.
- A program that gives no answer for 1.5 seconds is stopped. `while (true)` therefore ends with a message and not with a window that hangs. A new line of yours starts it again.
- What you read and give arrives a little later: a value from `world.sense` reaches the circuit 60 milliseconds after the step that gave it. It is always the same time, so a run can be repeated.
- Shapes do not bump into each other by themselves. Write what happens when they meet, or use the rooms of the robots, where balls and boxes roll.
- A mistake shows its line. The picture stays until the program is right again.

## It is locked in

A world may come from a stranger. Its program runs in a place of its own: without network, without files, without a clock, and without a way to see the app, your other projects or your keys. All it can do is draw shapes, write lines and give values to the sensors of this circuit, and each of these is checked.

## With a real board

When a real board is [connected](../firmware/coff-link/README.md), its pins drive the world like those of the simulator. Only digital pins and PWM pins that its program tells about can be read. The other way does not work: nobody can push values into the sensors of a real board, so `world.sense` changes nothing there, and the screen says so.

## In the file

The program is a part of the project: `"drive": { "place": "room", "world": { "code": "..." } }` in the `.coff` file. See [project-format.md](project-format.md). `coff run` and `coff test` work without the app and leave it out with a note; there you give the sensors their values with `hold`, see [command-line.md](command-line.md).
